/* خدمة ثانوي — رمز المدير PIN (manager-pin.js)
 *
 * ⚠ هذا «قفل ناعم» على جهة العميل وليس مصادقة حقيقية:
 *   - لا توجد حسابات مستخدمين ولا خادم. الرمز يمنع الاستخدام العادي والخطأ غير المقصود فقط.
 *   - أي شخص يملك أدوات مطوّر المتصفح أو وصولًا لبيانات التطبيق (IndexedDB) يستطيع تجاوزه أو استبداله.
 *   - لا يوفّر حماية على مستوى الخادم، ولا نزعم ذلك في أي مكان.
 *
 * ما يفعله بشكل صحيح:
 *   - لا يُخزَّن الرمز نفسه أبدًا؛ فقط مشتقّ PBKDF2-SHA256 مع ملح عشوائي فريد وعدد تكرارات مرتفع.
 *   - لا رمز افتراضي ولا باب خلفي ولا «نسيت الرمز» تلقائي. تغيير الرمز يتطلب الرمز الحالي.
 *   - المقارنة بزمن ثابت، وتأخير تصاعدي بعد محاولات فاشلة متتالية (في الذاكرة).
 *   - يُحفظ السجل في settings.managerPin: {v, algo, iterations, salt, hash, createdAt, updatedAt}، فيدخل في النسخ الاحتياطي.
 *   - المنفِّذ يُسجَّل دائمًا «المدير (PIN)» — هوية غير موثَّقة شخصيًا.
 */
(function (root) {
  'use strict';
  const KEY = 'managerPin';
  const ITERATIONS = 600000;            /* توصية OWASP 2023 لـ PBKDF2-HMAC-SHA256 */
  const SALT_BYTES = 16, HASH_BITS = 256;
  const MIN_LEN = 6, MAX_LEN = 12;
  const ACTOR = 'Manager (PIN)';
  const ACTOR_AR = 'المدير (PIN)';

  let fails = 0, lockedUntil = 0;

  const settings = () => root.KTData.state.settings;
  const enc = new TextEncoder();
  const toB64 = u8 => { let s = ''; u8.forEach(b => { s += String.fromCharCode(b); }); return btoa(s); };
  const fromB64 = b => { const s = atob(b), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u; };
  const normalizePin = p => String(p == null ? '' : p).replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[۰-۹]/g, d => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d)).trim();

  function formatError(pin) {
    const p = normalizePin(pin);
    if (!/^\d+$/.test(p)) return 'الرمز يجب أن يتكوّن من أرقام فقط.';
    if (p.length < MIN_LEN || p.length > MAX_LEN) return 'طول الرمز يجب أن يكون من ' + MIN_LEN + ' إلى ' + MAX_LEN + ' رقمًا.';
    if (/^(\d)\1+$/.test(p)) return 'الرمز ضعيف جدًا (رقم واحد مكرر). اختر رمزًا آخر.';
    return null;
  }

  function subtle() {
    const c = root.crypto;
    if (!c || !c.subtle) throw new Error('التشفير غير متاح في هذا السياق. افتح التطبيق عبر HTTPS أو localhost.');
    return c.subtle;
  }
  async function derive(pin, salt, iterations) {
    const key = await subtle().importKey('raw', enc.encode(normalizePin(pin)), 'PBKDF2', false, ['deriveBits']);
    const bits = await subtle().deriveBits({ name: 'PBKDF2', salt, iterations, hash: 'SHA-256' }, key, HASH_BITS);
    return new Uint8Array(bits);
  }
  function constEq(a, b) { if (a.length !== b.length) return false; let r = 0; for (let i = 0; i < a.length; i++) r |= a[i] ^ b[i]; return r === 0; }

  function record() { const r = settings()[KEY]; return r && typeof r === 'object' && r.hash && r.salt ? r : null; }
  const isConfigured = () => !!record();

  /* فحص بنية السجل (يُستخدم أيضًا في فحص النسخ الاحتياطية) */
  function validateRecord(r) {
    if (!r || typeof r !== 'object') return 'سجل رمز المدير ليس كائنًا.';
    if (r.algo !== 'PBKDF2-SHA256') return 'خوارزمية رمز المدير غير معروفة.';
    if (!Number.isInteger(r.iterations) || r.iterations < 100000) return 'عدد تكرارات رمز المدير غير صالح.';
    try {
      if (fromB64(r.salt).length < 16) return 'ملح رمز المدير قصير.';
      if (fromB64(r.hash).length !== HASH_BITS / 8) return 'قيمة التجزئة لرمز المدير غير صالحة.';
    } catch (_) { return 'ترميز ملح/تجزئة رمز المدير غير صالح.'; }
    return null;
  }

  async function makeRecord(pin, prev) {
    const salt = root.crypto.getRandomValues(new Uint8Array(SALT_BYTES));
    const hash = await derive(pin, salt, ITERATIONS);
    const now = new Date().toISOString();
    return { v: 1, algo: 'PBKDF2-SHA256', iterations: ITERATIONS, salt: toB64(salt), hash: toB64(hash), createdAt: prev && prev.createdAt || now, updatedAt: now };
  }

  /* التحقق: يُرجع {ok, locked, waitSec, notConfigured} */
  async function verify(pin) {
    const r = record();
    if (!r) return { ok: false, notConfigured: true };
    const now = Date.now();
    if (now < lockedUntil) return { ok: false, locked: true, waitSec: Math.ceil((lockedUntil - now) / 1000) };
    let ok = false;
    try { ok = constEq(await derive(pin, fromB64(r.salt), r.iterations), fromB64(r.hash)); } catch (e) { return { ok: false, error: e && e.message }; }
    if (ok) { fails = 0; return { ok: true }; }
    fails++;
    if (fails >= 5) { lockedUntil = Date.now() + Math.min(300, 15 * Math.pow(2, fails - 5)) * 1000; }
    return { ok: false, remaining: Math.max(0, 5 - fails) };
  }
  function verifyMessage(v) {
    if (v.notConfigured) return 'لم يُضبط رمز المدير بعد. اضبطه من الإعدادات أولًا.';
    if (v.locked) return 'محاولات خاطئة كثيرة. انتظر ' + v.waitSec + ' ثانية ثم حاول مجددًا.';
    if (v.error) return 'تعذر التحقق: ' + v.error;
    return 'الرمز غير صحيح.' + (v.remaining != null && v.remaining <= 2 ? ' (متبقٍ ' + v.remaining + ' محاولات قبل الإيقاف المؤقت)' : '');
  }

  /* ضبط الرمز لأول مرة. يرفض إن كان مضبوطًا (التغيير يتطلب الرمز الحالي عبر change). */
  async function setup(pin) {
    if (isConfigured()) throw new Error('رمز المدير مضبوط بالفعل. استخدم «تغيير الرمز».');
    const fe = formatError(pin); if (fe) throw new Error(fe);
    settings()[KEY] = await makeRecord(pin, null);
    if (!await root.trySave()) throw new Error('تعذر حفظ رمز المدير.');
    return true;
  }
  async function change(oldPin, newPin) {
    if (!isConfigured()) throw new Error('رمز المدير غير مضبوط.');
    const v = await verify(oldPin);
    if (!v.ok) { const e = new Error(verifyMessage(v)); e.verify = v; throw e; }
    const fe = formatError(newPin); if (fe) throw new Error(fe);
    settings()[KEY] = await makeRecord(newPin, record());
    if (!await root.trySave()) throw new Error('تعذر حفظ الرمز الجديد.');
    return true;
  }

  /* ---------- إثبات التحقق (proof) ----------
     رمز عشوائي لمرة واحدة يُصدَر فقط بعد نجاح verify() داخل حوار prompt()، ويُستهلك داخل طبقة الخدمة نفسها (consumeProof).
     الغرض: ألّا يكفي استدعاء دالة الخدمة بعلم managerVerified:true مكتوب يدويًا؛ يلزم إثبات صادر من تحقق فعلي من الرمز.
     - صلاحيته قصيرة (دقيقتان)، ومربوط بغرض محدد (scope)، ويُستهلك عند أول استخدام (لا إعادة استخدام).
     - يبقى في الذاكرة فقط (لا يُحفظ في IndexedDB ولا في النسخ الاحتياطي).
     - تذكير: هذا ما زال «قفلًا ناعمًا» على جهة العميل؛ من يملك أدوات المطوّر يستطيع استدعاء issueProof مباشرة. */
  const PROOF_TTL_MS = 120000;
  const proofs = new Map();
  function issueProof(scope) {
    const b = root.crypto.getRandomValues(new Uint8Array(16)); let t = ''; b.forEach(x => { t += x.toString(16).padStart(2, '0'); });
    const now = Date.now(); proofs.forEach((v, k) => { if (v.exp <= now) proofs.delete(k); });
    proofs.set(t, { scope: String(scope || ''), exp: now + PROOF_TTL_MS }); return t;
  }
  function consumeProof(token, scope) {
    if (typeof token !== 'string' || !proofs.has(token)) return false;
    const p = proofs.get(token); proofs.delete(token);          /* لمرة واحدة حتى لو فشل التحقق من الغرض/المدة */
    return p.exp > Date.now() && p.scope === String(scope || '');
  }

  /* حوار طلب الرمز: يُرجع true عند النجاح، false عند الإلغاء. extra: حقول إضافية (مثل سبب إعادة الفتح) تُرجَع في values. */
  async function prompt({ title = 'رمز المدير', message = 'أدخل رمز المدير للمتابعة.', items = [], okText = 'تأكيد', danger = false, fields = [], validateExtra = null, proofScope = null } = {}) {
    if (!isConfigured()) {
      await root.askDialog({ title: 'رمز المدير غير مضبوط', message: 'لا يمكن تنفيذ هذا الإجراء قبل أن يضبط المدير رمزه الخاص من الإعدادات ← «رمز المدير».', okText: 'حسنًا', hideCancel: true });
      return null;
    }
    const all = [...fields, { name: 'pin', label: 'رمز المدير', type: 'password', required: true, inputMode: 'numeric', maxLength: 12, autocomplete: 'off' }];
    return root.askForm({
      title, message, items, fields: all, okText, danger,
      validate: async vals => {
        if (validateExtra) { const e = await validateExtra(vals); if (e) return e; }
        const v = await verify(vals.pin);
        if (!v.ok) return verifyMessage(v);
        if (proofScope) vals.managerProof = issueProof(proofScope);   /* يُصدَر فقط بعد نجاح التحقق الفعلي */
        return null;
      }
    });
  }

  /* نفس الحوار لكن من غير رمز: لو مفيش رمز مضبوط، التأكيد بكتابة كلمة.
     الإثبات (proof) بيتصدر في الحالتين، فطبقة الخدمة ما بتتغيرش. */
  async function promptOrConfirm(opts) {
    const o = opts || {};
    if (isConfigured()) return prompt(o);
    const word = o.confirmWord || 'تأكيد';
    const fields = [...(o.fields || []), { name: 'confirm', label: 'اكتب «' + word + '» للتأكيد', type: 'text', required: true, maxLength: 30 }];
    const vals = await root.askForm({
      title: o.title || 'تأكيد', message: o.message || '', items: o.items || [], fields,
      okText: o.okText || 'تأكيد', cancelText: o.cancelText || 'إلغاء', danger: !!o.danger,
      validate: async v => {
        if (String(v.confirm || '').trim() !== word) return 'اكتب كلمة «' + word + '» زي ما هي.';
        if (o.validateExtra) { const e = await o.validateExtra(v); if (e) return e; }
        return null;
      }
    });
    if (!vals) return null;
    if (o.proofScope) vals.managerProof = issueProof(o.proofScope);
    return vals;
  }

  root.KTManager = { KEY, ITERATIONS, ACTOR, ACTOR_AR, MIN_LEN, MAX_LEN, isConfigured, formatError, validateRecord, verify, verifyMessage, setup, change, prompt, promptOrConfirm, normalizePin, issueProof, consumeProof };
})(window);

