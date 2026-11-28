/* خدمة ثانوي — التقويم القبطي (coptic-calendar.js)
 * منطق فقط، بدون واجهة: تحويل ميلادي ↔ قبطي، حساب عيد القيامة (الحساب الأرثوذكسي/الجولياني)، الأصوام والأعياد الثابتة والمتحركة، والمناسبات الخاصة.
 * الثابت يُحسب بالتاريخ القبطي، والمتحرك من عيد القيامة. لا يغيّر أي بيانات. */
(function (root) {
  'use strict';
  const MONTHS = ['توت', 'بابه', 'هاتور', 'كيهك', 'طوبة', 'أمشير', 'برمهات', 'برمودة', 'بشنس', 'بؤونة', 'أبيب', 'مسرى', 'النسيء'];
  const WEEKDAYS = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
  const G_MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
  const COPTIC_EPOCH = 1825030;   // اليوم الجولياني (JDN) لـ 1 توت 1 ش
  const pad = n => String(n).padStart(2, '0');
  const iso = (y, m, d) => y + '-' + pad(m) + '-' + pad(d);
  const parse = s => { const p = String(s).split('-').map(Number); return { y: p[0], m: p[1], d: p[2] }; };
  function toJdn(y, m, d) { const a = Math.floor((14 - m) / 12), yy = y + 4800 - a, mm = m + 12 * a - 3; return d + Math.floor((153 * mm + 2) / 5) + 365 * yy + Math.floor(yy / 4) - Math.floor(yy / 100) + Math.floor(yy / 400) - 32045; }
  function fromJdn(j) { const a = j + 32044, b = Math.floor((4 * a + 3) / 146097), c = a - Math.floor(146097 * b / 4), d = Math.floor((4 * c + 3) / 1461), e = c - Math.floor(1461 * d / 4), m = Math.floor((5 * e + 2) / 153); return { y: 100 * b + d - 4800 + Math.floor(m / 10), m: m + 3 - 12 * Math.floor(m / 10), d: e - Math.floor((153 * m + 2) / 5) + 1 }; }
  const jdnOf = s => { const p = parse(s); return toJdn(p.y, p.m, p.d); };
  const isoOf = j => { const g = fromJdn(j); return iso(g.y, g.m, g.d); };
  const addDays = (s, n) => isoOf(jdnOf(s) + n);
  const weekday = s => (jdnOf(s) + 1) % 7;       // 0 = الأحد
  const diffDays = (a, b) => jdnOf(b) - jdnOf(a);
  function rawCoptic(s) {
    const c = jdnOf(s) - COPTIC_EPOCH, year = Math.floor((4 * c + 1463) / 1461), start = 365 * (year - 1) + Math.floor(year / 4), doy = c - start;
    const month = Math.floor(doy / 30) + 1; return { year, month, day: doy - 30 * (month - 1) + 1, monthName: MONTHS[month - 1] };
  }
  /* التاريخ القبطي كما تعتمده الكنيسة: في السنة القبطية التي تلي السنة الكبيسة (رأس السنة 12 سبتمبر) تبقى أعياد هاتور إلى أمشير على تواريخها الميلادية الثابتة
     (الميلاد 7 يناير، الغطاس 19 يناير...). eff() هو التاريخ المستخدم لمطابقة تلك الأعياد والأصوام فقط، أما العرض فيبقى الحسابي. يطابق جدول الكنيسة المنشور (صوم الميلاد 25 نوفمبر إلى 6 يناير). */
  const toCoptic = rawCoptic;   // للعرض: التاريخ القبطي الحسابي (يطابق تسميات الجدول المنشور)
  function eff(s) { const r = rawCoptic(s); if (r.year % 4 === 0 && r.month >= 3 && r.month <= 6) { const n = rawCoptic(addDays(s, 1)); return { year: n.year, month: n.month, day: n.day, monthName: n.monthName, shifted: true }; } return r; }
  const copticJdn = (year, m, d) => COPTIC_EPOCH + 365 * (year - 1) + Math.floor(year / 4) + 30 * (m - 1) + d - 1;
  /* عيد القيامة (أرثوذكسي/قبطي): حساب جولياني ثم +13 يوم للميلادي (صحيح بين 1900 و2099) */
  function easter(y) {
    const a = y % 4, b = y % 7, c = y % 19, d = (19 * c + 15) % 30, e = (2 * a + 4 * b - d + 34) % 7, t = d + e + 114, jm = Math.floor(t / 31), jd = (t % 31) + 1;
    return addDays(iso(y, jm, jd), 13);
  }
  const arNum = n => String(n).replace(/\d/g, d => '٠١٢٣٤٥٦٧٨٩'[d]);
  function copticText(s, withWeekday) { const c = toCoptic(s); return (withWeekday ? WEEKDAYS[weekday(s)] + ' ' : '') + arNum(c.day) + ' ' + c.monthName + ' ' + arNum(c.year) + ' ش'; }
  function gregText(s, withWeekday) { const p = parse(s); return (withWeekday ? WEEKDAYS[weekday(s)] + ' ' : '') + arNum(p.d) + ' ' + G_MONTHS[p.m - 1] + ' ' + arNum(p.y); }

  /* ---------- المناسبات ---------- */
  const GREET_FEAST = 'كل سنة وانت طيب يا {اسم المخدوم}، بمناسبة {المناسبة}. ربنا يفرّح قلبك ويبارك حياتك ويحفظك.';
  const GREET_FAST = 'صوم مبارك يا {اسم المخدوم}، بداية {المناسبة}. ربنا يقوّيك ويقبل صومك وصلواتك.';
  const GREET_EASTER = 'المسيح قام! بالحقيقة قام يا {اسم المخدوم}. كل سنة وانت طيب، ربنا يفرّح قلبك بقيامته المجيدة.';
  const FIXED_FEASTS = [
    [1, 1, 'عيد النيروز (رأس السنة القبطية)', 'minor'], [1, 17, 'عيد الصليب المجيد', 'minor'], [7, 10, 'عيد ظهور الصليب', 'minor'],
    [4, 29, 'عيد الميلاد المجيد', 'major'], [5, 6, 'عيد الختان', 'lord'], [5, 11, 'عيد الغطاس المجيد', 'major'], [5, 13, 'عرس قانا الجليل', 'lord'], [5, 21, 'نياحة السيدة العذراء', 'minor'],
    [6, 8, 'عيد دخول المسيح الهيكل', 'lord'], [7, 29, 'عيد البشارة', 'major'], [9, 24, 'عيد دخول المسيح أرض مصر', 'lord'], [11, 5, 'عيد الرسل', 'minor'], [12, 13, 'عيد التجلي', 'lord'], [12, 16, 'عيد صعود جسد العذراء', 'minor'],
    [10, 3, 'عيد نياحة الأنبا إبرام أسقف الفيوم (شفيع الكنيسة)', 'church'], [4, 1, 'بداية شهر كيهك', 'month'], [3, 12, 'عيد رئيس الملائكة ميخائيل', 'angel']
  ];
  function build(year) {
    const out = [], push = o => out.push(Object.assign({ greeting: o.type === 'fast' ? GREET_FAST : GREET_FEAST }, o));
    const E = easter(year), plus = n => addDays(E, n);
    const y0 = iso(year, 1, 1), y1 = iso(year, 12, 31), inY = s => s >= y0 && s <= y1;
    /* ثابتة: نمر على أيام السنة ونطابق اليوم القبطي */
    const fixedStarts = {};
    for (let j = jdnOf(y0); j <= jdnOf(y1); j++) {
      const s = isoOf(j), c = eff(s);
      FIXED_FEASTS.forEach(f => { if (c.month === f[0] && c.day === f[1]) push({ type: 'feast', kind: f[3], name: f[2], start: s, end: s }); });
      if (c.month === 3 && c.day === 16) fixedStarts.nat = s; if (c.month === 4 && c.day === 28) fixedStarts.natEnd = s;
      if (c.month === 12 && c.day === 1) fixedStarts.vir = s; if (c.month === 12 && c.day === 15) fixedStarts.virEnd = s;
      if (c.month === 11 && c.day === 4) fixedStarts.apoEnd = s;
      if (c.month === 4 && c.day === 29) fixedStarts.natFeast = s; if (c.month === 5 && c.day === 11) fixedStarts.epiFeast = s;
    }
    /* صوم الميلاد: من 16 هاتور إلى 28 كيهك. قد يبدأ في السنة السابقة، فنحسبه من السنة السابقة أيضًا */
    const natStart = (() => { const p = iso(year - 1, 11, 1); for (let j = jdnOf(p); j < jdnOf(p) + 60; j++) { const s = isoOf(j), c = eff(s); if (c.month === 3 && c.day === 16) return s; } return null; })();
    if (natStart) { const e = addDays(natStart, 42); if (inY(e) || inY(natStart)) push({ type: 'fast', kind: 'season', name: 'صوم الميلاد المجيد', start: natStart, end: e, total: 43, topic: 'صوم الميلاد' }); }
    if (fixedStarts.nat && fixedStarts.nat > iso(year, 6, 30)) push({ type: 'fast', kind: 'season', name: 'صوم الميلاد المجيد', start: fixedStarts.nat, end: addDays(fixedStarts.nat, 42), total: 43, topic: 'صوم الميلاد' });
    if (fixedStarts.vir) push({ type: 'fast', kind: 'season', name: 'صوم السيدة العذراء', start: fixedStarts.vir, end: fixedStarts.virEnd, total: 15, topic: 'صوم العذراء' });
    /* برامون عيد الميلاد والغطاس: يوم، ويصير يومين لو العيد أحد وثلاثة لو الاثنين */
    [['natFeast', 'برامون عيد الميلاد'], ['epiFeast', 'برامون الغطاس']].forEach(([k, nm]) => { const f = fixedStarts[k]; if (!f) return; const wd = weekday(f), extra = wd === 0 ? 1 : wd === 1 ? 2 : 0; push({ type: 'fast', kind: 'day', name: nm, start: addDays(f, -1 - extra), end: addDays(f, -1) }); });
    /* متحركة من القيامة */
    const lent = plus(-55);
    push({ type: 'fast', kind: 'season', name: 'صوم يونان (نينوى)', start: plus(-69), end: plus(-67), total: 3, topic: 'صوم يونان' });
    push({ type: 'feast', kind: 'minor', name: 'فصح يونان', start: plus(-66), end: plus(-66) });
    push({ type: 'fast', kind: 'season', name: 'الصوم الكبير', start: lent, end: plus(-1), total: 55, topic: 'الصوم الكبير' });
    push({ type: 'feast', kind: 'lord', name: 'سبت لعازر', start: plus(-8), end: plus(-8) });
    push({ type: 'feast', kind: 'major', name: 'أحد الشعانين', start: plus(-7), end: plus(-7) });
    push({ type: 'fast', kind: 'season', name: 'أسبوع الآلام', start: plus(-6), end: plus(-1), total: 6, topic: 'أسبوع الآلام' });
    push({ type: 'feast', kind: 'lord', name: 'خميس العهد', start: plus(-3), end: plus(-3) });
    push({ type: 'fast', kind: 'day', name: 'الجمعة العظيمة', start: plus(-2), end: plus(-2) });
    push({ type: 'feast', kind: 'major', name: 'عيد القيامة المجيد', start: E, end: E, greeting: GREET_EASTER });
    push({ type: 'feast', kind: 'lord', name: 'أحد توما', start: plus(7), end: plus(7) });
    push({ type: 'feast', kind: 'major', name: 'عيد الصعود', start: plus(39), end: plus(39) });
    push({ type: 'feast', kind: 'major', name: 'عيد العنصرة (حلول الروح القدس)', start: plus(49), end: plus(49) });
    if (fixedStarts.apoEnd) push({ type: 'fast', kind: 'season', name: 'صوم الرسل', start: plus(50), end: fixedStarts.apoEnd, total: diffDays(plus(50), fixedStarts.apoEnd) + 1, topic: 'صوم الرسل' });
    out.forEach(o => { if (!o.topic) o.topic = o.name; o.id = o.type + ':' + o.start + ':' + o.name; o.easter = E; });
    /* إزالة تكرار صوم الميلاد لو أُضيف مرتين */
    const seen = new Set(); return out.filter(o => { if (seen.has(o.id)) return false; seen.add(o.id); return true; }).sort((a, b) => a.start.localeCompare(b.start));
  }
  const cache = {}; const year = y => cache[y] || (cache[y] = build(y));
  function all(fromIso, toIso) { const a = parse(fromIso).y, b = parse(toIso).y, out = []; for (let y = a; y <= b; y++) year(y).forEach(o => { if (o.end >= fromIso && o.start <= toIso && !out.some(x => x.id === o.id)) out.push(o); }); return out.sort((x, y) => x.start.localeCompare(y.start)); }
  /* الصيام الأسبوعي: الأربعاء والجمعة، عدا الخمسين المقدسة وعيدَي الميلاد والغطاس لو وقعا فيهما */
  function weeklyFast(s) {
    const wd = weekday(s); if (wd !== 3 && wd !== 5) return false;
    const y = parse(s).y, E = easter(y); if (s >= E && s <= addDays(E, 49)) return false;
    const c = eff(s); if ((c.month === 4 && c.day === 29) || (c.month === 5 && c.day === 11)) return false;
    return true;
  }
  /* custom: [{id,name,date:'YYYY-MM-DD',yearly:boolean,note}] */
  function customFor(custom, fromIso, toIso) {
    const out = [], a = parse(fromIso).y, b = parse(toIso).y;
    (custom || []).forEach(c => { if (!c || !/^\d{4}-\d{2}-\d{2}$/.test(c.date || '')) return; const p = parse(c.date); for (let y = c.yearly ? a : p.y; y <= (c.yearly ? b : p.y); y++) { const s = iso(y, p.m, p.d); if (s >= fromIso && s <= toIso) out.push({ id: 'custom:' + c.id + ':' + s, type: 'custom', kind: 'custom', name: c.name, start: s, end: s, topic: c.name, greeting: GREET_FEAST, note: c.note || '' }); } });
    return out;
  }
  function between(fromIso, toIso, custom) { return all(fromIso, toIso).concat(customFor(custom, fromIso, toIso)).sort((x, y) => x.start.localeCompare(y.start)); }
  function dayInfo(s, custom) {
    const list = between(s, s, custom), seasons = list.filter(o => o.type === 'fast' && (o.kind === 'season' || o.kind === 'day')), feasts = list.filter(o => o.type === 'feast'), cus = list.filter(o => o.type === 'custom');
    return { date: s, coptic: toCoptic(s), copticText: copticText(s, true), fasts: seasons, feasts, custom: cus, weekly: weeklyFast(s), fasting: seasons.length > 0 || weeklyFast(s), saints: saintsFor(s) };
  }
  /* تذكارات القديسين من saints-data.js (بالتاريخ القبطي المعتمد eff). الأنبا إبرام يتقدّم دايمًا. */
  /* رئيس الملائكة ميخائيل: تذكار يوم ١٢ في الشهور اللي اتأكدت في السنكسار (copticchurch.net): بابه وهاتور وكيهك وطوبة وأمشير وبرمهات وبؤونة وأبيب ومسرى. توت وبرمودة وبشنس مش مؤكدين في المصدر فمش مضافين. ١٢ هاتور عيد كبير (مدرج في الأعياد). */
  const MICHAEL_MONTHS = [2, 4, 5, 6, 7, 10, 11, 12], MICHAEL = 'رئيس الملائكة ميخائيل';
  const PATRON = /^(?:(?:القديس|الأنبا)\s+)?إبرام أسقف الفيوم/;
  function saintsFor(s) {
    const D = root.KTSaintsData; if (!D || !D.days) return { names: [], patron: false, count: 0 };
    const c = eff(s), list = (D.days[c.month + '-' + c.day] || []).slice(); const pi = list.findIndex(n => PATRON.test(n));
    if (pi > 0) list.unshift(list.splice(pi, 1)[0]);
    if (c.day === 12 && MICHAEL_MONTHS.indexOf(c.month) >= 0) list.push(MICHAEL);
    return { names: list, patron: pi >= 0, count: list.length, label: 'تذكار' };
  }
  const dayNumber = (o, s) => diffDays(o.start, s) + 1;
  /* ما يخص اجتماعًا في تاريخ معيّن: عيد في اليوم أو خلال 7 أيام بعده (أو قبله بيومين)، وصوم جارٍ أو يبدأ خلال 7 أيام */
  function nearMeeting(s, custom) {
    const res = [], list = between(addDays(s, -2), addDays(s, 7), custom);
    list.forEach(o => {
      if (o.type === 'fast' && o.kind === 'day' && o.name !== 'الجمعة العظيمة' ) { const d = diffDays(s, o.start); if (d >= 0) res.push({ occ: o, rel: d === 0 ? 'on' : 'soon', days: d, rank: 2 }); return; }
      if (o.type === 'fast') { if (o.start <= s && o.end >= s) res.push({ occ: o, rel: 'during', days: 0, day: dayNumber(o, s), rank: 1 }); else if (o.start > s) res.push({ occ: o, rel: 'soon', days: diffDays(s, o.start), rank: 3 }); return; }
      const d = diffDays(s, o.start); res.push({ occ: o, rel: d === 0 ? 'on' : d > 0 ? 'soon' : 'recent', days: d, rank: d === 0 ? 0 : d > 0 ? 2 + d / 100 : 4 });
    });
    return res.sort((a, b) => a.rank - b.rank).slice(0, 3);
  }
  root.KTCoptic = { MONTHS, WEEKDAYS, G_MONTHS, toCoptic, eff, copticText, gregText, copticJdn, easter, build: year, between, dayInfo, weeklyFast, nearMeeting, saintsFor, customFor, addDays, diffDays, weekday, jdnOf, isoOf, arNum, iso, parse, dayNumber, GREET_FEAST, GREET_FAST };
})(typeof window !== 'undefined' ? window : globalThis);

