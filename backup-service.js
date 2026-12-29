/* خدمة ثانوي — النسخ الاحتياطي الكامل والاستعادة (backup-service.js)
 *
 * صيغة النسخة الاحتياطية (format: khedmet-thanawy/backup، backupSchemaVersion: 3):
 *   { format, backupSchemaVersion, appVersion, dbName, dbSchemaVersion, dataVersion, createdAt, counts,
 *     data: { servants[], students[], meetings[], attendance[], auditLog[], settings{} },
 *     present: { <store>: bool }, contains: { managerPin, regularitySettings }, digests: { <store>: sha256 }, metadata: { migration } }
 * present: أي قسم كان موجودًا فعلًا في الحالة وقت النسخ (مش بعد الافتراضات). إضافة اختيارية: النسخ القديمة ما فيهاش،
 *   والبصمات بتغطي data بس، فالقارئ القديم بيتجاهلها.
 * v2 (هذا الإصدار): يضيف auditLog (سجل التدقيق الدائم)، وحقول دورة حياة الاجتماع داخل meetings[]، ورمز المدير (hash+salt فقط) وإعدادات الانتظام
 *   داخل settings{}، وبصمات SHA-256 لكشف التلف/التعديل. النسخ v1 والنسخ القديمة (قبل IndexedDB) ما زالت تُستعاد.
 * ملاحظة: «التوزيعات» (الفقرات والخادم المسؤول والأوقات) محفوظة داخل كل اجتماع (meetings[].segments)
 *   كما في بنية التطبيق الأصلية، لذلك تدخل ضمن meetings ولا يوجد لها مخزن منفصل.
 * تُدعم أيضًا النسخ القديمة (قبل IndexedDB): كائن فيه students/meetings/attendance/servants/settings.
 *
 * الاستعادة: معاملة واحدة تمسح وتكتب كل المخازن (كلها أو لا شيء) ثم تتحقق، مع نسخة أمان قبلها.
 */
(function (root) {
  'use strict';
  const FORMAT = 'khedmet-thanawy/backup';
  const BACKUP_SCHEMA_VERSION = 3;
  const APP_VERSION = '2.11.76';
  const STATUSES = ['present', 'absent', 'excused'];

  const D = () => root.KTData;
  const DB = () => root.KTDB;
  const stamp = () => new Date().toISOString();
  const isArr = Array.isArray;

  function dateTag() { const d = new Date(); const p = n => String(n).padStart(2, '0'); return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()); }
  const filename = () => 'نسخة-خدمة-ثانوي-' + dateTag() + '.json';

  function segmentCount(meetings) { return meetings.reduce((n, m) => n + (isArr(m.segments) ? m.segments.length : 0), 0); }
  function countsOf(data) {
    return { servants: data.servants.length, students: data.students.length, meetings: data.meetings.length, attendance: data.attendance.length,
      distributions: segmentCount(data.meetings), auditLog: (data.auditLog || []).length, outreach: (data.outreach || []).length, rounds: (data.rounds || []).length, roundItems: (data.roundItems || []).length, settings: Object.keys(data.settings || {}).length };
  }

  /* ---------- مقارنة المحتوى الفعلي (وليس الأعداد فقط) ---------- */
  function canon(v) {
    if (isArr(v)) return '[' + v.map(canon).join(',') + ']';
    if (v && typeof v === 'object') return '{' + Object.keys(v).sort().filter(k => v[k] !== undefined).map(k => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}';
    return JSON.stringify(v === undefined ? null : v);
  }
  const STORES = ['servants', 'students', 'meetings', 'attendance', 'auditLog', 'outreach', 'rounds', 'roundItems'];
  const byId = a => [...(a || [])].sort((x, y) => (String(x.id) < String(y.id) ? -1 : String(x.id) > String(y.id) ? 1 : 0));
  /* حقول بيكتبها السيرفر نفسه (اسم اللي سجّل ووقته) — مش من الملف، وبتتغيّر مع كل كتابة.
     أي مقارنة بين «اللي اتخزن» و«اللي في الملف» لازم تتجاهلها، وإلا كل استعادة تبان فاشلة. */
  const SERVER_FIELDS = ['recordedBy', 'recordedByUid', 'recordedAt'];
  /* أسماء الأقسام بالعربي اللي المستخدم يعرفها — ما ينفعش نقول له «auditLog» */
  const SECTION_AR = {
    servants: 'الخدام', students: 'المخدومون', meetings: 'الاجتماعات', attendance: 'سجلات الحضور',
    auditLog: 'سجل التدقيق', outreach: 'سجل التواصل', rounds: 'جولات الافتقاد', roundItems: 'بنود جولات الافتقاد', settings: 'الإعدادات'
  };
  const sectionsAr = list => (list || []).map(k => SECTION_AR[k] || 'قسم غير معروف').join('، ');
  function clientOwned(rec) {
    if (!rec || typeof rec !== 'object' || isArr(rec)) return rec;
    const o = {};
    Object.keys(rec).forEach(k => { if (SERVER_FIELDS.indexOf(k) < 0) o[k] = rec[k]; });
    return o;
  }
  function canonParts(d, opts) {
    const strip = !!(opts && opts.server);
    const o = {};
    STORES.forEach(k => { o[k] = canon(byId(strip ? (d[k] || []).map(clientOwned) : d[k])); });
    o.settings = canon(d.settings || {});
    return o;
  }
  /* يُرجع أسماء الأقسام المختلفة (فارغة = متطابقة تمامًا من ناحية المحتوى)
     opts.server = تجاهل الحقول اللي بيكتبها السيرفر (تُستخدم بعد الكتابة فقط) */
  function diffParts(a, b, opts) { const x = canonParts(a, opts), y = canonParts(b, opts); return Object.keys(x).filter(k => x[k] !== y[k]); }
  /* REV-164: مُعرّف سطر الاستعادة من محتواه مش من الثانية. إعادة المحاولة بعد مهلة
     مجهولة بنفس الملف بترجع نفس المحتوى فبتكتب سطر واحد، واستعادتين في نفس الثانية
     لملفين مختلفين بيرجعوا مُعرّفين مختلفين. */
  function contentId(prefix, parts) {
    const text = parts.map(x => String(x == null ? '' : x)).join('\u0001');
    let h1 = 0x811c9dc5, h2 = 0x01000193;
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
      h2 = Math.imul(h2 + c + i, 0x85ebca6b) >>> 0;
    }
    return prefix + h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
  }

  async function sha256(text) {
    const c = root.crypto; if (!c || !c.subtle) return null;
    const buf = await c.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
  }
  async function digestsOf(data) { const parts = canonParts(data), out = {}; for (const k of Object.keys(parts)) out[k] = await sha256(parts[k]); return out[STORES[0]] === null ? null : out; }

  /* ---------- إنشاء نسخة كاملة من البيانات المحفوظة فعلًا ---------- */
  async function createBackup() {
    const { data, meta } = await D().snapshotPersisted();
    return {
      format: FORMAT, backupSchemaVersion: BACKUP_SCHEMA_VERSION, appVersion: APP_VERSION,
      dbName: DB().DB_NAME, dbSchemaVersion: DB().DB_VERSION, dataVersion: data.version,
      createdAt: stamp(), counts: countsOf(data),
      /* إيه اللي كان موجود فعلًا في الحالة وقت النسخ: نسخة الأمان بتتعرض للمستخدم قبل
         الاسترجاع، فلازم تقول «مش في النسخة» على قسم مش موجود بدل ما تقول صفر. */
      present: { students: data.students !== undefined, meetings: data.meetings !== undefined, attendance: data.attendance !== undefined, servants: data.servants !== undefined, distributions: segmentCount(data.meetings || []) > 0, auditLog: data.auditLog !== undefined, outreach: data.outreach !== undefined, rounds: data.rounds !== undefined, roundItems: data.roundItems !== undefined, settings: data.settings !== undefined },
      contains: { managerPin: !!(data.settings && data.settings.managerPin), regularitySettings: !!(data.settings && data.settings.regularitySettings), auditEvents: (data.auditLog || []).length, outreachRecords: (data.outreach || []).length, birthdayDates: (data.students || []).filter(s => /^\d{4}-\d{2}-\d{2}$/.test(String(s.birthDate || ''))).length, birthdayRecords: (data.outreach || []).filter(r => r && r.kind === 'birthday').length, birthdayTemplates: Array.isArray(data.settings && data.settings.birthdayTemplates) ? data.settings.birthdayTemplates.length : 0 },
      digests: await digestsOf({ ...data, auditLog: data.auditLog || [], outreach: data.outreach || [], rounds: data.rounds || [], roundItems: data.roundItems || [] }),
      data: { servants: data.servants, students: data.students, meetings: data.meetings, attendance: data.attendance, auditLog: data.auditLog || [], outreach: data.outreach || [], rounds: data.rounds || [], roundItems: data.roundItems || [], settings: data.settings || {} },
      metadata: { migration: meta.migration ? { status: meta.migration.status, at: meta.migration.at, source: meta.migration.source } : null }
    };
  }

  function triggerDownload(name, text) {
    const blob = new Blob([text], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob), a = document.createElement('a');
    a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  async function exportDownload() {
    const b = await createBackup();
    triggerDownload(filename(), JSON.stringify(b, null, 2));
    await DB().setMeta('lastBackup', { at: b.createdAt, counts: b.counts });
    return b;
  }

  /* ---------- قراءة وفحص ملف نسخة احتياطية ---------- */
  function checkRecords(list, label, errors, { idRequired = true } = {}) {
    const ids = new Set();
    list.forEach((r, i) => {
      if (!r || typeof r !== 'object' || isArr(r)) { errors.push(label + ' #' + (i + 1) + ': السجل ليس كائنًا.'); return; }
      if (idRequired) {
        if (r.id == null || r.id === '') { errors.push(label + ' #' + (i + 1) + ': معرّف id مفقود.'); return; }
        if (ids.has(r.id)) errors.push(label + ': معرّف مكرر «' + r.id + '».');
        ids.add(r.id);
      }
    });
    return ids;
  }

  /* فحص دورة حياة الاجتماع وسجل التدقيق ورمز المدير وإعدادات الانتظام (يُطبَّق على النسخ v2 فقط؛ النسخ الأقدم تُرحَّل لاحقًا) */
  function validateV2(full, mIds, errors, warnings, info) {
    if (!(info.backupSchemaVersion >= 2)) return;
    const LCV = ['preparing', 'distribution_ready', 'in_progress', 'completed', 'legacy_review', 'legacy_approved'];
    const isoOk = v => typeof v === 'string' && !isNaN(Date.parse(v));
    full.meetings.forEach(m => {
      if (m.lifecycle === undefined) return;
      if (!LCV.includes(m.lifecycle)) { errors.push('اجتماع «' + m.id + '»: حالة دورة الحياة «' + m.lifecycle + '» غير معروفة.'); return; }
      if (m.lifecycle === 'completed') {
        if (!isoOk(m.finalizedAt)) errors.push('اجتماع مُنهى «' + m.id + '» بلا تاريخ إنهاء صالح (finalizedAt).');
        if (!isoOk(m.distributionApprovedAt)) errors.push('اجتماع مُنهى «' + m.id + '» بلا اعتماد توزيعة.');
        if (m.reopenActive) errors.push('اجتماع «' + m.id + '» مُنهى ومعلَّم «معاد فتحه» في آن واحد.');
      }
      if (m.lifecycle === 'legacy_approved' && !(m.legacyReview && isoOk(m.legacyReview.approvedAt))) errors.push('سجل قديم معتمد «' + m.id + '» بلا بيانات مراجعة المدير.');
      if (m.distributionApprovedAt && !isoOk(m.distributionApprovedAt)) errors.push('اجتماع «' + m.id + '»: تاريخ اعتماد التوزيعة غير صالح.');
      if (m.classAssignments !== undefined && !isArr(m.classAssignments)) errors.push('اجتماع «' + m.id + '»: classAssignments ليست قائمة.');
    });
    const aIds = new Set();
    full.auditLog.forEach((e, i) => {
      if (!e || typeof e !== 'object') { errors.push('سجل تدقيق #' + (i + 1) + ' ليس كائنًا.'); return; }
      if (!e.id || aIds.has(e.id)) errors.push('سجل تدقيق #' + (i + 1) + ': معرّف مفقود أو مكرر.'); aIds.add(e.id);
      if (!e.eventType || !e.actor) errors.push('سجل تدقيق «' + e.id + '»: eventType/actor مفقود.');
      if (!isoOk(e.timestamp)) errors.push('سجل تدقيق «' + e.id + '»: timestamp غير صالح.');
      if (!mIds.has(e.meetingId)) errors.push('سجل تدقيق «' + e.id + '» يشير إلى اجتماع غير موجود (' + e.meetingId + ').');
    });
    const st = full.settings || {};
    if (st.managerPin !== undefined && root.KTManager) { const e = root.KTManager.validateRecord(st.managerPin); if (e) errors.push(e); }
    if (st.regularitySettings !== undefined) {
      const t = st.regularitySettings && st.regularitySettings.thresholds;
      if (!t || !(root.KTMeeting ? root.KTMeeting.thresholdsOk(t) : true)) errors.push('إعدادات متابعة الانتظام (thresholds) غير صالحة.');
    }
  }

  function parseText(text) {
    let j;
    try { j = JSON.parse(text); } catch (e) { return { ok: false, error: 'الملف ليس JSON صالحًا، لذلك لا يمكن استعادته.' }; }
    if (!j || typeof j !== 'object' || isArr(j)) return { ok: false, error: 'بنية الملف غير صحيحة: ليس نسخة احتياطية من خدمة ثانوي.' };

    let kind, data, info;
    if (j.format !== undefined) {
      if (j.format !== FORMAT) return { ok: false, error: 'نوع الملف «' + j.format + '» ليس نسخة احتياطية كاملة. (ملف الأشخاص يُستورد من «إدارة بيانات الأشخاص».)' };
      if (typeof j.backupSchemaVersion !== 'number' || j.backupSchemaVersion < 1) return { ok: false, error: 'رقم إصدار النسخة الاحتياطية غير صالح.' };
      if (j.backupSchemaVersion > BACKUP_SCHEMA_VERSION) return { ok: false, error: 'إصدار النسخة الاحتياطية (' + j.backupSchemaVersion + ') أحدث مما يدعمه هذا التطبيق (' + BACKUP_SCHEMA_VERSION + '). حدّث التطبيق أولًا.', unsupported: true };
      if (typeof j.dbSchemaVersion === 'number' && j.dbSchemaVersion > DB().DB_VERSION) return { ok: false, error: 'النسخة مأخوذة من قاعدة بيانات أحدث (' + j.dbSchemaVersion + ') من هذا التطبيق (' + DB().DB_VERSION + ').', unsupported: true };
      if (!j.data || typeof j.data !== 'object') return { ok: false, error: 'النسخة الاحتياطية لا تحتوي القسم data.' };
      kind = 'v1'; data = j.data;
      info = { appVersion: j.appVersion || '', dbSchemaVersion: j.dbSchemaVersion, dataVersion: j.dataVersion, createdAt: j.createdAt || '', backupSchemaVersion: j.backupSchemaVersion, digests: j.digests || null };
    } else if (isArr(j.students) || isArr(j.meetings) || isArr(j.attendance)) {
      kind = 'legacy';
      data = { students: j.students, meetings: j.meetings, attendance: j.attendance, servants: j.servants, settings: j.settings };
      info = { appVersion: 'قديمة (قبل IndexedDB)', dataVersion: j.version || 1, createdAt: j.exportedAt || '' };
    } else {
      return { ok: false, error: 'الملف لا يشبه نسخة احتياطية من خدمة ثانوي.' };
    }

    const errors = [], warnings = [];
    ['students', 'meetings', 'attendance'].forEach(k => { if (!isArr(data[k])) errors.push('القسم «' + k + '» مفقود أو ليس قائمة.'); });
    if (data.servants !== undefined && !isArr(data.servants)) errors.push('القسم «servants» ليس قائمة.');
    if (data.settings !== undefined && (data.settings === null || typeof data.settings !== 'object' || isArr(data.settings))) errors.push('القسم «settings» ليس كائنًا.');
    if (errors.length) return { ok: false, error: errors.join(' ') };

    if (data.auditLog !== undefined && !isArr(data.auditLog)) errors.push('القسم «auditLog» ليس قائمة.');
    if (data.outreach !== undefined && !isArr(data.outreach)) errors.push('القسم «outreach» ليس قائمة.');
    if (data.rounds !== undefined && !isArr(data.rounds)) errors.push('القسم «rounds» ليس قائمة.');
    if (data.roundItems !== undefined && !isArr(data.roundItems)) errors.push('القسم «roundItems» ليس قائمة.');
    if (errors.length) return { ok: false, error: errors.join(' ') };
    /* FIX-063: التطبيق بيكتب كل الأقسام حتى لو فاضية، فملف حديث ناقص قسم معناه ملف
       ناقص أو مش من التطبيق - والاستعادة كانت بتقرا النقص كأنه «فاضي» وتمسح القسم.
       الملفات القديمة (legacy، أو إصدار 1) ما كانتش بتشيل الأقسام دي أصلًا، فما تتغيرش. */
    /* FIX-063: ملف ناقص قسم كان بيتقرا كأن القسم فاضي، والاستعادة بتمسحه. الرفض مش
       على «إصدار 2 وما فوق» بشكل أعمى: البصمات هي الدليل الأقوى (كل بناء بيكتبها
       بيغطي كل الأقسام)، ومن غيرها بنسأل إصدار التطبيق اللي كتب الملف — الجولات
       دخلت في 2.10، فبناء أقدم ما بيكتبهاش وملفه ما يترفضش. */
    if (kind === 'v1') {
      const absent = ['auditLog', 'outreach', 'rounds', 'roundItems', 'servants', 'settings'].filter(k => data[k] === undefined);
      if (absent.length) {
        const dig = info.digests || null;
        const digSays = !!dig && absent.some(k => typeof dig[k] === 'string');
        const vp = String(info.appVersion || '').split('.').map(n => parseInt(n, 10));
        const verSays = info.backupSchemaVersion >= 2 && (vp[0] > 2 || (vp[0] === 2 && vp[1] >= 10));
        if (digSays || verSays) {
          return { ok: false, error: 'الملف ناقص أقسام: ' + sectionsAr(absent) + '.\nالنسخ اللي بيعملها التطبيق بتحتوي كل الأقسام حتى لو فاضية، فغيابها معناه إن الملف ناقص أو مش من التطبيق. لم يتم تغيير أي بيانات.' };
        }
      }
    }
    const full = { students: data.students, meetings: data.meetings, attendance: data.attendance, servants: data.servants || [], auditLog: data.auditLog || [], outreach: data.outreach || [], rounds: data.rounds || [], roundItems: data.roundItems || [], settings: data.settings || {} };
    /* الافتراضات فوق بتملأ الأقسام الغايبة، فالملف بيخرج دايمًا بعشرة أقسام. الدايلوج محتاج
       يعرف إيه اللي كان موجود فعلًا في الملف عشان يقول «مش في الملف» على اللي مش موجود. */
    const present = { students: data.students !== undefined, meetings: data.meetings !== undefined, attendance: data.attendance !== undefined, servants: data.servants !== undefined, distributions: segmentCount(data.meetings || []) > 0, auditLog: data.auditLog !== undefined, outreach: data.outreach !== undefined, rounds: data.rounds !== undefined, roundItems: data.roundItems !== undefined, settings: data.settings !== undefined };

    if (kind === 'v1') {
      const sIds = checkRecords(full.students, 'مخدوم', errors);
      const mIds = checkRecords(full.meetings, 'اجتماع', errors);
      checkRecords(full.servants, 'خادم', errors);
      checkRecords(full.attendance, 'سجل حضور', errors);
      const keys = new Set();
      full.attendance.forEach((a, i) => {
        if (!a || !a.meetingId || !a.studentId) { errors.push('سجل حضور #' + (i + 1) + ': meetingId أو studentId مفقود.'); return; }
        if (!STATUSES.includes(a.status)) errors.push('سجل حضور #' + (i + 1) + ': الحالة «' + a.status + '» غير معروفة.');
        const k = a.meetingId + '|' + a.studentId;
        if (keys.has(k)) errors.push('سجل حضور مكرر لنفس الاجتماع والمخدوم (' + k + ').');
        keys.add(k);
        if (!sIds.has(a.studentId)) warnings.push('سجل حضور يشير إلى مخدوم غير موجود (' + a.studentId + ').');
        if (!mIds.has(a.meetingId)) { if (info.backupSchemaVersion >= 2) errors.push('سجل حضور يشير إلى اجتماع غير موجود (' + a.meetingId + ').'); else warnings.push('سجل حضور يشير إلى اجتماع غير موجود (' + a.meetingId + ').'); }
      });
      validateV2(full, mIds, errors, warnings, info);
      checkRecords(full.outreach, 'سجل تواصل', errors);
      full.outreach.forEach((r, i) => { if (r && typeof r === 'object' && (!r.studentId || !r.status)) errors.push('سجل تواصل #' + (i + 1) + ': studentId أو status مفقود.'); });
      /* الجولات اختيارية في أي ملف أقدم من 2.10: ملف مفيهوش الحقلين مش تالف. */
      checkRecords(full.rounds, 'جولة افتقاد', errors);
      checkRecords(full.roundItems, 'بند جولة', errors);
      full.rounds.forEach((r, i) => { if (r && typeof r === 'object' && !r.name) errors.push('جولة افتقاد #' + (i + 1) + ': الاسم مفقود.'); });
      full.roundItems.forEach((r, i) => { if (r && typeof r === 'object' && (!r.roundId || !r.studentId || !r.servantId)) errors.push('بند جولة #' + (i + 1) + ': roundId أو studentId أو servantId مفقود.'); });
    }
    if (errors.length) return { ok: false, error: 'النسخة الاحتياطية غير صالحة:\n' + errors.slice(0, 15).join('\n') + (errors.length > 15 ? '\n… و' + (errors.length - 15) + ' خطأ آخر' : '') };

    return { ok: true, kind, data: full, info, warnings: [...new Set(warnings)].slice(0, 10), counts: countsOf(full), present };
  }

  /* تحويل ما قرأناه إلى الحالة النهائية (تطبيع آمن لا يحذف شيئًا، ويزيل تكرار الحضور القديم فقط) */
  function toState(parsed) {
    const copy = JSON.parse(JSON.stringify(parsed.data));
    if (typeof root.migrate !== 'function') throw new Error('مُطبِّع البيانات غير جاهز.');
    return root.migrate(copy, { initial: null, legacyVersion: parsed.info.dataVersion || 1, fresh: false });
  }

  /* ---------- نسخة الأمان ---------- */
  async function createSafetyBackup(reason) {
    const b = await createBackup();
    const rec = { createdAt: b.createdAt, reason: reason || 'before-restore', backup: b };
    await DB().setMeta('safetyBackup', rec);
    /* نتأكد إنها اتكتبت فعلًا: نسخة أمان «اتعملت» وهي مش موجودة أسوأ من عدم عملها،
       لأن المستخدم بيطمن لاسمها وبعدين ما يلاقيهاش. */
    const back = await DB().getMeta('safetyBackup');
    if (!back || back.createdAt !== rec.createdAt) throw new Error('تعذر حفظ نسخة الأمان على الجهاز، فلم تبدأ الاستعادة.');
    return rec;
  }
  /* نسخة الأمان بتتكتب على الجهاز (مش على السحابة). بنقراها من نفس المكان اللي بتتكتب فيه،
     وبنسقط للسحابة بس لو الجهاز مفيهوش حاجة — أجهزة قديمة كانت بتخزنها هناك. */
  async function getSafetyBackup() {
    const db = DB();
    if (typeof db.getMetaAnywhere === 'function') return db.getMetaAnywhere('safetyBackup');
    return db.getMeta('safetyBackup');
  }

  /* ---------- الاستعادة ---------- */
  /* الخطوات: (1) فحص بصمات الملف إن وُجدت (2) تطبيع وفحص (3) نسخة أمان (4) كتابة ذرية (5) قراءة ما كُتب فعلًا ومقارنة محتواه سجلًا سجلًا.
     عند أي فشل: نتحقق هل بقيت البيانات كما كانت، وإلا نعيد نسخة الأمان ونتحقق منها بنفس المقارنة العميقة، ونبلغ بالنتيجة الفعلية.
     هوك الاختبار: restore(parsed, { __failAfterWrite: true }) يحاكي فشل التحقق بعد الكتابة. */
  async function restore(parsed, { safety, __failAfterWrite, fileName } = {}) {
    if (parsed.info && parsed.info.digests && parsed.info.backupSchemaVersion >= 2) {
      const got = await digestsOf(parsed.data);
      if (got) { const bad = Object.keys(got).filter(k => parsed.info.digests[k] !== undefined && got[k] !== parsed.info.digests[k]); if (bad.length) { const e = new Error('الملف تالف أو عُدِّل بعد إنشائه (اختلاف في: ' + sectionsAr(bad) + '). لم يتم أي تغيير في بياناتك.'); e.recovered = true; e.recoveryVerified = true; e.untouched = true; throw e; } }
    }
    const state = toState(parsed);
    const safetyRec = safety || await createSafetyBackup('before-restore');
    /* مدخلات سطر السجل: محتاجة في مسار الاسترجاع كمان عشان سطر «اترجعت». */
    let entryId = '', countsKey = '', actor = '';
    try {
      /* FIX-058: الاستعادة إعادة إنشاء صريحة — عملياتها بتحمل restore=true، وهي
         الوحيدة اللي بتعدّي على صف اتمسح على جهاز تاني وتمسح أثره. */
      const dm = D();
      /* السطر بيتكتب جوّه نفس المعاملة اللي بتكتب البيانات: انهيار بعد الالتزام
         بيسب استعادة حقيقية وسطرها معاها، مش استعادة من غير سطر. */
      actor = (root.KTData && root.KTData.me && root.KTData.me() && root.KTData.me().name) || 'أمين الخدمة';
      countsKey = ['students', 'servants', 'meetings', 'attendance', 'distributions', 'auditLog', 'outreach', 'rounds', 'roundItems', 'settings'].map(k => k + ':' + ((parsed.counts || {})[k] || 0)).join(',');
      entryId = contentId('AU-restore-', ['restore', fileName || '', parsed.info.createdAt || '', countsKey, actor]);
      const at = stamp();
      const entry = { id: entryId, eventType: 'restore', source: 'client', timestamp: at, at, actor, fileName: fileName || '', fromBackupAt: parsed.info.createdAt || '', counts: parsed.counts || null };
      if (typeof dm.setRestoreMode === 'function') dm.setRestoreMode(true);
      let counts;
      try { counts = await dm.replaceAll(state, { lastRestore: { at, kind: parsed.kind, from: parsed.info.createdAt || '' } }, { restore: { entry } }); }
      finally { if (typeof dm.setRestoreMode === 'function') dm.setRestoreMode(false); }
      const cur = await D().readAll();
      /* REV-164: سجل العمليات ملحق — بيزيد سطر واحد، فمقارنة محتواه بالملف كانت
         هتقول «فشلت الاستعادة» على استعادة نجحت. المقارنة بتستثنيه، والتحقق منه
         بيبقى على السطر نفسه: لازم يبقى موجود مرة واحدة. */
      const diff = __failAfterWrite ? ['simulated'] : diffParts(cur, state, { server: true }).filter(k => k !== 'auditLog');
      if (diff.length) throw new Error('التحقق بعد الحفظ لقى فرق في: ' + sectionsAr(diff) + '.');
      const logged = (cur.auditLog || []).filter(r => r && r.id === entryId).length;
      if (!__failAfterWrite && logged !== 1) throw new Error('سجل العمليات ما اتسجلش فيه سطر الاستعادة (لقيت ' + logged + ' سطر).');
      return { counts, safetyAt: safetyRec.createdAt, verified: true, contentVerified: STORES.concat(['settings']) };
    } catch (e) {
      let recovered = false, verified = false, rollbackEntry = null;
      try {
        const exp = safetyRec.backup.data; const target = { ...exp, auditLog: exp.auditLog || [], outreach: exp.outreach || [], rounds: exp.rounds || [], roundItems: exp.roundItems || [], version: exp.version || safetyRec.backup.dataVersion };
        let cur = await D().readAll();
        /* REV-164: لو سطر الاستعادة اتكتب فعلًا (الكتابة التزمت والتحقق هو اللي فشل)،
           السطر بيفضل — السجل ملحق — وبنضيف سطر تاني يقول إن البيانات اترجعت. الحدثين
           حصلوا فعلًا، والسجل بيقول الاتنين. */
        if ((cur.auditLog || []).some(r => r && r.id === entryId)) {
          const at2 = stamp();
          rollbackEntry = {
            id: contentId('AU-restore-', ['restore-rolled-back', fileName || '', parsed.info.createdAt || '', countsKey, actor, entryId]),
            eventType: 'restore', source: 'client', timestamp: at2, at: at2, actor,
            fileName: fileName || '', fromBackupAt: parsed.info.createdAt || '', counts: parsed.counts || null,
            rolledBack: true, restores: entryId, reason: String((e && e.message) || '').slice(0, 300),
          };
        }
        const needsRollback = diffParts(cur, target, { server: true }).filter(k => k !== 'auditLog').length > 0;
        /* سطر «اترجعت» بيتكتب حتى لو البيانات ما احتاجتش إعادة كتابة: الحدث حصل، والسجل بيقوله. */
        if (needsRollback || rollbackEntry) {
          /* FIX-058: الكتابة دي استعادة كمان، فلازم تحمل restore=true وإلا السيرفر بيرفض
             الـput على صف عنده tombstone (اتمسح على جهاز تاني)، والاسترجاع يبقى محليًا
             كامل وعلى السيرفر ناقص. الالتفاف هنا كان ناقص — كان على الاستعادة بس. */
          const dmr = D();
          if (typeof dmr.setRestoreMode === 'function') dmr.setRestoreMode(true);
          try { await D().replaceAll(JSON.parse(JSON.stringify(target)), {}, rollbackEntry ? { restore: { entry: rollbackEntry } } : {}); }
          finally { if (typeof dmr.setRestoreMode === 'function') dmr.setRestoreMode(false); }
          cur = await D().readAll();
        }
        /* التحقق من الاسترجاع بيستثني السجل من المقارنة بالملف (السجل ملحق)، وبيتحقق منه
           بدقة: سطر «اترجعت» لازم يكون موجود مرة واحدة بالظبط، مش بس «المقارنة عدت». */
        recovered = true;
        verified = diffParts(cur, target, { server: true }).filter(k => k !== 'auditLog').length === 0
          && (!rollbackEntry || (cur.auditLog || []).filter(r => r && r.id === rollbackEntry.id).length === 1);
      } catch (_) { /* سنبلغ المستخدم بالحقيقة */ }
      const ok = recovered && verified;
      const err = new Error('فشلت الاستعادة. ' + (ok ? 'أُعيدت بياناتك السابقة وتم التحقق من محتواها بالكامل.' : recovered ? 'أُعيدت نسخة الأمان لكن تعذر التحقق الكامل من محتواها؛ استخدم «استرجاع نسخة الأمان» وراجع بياناتك.' : 'تعذر التأكد من حالة البيانات؛ استخدم «استرجاع نسخة الأمان» من الإعدادات.') + ' السبب: ' + (e && e.message || ''));
      err.cause = e; err.recovered = ok; err.recoveryVerified = verified;
      throw err;
    }
  }

  async function restoreSafetyBackup() {
    const rec = await getSafetyBackup();
    if (!rec || !rec.backup) throw new Error('لا توجد نسخة أمان محفوظة.');
    const parsed = parseText(JSON.stringify(rec.backup));
    if (!parsed.ok) throw new Error('نسخة الأمان غير صالحة: ' + parsed.error);
    /* نسخة أمان جديدة لوضع الحالي قبل الرجوع، فلا يضيع شيء */
    const cur = await createSafetyBackup('before-safety-restore');
    const r = await restore(parsed, { safety: cur });
    /* نُبقي النسخة القديمة محفوظة أيضًا */
    return r;
  }

  root.KTBackup = {
    FORMAT, BACKUP_SCHEMA_VERSION, APP_VERSION,
    filename, createBackup, exportDownload, triggerDownload, parseText, toState, createSafetyBackup, getSafetyBackup, restore, restoreSafetyBackup, countsOf, canon, canonParts, diffParts, digestsOf
  };
})(typeof window !== 'undefined' ? window : globalThis);


