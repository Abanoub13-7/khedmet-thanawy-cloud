/* قواعد دالة kt-admin-users: الجزء النقي بس — من غير Deno ولا Supabase ولا شبكة.
 *
 * الفايدة إن البوابة (L2 unit) تقدر تستورد الملف ده زي ما هو وتثبّت قرارات
 * الأمان والتحقق: مين أمين، والدور جاي من kt_profiles مش من جسم الطلب،
 * وشروط الإيميل/كلمة السر/الخادم، وحد المعدل. أي تعديل بيوّسع الصلاحية
 * بيكسر البوابة بدل ما يعدي صامت.
 */

export const MIN_PASSWORD = 8;
export const MAX_PASSWORD = 72;      /* bcrypt بيسيب أول 72 بايت، فمنقبلش أكتر */
export const MAX_EMAIL = 254;
export const MAX_ID = 64;
export const RATE_LIMIT_PER_HOUR = 10;

/* أصل التطبيق بس: الإنتاج وأي معاينة/ستاجينج على نفس المشروع. */
const ORIGIN_RE = /^https:\/\/khedmet-thanawy-cloud(-[a-z0-9-]+)?\.vercel\.app$/;
export function corsOrigin(origin) {
  const o = String(origin || '');
  if (!o) return '';
  return ORIGIN_RE.test(o) ? o : '';
}

export function isUuid(v) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(v || ''));
}

/* الخادم نفسه لازم يكون فعّال في kt_servants قبل ما نعمل له حساب. */
export function isActiveServant(servant) {
  return !!servant && !(servant.data && servant.data.active === false);
}
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/* أمين فعّال بس. أي حاجة تانية (مفيش صف، موقوف، خادم، test_admin، قيمة غريبة) مرفوضة. */
export function isAdminProfile(prof) {
  return !!prof && prof.active === true && prof.role === 'admin';
}

/* التعطيل للخدام بس: الأمين وحساب الاختبار ما يتعطّلوش من هنا. */
export function isServantProfile(prof) {
  return !!prof && prof.role === 'servant';
}

export function rateLimited(used) {
  return Number(used) >= RATE_LIMIT_PER_HOUR;
}

/* خادم الاختبار: نفس تعريف kt__is_test — بادئة test- أو data._test = true.
   البادئة لوحدها مش كفاية: خادم حقيقي بمعرّف عادي وعليه _test برضه اختبار. */
export function isTestServant(servantId, data) {
  return String(servantId || '').startsWith('test-') || !!(data && data._test === true);
}

/* إنشاء حساب: بيرجّع القيم المنضّفة بس (email/password/servantId).
   أي حقل تاني في الجسم — زي role — بيتشال هنا ومش بيوصل للسيرفر. */
export function validateCreate(input) {
  const src = input || {};
  const email = String(src.email || '').trim().toLowerCase();
  const password = String(src.password || '');
  const servantId = String(src.servantId || '').trim();
  if (!EMAIL_RE.test(email)) return { ok: false, error: 'اكتب إيميل صحيح.', status: 400 };
  if (email.length > MAX_EMAIL) return { ok: false, error: 'الإيميل طويل أكتر من اللازم.', status: 400 };
  if (password.length > MAX_PASSWORD) return { ok: false, error: 'كلمة السر طويلة أكتر من اللازم.', status: 400 };
  if (servantId.length > MAX_ID) return { ok: false, error: 'كود الخادم غير صالح.', status: 400 };
  if (password.length < MIN_PASSWORD || !/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    return { ok: false, error: 'كلمة السر لازم ' + MIN_PASSWORD + ' حروف على الأقل وفيها حرف ورقم.', status: 400 };
  }
  if (!servantId) return { ok: false, error: 'اختار الخادم الأول.', status: 400 };
  if (servantId.startsWith('test-')) return { ok: false, error: 'خادم الاختبار ما يتعملهوش حساب حقيقي.', status: 400 };
  return { ok: true, email, password, servantId };
}

/* دعوة: نفس شروط الإيميل والخادم من غير كلمة سر — الخادم هو اللي بيحددها من اللينك. */
export function validateInvite(input) {
  const src = input || {};
  const email = String(src.email || '').trim().toLowerCase();
  const servantId = String(src.servantId || '').trim();
  if (!EMAIL_RE.test(email)) return { ok: false, error: 'اكتب إيميل صحيح.', status: 400 };
  if (email.length > MAX_EMAIL) return { ok: false, error: 'الإيميل طويل أكتر من اللازم.', status: 400 };
  if (!servantId) return { ok: false, error: 'اختار الخادم الأول.', status: 400 };
  if (servantId.length > MAX_ID) return { ok: false, error: 'كود الخادم غير صالح.', status: 400 };
  if (servantId.startsWith('test-')) return { ok: false, error: 'خادم الاختبار ما يتعملهوش حساب حقيقي.', status: 400 };
  return { ok: true, email, servantId };
}

/* تعطيل حساب: مفيش تعطيل للنفس، والهدف لازم يكون خادم (بيتأكد في index.ts بعد قراءة الصف). */
export function validateDisable(input, callerUid) {
  const userId = String((input && input.userId) || '').trim();
  if (!userId) return { ok: false, error: 'مفيش حساب محدد.', status: 400 };
  if (!isUuid(userId)) return { ok: false, error: 'حساب غير صالح.', status: 400 };
  if (userId === String(callerUid || '')) return { ok: false, error: 'مش هتقدر تعطّل حسابك انت.', status: 400 };
  return { ok: true, userId };
}
