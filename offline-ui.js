/* خدمة ثانوي — العمل بدون إنترنت (v1)
   - يعرض شارة «بدون إنترنت» في الشريط العلوي عند انقطاع النت، وتنبيهًا عند الانقطاع والعودة.
   - يطلب من المتصفح «تخزين دائم» حتى لا يمسح بيانات الموقع وملفاته عند ضيق المساحة (لو رفض فلا مشكلة، فقط أقل ضمانًا).
   - يسأل الـ Service Worker هل كل ملفات التطبيق محفوظة، ويعرض النتيجة في الإعدادات.
   لا يغيّر أي بيانات. */
(function (root) {
  'use strict';
  const $ = id => document.getElementById(id);
  const say = m => { try { if (root.toast) root.toast(m); } catch (e) { /* لا شيء */ } };
  let wasOnline = navigator.onLine !== false;

  /* الشارة مش زينة: بتقول تاريخ آخر مزامنة وعدد اللي مستني، عشان اللي شغال يشوفهم وهو شغال */
  function badgeText() {
    let at = '', n = 0;
    try { const info = root.KTData && root.KTData.pendingInfo ? root.KTData.pendingInfo() : null; n = (info && info.count) || 0; at = (info && info.snapshot && info.snapshot.at) || ''; } catch (_) { }
    let when = '';
    if (at) { try { when = new Date(at).toLocaleString('ar-EG', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' }); } catch (_) { when = String(at).slice(0, 16); } }
    return 'بدون إنترنت' + (when ? ' · آخر مزامنة ' + when : '') + (n ? ' · ' + n + ' معلّق' : '');
  }
  function paint(first) {
    const on = navigator.onLine !== false;
    document.body.classList.toggle('is-offline', !on);
    const b = $('offlineBadge'); if (b) { b.hidden = on; const t = b.querySelector('span'); if (t && !on) t.textContent = badgeText(); }
    if (!first && on !== wasOnline) say(on ? 'رجع الإنترنت.' : 'مفيش إنترنت. البيانات مش هتظهر لحد ما الاتصال يرجع.');
    wasOnline = on;
  }

  function status() {
    return new Promise(resolve => {
      if (!('serviceWorker' in navigator)) return resolve({ ok: false, reason: 'unsupported' });
      const ctl = navigator.serviceWorker.controller;
      if (!ctl) return resolve({ ok: false, reason: 'nocontrol' });
      const t = setTimeout(() => resolve({ ok: false, reason: 'timeout' }), 4000);
      const on = e => { if (e.data && e.data.type === 'kt-status') { clearTimeout(t); navigator.serviceWorker.removeEventListener('message', on); resolve(Object.assign({ ok: e.data.missing.length === 0 }, e.data)); } };
      navigator.serviceWorker.addEventListener('message', on);
      ctl.postMessage({ type: 'kt-status' });
    });
  }
  async function fill(el) {
    if (!el) return;
    const s = await status();
    if (s.ok) el.innerHTML = '<span class="ok-dot">● جاهز: ' + s.cached + ' من ' + s.total + ' ملف محفوظ على الجهاز</span>';
    else if (s.reason === 'nocontrol') el.textContent = 'لسه مش جاهز: افتح التطبيق مرة وهو متصل بالنت، وأعد تحميل الصفحة';
    else if (s.reason === 'unsupported') el.textContent = 'المتصفح لا يدعم العمل بدون إنترنت';
    else if (s.missing) el.innerHTML = '<span class="bad-dot">● ناقص ' + s.missing.length + ' ملف</span> (افتح التطبيق وهو متصل بالنت)';
    else el.textContent = 'تعذّر الفحص';
  }
  async function persist() {
    try {
      if (!navigator.storage || !navigator.storage.persist) return;
      if (await navigator.storage.persisted()) return;
      await navigator.storage.persist();
    } catch (e) { /* غير مدعوم */ }
  }

  root.KTOffline = { status, fill };
  addEventListener('online', () => paint(false));
  addEventListener('offline', () => paint(false));
  paint(true); persist();
  /* تحديث جديد للتطبيق: الملفات الجديدة تصبح جاهزة بعد إعادة الفتح */
  if ('serviceWorker' in navigator) {
    const had = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (had) say('اتحدّث التطبيق. أعد فتحه لتشغيل النسخة الجديدة.'); });
  }
})(window);

