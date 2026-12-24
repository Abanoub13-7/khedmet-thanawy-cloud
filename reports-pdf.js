/* خدمة ثانوي — تقارير PDF الاحترافية (reports-pdf.js)
 *
 * يعيد استخدام محرك PDF الحالي (pdf.js): نفس الخط المضمَّن وتشكيل الحروف العربية وترتيب الاتجاهات وكاتب PDF والمعاينة.
 * يضيف فقط مُنسِّقًا عامًا للصفحات والجداول: ترويسة موحّدة، تذييل برقم الصفحة، جداول بترويسة مكررة عند تغيّر الصفحة،
 * التفاف للأسماء الطويلة، وعلامة «مسودة» على كل صفحة إذا لم يُعتمد الاجتماع.
 *
 * التقارير: meetingReport(meetingId) و regularityReport(options) — تُعيد {layout, bytes, name, blob}.
 * ملاحظة الخط: لا تتوفر الرموز ✓ و● في الخط المضمَّن، لذلك نستخدم نصوصًا عربية فقط للحالات.
 */
(function (root) {
  'use strict';
  const P = () => root.PlanPDF, K = () => root.PlanPDF.kit;
  const GRADE_ORDER = ['أولى ثانوي', 'تانية ثانوي', 'تالتة ثانوي'];
  const ST_AR = { present: 'حاضر', absent: 'غائب', excused: 'معتذر', unrecorded: 'غير مسجل' };
  const ST_SHORT = { present: 'ح', absent: 'غ', excused: 'ع', unrecorded: '—' };

  function two(n) { return String(n).padStart(2, '0'); }
  function fmtDateTime(iso) {
    if (!iso) return '—'; const d = new Date(iso); if (isNaN(d)) return '—';
    return `${P().dateLongAr(d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate()))} — ${P().time12(two(d.getHours()) + ':' + two(d.getMinutes()))}`;
  }
  const dmy = s => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || ''); return m ? `${m[3]}/${m[2]}` : s || ''; };
  /* المحرك لا يلصق % برقمه في السياق العربي؛ نمرّر % قبل الرقم ليظهر بصريًا «62.5%». */
  const pc = n => (n == null ? '—' : '%' + n);
  const cleanName = s => String(s || '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);

  /* ---------- مُنسِّق المستند ---------- */
  function createDoc({ title, subtitle, draft, infoTitle }) {
    const k = K(), C = P().COLORS, PW = P().PAGE_W, PH = P().PAGE_H;
    const L = k.MARGIN_X, R = PW - k.MARGIN_X, CW = PW - 2 * k.MARGIN_X, bottom = PH - k.MARGIN_BOTTOM;
    const pages = []; let page = k.newPage(); pages.push(page);
    const doc = { pages, title: infoTitle || title, get y() { return y; }, set y(v) { y = v; } };
    let y = 0;

    function bigHeader() {
      const logoW = 62, logoH = logoW * k.A.logo.h / k.A.logo.w, top = k.MARGIN_TOP;
      page.fg.push({ t: 'img', name: 'Logo', x: R - logoW, y: top, w: logoW, h: logoH });
      const tx = R - logoW - 14;
      k.addText(page, 'خدمة ثانوي', { x: tx, y: top + 28, size: 24, font: 'bold', color: C.navy });
      k.addText(page, 'كنيسة الملكة والأنبا إبرام بالتحدي', { x: tx, y: top + 47, size: 11, color: C.goldDark });
      k.addText(page, title, { x: tx, y: top + 63, size: 10.5, color: C.muted });
      let yy = top + logoH + 8;
      k.rect(page.fg, L, yy, CW, 2.2, C.gold); k.rect(page.fg, L, yy + 3.6, CW, 0.7, C.navy);
      yy += 16;
      if (draft) yy = draftBanner(yy);
      return yy;
    }
    function compactHeader() {
      const lw = 28, lh = lw * k.A.logo.h / k.A.logo.w;
      page.fg.push({ t: 'img', name: 'Logo', x: R - lw, y: k.MARGIN_TOP - 4, w: lw, h: lh });
      k.addText(page, 'خدمة ثانوي', { x: R - lw - 8, y: k.MARGIN_TOP + 13, size: 13, font: 'bold', color: C.navy });
      k.addText(page, subtitle || title, { x: R - lw - 8, y: k.MARGIN_TOP + 27, size: 9, color: C.muted });
      let yy = k.MARGIN_TOP + lh + 2; k.rect(page.fg, L, yy, CW, 1.6, C.gold); yy += 12;
      if (draft) yy = draftBanner(yy, true);
      return yy;
    }
    function draftBanner(yy, small) {
      const h = small ? 18 : 24;
      k.rect(page.bg, L, yy, CW, h, '#FDF1EE', C.red, 0.8);
      k.addText(page, 'مسودة — هذا التقرير غير معتمد (الاجتماع لم ينته بعد)', { x: PW / 2, y: yy + h / 2 + 4, size: small ? 9.5 : 11, font: 'bold', color: C.red, align: 'center' });
      return yy + h + 8;
    }
    function newPage() { page = k.newPage(); pages.push(page); y = compactHeader(); return y; }
    y = bigHeader();

    doc.ensure = h => { if (y + h > bottom) newPage(); };
    doc.space = h => { y += h; };
    doc.center = (text, o = {}) => {
      const size = o.size || 12, lines = k.wrapText(text, o.font || 'reg', size, CW - 20);
      lines.forEach(l => { doc.ensure(size * 1.9); k.addText(page, l, { x: PW / 2, y: y + size, size, font: o.font || 'reg', color: o.color || C.text, align: 'center' }); y += size * 1.7; });
    };
    doc.heading = text => {
      doc.ensure(100); y += 6;
      k.addText(page, text, { x: R, y: y + 14, size: 13, font: 'bold', color: C.goldDark });
      k.rect(page.fg, L, y + 20, CW, 0.9, C.gold); y += 30;
    };
    doc.para = (text, o = {}) => {
      const size = o.size || 10.5, lines = k.wrapText(text, 'reg', size, CW - 8);
      lines.forEach(l => { doc.ensure(size * 1.9); k.addText(page, l, { x: R - 2, y: y + size, size, color: o.color || C.text }); y += size * 1.75; });
    };
    doc.stats = items => {
      const gap = 8, per = Math.min(4, items.length);
      for (let i = 0; i < items.length; i += per) {
        const row = items.slice(i, i + per), bw = (CW - (per - 1) * gap) / per, bh = 44;
        doc.ensure(bh + 8);
        row.forEach((s, j) => {
          const bx = R - (j + 1) * bw - j * gap;
          k.rect(page.bg, bx, y, bw, bh, C.tint, C.tintLine, 0.7); k.rect(page.fg, bx + bw - 3, y, 3, bh, C.gold);
          k.addText(page, s.label, { x: bx + bw - 10, y: y + 16, size: 9, color: C.muted });
          k.addText(page, String(s.value), { x: bx + bw - 10, y: y + 35, size: 13, font: 'bold', color: s.color || C.navy });
        });
        y += bh + 8;
      }
    };
    doc.kpis = items => {
      const gap = 8, per = Math.min(4, items.length), bw = (CW - (per - 1) * gap) / per, bh = 62;
      doc.ensure(bh + 10);
      items.slice(0, per).forEach((s, j) => {
        const bx = R - (j + 1) * bw - j * gap, col = s.color || C.navy;
        k.rect(page.bg, bx, y, bw, bh, '#FFFFFF', C.tintLine, 0.8); k.rect(page.fg, bx, y, bw, 3.5, col);
        k.addText(page, String(s.value), { x: bx + bw / 2, y: y + 33, size: 21, font: 'bold', color: col, align: 'center' });
        k.addText(page, s.label, { x: bx + bw / 2, y: y + 50, size: 9, color: C.muted, align: 'center' });
      });
      y += bh + 10;
    };
    doc.distBar = (segs, total) => {
      doc.ensure(52); const bh = 14, tot = total || 1; let cx = R;
      k.rect(page.bg, L, y, CW, bh, C.tint, C.tintLine, 0.6);
      segs.forEach(sg => { const w = CW * sg.n / tot; if (w > 0) { k.rect(page.fg, cx - w, y, w, bh, sg.color); cx -= w; } });
      y += bh + 14; let lx = R;
      segs.forEach(sg => { k.rect(page.fg, lx - 9, y - 8, 9, 9, sg.color); const t = `${sg.label}: ${sg.n}`; k.addText(page, t, { x: lx - 14, y: y, size: 9, color: C.text }); lx -= 14 + k.wrapText(t, 'reg', 9, 200)[0].length * 4.4 + 18; });
      y += 14;
    };
    /* كتلة أسماء مضغوطة، مجمّعة تحت اسم الخادم: اسم الخادم أول السطر بالأبولد،
       وأسماء مخدوميه بعده بنفس لون المجموعة، والسطر بيلف لو طال.
       بنقيس كل حاجة بمحرك الخط نفسه (kit.measure) قبل ما نلفّ، فالعرض مضمون على الورق،
       والمجموعة الطويلة بتتقسم على صفحتين بدل ما ترسم بره الصفحة. */
    doc.nameGroups = groups => {
      const FS = 9, LEAD = 15.5, PAD = 7, HEAD = 17, BAR = 3.2, SEP = '، ';
      const innerW = CW - 2 * PAD - BAR - 6;
      (groups || []).forEach(g => {
        /* سطور مسطّحة: كل سطر إما بداية خادم (معاه اسمه) أو تكملة أسماء */
        const rows = [];
        (g.sections || []).forEach(sec => {
          const names = (sec.names || []).map(x => String(x == null ? '' : x).trim()).filter(Boolean);
          if (!names.length) return;
          const labelText = sec.label ? String(sec.label).trim() + ':' : '';
          const labelW = labelText ? k.measure(labelText, 'bold', FS) + 6 : 0;
          let cur = '', avail = innerW - labelW, first = true;
          const flush = () => { if (!cur) return; rows.push({ text: cur, label: first ? labelText : '', labelW: first ? labelW : 0 }); first = false; cur = ''; avail = innerW; };
          names.forEach(n => {
            if (k.measure(n, 'reg', FS) > avail && cur) flush();
            const t = cur ? cur + SEP + n : n;
            if (cur && k.measure(t, 'reg', FS) > avail) { flush(); cur = n; }
            else if (!cur && k.measure(n, 'reg', FS) > avail) { k.wrapText(n, 'reg', FS, avail).forEach(l => { if (l) rows.push({ text: l, label: first ? labelText : '', labelW: first ? labelW : 0 }); first = false; }); avail = innerW; }
            else cur = t;
          });
          flush();
        });
        const empty = !rows.length;
        const head = `${g.label} (${g.count == null ? rows.length : g.count})`;
        let i = 0, withHead = true, guard = 0;
        for (;;) {
          if (++guard > 400) break;
          const headH = withHead ? HEAD : 5;
          const room = Math.floor((bottom - y - headH - PAD) / LEAD);
          /* مفيش مكان لسطر: ننقل لصفحة جديدة ونفضل محتفظين بالعنوان لحد ما أول جزء
             يتطبع فعلًا. (FIX-060: كان بيشيل العنوان هنا قبل أي رسم، فمجموعة تبدأ في
             آخر الصفحة كانت بتطبع أسماءها من غير عنوان ولا عدد خالص.) */
          if (room < 1) { doc.ensure(bottom); continue; }
          const chunk = rows.slice(i, i + room);
          const h = headH + Math.max(chunk.length, 1) * LEAD + PAD;
          k.rect(page.bg, L, y, CW, h, g.tint || C.tint);
          k.rect(page.fg, R - BAR, y, BAR, h, g.color);
          if (withHead) k.addText(page, head, { x: R - BAR - 8, y: y + 12, size: 10, font: 'bold', color: g.color });
          let ly = y + headH;
          if (empty) k.addText(page, 'لا يوجد', { x: R - BAR - 8, y: ly + FS * 1.15, size: FS, color: C.muted });
          chunk.forEach(r => {
            const rx = R - BAR - 8;
            if (r.label) k.addText(page, r.label, { x: rx, y: ly + FS * 1.15, size: FS, font: 'bold', color: C.text });
            k.addText(page, r.text, { x: rx - r.labelW, y: ly + FS * 1.15, size: FS, color: g.color });
            ly += LEAD;
          });
          y += h + 5;
          i += chunk.length; withHead = false;
          if (i >= rows.length) break;
        }
      });
    };
    /* cols: [{key,title,w(نسبة),align:'right'|'center',color(row)=>hex,bold}] ؛ الأول = أقصى اليمين */
    doc.table = (cols, rows, o = {}) => {
      const FS = o.size || 10, LEAD = FS * 1.62, PAD = 5, HEAD_H = 24;
      const tot = cols.reduce((a, c) => a + c.w, 0); let cx = R;
      cols.forEach(c => { c.pw = CW * c.w / tot; c.xr = cx; c.xl = cx - c.pw; cx -= c.pw; });
      const head = () => {
        doc.ensure(HEAD_H + 30);
        k.rect(page.bg, L, y, CW, HEAD_H, C.navy);
        cols.forEach(c => k.addText(page, c.title, { x: c.xr - c.pw / 2, y: y + 16, size: 9.5, font: 'bold', color: C.white, align: 'center' }));
        y += HEAD_H;
      };
      if (!rows.length) { doc.ensure(40); k.rect(page.fg, L, y, CW, 28, null, C.line, 0.6); k.addText(page, o.empty || 'لا توجد بيانات.', { x: PW / 2, y: y + 18, size: 10, color: C.muted, align: 'center' }); y += 36; return; }
      head();
      rows.forEach((row, i) => {
        const cells = cols.map(c => k.wrapText(String(row[c.key] == null ? '' : row[c.key]), c.bold ? 'bold' : 'reg', FS, c.pw - 2 * PAD));
        const rowH = Math.max(22, Math.max(...cells.map(a => a.length)) * LEAD + 8);
        if (y + rowH > bottom) { newPage(); head(); }               /* ترويسة الجدول تتكرر في كل صفحة */
        if (i % 2 === 1) k.rect(page.bg, L, y, CW, rowH, C.rowAlt);
        if (row._fill) k.rect(page.bg, L, y, CW, rowH, row._fill);
        k.hline(page.fg, L, y + rowH, R, C.line, 0.5);
        cols.forEach((c, ci) => {
          const lines = cells[ci], bh = lines.length * LEAD; let ly = y + (rowH - bh) / 2;
          const color = c.color ? c.color(row) : C.text;
          if (c.fill) { const fc = c.fill(row); if (fc) k.rect(page.bg, c.xl + 1.5, y + 2.5, c.pw - 3, rowH - 5, fc); }
          if (c.bar) { const bv = c.bar(row); if (bv != null) { const bw = c.pw - 2 * PAD - 4, by = y + rowH / 2 - 4; k.rect(page.bg, c.xl + PAD + 2, by, bw, 8, C.tint, C.tintLine, 0.5); if (bv > 0) k.rect(page.fg, c.xr - PAD - 2 - bw * bv / 100, by, bw * bv / 100, 8, c.barColor ? c.barColor(row) : C.gold); } }
          lines.forEach(l => { k.addText(page, l, { x: c.align === 'center' ? c.xr - c.pw / 2 : c.xr - PAD, y: ly + LEAD / 2 + FS * 0.33, size: FS, font: c.bold ? 'bold' : 'reg', color, align: c.align === 'center' ? 'center' : 'right' }); ly += LEAD; });
        });
        cols.slice(0, -1).forEach(c => page.fg.push({ t: 'line', x1: c.xl, y1: y, x2: c.xl, y2: y + rowH, color: C.line, w: 0.4 }));
        page.fg.push({ t: 'line', x1: R, y1: y, x2: R, y2: y + rowH, color: C.line, w: 0.4 }); page.fg.push({ t: 'line', x1: L, y1: y, x2: L, y2: y + rowH, color: C.line, w: 0.4 });
        y += rowH;
      });
      k.rect(page.fg, L, y, CW, 1.2, C.navy); y += 12;
    };
    doc.finish = generatedAt => {
      pages.forEach((pg, i) => {
        const fy = PH - 30;
        k.rect(pg.fg, L, fy - 14, CW, 0.8, C.gold);
        k.addText(pg, (draft ? 'خدمة ثانوي — مسودة غير معتمدة' : 'خدمة ثانوي — كنيسة الملكة والأنبا إبرام بالتحدي'), { x: R, y: fy + 2, size: 8.5, color: draft ? C.red : C.muted });
        k.addText(pg, `صفحة ${i + 1} من ${pages.length}`, { x: L, y: fy + 2, size: 8.5, color: C.muted, align: 'left' });
        k.addText(pg, 'تاريخ الإنشاء: ' + fmtDateTime(generatedAt), { x: PW / 2, y: fy + 2, size: 8.5, color: C.muted, align: 'center' });
      });
      return { pages, title: doc.title };
    };
    return doc;
  }

  const gradeRank = g => { const i = GRADE_ORDER.indexOf(g); return i < 0 ? 99 : i; };
  const byGradeName = (a, b) => gradeRank(a.grade) - gradeRank(b.grade) || String(a.name).localeCompare(String(b.name), 'ar');
  function finishBlob(layoutObj, name) { const bytes = P().toPdfBytes(layoutObj); return { layout: layoutObj, bytes, name, blob: new Blob([bytes], { type: 'application/pdf' }) }; }

  /* ---------- تقرير الاجتماع الكامل ---------- */
  function meetingReportData(m, d) {
    const M = root.KTMeeting; const st = d || root.KTData.state;
    const rec = M.recordsOf(m, st), exp = M.expectedStudents(m, st).slice().sort(byGradeName);
    /* 2.11.13: صف المخدوم وقت الاجتماع من سجله، مش صفه الحالي */
    const gRec = new Map(((st.attendance) || []).filter(a => a.meetingId === m.id).map(a => [a.studentId, a]));
    const rows = exp.map(s => ({ s, grade: M.gradeAt(gRec.get(s.id), s), status: M.STATUSES.includes(rec.get(s.id)) ? rec.get(s.id) : 'unrecorded' }));
    const stats = M.attendanceStats(m, st), dist = M.distributionInfo(m);
    /* الخدام: من الفقرات والفصول. الاسم المحفوظ يُفضَّل في الاجتماعات المقفلة للحفاظ على السجل النهائي. */
    const locked = M.isLocked(m); const servants = new Map();
    const nameOf = (id, saved) => { const sv = st.servants.find(x => x.id === id); return locked ? (saved || (sv && sv.name) || '') : ((sv && sv.name) || saved || ''); };
    const keyOf = (id, name) => id || 'n:' + name;
    (m.segments || []).forEach(g => { const nm = nameOf(g.servantId, g.servantName); if (!nm) return; const kx = keyOf(g.servantId, nm); if (!servants.has(kx)) servants.set(kx, { name: nm, items: [] }); servants.get(kx).items.push('فقرة: ' + (g.title || '—')); });
    (m.classAssignments || []).forEach(c => { const nm = nameOf(c.servantId, c.servantName); if (!nm) return; const kx = keyOf(c.servantId, nm); if (!servants.has(kx)) servants.set(kx, { name: nm, items: [] }); servants.get(kx).items.push('فصل: ' + c.grade); });
    return { m, rows, stats, dist, servants: [...servants.values()], locked, nameOf };
  }

  function meetingReportClassic(meetingId, d, opts) {
    const M = root.KTMeeting; const st = d || root.KTData.state; const m = st.meetings.find(x => x.id === meetingId);
    if (!m) throw new Error('الاجتماع غير موجود.');
    const data = meetingReportData(m, st); const final = m.lifecycle === 'completed' || m.lifecycle === 'legacy_approved';
    const draft = !final; const gen = (opts && opts.now) || new Date().toISOString();
    const doc = createDoc({ title: 'تقرير الاجتماع الكامل', subtitle: `${m.name} — ${m.date}`, draft, infoTitle: `تقرير اجتماع ${m.name} - ${m.date}` });
    const time = m.startTime && m.endTime ? `من الساعة ${P().time12(m.startTime)} إلى ${P().time12(m.endTime)}` : m.startTime ? `يبدأ الساعة ${P().time12(m.startTime)}` : '';
    doc.center(m.name || 'اجتماع', { size: 19, font: 'bold', color: P().COLORS.navy });
    doc.center(`${P().weekdayAr(m.date)} ${P().dateLongAr(m.date)}`, { size: 12.5, font: 'bold' });
    if (time) doc.center(time, { size: 10.5, color: P().COLORS.muted });
    doc.space(6);
    const finTxt = m.lifecycle === 'completed' ? `منتهي ومعتمد — ${fmtDateTime(m.finalizedAt)}` : m.lifecycle === 'legacy_approved' ? `سجل قديم اعتمده المدير — ${fmtDateTime(m.legacyReview && m.legacyReview.approvedAt)}` : 'غير معتمد (مسودة)';
    doc.heading('بيانات الاجتماع');
    doc.table([{ key: 'k', title: 'البند', w: 28, bold: true }, { key: 'v', title: 'القيمة', w: 72 }], [
      { k: 'الحالة', v: `${M.LC_LABEL[m.lifecycle] || '—'}` }, { k: 'تاريخ الإنهاء / الاعتماد', v: finTxt },
      { k: 'الفئة المستهدفة', v: m.grade || 'كل الصفوف' }, { k: 'توزيعة الخدام', v: data.dist.approved ? `معتمدة — ${fmtDateTime(m.distributionApprovedAt)}` : 'غير معتمدة' },
      { k: 'ملاحظات', v: (m.notes || '').trim() || '—' }
    ]);
    doc.heading('ملخص الحضور');
    const s = data.stats;
    doc.stats([
      { label: 'إجمالي المخدومين', value: s.expected }, { label: 'حاضر', value: s.present, color: P().COLORS.green }, { label: 'غائب', value: s.absent, color: P().COLORS.red }, { label: 'معتذر', value: s.excused, color: P().COLORS.amber },
      { label: 'عدد الخدام المشاركين', value: data.dist.people }, { label: 'نسبة الحضور', value: pc(s.rate), color: P().COLORS.navy },
      ...(s.unrecorded ? [{ label: 'غير مسجل (غير محسوب غياب)', value: s.unrecorded, color: P().COLORS.red }] : [])
    ]);
    doc.para('نسبة الحضور = الحاضرون ÷ (الحاضرون + الغائبون + المعتذرون) × 100. الاعتذار يدخل في المقام ولا يحتسب حضورا. «غير مسجل» ليس غيابا ولا اعتذارا.', { size: 9, color: P().COLORS.muted });
    const col = { present: P().COLORS.green, absent: P().COLORS.red, excused: P().COLORS.amber, unrecorded: P().COLORS.muted };
    doc.heading('كشف الحضور الكامل');
    doc.table([{ key: 'n', title: 'م', w: 7, align: 'center' }, { key: 'name', title: 'الاسم', w: 45 }, { key: 'grade', title: 'الصف', w: 24 }, { key: 'st', title: 'الحالة', w: 24, align: 'center', bold: true, color: r => col[r._st] }],
      data.rows.map((r, i) => ({ n: i + 1, name: r.s.name, grade: r.grade || '', st: ST_AR[r.status], _st: r.status })), { empty: 'لا يوجد مخدومون.' });
    const listOf = status => data.rows.filter(r => r.status === status).map((r, i) => ({ n: i + 1, name: r.s.name, grade: r.grade || '' }));
    const smallCols = () => [{ key: 'n', title: 'م', w: 8, align: 'center' }, { key: 'name', title: 'الاسم', w: 60 }, { key: 'grade', title: 'الصف', w: 32 }];
    doc.heading('قائمة الغائبين'); doc.table(smallCols(), listOf('absent'), { empty: 'لا يوجد غائبون.' });
    doc.heading('قائمة المعتذرين'); doc.table(smallCols(), listOf('excused'), { empty: 'لا يوجد معتذرون.' });
    if (s.unrecorded) { doc.heading('حضورهم غير مسجل بعد'); doc.table(smallCols(), listOf('unrecorded')); }

    doc.heading('توزيعة الخدام — حسب الفصل');
    const cls = GRADE_ORDER.map(g => ({ g, names: (m.classAssignments || []).filter(c => c.grade === g).map(c => data.nameOf(c.servantId, c.servantName)).filter(Boolean) }));
    doc.table([{ key: 'g', title: 'الفصل / المجموعة', w: 30, bold: true }, { key: 'names', title: 'الخدام المسؤولون', w: 70 }], cls.map(c => ({ g: c.g, names: c.names.length ? c.names.join('، ') : 'غير محدد' })));
    doc.heading('توزيعة الفقرات');
    doc.table([{ key: 'n', title: 'م', w: 7, align: 'center' }, { key: 't', title: 'الفقرة', w: 33, bold: true }, { key: 's', title: 'الخادم المسؤول', w: 34 }, { key: 'time', title: 'الوقت', w: 26, align: 'center' }],
      (m.segments || []).map((g, i) => ({ n: i + 1, t: g.title || '—', s: data.nameOf(g.servantId, g.servantName) || 'غير محدد', time: g.start && g.end ? `${P().time12(g.start)} - ${P().time12(g.end)}` : g.start ? P().time12(g.start) : g.duration ? g.duration + ' دقيقة' : '—' })), { empty: 'لا توجد فقرات.' });
    doc.heading('الخدام المشاركون ومهامهم');
    doc.table([{ key: 'n', title: 'م', w: 7, align: 'center' }, { key: 'name', title: 'الخادم', w: 35, bold: true }, { key: 'items', title: 'الفصول / الفقرات المسندة', w: 58 }],
      data.servants.map((x, i) => ({ n: i + 1, name: x.name, items: x.items.join('، ') })), { empty: 'لا يوجد خدام مسندون.' });
    return finishBlob(doc.finish(gen), 'تقرير-اجتماع-' + cleanName(m.name) + '-' + m.date + (draft ? '-مسودة' : '') + '.pdf');
  }


  /* ================= تقرير الاجتماع الكامل — التصميم الاحترافي (v3.8) ================= */
  const poly = (arr, pts, fill) => arr.push({ t: 'poly', pts, fill });
  function rrPts(x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2); const pts = [], N = 6;
    const arc = (cx, cy, a0) => { for (let i = 0; i <= N; i++) { const a = a0 + (Math.PI / 2) * i / N; pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); } };
    arc(x + w - r, y + h - r, 0); arc(x + r, y + h - r, Math.PI / 2); arc(x + r, y + r, Math.PI); arc(x + w - r, y + r, Math.PI * 1.5);
    return pts;
  }
  const rrect = (arr, x, y, w, h, r, fill) => poly(arr, rrPts(x, y, w, h, r), fill);
  /* بطاقة بإطار رفيع: مستطيل الإطار ثم الحشو الداخلي */
  function card(arr, x, y, w, h, r, fill, border) { rrect(arr, x, y, w, h, r, border); rrect(arr, x + 0.8, y + 0.8, w - 1.6, h - 1.6, Math.max(r - 0.8, 1), fill); }
  function sector(arr, cx, cy, r1, r2, a0, a1, fill) {
    const n = Math.max(2, Math.ceil(Math.abs(a1 - a0) / 0.06)), pts = [];
    for (let i = 0; i <= n; i++) { const a = a0 + (a1 - a0) * i / n; pts.push([cx + r2 * Math.cos(a), cy + r2 * Math.sin(a)]); }
    for (let i = n; i >= 0; i--) { const a = a0 + (a1 - a0) * i / n; pts.push([cx + r1 * Math.cos(a), cy + r1 * Math.sin(a)]); }
    poly(arr, pts, fill);
  }
  const disc = (arr, cx, cy, r, fill) => sector(arr, cx, cy, 0, r, 0, Math.PI * 2, fill);

  function createProDoc({ name, subtitle, draft, infoTitle, statusText, dateLine, timeLine }) {
    const k = K(), C = P().COLORS, PW = P().PAGE_W, PH = P().PAGE_H;
    const L = k.MARGIN_X, R = PW - k.MARGIN_X, CW = R - L, bottom = PH - 52;
    const NAVY = '#0D2147', GOLD = '#C9973A';
    const pages = []; let page = null, y = 0;
    const doc = { pages, title: infoTitle };
    const newPg = () => { page = k.newPage(); page.noWm = true; pages.push(page); return page; };

    function hero() {
      newPg();
      const H = 178;
      k.rect(page.bg, 0, 0, PW, H, NAVY);
      k.rect(page.bg, 0, 0, PW, 5, GOLD);
      /* زخرفة هادئة: دوائر بلون أفتح */
      k.rect(page.bg, 0, H - 46, PW, 46, '#0A1B3E');
      k.rect(page.bg, 0, H, PW, 4, GOLD); k.rect(page.bg, 0, H + 4, PW, 1.2, '#E8D49A');
      const cx = R - 46, cy = 88;
      disc(page.bg, cx, cy, 51, GOLD); disc(page.bg, cx, cy, 48, '#FFFFFF');
      const lw = 56, lh = lw * k.A.logo.h / k.A.logo.w;
      page.fg.push({ t: 'img', name: 'Logo', x: cx - lw / 2, y: cy - lh / 2, w: lw, h: lh });
      const tx = R - 112;
      k.addText(page, 'خدمة ثانوي  ·  كنيسة الملكة والأنبا إبرام بالتحدي', { x: tx, y: 52, size: 10.5, color: '#E8D49A' });
      k.addText(page, 'تقرير الاجتماع الكامل', { x: tx, y: 76, size: 13, font: 'bold', color: '#C7D3EA' });
      const nameLines = k.wrapText(name, 'bold', 25, tx - L - 120).slice(0, 2);
      let ny = 106; nameLines.forEach(l => { k.addText(page, l, { x: tx, y: ny, size: 25, font: 'bold', color: '#FFFFFF' }); ny += 30; });
      k.addText(page, dateLine, { x: tx, y: ny + 2, size: 12.5, color: '#F3E6C4' });
      if (timeLine) k.addText(page, timeLine, { x: tx, y: ny + 20, size: 10.5, color: '#C7D3EA' });
      /* شارة الحالة */
      const bw = Math.max(86, k.measure(statusText, 'bold', 10.5) + 28), bx = L, by = 30;
      rrect(page.bg, bx, by, bw, 24, 12, draft ? '#F6DDD8' : '#DDF1E6');
      k.addText(page, statusText, { x: bx + bw / 2, y: by + 16, size: 10.5, font: 'bold', color: draft ? C.red : C.green, align: 'center' });
      y = H + 22;
      if (draft) {
        card(page.bg, L, y, CW, 30, 8, '#FDF1EE', '#E4B3AA');
        k.addText(page, 'مسودة — هذا التقرير غير معتمد لأن الاجتماع لم ينته بعد', { x: PW / 2, y: y + 19.5, size: 11, font: 'bold', color: C.red, align: 'center' });
        y += 42;
      }
    }
    function compact() {
      newPg();
      k.rect(page.bg, 0, 0, PW, 34, NAVY); k.rect(page.bg, 0, 34, PW, 2.4, GOLD);
      const cx = R - 11, cy = 17; disc(page.bg, cx, cy, 13, '#FFFFFF');
      const lw = 18, lh = lw * k.A.logo.h / k.A.logo.w; page.fg.push({ t: 'img', name: 'Logo', x: cx - lw / 2, y: cy - lh / 2, w: lw, h: lh });
      k.addText(page, 'خدمة ثانوي', { x: R - 30, y: 22, size: 12.5, font: 'bold', color: '#FFFFFF' });
      k.addText(page, subtitle, { x: L, y: 22, size: 9.5, color: '#E8D49A', align: 'left' });
      y = 54;
    }
    hero();
    doc.page = () => page; doc.y = () => y;
    doc.ensure = h => { if (y + h > bottom) compact(); };
    doc.space = h => { y += h; };

    doc.section = (title, count, need) => {
      doc.ensure(need || 110); y += 8;
      const tw = k.measure(title, 'bold', 13) + 34;
      rrect(page.bg, R - tw, y, tw, 26, 13, NAVY);
      disc(page.fg, R - 14, y + 13, 3.6, GOLD);
      k.addText(page, title, { x: R - 24, y: y + 18, size: 13, font: 'bold', color: '#FFFFFF' });
      if (count != null) { const t = String(count), w = k.measure(t, 'bold', 10.5) + 16; rrect(page.bg, R - tw - 8 - w, y + 3, w, 20, 10, '#F3E6C4'); k.addText(page, t, { x: R - tw - 8 - w / 2, y: y + 17, size: 10.5, font: 'bold', color: C.goldDark, align: 'center' }); }
      k.rect(page.fg, L, y + 13, CW - tw - (count != null ? 16 + k.measure(String(count), 'bold', 10.5) + 16 : 8), 0.8, '#E3D3A6');
      y += 38;
    };

    /* بطاقة الملخص: دونات + أربع خانات */
    doc.summary = (s, colors) => {
      const h = 156; doc.ensure(h + 10);
      card(page.bg, L, y, CW, h, 14, '#FFFFFF', '#D5DCEA'); rrect(page.bg, R - 5, y + 14, 5, h - 28, 2.5, GOLD);
      const cx = L + 88, cy = y + h / 2, ro = 58, ri = 39;
      sector(page.bg, cx, cy, ri, ro, 0, Math.PI * 2, '#E9EDF5');
      const total = s.present + s.excused + s.absent + s.unrecorded;
      if (total) {
        let a = -Math.PI / 2; const parts = [[s.present, colors.present], [s.excused, colors.excused], [s.absent, colors.absent], [s.unrecorded, '#B9C2D3']];
        parts.forEach(([n, col]) => { if (!n) return; const da = Math.PI * 2 * n / total; sector(page.fg, cx, cy, ri, ro, a, a + da - (parts.filter(p => p[0]).length > 1 ? 0.025 : 0), col); a += da; });
      }
      const rt = s.rate == null ? '—' : s.rate + '%';
      k.addText(page, s.rate == null ? '—' : '%' + s.rate, { x: cx, y: cy + 6, size: 20, font: 'bold', color: NAVY, align: 'center' });
      k.addText(page, 'نسبة الحضور', { x: cx, y: cy + 21, size: 8.5, color: C.muted, align: 'center' });
      const items = [['إجمالي المخدومين', s.expected, NAVY, '#EEF2F9'], ['حاضر', s.present, colors.present, '#E3F4EB'], ['معتذر', s.excused, colors.excused, '#FDF0DC'], ['غائب', s.absent, colors.absent, '#FBEAE8']];
      const gx = 12, gy = 10, areaR = R - 20, areaL = L + 168, tw = (areaR - areaL - gx) / 2, th = (h - 32 - gy) / 2;
      items.forEach((it, i) => {
        const col = i % 2, row = (i / 2) | 0, bx = areaR - (col + 1) * tw - col * gx, by = y + 16 + row * (th + gy);
        rrect(page.bg, bx, by, tw, th, 10, it[3]); rrect(page.fg, bx + tw - 5, by + 10, 3.5, th - 20, 1.7, it[2]);
        k.addText(page, String(it[1]), { x: bx + tw - 16, y: by + th / 2 + 9, size: 25, font: 'bold', color: it[2] });
        k.addText(page, it[0], { x: bx + 12, y: by + th / 2 + 4, size: 10, color: C.muted, align: 'left' });
      });
      y += h + 12;
      if (s.unrecorded) { k.addText(page, `حضور ${s.unrecorded} مخدوم غير مسجل بعد، ولا يحتسبون غياب ولا اعتذار.`, { x: R - 2, y: y + 8, size: 9.5, color: C.red }); y += 18; }
    };

    doc.infoGrid = pairs => {
      const gx = 10, per = 2, cw = (CW - gx) / per, ch = 46;
      for (let i = 0; i < pairs.length; i += per) {
        doc.ensure(ch + 8);
        pairs.slice(i, i + per).forEach((p, j) => {
          const bx = R - (j + 1) * cw - j * gx;
          card(page.bg, bx, y, cw, ch, 10, '#FBFCFE', '#DCE3EF');
          k.addText(page, p[0], { x: bx + cw - 14, y: y + 18, size: 9, color: C.muted });
          const lines = k.wrapText(p[1] || '—', 'bold', 11, cw - 28);
          k.addText(page, lines[0] || '—', { x: bx + cw - 14, y: y + 35, size: 11, font: 'bold', color: NAVY });
        });
        y += ch + 8;
      }
    };

    doc.bars = rows => {   /* [{label, sub, pct, color}] */
      rows.forEach(r => {
        doc.ensure(30);
        k.addText(page, r.label, { x: R - 4, y: y + 12, size: 10.5, font: 'bold', color: NAVY });
        k.addText(page, r.sub, { x: L + 4, y: y + 12, size: 9.5, color: C.muted, align: 'left' });
        const bw = CW - 8, bx = L + 4; rrect(page.bg, bx, y + 18, bw, 8, 4, '#E9EDF5');
        if (r.pct > 0) { const w = Math.max(8, bw * r.pct / 100); rrect(page.fg, bx + bw - w, y + 18, w, 8, 4, r.color); }
        y += 36;
      });
    };

    doc.chips = (names, fill, ink) => {
      const CH = 22, gap = 7; let cx = R, first = true;
      names.forEach(n => {
        const w = k.measure(n, 'reg', 10) + 22;
        if (first || cx - w < L) { if (!first) y += CH + 7; doc.ensure(CH + 10); cx = R; first = false; }
        rrect(page.bg, cx - w, y, w, CH, 11, fill); k.addText(page, n, { x: cx - w / 2, y: y + 15, size: 10, color: ink, align: 'center' }); cx -= w + gap;
      });
      y += CH + 12;
    };
    doc.empty = t => { doc.ensure(40); card(page.bg, L, y, CW, 30, 10, '#FBFCFE', '#DCE3EF'); k.addText(page, t, { x: PW / 2, y: y + 19, size: 10, color: C.muted, align: 'center' }); y += 40; };

    /* كشف الحضور: مجمّع بالصف، حالة بكبسولة ملوّنة */
    doc.roster = (groups, pill) => {
      const cols = [{ w: 30, key: 'n' }, { w: 290, key: 'name' }, { w: 100, key: 'grade' }, { w: 103, key: 'st' }];
      const xr = [R]; cols.forEach((c, i) => xr.push(xr[i] - c.w));
      const head = () => {
        doc.ensure(34 + 26); rrect(page.bg, L, y, CW, 22, 6, '#E4EAF5');
        [['م', 0, 'center'], ['الاسم', 1, 'right'], ['الصف', 2, 'center'], ['الحالة', 3, 'center']].forEach(([t, i, al]) => k.addText(page, t, { x: al === 'center' ? xr[i] - cols[i].w / 2 : xr[i] - 8, y: y + 15, size: 9.5, font: 'bold', color: NAVY, align: al }));
        y += 26;
      };
      let idx = 0; head();
      groups.forEach(g => {
        doc.ensure(24 + 24 * 2); if (y + 24 > bottom) { compact(); head(); }
        rrect(page.bg, L, y, CW, 20, 5, '#F7EFD9'); rrect(page.fg, R - 4, y + 3, 3, 14, 1.5, GOLD);
        k.addText(page, g.title, { x: R - 14, y: y + 14, size: 10.5, font: 'bold', color: C.goldDark });
        k.addText(page, g.sub, { x: L + 10, y: y + 14, size: 9.5, color: C.goldDark, align: 'left' });
        y += 24;
        g.rows.forEach((r, i) => {
          if (y + 24 > bottom) { compact(); head(); }
          idx++;
          if (i % 2 === 0) rrect(page.bg, L, y, CW, 22, 4, '#F6F8FC');
          k.addText(page, String(idx), { x: xr[0] - cols[0].w / 2, y: y + 15, size: 9.5, color: C.muted, align: 'center' });
          k.addText(page, r.name, { x: xr[1] - 8, y: y + 15, size: 10.5, color: C.text });
          k.addText(page, r.grade, { x: xr[2] - cols[2].w / 2, y: y + 15, size: 9.5, color: C.muted, align: 'center' });
          const pw = 64, pcx = xr[3] - cols[3].w / 2, p = pill[r.status];
          rrect(page.fg, pcx - pw / 2, y + 3, pw, 16, 8, p.bg); k.addText(page, p.label, { x: pcx, y: y + 14.5, size: 9.5, font: 'bold', color: p.ink, align: 'center' });
          y += 22;
        });
        y += 6;
      });
    };

    doc.timeline = items => {   /* [{n,title,who,time,missing}] */
      items.forEach((it, i) => {
        const h = 46; doc.ensure(h + 6);
        card(page.bg, L, y, CW, h, 10, '#FFFFFF', '#DCE3EF');
        disc(page.bg, R - 24, y + h / 2, 14, NAVY); k.addText(page, String(it.n), { x: R - 24, y: y + h / 2 + 5, size: 13, font: 'bold', color: '#FFFFFF', align: 'center' });
        k.addText(page, it.title, { x: R - 50, y: y + 20, size: 12.5, font: 'bold', color: NAVY });
        k.addText(page, it.who, { x: R - 50, y: y + 37, size: 10, color: it.missing ? C.red : C.muted });
        if (it.time && it.time !== '—') { const w = k.measure(it.time, 'reg', 9.5) + 22; rrect(page.bg, L + 12, y + h / 2 - 10, w, 20, 10, '#F7EFD9'); k.addText(page, it.time, { x: L + 12 + w / 2, y: y + h / 2 + 4, size: 9.5, color: C.goldDark, align: 'center' }); }
        y += h + 7;
      });
    };

    doc.people = list => {   /* [{name, items}] بطاقتان في الصف */
      const gx = 10, cw = (CW - gx) / 2;
      for (let i = 0; i < list.length; i += 2) {
        const row = list.slice(i, i + 2), lines = row.map(p => k.wrapText(p.items.join('، '), 'reg', 9.5, cw - 70)), hh = Math.max(...lines.map(l => l.length)) * 14 + 34;
        doc.ensure(hh + 8);
        row.forEach((p, j) => {
          const bx = R - (j + 1) * cw - j * gx;
          card(page.bg, bx, y, cw, hh, 10, '#FFFFFF', '#DCE3EF');
          disc(page.bg, bx + cw - 26, y + 26, 16, '#F3E6C4'); k.addText(page, String(p.name).trim().slice(0, 1), { x: bx + cw - 26, y: y + 32, size: 15, font: 'bold', color: C.goldDark, align: 'center' });
          k.addText(page, p.name, { x: bx + cw - 50, y: y + 22, size: 11.5, font: 'bold', color: NAVY });
          let ly = y + 38; lines[j].forEach(l => { k.addText(page, l, { x: bx + cw - 50, y: ly, size: 9.5, color: C.muted }); ly += 14; });
        });
        y += hh + 8;
      }
    };

    doc.sub = (text, col) => { doc.ensure(40); disc(page.fg, R - 6, y + 9, 4, col); k.addText(page, text, { x: R - 18, y: y + 14, size: 11, font: 'bold', color: col }); y += 26; };
    doc.note = text => {
      const lines = k.wrapText(text, 'reg', 10.5, CW - 40), h = lines.length * 16 + 22; doc.ensure(h + 8);
      rrect(page.bg, L, y, CW, h, 10, '#FBF6E8'); rrect(page.fg, R - 4, y + 8, 3.5, h - 16, 1.7, GOLD);
      let ly = y + 21; lines.forEach(l => { k.addText(page, l, { x: R - 18, y: ly, size: 10.5, color: C.text }); ly += 16; }); y += h + 10;
    };

    doc.signatures = labels => {
      const h = 82; doc.ensure(h + 30); y += 14;
      const gx = 14, cw = (CW - gx * (labels.length - 1)) / labels.length;
      labels.forEach((t, j) => {
        const bx = R - (j + 1) * cw - j * gx;
        card(page.bg, bx, y, cw, h, 10, '#FFFFFF', '#CBD5E8');
        k.addText(page, t, { x: bx + cw / 2, y: y + 20, size: 10.5, font: 'bold', color: NAVY, align: 'center' });
        k.rect(page.fg, bx + 18, y + h - 22, cw - 36, 0.8, '#9AA7C0'); k.addText(page, 'الاسم والتوقيع', { x: bx + cw / 2, y: y + h - 9, size: 8.5, color: C.muted, align: 'center' });
      });
      y += h + 8;
    };

    doc.finish = generatedAt => {
      pages.forEach((pg, i) => {
        const fy = PH - 28;
        k.rect(pg.fg, L, fy - 16, CW, 1, GOLD); k.rect(pg.fg, L, fy - 13.5, CW, 0.5, NAVY);
        k.addText(pg, draft ? 'خدمة ثانوي — مسودة غير معتمدة' : 'خدمة ثانوي — كنيسة الملكة والأنبا إبرام بالتحدي', { x: R, y: fy + 2, size: 8.5, color: draft ? C.red : C.muted });
        k.addText(pg, `صفحة ${i + 1} من ${pages.length}`, { x: L, y: fy + 2, size: 8.5, color: C.muted, align: 'left' });
        k.addText(pg, 'تاريخ الإنشاء: ' + fmtDateTime(generatedAt), { x: PW / 2, y: fy + 2, size: 8.5, color: C.muted, align: 'center' });
      });
      return { pages, title: doc.title };
    };
    return doc;
  }

  function meetingReport(meetingId, d, opts) {
    const M = root.KTMeeting; const st = d || root.KTData.state; const m = st.meetings.find(x => x.id === meetingId);
    if (!m) throw new Error('الاجتماع غير موجود.');
    const data = meetingReportData(m, st); const final = m.lifecycle === 'completed' || m.lifecycle === 'legacy_approved';
    const draft = !final; const gen = (opts && opts.now) || new Date().toISOString(); const C = P().COLORS;
    const time = m.startTime && m.endTime ? `من الساعة ${P().time12(m.startTime)} إلى ${P().time12(m.endTime)}` : m.startTime ? `يبدأ الساعة ${P().time12(m.startTime)}` : '';
    const doc = createProDoc({ name: m.name || 'اجتماع', subtitle: `${m.name} — ${m.date}`, draft, infoTitle: `تقرير اجتماع ${m.name} - ${m.date}`,
      statusText: draft ? 'مسودة غير معتمدة' : (m.lifecycle === 'legacy_approved' ? 'سجل قديم معتمد' : 'منتهي ومعتمد'), dateLine: `${P().weekdayAr(m.date)} ${P().dateLongAr(m.date)}`, timeLine: time });
    const s = data.stats;
    const colors = { present: '#1E8A5A', excused: '#D6931F', absent: '#C0392B' };
    doc.summary(s, colors);
    const finTxt = m.lifecycle === 'completed' ? fmtDateTime(m.finalizedAt) : m.lifecycle === 'legacy_approved' ? fmtDateTime(m.legacyReview && m.legacyReview.approvedAt) : 'غير معتمد بعد';
    doc.infoGrid([
      ['الحالة', M.LC_LABEL[m.lifecycle] || '—'], ['الفئة المستهدفة', m.grade || 'كل الصفوف'],
      ['توزيعة الخدام', data.dist.approved ? 'معتمدة' : 'غير معتمدة'], ['الخدام والفقرات', `${data.dist.people} خادم · ${data.dist.segments} فقرة`],
      ['تاريخ الإنهاء والاعتماد', finTxt], ['ملاحظات', (m.notes || '').trim() || '—']
    ]);
    /* الحضور حسب الصف */
    const gsum = GRADE_ORDER.map(g => { const r = data.rows.filter(x => x.grade === g); const p = r.filter(x => x.status === 'present').length, rec = r.filter(x => x.status !== 'unrecorded').length; return { g, n: r.length, p, rec, pct: rec ? Math.round(p / rec * 100) : 0 }; }).filter(x => x.n);
    if (gsum.length > 1) {
      doc.section('الحضور حسب الصف');
      doc.bars(gsum.map(x => ({ label: x.g, sub: x.rec ? `حضر ${x.p} من ${x.rec} · %${x.pct}` : 'غير مسجل', pct: x.pct, color: x.pct >= 85 ? colors.present : x.pct >= 70 ? colors.excused : colors.absent })));
    }
    doc.section('كشف الحضور الكامل', data.rows.length + ' مخدوم', 170);
    const pill = { present: { label: 'حاضر', bg: '#DDF1E6', ink: C.green }, absent: { label: 'غائب', bg: '#F9DEDA', ink: C.red }, excused: { label: 'معتذر', bg: '#FCEBCB', ink: C.amber }, unrecorded: { label: 'غير مسجل', bg: '#E9EDF5', ink: C.muted } };
    const groups = GRADE_ORDER.concat([null]).map(g => { const rows = data.rows.filter(r => g ? r.grade === g : !GRADE_ORDER.includes(r.grade)); return g === null && !rows.length ? null : { title: g || 'غير محدد', sub: `${rows.filter(r => r.status === 'present').length} حاضر من ${rows.length}`, rows: rows.map(r => ({ name: r.s.name, grade: r.grade || '', status: r.status })) }; }).filter(g => g && g.rows.length);
    if (!groups.length) doc.empty('لا يوجد مخدومون.'); else doc.roster(groups, pill);
    const names = status => data.rows.filter(r => r.status === status).map(r => r.s.name);
    doc.section('يحتاجون متابعة');
    const ab = names('absent'), ex = names('excused'), un = names('unrecorded');
    if (!ab.length && !ex.length && !un.length) doc.empty('لا يوجد غائبون ولا معتذرون.');
    if (ab.length) { doc.sub('الغائبون (' + ab.length + ')', C.red); doc.chips(ab, '#F9DEDA', C.red); }
    if (ex.length) { doc.sub('المعتذرون (' + ex.length + ')', C.amber); doc.chips(ex, '#FCEBCB', C.amber); }
    if (un.length) { doc.sub('حضورهم غير مسجل (' + un.length + ')', C.muted); doc.chips(un, '#E9EDF5', C.muted); }
    doc.section('توزيعة الفقرات', (m.segments || []).length ? (m.segments || []).length + ' فقرة' : null);
    const segs = (m.segments || []).map((g, i) => { const who = data.nameOf(g.servantId, g.servantName); return { n: i + 1, title: g.title || '—', who: who ? 'المسؤول: ' + who : 'الخادم غير محدد', missing: !who, time: g.start && g.end ? `${P().time12(g.start)} - ${P().time12(g.end)}` : g.start ? P().time12(g.start) : g.duration ? g.duration + ' دقيقة' : '—' }; });
    if (segs.length) doc.timeline(segs); else doc.empty('لا توجد فقرات.');
    const cls = GRADE_ORDER.map(g => ({ g, names: (m.classAssignments || []).filter(c => c.grade === g).map(c => data.nameOf(c.servantId, c.servantName)).filter(Boolean) })).filter(c => c.names.length);
    if (cls.length) { doc.section('توزيع الخدام على الفصول'); doc.people(cls.map(c => ({ name: c.g, items: c.names }))); }
    if (data.servants.length) { doc.section('الخدام المشاركون ومهامهم', data.servants.length + ' خادم'); doc.people(data.servants.map(x => ({ name: x.name, items: x.items }))); }
    if ((m.notes || '').trim()) { doc.section('ملاحظات الاجتماع'); doc.note(m.notes.trim()); }
    doc.signatures(['أمين الخدمة', 'مسؤول الحضور', 'اعتماد المسؤول']);
    doc.para = null;
    return finishBlob(doc.finish(gen), 'تقرير-اجتماع-' + cleanName(m.name) + '-' + m.date + (draft ? '-مسودة' : '') + '.pdf');
  }

  /* ---------- تقرير متابعة الانتظام (تصميم v2) ---------- */
  function regularityReport(opts, d, o2) {
    const M = root.KTMeeting; const st = d || root.KTData.state; const rep = M.regularity(st, opts);
    const gen = (o2 && o2.now) || new Date().toISOString(); const C = P().COLORS;
    const LG = '#E3F4EB', LR = '#FBEAE8', LA = '#FDF0DC';
    const doc = createDoc({ title: 'تقرير متابعة الانتظام', subtitle: 'متابعة انتظام الحضور', draft: false, infoTitle: 'تقرير متابعة الانتظام' });
    const op = rep.options; const first = rep.meetings[0], last = rep.meetings[rep.meetings.length - 1];
    const rows = rep.allRows, total = rows.length;
    const cnt = k => rows.filter(r => r.category === k).length;
    const totP = rows.reduce((z, r) => z + r.present, 0), totA = rows.reduce((z, r) => z + r.analyzed, 0);
    const avg = totA ? Math.round(totP / totA * 1000) / 10 : null;
    const need = rows.filter(r => r.category === 'follow' || r.category === 'irregular');
    const run = r => { let n = 0; for (const x of r.history.slice().sort((a, b) => b.date.localeCompare(a.date))) { if (x.status === 'absent') n++; else break; } return n; };
    doc.center('تقرير متابعة الانتظام', { size: 20, font: 'bold', color: C.navy });
    const period = op.mode === 'range' ? `من ${op.from || 'البداية'} إلى ${op.to || 'اليوم'}` : `آخر ${rep.meetings.length} اجتماعات منتهية${first ? ` (${first.date} إلى ${last.date})` : ''}`;
    doc.center(period, { size: 11, color: C.muted });
    doc.center(`${op.grade || 'كل الصفوف'}${op.education ? ' · ' + (op.education === '__none' ? 'غير محدد' : op.education) : ''}${op.category ? ' · ' + M.CATEGORIES[op.category] : ''}`, { size: 10, color: C.goldDark });
    doc.space(8);
    doc.kpis([{ label: 'عدد المخدومين', value: total }, { label: 'متوسط الحضور', value: pc(avg), color: C.green }, { label: 'يحتاجون متابعة', value: need.length, color: need.length ? C.red : C.green }, { label: 'اجتماعات محللة', value: rep.meetings.length, color: C.goldDark }]);
    doc.heading('توزيع الانتظام');
    doc.distBar([{ label: 'منتظم تماما', n: cnt('perfect'), color: '#1F8A5F' }, { label: 'منتظم', n: cnt('regular'), color: '#7CC8A4' }, { label: 'يحتاج متابعة', n: cnt('follow'), color: '#E0A030' }, { label: 'غير منتظم', n: cnt('irregular'), color: '#C0392B' }, ...(cnt('nodata') ? [{ label: 'لا بيانات', n: cnt('nodata'), color: '#B8C0CC' }] : [])], total);
    /* ملاحظات محسوبة */
    const notes = [];
    if (need.length) { const w = need.slice().sort((a, b) => (a.pct == null ? 0 : a.pct) - (b.pct == null ? 0 : b.pct))[0]; notes.push(`${need.length} من ${total} مخدوما يحتاجون متابعة، وأقلهم حضورا ${w.student.name} (${pc(w.pct)}).`); }
    else if (total) notes.push('كل المخدومين منتظمون في هذه الفترة.');
    const long = rows.filter(r => run(r) >= 3).sort((a, b) => run(b) - run(a));
    if (long.length) notes.push(`${long.length} مخدوما غابوا 3 اجتماعات متتالية أو أكثر، أطولهم ${long[0].student.name} (${run(long[0])} اجتماعات).`);
    const gs = rep.byGrade.filter(g => g.pct != null);
    if (gs.length > 1) { const gb = gs.reduce((a, b) => b.pct > a.pct ? b : a), gw = gs.reduce((a, b) => b.pct < a.pct ? b : a); if (gb.key !== gw.key) notes.push(`أعلى الصفوف حضورا ${gb.key} (${pc(gb.pct)}) وأقلها ${gw.key} (${pc(gw.pct)}).`); }
    notes.forEach(n => doc.para('-  ' + n, { size: 10.5 }));
    if (rep.legacyPending) doc.para(`تنبيه: يوجد ${rep.legacyPending} اجتماع قديم لم تتم مراجعته واعتماده، وهو غير محتسب.`, { size: 9.5, color: C.red });

    const catCol = r => ({ perfect: C.green, regular: C.green, follow: '#9A6420', irregular: C.red, nodata: C.muted })[r._cat];
    const catFill = r => ({ perfect: LG, regular: LG, follow: LA, irregular: LR })[r._cat] || null;
    doc.heading('أولوية المتابعة');
    if (need.length) doc.para('مرتبون بالأولوية: الأقل حضورا ثم الأكثر غيابا متتاليا. «عاجل» = غير منتظم، «متابعة» = يحتاج متابعة.', { size: 9, color: C.muted });
    const prio = need.map(r => ({ r, run: run(r) })).sort((a, b) => ((100 - (b.r.pct || 0)) + b.run * 10) - ((100 - (a.r.pct || 0)) + a.run * 10));
    doc.table([{ key: 'n', title: 'م', w: 5, align: 'center' }, { key: 'name', title: 'الاسم', w: 28, bold: true }, { key: 'grade', title: 'الصف', w: 16 }, { key: 'pct', title: 'الانتظام', w: 11, align: 'center', bold: true, color: catCol }, { key: 'p', title: 'حاضر', w: 8, align: 'center' }, { key: 'a', title: 'غائب', w: 8, align: 'center' }, { key: 'run', title: 'غياب متتال', w: 11, align: 'center' }, { key: 'sev', title: 'الأولوية', w: 12, align: 'center', bold: true, color: catCol, fill: catFill }],
      prio.map((x, i) => ({ n: i + 1, name: x.r.student.name, grade: x.r.grade || '', pct: pc(x.r.pct), p: x.r.present, a: x.r.absent, run: x.run || '—', sev: x.r.category === 'irregular' ? 'عاجل' : 'متابعة', _cat: x.r.category })), { empty: 'لا يوجد مخدومون يحتاجون متابعة في هذه الفترة.' });

    doc.heading('مقارنة الصفوف');
    const sumRows = [...rep.byGrade.map(g => ({ k: g.key, st: g.students, p: g.pct, f: g.cats.follow + g.cats.irregular })), ...rep.byEducation.filter(g => g.key !== '—' && rep.byEducation.length > 1).map(g => ({ k: g.key + ' (تعليم)', st: g.students, p: g.pct, f: g.cats.follow + g.cats.irregular }))];
    doc.table([{ key: 'k', title: 'المجموعة', w: 28, bold: true }, { key: 'st', title: 'المخدومون', w: 12, align: 'center' }, { key: 'pt', title: 'متوسط الحضور', w: 14, align: 'center', bold: true }, { key: 'bar', title: 'المستوى', w: 30, bar: r => r.p, barColor: r => r.p >= 75 ? '#1F8A5F' : r.p >= 50 ? '#E0A030' : '#C0392B' }, { key: 'f', title: 'يحتاجون متابعة', w: 16, align: 'center' }],
      sumRows.map(g => ({ k: g.k, st: g.st, pt: pc(g.p), p: g.p == null ? 0 : g.p, bar: '', f: g.f })), { empty: 'لا توجد بيانات.' });

    if (rep.meetings.length && rows.length) {
      doc.heading('سجل الحضور لكل مخدوم');
      doc.para('ح = حاضر، غ = غائب، ع = معتذر، — = غير مسجل أو لا ينطبق. المخدومون مرتبون من الأعلى حضورا إلى الأقل. الاجتماعات من الأحدث (يمين) إلى الأقدم.', { size: 9, color: C.muted });
      const ms = rep.meetings.slice().reverse(), stCol = { present: C.green, absent: C.red, excused: '#9A6420' }, stFill = { present: LG, absent: LR, excused: LA };
      const mc = ms.map((m, i) => ({ key: 'm' + i, title: dmy(m.date), w: 7, align: 'center', bold: true, color: r => stCol[r['_m' + i]] || C.muted, fill: r => stFill[r['_m' + i]] || null }));
      const cols = [{ key: 'n', title: 'م', w: 5, align: 'center' }, { key: 'name', title: 'الاسم', w: Math.max(26, 100 - 5 - ms.length * 7 - 22) }, ...mc, { key: 'pct', title: 'النسبة', w: 10, align: 'center', bold: true, color: catCol }, { key: 'cat', title: 'التصنيف', w: 12, align: 'center', color: catCol }];
      const sorted = rows.slice().sort((a, b) => (b.pct == null ? -1 : b.pct) - (a.pct == null ? -1 : a.pct) || b.present - a.present || KTText.name(a.student).localeCompare(KTText.name(b.student), 'ar'));
      doc.table(cols, sorted.map((r, i) => { const o = { n: i + 1, name: r.student.name + (r.incomplete ? ' *' : ''), pct: pc(r.pct), cat: M.CATEGORIES[r.category], _cat: r.category }; ms.forEach((m, j) => { const h = r.history.find(x => x.meetingId === m.id); o['_m' + j] = h ? h.status : ''; o['m' + j] = h ? ST_SHORT[h.status] : '—'; }); return o; }), { size: 9.5 });
      if (rows.some(r => r.incomplete)) doc.para('* لدى المخدوم اجتماع منتهي بلا حالة حضور مسجلة؛ لا يحتسب في حسابه ولا يعتبر غيابا.', { size: 9, color: C.muted });
    }
    doc.heading('طريقة الحساب');
    doc.para(`نسبة الانتظام = الاجتماعات التي حضرها ÷ إجمالي الاجتماعات المنتهية المحللة × 100. الاعتذار يدخل في المقام ولا يحتسب حضورا. «غير مسجل» لا يحسب غيابا. التصنيف: منتظم تماما ${pc(100)}؛ منتظم ${pc(rep.thresholds.regular)} فأكثر؛ يحتاج متابعة من ${pc(rep.thresholds.follow)} إلى أقل من ${pc(rep.thresholds.regular)}؛ غير منتظم أقل من ${pc(rep.thresholds.follow)}.`, { size: 9, color: C.muted });
    return finishBlob(doc.finish(gen), 'تقرير-متابعة-الانتظام-' + (d=>d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0'))(new Date(gen)) + '.pdf');
  }


  /* ---------- تقرير أعياد الميلاد (v2.3) ---------- */
  /* rep = KTBirthday.buildReport(...). مجموعة لكل يوم عيد ميلاد، ثم جدول بالتفاصيل. رقم المخدوم المستلم فقط يظهر؛ لا أي رقم خادم. */
  function birthdayReport(rep, o2) {
    const Bd = root.KTBirthday, C = P().COLORS;
    if (!rep || !rep.ok) throw new Error('لا يوجد تقرير صالح.');
    const gen = (o2 && o2.now) || rep.generatedAt || new Date().toISOString();
    const doc = createDoc({ title: 'تقرير أعياد الميلاد', subtitle: 'أعياد ميلاد المخدومين', draft: false, infoTitle: 'تقرير أعياد الميلاد' });
    const f = rep.filters || {}, period = `من ${Bd.dmy(rep.from)} إلى ${Bd.dmy(rep.to)}`;
    const rows = rep.rows, n = rows.length, cnt = k => rows.filter(r => r.contact === k).length;
    const LG = '#E3F4EB', LA = '#FDF0DC', LN = '#EEF1F5';
    doc.center('تقرير أعياد الميلاد', { size: 20, font: 'bold', color: C.navy });
    doc.center(period, { size: 11, color: C.muted });
    const flt = [f.grade, f.education && (f.education === '__none' ? 'تعليم غير محدد' : f.education), f.contact && Bd.CONTACT_LABELS[f.contact]].filter(Boolean).join(' · ');
    doc.center(flt || 'كل الصفوف وكل الحالات', { size: 10, color: C.goldDark });
    doc.space(8);
    const next = rows.filter(r => r.daysUntil >= 0).sort((a, b) => a.daysUntil - b.daysUntil)[0];
    doc.kpis([{ label: 'عدد أعياد الميلاد', value: n }, { label: 'عدد الأيام', value: rep.groups.length, color: C.goldDark }, { label: 'تم التواصل', value: cnt('confirmed'), color: C.green }, { label: 'لم يتم التواصل بعد', value: cnt('none') + cnt('opened'), color: cnt('none') + cnt('opened') ? '#9A6420' : C.green }]);
    if (n) {
      doc.heading('متابعة التهنئة');
      doc.distBar([{ label: 'تم التواصل', n: cnt('confirmed'), color: '#1F8A5F' }, { label: 'فتحت المحادثة فقط', n: cnt('opened'), color: '#E0A030' }, { label: 'لم يتم التواصل', n: cnt('none'), color: '#B8C0CC' }], n);
      const gr = GRADE_ORDER.map(g => ({ k: g, c: rows.filter(r => r.grade === g).length })).filter(x => x.c);
      const mx = Math.max(1, ...gr.map(x => x.c));
      if (gr.length) doc.table([{ key: 'k', title: 'الصف', w: 30, bold: true }, { key: 'c', title: 'العدد', w: 14, align: 'center', bold: true }, { key: 'bar', title: 'التوزيع', w: 56, bar: r => r.v / mx * 100 }], gr.map(x => ({ k: x.k, c: x.c, v: x.c, bar: '' })));
      const notes = [];
      if (next) notes.push(`أقرب عيد ميلاد: ${next.name} — ${next.daysUntil === 0 ? 'اليوم' : next.daysUntil === 1 ? 'غدا' : 'بعد ' + next.daysUntil + ' يوما'} (${Bd.dayMonthAr(next.occurrence)}).`);
      const bz = rep.groups.reduce((m, g) => g.rows.length > m.rows.length ? g : m, rep.groups[0]);
      if (bz.rows.length > 1) notes.push(`أكثر الأيام ازدحاما: ${Bd.dayMonthAr(bz.date)} (${bz.rows.length} أعياد ميلاد).`);
      if (cnt('none')) notes.push(`${cnt('none')} من ${n} لم يتم التواصل معهم بعد.`);
      notes.forEach(t => doc.para('-  ' + t, { size: 10.5 }));
    }
    const stCol = r => ({ none: '#6B7686', opened: '#9A6420', confirmed: C.green })[r._c];
    const stFill = r => ({ none: LN, opened: LA, confirmed: LG })[r._c];
    const cols = [{ key: 'n', title: 'م', w: 5, align: 'center' }, { key: 'name', title: 'الاسم', w: 21, bold: true }, { key: 'bd', title: 'تاريخ الميلاد', w: 12, align: 'center' }, { key: 'age', title: 'العمر', w: 6, align: 'center' }, { key: 'grade', title: 'الصف', w: 12 }, { key: 'ph', title: 'رقم المخدوم', w: 14, align: 'center' }, { key: 'sv', title: 'الخادم', w: 10 }, { key: 'st', title: 'الحالة', w: 20, align: 'center', bold: true, color: stCol, fill: stFill }];
    if (!rep.groups.length) { doc.heading('التفاصيل'); doc.table(cols, [], { empty: 'لا توجد أعياد ميلاد في هذه الفترة.', size: 9 }); }
    let k = 0;
    rep.groups.forEach(g => {
      doc.heading(`${Bd.dayMonthAr(g.date)} — ${g.weekday} (${g.rows.length})`);
      doc.table(cols, g.rows.map(r => ({ n: ++k, name: r.name + (r.active ? '' : ' (غير نشط)'), bd: Bd.dmy(r.birthDate), age: r.age, grade: r.grade, ph: r.phone || '—', sv: r.servantName || '—', st: r.contactLabel, _c: r.contact })), { size: 9.5 });
    });
    if (rep.excluded && (rep.excluded.noDate || rep.excluded.needsReview)) doc.para(`غير مشمولين في التقرير: ${rep.excluded.noDate} مخدوم بلا تاريخ ميلاد، و${rep.excluded.needsReview} بتاريخ قديم/ناقص.`, { size: 9, color: C.muted });
    doc.para('«العمر» هو العمر الذي سيتم في ذلك العيد. الخادم وحالة التواصل مأخوذان من سجل التواصل في عيد الميلاد نفسه.', { size: 9, color: C.muted });
    return finishBlob(doc.finish(gen), 'تقرير-أعياد-الميلاد-' + rep.from + '-إلى-' + rep.to + '.pdf');
  }
  /* ---------- تقرير جولة افتقاد (2.10.0) ---------- */
  /* نفس تجميع الشاشة، مكتوب هنا كمان عشان التقرير يقدر يتطبع من غير ما يعتمد على الواجهة. */
  const RD_REASON = { noanswer: 'مش بيرد', wrongnum: 'رقم غلط', travelled: 'سافر', refused: 'رفض' };
  const RD_ST = { visited: 'تم', unreachable: 'تعذر', pending: 'لسه' };
  function roundReportData(roundId, d) {
    const st = d || root.KTData.state;
    const r = (st.rounds || []).find(x => x.id === roundId);
    if (!r) throw new Error('الجولة غير موجودة.');
    const its = (st.roundItems || []).filter(i => i.roundId === roundId);
    const by = new Map();
    its.forEach(i => {
      const k = i.servantId || 'n:' + (i.servantName || '');
      if (!by.has(k)) by.set(k, { name: i.servantName || 'بدون خادم', items: [] });
      by.get(k).items.push(i);
    });
    const rows = [...by.values()].map(g => {
      const t = g.items.length;
      const v = g.items.filter(i => i.status === 'visited').length;
      const u = g.items.filter(i => i.status === 'unreachable').length;
      const p = g.items.filter(i => i.status === 'pending').length;
      const notes = g.items.filter(i => String(i.note || '').trim()).length;
      const marks = g.items.filter(i => i.at).map(i => Date.parse(i.at)).filter(n => !isNaN(n));
      return {
        name: g.name, total: t, visited: v, unreachable: u, pending: p, notes,
        rate: t ? Math.round((v + u) / t * 100) : 0,
        finishedAt: (t && !p && marks.length) ? new Date(Math.max(...marks)).toISOString() : '',
      };
    });
    rows.sort((a, b) => b.rate - a.rate || b.notes - a.notes ||
      String(a.finishedAt || '9999').localeCompare(String(b.finishedAt || '9999')) || String(a.name).localeCompare(String(b.name), 'ar'));
    const c = { total: its.length, visited: rows.reduce((n, x) => n + x.visited, 0), unreachable: rows.reduce((n, x) => n + x.unreachable, 0), pending: rows.reduce((n, x) => n + x.pending, 0), notes: rows.reduce((n, x) => n + x.notes, 0) };
    c.rate = c.total ? Math.round((c.visited + c.unreachable) / c.total * 100) : 0;
    return { r, rows, items: its, c, unreachable: its.filter(i => i.status === 'unreachable') };
  }

  /* مجموعتا الأسماء اللي تحت التقرير: اللي اتفتقدوا (أخضر) واللي لسه (أحمر).
     الحدود بينهم هي الحالة نفسها، وكل بند في الجولة ليه حالة واحدة، فاسم واحد مش بيتكرر
     في المجموعتين. «تعذر» مش في ولا مجموعة: ليه جدوله فوق بالسبب والملاحظة.
     العدد اللي جنب العنوان هو عدد الأسماء المعروضة فعلًا — مش رقم محسوب من حتة تانية. */
  const GROUP_TINT = { visited: '#EDF5F0', pending: '#FBEDEA' };
  /* مجموعتا الأسماء، وكل مجموعة متجمّعة تحت الخادم المسؤول.
     ترتيب الخدام هو ترتيب جدول الخدام فوق بالظبط (data.rows)، واللي بلا خادم بياخد
     مكانه في نفس الترتيب زي ما هو في الجدول (مش آخر الكل بالضرورة)، وبنفس الاسم اللي
     الجدول بيستخدمه. خادم ملوش حد في المجموعة مش بيطبع سطر فاضي. */
  function roundNameGroups(data) {
    const sortAr = (a, b) => String(a).localeCompare(String(b), 'ar');
    const order = (data.rows || []).map(r => String(r.name));
    const rank = n => { const i = order.indexOf(n); return i < 0 ? order.length : i; };
    const build = st => {
      const by = new Map();
      (data.items || []).filter(i => i.status === st).forEach(i => {
        const sv = String(i.servantName == null ? '' : i.servantName).trim() || 'بدون خادم';
        const nm = String(i.studentName == null ? '' : i.studentName).trim();
        if (!nm) return;
        if (!by.has(sv)) by.set(sv, []);
        by.get(sv).push(nm);
      });
      return [...by.entries()]
        .sort((a, b) => rank(a[0]) - rank(b[0]) || String(a[0]).localeCompare(String(b[0]), 'ar'))
        .map(([label, names]) => ({ label, names: names.sort(sortAr) }))
        .filter(sec => sec.names.length);
    };
    const count = secs => secs.reduce((n, x) => n + x.names.length, 0);
    const visited = build('visited'), pending = build('pending');
    return [
      { key: 'visited', label: 'تم الافتقاد', count: count(visited), sections: visited, color: P().COLORS.green, tint: GROUP_TINT.visited },
      { key: 'pending', label: 'لسه ما اتفتقدوش', count: count(pending), sections: pending, color: P().COLORS.red, tint: GROUP_TINT.pending },
    ];
  }

  function roundReport(roundId, opts) {
    const data = (opts && opts.report) || roundReportData(roundId);
    const r = data.r, c = data.c, gen = (opts && opts.now) || new Date().toISOString();
    const open = r.status !== 'closed';
    const doc = createDoc({ title: 'تقرير جولة افتقاد', subtitle: `${r.name} — ${r.from} إلى ${r.to}`, draft: open, infoTitle: 'تقرير جولة افتقاد - ' + r.name });
    doc.center(r.name || 'جولة افتقاد', { size: 19, font: 'bold', color: P().COLORS.navy });
    doc.center(`من ${P().dateLongAr(r.from)} إلى ${P().dateLongAr(r.to)}`, { size: 12, font: 'bold' });
    doc.center(open ? 'الجولة مفتوحة — الأرقام لحظية' : `الجولة مقفولة — ${fmtDateTime(r.closedAt)}`, { size: 10.5, color: P().COLORS.muted });
    doc.space(6);
    doc.heading('ملخص الجولة');
    doc.stats([
      { label: 'مكلف', value: c.total }, { label: 'تم الافتقاد', value: c.visited, color: P().COLORS.green },
      { label: 'تعذر الوصول', value: c.unreachable, color: P().COLORS.red }, { label: 'لسه', value: c.pending, color: P().COLORS.amber },
      { label: 'نسبة الإنجاز', value: pc(c.rate), color: P().COLORS.navy }, { label: 'ملاحظات مكتوبة', value: c.notes },
    ]);
    doc.para('نسبة الإنجاز = (تم + تعذر) ÷ المكلفين. «تعذر» عمل مقصود: الخادم حاول والسبب مكتوب. «لسه» عمل لسه ما اتعملش.', { size: 9, color: P().COLORS.muted });
    doc.heading('الخدام');
    doc.table([
      { key: 'n', title: '#', w: 6, align: 'center' }, { key: 'name', title: 'الخادم', w: 27, bold: true },
      { key: 't', title: 'مكلف', w: 10, align: 'center' }, { key: 'v', title: 'تم', w: 9, align: 'center' },
      { key: 'u', title: 'تعذر', w: 9, align: 'center' }, { key: 'p', title: 'لسه', w: 9, align: 'center' },
      { key: 'rate', title: 'النسبة', w: 12, align: 'center', bold: true }, { key: 'notes', title: 'ملاحظات', w: 9, align: 'center' },
      { key: 'fin', title: 'خلص في', w: 19, align: 'center' },
    ], data.rows.map((g, i) => ({ n: i + 1, name: g.name, t: g.total, v: g.visited, u: g.unreachable, p: g.pending, rate: pc(g.rate), notes: g.notes, fin: g.finishedAt ? fmtDateTime(g.finishedAt) : (g.pending ? '—' : '') })), { empty: 'مفيش توزيع في الجولة دي.' });
    doc.para('الترتيب: نسبة الإنجاز، ثم عدد الملاحظات المكتوبة، ثم اللي خلص بدري. عمود «خلص في» هو وقت آخر تعليم عند الخادم بعد ما يخلص كل بنوده.', { size: 9, color: P().COLORS.muted });
    doc.heading(`تعذر الوصول (${data.unreachable.length})`);
    doc.table([
      { key: 'n', title: 'م', w: 6, align: 'center' }, { key: 'name', title: 'المخدوم', w: 26, bold: true },
      { key: 'grade', title: 'الصف', w: 16 }, { key: 'sv', title: 'الخادم', w: 18 },
      { key: 'why', title: 'السبب', w: 14, align: 'center', bold: true, color: () => P().COLORS.red },
      { key: 'note', title: 'ملاحظة', w: 20 },
    ], data.unreachable.map((i, n) => ({ n: n + 1, name: i.studentName, grade: i.grade || '', sv: i.servantName || '', why: RD_REASON[i.reason] || i.reason || '—', note: i.note || '—' })), { empty: 'مفيش حد تعذر الوصول ليه.' });
    /* أسماء المجموعتين في كتلة واحدة مضغوطة تحت جدول «تعذر الوصول»: نفس اللي كان في جدول
       «لسه» بنفس الأسماء، بس أضفنا اللي اتفتقدوا بلون تاني، والاتنين بأسماء بس. */
    doc.space(2);
    doc.nameGroups(roundNameGroups(data));
    return finishBlob(doc.finish(gen), 'تقرير-جولة-افتقاد-' + cleanName(r.name) + (open ? '-مسودة' : '') + '.pdf');
  }

  const dmy2 = iso => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || ''); return m ? `${m[3]}/${m[2]}` : iso || ''; };

  root.KTReportsPDF = { meetingReport, regularityReport, birthdayReport, roundReport, meetingReportData, roundReportData, roundNameGroups, createDoc, fmtDateTime };
})(typeof window !== 'undefined' ? window : globalThis);


