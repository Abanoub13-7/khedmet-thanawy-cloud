/* خدمة ثانوي — النسخة السحابية: إعداد الاتصال (cloud-config.js)
 *
 * املأ السطرين دول مرة واحدة بس، من لوحة تحكم مشروعك على supabase.com:
 *   Project Settings ← Data API (أو API) ← Project URL + anon public key
 * بعدها ارفع الملفات على الاستضافة. الخطوات كاملة في README-SUPABASE.md.
 */
(function (root) {
  'use strict';
  root.KTCloudConfig = {
    /* مثال: url: 'https://abcdefghijklmno.supabase.co', */
    url: 'https://ljucxyyfyuyybrlvhawm.supabase.co',
    /* المفتاح العام anon public key (آمن يظهر في التطبيق؛ الحماية من صلاحيات القاعدة وتسجيل الدخول) */
    anonKey: 'sb_publishable_AjJwatlsgxhecL9mRQemHg_ppcbrwx_',

    ok() {
      return /^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)*\.supabase\.co$/i.test(String(this.url).trim())
        && String(this.anonKey).trim().length > 20
        && String(this.anonKey).indexOf('ضع_') !== 0;
    },
    normalized() {
      return { url: String(this.url).trim().replace(/\/+$/, ''), anonKey: String(this.anonKey).trim() };
    }
  };
})(window);
