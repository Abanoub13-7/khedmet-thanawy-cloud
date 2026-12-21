/* خدمة ثانوي — مسودات محلية (خطة المرحلة الثالثة 3.6)
   نص المستخدم اللي لسه ما اتحفظش، على الجهاز بس: مش بيتسجل على السيرفر ولا بيدخل الطابور.
   الاستثناء الوحيد لقاعدة «الخروج بيفضي الجلسة والطابور»: المسودة بتفضل بعد تسجيل الخروج،
   ومفتاحها فيه معرّف الحساب فحساب تاني على نفس الجهاز ما يشوفهاش ولا يورثها.
   بتتمسح بحاجتين بس: حفظ ناجح، أو المستخدم بنفسه (تجاهل التعديل، أو «امسح المسودات» في الإعدادات).
   الشكل على القرص: localStorage['kt-draft-v1:<account>:<kind>:<id>'] = {"at":"<ISO>","v":<القيمة>} */
(function (root) {
  'use strict';
  const BASE = 'kt-draft-v1';
  const DEBOUNCE_MS = 400;
  const MAX_CHARS = 200000;                 /* مسودة أكبر من كده مش مسودة، ده استيراد */
  const LEGACY_EXAM = 'kt_exam_draft_';     /* مسودة الامتحان القديمة (قبل التوحيد) */
  const timers = {};
  const pending = {};

  const scope = () => {
    try {
      const id = root.KTData && typeof root.KTData.accountScopeId === 'function' ? root.KTData.accountScopeId() : '';
      return id || 'anon';
    } catch (_) { return 'anon'; }
  };
  const key = (kind, id) => BASE + ':' + scope() + ':' + String(kind) + ':' + String(id == null ? 'new' : id);
  const prefix = () => BASE + ':' + scope() + ':';

  function write(kind, id, value) {
    try {
      const text = JSON.stringify({ at: new Date().toISOString(), v: value });
      if (text.length > MAX_CHARS) return false;
      localStorage.setItem(key(kind, id), text);
      return true;
    } catch (_) { return false; }          /* ممتلئ أو ممنوع: المسودة تفشل بهدوء، والحفظ نفسه ما يتأثرش */
  }
  function set(kind, id, value) {
    const k = key(kind, id);
    pending[k] = { kind, id, value };
    clearTimeout(timers[k]);
    timers[k] = setTimeout(() => { delete timers[k]; const p = pending[k]; delete pending[k]; if (p) write(p.kind, p.id, p.value); }, DEBOUNCE_MS);
  }
  function setNow(kind, id, value) { const k = key(kind, id); clearTimeout(timers[k]); delete timers[k]; delete pending[k]; return write(kind, id, value); }
  function flush() { Object.keys(pending).forEach(k => { const p = pending[k]; clearTimeout(timers[k]); delete timers[k]; delete pending[k]; write(p.kind, p.id, p.value); }); }
  function get(kind, id) {
    try { const raw = localStorage.getItem(key(kind, id)); if (!raw) return null; const r = JSON.parse(raw); return r && typeof r === 'object' && 'v' in r ? r : null; } catch (_) { return null; }
  }
  function value(kind, id) { const r = get(kind, id); return r ? r.v : null; }
  function clear(kind, id) {
    const k = key(kind, id);
    clearTimeout(timers[k]); delete timers[k]; delete pending[k];
    try { localStorage.removeItem(k); } catch (_) { }
  }
  /* كل مسودات الحساب الحالي، الأحدث الأول، وبالعمر — القائمة في الإعدادات بتعرض دي */
  function list(kindFilter) {
    const out = [], p = prefix();
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (!k || k.indexOf(p) !== 0) continue;
        const rest = k.slice(p.length).split(':');
        const kind = rest.shift();
        const id = rest.join(':');
        if (kindFilter && kind !== kindFilter) continue;
        let rec = null, size = 0;
        try { const raw = localStorage.getItem(k); rec = raw ? JSON.parse(raw) : null; size = raw ? raw.length : 0; } catch (_) { }
        out.push({ kind, id, at: (rec && rec.at) || '', size, value: rec ? rec.v : null });
      }
    } catch (_) { }
    return out.sort((a, b) => String(b.at).localeCompare(String(a.at)));
  }
  function newest(kind) { const l = list(kind); return l.length ? l[0] : null; }
  /* المستخدم بنفسه: بيشيل كل مسودات الحساب الحالي */
  function clearAll() { list().forEach(d => clear(d.kind, d.id)); }
  /* مسودة الامتحان القديمة كانت بمفتاح واحد لكل الأجهزة وبدون حساب: بنقراها مرة، ننقلها للشكل
     الجديد تحت الحساب الحالي، وبنشيل القديمة بعد ما اتنسخت. */
  function adoptLegacyExam(id) {
    try {
      const raw = localStorage.getItem(LEGACY_EXAM + (id || 'new'));
      if (!raw) return null;
      const v = JSON.parse(raw);
      setNow('exam', id || 'new', v);
      localStorage.removeItem(LEGACY_EXAM + (id || 'new'));
      return v;
    } catch (_) { return null; }
  }
  function anyLegacyExam() {
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.indexOf(LEGACY_EXAM) === 0) {
          const id = k.slice(LEGACY_EXAM.length);
          const v = adoptLegacyExam(id);
          if (v) return v;
        }
      }
    } catch (_) { }
    return null;
  }
  function examValue(id) {
    const v = value('exam', id);
    if (v != null) return v;
    const legacy = adoptLegacyExam(id);
    if (legacy != null) return legacy;
    return anyLegacyExam();
  }

  root.KTDrafts = { set, setNow, get, value, clear, list, newest, clearAll, flush, examValue, keyOf: key };
})(window);
