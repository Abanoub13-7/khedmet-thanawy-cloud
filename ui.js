/* خدمة ثانوي — طبقة الواجهة (v1.3)
   لا تحتوي منطق أعمال ولا تغيّر بنية البيانات. تقرأ db فقط، وتغلّف دوال العرض الموجودة
   (go / renderDashboard / renderReports) لإضافة العناوين والرسوم البيانية وحماية التغييرات غير المحفوظة. */
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const TITLES = {
    dashboard: 'الرئيسية', students: 'المخدومون', attendance: 'تسجيل الحضور', servants: 'إدارة الخدام',
    plans: 'الاجتماعات', outreach: 'التواصل والافتقاد', rounds: 'جولات الافتقاد', contests: 'المسابقات', regularity: 'متابعة الانتظام', reports: 'التقارير', settings: 'الإعدادات'
  };
  const UI_KEY = 'kt-ui-sidebar'; // تفضيل واجهة فقط، منفصل تمامًا عن بيانات الخدمة
  const safe = fn => { try { return fn(); } catch (e) { return undefined; } };

  /* ---------- الشريط الجانبي القابل للطي ---------- */
  function setCollapsed(on, persist) {
    document.body.classList.toggle('sb-collapsed', on);
    const b = $('sidebarToggle');
    if (b) {
      b.setAttribute('aria-expanded', String(!on));
      b.title = on ? 'توسيع القائمة' : 'طي القائمة';
      const l = b.querySelector('.side-label');
      if (l) l.textContent = on ? 'توسيع القائمة' : 'طي القائمة';
      b.classList.toggle('is-collapsed', on); // السهم أيقونة SVG تُقلب بالـ CSS
    }
    if (persist) safe(() => localStorage.setItem(UI_KEY, on ? '1' : '0'));
  }
  setCollapsed(safe(() => localStorage.getItem(UI_KEY)) === '1', false);
  $('sidebarToggle').addEventListener('click', () => setCollapsed(!document.body.classList.contains('sb-collapsed'), true));
  /* المدخلان يفتحان قسم «البيانات والنسخ الاحتياطي» في الإعدادات؛ التنزيل بنقرة واحدة باقي في أيقونة الشريط العلوي */
  const openDataHub = () => { if (window.KTDataHub) window.KTDataHub.open(); else $('backupBtn').click(); };
  $('sideBackupBtn').addEventListener('click', openDataHub);
  $('quickBackup').addEventListener('click', openDataHub);
  $('quickAddStudent').addEventListener('click', () => { go('students'); $('addStudentBtn').click(); });

  /* ---------- حماية التغييرات غير المحفوظة في الحضور (الحالة داخل attendance.js) ---------- */
  const CONFIRM_MSG = 'لديك تغييرات غير محفوظة في كشف الحضور. هل تريد تجاهلها؟';

  /* إعادة التحميل مش «المستخدم سايب الشاشة»: أي تنقّل بيحصل قبل أول لمسة منه (بداية التطبيق
     بعد ريلود، أو استرجاع آخر شاشة) ما ينفعش يفتح نافذة «تغييرات غير محفوظة» — مفيش حد بيغادر.
     النافذة بتحمي قرار المستخدم إنه يسيب الشاشة، فبتحتاج دليل إنه هو اللي بيتحرك. اللمسة بتوصل
     قبل الـclick، فتنقّل المستخدم الحقيقي بيفضل محمي. (الخادم شاف النافذة تفتح لوحده بعد ريلود
     والشبكة قاطعة، والعدد كان بيتغيّر بين الشريط والنافذة.) */
  let userActed = false;
  ['pointerdown', 'keydown', 'touchstart'].forEach(ev => {
    document.addEventListener(ev, () => { userActed = true; }, { capture: true, once: true });
  });

  /* ---------- التنقل: عنوان الصفحة + الحماية ---------- */
  const origGo = window.go;
  const proceedGo = function (args, view) {
    origGo.apply(window, args);
    const t = $('pageTitle'); if (t) t.textContent = TITLES[view] || '';
    if (view === 'settings' && window.KTSettings) KTSettings.render();
  };
  /* الانتقال بعيدًا عن الحضور مع تغييرات غير محفوظة يمر عبر نافذة askDialog الموحّدة (لا confirm() أصلي).
     عند الإلغاء لا يحدث انتقال. بدون تغييرات معلّقة يبقى الانتقال متزامنًا كما كان. */
  window.go = function (view) {
    if (userActed && KTAttendance.hasPending() && activeView === 'attendance' && view !== 'attendance') {
      const args = arguments;
      return askDialog({
        title: 'تغييرات غير محفوظة', message: CONFIRM_MSG,
        items: [`${KTAttendance.pendingCount()} تغيير في كشف الحضور لم يُحفظ بعد.`, 'اختر «تجاهل والانتقال» لحذف هذه التغييرات، أو «البقاء» لإكمال الحفظ.'],
        okText: 'تجاهل والانتقال', cancelText: 'البقاء في الحضور', danger: true
      }).then(ok => { if (!ok) return false; KTAttendance.discardPending(); proceedGo(args, view); return true; });
    }
    proceedGo(arguments, view); return true;
  };
  // رسم تقرير/لوحة بعد أي تغيير بيانات (refreshAll يستدعيهما بالاسم)
  const origDash = window.renderDashboard;
  window.renderDashboard = function () { origDash.apply(this, arguments); safe(extraDashboard); };
  const origRep = window.renderReports;
  window.renderReports = function () { origRep.apply(this, arguments); safe(extraReports); };

  /* ---------- حسابات (نفس معادلة التطبيق: حاضر ÷ (حاضر + غائب)) ---------- */
  function tally(entries) {
    const p = entries.filter(a => a.status === 'present').length;
    const a = entries.filter(x => x.status === 'absent').length;
    return { p, a, c: p + a, rate: p + a ? Math.round(p / (p + a) * 100) : null };
  }
  function meetingPoints(entries, meetings) {
    return [...meetings].sort((x, y) => x.date.localeCompare(y.date)).map(m => {
      const t = tally(entries.filter(e => e.meetingId === m.id));
      return t.rate === null ? null : { label: fmtDate(m.date).slice(0, 5), value: t.rate };
    }).filter(Boolean);
  }

  /* ---------- رسم SVG: خط الاتجاه (الأقدم يمينًا حسب اتجاه العربية) ---------- */
  function trendSvg(points, boxW) {
    if (!points.length) return '<div class="empty-hint">لا توجد اجتماعات مسجل حضورها بعد.</div>';
    const W = Math.max(320, Math.min(900, Math.round(boxW) || 320)), H = Math.round(Math.min(260, Math.max(170, W * 0.38))), L = 14, R = 34, T = 22, B = 30, n = points.length;
    const step = n > 1 ? (W - L - R) / (n - 1) : 0;
    const X = i => n > 1 ? W - R - i * step : W / 2;
    const Y = v => T + (100 - v) / 100 * (H - T - B);
    const grid = [0, 50, 100].map(v => `<line class="g" x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}"/><text class="ax" x="${W - 2}" y="${Y(v) - 2}" text-anchor="end">${v}%</text>`).join('');
    const path = points.map((p, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)} ${Y(p.value).toFixed(1)}`).join(' ');
    const dots = points.map((p, i) => `<circle class="d" cx="${X(i).toFixed(1)}" cy="${Y(p.value).toFixed(1)}" r="4"/><text class="v" x="${X(i).toFixed(1)}" y="${(Y(p.value) - 8).toFixed(1)}" text-anchor="middle">${p.value}%</text><text class="lb" x="${X(i).toFixed(1)}" y="${H - 8}" text-anchor="middle">${p.label}</text>`).join('');
    const summary = points.map(p => `${p.label}: ${p.value}%`).join('، ');
    return `<svg class="trend" viewBox="0 0 ${W} ${H}" role="img" aria-label="اتجاه نسبة الحضور. ${summary}">${grid}${n > 1 ? `<path class="ln" d="${path}"/>` : ''}${dots}</svg>`;
  }
  function gradeBars(entries) {
    const rows = GRADES.map(g => {
      const t = tally(entries.filter(a => { const s = studentById(a.studentId); return s && s.grade === g; }));
      return `<div class="report-row"><div class="report-row-main"><strong>${g}</strong><small>${t.p} حضور · ${t.a} غياب</small><div class="rate-track"><div class="rate-fill" style="width:${t.rate ?? 0}%"></div></div></div><div class="rate-number">${t.rate === null ? '—' : t.rate + '%'}</div></div>`;
    });
    return `<div class="report-list">${rows.join('')}</div>`;
  }

  function extraDashboard() {
    $('allStat').textContent = db.students.length;
    const entries = db.attendance.filter(a => studentById(a.studentId));
    const t = tally(entries);
    $('overallRateStat').textContent = t.rate === null ? '—' : t.rate + '%';
    const recorded = db.meetings.filter(m => entries.some(e => e.meetingId === m.id));
    $('trendChart').innerHTML = statsDashboard(entries, recorded, $('trendChart').clientWidth);
  }

  /* ---------- إحصائيات الصفحة الرئيسية: حلقة + مؤشرات + منحنى + آخر اجتماع + الصفوف (عرض فقط، نفس البيانات) ---------- */
  function statsDashboard(entries, recorded, boxW) {
    const rows = [...recorded].sort((x, y) => x.date.localeCompare(y.date)).map(m => {
      const es = entries.filter(e => e.meetingId === m.id), t = tally(es);
      return t.rate === null ? null : { m, label: fmtDate(m.date).slice(0, 5), value: t.rate, p: t.p, a: t.a, x: es.filter(e => e.status === 'excused').length };
    }).filter(Boolean);
    if (!rows.length) return '<div class="empty-hint">لا توجد اجتماعات مسجل حضورها بعد. بعد أول تسجيل حضور تظهر هنا الإحصائيات.</div>';
    const pts = rows.slice(-8), n = pts.length, last = pts[n - 1], prev = n > 1 ? pts[n - 2] : null;
    const all = tally(entries), avg = Math.round(pts.reduce((z, p) => z + p.value, 0) / n);
    const best = pts.reduce((z, p) => (p.value > z.value ? p : z), pts[0]);
    const delta = prev ? last.value - prev.value : null;
    const deltaHtml = delta === null ? '<span class="ts-delta flat">أول اجتماع</span>' : `<span class="ts-delta ${delta > 0 ? 'up' : delta < 0 ? 'down' : 'flat'}">${delta > 0 ? '▲' : delta < 0 ? '▼' : '='} ${Math.abs(delta)} نقطة عن السابق</span>`;
    const R = 42, C = 2 * Math.PI * R;
    const ring = `<div class="ts-ring"><svg viewBox="0 0 100 100" role="img" aria-label="نسبة الحضور العامة ${all.rate}%"><circle class="ts-ring-bg" cx="50" cy="50" r="${R}"/><circle class="ts-ring-fg" cx="50" cy="50" r="${R}" pathLength="100" style="--v:${all.rate || 0}"/></svg><div class="ts-ring-txt"><strong data-count="${all.rate || 0}" data-suffix="%">${all.rate || 0}%</strong><small>الحضور العام</small></div></div>`;
    const kpi = (label, val, sub, i) => `<div class="ts-kpi" style="--i:${i}"><small>${label}</small><strong data-count="${val}" data-suffix="%">${val}%</strong>${sub}</div>`;
    const kpis = `<div class="ts-kpis">${kpi('آخر اجتماع', last.value, deltaHtml, 0)}${kpi('متوسط آخر ' + n + (n === 1 ? ' اجتماع' : ' اجتماعات'), avg, '<span class="ts-sub">متوسط النسب</span>', 1)}${kpi('أعلى حضور', best.value, `<span class="ts-sub">${esc(best.label)}</span>`, 2)}</div>`;
    // المنحنى
    const W = Math.max(300, Math.min(760, Math.round(boxW) || 320)), H = Math.round(Math.min(240, Math.max(180, W * 0.5))), L = 12, Rr = 30, T = 26, B = 28;
    const step = n > 1 ? (W - L - Rr) / (n - 1) : 0, X = i => (n > 1 ? W - Rr - i * step : W / 2), Y = v => T + (100 - v) / 100 * (H - T - B);
    const grid = [0, 25, 50, 75, 100].map(v => `<line class="g" x1="${L}" x2="${W - Rr}" y1="${Y(v)}" y2="${Y(v)}"/><text class="ax" x="${W - 2}" y="${Y(v) + 3}" text-anchor="end">${v}%</text>`).join('');
    const sm = pts.map((p, i) => [X(i), Y(p.value)]);
    let d = ''; sm.forEach((q, i) => { if (!i) d = `M${q[0].toFixed(1)} ${q[1].toFixed(1)}`; else { const p0 = sm[i - 1], cx = (p0[0] + q[0]) / 2; d += ` C${cx.toFixed(1)} ${p0[1].toFixed(1)} ${cx.toFixed(1)} ${q[1].toFixed(1)} ${q[0].toFixed(1)} ${q[1].toFixed(1)}`; } });
    const area = n > 1 ? `${d} L${sm[n - 1][0].toFixed(1)} ${Y(0)} L${sm[0][0].toFixed(1)} ${Y(0)} Z` : '';
    const dots = pts.map((p, i) => `<g class="ts-pt${i === n - 1 ? ' now' : ''}" style="--i:${i}"><circle class="ring" cx="${X(i).toFixed(1)}" cy="${Y(p.value).toFixed(1)}" r="9"/><circle class="d" cx="${X(i).toFixed(1)}" cy="${Y(p.value).toFixed(1)}" r="5"/><text class="v" x="${X(i).toFixed(1)}" y="${(Y(p.value) - 12).toFixed(1)}" text-anchor="middle">${p.value}%</text><text class="lb" x="${X(i).toFixed(1)}" y="${H - 8}" text-anchor="middle">${esc(p.label)}</text></g>`).join('');
    const summary = pts.map(p => `${p.label}: ${p.value}%`).join('، ');
    const chart = `<div class="ts-card"><h4>اتجاه نسبة الحضور</h4><svg class="ts-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="اتجاه نسبة الحضور. ${summary}"><defs><linearGradient id="tsFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#C9973A" stop-opacity=".38"/><stop offset="1" stop-color="#C9973A" stop-opacity="0"/></linearGradient></defs>${grid}${n > 1 ? `<path class="ts-area" d="${area}" fill="url(#tsFill)"/><path class="ts-line" d="${d}" pathLength="1"/>` : ''}${dots}</svg>${n === 1 ? '<p class="ts-note">اجتماع واحد مسجل حتى الآن، والمنحنى يظهر بعد تسجيل اجتماع ثاني.</p>' : ''}</div>`;
    // آخر اجتماع: شريط مجزأ
    const tot = last.p + last.a + last.x || 1, seg = (c, v, l) => `<div class="ts-seg ${c}" style="width:${(v / tot * 100).toFixed(1)}%" title="${l} ${v}"></div>`;
    const lastCard = `<div class="ts-card"><h4>آخر اجتماع <small>${esc(fmtDate(last.m.date))}</small></h4><div class="ts-stack" role="img" aria-label="حاضر ${last.p} غائب ${last.a} معتذر ${last.x}">${seg('p', last.p, 'حاضر')}${seg('a', last.a, 'غائب')}${seg('x', last.x, 'معتذر')}</div>
      <div class="ts-legend"><span class="p"><i></i>حاضر <b data-count="${last.p}">${last.p}</b></span><span class="a"><i></i>غائب <b data-count="${last.a}">${last.a}</b></span><span class="x"><i></i>معتذر <b data-count="${last.x}">${last.x}</b></span></div></div>`;
    // الصفوف
    const g = GRADES.map((gr, i) => { const t = tally(entries.filter(a => { const st = studentById(a.studentId); return st && st.grade === gr; })); return `<div class="ts-grade" style="--i:${i}"><div class="ts-grade-h"><strong>${gr}</strong><span>${t.rate === null ? '—' : t.rate + '%'}</span></div><div class="ts-track"><div class="ts-fill" style="width:${t.rate || 0}%"></div></div><small>${t.p} حضور · ${t.a} غياب</small></div>`; }).join('');
    const gradeCard = `<div class="ts-card"><h4>الحضور حسب الصف</h4>${g}</div>`;
    const totals = `<p class="ts-foot">الإجمالي منذ البداية: ${all.p} حضور و${all.a} غياب في ${recorded.length} اجتماع. النسبة = حاضر ÷ (حاضر + غائب)، والمعتذر لا يدخل في النسبة.</p>`;
    return `<div class="ts"><div class="ts-top">${ring}${kpis}</div>${chart}<div class="ts-two">${lastCard}${gradeCard}</div>${totals}</div>`;
  }
  function repInsights(entries, meetings, boxW) {
    const sorted = [...meetings].sort((x, y) => x.date.localeCompare(y.date));
    const pts = sorted.map(m => { const t = tally(entries.filter(e => e.meetingId === m.id)); return t.rate === null ? null : { m, rate: t.rate, t }; }).filter(Boolean);
    if (!pts.length) return '<div class="panel empty-hint">لا توجد اجتماعات مسجل حضورها في هذه الفترة. سجّل حضور اجتماع ليظهر التحليل هنا.</div>';
    const all = tally(entries), last = pts[pts.length - 1], prev = pts[pts.length - 2];
    const best = pts.reduce((a, b) => b.rate > a.rate ? b : a), worst = pts.reduce((a, b) => b.rate < a.rate ? b : a);
    const delta = prev ? last.rate - prev.rate : null;
    const avgAbs = Math.round(pts.reduce((z, p) => z + p.t.a, 0) / pts.length * 10) / 10;
    const dTxt = delta === null ? 'أول اجتماع في الفترة' : delta === 0 ? 'ثابت عن اللي قبله' : (delta > 0 ? '▲ ' : '▼ ') + Math.abs(delta) + ' نقطة عن اللي قبله';
    const dCls = delta === null || delta === 0 ? '' : delta > 0 ? 'up' : 'down';
    const kpis = [
      ['نسبة الحضور', all.rate === null ? 0 : all.rate, '%', 'الفترة كلها'],
      ['آخر اجتماع', last.rate, '%', dTxt, dCls],
      ['أفضل اجتماع', best.rate, '%', best.m.name + ' · ' + fmtDate(best.m.date).slice(0, 5)],
      ['متوسط الغياب', null, '', 'لكل اجتماع: ' + avgAbs, ''],
    ].map((k, i) => `<div class="rp-kpi ${k[4] || ''}" style="--i:${i}"><small>${esc(k[0])}</small><strong ${k[1] === null ? '' : `data-count="${k[1]}" data-suffix="${k[2]}"`}>${k[1] === null ? avgAbs : k[1] + k[2]}</strong><span>${esc(k[3])}</span></div>`).join('');
    /* الجمل التحليلية من البيانات الفعلية */
    const lines = [];
    if (delta !== null) lines.push(`<li class="${delta >= 0 ? 'good' : 'bad'}">آخر اجتماع («${esc(last.m.name)}») ${delta > 0 ? 'ارتفع فيه الحضور' : delta < 0 ? 'انخفض فيه الحضور' : 'ثبت فيه الحضور'} ${delta ? 'بمقدار ' + Math.abs(delta) + ' نقطة' : ''} مقارنة بالاجتماع السابق (${prev.rate}% ← ${last.rate}%).</li>`);
    if (pts.length > 2 && best !== worst) lines.push(`<li>أعلى حضور كان في «${esc(best.m.name)}» (${best.rate}%)، وأقله في «${esc(worst.m.name)}» (${worst.rate}%).</li>`);
    const g = GRADES.map(n => ({ n, t: tally(entries.filter(a => { const s = studentById(a.studentId); return s && s.grade === n; })) })).filter(x => x.t.rate !== null);
    if (g.length > 1) { const gb = g.reduce((a, b) => b.t.rate > a.t.rate ? b : a), gw = g.reduce((a, b) => b.t.rate < a.t.rate ? b : a); if (gb.t.rate !== gw.t.rate) lines.push(`<li>أعلى الصفوف حضورًا «${esc(gb.n)}» (${gb.t.rate}%) وأقلها «${esc(gw.n)}» (${gw.t.rate}%)، والفرق ${gb.t.rate - gw.t.rate} نقطة.</li>`); }
    /* من يتحسن ومن يتراجع: نقارن نصف الفترة الأول بالأخير */
    const order = new Map(pts.map((p, i) => [p.m.id, i])), half = Math.ceil(pts.length / 2);
    const movers = [];
    if (pts.length >= 4) db.students.forEach(s => {
      const own = entries.filter(a => a.studentId === s.id && order.has(a.meetingId) && (a.status === 'present' || a.status === 'absent'));
      const e1 = own.filter(a => order.get(a.meetingId) < half), e2 = own.filter(a => order.get(a.meetingId) >= half);
      if (e1.length < 2 || e2.length < 2) return;
      const r1 = tally(e1).rate, r2 = tally(e2).rate; movers.push({ s, r1, r2, d: r2 - r1 });
    });
    const up = movers.filter(x => x.d >= 20).sort((a, b) => b.d - a.d).slice(0, 4), down = movers.filter(x => x.d <= -20).sort((a, b) => a.d - b.d).slice(0, 4);
    const mv = (arr, cls, sym) => arr.length ? arr.map((x, i) => `<div class="rp-mv ${cls}" style="--i:${i}"><div><strong>${esc(x.s.name)}</strong><small>${esc(x.s.grade || '')}</small></div><span class="rp-mv-n">${x.r1}% ${sym} ${x.r2}%</span></div>`).join('') : '<div class="rp-none">لا أحد بتغيير واضح.</div>';
    if (down.length) lines.push(`<li class="bad">${down.length} من المخدومين حضورهم في تراجع واضح، وأكبرهم «${esc(down[0].s.name)}».</li>`);
    if (up.length) lines.push(`<li class="good">${up.length} من المخدومين حضورهم في تحسن واضح، وأكبرهم «${esc(up[0].s.name)}».</li>`);
    const moversHtml = pts.length >= 4 ? `<div class="rp-two"><div class="rp-card"><h4><span class="rp-ic up">▲</span> بيتحسنوا <small>مقارنة أول الفترة بآخرها</small></h4>${mv(up, 'up', '←')}</div><div class="rp-card"><h4><span class="rp-ic down">▼</span> بيتراجعوا <small>محتاجين افتقاد</small></h4>${mv(down, 'down', '←')}</div></div>` : '<p class="muted small rp-note">مقارنة التحسن والتراجع تظهر بعد تسجيل 4 اجتماعات على الأقل في الفترة.</p>';
    /* أعمدة الاجتماعات */
    const bars = pts.slice(-8).map((p, i) => `<div class="rp-col" style="--i:${i}"><b>${p.rate}%</b><div class="rp-col-t"><div class="rp-col-f ${p === worst ? 'low' : p === best ? 'high' : ''}" style="height:${Math.max(4, p.rate)}%"></div></div><small>${esc(fmtDate(p.m.date).slice(0, 5))}</small></div>`).join('');
    return `<div class="rp-kpis">${kpis}</div>
      <div class="rp-card rp-says"><h4>ملخص سريع <small>محسوب من البيانات</small></h4><ul>${lines.join('') || '<li>لا توجد مقارنات كافية بعد.</li>'}</ul></div>
      <div class="rp-card"><h4>المقارنة بين الاجتماعات <small>الأخضر الأفضل والأحمر الأضعف</small></h4><div class="rp-cols">${bars}</div></div>
      ${moversHtml}`;
  }
  function extraReports() {
    const { meetings, entries } = reportData();
    $('reportTrend').innerHTML = trendSvg(meetingPoints(entries, meetings).slice(-12), $('reportTrend').clientWidth);
    $('reportGradeCompare').innerHTML = gradeBars(entries);
    const box = $('repInsights'); if (box) box.innerHTML = repInsights(entries, meetings);
    /* قائمة المتابعة المختصرة بدل كل المخدومين */
    const gsel = $('reportGrade').value;
    const rows = db.students.filter(s => s.active !== false && (!gsel || s.grade === gsel)).map(s => ({ s, t: tally(entries.filter(a => a.studentId === s.id)) })).filter(r => r.t.c > 0).sort((a, b) => a.t.rate - b.t.rate || b.t.a - a.t.a).slice(0, 6);
    $('studentReportList').innerHTML = (rows.length ? rows.map((r, i) => `<div class="report-row rp-low" style="--i:${i}"><div class="report-row-main"><strong>${esc(r.s.name)}</strong><small>${esc(r.s.grade)} · ${r.t.p} حضور · ${r.t.a} غياب</small><div class="rate-track"><div class="rate-fill" style="width:${r.t.rate}%"></div></div></div><div class="rate-number">${r.t.rate}%</div></div>`).join('') : '<div class="empty-hint">لا توجد بيانات لعرضها.</div>')
      + '<button type="button" class="primary-btn rp-go" id="repGoReg">عرض صفحة الانتظام ومن يحتاج افتقاد</button>';
    const b = $('repGoReg'); if (b) b.addEventListener('click', () => window.go('regularity'));
  }

  /* ---------- PWA: تسجيل Service Worker + زر التثبيت ---------- */
  const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  window.ktIsStandalone = standalone;
  let deferred = null;
  function setInstallUi() {
    const can = !!deferred && !standalone();
    document.querySelectorAll('.install-trigger').forEach(b => { b.hidden = !can; });
    const h = $('installHint');
    if (standalone()) h.textContent = 'التطبيق يعمل الآن كتطبيق مثبّت.';
    else if (can) h.textContent = 'اضغط «تثبيت» لإضافة التطبيق إلى شاشتك الرئيسية.';
    else if (location.protocol === 'file:') h.textContent = 'التثبيت لا يعمل عند فتح الملف مباشرة. شغّل الموقع عبر HTTPS أو localhost، ثم من قائمة Chrome (⋮) اختر «تثبيت التطبيق» أو «إضافة إلى الشاشة الرئيسية».';
    else h.textContent = 'إن لم يظهر زر التثبيت: من قائمة المتصفح (⋮) اختر «تثبيت التطبيق» أو «إضافة إلى الشاشة الرئيسية». يختلف ذلك حسب المتصفح والإصدار.';
  }
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferred = e; setInstallUi(); });
  window.addEventListener('appinstalled', () => { deferred = null; setInstallUi(); });
  document.querySelectorAll('.install-trigger').forEach(b => b.addEventListener('click', async () => {
    if (!deferred) return;
    const d = deferred; deferred = null; setInstallUi();
    try { d.prompt(); await d.userChoice; } catch (e) { /* تجاهل */ }
  }));
  setInstallUi();
  const secure = location.protocol === 'https:' || ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  if ('serviceWorker' in navigator && secure) {
    window.addEventListener('load', () => {
      /* تسجيل عامل الخدمة بعد ما الصفحة تهدى: التثبيت المسبق بينزّل ملفات التطبيق كلها،
         ولو بدأ مع تحميل الصفحة بياخد من سرعة النت على الموبايل البطيء. التأخير ثانيتين بس،
         والعمل بدون نت بيفضل زي ما هو (التثبيت بيحصل في الخلفية). */
      const go = () => navigator.serviceWorker.register('service-worker.js').catch(() => { /* لا يؤثر على الاستخدام العادي */ });
      if (window.requestIdleCallback) requestIdleCallback(go, { timeout: 3000 });
      else setTimeout(go, 2000);
      /* فحص التحديث عند الرجوع للتطبيق: المتصفح بيفحص نسخة جديدة وقت التنقل بس،
         والتاب اللي بيرجع من الخلفية (زي سامسونج إنترنت) ما بيتنقّلش، فكان بيفضل على
         النسخة القديمة للأبد. الفحص ده بيخلّي أحدث نسخة توصل أول ما يرجع. */
      const checkUpdate = () => {
        try {
          if (!navigator.serviceWorker.getRegistration) return;
          navigator.serviceWorker.getRegistration().then(r => { if (r && r.update) r.update().catch(() => { }); }).catch(() => { });
        } catch (_) { }
      };
      /* النسخة الجديدة بتوصل للسوّارة فورًا (skipWaiting + claim)، لكن الصفحة المفتوحة بتفضل
         شغالة بالكود القديم اللي في الذاكرة. من غير شريط يقول له، المستخدم على تطبيق مثبت ممكن
         يفضل على نسخة قديمة أيام. بنقول له ونخليه هو اللي يحدّث — مش reload مفاجئ، لأن الشاشة
         اللي قدامه ممكن تكون تسجيل حضور أو مسح كارنيه. */
      let hadController = !!navigator.serviceWorker.controller;
      const showNewVersion = () => {
        if (document.getElementById('ktNewVersion')) return;
        const bar = document.createElement('div');
        bar.id = 'ktNewVersion';
        bar.setAttribute('role', 'status');
        bar.style.cssText = 'position:fixed;left:12px;right:12px;bottom:calc(78px + env(safe-area-inset-bottom,0px));z-index:9999;background:#12304f;color:#fff;border-radius:14px;padding:12px 14px;display:flex;gap:10px;align-items:center;justify-content:space-between;box-shadow:0 8px 24px rgba(0,0,0,.28);font:600 14px/1.4 system-ui,sans-serif';
        const txt = document.createElement('span');
        txt.textContent = 'نسخة جديدة من التطبيق جاهزة.';
        const btn = document.createElement('button');
        btn.type = 'button'; btn.textContent = 'تحديث الآن';
        btn.style.cssText = 'background:#f5b83d;color:#12304f;border:0;border-radius:10px;padding:8px 14px;font:700 14px system-ui,sans-serif';
        btn.addEventListener('click', () => { try { location.reload(); } catch (_) { } });
        bar.appendChild(txt); bar.appendChild(btn);
        (document.body || document.documentElement).appendChild(bar);
      };
      if (navigator.serviceWorker.addEventListener) {
        navigator.serviceWorker.addEventListener('controllerchange', () => {
          if (!hadController) { hadController = true; return; }
          showNewVersion();
        });
      }
      /* «أنا على أي نسخة؟» بيتقرأ من الصفحة نفسها: اللي بيفتح عند المستخدم هو الكود اللي في
         الجهاز، وده اللي بيهم لو كان قديم. */
      const paintVersion = () => {
        const el = document.getElementById('appVersionText');
        if (!el) return;
        const meta = document.querySelector('meta[name="kt-version"]');
        el.textContent = (meta && meta.content) || 'غير معروف';
      };
      paintVersion();
      const checkBtn = document.getElementById('appVersionCheck');
      if (checkBtn) checkBtn.addEventListener('click', () => {
        paintVersion();
        let said = false;
        const say = m => { if (said) return; said = true; try { if (window.toast) window.toast(m); } catch (_) { } };
        try {
          navigator.serviceWorker.getRegistration().then(r => {
            if (!r || !r.update) { say('المتصفح مش بيدعم فحص التحديث هنا.'); return; }
            r.update().catch(() => { });
          }).catch(() => { });
        } catch (_) { }
        setTimeout(() => { say('لو فيه نسخة أحدث هيظهر شريط «نسخة جديدة جاهزة» فوق.'); }, 1800);
      });
      document.addEventListener('visibilitychange', () => { if (!document.hidden) checkUpdate(); });
      window.addEventListener('pageshow', e => { if (e && e.persisted) checkUpdate(); });
      window.addEventListener('online', checkUpdate);
      setTimeout(checkUpdate, 6000);
    });
  }

  let rz; window.addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(() => { safe(extraDashboard); safe(extraReports); }, 200); });

  /* أول رسم */
  safe(extraDashboard); safe(extraReports);
})();


