/* خدمة ثانوي — قراءة ملف Excel (.xlsx) للمخدومين (xlsx-import.js)
 *
 * يقرأ نفس تنظيم ملف «تصدير Excel» من صفحة المخدومين (13 عمودًا: م، كود المخدوم، اسم المخدوم، النوع، الصف الدراسي،
 * نوع التعليم، رقم واتساب، رقم التواصل، أرقام إضافية، تاريخ الميلاد، العنوان، الحالة، ملاحظات) ويحوّله إلى قائمة students
 * بنفس شكل ملف الأشخاص، ثم يمر على نفس معاينة الاستيراد (KTPeople.buildPlan) فلا يُعدَّل شيء قبل التأكيد.
 * بلا مكتبات خارجية: فك ضغط ZIP بـ DecompressionStream (مدعوم في Chrome/Edge/Safari/Firefox الحديثة).
 * الأعمدة تُقرأ بأسماء العناوين لا بترتيبها، والأعمدة الإضافية تُتجاهل، وعمود «م» (الترقيم) يُتجاهل.
 */
(function (root) {
  'use strict';
  const dec = new TextDecoder('utf-8');
  const HEADERS = { id: 'كود المخدوم', name: 'اسم المخدوم', gender: 'النوع', grade: 'الصف الدراسي', education: 'نوع التعليم', wa: 'رقم واتساب', contact: 'رقم التواصل', extra: 'أرقام إضافية', birth: 'تاريخ الميلاد', address: 'العنوان', status: 'الحالة', notes: 'ملاحظات', noWa: 'لا يوجد واتساب' };
  const OWNERS = ['المخدوم نفسه', 'الأب', 'الأم', 'الأخ', 'الأخت', 'أحد الأقارب', 'شخص آخر'];
  const latin = s => String(s == null ? '' : s).replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[۰-۹]/g, d => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d));
  const clean = s => String(s == null ? '' : s).replace(/[\u200e\u200f\u202a-\u202e\u00a0]/g, ' ').replace(/\s+/g, ' ').trim();

  /* ---------- ZIP ---------- */
  async function inflateRaw(bytes) {
    if (typeof DecompressionStream === 'undefined') throw new Error('المتصفح لا يدعم قراءة ملفات Excel. حدّث Chrome أو Edge.');
    const ds = new DecompressionStream('deflate-raw');
    const w = ds.writable.getWriter(); w.write(bytes); w.close();
    return new Uint8Array(await new Response(ds.readable).arrayBuffer());
  }
  async function unzip(buf) {
    const b = new Uint8Array(buf), dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
    let e = -1;
    for (let i = b.length - 22; i >= Math.max(0, b.length - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { e = i; break; }
    if (e < 0) throw new Error('الملف ليس ملف Excel (.xlsx) صالحًا.');
    const n = dv.getUint16(e + 10, true); let p = dv.getUint32(e + 16, true);
    const files = {};
    for (let k = 0; k < n; k++) {
      if (dv.getUint32(p, true) !== 0x02014b50) throw new Error('ملف Excel تالف.');
      const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true);
      const nl = dv.getUint16(p + 28, true), xl = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true), off = dv.getUint32(p + 42, true);
      const name = dec.decode(b.subarray(p + 46, p + 46 + nl));
      const lnl = dv.getUint16(off + 26, true), lxl = dv.getUint16(off + 28, true), start = off + 30 + lnl + lxl;
      files[name] = { method, data: b.subarray(start, start + csize) };
      p += 46 + nl + xl + cl;
    }
    const out = {};
    for (const name of Object.keys(files)) {
      if (!/^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|styles\.xml|worksheets\/[^/]+\.xml)$/.test(name)) continue;
      const f = files[name];
      out[name] = dec.decode(f.method === 0 ? f.data : f.method === 8 ? await inflateRaw(f.data) : (() => { throw new Error('طريقة ضغط غير مدعومة في ملف Excel.'); })());
    }
    return out;
  }

  /* ---------- XML ---------- */
  const unesc = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d)).replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&amp;/g, '&');
  const textOf = xml => { let t = ''; const re = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g; let m; while ((m = re.exec(xml))) t += unesc(m[1]); return t; };
  const colIdx = ref => { const m = /^([A-Z]+)/.exec(ref); let n = 0; for (const ch of m[1]) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1; };
  const DATE_BUILTIN = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 45, 46, 47]);

  function dateStyles(styles) {
    const custom = {}; let m; const re1 = /<numFmt\s[^>]*numFmtId="(\d+)"[^>]*formatCode="([^"]*)"/g;
    while ((m = re1.exec(styles || ''))) custom[m[1]] = unesc(m[2]);
    const xfs = /<cellXfs[^>]*>([\s\S]*?)<\/cellXfs>/.exec(styles || ''); const flags = [];
    if (xfs) { const re2 = /<xf\s([^>]*?)\/?>/g; while ((m = re2.exec(xfs[1]))) { const id = /numFmtId="(\d+)"/.exec(m[1]); const n = id ? +id[1] : 0; flags.push(DATE_BUILTIN.has(n) || (custom[n] != null && /[ymd]/i.test(custom[n].replace(/"[^"]*"|\[[^\]]*\]/g, '')))); } }
    return flags;
  }
  const serialToIso = n => { const d = new Date(Math.round((n - 25569) * 86400000)); return isNaN(d) ? '' : d.toISOString().slice(0, 10); };

  function readSheet(files) {
    const wb = files['xl/workbook.xml'] || '', rels = files['xl/_rels/workbook.xml.rels'] || '';
    let path = 'xl/worksheets/sheet1.xml';
    const first = /<sheet\s[^>]*r:id="([^"]+)"/.exec(wb);
    if (first) { const rel = new RegExp('<Relationship\\s[^>]*Id="' + first[1] + '"[^>]*>').exec(rels); const t = rel && /Target="([^"]+)"/.exec(rel[0]); if (t) path = t[1].replace(/^\/?(xl\/)?/, 'xl/'); }
    const xml = files[path] || files[Object.keys(files).find(k => /worksheets\//.test(k))];
    if (!xml) throw new Error('لم أجد ورقة بيانات داخل الملف.');
    const sst = []; if (files['xl/sharedStrings.xml']) { const re = /<si\b[^>]*>([\s\S]*?)<\/si>/g; let m; while ((m = re.exec(files['xl/sharedStrings.xml']))) sst.push(textOf(m[1])); }
    const dflags = dateStyles(files['xl/styles.xml']);
    const rows = []; const reR = /<row\b[^>]*>([\s\S]*?)<\/row>/g; let mr;
    while ((mr = reR.exec(xml))) {
      const row = []; const reC = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g; let mc;
      while ((mc = reC.exec(mr[1]))) {
        const at = mc[1], body = mc[2] || '';
        const ref = /\br="([A-Z]+\d+)"/.exec(at); if (!ref) continue;
        const t = (/\bt="([^"]+)"/.exec(at) || [])[1], s = (/\bs="(\d+)"/.exec(at) || [])[1];
        const v = (/<v>([\s\S]*?)<\/v>/.exec(body) || [])[1];
        let val = '', num = false, isDate = false;
        if (t === 'inlineStr') val = textOf(body);
        else if (t === 's') val = sst[+v] || '';
        else if (t === 'str' || t === 'e') val = v == null ? '' : unesc(v);
        else if (t === 'b') val = v === '1' ? 'TRUE' : 'FALSE';
        else if (v != null) { val = unesc(v); num = true; isDate = !!(s != null && dflags[+s]); if (isDate && isFinite(+val)) val = serialToIso(+val); }
        row[colIdx(ref[1])] = { v: val, num, isDate };
      }
      rows.push(row);
    }
    return rows;
  }

  /* ---------- تحويل الصفوف إلى سجلات مخدومين ---------- */
  const phoneFix = c => { let s = latin(c.v).trim(); if (c.num && /^1\d{9}$/.test(s)) s = '0' + s; return s; };   // إكسل يحذف الصفر الأول من الأرقام
  function parseExtra(text, existing) {
    const t = clean(text); if (!t) return [];
    const old = Array.isArray(existing) ? existing : [];
    return t.split('|').map(x => x.trim()).filter(Boolean).map(part => {
      const m = /^(.*?)\s*(?:\(([^)]*)\))?$/.exec(part);
      const number = latin(m[1]).trim(); const inner = clean(m[2]); const bits = inner ? inner.split(/\s+-\s+/) : [];
      const ownerType = OWNERS.includes(bits[0]) ? bits[0] : 'شخص آخر';
      let relationship = ownerType === 'المخدوم نفسه' ? '' : (bits.length > 1 ? bits.slice(1).join(' - ') : (OWNERS.includes(bits[0]) ? '' : bits[0] || ''));
      const keep = old.find(o => o && o.number === number && o.ownerType === ownerType);      // نحافظ على المعرّف والملاحظات لو الرقم موجود بنفس صاحبه
      const rec = {};
      if (keep && keep.id) rec.id = keep.id;      // الترتيب مهم: نفس ترتيب حقول التطبيق حتى لا يُحسب تغيير وهمي
      rec.number = number; rec.ownerType = ownerType; rec.relationship = keep && !relationship ? (keep.relationship || '') : relationship; rec.notes = keep ? (keep.notes || '') : '';
      return rec;
    }).filter(p => p.number);
  }
  const GRADES = ['أولى ثانوي', 'تانية ثانوي', 'تالتة ثانوي'];
  const isoLike = s => /^\d{4}-\d{1,2}-\d{1,2}$/.test(s) || /^\d{1,2}[\/\-.]\d{1,2}[\/\-.]\d{4}$/.test(s);

  function rowsToStudents(rows, existingStudents) {
    let hi = -1, map = {};
    for (let i = 0; i < Math.min(rows.length, 10); i++) {
      const r = rows[i] || []; const m = {};
      r.forEach((c, ci) => { const h = clean(c && c.v); Object.keys(HEADERS).forEach(k => { if (h === HEADERS[k] && m[k] == null) m[k] = ci; }); });
      if (m.name != null && m.grade != null) { hi = i; map = m; break; }
    }
    if (hi < 0) throw new Error('هذا الملف ليس بنفس تنظيم ملف تصدير المخدومين: لم أجد العمودين «اسم المخدوم» و«الصف الدراسي» في الصف الأول. صدّر الملف من الموقع واستخدم نفس العناوين.');
    const byId = new Map((existingStudents || []).map(s => [s.id, s]));
    const get = (r, k) => (map[k] != null && r[map[k]]) ? r[map[k]] : { v: '', num: false };
    const out = [];
    for (let i = hi + 1; i < rows.length; i++) {
      const r = rows[i] || [];
      if (!r.some(c => c && clean(c.v))) continue;
      const id = clean(get(r, 'id').v), ex = id ? byId.get(id) : null;
      const rec = {};
      if (id) rec.id = id;
      rec.name = clean(get(r, 'name').v);
      if (map.gender != null) rec.gender = clean(get(r, 'gender').v) || 'غير محدد';
      rec.grade = clean(get(r, 'grade').v);
      if (map.education != null) { const e = clean(get(r, 'education').v); rec.education = e === 'غير محدد' || e === 'لم يحدد بعد' ? '' : e; }
      if (map.wa != null || map.contact != null) {
        const wa = map.wa != null ? phoneFix(get(r, 'wa')) : '', ct = map.contact != null ? phoneFix(get(r, 'contact')) : '';
        rec.whatsappNumber = wa; rec.contactNumber = ct;
        rec.sameWhatsappContact = !!wa && wa === ct;
      }
      if (map.extra != null) rec.additionalPhones = parseExtra(get(r, 'extra').v, ex && ex.additionalPhones);
      if (map.birth != null) {
        const c = get(r, 'birth'), b = clean(latin(c.v));
        if (!b) { rec.birthDate = ''; rec.birthDateLegacy = ''; }
        else if (isoLike(b)) { rec.birthDate = b; }
        else { rec.birthDate = ''; rec.birthDateLegacy = b; }     // نص قديم حر مثل «6/23»: يُحفظ كما هو
      }
      if (map.address != null) rec.address = clean(get(r, 'address').v);
      if (map.status != null) { const st = clean(get(r, 'status').v); if (st) rec.active = !(st === 'غير نشط' || st === 'غير فعال'); }
      if (map.noWa != null) rec.noWhatsapp = ['نعم', 'yes', 'true', '1', 'صح', 'x', '✓', '✔'].includes(clean(get(r, 'noWa').v).toLowerCase());
      if (map.notes != null) rec.notes = String(get(r, 'notes').v == null ? '' : get(r, 'notes').v).replace(/\r/g, '').trim();
      out.push(rec);
    }
    if (!out.length) throw new Error('لا توجد صفوف مخدومين في الملف.');
    /* الصفوف المعروفة بس. الملف كان بيعدّي أي صف دراسي زي «رابعة ثانوي»، والمخدوم
       يظهر بعد كده تحت «المستثنيين» في الترقية كأنه صف غير معروف — يعني بيختفي من
       الترقية بصمت. الرفض هنا بيسمّي كل صف وقيمته، والمعاينة مابتكملش. */
    const badGrades = out.filter(r => GRADES.indexOf(String(r.grade || '').trim()) < 0);
    if (badGrades.length) {
      const list = badGrades.slice(0, 8).map(r => '«' + (r.name || r.id || 'بلا اسم') + '»: «' + (String(r.grade || '').trim() || '(فاضي)') + '»').join('، ');
      throw new Error('الصف الدراسي لازم يكون واحد من: ' + GRADES.join('، ') + '. الملف فيه ' + badGrades.length
        + ' صف بصف دراسي غير معروف: ' + list + (badGrades.length > 8 ? ' وغيرهم' : '')
        + '. صحّح الصف في الملف واستورد تاني — مفيش استيراد ناقص.');
    }
    return out;
  }

  /* يقرأ ArrayBuffer لملف xlsx ويعيد نفس شكل KTPeople.parseText */
  async function parseBuffer(buf, existingStudents) {
    try {
      const files = await unzip(buf);
      const students = rowsToStudents(readSheet(files), existingStudents || (root.KTData && root.KTData.state && root.KTData.state.students) || []);
      return { ok: true, file: { students, servants: null, exportedAt: '', schemaVersion: 1, source: 'xlsx' } };
    } catch (e) { return { ok: false, error: (e && e.message) || 'تعذر قراءة ملف Excel.' }; }
  }

  root.KTXlsxImport = { parseBuffer, rowsToStudents, readSheet, unzip };
})(typeof window !== 'undefined' ? window : globalThis);

