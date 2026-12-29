/* خدمة ثانوي — حالة الحفظ (save-state.js)
 * شريط صغير بيقول للخادم حالة شغله بصراحة: محفوظ، ولا مستني النت، ولا فشل.
 * بيظهر بس لما يبقى فيه تعديل محفوظ على الجهاز ولسه ما اترفعش، وفيه زر «حاول الآن».
 * مفيش أي منطق حفظ هنا: كل حاجة من KTData (commitQueued / flushPending / pendingInfo). */
(function (root) {
  'use strict';
  const $ = id => document.getElementById(id);
  let el = null;

  function ensure() { if (el && el.isConnected) return el; el = $('saveState'); return el; }

  /* شريط الحالة بيفرّق بين حالتين مختلفتين تمامًا:
     - «مستني النت»: الشغل هيروح لوحده أول ما الاتصال يرجع.
     - «رفضه السيرفر»: مش هيروح مهما استنينا؛ لازم المستخدم يشوف السبب ويقرر.
       السبب نفسه في الإعدادات، والشريط بيوصّله هناك. */
  function paint(info) {
    const box = ensure(); if (!box) return;
    const n = (info && info.count) || 0;
    const rj = (info && info.rejected) || 0;
    const notStored = !!(info && info.notStored);
    const corrupt = ((info && info.corruptKeys) || []).length + (info && info.corrupt ? 1 : 0);
    box.hidden = !n && !rj && !corrupt;
    box.className = 'save-state' + (rj || corrupt ? ' is-rejected' : n ? ' is-waiting' : '');
    if (!n && !rj && !corrupt) { box.innerHTML = ''; return; }
    if (!rj && corrupt) {
      box.innerHTML = '<span class="ss-dot" aria-hidden="true"></span>' +
        '<span class="ss-txt">فيه طابور تالف محفوظ على الجهاز</span>' +
        '<button type="button" class="ss-retry" id="ssOpen">شوف التفاصيل</button>';
      const o = $('ssOpen');
      if (o) o.onclick = openRejected;
      return;
    }
    if (rj) {
      box.innerHTML = '<span class="ss-dot" aria-hidden="true"></span>' +
        '<span class="ss-txt">السيرفر رفض ' + rj + (rj === 1 ? ' تعديل' : ' تعديلات') + (n ? ' — و' + n + ' لسه مستني' : '') + '</span>' +
        '<button type="button" class="ss-retry" id="ssOpen">شوف السبب</button>';
      const o = $('ssOpen');
      if (o) o.onclick = openRejected;
      return;
    }
    /* السبب الحقيقي، مش «مستني النت» على كل حاجة: جلسة منتهية مش انقطاع نت، واللي
       بيقول للخادم «اتأكد من نتك» وهو محتاج يسجّل دخول بيوجّهه للمكان الغلط. */
    const reason = info && info.reason;
    const waiting = notStored
      ? 'مش محفوظ على الجهاز — ' + n + ' تعديل في الذاكرة بس'
      : reason === 'auth'
        ? 'انتهت الجلسة — ' + n + ' تعديل محفوظ على الجهاز، سجّل دخولك تاني'
        : reason === 'no-session'
          ? 'محتاج تسجيل دخول — ' + n + ' تعديل محفوظ على الجهاز، هيترفع بعد الدخول'
          : reason === 'permanent'
          ? 'السيرفر رفض ' + n + ' تعديل — السبب في الإعدادات'
          /* «مستني النت» على سيرفر رد 500 بتوجّه الخادم يبص على نتّه وهو مشكلة سيرفر.
             الرقم نفسه بيخلّي التقرير sentence مش صورة. */
          : reason === 'transient' && info && info.lastErrorStatus
          ? 'السيرفر رد ' + info.lastErrorStatus + ' — ' + n + ' تعديل محفوظ على الجهاز'
          /* فشل من غير رقم حالة: «مستني النت» بتوجّه الخادم يبص على نتّه، والسبب الحقيقي
             في النص. النص الكامل في عنوان الزر، والمختصر على السطر. */
          : reason === 'transient' && info && info.lastErrorText
          ? 'الإرسال فشل — ' + n + ' تعديل محفوظ على الجهاز'
          : 'مستني النت — ' + n + ' تعديل محفوظ على الجهاز';
    box.innerHTML = '<span class="ss-dot" aria-hidden="true"></span>' +
      '<span class="ss-txt">' + waiting + '</span>' +
      '<button type="button" class="ss-retry" id="ssRetry">حاول الآن</button>';
    const b = $('ssRetry');
    if (b) b.onclick = retry;
    /* السبب الكامل على الزر: لمسة مطوّلة بتوريه، ومن غيره الشاشة بتقول «مستني النت» على كل حاجة */
    if (b && reason === 'transient' && info && info.lastErrorText) b.title = String(info.lastErrorText).slice(0, 200);
  }

  /* «شوف السبب» بيوديه على «تعديلات محتاجة قرارك» نفسها — مش على الإعدادات ويسيبه يدوّر.
     الشاشة نفسها هي اللي بتعرف مكان الكارت، فبنطلب منها تنزّل عليه بعد التنقل. */
  function openRejected() {
    try { root.go && root.go('settings'); } catch (_) { }
    try { if (root.KTSettings && root.KTSettings.focusRejected) root.KTSettings.focusRejected(); } catch (_) { }
  }

  /* إعلان الرفض مرة واحدة عند حدوثه: اسم السجل + سبب السيرفر بكلامه.
     الرفض اللي كان موجود قبل فتح التطبيق ما بيعملش إعلان تاني — الشريط والإعدادات بيعرضوه. */
  let seenRejected = 0;
  function announce(info) {
    const rj = (info && info.rejected) || 0;
    if (rj > seenRejected) {
      const l = (info && info.lastRejected) || {};
      try { root.toast && root.toast('السيرفر رفض حفظ ' + (l.label || 'تعديل') + ' — ' + (l.reason || 'السبب في الإعدادات')); } catch (_) { }
    }
    seenRejected = rj;
  }

  async function retry(quiet) {
    const box = ensure();
    if (box) box.classList.add('is-busy');
    try {
      const r = await root.KTData.flushPending();
      const left = (r && r.pending) || 0;
      const msg = (r && r.notStored) ? 'مفيش مساحة على الجهاز — الشغل في الذاكرة بس، مش محفوظ'
        : (r && r.kind === 'auth') ? 'انتهت الجلسة — الشغل محفوظ على الجهاز، سجّل دخولك تاني'
        : (r && r.kind === 'permanent') ? ('السيرفر رفض ' + ((r && r.rejected) || 1) + ' تعديل — السبب في الإعدادات')
        : left ? 'لسه مفيش نت — الشغل محفوظ على الجهاز'
        : 'اترفع كل اللي كان مستني';
      /* محاولة تلقائية لسه مفيش نت: ما نزعّجش برسالة كل مرة يرجع للتطبيق — الشريط نفسه بيقول الحالة */
      const stillOffline = left > 0 && !(r && r.notStored) && (!(r && r.kind) || r.kind === 'transient');
      if (!(quiet && stillOffline)) { try { root.toast && root.toast(msg); } catch (_) { } }
    } catch (e) {
      if (!quiet) { try { root.toast && root.toast('تعذر الإرسال — الشغل لسه محفوظ على الجهاز'); } catch (_) { } }
    }
    if (box) box.classList.remove('is-busy');
    paint(root.KTData.pendingInfo());
  }

  function init() {
    if (!root.KTData || typeof root.KTData.pendingInfo !== 'function') return;
    const first = root.KTData.pendingInfo();
    seenRejected = (first && first.rejected) || 0;
    paint(first);
    root.addEventListener('kt:pending', e => { announce(e.detail); paint(e.detail); });
    root.addEventListener('online', () => { retry(); });
    /* رجوع التطبيق للمقدمة: الشريط كان بيتعاد رسمه وبس. التطبيق في الخلفية بيضيّع حدث
       online وتيمرات إعادة المحاولة مش بتشتغل — فالخادم يرجع البيت والنت شغّال والشريط
       بيفضل يقول «مستني النت» لحد ما يدوس بنفسه. دلوقتي الرجوع نفسه بيحاول يرفع. */
    const onReturn = () => {
      const info = root.KTData.pendingInfo();
      paint(info);
      if (((info && info.count) || 0) > 0) retry(true);
    };
    document.addEventListener('visibilitychange', () => { if (!document.hidden) onReturn(); });
    root.addEventListener('pageshow', e => { if (e && e.persisted) onReturn(); });
  }

  root.KTState = { paint, retry, init };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})(window);
