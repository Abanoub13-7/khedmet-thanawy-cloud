/* خدمة ثانوي — v2.2 غلاف الواجهة (تنقل الموبايل: «المزيد» + مزامنة حالة التنقل).
   واجهة فقط: لا يلمس البيانات ولا يخزّن شيئًا (لا localStorage ولا IndexedDB).
   يلتف حول go() الموجودة فقط ليحدّث العناصر النشطة، ولا يغيّر سلوكها. */
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const btn = $('moreBtn'), sheet = $('moreSheet'), back = $('moreBackdrop');
  if (!btn || !sheet) return;
  const MORE_VIEWS = ['outreach', 'rounds', 'contests', 'servants', 'regularity', 'reports', 'settings'];
  let lastFocus = null;

  function isOpen() { return !sheet.hidden; }
  function openSheet() {
    lastFocus = document.activeElement;
    back.hidden = false; sheet.hidden = false;
    btn.setAttribute('aria-expanded', 'true');
    document.body.classList.add('sheet-open');
    const first = sheet.querySelector('.sheet-item'); if (first) first.focus();
  }
  function closeSheet(restore) {
    if (!isOpen()) return;
    sheet.hidden = true; back.hidden = true;
    btn.setAttribute('aria-expanded', 'false');
    document.body.classList.remove('sheet-open');
    if (restore !== false && lastFocus && lastFocus.focus) lastFocus.focus();
  }
  btn.addEventListener('click', () => (isOpen() ? closeSheet() : openSheet()));
  $('moreClose').addEventListener('click', () => closeSheet());
  back.addEventListener('click', () => closeSheet());
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && isOpen()) { e.preventDefault(); closeSheet(); return; }
    if (e.key === 'Tab' && isOpen()) { // حبس التركيز داخل الورقة
      const f = [...sheet.querySelectorAll('button:not([hidden])')].filter(x => !x.disabled);
      if (!f.length) return;
      const a = f[0], z = f[f.length - 1];
      if (e.shiftKey && document.activeElement === a) { e.preventDefault(); z.focus(); }
      else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a.focus(); }
    }
  });
  // أزرار الورقة: الانتقال يتم عبر مستمع data-view الموجود في app.js؛ هنا نغلق الورقة فقط
  sheet.querySelectorAll('.sheet-item').forEach(b => b.addEventListener('click', () => closeSheet(false)));
  $('moreBackupBtn').addEventListener('click', () => { closeSheet(false); if (window.KTDataHub) window.KTDataHub.open(); else $('backupBtn').click(); });
  const inst = $('moreInstallBtn'); if (inst) inst.addEventListener('click', () => closeSheet(false));

  function sync(view) {
    const inMore = MORE_VIEWS.indexOf(view) !== -1;
    btn.classList.toggle('active', inMore);
    sheet.querySelectorAll('.sheet-item').forEach(b => {
      const on = b.dataset.view === view;
      b.classList.toggle('active', on);
      if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    });
    document.querySelectorAll('.nav-item[data-view]').forEach(b => {
      if (b.classList.contains('active')) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    });
  }
  const prev = window.go;
  window.go = function (view) {
    const r = prev.apply(this, arguments);
    if (r && typeof r.then === 'function') r.then(() => sync(typeof activeView !== 'undefined' ? activeView : view));
    else sync(typeof activeView !== 'undefined' ? activeView : view);
    return r;
  };

  /* جداول الانتظام: على الموبايل تتحول الصفوف إلى بطاقات (style.css)، فنكتب لكل خلية اسم عمودها من رأس الجدول.
     تعمل على الشاشة فقط (سمة data-label) ولا تغيّر محتوى الخلايا ولا بياناتها. */
  function labelTables(root) {
    root.querySelectorAll('table.plan-table').forEach(t => {
      const hs = [...t.querySelectorAll('thead th')].map(h => h.textContent.trim());
      if (!hs.length) return;
      t.querySelectorAll('tbody tr').forEach(tr => [...tr.children].forEach((td, i) => {
        if (hs[i] && td.getAttribute('data-label') !== hs[i]) td.setAttribute('data-label', hs[i]);
      }));
    });
  }
  ['regularityView', 'regStudentDialog'].forEach(id => {
    const el = $(id); if (!el) return;
    let q = 0;
    new MutationObserver(() => { cancelAnimationFrame(q); q = requestAnimationFrame(() => labelTables(el)); })
      .observe(el, { childList: true, subtree: true });
  });
  sync(typeof activeView !== 'undefined' ? activeView : 'dashboard');
})();


