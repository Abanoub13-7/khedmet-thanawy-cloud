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

  /* مفيش حساب = مفيش مسودة: ما نكتبش في دلو مشترك يستطيع أي حساب تاني يقراه */
  const scope = () => {
    try {
      const id = root.KTData && typeof root.KTData.accountScopeId === 'function' ? root.KTData.accountScopeId() : '';
      return id ? String(id) : '';
    } catch (_) { return ''; }
  };
  const key = (kind, id) => { const sc = scope(); if (!sc) return ''; return BASE + ':' + sc + ':' + String(kind) + ':' + String(id == null ? 'new' : id); };
  const prefix = () => { const sc = scope(); return sc ? BASE + ':' + sc + ':' : ''; };

  function writeKey(k, value) {
    if (!k) return false;
    try {
      const text = JSON.stringify({ at: new Date().toISOString(), v: value });
      if (text.length > MAX_CHARS) return false;
      localStorage.setItem(k, text);
      return true;
    } catch (_) { return false; }          /* ممتلئ أو ممنوع: المسودة تفشل بهدوء، والحفظ نفسه ما يتأثرش */
  }
  function write(kind, id, value) { return writeKey(key(kind, id), value); }
  /* المفتاح بيتحسب وقت set، مش وقت الكتابة: لو الحساب اتغيّر في الـ400 مللي، مسودة A ما تتكتبش
     تحت B. ده كان بيضيّع شغل A ويسلّمه لحساب تاني على نفس الجهاز. */
  function set(kind, id, value) {
    const k = key(kind, id);
    if (!k) return false;
    pending[k] = { k, value };
    clearTimeout(timers[k]);
    timers[k] = setTimeout(() => { delete timers[k]; const p = pending[k]; delete pending[k]; if (p) writeKey(p.k, p.value); }, DEBOUNCE_MS);
    return true;
  }
  /* الكتابة العادية بتحافظ على أساس المسودة: الأساس بيتحسب أول مرة، وبيفضل زي ما هو بعد كده.
     لو الأساس اتحدّث مع كل تعديل، مسودة قديمة كانت هتتصلّح لوحدها بعد أول ضغطة. */
  function setKeepingBase(kind, id, v, currentHash) {
    /* اللي في الـdebounce هو الأحدث: لو قرينا المخزن بس، تعديلين ورا بعض في أقل من ٤٠٠ مللي
       كان التاني ياخد أساسًا جديد ويصلّح أساس المسودة من غير ما حد يشوف التحذير. */
    const k = key(kind, id);
    const cur = (k && pending[k]) ? pending[k].value : value(kind, id);
    const base = (cur && cur.base && cur.base.hash) ? cur.base : { hash: currentHash || '', at: new Date().toISOString() };
    return set(kind, id, Object.assign({}, v, { base }));
  }
  function setNow(kind, id, value) { const k = key(kind, id); if (!k) return false; clearTimeout(timers[k]); delete timers[k]; delete pending[k]; return writeKey(k, value); }
  function flush() { Object.keys(pending).forEach(k => { const p = pending[k]; clearTimeout(timers[k]); delete timers[k]; delete pending[k]; writeKey(p.k, p.value); }); }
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
    if (!p) return out;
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
  /* المسودة القديمة بتتحوّل مرة واحدة: بنكتب الجديدة الأول، وبنشيل القديمة بعد ما الكتابة تنجح.
     لو الكتابة فشلت (مساحة/منع)، القديمة تفضل مكانها وتظهر في قائمة الإعدادات — مش تضيع. */
  const legacyNewer = {};
  const BLOCKED_KEY = 'kt-draft-legacy-blocked-v1';
  function readBlocked() { try { const raw = localStorage.getItem(BLOCKED_KEY); const a = raw ? JSON.parse(raw) : []; return Array.isArray(a) ? a.filter(x => typeof x === 'string') : []; } catch (_) { return []; } }
  function writeBlocked(list) { try { localStorage.setItem(BLOCKED_KEY, JSON.stringify(list)); } catch (_) { } }
  function adoptLegacyExam(id) {
    const k = id || 'new';
    try {
      const raw = localStorage.getItem(LEGACY_EXAM + k);
      if (!raw) return null;
      const v = JSON.parse(raw);
      /* مسودة أحدث موجودة لنفس الامتحان: القديمة ما تتكتبش فوقها وما تتمسحش. الأحدث هو اللي
         بيفتح، والقديمة تفضل ظاهرة في الإعدادات لحد ما المستخدم يقرر. */
      if (value('exam', k) != null) { legacyNewer[k] = true; const b = readBlocked(); if (b.indexOf(k) < 0) { b.push(k); writeBlocked(b); } return null; }
      if (!setNow('exam', k, v)) return null;      /* ما اتحفظتش: ما نمسحش القديمة */
      localStorage.removeItem(LEGACY_EXAM + k);
      return v;
    } catch (_) { return null; }
  }
  /* القديمة اللي ليها مسودة أحدث: ظاهرة، وما اتنقلتش، وما اتمسحتش */
  /* الحالة دي بتفضل بعد إعادة التحميل: مسودة قديمة ليها مسودة أحدث لازم تفضل معروضة كده،
     مش ترجع «لسه ما اتنقلتش» أول ما الصفحة تتعاد. */
  function legacyBlocked() {
    const all = readBlocked().concat(Object.keys(legacyNewer));
    const out = [];
    all.forEach(k => { if (out.indexOf(k) < 0 && localStorage.getItem(LEGACY_EXAM + k) != null) out.push(k); });
    if (readBlocked().some(k => localStorage.getItem(LEGACY_EXAM + k) == null)) {
      writeBlocked(readBlocked().filter(k => localStorage.getItem(LEGACY_EXAM + k) != null));
    }
    return out;
  }
  function clearLegacy() {
    let n = 0;
    legacyKeys().forEach(id => { try { localStorage.removeItem(LEGACY_EXAM + id); n++; delete legacyNewer[id]; } catch (_) { } });
    writeBlocked([]);
    return n;
  }
  function legacyKeys() {
    const out = [];
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.indexOf(LEGACY_EXAM) === 0) out.push(k.slice(LEGACY_EXAM.length));
      }
    } catch (_) { }
    return out;
  }
  /* كنّاس أول ما الحساب يبقى معروف: كل مسودة قديمة تتحوّل تحت الحساب الحالي */
  function sweepLegacy() {
    if (!scope()) return 0;
    let n = 0;
    legacyKeys().forEach(id => { if (adoptLegacyExam(id) != null) n++; });
    return n;
  }
  /* بالمعرّف بس: مسودة E9 ما تفتحش وانت بتعدّل E1 */
  function examValue(id) {
    const v = value('exam', id);
    if (v != null) return v;
    return adoptLegacyExam(id);
  }
  function legacyLeft() { return legacyKeys().length; }

  root.KTDrafts = { set, setNow, setKeepingBase, get, value, clear, list, newest, clearAll, flush, examValue, sweepLegacy, legacyLeft, legacyBlocked, clearLegacy, keyOf: key };

  /* آخر ٤٠٠ مللي: الكتابة تتم قبل ما الصفحة تختفي (قفل التاب، تبديل التطبيق، الخروج) */
  const flushNow = () => { try { flush(); } catch (_) { } };
  root.addEventListener('pagehide', flushNow);
  root.addEventListener('beforeunload', flushNow);
  if (root.document && root.document.addEventListener) {
    root.document.addEventListener('visibilitychange', () => { if (root.document.hidden) flushNow(); });
  }
  /* أول ما الحساب يبقى معروف: كنّاس المسودات القديمة */
  root.addEventListener('kt:ready', () => { try { sweepLegacy(); } catch (_) { } });
})(window);
