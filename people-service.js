/* خدمة ثانوي — استيراد وتصدير بيانات الأشخاص (people-service.js)
 *
 * الملف المدعوم (schema: khedmet-thanawy/people، schemaVersion: 1):
 *   { "schema": "khedmet-thanawy/people", "schemaVersion": 1, "exportedAt": "...",
 *     "servants": [ {id,name,phone,skill,notes,photo,active,createdAt} ],
 *     "students": [ {id,name,gender,phone,phoneOwner,birthDate,address,grade,education,notes,active,createdAt} ] }
 * أي من المصفوفتين اختيارية. الهوية الدائمة = id (لا الاسم ولا الرقم).
 *
 * buildPlan() دالة نقية: تحسب ما سيحدث دون أي تعديل، وتُستخدم للمعاينة ثم تُعاد عند التنفيذ.
 * applyImport() تعدّل الذاكرة ثم تحفظ بمعاملة واحدة، وعند الفشل يُعاد الحال كما كان.
 */
(function (root) {
  'use strict';

  const SCHEMA = 'khedmet-thanawy/people';
  const SCHEMA_VERSION = 1;
  const EDUCATION = ['', 'عام', 'صناعي', 'زراعي', 'تجاري'];
  const FIELDS = {
    students: ['id', 'name', 'gender', 'phone', 'phoneOwner', 'whatsappNumber', 'contactNumber', 'sameWhatsappContact', 'noWhatsapp', 'additionalPhones', 'legacyPhone', 'legacyPhoneOwner', 'phoneNeedsReview', 'contactSchema', 'birthDate', 'birthDateLegacy', 'address', 'grade', 'education', 'notes', 'active', 'createdAt', 'photo'],
    servants: ['id', 'name', 'phone', 'skill', 'notes', 'photo', 'active', 'createdAt']
  };
  const MAX_ERRORS_SHOWN = 60;

  /* app.js يعرّف هذه كـ const عامة (ليست خصائص window) لذلك نصل إليها باسمها المجرد بعد التحقق typeof */
  const norm = s => (typeof normAr === 'function' ? normAr(s) : String(s || '').trim().toLowerCase());
  const phoneKey = s => String(s || '').replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/\D/g, '');
  const isStr = v => typeof v === 'string';
  const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k) && o[k] !== undefined;

  /* ---------- قراءة الملف ---------- */
  function parseText(text) {
    let j;
    try { j = JSON.parse(text); } catch (e) { return { ok: false, error: 'الملف ليس JSON صالحًا: ' + (e.message || '') }; }
    if (!j || typeof j !== 'object' || Array.isArray(j)) return { ok: false, error: 'بنية الملف غير صحيحة: يجب أن يكون كائنًا يحتوي servants و/أو students.' };
    if (j.schema && j.schema !== SCHEMA && !Array.isArray(j.students) && !Array.isArray(j.servants)) {
      return { ok: false, error: 'هذا الملف من نوع مختلف (' + j.schema + ') وليس ملف أشخاص.' };
    }
    if (j.schemaVersion != null && Number(j.schemaVersion) > SCHEMA_VERSION) {
      return { ok: false, error: 'إصدار الملف (' + j.schemaVersion + ') أحدث مما يدعمه هذا التطبيق (' + SCHEMA_VERSION + ').' };
    }
    const hasS = Array.isArray(j.students), hasV = Array.isArray(j.servants);
    if ((j.students !== undefined && !hasS) || (j.servants !== undefined && !hasV)) return { ok: false, error: 'الحقلان students و servants يجب أن يكونا قوائم.' };
    if (!hasS && !hasV) return { ok: false, error: 'الملف لا يحتوي قائمة مخدومين (students) ولا قائمة خدام (servants).' };
    return { ok: true, file: { students: hasS ? j.students : null, servants: hasV ? j.servants : null, exportedAt: j.exportedAt || '', schemaVersion: j.schemaVersion || 1 } };
  }

  /* ---------- التحقق من سجل واحد ---------- */
  function validateRecord(kind, r, i) {
    const errs = [];
    const where = (kind === 'students' ? 'مخدوم' : 'خادم') + ' رقم ' + (i + 1);
    if (!r || typeof r !== 'object' || Array.isArray(r)) return [where + ': السجل ليس كائنًا.'];
    const name = KTText.text(r.name);   /* نفس الحارس: أي شكل غلط بيتحوّل لنص معروض أو فراغ */
    if (!name) errs.push(where + ': الاسم مطلوب.');
    else if (name.length > 100) errs.push(where + ' («' + name.slice(0, 20) + '…»): الاسم أطول من 100 حرف.');
    const label = name ? where + ' («' + name + '»)' : where;
    if (has(r, 'id') && !(isStr(r.id) && r.id.trim())) errs.push(label + ': المعرّف id يجب أن يكون نصًا غير فارغ.');
    if (has(r, 'id') && isStr(r.id) && r.id.length > 60) errs.push(label + ': المعرّف أطول من 60 حرفًا.');
    if (has(r, 'active') && typeof r.active !== 'boolean') errs.push(label + ': الحقل active يجب أن يكون true أو false.');
    ['phone', 'notes', 'createdAt'].forEach(k => { if (has(r, k) && r[k] !== null && !isStr(r[k]) && typeof r[k] !== 'number') errs.push(label + ': الحقل ' + k + ' يجب أن يكون نصًا.'); });
    if (kind === 'students') {
      const grades = typeof GRADES !== 'undefined' ? GRADES : ['أولى ثانوي', 'تانية ثانوي', 'تالتة ثانوي'];
      if (!has(r, 'grade') || !isStr(r.grade) || !r.grade.trim()) errs.push(label + ': الصف الدراسي (grade) مطلوب.');
      else if (!grades.includes(r.grade)) errs.push(label + ': الصف «' + r.grade + '» غير معروف (المسموح: ' + grades.join('، ') + ').');
      const genders = typeof GENDERS !== 'undefined' ? GENDERS : ['ولد', 'بنت', 'غير محدد'];
      if (has(r, 'gender') && !genders.includes(r.gender)) errs.push(label + ': النوع «' + r.gender + '» غير معروف.');
      if (has(r, 'education') && !EDUCATION.includes(r.education)) errs.push(label + ': نوع التعليم «' + r.education + '» غير معروف.');
      ['whatsappNumber', 'contactNumber', 'legacyPhone', 'legacyPhoneOwner'].forEach(k => { if (has(r, k) && r[k] !== null && !isStr(r[k]) && typeof r[k] !== 'number') errs.push(label + ': الحقل ' + k + ' يجب أن يكون نصًا.'); });
      ['sameWhatsappContact', 'phoneNeedsReview', 'noWhatsapp'].forEach(k => { if (has(r, k) && r[k] !== null && typeof r[k] !== 'boolean') errs.push(label + ': الحقل ' + k + ' يجب أن يكون true أو false.'); });
      if (has(r, 'photo') && r.photo !== '' && r.photo !== null && !(isStr(r.photo) && r.photo.startsWith('data:image/'))) errs.push(label + ': الصورة يجب أن تكون data:image أو فارغة.');
      if (has(r, 'additionalPhones') && r.additionalPhones !== null && !Array.isArray(r.additionalPhones)) errs.push(label + ': الحقل additionalPhones يجب أن يكون قائمة.');
      ['phoneOwner', 'birthDate', 'birthDateLegacy', 'address'].forEach(k => { if (has(r, k) && r[k] !== null && !isStr(r[k])) errs.push(label + ': الحقل ' + k + ' يجب أن يكون نصًا.'); });
      /* تاريخ الميلاد (v2.3): ISO صالح وغير مستقبلي، أو يوم/شهر/سنة، أو نص قديم حر (مثل «5/25») يُقبل كما هو دون تحويل. */
      if (has(r, 'birthDate') && isStr(r.birthDate) && r.birthDate.trim() && root.KTBirthday) {
        const bt = r.birthDate.trim();
        if (/^\d{4}-\d{1,2}-\d{1,2}$/.test(bt)) { const v = root.KTBirthday.validateInput(bt); if (!v.ok) errs.push(label + ': تاريخ الميلاد «' + bt + '»: ' + v.error); }
        else if (/^\d{1,2}[\/\-.]\d{1,2}[\/\-.]\d{4}$/.test(root.KTBirthday.latin(bt))) { const iso = root.KTBirthday.dmyToIso(bt); if (!iso) errs.push(label + ': تاريخ الميلاد «' + bt + '» غير صالح.'); else { const v = root.KTBirthday.validateInput(iso); if (!v.ok) errs.push(label + ': تاريخ الميلاد «' + bt + '»: ' + v.error); } }
      }
    } else {
      if (has(r, 'skill') && r.skill !== null && !isStr(r.skill)) errs.push(label + ': الحقل skill يجب أن يكون نصًا.');
      if (has(r, 'photo') && r.photo !== '' && r.photo !== null && !(isStr(r.photo) && r.photo.startsWith('data:image/'))) errs.push(label + ': الصورة يجب أن تكون data:image أو فارغة.');
    }
    return errs;
  }

  /* الحقول الموجودة فعلًا في سجل الملف فقط (لا نمحو حقلًا لم يرسله الملف) */
  function patchOf(kind, r) {
    const p = {};
    const extra = Object.keys(r).filter(k => kind === 'students' && !FIELDS[kind].includes(k) && k !== 'id' && !/^__/.test(k) && r[k] !== undefined && r[k] !== null);   // حقول إضافية (تصدير كامل): تُحفظ كما هي
    extra.forEach(k => { p[k] = r[k]; });
    FIELDS[kind].forEach(k => {
      if (k === 'id' || !has(r, k)) return;
      let v = r[k];
      if (v === null) v = (k === 'active' ? true : '');
      if (k === 'additionalPhones') { p[k] = Array.isArray(v) ? v : []; return; }
      if (k === 'sameWhatsappContact' || k === 'phoneNeedsReview' || k === 'noWhatsapp') { p[k] = !!v; return; }
      if (k === 'contactSchema') return;   // علامة داخلية: تُحسب عند التطبيع
      if (typeof v === 'number') v = String(v);
      if (isStr(v) && k !== 'photo') v = v.trim();
      if (k === 'birthDate' && isStr(v) && v && root.KTBirthday) { const iso = root.KTBirthday.dmyToIso(v); if (iso) v = iso; }   // يوم/شهر/سنة ← ISO عند الاستيراد فقط
      p[k] = v;
    });
    if (kind === 'students' && p.name) p.name = p.name.replace(/\s+/g, ' ');
    if (kind === 'servants' && p.name) p.name = p.name.replace(/\s+/g, ' ');
    return p;
  }

  function newRecord(kind, id, patch) {
    const t = typeof today === 'function' ? today() : (d=>d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0'))(new Date());
    if (kind === 'students') {
      return Object.assign({ id, name: '', gender: 'غير محدد', phone: '', phoneOwner: '', birthDate: '', address: '', grade: 'أولى ثانوي', education: '', notes: '', active: true, createdAt: t }, patch);
    }
    return Object.assign({ id, name: '', phone: '', photo: '', skill: '', notes: '', active: true, createdAt: t }, patch);
  }

  function changedFields(existing, patch) {
    const f = v => (v != null && typeof v === 'object') ? JSON.stringify(v) : String(v == null ? '' : v);
    return Object.keys(patch).filter(k => f(existing[k]) !== f(patch[k]));
  }

  const genId = prefix => (typeof uid === 'function' ? uid(prefix) : prefix + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7));

  function hasHistory(kind, id, state) {
    if (kind === 'students') return state.attendance.some(a => a.studentId === id);
    return state.meetings.some(m => (m.segments || []).some(g => g.servantId === id));
  }

  /* ---------- بناء خطة الاستيراد (دون أي تعديل) ---------- */
  function planCollection(kind, rows, mode, matchByName, state) {
    const existing = state[kind];
    const byId = new Map(existing.map(r => [r.id, r]));
    const res = { present: true, incoming: rows.length, new: [], update: [], unchanged: [], archive: [], remove: [], errors: [], warnings: [], conflicts: [] };
    const label = kind === 'students' ? 'المخدومين' : 'الخدام';

    /* 1) التحقق */
    rows.forEach((r, i) => validateRecord(kind, r, i).forEach(m => res.errors.push(m)));
    /* 2) معرّفات مكررة داخل الملف */
    const seen = new Map();
    rows.forEach((r, i) => {
      if (r && isStr(r.id) && r.id.trim()) {
        const id = r.id.trim();
        if (seen.has(id)) res.errors.push('معرّف مكرر داخل الملف في ' + label + ': «' + id + '» (السجلان ' + (seen.get(id) + 1) + ' و' + (i + 1) + ').');
        else seen.set(id, i);
      }
    });
    if (res.errors.length) return res;

    /* 3) المطابقة */
    const claimed = new Set();
    const nameIndex = new Map();
    existing.forEach(e => { const k = norm(e.name) + (kind === 'students' ? '|' + e.grade : ''); if (!nameIndex.has(k)) nameIndex.set(k, []); nameIndex.get(k).push(e); });
    const matchedExisting = new Set();

    rows.forEach((r, i) => {
      const patch = patchOf(kind, r);
      const id = isStr(r.id) && r.id.trim() ? r.id.trim() : '';
      let target = null, how = '';
      if (id && byId.has(id)) { target = byId.get(id); how = 'id'; }
      else if (!id && matchByName) {
        const k = norm(patch.name) + (kind === 'students' ? '|' + patch.grade : '');
        const c = (nameIndex.get(k) || []).filter(e => !matchedExisting.has(e.id));
        if (c.length === 1) { target = c[0]; how = 'name'; }
        else if (c.length > 1) res.warnings.push('«' + patch.name + '»: يوجد أكثر من سجل بنفس الاسم؛ سيُضاف كسجل جديد بدل التخمين.');
      }
      if (target) {
        if (matchedExisting.has(target.id)) { res.errors.push('سجلان في الملف يشيران إلى نفس الشخص «' + target.name + '» (' + target.id + ').'); return; }
        matchedExisting.add(target.id);
        if (how === 'id') {
          const nameDiffers = patch.name && norm(patch.name) !== norm(target.name);
          const pa = phoneKey(patch.phone), pb = phoneKey(target.phone);
          if (nameDiffers && pa && pb && pa !== pb) res.conflicts.push('المعرّف ' + target.id + ': الاسم والرقم مختلفان (الحالي «' + target.name + '»، الملف «' + patch.name + '»). سيُعدَّل السجل نفسه لأن المعرّف هو الهوية.');
        }
        const ch = changedFields(target, patch);
        if (ch.length) res.update.push({ id: target.id, name: patch.name || target.name, previousName: target.name, fields: ch, patch, how });
        else res.unchanged.push({ id: target.id, name: target.name, how });
      } else {
        const nid = id || genId(kind === 'students' ? 'S' : 'V');
        const dupKey = norm(patch.name) + (kind === 'students' ? '|' + (patch.grade || '') : '');
        const dups = (nameIndex.get(dupKey) || []);
        if (dups.length) res.warnings.push('«' + patch.name + '»: يوجد شخص بنفس الاسم' + (kind === 'students' ? ' والصف' : '') + ' (المعرّف ' + dups[0].id + ') لكن بمعرّف مختلف؛ سيُضاف كسجل جديد.');
        res.new.push({ id: nid, name: patch.name, record: newRecord(kind, nid, patch) });
      }
    });
    if (res.errors.length) return res;

    /* 4) وضع الاستبدال: من غير الموجودين في الملف */
    if (mode === 'replace') {
      existing.forEach(e => {
        if (matchedExisting.has(e.id)) return;
        if (hasHistory(kind, e.id, state)) { if (e.active !== false) res.archive.push({ id: e.id, name: e.name }); }
        else res.remove.push({ id: e.id, name: e.name });
      });
    }
    return res;
  }

  function buildPlan(parsedFile, { mode, collections, matchByName = true }, state) {
    const st = state || root.KTData.state;
    const plan = { mode, collections: {}, errors: [], totals: { new: 0, update: 0, unchanged: 0, archive: 0, remove: 0, matched: 0, warnings: 0, conflicts: 0 } };
    ['students', 'servants'].forEach(kind => {
      if (!collections.includes(kind) || !parsedFile[kind]) return;
      const c = planCollection(kind, parsedFile[kind], mode, matchByName, st);
      plan.collections[kind] = c;
      c.errors.forEach(m => plan.errors.push((kind === 'students' ? '[المخدومون] ' : '[الخدام] ') + m));
      const t = plan.totals;
      t.new += c.new.length; t.update += c.update.length; t.unchanged += c.unchanged.length; t.archive += c.archive.length; t.remove += c.remove.length;
      t.matched += c.update.length + c.unchanged.length; t.warnings += c.warnings.length; t.conflicts += c.conflicts.length;
    });
    if (!Object.keys(plan.collections).length) plan.errors.push('لم يتم اختيار أي قائمة موجودة في الملف.');
    return plan;
  }

  /* ---------- التنفيذ ---------- */
  async function applyImport(parsedFile, opts) {
    const D = root.KTData;
    const plan = buildPlan(parsedFile, opts, D.state);
    if (plan.errors.length) throw new Error('لا يمكن تنفيذ الاستيراد: يوجد ' + plan.errors.length + ' خطأ في الملف.');
    if (opts.mode !== 'merge' && opts.mode !== 'replace') throw new Error('اختر وضع الاستيراد أولًا.');
    const before = { students: D.state.students, servants: D.state.servants };
    try {
      Object.keys(plan.collections).forEach(kind => {
        const c = plan.collections[kind];
        const list = D.state[kind];
        const idx = new Map(list.map(r => [r.id, r]));
        c.update.forEach(u => {
          const rec = idx.get(u.id), p = u.patch;
          /* ملف قديم فيه phone فقط (بلا حقول واتساب): لا نطمس الحقول الجديدة؛ نُبقي الرقم الجديد في phone ونُبقي الباقي كما هو */
          const oldPhone = rec.phone;
          Object.assign(rec, p);
          const legacyFile = !('whatsappNumber' in p) && !('contactNumber' in p) && !('additionalPhones' in p);
          if (legacyFile && 'phone' in p && p.phone && p.phone !== oldPhone && (!p.phoneOwner || p.phoneOwner === 'المخدوم')) {
            /* ملف أشخاص قديم غيّر رقم المخدوم نفسه: نحدّث رقمَي الواتساب والتواصل معًا إن كانا مرتبطين */
            if (rec.sameWhatsappContact || !rec.whatsappNumber) { rec.whatsappNumber = p.phone; rec.contactNumber = p.phone; rec.sameWhatsappContact = true; }
            else rec.contactNumber = p.phone;
          }
        });
        c.archive.forEach(a => { idx.get(a.id).active = false; });
        const removeIds = new Set(c.remove.map(r => r.id));
        D.state[kind] = list.filter(r => !removeIds.has(r.id)).concat(c.new.map(n => n.record));
        if (kind === 'students' && root.KTContacts) root.KTContacts.migrateStudents(D.state);   // سجلات الملفات القديمة: ترحيل phone → واتساب/تواصل
      });
      await D.commitOrRollback();
    } catch (e) {
      /* commitOrRollback أعادت الذاكرة من القاعدة. الخطأ يُمرَّر للواجهة */
      throw e;
    }
    return plan.totals;
  }

  /* ---------- التصدير ---------- */
  function buildExport(which, state) {
    const st = state || root.KTData.state;
    const out = { schema: SCHEMA, schemaVersion: SCHEMA_VERSION, app: 'خدمة ثانوي', exportedAt: new Date().toISOString() };
    const pick = (kind) => st[kind].map(r => { const o = {}; FIELDS[kind].forEach(k => { if (r[k] !== undefined) o[k] = r[k]; }); Object.keys(r).forEach(k => { if (o[k] === undefined && r[k] !== undefined && !/^__/.test(k)) o[k] = r[k]; }); return o; })
      .sort((a, b) => String(a.id).localeCompare(String(b.id)));
    if (which === 'servants' || which === 'both') out.servants = pick('servants');
    if (which === 'students' || which === 'both') out.students = pick('students');
    return out;
  }

  root.KTPeople = { SCHEMA, SCHEMA_VERSION, FIELDS, MAX_ERRORS_SHOWN, parseText, buildPlan, applyImport, buildExport, validateRecord };
})(typeof window !== 'undefined' ? window : globalThis);


