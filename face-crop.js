/* قص الصورة الشخصية على الوجه (على الجهاز فقط، بدون إنترنت).
   الكاشف: pico.js (رخصة MIT) + ملف المصنِّف assets/facefinder.bin (~234 ك.ب).
   إن لم يُعثر على وجه أو تعذّر التحميل: قص مركزي مربّع كما كان. الصور لا تخرج من الجهاز. */
(function (root) {
  'use strict';
  let clsP = null;
  function loadClassifier() {
    if (clsP) return clsP;
    clsP = fetch('./assets/facefinder.bin').then(r => { if (!r.ok) throw new Error('facefinder'); return r.arrayBuffer(); })
      .then(b => root.pico.unpack_cascade(new Int8Array(b))).catch(() => { clsP = null; return null; });
    return clsP;
  }
  function gray(cv) {
    const w = cv.width, h = cv.height, d = cv.getContext('2d').getImageData(0, 0, w, h).data, g = new Uint8Array(w * h);
    for (let i = 0, j = 0; j < g.length; i += 4, j++) g[j] = (2 * d[i] + 7 * d[i + 1] + d[i + 2]) / 10;
    return { pixels: g, nrows: h, ncols: w, ldim: w };
  }
  /* يرجّع {cx,cy,size} بإحداثيات الصورة الأصلية، أو null */
  async function detect(img) {
    if (!root.pico) return null;
    const cls = await loadClassifier(); if (!cls) return null;
    const W = img.naturalWidth || img.width, H = img.naturalHeight || img.height;
    const k = Math.min(1, 480 / Math.max(W, H)), w = Math.max(1, Math.round(W * k)), h = Math.max(1, Math.round(H * k));
    const cv = document.createElement('canvas'); cv.width = w; cv.height = h; cv.getContext('2d').drawImage(img, 0, 0, w, h);
    let dets = root.pico.run_cascade(gray(cv), cls, { shiftfactor: 0.1, minsize: Math.max(24, Math.min(w, h) * 0.12), maxsize: Math.max(w, h), scalefactor: 1.1 });
    dets = root.pico.cluster_detections(dets, 0.2).filter(d => d[3] >= 5);
    if (!dets.length) return null;
    /* أكبر وجه بثقة كافية (الوجه الأكبر غالبًا هو صاحب الصورة) */
    dets.sort((a, b) => (b[2] * (1 + b[3] / 40)) - (a[2] * (1 + a[3] / 40)));
    const d = dets[0];
    return { cx: d[1] / k, cy: d[0] / k, size: d[2] / k };
  }
  /* مربّع القص: الوجه في الثلث العلوي-الأوسط، ويظهر بحجم مناسب مع هامش للملامح */
  function cropRect(W, H, f) {
    const side0 = Math.min(W, H);
    if (!f) return { x: (W - side0) / 2, y: (H - side0) / 2, side: side0, face: false };
    const side = Math.min(side0, Math.max(f.size * 2.2, 64));
    let x = f.cx - side / 2, y = f.cy - side * 0.46;
    x = Math.max(0, Math.min(W - side, x)); y = Math.max(0, Math.min(H - side, y));
    return { x, y, side, face: true };
  }
  async function cropSquare(img, S, quality) {
    const W = img.naturalWidth || img.width, H = img.naturalHeight || img.height;
    let f = null; try { f = await detect(img); } catch (e) { f = null; }
    const r = cropRect(W, H, f), cv = document.createElement('canvas'); cv.width = cv.height = S || 320;
    const c = cv.getContext('2d'); c.imageSmoothingQuality = 'high'; c.drawImage(img, r.x, r.y, r.side, r.side, 0, 0, cv.width, cv.height);
    return { dataUrl: cv.toDataURL('image/jpeg', quality || 0.82), face: r.face };
  }
  /* سقف حجم الصورة: الصورة بتتحفظ جوّه صف المخدوم وبتتنقل مع كل مزامنة، فحجمها مش تفصيلة عرض.
     لو الحد الأقصى اتعدّى، بننزّل الجودة والأبعاد بالتدريج لحد ما تدخل تحته — الصورة تفضل صورة، بس أخف. */
  const MAX_PHOTO_BYTES = 45000;
  const bytesOf = url => (typeof url === 'string' ? url.length : 0);
  async function cropSquareCapped(img, S, quality, maxBytes) {
    const cap = maxBytes || MAX_PHOTO_BYTES;
    const sizes = [S || 320, 240, 192, 160, 128];
    const quals = [quality || 0.82, 0.7, 0.6, 0.5];
    let last = null;
    for (const sz of sizes) {
      for (const q of quals) {
        const r = await cropSquare(img, sz, q);
        last = r;
        if (bytesOf(r.dataUrl) <= cap) return Object.assign({}, r, { bytes: bytesOf(r.dataUrl), capped: sz !== (S || 320) || q !== (quality || 0.82) });
      }
    }
    return Object.assign({}, last, { bytes: bytesOf(last.dataUrl), capped: true });
  }
  /* نفس السقف لكن على كانفس جاهز: المسار اللي مالقاش وش بيعمل قص مركزي، ومش مسموح يطلع صورة أكبر من الحد */
  function capCanvas(cv, maxBytes) {
    const cap = maxBytes || MAX_PHOTO_BYTES;
    const quals = [0.82, 0.7, 0.6, 0.5];
    let url = cv.toDataURL('image/jpeg', quals[0]);
    for (const q of quals) {
      url = cv.toDataURL('image/jpeg', q);
      if (bytesOf(url) <= cap) return { dataUrl: url, bytes: bytesOf(url), capped: q !== quals[0] };
    }
    /* الجودة لوحدها مش كفاية: نصغّر الأبعاد بالتدريج */
    let side = Math.min(cv.width, cv.height);
    for (const step of [240, 192, 160, 128, 96]) {
      const c2 = document.createElement('canvas'); c2.width = c2.height = Math.min(step, side);
      c2.getContext('2d').drawImage(cv, 0, 0, c2.width, c2.height);
      for (const q of quals) {
        url = c2.toDataURL('image/jpeg', q);
        if (bytesOf(url) <= cap) return { dataUrl: url, bytes: bytesOf(url), capped: true };
      }
    }
    return { dataUrl: url, bytes: bytesOf(url), capped: true };
  }
  /* صورة المخدوم كوسم img (أو '' لو مفيش صورة) لاستخدامها بدل الحرف الأول في أي مكان */
  const okPhoto = p => typeof p === 'string' && /^data:image\/[a-z+.-]+;base64,[A-Za-z0-9+\/=]+$/i.test(p);
  const byId = id => { try { return (root.KTData.state.students || []).find(x => x.id === id) || null; } catch (e) { return null; } };
  const photoImg = s => (s && okPhoto(s.photo)) ? '<img class="ph-img" alt="" src="' + s.photo + '">' : '';
  root.KTFace = { detect, cropRect, cropSquare, cropSquareCapped, capCanvas, MAX_PHOTO_BYTES, bytesOf, photoImg, byId, okPhoto };
})(window);

