/* خدمة ثانوي — شهادات تقدير المسابقات والشارات (contest-cert.js)
 * - شهادة PDF حقيقية بمقاس A4 أفقي (نفس محرك pdf.js: خط Amiri، نص قابل للتحديد) لكل فائز حسب مركزه.
 * - الشارات تُحسب من نتيجة المسابقة وتُرسم SVG. */
(function (root) {
  'use strict';
  const P = () => root.PlanPDF, K = () => root.PlanPDF.kit;
  const W = 841.89, H = 595.28;
  const TONES = {
    1: { main: '#C9973A', dark: '#8A6212', light: '#F3E6C4', name: 'ذهبي' },
    2: { main: '#9BA5B5', dark: '#5C677A', light: '#E7EBF2', name: 'فضي' },
    3: { main: '#B8763E', dark: '#7A4A22', light: '#F1DFCB', name: 'برونزي' }
  };
  const RANK_WORD = ['', 'الأول', 'الثاني', 'الثالث'];
  const NAVY = '#0D2147', SAND = '#FBF7EC';

  const circle = (cx, cy, r, n) => { const a = []; for (let i = 0; i < (n || 56); i++) { const t = i / (n || 56) * Math.PI * 2; a.push([cx + Math.cos(t) * r, cy + Math.sin(t) * r]); } return a; };
  const scallop = (cx, cy, r1, r2, teeth) => { const a = []; for (let i = 0; i < teeth * 2; i++) { const t = i / (teeth * 2) * Math.PI * 2, r = i % 2 ? r2 : r1; a.push([cx + Math.cos(t) * r, cy + Math.sin(t) * r]); } return a; };
  const poly = (arr, pts, fill) => arr.push({ t: 'poly', pts, fill });
  const diamond = (arr, cx, cy, r, fill) => poly(arr, [[cx, cy - r], [cx + r, cy], [cx, cy + r], [cx - r, cy]], fill);

  function frame(pg) {
    const k = K(), f = pg.bg, g = '#C9973A';
    k.rect(f, 0, 0, W, H, SAND);
    k.rect(f, 14, 14, W - 28, H - 28, NAVY);
    k.rect(f, 24, 24, W - 48, H - 48, SAND);
    k.rect(f, 30, 30, W - 60, H - 60, null, g, 1.8);
    k.rect(f, 37, 37, W - 74, H - 74, null, NAVY, 0.6);
    /* زخارف الأركان */
    [[30, 30, 1, 1], [W - 30, 30, -1, 1], [30, H - 30, 1, -1], [W - 30, H - 30, -1, -1]].forEach(([x, y, sx, sy]) => {
      poly(f, [[x, y], [x + sx * 54, y], [x, y + sy * 54]], NAVY);
      poly(f, [[x + sx * 4, y + sy * 4], [x + sx * 40, y + sy * 4], [x + sx * 4, y + sy * 40]], g);
      poly(f, [[x + sx * 9, y + sy * 9], [x + sx * 30, y + sy * 9], [x + sx * 9, y + sy * 30]], NAVY);
      diamond(f, x + sx * 17, y + sy * 17, 4.5, '#F3E6C4');
    });
    /* خطوط جانبية خفيفة */
    for (let i = 0; i < 3; i++) { k.rect(f, 70 + i * 6, 44, 0.5, H - 88, '#EADFC2'); k.rect(f, W - 70 - i * 6, 44, 0.5, H - 88, '#EADFC2'); }
  }
  function ornament(pg, cx, y, half, color) {
    const k = K(); k.hline(pg.fg, cx - half, y, cx - 10, color, 1); k.hline(pg.fg, cx + 10, y, cx + half, color, 1);
    diamond(pg.fg, cx, y, 4.5, color); diamond(pg.fg, cx - 16, y, 2.4, color); diamond(pg.fg, cx + 16, y, 2.4, color);
  }
  function seal(pg, cx, cy, rank) {
    const t = TONES[rank], f = pg.fg, k = K();
    poly(f, [[cx - 22, cy + 30], [cx - 40, cy + 82], [cx - 22, cy + 72], [cx - 12, cy + 86], [cx - 2, cy + 36]], t.dark);
    poly(f, [[cx + 22, cy + 30], [cx + 40, cy + 82], [cx + 22, cy + 72], [cx + 12, cy + 86], [cx + 2, cy + 36]], t.main);
    poly(f, scallop(cx, cy, 54, 49, 28), t.dark);
    poly(f, scallop(cx, cy, 52, 47.5, 28), t.main);
    poly(f, circle(cx, cy, 41), t.light);
    poly(f, circle(cx, cy, 38.5), t.dark);
    poly(f, circle(cx, cy, 36), t.main);
    poly(f, circle(cx, cy, 29), t.light);
    poly(f, circle(cx, cy, 27.5), t.main);
    k.addText(pg, String(rank), { x: cx, y: cy + 14, size: 40, font: 'bold', color: '#FFFFFF', align: 'center' });
  }
  function fitName(pg, name, y, maxW) {
    const k = K(); let size = 46;
    while (size > 22 && k.measure(name, 'bold', size) > maxW) size -= 1;
    if (k.measure(name, 'bold', size) <= maxW) { const w = k.addText(pg, name, { x: W / 2, y, size, font: 'bold', color: NAVY, align: 'center' }); return { w, y }; }
    const lines = k.wrapText(name, 'bold', 26, maxW).slice(0, 2); let w = 0;
    lines.forEach((ln, i) => { w = Math.max(w, k.addText(pg, ln, { x: W / 2, y: y - 14 + i * 32, size: 26, font: 'bold', color: NAVY, align: 'center' })); });
    return { w, y: y - 14 + (lines.length - 1) * 32 };
  }
  function certPage(c, row, total, issued) {
    const k = K(), pg = k.newPage(); pg.w = W; pg.h = H; pg.noWm = true;
    const rank = Math.min(3, Math.max(1, row.rank)), t = TONES[rank], fem = row.student.gender === 'بنت';
    frame(pg);
    /* الشعار */
    const lw = 54, lh = lw * k.A.logo.h / k.A.logo.w, cx = W / 2, ly = 86;
    poly(pg.fg, circle(cx, ly, 40), t.main); poly(pg.fg, circle(cx, ly, 37.5), '#FFFFFF');
    pg.fg.push({ t: 'img', name: 'Logo', x: cx - lw / 2, y: ly - lh / 2, w: lw, h: lh, clip: { cx, cy: ly, r: 37.3 } });
    k.addText(pg, 'خدمة ثانوي', { x: cx + 56, y: ly - 2, size: 19, font: 'bold', color: NAVY, align: 'left' });
    k.addText(pg, 'كنيسة الملكة والأنبا إبرام بالتحدي', { x: cx + 56, y: ly + 16, size: 11, color: t.dark, align: 'left' });
    k.addText(pg, 'مسابقة ' + c.name, { x: cx - 56, y: ly + 6, size: 13, color: '#5C677A' });
    /* العنوان */
    k.addText(pg, 'شهادة تقدير', { x: W / 2, y: 172, size: 48, font: 'bold', color: NAVY, align: 'center' });
    ornament(pg, W / 2, 190, 150, t.main);
    k.addText(pg, fem ? 'تُمنح هذه الشهادة للمخدومة المتفوقة' : 'تُمنح هذه الشهادة للمخدوم المتفوق', { x: W / 2, y: 222, size: 18, color: '#5C677A', align: 'center' });
    const nm = fitName(pg, String(row.student.name).trim(), 274, 600);
    const uy = nm.y + 20; k.rect(pg.fg, W / 2 - Math.max(120, nm.w / 2 + 30), uy, Math.max(240, nm.w + 60), 1.6, t.main); k.rect(pg.fg, W / 2 - Math.max(100, nm.w / 2 + 14), uy + 3.4, Math.max(200, nm.w + 28), 0.6, NAVY);
    const d = P();
    const body = `تقديرًا ${fem ? 'لتفوّقها' : 'لتفوّقه'} واحتلال${fem ? 'ها' : 'ه'} المركز ${RANK_WORD[rank]} بين ${total} متسابق في مسابقة «${c.name}»، خلال الفترة من ${d.dateLongAr(c.from)} إلى ${d.dateLongAr(c.to)}، بمجموع ${fmtPts(row.total)} نقطة${row.team ? '، ضمن فريق «' + row.team.name + '»' : ''}.`;
    const lines = k.wrapText(body, 'reg', 18, 580).slice(0, 3);
    lines.forEach((ln, i) => k.addText(pg, ln, { x: W / 2, y: uy + 38 + i * 26, size: 18, color: '#1B2433', align: 'center' }));
    /* الختم */
    seal(pg, W / 2, 428, rank);
    k.rect(pg.fg, W / 2 - 62, 494, 124, 24, t.dark); k.rect(pg.fg, W / 2 - 60, 496, 120, 20, t.main);
    k.addText(pg, 'المركز ' + RANK_WORD[rank], { x: W / 2, y: 511, size: 14, font: 'bold', color: '#FFFFFF', align: 'center' });
    /* الرعاية */
    k.hline(pg.fg, W / 2 - 150, 526, W / 2 - 14, '#C9973A', 0.8); k.hline(pg.fg, W / 2 + 14, 526, W / 2 + 150, '#C9973A', 0.8); poly(pg.fg, [[W / 2, 522], [W / 2 + 4, 526], [W / 2, 530], [W / 2 - 4, 526]], '#C9973A');
    k.addText(pg, 'تحت رعاية القمص إبرام توماس والقس رويس عادل', { x: W / 2, y: 548, size: 14.5, font: 'bold', color: t.dark, align: 'center' });
    /* التوقيعات */
    const sy = 478; const R1 = W - 128, L1 = 128;
    k.hline(pg.fg, R1 - 170, sy, R1, '#8A94A6', 0.9); k.addText(pg, 'أمين الخدمة', { x: R1 - 85, y: sy + 18, size: 13, color: '#5C677A', align: 'center' });
    k.hline(pg.fg, L1, sy, L1 + 170, '#8A94A6', 0.9); k.addText(pg, d.dateLongAr(issued), { x: L1 + 85, y: sy - 7, size: 13, color: '#1B2433', align: 'center' }); k.addText(pg, 'التاريخ', { x: L1 + 85, y: sy + 18, size: 12.5, color: '#5C677A', align: 'center' });
    return pg;
  }
  const fmtPts = n => (Math.round(n * 10) / 10).toString();
  function fileName(c, rows) { const s = P().pdfFileName ? null : null; const base = 'شهادات ' + c.name; return base.replace(/[\\/:*?"<>|]/g, ' ').trim().slice(0, 70) + '.pdf'; }

  /* rows: صفوف الترتيب (rank<=3 ونقاطها > 0). */
  function certificates(c, res, only) {
    const winners = res.rows.filter(r => r.rank <= 3 && r.total > 0 && (!only || only.includes(r.student.id))).slice(0, 30);
    if (!winners.length) throw new Error('لا يوجد فائزون بعد');
    const issued = root.KTContest.todayLocal(), total = res.rows.length;
    const pages = winners.map(r => certPage(c, r, total, issued));
    const layout = { pages, title: 'شهادات تقدير - ' + c.name };
    const bytes = P().toPdfBytes(layout);
    const nm = only && winners.length === 1 ? 'شهادة تقدير - ' + String(winners[0].student.name).trim() + '.pdf' : fileName(c, winners);
    return { layout, bytes, name: nm.replace(/[\\/:*?"<>|]/g, ' '), blob: new Blob([bytes], { type: 'application/pdf' }) };
  }

  /* ---------- الشارات ---------- */
  function awards(c, res) {
    const rows = res.rows, out = []; const N = root.KTContest.num;
    const rk = (n, title, desc) => { const hs = rows.filter(r => r.rank === n && r.total > 0); if (hs.length) out.push({ key: 'rank' + n, tone: n, icon: String(n), title, desc, holders: hs.map(h => h.student) }); };
    rk(1, 'بطل المسابقة', 'صاحب أعلى نقط'); rk(2, 'الوصيف', 'المركز الثاني'); rk(3, 'المركز الثالث', 'ضمن التلاتة الأوائل');
    const best = (fn, min) => { let m = min - 1, hs = []; rows.forEach(r => { const v = fn(r); if (v > m) { m = v; hs = [r]; } else if (v === m && v >= min) hs.push(r); }); return m >= min ? hs : []; };
    const st = best(r => r.bestStreak, 2); if (st.length) out.push({ key: 'streak', tone: 'navy', icon: 'streak', title: 'الأكثر التزامًا', desc: 'أطول حضور متتالي (' + st[0].bestStreak + ' اجتماعات)', holders: st.map(r => r.student) });
    const ex = best(r => r.exam, 0.1); if (ex.length) out.push({ key: 'exam', tone: 'blue', icon: 'book', title: 'نجم الاختبارات', desc: 'أعلى نقط اختبارات (' + fmtPts(ex[0].exam) + ')', holders: ex.map(r => r.student) });
    const full = rows.filter(r => r.heldCount >= 2 && r.presentCount === r.heldCount); if (full.length) out.push({ key: 'full', tone: 'green', icon: 'check', title: 'حضور كامل', desc: 'حضر كل الاجتماعات (' + full[0].heldCount + ')', holders: full.map(r => r.student) });
    return out;
  }
  /* شارات الفرق: شارات فقط (بدون شهادات). holders = فرق (name). */
  function teamAwards(c, tres) {
    const T = tres.teams, out = [];
    const rk = (n, title, desc) => { const hs = T.filter(r => r.rank === n && r.total > 0); if (hs.length) out.push({ key: 'trank' + n, tone: n, icon: String(n), title, desc, holders: hs.map(h => h.team), team: true }); };
    rk(1, 'الفريق البطل', 'أعلى إجمالي نقط للفريق'); rk(2, 'وصيف الفرق', 'المركز الثاني'); rk(3, 'المركز الثالث', 'ضمن أفضل ثلاث فرق');
    const best = (fn, min) => { let m = min - 1, hs = []; T.forEach(r => { const v = fn(r); if (v > m) { m = v; hs = [r]; } else if (v === m && v >= min) hs.push(r); }); return m >= min ? { m, hs } : null; };
    const at = best(r => r.count ? Math.round(r.presentCount / r.count * 10) / 10 : 0, 1); if (at) out.push({ key: 'tatt', tone: 'green', icon: 'check', title: 'أكثر فريق التزامًا', desc: 'أعلى متوسط حضور للفرد (' + fmtPts(at.m) + ' اجتماع)', holders: at.hs.map(r => r.team), team: true });
    const ex = best(r => r.exam, 0.1); if (ex) out.push({ key: 'texam', tone: 'blue', icon: 'book', title: 'فريق الاختبارات', desc: 'أعلى مجموع نقط اختبارات (' + fmtPts(ex.m) + ')', holders: ex.hs.map(r => r.team), team: true });
    return out;
  }
  const ICON = {
    streak: '<path d="M30 14l-8 18h8l-4 18 14-22h-9l6-14z" fill="#fff"/>',
    book: '<path d="M16 18c6-2 10-1 14 2 4-3 8-4 14-2v26c-6-2-10-1-14 2-4-3-8-4-14-2z" fill="#fff"/><path d="M30 20v26" stroke="#2C4A86" stroke-width="2"/>',
    check: '<path d="M18 31l8 8 16-17" fill="none" stroke="#fff" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>'
  };
  function badgeSvg(a, size) {
    const tone = typeof a.tone === 'number' ? TONES[a.tone] : a.tone === 'navy' ? { main: '#2C4A86', dark: '#0D2147', light: '#DCE5F5' } : a.tone === 'blue' ? { main: '#3E8EC4', dark: '#1D5C8A', light: '#D8ECF7' } : { main: '#2E9E5B', dark: '#1E7B4F', light: '#D9F1E3' };
    const pts = scallop(30, 30, 29, 26, 14).map(p => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' ');
    const inner = /^\d$/.test(a.icon) ? `<text x="30" y="41" text-anchor="middle" font-size="30" font-weight="800" fill="#fff" font-family="Cairo,sans-serif">${a.icon}</text>` : ICON[a.icon] || '';
    return `<svg viewBox="0 0 60 60" width="${size || 64}" height="${size || 64}" aria-hidden="true" focusable="false"><polygon points="${pts}" fill="${tone.dark}"/><circle cx="30" cy="30" r="24" fill="${tone.main}"/><circle cx="30" cy="30" r="20.5" fill="none" stroke="${tone.light}" stroke-width="1.5" opacity=".8"/>${inner}</svg>`;
  }
  root.KTContestCert = { certificates, awards, teamAwards, badgeSvg, TONES, _page: certPage };
})(window);

