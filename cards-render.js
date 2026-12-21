/* خدمة ثانوي — رسم الكارنيهات (cards-render.js)
 *
 * نفس الكود بيرسم في المتصفح وفي الدالة السحابية: أي تغيير في المقاسات أو
 * علامات القص أو ترتيب الضهر بيتغيّر مرة واحدة للاتنين.
 * بيعتمد على أدوات PDF (pdf.js) وبيوصله: k (kit)، C (الألوان)، PW/PH،
 * BACK_VERSE، matrix (QR)، payload (لينك المخدوم).
 */
(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.KTCardsRender = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  /* النص السفلي في ضهر الكارنيه: مكانه هنا وبس (مزمور 122: 1، فاندايك) */
  const BACK_VERSE = ['فَرِحْتُ بِالْقَائِلِينَ لِي:', '«إِلَى بَيْتِ الرَّبِّ نَذْهَبُ»'];
  function make(ctx) {
    const { k, C, PW, PH, matrix, payload } = ctx;
  function cardsSheet(students, opts) {
    /* mirror: أعمدة الضهر معكوسة. الافتراضي مفتوح لأن أغلب الطابعات بتقلب الورقة من الحافة الطويلة،
       فمعكوسة = ضهر كل كارنيه بيطلع ورا وشه بالظبط. لو طابعتك بتقلب من الحافة القصيرة، اقفل الخيار. */
    const mirror = !(opts && opts.mirror === false);
    const P = ctx.PlanPDF, k = P.kit, C = P.COLORS, PW = P.PAGE_W, PH = P.PAGE_H;
    /* الشبكة بتتحسب من مقاس الورقة ومقاس الكارنيه، مش أرقام ثابتة:
       CR80 = 85.6 × 53.98 مم، فراغ 6 مم أفقي و4 مم رأسي، وأقل هامش 8 مم على الحافة. */
    const MM = 2.834645669, CARD_W = 85.6 * MM, CARD_H = 53.98 * MM;
    const GX = 6 * MM, GY = 4 * MM, MIN_M = 5 * MM;
    const COLS = Math.max(1, Math.floor((PW - 2 * MIN_M + GX) / (CARD_W + GX)));
    const ROWS = Math.max(1, Math.floor((PH - 2 * MIN_M + GY) / (CARD_H + GY)));
    const CW = CARD_W, CH = CARD_H;
    const x0 = (PW - (COLS * CW + (COLS - 1) * GX)) / 2, y0 = (PH - (ROWS * CH + (ROWS - 1) * GY)) / 2;
    const pages = []; let page = null, back = null;

    /* علامات القص: خطوط رفيعة في الفراغات بين الكارنيهات، بتمتد 4.5 مم بره الشبكة في الهامش،
       فبتطلع شبكة نضيفة تتقص بالمقص أو بالمقصلة من غير ما تتقاطع مع الكارنيهات. */
    const CUT = '#9AA0A8', CUT_W = 0.25, CUT_EXT = 2 * MM;
    function cutLines(pg) {
      const gw = COLS * CW + (COLS - 1) * GX, gh = ROWS * CH + (ROWS - 1) * GY;
      for (let r = 1; r < ROWS; r++) {
        const yy = y0 + r * (CH + GY) - GY / 2;
        k.rect(pg.bg, x0 - CUT_EXT, yy - CUT_W / 2, gw + 2 * CUT_EXT, CUT_W, CUT);
      }
      for (let c = 1; c < COLS; c++) {
        const xx = x0 + c * (CW + GX) - GX / 2;
        k.rect(pg.bg, xx - CUT_W / 2, y0 - CUT_EXT, CUT_W, gh + 2 * CUT_EXT, CUT);
      }
      /* علامات على حافة الورقة عند حدود الكارنيهات (فوق وتحت ويمين وشمال) */
      const tick = 3 * MM;
      for (let c = 0; c <= COLS; c++) {
        const xx = x0 + c * (CW + GX) - (c === COLS ? GX : 0);
        k.rect(pg.bg, xx - CUT_W / 2, y0 - CUT_EXT - tick, CUT_W, tick, CUT);
        k.rect(pg.bg, xx - CUT_W / 2, y0 + gh + CUT_EXT, CUT_W, tick, CUT);
      }
      for (let r = 0; r <= ROWS; r++) {
        const yy = y0 + r * (CH + GY) - (r === ROWS ? GY : 0);
        k.rect(pg.bg, x0 - CUT_EXT - tick, yy - CUT_W / 2, tick, CUT_W, CUT);
        k.rect(pg.bg, x0 + gw + CUT_EXT, yy - CUT_W / 2, tick, CUT_W, CUT);
      }
    }

    /* ورقة معايرة: كارنيه واحد في منتصف الصفحة، لتجربة الطابعة قبل طباعة الصف كله */
    if (opts && opts.test) {
      const pg = k.newPage(); pg.noWm = true;
      const x = (PW - CW) / 2, y = (PH - CH) / 2;
      drawCard(pg, (opts.sample || 'اسم المخدوم'), x, y);
      k.addText(pg, 'ورقة معايرة — كارنيه واحد في منتصف A4 (85.6 × 53.98 مم)', { x: PW / 2, y: y + CH + 26, size: 9, color: '#5B6270', align: 'center' });
      k.addText(pg, 'اطبعها الأول، وقيس الكارنيه بالمسطرة، وبعدها اطبع الصفحات الكاملة', { x: PW / 2, y: y + CH + 40, size: 7.5, color: '#8A8F98', align: 'center' });
      return { pages: [pg], title: 'ورقة معايرة الكارنيه' };
    }

    const list = students.slice();
    list.forEach((s, i) => {
      const slot = i % (COLS * ROWS);
      if (slot === 0) { page = k.newPage(); page.noWm = true; pages.push(page); back = k.newPage(); back.noWm = true; pages.push(back); }
      const col = slot % COLS, row = Math.floor(slot / COLS);
      /* في الطباعة العربية: العمود الأول على اليمين */
      const cx = x0 + (COLS - 1 - col) * (CW + GX), cy = y0 + row * (CH + GY);
      drawCard(page, s, cx, cy);
      /* الضهر: الصفحة اللي بعدها مباشرة، وبنفس الترتيب — ولو الازدواج شغال، الأعمدة معكوسة فيقع الضهر ورا وشه */
      const bx = mirror ? PW - cx - CW : cx;
      drawBack(back, bx, cy);
    });
    pages.forEach(cutLines);
    if (!pages.length) { page = k.newPage(); page.noWm = true; pages.push(page); k.addText(page, 'لا يوجد مخدومون لطباعة كارنيهاتهم', { x: PW / 2, y: 120, size: 14, align: 'center' }); }
    return { pages, title: 'كارنيهات خدمة ثانوي' };

    function drawBack(pg, x, y) {
      const NAVY = '#0D2147', LATT = '#173363', GOLD = '#C9973A', GOLD2 = '#E9C46A', bg = pg.bg, cx = x + CW / 2;
      const BL = 2.5;                                       /* حافة زيادة (bleed) فلا تظهر حواف بيضاء لو اتزحزح القص */
      k.rect(bg, x - BL, y - BL, CW + 2 * BL, CH + 2 * BL, NAVY);
      /* زخرفة خفيفة: صلبان قبطية صغيرة متساوية الأذرع في شبكة قطرية، بلون قريب جدًا من الخلفية (حبر قليل) */
      for (let r = 0, yy = y + 9; yy < y + CH - 6; r++, yy += 13) {
        for (let xx = x + 9 + (r % 2 ? 9 : 0); xx < x + CW - 6; xx += 18) {
          k.rect(bg, xx - 0.45, yy - 2.4, 0.9, 4.8, LATT); k.rect(bg, xx - 2.4, yy - 0.45, 4.8, 0.9, LATT);
        }
      }
      /* إطار ذهبي مزدوج + مربعات الأركان */
      k.rect(bg, x + 4.5, y + 4.5, CW - 9, CH - 9, null, GOLD, 1.1);
      k.rect(bg, x + 8, y + 8, CW - 16, CH - 16, null, '#8A6A2A', 0.5);
      [[x + 4.5, y + 4.5], [x + CW - 4.5, y + 4.5], [x + 4.5, y + CH - 4.5], [x + CW - 4.5, y + CH - 4.5]].forEach(p => k.rect(bg, p[0] - 2.4, p[1] - 2.4, 4.8, 4.8, GOLD2));
      /* لوحة اللوجو الكبيرة (يمين، تشغل أغلب ارتفاع الكارنيه) بإطار ذهبي مزدوج */
      const R0 = x + CW - 16, PWd = 110, PHt = 122, px = R0 - PWd, py = y + 15;
      k.rect(bg, px - 3.2, py - 3.2, PWd + 6.4, PHt + 6.4, null, GOLD2, 1.2);
      k.rect(bg, px - 5.6, py - 5.6, PWd + 11.2, PHt + 11.2, null, '#8A6A2A', 0.5);
      k.rect(bg, px, py, PWd, PHt, '#FFFFFF');
      const lh0 = k.A.logo.h / k.A.logo.w; let lw = PWd - 6, lh = lw * lh0; if (lh > PHt - 6) { lh = PHt - 6; lw = lh / lh0; }
      pg.fg.push({ t: 'img', name: 'Logo', x: px + (PWd - lw) / 2, y: py + (PHt - lh) / 2, w: lw, h: lh });
      /* العمود الأيسر: سطر الرعاية */
      const tx0 = x + 16, tx1 = px - 12, tcx = (tx0 + tx1) / 2, hw = (tx1 - tx0) / 2;
      const T = (str, yy, size, col, font, marks) => k.addText(pg, str, { x: tcx, y: yy, size, font: font || 'bold', color: col, align: 'center', marks: !!marks });
      T('تحت رعاية', y + 36, 8.4, GOLD, 'reg');
      let sz = 10.6; while (Math.max(k.measure('القمص إبرام توماس', 'bold', sz), k.measure('والقس رويس عادل', 'bold', sz)) > hw * 2 && sz > 8) sz -= 0.2;
      T('القمص إبرام توماس', y + 52, sz, GOLD2);
      k.rect(bg, tcx - 2.4, y + 61.3, 4.8, 4.8, GOLD); k.rect(bg, tcx - 22, y + 63.4, 14, 0.6, GOLD); k.rect(bg, tcx + 8, y + 63.4, 14, 0.6, GOLD);
      T('والقس رويس عادل', y + 80, sz, '#FFFFFF');
      k.rect(bg, tx0 + 6, y + 94, tx1 - tx0 - 12, 0.6, '#8A6A2A');
      /* الآية (بدون مرجع): سطران متوازنان بالذهبي، بينهما وفوقها زخرفة صغيرة */
      let vs = 9.6; const vw = tx1 - tx0 - 2; while (Math.max.apply(null, BACK_VERSE.map(l => k.measure(l, 'reg', vs))) > vw && vs > 6.5) vs -= 0.2;
      k.rect(bg, tcx - 0.5, y + 99, 1, 5, GOLD); k.rect(bg, tcx - 2.5, y + 100.8, 5, 1, GOLD);   /* صليب صغير */
      BACK_VERSE.forEach((ln, i) => T(ln, y + 117 + i * (vs + 6.5), vs, GOLD2, 'reg', true));
      k.rect(bg, tcx - 14, y + 117 + BACK_VERSE.length * (vs + 6.5) - 2.6, 28, 0.6, '#8A6A2A');
    }
    function drawCard(pg, s, x, y) {
      const R = x + CW, navy = '#0D2147';
      /* حافة زيادة زي الضهر بالظبط: 2.5 نقطة (0.88 مم) — الخلفية البيضاء والشريطين بيمتدوا معاها */
      const BL = 2.5;
      k.rect(pg.bg, x - BL, y - BL, CW + 2 * BL, CH + 2 * BL, '#FFFFFF');
      k.rect(pg.bg, x, y, CW, CH, null, '#B9C3D6', 0.8);
      k.rect(pg.bg, x - BL, y - BL, CW + 2 * BL, 5 + BL, navy);                       /* شريط علوي */
      k.rect(pg.bg, x - BL, y + 5, CW + 2 * BL, 1.6, C.gold);
      k.rect(pg.bg, x - BL, y + CH - 17, CW + 2 * BL, 17 + BL, navy);            /* شريط سفلي */
      k.rect(pg.bg, x - BL, y + CH - 17.8, CW + 2 * BL, 1.2, C.gold);
      /* الشعار + اسم الخدمة (يمين) */
      const lw = 34, lh = lw * k.A.logo.h / k.A.logo.w;
      pg.fg.push({ t: 'img', name: 'Logo', x: R - 10 - lw, y: y + 14, w: lw, h: lh });
      const tx = R - 10 - lw - 8;
      k.addText(pg, 'خدمة ثانوي', { x: tx, y: y + 30, size: 15, font: 'bold', color: C.navy });
      k.addText(pg, 'كنيسة الملكة والأنبا إبرام', { x: tx, y: y + 42, size: 7.6, color: C.goldDark });
      k.addText(pg, 'بالتحدي', { x: tx, y: y + 51, size: 7.6, color: C.goldDark });
      k.addText(pg, 'كارنيه الخدمة', { x: tx, y: y + 62, size: 7.6, font: 'bold', color: C.muted });
      /* الاسم */
      const nameX = R - 12, nameW = CW - 12 - 100 - 16;
      let size = 16, lines = k.wrapText(s.name || '', 'bold', size, nameW);
      while ((lines.length > 2 || lines.some(l => k.measure(l, 'bold', size) > nameW)) && size > 9) { size -= 0.5; lines = k.wrapText(s.name || '', 'bold', size, nameW); }
      lines = lines.slice(0, 2);
      let ny = y + 86; if (lines.length === 1) ny += 6;
      lines.forEach((l, j) => k.addText(pg, l, { x: nameX, y: ny + j * (size + 3), size, font: 'bold', color: C.navy }));
      const gy = y + CH - 17 - 12;
      k.addText(pg, [s.grade, s.education && s.education !== 'عام' ? 'تعليم ' + s.education : ''].filter(Boolean).join(' — '), { x: nameX, y: gy, size: 9.5, font: 'bold', color: C.goldDark });
      /* QR (يسار) بمنطقة هادئة بيضاء */
      const m = matrix(payload(s)), n = m.length, box = 92, quiet = 2, cell = box / (n + quiet * 2);
      const qx = x + 12, qy = y + 15 + (CH - 17 - 15 - box) / 2 - 3;   /* 9 نقطة من حد القص = 3.2 مم أمان */
      k.rect(pg.fg, qx - 3, qy - 3, box + 6, box + 6, '#FFFFFF', '#D8C089', 0.8);
      m.forEach((rw, r) => { let c = 0; while (c < n) { if (rw[c]) { let e = c; while (e < n && rw[e]) e++; k.rect(pg.fg, qx + (c + quiet) * cell, qy + (r + quiet) * cell, (e - c) * cell + 0.15, cell + 0.15, '#0B1B3A'); c = e; } else c++; } });
      k.addText(pg, 'امسح الكود: حضورك ونتيجتك وامتحانك', { x: x + CW / 2, y: y + CH - 8.6, size: 8, color: '#FFFFFF', align: 'center' });   /* 3 مم أمان من حد القص */
    }
  }

    function bytes(students, opts) {
      const layout = cardsSheet(students, opts);
      return { layout, bytes: ctx.PlanPDF.toPdfBytes(layout), name: 'كارنيهات-خدمة-ثانوي.pdf' };
    }
    return { cardsSheet, bytes };
  }
  /* ---------- حمولة الكود: مصدر واحد للعميل والسيرفر ----------
     قبل كده العميل كان بيبني «KT1:<id>» والسيرفر «KT:<id>»، والماسح مش بيعرف غير KT1:
     أو لينك صفحة المخدوم. فكارنيه من غير رمز سري كان بيطلع بكود ما يتقراش. */
  const PREFIX = 'KT1:';
  const TOKEN_RE = /^[A-Za-z0-9_\-]{16,80}$/;
  function payloadFor(s, base) {
    const obj = s && typeof s === 'object';
    const id = obj ? s.id : s;
    const tok = obj ? s.examToken : '';
    /* الكارت بيشيل الاتنين: الرمز السري وid المخدوم. الـid هو اللي بيخلّي جهاز الخادم يعرف
       مين صاحب الكارت من غير ما يقرا الرمز، فالمسح بيشتغل والنت قاطع. الكروت المطبوعة قبل
       كده شايلة الرمز لوحده، والماسح لازم يقبل الشكلين. */
    if (tok && TOKEN_RE.test(String(tok))) {
      try { return new URL('student.html#t=' + tok + (id ? '&s=' + encodeURIComponent(String(id)) : ''), base).href; } catch (_) { /* يسقط للاحتياطي */ }
    }
    return PREFIX + id;
  }
  /* نفس منطق الماسح: {id} أو {token} أو null — بيتستخدم في الاختبارات عشان
     نثبت إن اللي السيرفر بيطبعه الماسح بيقراه فعلًا. */
  function parseScan(text) {
    const t = String(text == null ? '' : text).trim();
    if (t.startsWith(PREFIX)) {
      const id = t.slice(PREFIX.length).trim();
      return /^[A-Za-z0-9_\-]{1,64}$/.test(id) ? { id } : null;
    }
    /* الشكل الجديد: الرمز وid المخدوم. الشكل القديم (كروت مطبوعة قبل التغيير): الرمز لوحده. */
    const both = /student\.html#t=([A-Za-z0-9_\-]{16,80})&s=([A-Za-z0-9_\-]{1,64})\s*$/.exec(t);
    if (both) return { token: both[1], id: both[2] };
    const m = /student\.html#t=([A-Za-z0-9_\-]{16,80})\s*$/.exec(t);
    if (m) return { token: m[1] };
    const only = /student\.html#s=([A-Za-z0-9_\-]{1,64})\s*$/.exec(t);
    if (only) return { id: only[1] };
    return null;
  }
  return { make, BACK_VERSE, PREFIX, TOKEN_RE, payloadFor, parseScan };
});
