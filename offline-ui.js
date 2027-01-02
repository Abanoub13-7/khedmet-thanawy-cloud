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
  function pendingCount() {
    try {
      const info = root.KTData && root.KTData.pendingInfo ? root.KTData.pendingInfo() : null;
      /* العدد اللي بيتقال للخادم عدد الحاجات، مش العمليات: «٣ معلّق» بعد ثلاث علامات. */
      return (info && (info.records != null ? info.records : info.count)) || 0;
    } catch (_) { return 0; }
  }
  function badgeText() {
    let at = '', n = 0;
    try { const info = root.KTData && root.KTData.pendingInfo ? root.KTData.pendingInfo() : null; n = (info && (info.records != null ? info.records : info.count)) || 0; at = (info && info.snapshot && info.snapshot.at) || ''; } catch (_) { }
    let when = '';
    if (at) { try { when = new Date(at).toLocaleString('ar-EG', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' }); } catch (_) { when = String(at).slice(0, 16); } }
    /* العدد قبل الوقت: في RTL القصّ بياكل الآخر، والعدد هو اللي بيهم اللي بيسجّل —
       فوقت آخر مزامنة هو اللي يتقصّ، مش عدد اللي مستني. */
    /* الشارة بتقول حالة الاتصال الحقيقية. «بدون إنترنت» والنت شغال جملة غلط على الشاشة،
       ولو فيه شغل مستني والنت رجع فالصح «متصل · n معلّق» مش «بدون إنترنت». */
    const on = navigator.onLine !== false;
    return (on ? 'متصل' : 'بدون إنترنت') + (n ? ' · ' + n + ' معلّق' : '') + (when ? ' · آخر مزامنة ' + when : '');
  }
  function paint(first) {
    const on = navigator.onLine !== false;
    document.body.classList.toggle('is-offline', !on);
    const b = $('offlineBadge');
    if (b) {
      /* متصل ومفيش حاجة مستنية: الشارة تختفي. متصل وفيه شغل مستني: تفضل، وتقول الحقيقة. */
      const queued = pendingCount();
      b.hidden = on && queued === 0;
      const t = b.querySelector('span');
      /* النص بيتقص على الشاشات الضيقة عشان ما يوسّعش الصفحة، فالنص الكامل لازم يفضل متاح:
         في title للمتصفح، وبلمسة الشارة بتظهر في رسالة. آخر مزامنة هو سبب وجودها. */
      if (!b.hidden) {
        const full = badgeText();
        if (t) t.textContent = full;
        b.title = full;
        /* اللمسة بتحسب النص من جديد وقتها. الرسم بيحصل على أحداث الاتصال وبس، فالخادم اللي
           النت عنده قاطع بيسجّل طول الاجتماع كان بيشوف عدد معلّق متجمّد عند لحظة الانقطاع —
           واللمسة بتوعد إن السطر الكامل موجود، فلازم تكون فريشة مش نسخة من الرسم. */
        if (!b.dataset.wired) {
          b.dataset.wired = '1';
          b.addEventListener('click', () => {
            const fresh = badgeText();
            b.title = fresh;
            if (t) t.textContent = fresh;
            say(fresh);
          });
        }
      }
    }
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
  /* التخزين الدائم: بنطلب ونعرض النتيجة زي ما هي. الرفض مش عطل — التطبيق بيكمل،
     والقرارات كلها (الطابور، الحفظ، الترتيب) مش بتقرا النتيجة دي أصلًا. */
  let persistState = { known: false, granted: false, supported: false };
  async function persist() {
    try {
      if (!navigator.storage || !navigator.storage.persist) { persistState = { known: true, granted: false, supported: false }; return persistState; }
      const already = navigator.storage.persisted ? await navigator.storage.persisted() : false;
      const granted = already || await navigator.storage.persist();
      persistState = { known: true, granted: !!granted, supported: true };
    } catch (e) { persistState = { known: true, granted: false, supported: false }; }
    return persistState;
  }
  /* قياس المساحة: الرقم من المتصفح نفسه، وبنحذّر قبل ما تتملى — مش بعد ما الحفظ يفشل */
  let lastEstimate = null;
  async function usage() {
    try {
      if (!navigator.storage || !navigator.storage.estimate) return null;
      const e = await navigator.storage.estimate();
      const used = Number(e.usage) || 0, quota = Number(e.quota) || 0;
      const pct = quota ? used / quota : 0;
      lastEstimate = { used, quota, pct, low: quota > 0 && (pct >= 0.85 || (quota - used) < 20 * 1024 * 1024) };
      return lastEstimate;
    } catch (_) { return null; }
  }
  const mb = n => (n >= 1024 * 1024 * 1024 ? (n / (1024 * 1024 * 1024)).toFixed(1) + ' ج.ج' : (n / (1024 * 1024)).toFixed(1) + ' م.ب');
  function storageLine() {
    const parts = [];
    if (lastEstimate && lastEstimate.quota) parts.push('المساحة: ' + mb(lastEstimate.used) + ' من ' + mb(lastEstimate.quota) + ' (' + Math.round(lastEstimate.pct * 100) + '%)');
    if (persistState.known) parts.push('تخزين دائم: ' + (persistState.supported ? (persistState.granted ? 'مسموح' : 'مرفوض — التطبيق شغال عادي') : 'المتصفح لا يدعمه'));
    return parts.join(' · ');
  }
  let lowWarned = false;
  async function refreshStorage() {
    await persist();
    const est = await usage();
    if (est && est.low && !lowWarned) {
      lowWarned = true;
      say('المساحة على الجهاز قربت تخلص (' + mb(est.used) + ' من ' + mb(est.quota) + '). نزّل نسخة احتياطية لو فيه شغل لسه ما اترفعش.');
    }
    const el = $('offlineStatus');
    if (el) { const line = storageLine(); if (line) el.setAttribute('data-storage', line); }
    return { estimate: est, persist: persistState };
  }

  root.KTOffline = { status, fill, refreshStorage, storageLine, usage, persistState: () => persistState };
  addEventListener('online', () => paint(false));
  addEventListener('offline', () => paint(false));
  /* الشارة بتتقري من الطابور، فلازم تتجدد لما الطابور يتغيّر — مش على أحداث الاتصال بس.
     من غير السطرين دول: ثلاث حفظات والنت قاطع، والعدد على الشاشة بيفضل عند لحظة الانقطاع.
     kt:pending بيتبعت من كل تغيير في الطابور، ومن مسار الإرسال نفسه بعد كل دفعة. */
  addEventListener('kt:pending', () => paint(true));
  paint(true); refreshStorage();
  /* تحديث جديد للتطبيق: الملفات الجديدة تصبح جاهزة بعد إعادة الفتح */
  if ('serviceWorker' in navigator) {
    const had = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (had) say('اتحدّث التطبيق. أعد فتحه لتشغيل النسخة الجديدة.'); });
  }
})(window);

