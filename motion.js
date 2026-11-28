/* خدمة ثانوي: عدّاد الأرقام في الصفحة الرئيسية (شكل فقط).
   يراقب أرقام الإحصاءات ويعدّها من صفر إلى قيمتها عند ظهور الصفحة. لا يغيّر أي بيانات.
   يتوقف تمامًا لو المستخدم مفعّل «تقليل الحركة» في جهازه. */
(function () {
  'use strict';
  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  var ids = ['reportMeetings', 'reportPresent', 'reportAbsent', 'reportRate', 'totalStat', 'allStat', 'presentStat', 'absentStat', 'meetingsStat', 'overallRateStat'];
  var DUR = 800;
  function ease(t) { return 1 - Math.pow(1 - t, 3); }
  function watch(el) {
    var self = false, last = 0, raf = 0, fin = 0;
    new MutationObserver(function () {
      if (self) return;
      var txt = (el.textContent || '').trim();
      var m = /^(\d+)(%?)$/.exec(txt);
      var now = Date.now();
      if (!m || now - last < 2500) return;
      var target = parseInt(m[1], 10), suffix = m[2];
      if (!target || target > 100000) return;
      last = now;
      cancelAnimationFrame(raf); clearTimeout(fin);
      var start = null;
      function done() { cancelAnimationFrame(raf); self = true; el.textContent = txt; Promise.resolve().then(function () { self = false; }); }
      fin = setTimeout(done, DUR + 150);
      function step(ts) {
        if (start === null) start = ts;
        var p = Math.min(1, (ts - start) / DUR);
        self = true;
        el.textContent = String(Math.round(target * ease(p))) + suffix;
        // نصفّر العلم بعد أن يستلم المراقب التغيير
        Promise.resolve().then(function () { self = false; });
        if (p < 1) raf = requestAnimationFrame(step);
        else done();
      }
      self = true; el.textContent = '0' + suffix; Promise.resolve().then(function () { self = false; });
      raf = requestAnimationFrame(step);
    }).observe(el, { childList: true, characterData: true, subtree: true });
  }
  function countUp(root) {
    root.querySelectorAll('[data-count]').forEach(function (el) {
      var target = parseInt(el.getAttribute('data-count'), 10), suf = el.getAttribute('data-suffix') || '';
      if (!target || el.__kt) return; el.__kt = 1;
      var t0 = Date.now(), over = false;
      var fin = setTimeout(function () { over = true; el.textContent = target + suf; }, 1700);
      function step() { if (over) return; var p = Math.min(1, Math.max(0, (Date.now() - t0 - 300) / 1100)); el.textContent = Math.round(target * ease(p)) + suf; if (p < 1) requestAnimationFrame(step); else { over = true; clearTimeout(fin); } }
      el.textContent = '0' + suf; requestAnimationFrame(step);
    });
  }
  function initTrend() {
    var box = document.getElementById('trendChart'); if (!box) return;
    new MutationObserver(function () { countUp(box); }).observe(box, { childList: true });
    countUp(box);
    ['repInsights', 'regularityRoot', 'servantsStats', 'bdReportRoot'].forEach(function (id) {
      var el = document.getElementById(id); if (!el) return;
      new MutationObserver(function () { countUp(el); }).observe(el, { childList: true });
      countUp(el);
    });
  }
  function init() { initTrend(); ids.forEach(function (id) { var el = document.getElementById(id); if (el) watch(el); }); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();

