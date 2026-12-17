/* خدمة ثانوي — حالة الحفظ (save-state.js)
 * شريط صغير بيقول للخادم حالة شغله بصراحة: محفوظ، ولا مستني النت، ولا فشل.
 * بيظهر بس لما يبقى فيه تعديل محفوظ على الجهاز ولسه ما اترفعش، وفيه زر «حاول الآن».
 * مفيش أي منطق حفظ هنا: كل حاجة من KTData (commitQueued / flushPending / pendingInfo). */
(function (root) {
  'use strict';
  const $ = id => document.getElementById(id);
  let el = null;

  function ensure() { if (el && el.isConnected) return el; el = $('saveState'); return el; }

  function paint(info) {
    const box = ensure(); if (!box) return;
    const n = (info && info.count) || 0;
    box.hidden = !n;
    box.className = 'save-state' + (n ? ' is-waiting' : '');
    if (!n) { box.innerHTML = ''; return; }
    box.innerHTML = '<span class="ss-dot" aria-hidden="true"></span>' +
      '<span class="ss-txt">مستني النت — ' + n + ' تعديل محفوظ على الجهاز</span>' +
      '<button type="button" class="ss-retry" id="ssRetry">حاول الآن</button>';
    const b = $('ssRetry');
    if (b) b.onclick = retry;
  }

  async function retry() {
    const box = ensure();
    if (box) box.classList.add('is-busy');
    try {
      const r = await root.KTData.flushPending();
      const left = (r && r.pending) || 0;
      try { root.toast && root.toast(left ? 'لسه مفيش نت — الشغل محفوظ على الجهاز' : 'اترفع كل اللي كان مستني'); } catch (_) { }
    } catch (e) {
      try { root.toast && root.toast('تعذر الإرسال — الشغل لسه محفوظ على الجهاز'); } catch (_) { }
    }
    if (box) box.classList.remove('is-busy');
    paint(root.KTData.pendingInfo());
  }

  function init() {
    if (!root.KTData || typeof root.KTData.pendingInfo !== 'function') return;
    paint(root.KTData.pendingInfo());
    root.addEventListener('kt:pending', e => paint(e.detail));
    root.addEventListener('online', () => { retry(); });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) paint(root.KTData.pendingInfo()); });
  }

  root.KTState = { paint, retry, init };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})(window);
