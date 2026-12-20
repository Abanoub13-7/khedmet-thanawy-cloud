/* خدمة ثانوي — حضور بالـ QR + كارنيه المخدوم (v2)
   - كل مخدوم له رمز سري طويل (examToken، 128 بت عشوائية) بيتولّد في التطبيق ويتحفظ في سجله.
     الـ QR المطبوع على الكارنيه = لينك صفحة المخدوم «student.html#t=<الرمز>»: نفس الكارنيه يسجّل الحضور
     (الخادم يمسحه من التطبيق) ويفتح للمخدوم صفحته هو بس (نتيجته وامتحاناته) من غير تسجيل دخول.
   - الصيغة القديمة «KT1:<id>» لسه مقبولة في الماسح، وتُستخدم كاحتياطي لو الرمز لسه ما اتولّدش.
   - كارنيهات PDF (QR مرسوم كمستطيلات متجهة) + ماسح بالكاميرا يعمل بدون إنترنت (BarcodeDetector ثم jsQR كبديل لـ iOS)
   - المسح يسجّل «حاضر» بنفس مسار الحفظ المعتمد في attendance.js (بوابة الاجتماع + سجل التدقيق + trySave)
   - ملف المخدوم: حضور + افتقاد + عيد ميلاد + أرقام. */
(function (root) {
  'use strict';
  const $ = id => document.getElementById(id);
  const D = () => root.KTData.state;
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const PREFIX = 'KT1:';
  const TOKEN_RE = /^[A-Za-z0-9_\-]{16,80}$/;
  const reduced = () => root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches;
  /* النص السفلي في ضهر الكارنيه: تغييره يكون هنا فقط */
  const BACK_VERSE = ['فَرِحْتُ بِالْقَائِلِينَ لِي:', '«إِلَى بَيْتِ الرَّبِّ نَذْهَبُ»'];   /* مزمور 122: 1 (فاندايك) */
  const GRADES = ['أولى ثانوي', 'تانية ثانوي', 'تالتة ثانوي'];

  /* ---------- الكود ---------- */
  /* الكارنيه بيطبع لينك صفحة المخدوم بالرمز السري؛ لو الرمز لسه ما اتولّدش يرجع صيغة الرقم القديمة (حضور فقط) */
  function payload(s) {
    if (s && typeof s === 'object') {
      if (s.examToken && TOKEN_RE.test(s.examToken)) {
        try { return new URL('student.html#t=' + s.examToken, location.href).href; } catch (e) { /* يسقط للاحتياطي */ }
      }
      return PREFIX + s.id;
    }
    return PREFIX + s;   /* توافق قديم: استدعاء بالرقم مباشرة */
  }
  /* يرجع {id} أو {token} أو null */
  function parse(text) {
    const t = String(text || '').trim();
    if (t.startsWith(PREFIX)) {
      const id = t.slice(PREFIX.length).trim();
      return /^[A-Za-z0-9_\-]{1,64}$/.test(id) ? { id } : null;
    }
    const m = /student\.html#t=([A-Za-z0-9_\-]{16,80})\s*$/.exec(t);
    if (m) return { token: m[1] };
    return null;
  }

  /* ---------- الرمز السري لكل مخدوم ---------- */
  function genToken() {
    const u = new Uint8Array(16); crypto.getRandomValues(u);
    let bin = ''; u.forEach(b => { bin += String.fromCharCode(b); });
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  /* يولّد الرموز الناقصة ويحفظها (أمين الخدمة بس هو اللي يقدر يكتب المخدومين على السيرفر) */
  async function ensureTokens(list, opts) {
    opts = opts || {};
    if (root.KTRole && root.KTRole.get && !(root.KTRole.isAdmin && root.KTRole.isAdmin())) return false;
    const st = D(); const targets = (list || (st.students || [])).filter(x => x && x.active !== false);
    const missing = targets.filter(x => !TOKEN_RE.test(String(x.examToken || '')));
    if (!missing.length) return true;
    if (!root.isSecureContext || !crypto.getRandomValues) { if (!opts.quiet && root.toast) toast('المتصفح ده مش بيدعم توليد الرموز الآمنة'); return false; }
    missing.forEach(x => { x.examToken = genToken(); });
    const ok = await trySave();
    if (!ok) { missing.forEach(x => { delete x.examToken; }); return false; }
    registerTokens(missing).catch(() => {});
    if (!opts.quiet && root.toast) toast('اتولّدت رموز الكارنيهات لـ ' + missing.length + ' مخدوم');
    return true;
  }
  /* تسجيل الرموز على السيرفر (جدول البحث بتاع صفحة المخدوم). idempotent: يتكرر بأمان. */
  async function registerTokens(list) {
    const items = (list || []).filter(x => x && TOKEN_RE.test(String(x.examToken || ''))).map(x => ({ id: x.id, t: x.examToken }));
    if (!items.length) return true;
    if (!root.KTDB || typeof root.KTDB.registerTokens !== 'function') return false;
    try { await root.KTDB.registerTokens(items); return true; }
    catch (e) {
      if (root.toast) toast('الرموز اتحفظت، بس تسجيلها على السيرفر فشل. لو لسه مشغّلتش باتش SQL 2.0.0 شغّله، والتسجيل هيحصل تلقائيًا أول ما يشتغل.');
      return false;
    }
  }
  /* مرة واحدة بعد جاهزية التطبيق: أمين الخدمة يولّد الناقص + يعيد تسجيل الكل (يصلّح أي فشل سابق) */
  let autoEnsured = false;
  function autoEnsureTokens() {
    if (autoEnsured) return; autoEnsured = true;
    if (!root.KTRole || !root.KTRole.isAdmin || !root.KTRole.isAdmin()) return;
    (async () => {
      try {
        await ensureTokens(null, { quiet: true });
        const st = D();
        await registerTokens((st.students || []).filter(x => x.active !== false));
      } catch (e) { /* محاولة تانية عند الفتح الجاي */ autoEnsured = false; }
    })();
  }
  window.addEventListener('kt:ready', () => setTimeout(autoEnsureTokens, 1500));
  /* يضمن أن لكل مخدوم id (المخدومون المستوردون/القدامى عندهم id أصلًا؛ هذه شبكة أمان فقط) */
  function ensureIds() {
    let n = 0; (D().students || []).forEach(s => { if (!s.id) { s.id = (typeof uid === 'function' ? uid('S') : 'S-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8)); n++; } });
    return n;
  }
  function matrix(text) {
    const q = root.qrcode(0, 'M'); q.addData(text, 'Byte'); q.make();
    const n = q.getModuleCount(); const rows = [];
    for (let r = 0; r < n; r++) { const row = []; for (let c = 0; c < n; c++) row.push(q.isDark(r, c)); rows.push(row); }
    return rows;
  }
  function svgQr(text, color) {
    const m = matrix(text), n = m.length; let d = '';
    m.forEach((row, r) => { let c = 0; while (c < n) { if (row[c]) { let e = c; while (e < n && row[e]) e++; d += `M${c} ${r}h${e - c}v1h-${e - c}z`; c = e; } else c++; } });
    return `<svg class="qr-svg" viewBox="-2 -2 ${n + 4} ${n + 4}" shape-rendering="crispEdges" aria-hidden="true"><rect x="-2" y="-2" width="${n + 4}" height="${n + 4}" fill="#fff"/><path d="${d}" fill="${color || '#0B1B3A'}"/></svg>`;
  }

  /* ---------- كارنيهات PDF ---------- */
  function cardsSheet(students, opts) {
    /* mirror: أعمدة الضهر معكوسة. الافتراضي مفتوح لأن أغلب الطابعات بتقلب الورقة من الحافة الطويلة،
       فمعكوسة = ضهر كل كارنيه بيطلع ورا وشه بالظبط. لو طابعتك بتقلب من الحافة القصيرة، اقفل الخيار. */
    const mirror = !(opts && opts.mirror === false);
    const P = root.PlanPDF, k = P.kit, C = P.COLORS, PW = P.PAGE_W, PH = P.PAGE_H;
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
      k.addText(pg, 'كارنيه المخدوم', { x: tx, y: y + 62, size: 7.6, font: 'bold', color: C.muted });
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
      const qx = x + 10, qy = y + 15 + (CH - 17 - 15 - box) / 2 - 3;
      k.rect(pg.fg, qx - 3, qy - 3, box + 6, box + 6, '#FFFFFF', '#D8C089', 0.8);
      m.forEach((rw, r) => { let c = 0; while (c < n) { if (rw[c]) { let e = c; while (e < n && rw[e]) e++; k.rect(pg.fg, qx + (c + quiet) * cell, qy + (r + quiet) * cell, (e - c) * cell + 0.15, cell + 0.15, '#0B1B3A'); c = e; } else c++; } });
      k.addText(pg, 'امسح الكود: حضورك ونتيجتك وامتحانك', { x: x + CW / 2, y: y + CH - 5.5, size: 8, color: '#FFFFFF', align: 'center' });
    }
  }
  function cardsPdf(students, opts) {
    const layout = cardsSheet(students, opts);
    const bytes = root.PlanPDF.toPdfBytes(layout);
    return { layout, bytes, name: 'كارنيهات-خدمة-ثانوي.pdf', blob: new Blob([bytes], { type: 'application/pdf' }) };
  }

  /* ---------- تسجيل الحضور من المسح ---------- */
  let queue = Promise.resolve();
  function activeMeeting() { const id = root.KTAttendance && KTAttendance.currentMeetingId(); return id ? D().meetings.find(m => m.id === id) : null; }
  function meetingCounts(m) {
    if (!m) return { present: 0, total: 0 };
    const st = D(); const present = st.attendance.filter(a => a.meetingId === m.id && a.status === 'present').length;
    const total = st.students.filter(s => s.active !== false && (!m.grade || s.grade === m.grade)).length;
    return { present, total };
  }
  /* النتيجة: {kind:'ok'|'dup'|'unknown'|'inactive'|'blocked'|'nomeeting'|'invalid', student?, reason?, from?} */
  function process(text) {
    const next = queue.then(() => doScan(text)); queue = next.catch(() => {}); return next;
  }
  async function doScan(text) {
    const p = parse(text);
    if (!p) return { kind: 'invalid' };
    const st = D();
    const s = p.id ? st.students.find(x => x.id === p.id) : st.students.find(x => x.examToken && x.examToken === p.token);
    if (!s) return { kind: 'unknown' };
    const sid = s.id;
    /* وضع مخصص (مثلًا تكوين فرق المسابقة): نفس الماسح ونفس الكارنيه، والمعالجة من الجهة اللي فتحته */
    if (S.custom) { if (s.active === false) return { kind: 'inactive', student: s }; try { return await S.custom.handler(s); } catch (e) { return { kind: 'saveFail', student: s }; } }
    const m = activeMeeting();
    if (!m) return { kind: 'nomeeting', student: s };
    const gate = KTMeeting.attendanceGate(m);
    if (!gate.editable) return { kind: 'blocked', student: s, reason: gate.reason };
    if (s.active === false) return { kind: 'inactive', student: s };
    const ex = st.attendance.find(a => a.meetingId === m.id && a.studentId === sid);
    if (ex && ex.status === 'present') return { kind: 'dup', student: s };
    const from = ex ? ex.status : null;
    if (ex) ex.status = 'present'; else st.attendance.push({ id: uid('A'), meetingId: m.id, studentId: sid, status: 'present' });
    KTMeeting.syncLifecycle(m, st);
    KTMeeting.logAttendanceChange(m, st, [{ studentId: sid, from, to: 'present' }]);
    const ok = await trySave();
    if (!ok) return { kind: 'saveFail', student: s };
    try { refreshAll(); } catch (e) { /* العرض فقط */ }
    return { kind: 'ok', student: s, from };
  }

  /* ---------- صوت واهتزاز ---------- */
  let actx = null;
  function tone(freqs, dur, vol) {
    try {
      actx = actx || new (root.AudioContext || root.webkitAudioContext)(); if (actx.state === 'suspended') actx.resume();
      let t = actx.currentTime;
      freqs.forEach(f => { const o = actx.createOscillator(), g = actx.createGain(); o.type = 'sine'; o.frequency.value = f; g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol || 0.25, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + dur); o.connect(g); g.connect(actx.destination); o.start(t); o.stop(t + dur + 0.02); t += dur * 0.85; });
    } catch (e) { /* بدون صوت */ }
  }
  const buzz = p => { try { if (navigator.vibrate) navigator.vibrate(p); } catch (e) { /* */ } };
  function feedback(kind) {
    if (kind === 'ok') { tone([880, 1320], 0.14); buzz(60); }
    else if (kind === 'dup') { tone([440, 440], 0.12, 0.2); buzz([40, 60, 40]); }
    else { tone([260, 200], 0.18, 0.22); buzz([120, 60, 120]); }
  }

  /* ---------- شاشة المسح ---------- */
  const S = { el: null, stream: null, raf: 0, detector: null, canvas: null, ctx: null, last: { text: '', at: 0 }, recent: [], hideT: 0, open: false, camOk: false, noCam: false };
  const ICON_CHECK = '<svg class="qs-check" viewBox="0 0 52 52" aria-hidden="true"><circle class="qs-ring" cx="26" cy="26" r="23" fill="none"/><path class="qs-tick" d="M15 27l8 8 15-17" fill="none"/></svg>';
  const ICON_DUP = '<svg class="qs-check" viewBox="0 0 52 52" aria-hidden="true"><circle class="qs-ring" cx="26" cy="26" r="23" fill="none"/><path class="qs-tick" d="M26 14v15M26 36v1" fill="none"/></svg>';
  const ICON_X = '<svg class="qs-check" viewBox="0 0 52 52" aria-hidden="true"><circle class="qs-ring" cx="26" cy="26" r="23" fill="none"/><path class="qs-tick" d="M18 18l16 16M34 18L18 34" fill="none"/></svg>';

  function build() {
    if (S.el) return S.el;
    const el = document.createElement('div'); el.id = 'qrScanner'; el.className = 'qs'; el.hidden = true; el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-label', 'مسح كود الحضور');
    el.innerHTML = `
      <video class="qs-video" playsinline muted autoplay></video>
      <div class="qs-shade"></div>
      <div class="qs-top">
        <button type="button" class="qs-btn" id="qsClose" aria-label="إغلاق"><svg class="ico" aria-hidden="true"><use href="#i-x"/></svg></button>
        <div class="qs-meet" style="display:none" hidden><span class="qs-meet-k">الاجتماع</span><select id="qsMeeting" aria-label="الاجتماع"></select></div>
        <button type="button" class="qs-btn" id="qsTorch" aria-label="الفلاش" hidden><svg class="ico" aria-hidden="true"><use href="#i-bolt"/></svg></button>
      </div>
      <div class="qs-counter" id="qsCounter" aria-live="polite"></div>
      <button type="button" class="qs-finish" id="qsFinish" aria-label="إنهاء المسح وتسجيل الغياب"><svg class="ico" aria-hidden="true" viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg><b>إنهاء المسح</b><small id="qsFinishSub"></small></button>
      <div class="qs-frame" aria-hidden="true"><i></i><i></i><i></i><i></i><b class="qs-line"></b></div>
      <div class="qs-hint" id="qsHint">وجّه الكاميرا ناحية كود الكارنيه</div>
      <div class="qs-msg" id="qsMsg" hidden></div>
      <div class="qs-bottom">
        <div class="qs-result" id="qsResult" hidden></div>
        <div class="qs-recent" id="qsRecent"></div>
        <button type="button" class="qs-manual" id="qsManual">تسجيل يدوي بالاسم</button>
      </div>`;
    document.body.appendChild(el); S.el = el;
    $('qsClose').addEventListener('click', close);
    $('qsManual').addEventListener('click', () => { if (S.custom) { const f = S.custom.onManual; close(); if (f) f(); return; } close(); if (typeof go === 'function') go('attendance'); });
    $('qsTorch').addEventListener('click', toggleTorch);
    $('qsFinish').addEventListener('click', () => { if (S.custom) { const f = S.custom.onFinish; close(); if (f) f(); return; } finishScan(); });
    $('qsMeeting').addEventListener('change', e => { const src = $('meetingSelect'); if (src) { src.value = e.target.value; src.dispatchEvent(new Event('change', { bubbles: true })); } else KTAttendance.setMeeting(e.target.value); updateCounter(); });
    el.addEventListener('keydown', e => { if (e.key === 'Escape') close(); });
    document.addEventListener('visibilitychange', () => { if (document.hidden && S.open) stopCamera(); else if (!document.hidden && S.open && !S.noCam) startCamera(); });
    return el;
  }
  function fillMeetings() {
    const sel = $('qsMeeting'), src = $('meetingSelect'); if (!sel) return;
    sel.innerHTML = src ? src.innerHTML : ''; sel.value = KTAttendance.currentMeetingId() || (src && src.value) || '';
  }
  function updateCounter() {
    const el = $('qsCounter'); if (!el) return;
    if (S.custom) { el.innerHTML = S.custom.counter(); el.classList.remove('blocked'); const fb0 = $('qsFinish'); if (fb0) { fb0.disabled = false; fb0.querySelector('b').textContent = S.custom.finishLabel || 'تم'; $('qsFinishSub').textContent = ''; } return; }
    const fb1 = $('qsFinish'); if (fb1) fb1.querySelector('b').textContent = 'إنهاء المسح';
    const m = activeMeeting(); const c = meetingCounts(m);
    if (!m) { el.innerHTML = '<span>اختر اجتماعًا للبدء</span>'; return; }
    const g = KTMeeting.attendanceGate(m);
    el.innerHTML = `<b>${c.present}</b><span>حاضر من ${c.total}</span>` + (g.editable ? '' : `<em>التسجيل غير متاح</em>`);
    el.classList.toggle('blocked', !g.editable);
    const fb = $('qsFinish'); if (fb) { const p = finishPlan(m); fb.disabled = !g.editable; $('qsFinishSub').textContent = g.editable ? p.absent.length + ' غياب' : ''; }
  }
  function setMsg(html, kind) { const m = $('qsMsg'); if (!html) { m.hidden = true; return; } m.hidden = false; m.className = 'qs-msg ' + (kind || ''); m.innerHTML = html; }

  /* ---------- إنهاء المسح: الممسوحون حاضرون والباقي غائب تلقائيًا (بعد تأكيد) ----------
     لا نغيّر من سُجِّل حاضرًا أو معتذرًا من قبل: المعتذر يبقى معتذرًا، والغائب المسجَّل يبقى غائبًا.
     الغياب الجديد لطلبة نطاق الخادم في الاجتماع ده بس (KTRole.canSee، مكافئ kt__scope على
     السيرفر — I29): في اجتماع مقسّم بالفصول، كتابة غياب طلبة فصول تانية بتترفض الدفعة كلها
     على السيرفر فمبيتسجلش أي غياب. الحاضر والمعتذر والغائب المسجَّل بره النطاق (زائر اتمسح
     بالـ QR مثلًا) يفضلوا في قوائم العرض والعدّ زي ما هم ومبيتمسّوش، واللي ملوش سجل بره
     النطاق مبيتسجلوش غياب هنا — غيابه مسؤولية خادم فصله أو أمين الخدمة.
     لو KTRole مش محمّل أو الهوية لسه مش معروفة، النطاق مش معروف فمبنبعتش غياب لحد
     (fail-closed) بدل ما نبعت دفعة السيرفر هيرفضها كلها. */
  const inFinishScope = (m, s) => !!(root.KTRole && typeof root.KTRole.canSee === 'function' && root.KTRole.canSee(m, s));
  const hasFinishScope = m => !!(root.KTRole && typeof root.KTRole.scopeGrades === 'function' && root.KTRole.scopeGrades(m).length);
  function finishPlan(m) {
    const out = { present: [], excused: [], absentAlready: [], absent: [], unrecordedOutOfScope: [] };
    if (!m) return out;
    const st = D(); const rec = KTMeeting.recordsOf(m, st);
    KTMeeting.expectedStudents(m, st).forEach(s => {
      const v = rec.get(s.id);
      if (v === 'present') out.present.push(s); else if (v === 'excused') out.excused.push(s); else if (v === 'absent') out.absentAlready.push(s);
      else if (inFinishScope(m, s)) out.absent.push(s); else out.unrecordedOutOfScope.push(s);
    });
    return out;
  }
  async function finishScan(opts) {
    opts = opts || {}; const m = activeMeeting();
    if (!m) { if (root.toast) root.toast('اختر اجتماعًا أولًا'); return { ok: false, reason: 'nomeeting' }; }
    const gate = KTMeeting.attendanceGate(m);
    if (!gate.editable) { if (root.toast) root.toast(gate.reason || 'التسجيل غير متاح لهذا الاجتماع'); return { ok: false, reason: 'blocked' }; }
    if (root.KTAttendance && KTAttendance.hasPending && KTAttendance.hasPending() && KTAttendance.currentMeetingId() === m.id) {
      if (root.askDialog) await askDialog({ title: 'احفظ الحضور أولًا', message: 'في تغييرات في كشف الحضور لسه ما اتحفظتش. احفظها الأول وبعدين أنهِ المسح.', okText: 'حسنًا', hideCancel: true });
      return { ok: false, reason: 'pending' };
    }
    const plan = finishPlan(m);
    if (!plan.absent.length && !hasFinishScope(m)) {
      /* نطاق فاضي: مش «الكل متسجل»، الخادم أصلًا ملوش طلبة يسجّلهم في الاجتماع ده */
      if (root.toast) root.toast('مش متوزّع على فصل في الاجتماع ده، فمفيش مخدومين تسجّلهم فيه. التوزيعة بيحددها أمين الخدمة.');
      return { ok: false, reason: 'noscope', absent: 0, present: plan.present.length };
    }
    if (!plan.absent.length && !opts.skipConfirm) {
      if (root.toast) root.toast(plan.unrecordedOutOfScope.length ? 'مفيش غياب يتسجل في نطاقك' : 'كل المخدومين متسجلين، مفيش غياب يتسجل');
      return { ok: true, absent: 0, present: plan.present.length };
    }
    if (!opts.skipConfirm && root.askDialog) {
      const names = plan.absent.slice(0, 8).map(s => s.name); if (plan.absent.length > 8) names.push('و ' + (plan.absent.length - 8) + ' آخرين');
      const ok = await askDialog({
        title: plan.present.length ? 'إنهاء المسح وتسجيل الغياب' : 'لم تمسح أي مخدوم',
        message: `${plan.present.length} حاضر. هيتسجل غياب ${plan.absent.length} مخدوم لم يُمسحوا:` + (plan.excused.length ? ` (${plan.excused.length} معتذر هيفضلوا معتذرين)` : ''),
        items: names, okText: 'تسجيل الغياب', cancelText: 'رجوع للمسح', danger: !plan.present.length
      });
      if (!ok) return { ok: false, reason: 'cancel' };
    }
    const st = D(); const changes = [];
    plan.absent.forEach(s => {
      const ex = st.attendance.find(a => a.meetingId === m.id && a.studentId === s.id);
      const from = ex ? ex.status : null;
      if (ex) ex.status = 'absent'; else st.attendance.push({ id: uid('A'), meetingId: m.id, studentId: s.id, status: 'absent' });
      changes.push({ studentId: s.id, from, to: 'absent' });
    });
    KTMeeting.syncLifecycle(m, st);
    KTMeeting.logAttendanceChange(m, st, changes);
    const saved = await trySave();
    if (!saved) { if (root.toast) root.toast('تعذر حفظ الغياب، حاول تاني'); return { ok: false, reason: 'saveFail' }; }
    try { refreshAll(); } catch (e) { /* العرض فقط */ }
    close();
    if (root.toast) root.toast(`تم: ${plan.present.length} حاضر و ${plan.absent.length} غائب`);
    return { ok: true, present: plan.present.length, absent: plan.absent.length, excused: plan.excused.length };
  }

  async function open(opts) {
    opts = opts || {}; ensureIds(); build(); S.custom = opts.custom || null; S.recent = []; S.last = { text: '', at: 0 };
    S.el.setAttribute('aria-label', S.custom ? (S.custom.title || 'مسح كود') : 'مسح كود الحضور'); $('qsManual').textContent = S.custom ? (S.custom.manualLabel || 'إضافة يدوي بالاسم') : 'تسجيل يدوي بالاسم';
    if (!opts.keepMeeting && root.KTAttendance && !KTAttendance.currentMeetingId()) { /* يترك الاختيار الافتراضي */ }
    S.open = true; S.el.hidden = false; document.body.classList.add('qs-open'); fillMeetings(); updateCounter(); renderRecent();
    $('qsResult').hidden = true; setMsg('');
    S.noCam = !!opts.noCamera;
    if (S.noCam) { $('qsHint').textContent = 'وضع المعاينة: بدون كاميرا'; return; }
    await startCamera();
  }
  function close() {
    S.open = false; S.custom = null; stopCamera(); if (S.el) S.el.hidden = true; document.body.classList.remove('qs-open'); clearTimeout(S.hideT);
  }
  function camError(e) {
    const n = e && e.name;
    if (!root.isSecureContext) return ['الكاميرا تعمل فقط على رابط آمن (https). افتح التطبيق من الرابط الآمن.', 'insecure'];
    if (n === 'NotAllowedError' || n === 'SecurityError' || n === 'PermissionDeniedError') return ['الكاميرا مقفولة. فعّلها من إعدادات المتصفح للموقع ثم اضغط «إعادة المحاولة».', 'denied'];
    if (n === 'NotFoundError' || n === 'OverconstrainedError' || n === 'DevicesNotFoundError') return ['لا توجد كاميرا متاحة على هذا الجهاز.', 'nocam'];
    if (n === 'NotReadableError' || n === 'TrackStartError') return ['الكاميرا مستخدمة في تطبيق آخر. أغلقه ثم أعد المحاولة.', 'busy'];
    return ['تعذر تشغيل الكاميرا. يمكنك التسجيل اليدوي بالاسم.', 'err'];
  }
  async function startCamera() {
    stopCamera(); setMsg('');
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !root.isSecureContext) { const [t, k] = camError({ name: 'SecurityError' }); retryMsg(t, k); return; }
    $('qsHint').textContent = 'جارٍ تشغيل الكاميرا…';
    try {
      let stream;
      try { stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false }); }
      catch (e) { if (e && (e.name === 'OverconstrainedError' || e.name === 'NotFoundError')) stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false }); else throw e; }
      if (!S.open) { stream.getTracks().forEach(t => t.stop()); return; }
      S.stream = stream; const v = S.el.querySelector('video'); v.srcObject = stream; v.setAttribute('playsinline', ''); v.muted = true;
      try { await v.play(); } catch (e) { /* يبدأ تلقائيًا */ }
      S.camOk = true; $('qsHint').textContent = 'وجّه الكاميرا ناحية كود الكارنيه';
      const tr = stream.getVideoTracks()[0]; const caps = tr && tr.getCapabilities ? tr.getCapabilities() : {}; $('qsTorch').hidden = !caps.torch;
      if ('BarcodeDetector' in root) { try { S.detector = new BarcodeDetector({ formats: ['qr_code'] }); } catch (e) { S.detector = null; } }
      S.canvas = S.canvas || document.createElement('canvas'); S.ctx = S.canvas.getContext('2d', { willReadFrequently: true });
      loop();
    } catch (e) { const [t, k] = camError(e); retryMsg(t, k); }
  }
  function retryMsg(t, k) {
    $('qsHint').textContent = ''; setMsg(`<p>${esc(t)}</p><div class="qs-msg-acts">${k === 'insecure' || k === 'nocam' ? '' : '<button type="button" class="qs-act" id="qsRetry">إعادة المحاولة</button>'}<button type="button" class="qs-act ghost" id="qsMsgManual">تسجيل يدوي</button></div>`, 'err');
    const r = $('qsRetry'); if (r) r.addEventListener('click', startCamera);
    $('qsMsgManual').addEventListener('click', () => { if (S.custom) { const f = S.custom.onManual; close(); if (f) f(); return; } close(); if (typeof go === 'function') go('attendance'); });
  }
  function stopCamera() {
    cancelAnimationFrame(S.raf); S.raf = 0; S.camOk = false;
    if (S.stream) { S.stream.getTracks().forEach(t => t.stop()); S.stream = null; }
    const v = S.el && S.el.querySelector('video'); if (v) v.srcObject = null;
  }
  let torchOn = false;
  async function toggleTorch() {
    const tr = S.stream && S.stream.getVideoTracks()[0]; if (!tr) return; torchOn = !torchOn;
    try { await tr.applyConstraints({ advanced: [{ torch: torchOn }] }); $('qsTorch').classList.toggle('on', torchOn); } catch (e) { torchOn = false; }
  }
  let lastTick = 0, busy = false;
  function loop() {
    S.raf = requestAnimationFrame(async t => {
      if (!S.stream) return;
      if (t - lastTick > 110 && !busy) {
        lastTick = t; busy = true;
        try { const text = await readFrame(); if (text) onCode(text); } catch (e) { /* إطار فاشل */ }
        busy = false;
      }
      if (S.stream) loop();
    });
  }
  async function readFrame() {
    const v = S.el.querySelector('video'); if (!v || v.readyState < 2 || !v.videoWidth) return '';
    if (S.detector) { try { const r = await S.detector.detect(v); if (r && r.length) return r[0].rawValue || ''; return ''; } catch (e) { S.detector = null; } }
    const scale = Math.min(1, 720 / v.videoWidth), w = Math.round(v.videoWidth * scale), h = Math.round(v.videoHeight * scale);
    S.canvas.width = w; S.canvas.height = h; S.ctx.drawImage(v, 0, 0, w, h);
    const img = S.ctx.getImageData(0, 0, w, h); const r = root.jsQR && root.jsQR(img.data, w, h, { inversionAttempts: 'dontInvert' });
    return r ? r.data : '';
  }
  function onCode(text) {
    const now = Date.now();
    if (text === S.last.text && now - S.last.at < 3500) { S.last.at = now; return; }   /* نفس الكود ما زال أمام الكاميرا */
    S.last = { text, at: now };
    handleScan(text);
  }
  async function handleScan(text) {
    const res = await process(text); showResult(res); feedback(res.kind === 'ok' || res.kind === 'tok' ? 'ok' : res.kind === 'dup' || res.kind === 'tdup' ? 'dup' : 'err');
    if (res.kind === 'ok' || res.kind === 'dup' || res.kind === 'tok' || res.kind === 'tdup') {
      S.recent = S.recent.filter(r => r.id !== res.student.id); S.recent.unshift({ id: res.student.id, name: res.student.name, dup: res.kind === 'dup' || res.kind === 'tdup' }); S.recent = S.recent.slice(0, 6); renderRecent();
    }
    updateCounter(); return res;
  }
  function initial(s) { return esc((String(s.name || '').trim().split(/\s+/)[0] || '؟').slice(0, 1)); }
  function showResult(res) {
    const box = $('qsResult'); clearTimeout(S.hideT);
    const s = res.student; let cls = 'ok', icon = ICON_CHECK, title = '', sub = '', who = '';
    if (s) who = `<div class="qs-av ${s.gender === 'ولد' ? 'boy' : s.gender === 'بنت' ? 'girl' : ''}">${s.photo ? `<img alt="" src="${esc(s.photo)}">` : initial(s)}</div><div class="qs-who"><strong>${esc(s.name)}</strong><span>${esc([s.grade, s.education && s.education !== 'عام' ? 'تعليم ' + s.education : ''].filter(Boolean).join(' · '))}</span></div>`;
    switch (res.kind) {
      case 'ok': title = 'تم تسجيل الحضور'; sub = res.from === 'absent' ? 'كان مسجلًا غائبًا وتم تصحيحه إلى حاضر' : res.from === 'excused' ? 'كان مسجلًا بعذر وتم تصحيحه إلى حاضر' : ''; break;
      case 'dup': cls = 'dup'; icon = ICON_DUP; title = 'مسجّل بالفعل'; sub = 'تم تسجيل حضوره في هذا الاجتماع قبل كده'; break;
      case 'tok': title = 'اتضاف للفريق'; sub = res.team || ''; break;
      case 'tdup': cls = 'dup'; icon = ICON_DUP; title = 'موجود في الفريق بالفعل'; sub = res.team || ''; break;
      case 'tfull': cls = 'err'; icon = ICON_X; title = 'الفريق وصل للحد الأقصى'; sub = (res.team || '') + (res.max ? ' (' + res.max + ' أعضاء)' : ''); break;
      case 'tother': cls = 'err'; icon = ICON_X; title = 'موجود في فريق تاني'; sub = 'الفريق: ' + (res.other || ''); break;
      case 'blocked': cls = 'err'; icon = ICON_X; title = 'التسجيل غير متاح'; sub = res.reason || ''; break;
      case 'nomeeting': cls = 'err'; icon = ICON_X; title = 'اختر اجتماعًا أولًا'; sub = 'اختر الاجتماع من أعلى الشاشة'; break;
      case 'inactive': cls = 'err'; icon = ICON_X; title = 'المخدوم غير نشط'; sub = 'فعّل المخدوم من ملفه أولًا'; break;
      case 'unknown': cls = 'err'; icon = ICON_X; title = 'كود غير معروف'; sub = 'هذا الكود غير موجود في قاعدة بيانات الخدمة'; break;
      case 'saveFail': cls = 'err'; icon = ICON_X; title = 'تعذر الحفظ'; sub = 'لم يُسجَّل الحضور. حاول مرة أخرى'; break;
      default: cls = 'err'; icon = ICON_X; title = 'ده مش كارنيه خدمة ثانوي'; sub = 'امسح كود الكارنيه الخاص بالخدمة';
    }
    box.className = 'qs-result ' + cls; box.hidden = false;
    box.innerHTML = `<div class="qs-status">${icon}<div><b>${esc(title)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</div></div>${who ? `<div class="qs-student">${who}</div>` : ''}${res.kind === 'tother' && S.custom && S.custom.move ? '<button type="button" class="qs-act" id="qsMove">انقله لهذا الفريق</button>' : ''}${s ? '<button type="button" class="qs-act ghost" id="qsOpenProfile">فتح ملف المخدوم</button>' : ''}`;
    void box.offsetWidth; box.classList.add('in');
    const mv = $('qsMove'); if (mv) mv.addEventListener('click', async () => { mv.disabled = true; const r2 = await S.custom.move(s); showResult(r2); feedback(r2.kind === 'tok' ? 'ok' : 'err'); if (r2.kind === 'tok') { S.recent = S.recent.filter(r => r.id !== s.id); S.recent.unshift({ id: s.id, name: s.name, dup: false }); renderRecent(); } updateCounter(); });
    const b = $('qsOpenProfile'); if (b) b.addEventListener('click', () => { if (S.custom) return; close(); openProfile(s.id); });
    if (S.noHide) return;
    S.hideT = setTimeout(() => { box.classList.remove('in'); box.classList.add('out'); setTimeout(() => { box.hidden = true; box.classList.remove('out'); }, 300); }, res.kind === 'ok' ? 4200 : 6000);
  }
  function renderRecent() {
    const el = $('qsRecent'); if (!el) return;
    el.innerHTML = S.recent.map(r => `<span class="qs-chip ${r.dup ? 'dup' : ''}">${esc(KTText.name(r).split(/\s+/).slice(0, 2).join(' '))}</span>`).join('');
  }

  /* ---------- ملف المخدوم ---------- */
  function ageText(b) { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(b || ''); if (!m) return ''; const t = new Date(); let a = t.getFullYear() - +m[1]; if (t.getMonth() + 1 < +m[2] || (t.getMonth() + 1 === +m[2] && t.getDate() < +m[3])) a--; return a >= 0 && a < 80 ? a + ' سنة' : ''; }
  function dateAr(s) { const P = root.PlanPDF; return P && s ? P.dateLongAr(s) : ''; }
  const STAT = { present: ['حاضر', 'ok'], absent: ['غائب', 'bad'], excused: ['بعذر', 'warn'], unrecorded: ['لم يُسجَّل', 'mute'] };
  function profileDialog() {
    let d = $('qrProfileDialog'); if (d) return d;
    d = document.createElement('dialog'); d.id = 'qrProfileDialog'; d.className = 'modal qp-modal';
    d.innerHTML = '<div id="qpBody"></div>'; document.body.appendChild(d);
    d.addEventListener('click', e => { if (e.target === d) d.close(); });
    return d;
  }
  /* ----- v3.14: نقط المسابقات والشارات، كل الأرقام، الصورة ----- */
  const fmtN = n => { const v = Math.round(Number(n) * 10) / 10; return Number.isInteger(v) ? String(v) : v.toFixed(1); };
  function contestSection(st, s) {
    try {
      if (!root.KTContest) return '';
      const cs = root.KTContest.list(st).filter(c => c && c.id); if (!cs.length) return '';
      const items = cs.map(c => { root.KTContest.normalize && root.KTContest.normalize(c); if (root.KTContest.isTeams && root.KTContest.isTeams(c) && !root.KTContest.teamOf(c, s.id)) return ''; const res = root.KTContest.compute(c, st); const r = res.rows.find(x => x.student.id === s.id); if (!r) return ''; const aw = root.KTContestCert ? root.KTContestCert.awards(c, res).filter(a => a.holders.some(h => h.id === s.id)) : [];
        const badges = aw.map(a => `<span class="qp-badge" title="${esc(a.title)}">${root.KTContestCert.badgeSvg(a, 34)}<em>${esc(a.title)}</em></span>`).join('');
        return `<div class="qp-ct"><div class="qp-ct-h"><strong>${esc(c.name)}</strong><span class="qp-rank r${r.rank <= 3 && r.total > 0 ? r.rank : 0}">${r.total > 0 ? 'المركز ' + r.rank : 'بدون نقط'}</span></div><div class="qp-ct-n"><b>${fmtN(r.total)}</b> نقطة<small> · حضور ${fmtN(r.att)}${r.bonus ? ' · التزام ' + fmtN(r.bonus) : ''}${r.exam ? ' · اختبارات ' + fmtN(r.exam) : ''}</small></div>${badges ? `<div class="qp-badges">${badges}</div>` : ''}</div>`; }).filter(Boolean);
      return items.length ? `<section class="qp-sec"><h3>المسابقات والشارات</h3>${items.join('')}</section>` : '';
    } catch (e) { return ''; }
  }
  function phonesSection(s) {
    const rows = []; const C = root.KTContacts;
    if (s.whatsappNumber) rows.push(['واتساب المخدوم', s.whatsappNumber]);
    if (s.contactNumber && !s.sameWhatsappContact) rows.push(['رقم التواصل', s.contactNumber]);
    (s.additionalPhones || []).forEach(p => { if (!p || !p.number) return; let lab = 'رقم إضافي'; try { lab = (C.isSelfPhone(p) ? 'رقم المخدوم' : C.ownerLabel(p)) + ((!C.isSelfPhone(p) && C.relationFor(p.ownerType, p.relationship)) ? ' (' + C.relationFor(p.ownerType, p.relationship) + ')' : ''); } catch (e) { } rows.push([lab, p.number]); });
    if (!rows.length) return '';
    return `<section class="qp-sec"><h3>التواصل وأرقام الأهل</h3>${rows.map(p => `<div class="qp-o"><span>${esc(p[0])}</span><b dir="ltr">${esc(p[1])}</b><a class="qp-call" href="tel:${esc(String(p[1]).replace(/[^\d+]/g, ''))}" aria-label="اتصال">اتصال</a></div>`).join('')}</section>`;
  }
  function lastContact(st, id) { return root.KTFollowup ? KTFollowup.lastLine(st, id) : 'لسه ماتواصلناش معاه من التطبيق.'; }
  function resizePhoto(file) { return new Promise((res, rej) => { const img = new Image(), u = URL.createObjectURL(file); img.onload = async () => { try { const r = root.KTFace ? await root.KTFace.cropSquare(img, 320, 0.82) : null; if (r) { URL.revokeObjectURL(u); resizePhoto.lastFace = r.face; return res(r.dataUrl); } } catch (e) {} const S = 320, side = Math.min(img.width, img.height), cv = document.createElement('canvas'); cv.width = cv.height = S; cv.getContext('2d').drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, S, S); URL.revokeObjectURL(u); resizePhoto.lastFace = false; res(cv.toDataURL('image/jpeg', 0.82)); }; img.onerror = () => { URL.revokeObjectURL(u); rej(new Error('الصورة مش مقروءة')); }; img.src = u; }); }
  function openProfile(id) {
    const st = D(), s = st.students.find(x => x.id === id); if (!s) return;
    const dlg = profileDialog();
    const reg = KTMeeting.regularity(st, { mode: 'last', n: 8, studentId: id }); const row = reg.allRows.find(r => r.student.id === id);
    const hist = row ? row.history.slice().reverse() : [];
    const cat = row ? ({ perfect: ['مواظب جدًا', 'ok'], regular: ['منتظم', 'ok'], follow: ['يحتاج متابعة', 'warn'], irregular: ['غير منتظم', 'bad'] }[row.category] || null) : null;
    const outs = (st.outreach || []).filter(o => o.studentId === id).sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || ''))).slice(0, 5);
    const OL = (root.KTOutreach && KTOutreach.STATUS_LABELS) || {};
    const bd = s.birthDate; const bdOk = /^\d{4}-\d{2}-\d{2}$/.test(bd || '');
    let next = null; if (bdOk && root.KTBirthday && KTBirthday.nextOccurrence) { try { const p = KTBirthday.usable(s); next = p ? KTBirthday.nextOccurrence(p) : null; } catch (e) { next = null; } }
    const streak = row ? (function () { let b = 0, c = 0; (row.history || []).forEach(h => { if (h.status === 'present') { c++; b = Math.max(b, c); } else if (h.status !== 'excused') c = 0; }); return b; })() : 0;
    const pctTxt = row && row.pct != null ? Math.round(row.pct) + '%' : '—';
    $('qpBody').innerHTML = `
      <div class="qp-head"><button type="button" class="close-btn" id="qpClose" aria-label="إغلاق"><svg class="ico" aria-hidden="true"><use href="#i-x"/></svg></button>
        <div class="qp-av ${s.gender === 'ولد' ? 'boy' : s.gender === 'بنت' ? 'girl' : ''}">${s.photo ? `<img alt="" src="${esc(s.photo)}">` : initial(s)}<button type="button" class="qp-cam" id="qpPhoto" aria-label="تغيير الصورة"><svg class="ico" aria-hidden="true" focusable="false"><use href="#i-plus"/></svg></button><input type="file" id="qpPhotoIn" accept="image/*" hidden>${s.photo && root.KTRole && root.KTRole.isAdmin() ? `<button type="button" class="qp-cam qp-del" id="qpPhotoDel" aria-label="حذف الصورة"><svg class="ico" aria-hidden="true" focusable="false"><use href="#i-x"/></svg></button>` : ''}</div>
        <div class="qp-id"><h2>${esc(s.name)}</h2><div class="qp-chips"><span class="chip">${esc(s.grade || '')}</span>${s.education ? `<span class="chip">تعليم ${esc(s.education)}</span>` : ''}${s.active === false ? '<span class="chip orange">غير نشط</span>' : ''}${cat ? `<span class="qp-cat ${cat[1]}">${cat[0]}</span>` : ''}</div></div>
        <div class="qp-qr" title="كود الكارنيه">${svgQr(payload(s))}</div></div>
      <div class="qp-stats"><div><b>${pctTxt}</b><span>نسبة الحضور</span></div><div><b>${row ? row.present : 0}</b><span>حاضر</span></div><div><b>${row ? row.absent : 0}</b><span>غائب</span></div><div><b>${row ? row.excused : 0}</b><span>بعذر</span></div></div>
      <div class="qp-sub">${hist.length ? `أطول حضور متتالي في آخر ${hist.length} اجتماعات: <b>${streak}</b> · ` : ''}${esc(lastContact(st, id))}</div>
      ${contestSection(st, s)}
      <section class="qp-sec"><h3>آخر الاجتماعات</h3>${hist.length ? `<div class="qp-hist">${hist.map(h => { const t = STAT[h.status] || STAT.unrecorded; return `<div class="qp-h ${t[1]}" title="${esc(h.name)}"><i></i><span>${esc((h.date || '').slice(5).replace('-', '/'))}</span><em>${t[0]}</em></div>`; }).join('')}</div>` : '<p class="muted small">لا توجد اجتماعات مُنهاة محسوبة بعد.</p>'}</section>
      <section class="qp-sec"><h3>عيد الميلاد</h3>${bdOk ? `<p>${esc(dateAr(bd))}${ageText(bd) ? ' · ' + ageText(bd) : ''}</p>${next ? `<p class="muted small">${next.daysUntil === 0 ? 'عيد ميلاده النهاردة' : 'بعد ' + next.daysUntil + ' يوم'}</p>` : ''}` : '<p class="muted small">تاريخ الميلاد غير مسجّل.</p>'}</section>
      <section class="qp-sec"><div class="fu-h3row"><h3>الافتقاد والتواصل</h3><button type="button" class="fu-go" id="qpFollow">تواصل وسجّل</button></div>${root.KTFollowup ? KTFollowup.timelineHtml(st, id, 8) : ''}</section>
      ${phonesSection(s)}
      <div class="qp-acts"><button type="button" class="secondary-btn admin-only" id="qpCard">كارنيه PDF</button><button type="button" class="secondary-btn admin-only" id="qpEdit">تعديل البيانات</button></div>`;
    if (!dlg.open) dlg.showModal();
    $('qpClose').addEventListener('click', () => dlg.close());
    $('qpPhoto').addEventListener('click', () => $('qpPhotoIn').click());
    const delBtn = $('qpPhotoDel');
    if (delBtn) delBtn.addEventListener('click', async () => {
      /* I53: حذف صورة المخدوم لأمين الخدمة بس — الزر أصلًا ما بيترسمش للخادم،
         والحارس ده لو العنصر اتزرع في DOM بأي طريق. السيرفر كمان بيحمي photo
         في kt__protect_student_fields فحفظ الخادم ما يقدرش يمسحها. */
      if (!(root.KTRole && root.KTRole.isAdmin())) { if (typeof toast === 'function') toast('حذف الصورة لأمين الخدمة بس'); return; }
      try {
        const yes = typeof askDialog === 'function' ? await askDialog({ title: 'حذف الصورة', message: 'حذف صورة «' + s.name + '»؟ هيرجع الحرف الأول مكانها في كل الصفحات.', okText: 'حذف الصورة', cancelText: 'إلغاء', danger: true }) : true;
        if (!yes) return;
        const prev = s.photo; delete s.photo;
        if (typeof trySave === 'function' && !(await trySave())) { s.photo = prev; return; }
        if (typeof refreshAll === 'function') { try { refreshAll(); } catch (e2) {} }
        try { const V = root.KTDrive; if (V && V.configured()) { const x = V.cfg(); x.pending = true; if (V.put) V.put(x); setTimeout(() => V.auto('photo'), 4000); } } catch (e3) {}
        if (typeof toast === 'function') toast('اتحذفت الصورة');
        openProfile(id);
      } catch (er) { if (typeof toast === 'function') toast(er.message || 'تعذر حذف الصورة'); }
    });
    $('qpPhotoIn').addEventListener('change', async e => { const f = e.target.files && e.target.files[0]; if (!f) return; try { const prev = s.photo; s.photo = await resizePhoto(f); if (typeof trySave === 'function' && !(await trySave())) { s.photo = prev; return; } if (typeof refreshAll === 'function') { try { refreshAll(); } catch (e2) {} } if (typeof toast === 'function') toast(resizePhoto.lastFace ? 'اتحفظت الصورة وقرّبت على الوجه' : 'اتحفظت الصورة (مفيش وجه واضح، اتقصت من النص)'); openProfile(id); } catch (er) { if (typeof toast === 'function') toast(er.message || 'تعذر حفظ الصورة'); } });
    $('qpFollow').addEventListener('click', () => { if (root.KTFollowup) KTFollowup.open(id, {}); });
    $('qpEdit').addEventListener('click', () => { dlg.close(); if (typeof openStudentForm === 'function') openStudentForm(id); });
    $('qpCard').addEventListener('click', () => { dlg.close(); previewCards([s]); });
  }

  /* ---------- نافذة الكارنيهات ---------- */
  /* ورقة معايرة: كارنيه واحد في نص A4، بنفس دالة الرسم — مش صفحة تانية بحسابها */
  function previewTestCard() {
    if (!(root.KTRole && root.KTRole.guardExport())) return; /* I53 */
    return KTMeetingsUI.showPdfPreview('ورقة معايرة الكارنيه', () => {
      const layout = cardsSheet([], { test: true, sample: 'اسم المخدوم' });
      const bytes = root.PlanPDF.toPdfBytes(layout);
      return { layout, bytes, name: 'ورقة-معايرة-كارنيه.pdf', blob: new Blob([bytes], { type: 'application/pdf' }) };
    });
  }
  async function previewCards(list, opts) {
    if (!(root.KTRole && root.KTRole.guardExport())) return; /* I53: الكارنيه عليه رمز المخدوم السري */
    if (!list.length) { toast('اختر مخدومًا واحدًا على الأقل'); return; }
    try { await ensureTokens(list, { quiet: true }); } catch (e) { /* يطبع بالاحتياطي */ }
    const t = `كارنيهات QR — ${list.length} مخدوم`;
    return KTMeetingsUI.showPdfPreview(t, () => cardsPdf(list, opts));
  }
  function cardsDialog() {
    if (!(root.KTRole && root.KTRole.guardExport())) return; /* I53 */
    let d = $('qrCardsDialog');
    if (!d) {
      d = document.createElement('dialog'); d.id = 'qrCardsDialog'; d.className = 'modal qc-modal';
      d.innerHTML = `<div class="modal-head"><div><span class="eyebrow">الحضور بالـ QR</span><h2>كارنيهات المخدومين</h2></div><button type="button" class="close-btn" id="qcClose" aria-label="إغلاق"><svg class="ico" aria-hidden="true"><use href="#i-x"/></svg></button></div>
        <p class="muted small">كل كارنيه عليه كود سري خاص بالمخدوم: نفس الكارنيه يسجّل حضوره ويفتح له صفحته (نتيجته وامتحاناته) من غير دخول. الكود لا يحمل اسمًا ولا أي بيانات. الورقة A4 فيها 10 كارنيهات، وبعد كل صفحة ضهرها. اطبع «وجهين» وقلب من الحافة الطويلة.</p>
        <label>الصف<select id="qcGrade"><option value="">كل الصفوف</option>${GRADES.map(g => `<option>${g}</option>`).join('')}</select></label>
        <div class="qc-list-head"><label class="checkbox-label"><input type="checkbox" id="qcAll" checked> تحديد الكل</label><span id="qcCount" class="muted small"></span></div>
        <div id="qcList" class="qc-list"></div>
        <label class="checkbox-label"><input type="checkbox" id="qcMirror" checked> طباعة على الوشين — اعكس أعمدة الضهر عشان كل كارنيه يطلع ورا نفسه</label>
        <div class="modal-actions wrap"><button type="button" class="secondary-btn" id="qcCancel">إغلاق</button><button type="button" class="secondary-btn" id="qcTest">ورقة معايرة (كارنيه واحد)</button><button type="button" class="primary-btn" id="qcGo">معاينة وتصدير PDF</button></div>`;
      document.body.appendChild(d);
      const render = () => {
        const g = $('qcGrade').value; const list = D().students.filter(s => s.active !== false && (!g || s.grade === g)).sort((a, b) => GRADES.indexOf(a.grade) - GRADES.indexOf(b.grade) || String(a.name).localeCompare(b.name, 'ar'));
        $('qcList').innerHTML = list.map(s => `<label class="qc-row"><input type="checkbox" value="${esc(s.id)}" checked><span>${esc(s.name)}</span><em>${esc(s.grade || '')}</em></label>`).join('') || '<p class="muted small">لا يوجد مخدومون.</p>';
        $('qcAll').checked = true; count();
      };
      const count = () => { const n = d.querySelectorAll('#qcList input:checked').length; $('qcCount').textContent = n + ' كارنيه (' + Math.ceil(n / 10) + ' ورقة وجهين)'; };
      d._render = render;
      $('qcGrade').addEventListener('change', render);
      $('qcAll').addEventListener('change', e => { d.querySelectorAll('#qcList input').forEach(i => { i.checked = e.target.checked; }); count(); });
      $('qcList').addEventListener('change', count);
      $('qcClose').addEventListener('click', () => d.close()); $('qcCancel').addEventListener('click', () => d.close());
      $('qcTest').addEventListener('click', () => { d.close(); previewTestCard(); });
      $('qcGo').addEventListener('click', () => {
        const ids = new Set([...d.querySelectorAll('#qcList input:checked')].map(i => i.value));
        const list = D().students.filter(s => ids.has(s.id)).sort((a, b) => GRADES.indexOf(a.grade) - GRADES.indexOf(b.grade) || String(a.name).localeCompare(b.name, 'ar'));
        const mirror = !!($('qcMirror') && $('qcMirror').checked);
        d.close(); previewCards(list, { mirror });
      });
    }
    ensureIds(); d._render(); if (!d.open) d.showModal();
  }

  function wire() {
    const sb = $('qrScanBtn'); if (sb) sb.addEventListener('click', () => open());
    const cb = $('qrCardsBtn'); if (cb) cb.addEventListener('click', cardsDialog);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire); else wire();

  root.KTQR = { payload, parse, matrix, svgQr, cardsSheet, cardsPdf, ensureIds, ensureTokens, registerTokens, process, handleScan, openScanner: open, closeScanner: close, finishScan, finishPlan, openProfile, openCards: cardsDialog, previewCards, _state: S };
})(window);

