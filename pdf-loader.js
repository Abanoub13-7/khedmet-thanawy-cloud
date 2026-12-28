/* خدمة ثانوي — تحميل أصول PDF عند الحاجة (pdf-loader.js)
 * أصول الخط واللوجو (pdf-assets.js، حوالي ٣٦٧ ك.ب مضغوط) كانت أول ملف في الصفحة وبتتحمّل مع كل فتح.
 * بقت تتحمّل بعد ما التطبيق يفتح (أو أول ما حد يلمس زر تصدير PDF)، والتصدير نفسه بينتظرها.
 * مفيش أي منطق PDF هنا: الدوال نفسها في pdf.js. */
(function (root) {
  'use strict';
  const SRC = 'pdf-assets.js';
  let loading = null;
  /* pdf-assets.js بيعرّف PDF_ASSETS كـ const على مستوى السكربت، فبنقراه بالاسم مش من window */
  function assets() { try { return typeof PDF_ASSETS !== 'undefined' ? PDF_ASSETS : null; } catch (_) { return null; } }

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src; s.async = true;
      s.onload = () => resolve();
      s.onerror = () => reject(new Error('تعذر تحميل ' + src));
      document.head.appendChild(s);
    });
  }

  /* يرجّع Promise يتحل لما الأصول تبقى جاهزة (ومربوطة بـ pdf.js) */
  function ensurePDF() {
    const a = assets(); if (a) { if (root.PlanPDF && root.PlanPDF.setAssets) root.PlanPDF.setAssets(a); return Promise.resolve(); }
    if (loading) return loading;
    loading = loadScript(SRC)
      .then(() => {
        const a = assets(); if (!a) throw new Error('ملف أصول PDF مش محمّل');
        if (root.PlanPDF && root.PlanPDF.setAssets) root.PlanPDF.setAssets(a);
        return a;
      })
      .catch(e => { loading = null; throw e; });
    return loading;
  }

  /* أي زر بيصدّر PDF: نحمّل الأول، وبعدين نعيد الضغط عادي */
  const GUARDED = '#brPdf,#brPreview,#brPrint,#rgExport,#rgPreview,#previewExport,#previewPrint,#rpExport,#rpPreview,#qrCardsBtn,#exportStudentsXlsxBtn';
  document.addEventListener('click', e => {
    const t = e.target && e.target.closest ? e.target.closest(GUARDED) : null;
    if (!t || assets()) return;
    e.preventDefault(); e.stopPropagation();
    ensurePDF().then(() => { try { t.click(); } catch (_) { } })
      .catch(() => { try { root.toast && root.toast('تعذر تجهيز ملف PDF — اتأكد من النت وجرب تاني'); } catch (_) { } });
  }, true);

  /* تحميل هادي بعد ما التطبيق يفتح: أول تصدير يبقى جاهز من غير ما نعطّل الفتح نفسه */
  const warmPdf = () => {
    const idle = root.requestIdleCallback || (f => setTimeout(f, 1200));
    idle(() => { if (navigator.onLine !== false) ensurePDF().catch(() => { }); });
  };
  root.addEventListener('kt:ready', warmPdf);
  if (window.__ktAppReady) warmPdf();   /* اتحمّل بعد ما التطبيق بقى جاهز */

  root.KTEnsurePDF = ensurePDF;
})(window);
