/* خدمة ثانوي — خدمة التواصل والافتقاد (outreach-service.js)
 *
 * منطق نقي + سجلات التاريخ (مخزن outreach). لا واجهة هنا.
 * مبادئ ملزمة:
 *  - كل مخدوم يحصل على رسالة فردية خاصة؛ لا مجموعات ولا قوائم مستلمين تظهر لأحد.
 *  - المصدر الوحيد للرقم هو whatsappNumber الصريح للمخدوم (لا رقم تواصل ولا أرقام أقارب ولا أي رقم بديل).
 *  - الحالات صادقة: «تم الإرسال» تأكيد يدوي من الخادم وليست تأكيدًا من واتساب؛ لا «تم التسليم» ولا «تمت القراءة».
 */
(function (root) {
  'use strict';
  const C = () => root.KTContacts;

  const STATUSES = ['prepared', 'opened', 'sent_confirmed', 'skipped', 'canceled', 'failed_to_open'];
  const STATUS_LABELS = {
    prepared: 'جاهز (لم تُفتح المحادثة)',
    opened: 'فُتحت المحادثة — بانتظار تأكيدك',
    sent_confirmed: 'أكّد الخادم الإرسال يدويًا',
    skipped: 'تم التخطي',
    canceled: 'أُلغيت العملية قبل الوصول إليه',
    failed_to_open: 'تعذر فتح واتساب'
  };
  const STATUS_CHIP = { prepared: '', opened: 'navy', sent_confirmed: 'green', skipped: 'orange', canceled: '', failed_to_open: 'red' };
  const MAX_URL_LEN = 2000;     // روابط أطول قد ترفضها بعض المتصفحات/التطبيقات

  const uidFn = p => (typeof root.uid === 'function' ? root.uid(p) : p + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7));
  const norm = s => (typeof root.normAr === 'function' ? root.normAr(s) : String(s || '').toLowerCase());
  const nowIso = () => new Date().toISOString();
  const newBatchId = () => uidFn('B');

  /* مرشحات الاختيار — كلها AND. status: active|inactive|all ، wa: ''|valid|missing|invalid */
  function filterStudents(students, f) {
    const q = norm(f.q || ''), qd = C().digitsKey(f.q || '');
    return students.filter(s => {
      const active = s.active !== false;
      if (f.status === 'active' && !active) return false;
      if (f.status === 'inactive' && active) return false;
      if (f.grade && s.grade !== f.grade) return false;
      if (f.education && (f.education === '__none' ? !!s.education : s.education !== f.education)) return false;
      if (f.wa && C().channelStatus(s).status !== f.wa) return false;
      if (q || qd) {
        const byName = q && norm(s.name).includes(q);
        const byPhone = qd.length > 0 && [s.whatsappNumber, s.contactNumber].some(n => C().digitsKey(n).includes(qd));
        if (!byName && !byPhone) return false;
      }
      return true;
    }).sort((a, b) => String(a.name).localeCompare(String(b.name), 'ar'));
  }

  /* ملخص المستلمين المحددين */
  function summarize(selected) {
    const out = { total: selected.length, valid: 0, missing: 0, invalid: 0, sms: 0, canPrepare: 0 };
    selected.forEach(s => { const st = C().channelStatus(s); out[st.status]++; if (st.status === 'valid' && st.channel === 'sms') out.sms++; });
    out.canPrepare = out.valid; return out;
  }

  /* يجهّز قائمة الإرسال: صالحو الواتساب فقط، لكل منهم رسالة شخصية ورابط. لا يستبدل رقمًا بآخر أبدًا. */
  function buildQueue(selected, template) {
    const queue = [], excluded = [];
    selected.forEach(s => {
      const st = C().channelStatus(s);
      if (st.status !== 'valid') { excluded.push({ student: s, reason: st.label }); return; }
      const r = C().renderMessage(template, s);
      const sms = st.channel === 'sms';
      const url = sms ? C().smsUrl(st.number, r.text) : C().waUrl(s.whatsappNumber, r.text);
      queue.push({ student: s, message: r.text, url, channel: sms ? 'sms' : 'whatsapp', number: sms ? st.number : String(s.whatsappNumber || ''), smsParts: sms ? smsParts(r.text) : 0, missing: r.missing, tooLong: url.length > MAX_URL_LEN, international: st.international });
    });
    return { queue, excluded };
  }

  /* عدد رسائل SMS التقريبي: نص عربي/إيموجي = 70 حرفًا للرسالة الواحدة (67 لكل جزء عند التقسيم)، ونص لاتيني بحت = 160 (153) */
  function smsParts(text) {
    const t = String(text || ''), uni = /[^\u0000-\u007f]/.test(t), one = uni ? 70 : 160, per = uni ? 67 : 153;
    return t.length <= one ? 1 : Math.ceil(t.length / per);
  }

  /* التحقق من الرسالة قبل المتابعة: { errors[], warnings[] } */
  function validateMessage(template, selected) {
    const errors = [], warnings = [];
    if (!String(template || '').trim()) errors.push('اكتب نص الرسالة أولًا.');
    const tv = C().templateVariables(template);
    if (tv.unsupported.length) warnings.push('متغيرات غير مدعومة ستظهر كما هي في الرسالة: ' + tv.unsupported.join('، ') + '. المدعوم: ' + Object.keys(C().VARIABLES).join('، ') + '.');
    const noName = selected.filter(s => !String(s.name || '').trim());
    if (noName.length && tv.used.includes('{اسم المخدوم}')) warnings.push(noName.length + ' مخدوم بلا اسم؛ سيظهر مكان الاسم فارغًا.');
    if (tv.used.includes('{نوع التعليم}')) { const n = selected.filter(s => !s.education).length; if (n) warnings.push(n + ' مخدوم نوع تعليمهم غير محدد؛ سيظهر مكان {نوع التعليم} فارغًا لهم.'); }
    return { errors, warnings };
  }

  /* ---------- السجلات ---------- */
  /* extra (اختياري): حقول إضافية تُدمج في السجل — مثل kind='birthday' وبيانات عيد الميلاد (v2.3).
     السجلات القديمة بلا kind تُعامل كتواصل عام. */
  function makeRecord(student, template, message, batchId, status, extra) {
    const t = nowIso(), st = C().channelStatus(student), sms = st.channel === 'sms';
    const rec = {
      id: uidFn('O'), studentId: student.id, studentName: String(student.name || ''), grade: student.grade || '', education: student.education || '',
      channel: sms ? 'sms' : 'whatsapp', whatsappNumber: sms ? String(st.number || '') : String(student.whatsappNumber || ''), waNumber: st.international || '',
      template: String(template || ''), message: String(message || ''), batchId, status, notes: '', createdAt: t, updatedAt: t
    };
    if (extra && typeof extra === 'object') Object.assign(rec, extra);
    if (status === 'opened') rec.openedAt = t;
    return rec;
  }
  /* فتح المحادثة يُختم openedAt مرة واحدة (أول فتح)، والتأكيد اليدوي يُختم confirmedAt. فتح الرابط ≠ إرسال. */
  function setStatus(rec, status) {
    const t = nowIso();
    if (status === 'opened' && !rec.openedAt) rec.openedAt = t;
    if (status === 'sent_confirmed' && !rec.confirmedAt) rec.confirmedAt = t;
    rec.status = status; rec.updatedAt = t; return rec;
  }

  function filterHistory(records, f) {
    const q = norm(f.q || ''), qd = C().digitsKey(f.q || '');
    return records.filter(r => {
      if (f.status && r.status !== f.status) return false;
      if (f.grade && r.grade !== f.grade) return false;
      if (f.kind === 'birthday' && r.kind !== 'birthday') return false;
      if (f.kind === 'general' && r.kind === 'birthday') return false;
      const dt = new Date(r.createdAt), day = isNaN(dt) ? '' : dt.getFullYear() + '-' + String(dt.getMonth() + 1).padStart(2, '0') + '-' + String(dt.getDate()).padStart(2, '0');   // يوم محلي
      if (f.from && day < f.from) return false;
      if (f.to && day > f.to) return false;
      if (q || qd) { const hit = (q && norm(r.studentName).includes(q)) || (qd.length > 0 && C().digitsKey(r.whatsappNumber).includes(qd)); if (!hit) return false; }
      return true;
    }).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  }

  /* آخر مرة أكّد فيها الخادم الإرسال لكل مخدوم (تواصل عام فقط، دون تهنئات أعياد الميلاد): Map(studentId → ISO) */
  function lastSentMap(records) {
    const m = new Map();
    (records || []).forEach(r => {
      if (!r || r.status !== 'sent_confirmed' || r.kind === 'birthday') return;
      const t = r.confirmedAt || r.updatedAt || r.createdAt; if (!t) return;
      if (!m.has(r.studentId) || String(t) > String(m.get(r.studentId))) m.set(r.studentId, t);
    });
    return m;
  }

  /* اسم الجولة في شيب السجل: «جولة» مرة واحدة. الاسم اللي بيبدأ بـ«جولة» أصلًا (زي
     «جولة افتقاد 23/12») ما يتكررش قبله، والاسم اللي ما بيبدأش بيها (زي «افتقاد الاجتماع»)
     بياخدها مرة. الشيب نفسه بيفضل بيقول إن السجل ده جوه جولة. */
  function roundChipLabel(name) {
    const n = String(name == null ? '' : name).replace(/\s+/g, ' ').trim();
    if (!n) return '';
    return /^جولة(\s|$)/.test(n) ? n : 'جولة ' + n;
  }
  root.KTOutreach = { STATUSES, STATUS_LABELS, STATUS_CHIP, MAX_URL_LEN, newBatchId, filterStudents, summarize, buildQueue, validateMessage, makeRecord, setStatus, filterHistory, lastSentMap, smsParts, roundChipLabel };
})(typeof window !== 'undefined' ? window : globalThis);


