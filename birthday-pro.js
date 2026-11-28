/* خدمة ثانوي — عنوان صفحة أعياد الميلاد (عرض فقط): لما تفتح تبويب العنوان يتغيّر ليبان إنها صفحة أعياد الميلاد. */
(function (root) {
  'use strict';
  function init() {
    const view = document.getElementById('outreachView'), tabs = document.getElementById('outTabs'); if (!view || !tabs) return;
    const h = view.querySelector('.page-heading'); if (!h) return;
    const eb = h.querySelector('.eyebrow'), h2 = h.querySelector('h2'), p = h.querySelector('p'); if (!eb || !h2 || !p) return;
    const orig = [eb.textContent, h2.textContent, p.textContent];
    const BD = ['أعياد الميلاد', 'أعياد الميلاد', 'اعرف مين عيد ميلاده النهاردة وجاي، وجهّز رسالة تهنئة لكل مخدوم لوحده.'];
    const apply = () => {
      const on = !!tabs.querySelector('[data-otab="birthdays"].active');
      document.body.classList.toggle('bd-mode', on);
      const v = on ? BD : orig; eb.textContent = v[0]; h2.textContent = v[1]; p.textContent = v[2];
    };
    tabs.addEventListener('click', () => setTimeout(apply, 0));
    new MutationObserver(apply).observe(tabs, { attributes: true, subtree: true, attributeFilter: ['class'] });
    apply();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})(window);

