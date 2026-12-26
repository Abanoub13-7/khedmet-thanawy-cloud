/* خدمة ثانوي — أرقام التواصل والواتساب (contacts.js)
 *
 * مسؤوليات هذا الملف (دوال نقية بلا واجهة، تعمل أيضًا خارج المتصفح):
 *  - فحص وتطبيع أرقام الهاتف المصرية (محلي 01xxxxxxxxx ↔ دولي 201xxxxxxxxx) دون المساس بالقيمة الأصلية المخزّنة.
 *  - ترحيل بيانات المخدومين القديمة (phone / phoneOwner) إلى الحقول الجديدة بأمان وبدون تكرار (idempotent).
 *  - رابط واتساب wa.me وقالب الرسالة المخصّصة ({اسم المخدوم} …).
 *  - (v2.3) لا يوجد أي رقم «واتساب خادم مرسل» في النظام: روابط click-to-chat تفتح حساب واتساب النشط على جهاز الخادم،
 *    والموقع لا يستطيع فرض رقم المرسل. رقم المخدوم المستلم هو الوجهة الوحيدة. القيمة التجريبية القديمة تُزال عند الترحيل.
 *
 * حقول المخدوم الجديدة:
 *   whatsappNumber        رقم واتساب المخدوم (كما أدخله المستخدم) — الحقل الوحيد المؤهل للمراسلة.
 *   contactNumber         رقم التواصل العادي.
 *   sameWhatsappContact   true = رقم التواصل مطابق دائمًا لرقم الواتساب.
 *   additionalPhones[]    [{ id, number, ownerType, relationship, notes }]
 *   legacyPhone / legacyPhoneOwner   نسخة محفوظة من الحقلين القديمين وقت الترحيل (لا تُحذف).
 *   phoneNeedsReview      true = الرقم القديم بلا صاحب محدد؛ اعتُبر رقم المخدوم افتراضيًا ويُنصح بمراجعته.
 *   contactSchema         1 = تم ترحيل السجل (علامة منع التكرار).
 *   phone / phoneOwner    حقلان قديمان يبقيان كمرآة لرقم التواصل لتوافق الأدوات القديمة.
 */
(function (root) {
  'use strict';

  const CONTACT_SCHEMA = 1;
  /* v2.2 كان يحفظ «رقم واتساب الخادم» (قيمة تجريبية) تحت هذا المفتاح. v2.3 أنهى هذا الإعداد نهائيًا: لا يقرؤه ولا يعرضه ولا
     يستخدمه؛ الموقع لا يستطيع فرض رقم المرسل أصلًا. يُعرَّف المفتاح هنا فقط ليُزال عند الترحيل/الاستعادة. */
  const LEGACY_SENDER_KEY = 'outreachWhatsappNumber';
  const OWNER_TYPES = ['المخدوم نفسه', 'الأب', 'الأم', 'الأخ', 'الأخت', 'أحد الأقارب', 'شخص آخر'];
  const SELF_OWNER = 'المخدوم نفسه';
  const DEFAULT_RELATION = { 'الأب': 'والد المخدوم', 'الأم': 'والدة المخدوم', 'الأخ': 'أخو المخدوم', 'الأخت': 'أخت المخدوم' };
  const VARIABLES = {
    /* الاسم الأول بس: «مساء الخير يا انطونيوس»، مش «انطونيوس رفعت». نفس القاعدة اللي التحية
       في الرئيسية بتستخدمها. قايمة اختيار المخدومين بتفضل بالاسم الكامل عشان تفرّق بينهم. */
    '{اسم المخدوم}': s => (String(s.name || '').replace(/\s+/g, ' ').trim().split(' ')[0] || ''),
    '{اسم الفصل}': s => String(s.grade || '').trim(),
    '{نوع التعليم}': s => String(s.education || '').trim()
  };

  const genId = prefix => (typeof root.uid === 'function' ? root.uid(prefix)
    : prefix + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7));

  /* ---------- الأرقام ---------- */
  function latinDigits(s) {
    return String(s == null ? '' : s)
      .replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d))
      .replace(/[۰-۹]/g, d => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d));
  }

  /* يفحص رقمًا مصريًا ويعيد { ok, empty, national, international, kind, error }.
     لا يغيّر النص الأصلي؛ الاستدعاء فقط يحسب الصيغ المشتقة. */
  function parsePhone(value, opts) {
    const allowLandline = !!(opts && opts.allowLandline);
    const raw = String(value == null ? '' : value).trim();
    if (!raw) return { ok: false, empty: true, error: '' };
    let s = latinDigits(raw).replace(/[\s\-().\u200e\u200f\u202a-\u202e\u00a0]/g, '');
    const plus = s.startsWith('+');
    if (plus) s = s.slice(1);
    if (!/^\d+$/.test(s)) return { ok: false, error: 'الرقم يحتوي على رموز غير مسموحة. استخدم الأرقام فقط (مع + أو مسافات إن لزم).' };
    let intl = plus;
    if (s.startsWith('00')) { s = s.slice(2); intl = true; }
    let national;
    if (s.startsWith('20') && s.length >= 11 && s[2] !== '0') national = '0' + s.slice(2);
    else if (intl) return { ok: false, error: 'الرقم ليس رقمًا مصريًا. يجب أن يبدأ بـ +20 أو 0020.' };
    else if (/^1[0125]\d{8}$/.test(s)) national = '0' + s;
    else national = s;
    if (/^01[0125]\d{8}$/.test(national)) return { ok: true, kind: 'mobile', national, international: '2' + national, display: national };
    if (allowLandline && /^0(?:2\d{8}|3\d{7}|[4-9]\d{8})$/.test(national)) return { ok: true, kind: 'landline', national, international: '2' + national, display: national };
    if (/^01\d+$/.test(national) && !/^01[0125]/.test(national)) return { ok: false, error: 'رقم الموبايل المصري يبدأ بـ 010 أو 011 أو 012 أو 015.' };
    if (/^01/.test(national)) return { ok: false, error: 'رقم الموبايل المصري يتكوّن من 11 رقمًا (مثال: 01012345678).' };
    return { ok: false, error: allowLandline ? 'اكتب رقم موبايل مصريًا صحيحًا (مثال: 01012345678) أو رقم أرضي مصري.' : 'اكتب رقم موبايل مصريًا صحيحًا (مثال: 01012345678).' };
  }
  const isValidMobile = v => parsePhone(v).ok;
  const waNumber = v => { const p = parsePhone(v); return p.ok ? p.international : ''; };
  /* رابط wa.me الرسمي: الرقم الدولي بلا + ، والنص مُرمَّز. يعيد '' للرقم غير الصالح. */
  function waUrl(number, message) {
    const intl = waNumber(number); if (!intl) return '';
    return 'https://wa.me/' + intl + (message ? '?text=' + encodeURIComponent(message) : '');
  }
  /* رسائل SMS (v2.7): احتياطي فقط للمخدوم الذي عليه علامة «لا يوجد واتساب على رقمه». رقمه هو رقم تواصله ثم رقم واتساب المسجل، ولا تُستخدم أرقام الأقارب. */
  const smsSource = s => (s && String(s.contactNumber || '').trim()) || (s && String(s.whatsappNumber || '').trim()) || (s && String(s.phone || '').trim()) || '';
  /* sms: رابط يعمل على أندرويد وآيفون: الرقم بصيغة دولية مع + ثم ?&body= ونص مُرمَّز */
  function smsUrl(number, message) {
    const p = parsePhone(number); if (!p.ok || p.kind !== 'mobile') return '';
    return 'sms:+' + p.international + (message ? '?&body=' + encodeURIComponent(message) : '');
  }
  /* حالة قناة الإرسال للمخدوم: واتساب افتراضيًا، أو SMS إن كانت علامة noWhatsapp مفعّلة. */
  function channelStatus(s) {
    if (s && s.noWhatsapp === true) {
      const raw = smsSource(s);
      if (!raw) return { channel: 'sms', status: 'missing', label: 'لا يوجد رقم موبايل للـ SMS' };
      const p = parsePhone(raw);
      return p.ok && p.kind === 'mobile' ? { channel: 'sms', status: 'valid', label: 'SMS (لا يوجد واتساب)', international: p.international, national: p.national, number: raw }
        : { channel: 'sms', status: 'invalid', label: 'رقم SMS غير صالح', error: p.error || 'رقم الموبايل غير صالح', number: raw };
    }
    const w = whatsappStatus(s);
    return Object.assign({ channel: 'wa', number: String(s && s.whatsappNumber || '') }, w);
  }
  const digitsKey = v => latinDigits(v).replace(/\D/g, '');

  /* ---------- ترحيل المخدومين ---------- */
  const str = v => (v == null ? '' : String(v)).trim();
  function relationFor(ownerType, saved) { return str(saved) || DEFAULT_RELATION[ownerType] || ''; }

  function normAdditional(p) {
    const o = p && typeof p === 'object' ? p : {};
    const ownerType = OWNER_TYPES.includes(o.ownerType) ? o.ownerType : (o.ownerType ? 'شخص آخر' : 'شخص آخر');
    return { id: str(o.id) || genId('P'), number: str(o.number), ownerType, relationship: ownerType === SELF_OWNER ? '' : str(o.relationship), notes: str(o.notes) };
  }

  /* مقارنة بالقيمة لا بترتيب المفاتيح: Postgres بيرجّع مفاتيح jsonb بترتيبه هو،
     وnormAdditional بيبني العنصر بترتيب ثابت تاني، فالمقارنة بالنص كانت بتحسب إعادة
     الترتيب تغييرًا وكل فتح يعيد حفظ الصف ويرفع rev (فحص I358). العنصر اللي قيمته
     ما اتغيرتش يفضل زي ما وصل بالظبط، فلا يتبقى في الذاكرة ترتيب جديد يركب مع أول
     حفظ حقيقي بعد الفتح. */
  function sameAdditional(a, b) {
    if (!a || typeof a !== 'object' || !b || typeof b !== 'object') return false;
    const ka = Object.keys(a), kb = Object.keys(b);
    return ka.length === kb.length && ka.every(k => Object.prototype.hasOwnProperty.call(b, k) && a[k] === b[k]);
  }
  function normAdditionalList(list) {
    return (Array.isArray(list) ? list : []).map(p => {
      const n = normAdditional(p);
      return sameAdditional(p, n) ? p : n;
    });
  }

  /* يرحّل سجلًا واحدًا في مكانه. يعيد true إن تغيّر. آمن للتكرار: السجل المُرحَّل (contactSchema=1) يُطبَّع فقط. */
  function migrateStudent(s) {
    if (!s || typeof s !== 'object') return false;
    const before = JSON.stringify(s);
    if (s.contactSchema !== CONTACT_SCHEMA) {
      const phone = str(s.phone), owner = str(s.phoneOwner);
      const hasNew = s.whatsappNumber !== undefined || s.contactNumber !== undefined || Array.isArray(s.additionalPhones);
      const extras = Array.isArray(s.additionalPhones) ? normAdditionalList(s.additionalPhones) : [];
      let wa = str(s.whatsappNumber), contact = str(s.contactNumber), same = s.sameWhatsappContact;
      if (s.legacyPhone === undefined) s.legacyPhone = phone;
      if (s.legacyPhoneOwner === undefined) s.legacyPhoneOwner = owner;
      if (phone && !hasNew) {
        if (owner === '' || owner === 'المخدوم') {
          wa = phone; contact = phone; same = true;
          if (owner === '') s.phoneNeedsReview = true;
        } else {
          /* صاحب الرقم معروف وليس المخدوم: لا يصير واتساب المخدوم؛ يُحفظ كرقم إضافي بصاحبه الفعلي */
          const known = ['الأب', 'الأم', 'الأخ', 'الأخت'].includes(owner);
          extras.push(normAdditional({ number: phone, ownerType: known ? owner : (owner === 'ولي الأمر' || owner === 'قريب آخر' ? 'أحد الأقارب' : 'شخص آخر'), relationship: known ? DEFAULT_RELATION[owner] : (owner === 'ولي الأمر' ? 'ولي أمر المخدوم' : owner === 'قريب آخر' ? '' : owner), notes: 'مُرحَّل من حقل الرقم القديم' }));
        }
      }
      if (same === undefined) same = !!wa && wa === contact;
      s.whatsappNumber = wa; s.contactNumber = same ? wa : contact; s.sameWhatsappContact = !!same; s.additionalPhones = extras;
      s.contactSchema = CONTACT_SCHEMA;
    } else {
      s.whatsappNumber = str(s.whatsappNumber);
      s.contactNumber = s.sameWhatsappContact ? s.whatsappNumber : str(s.contactNumber);
      s.sameWhatsappContact = !!s.sameWhatsappContact;
      s.additionalPhones = normAdditionalList(s.additionalPhones);
    }
    /* المرآة القديمة تُملأ فقط إن كانت فارغة، ولا نمحو ما كان محفوظًا */
    if (!str(s.phone) && s.contactNumber) s.phone = s.contactNumber;
    return JSON.stringify(s) !== before;
  }
  function migrateStudents(state) {
    let changed = false;
    (state && Array.isArray(state.students) ? state.students : []).forEach(s => { if (migrateStudent(s)) changed = true; });
    return changed;
  }

  /* ---------- حالة واتساب المخدوم (الحقل الصريح فقط — لا بدائل) ---------- */
  function whatsappStatus(s) {
    const raw = str(s && s.whatsappNumber);
    if (!raw) return { status: 'missing', label: 'لا يوجد رقم واتساب' };
    const p = parsePhone(raw);
    return p.ok ? { status: 'valid', label: 'لديه رقم واتساب', international: p.international, national: p.national } : { status: 'invalid', label: 'رقم واتساب غير صالح', error: p.error };
  }

  /* يفحص نموذج المخدوم. original = القيم المخزنة؛ القيمة غير المتغيرة لا تُرفض (لا نمنع تعديل بيانات قديمة لمجرد رقم قديم رديء). */
  function validateContacts(f, original) {
    const errs = {}; const o = original || {};
    const chk = (key, val, orig, opts, label) => {
      if (!str(val) || str(val) === str(orig)) return;
      const p = parsePhone(val, opts); if (!p.ok && !p.empty) errs[key] = label + ': ' + p.error;
    };
    chk('whatsappNumber', f.whatsappNumber, o.whatsappNumber, {}, 'رقم واتساب المخدوم');
    if (!f.sameWhatsappContact) chk('contactNumber', f.contactNumber, o.contactNumber, { allowLandline: true }, 'رقم التواصل');
    return errs;
  }
  function validateAdditional(p, original) {
    if (!str(p.number)) return 'اكتب رقم الهاتف.';
    if (str(p.number) !== str(original && original.number)) { const r = parsePhone(p.number, { allowLandline: true }); if (!r.ok) return r.error; }
    if (!OWNER_TYPES.includes(p.ownerType)) return 'اختر صاحب الرقم.';
    return '';
  }
  const ownerLabel = p => p.ownerType === SELF_OWNER ? SELF_OWNER : p.ownerType;
  const isSelfPhone = p => p && p.ownerType === SELF_OWNER;

  /* ---------- قالب الرسالة ---------- */
  const VAR_RE = /\{[^{}\r\n]{1,40}\}/g;
  /* صيغ بديلة مقبولة للمتغيرات (مثل {اسم_المخدوم}) تُحوَّل إلى الصيغة الأساسية قبل الاستبدال */
  const VAR_ALIASES = { '{اسم_المخدوم}': '{اسم المخدوم}', '{اسم_الفصل}': '{اسم الفصل}', '{نوع_التعليم}': '{نوع التعليم}' };
  const canonVar = v => VAR_ALIASES[v] || v;
  function templateVariables(t) {
    const used = [...new Set((String(t || '').match(VAR_RE) || []).map(canonVar))];
    return { used, unsupported: used.filter(v => !(v in VARIABLES)) };
  }
  /* يستبدل المتغيرات المعروفة فقط بنصّ المخدوم؛ باقي النص (عربي، إيموجي، أسطر، علامات) يبقى حرفيًا. */
  function renderMessage(template, s) {
    const missing = [];
    const text = String(template == null ? '' : template).replace(VAR_RE, raw => {
      const v = canonVar(raw);
      if (!(v in VARIABLES)) return raw;
      const val = VARIABLES[v](s || {});
      if (!val) { missing.push(v); return ''; }
      return val;
    });
    return { text, missing: [...new Set(missing)] };
  }

  /* ---------- إنهاء إعداد «رقم واتساب الخادم» القديم (v2.3) ---------- */
  /* يزيل المفتاح القديم كاملًا من الإعدادات (أي قيمة كانت)، فلا يبقى في النظام رقم مرسل افتراضي أو احتياطي. تبقى النسخ الاحتياطية القديمة كما هي. */
  function ensureSettings(settings) {
    if (!settings || typeof settings !== 'object') return false;
    if (Object.prototype.hasOwnProperty.call(settings, LEGACY_SENDER_KEY)) { delete settings[LEGACY_SENDER_KEY]; return true; }
    return false;
  }

  root.KTContacts = {
    CONTACT_SCHEMA, LEGACY_SENDER_KEY, OWNER_TYPES, SELF_OWNER, VARIABLES, VAR_ALIASES,
    latinDigits, parsePhone, isValidMobile, waNumber, waUrl, smsUrl, smsSource, channelStatus, digitsKey,
    normAdditional, relationFor, migrateStudent, migrateStudents, whatsappStatus,
    validateContacts, validateAdditional, ownerLabel, isSelfPhone,
    templateVariables, renderMessage, ensureSettings
  };
})(typeof window !== 'undefined' ? window : globalThis);


