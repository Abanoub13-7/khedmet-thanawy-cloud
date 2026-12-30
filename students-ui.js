/* خدمة ثانوي — صفحة المخدومين (v2)
   عرض فقط: لا يغيّر بيانات ولا يحفظ شيئًا في قاعدة البيانات. يقرأ من KTData.state ومن خدمات الحضور والميلاد والتواصل الموجودة.
   - app.js يحسب قائمة المخدومين المفلترة (filteredStudents) ثم يمرّرها إلى KTStudentsUI.render.
   - الفلاتر السريعة (extraOk) تدخل في نفس القائمة، فيصدّر زر Excel نفس ما يظهر على الشاشة.
   - تفضيلات العرض فقط (بطاقات/جدول، الترتيب، التجميع، الفلتر السريع) تُحفظ في localStorage باسم kt-students-ui. */
(function (root) {
  'use strict';
  const $ = id => document.getElementById(id);
  const D = () => root.KTData.state;
  /* الشاشة دي بتتعرض للخادم كمان، والخادم ما بيضيفش مخدومين ولا بيستورد. الحالة الفاضية
     كانت بتقول له «استورد من الإعدادات» وهو مش قادر، فالرسالة بقت على حسب الدور. */
  const isAdmin = () => !!(root.KTRole && root.KTRole.isAdmin && root.KTRole.isAdmin());
  const EMPTY_SERVANT = 'لسه مفيش مخدومين مسندوين ليك — كلّم أمين الخدمة يسنّد لك صفوفك';
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const reduced = () => !!(root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const GRADES = ['أولى ثانوي', 'تانية ثانوي', 'تالتة ثانوي'];
  const PKEY = 'kt-students-ui';
  const RING = 131.95;                       /* محيط الدائرة نصف قطرها 21 */
  const BDAY_SOON = 14;
  const QUICK = [['', 'الكل'], ['follow', 'يحتاج افتقاد'], ['good', 'منتظمون'], ['bday', 'عيد ميلاد قريب'], ['nowa', 'بدون واتساب'], ['untouched', 'لم يُتواصل معه']];
  const HIST_LBL = { present: 'حاضر', absent: 'غائب', excused: 'معتذر', unrecorded: 'غير مسجَّل' };

  const P = { view: 'cards', sort: 'name', group: false, quick: '' };
  let _saved = {}; try { _saved = JSON.parse(localStorage.getItem(PKEY) || '{}') || {}; Object.assign(P, _saved); } catch (e) { /* تفضيلات تالفة: نتجاهلها */ }
  if (!['cards', 'table'].includes(P.view)) P.view = 'cards';
  if (!['name', 'pct-asc', 'pct-desc', 'bday', 'new'].includes(P.sort)) P.sort = 'name';
  if (!QUICK.some(q => q[0] === P.quick)) P.quick = '';
  /* التجميع حسب الصف افتراضيًا للأمين؛ الخادم يشوف صفوفه بس فالتجميع عنده تكرار بلا فايدة. */
  P.group = ('group' in _saved) ? !!P.group : isAdmin();
  const savePrefs = () => { try { localStorage.setItem(PKEY, JSON.stringify(P)); } catch (e) { /* تخزين غير متاح */ } };

  const S = { shown: new Set(), ignoreQuick: false, built: false, kv: {}, lastMode: '' };

  /* ---------- بيانات مساعدة (تُحسب مرة لكل رسم) ---------- */
  let _c = null;
  function ctx() {
    if (_c) return _c;
    const st = D(); const c = { reg: new Map(), sent: new Map(), today: '', info: new Map() };
    try { c.today = root.KTBirthday.todayLocal(); } catch (e) { c.today = ''; }
    try { root.KTMeeting.regularity(st, { mode: 'last', n: 8 }).allRows.forEach(r => c.reg.set(r.student.id, r)); } catch (e) { /* بلا اجتماعات */ }
    try { c.sent = root.KTOutreach.lastSentMap(st.outreach || []); } catch (e) { /* بلا سجل تواصل */ }
    _c = c; Promise.resolve().then(() => { _c = null; });
    return c;
  }
  function phoneOf(s) { return String(s.whatsappNumber || s.contactNumber || s.phone || '').trim(); }
  function info(s) {
    const c = ctx(); let i = c.info.get(s.id); if (i) return i;
    const row = c.reg.get(s.id);
    i = { row: row || null, cat: row ? row.category : 'nodata', pct: row && row.pct != null ? row.pct : null, hist: row ? row.history : [], bd: null, ageNow: null, sent: c.sent.get(s.id) || '', phone: phoneOf(s), wa: null, waUrl: '', tel: '' };
    try {
      const cl = root.KTBirthday.classify(s.birthDate, c.today);
      if (cl.kind === 'iso') { const n = root.KTBirthday.nextOccurrence(cl, c.today); if (n) i.bd = { days: n.daysUntil, age: n.age, date: n.date, iso: cl.iso }; i.ageNow = root.KTBirthday.currentAge(cl, c.today); }
      else if (cl.kind === 'legacy' || cl.kind === 'invalid') i.bdReview = true;
    } catch (e) { /* بلا تاريخ */ }
    try {
      i.wa = root.KTContacts.channelStatus(s);
      const num = s.whatsappNumber || '';
      if (i.wa && i.wa.channel === 'wa' && i.wa.status === 'valid') i.waUrl = root.KTContacts.waUrl(num, '');
      const p = root.KTContacts.parsePhone(i.phone); if (p && p.ok && p.kind === 'mobile') i.tel = 'tel:+' + p.international;
    } catch (e) { /* بلا أرقام صالحة */ }
    c.info.set(s.id, i); return i;
  }
  const isFollow = i => i.cat === 'follow' || i.cat === 'irregular';
  function quickOk(key, s, i) {
    switch (key) {
      case 'follow': return isFollow(i);
      case 'good': return i.cat === 'perfect' || i.cat === 'regular';
      case 'bday': return !!i.bd && i.bd.days <= BDAY_SOON;
      case 'nowa': return !(i.wa && i.wa.channel === 'wa' && i.wa.status === 'valid');
      case 'untouched': return !i.sent;
      default: return true;
    }
  }
  function extraOk(s) { if (S.ignoreQuick || !P.quick) return true; return quickOk(P.quick, s, info(s)); }

  /* ---------- نصوص ---------- */
  const ar = n => String(n);   /* أرقام لاتينية كباقي التطبيق */
  function daysText(d) { return d === 0 ? 'النهاردة' : d === 1 ? 'بكرة' : d === 2 ? 'بعد يومين' : d <= 10 ? 'بعد ' + ar(d) + ' أيام' : 'بعد ' + ar(d) + ' يومًا'; }
  function dmy(iso) { try { return root.KTBirthday.dmy(iso); } catch (e) { return iso; } }
  function dm(iso) { try { return root.KTBirthday.dayMonthAr(iso) || ''; } catch (e) { return ''; } }
  function sentText(i) { return i.sent ? 'آخر تواصل ' + ar(dmy((x => isNaN(x) ? String(i.sent).slice(0, 10) : (d=>d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0'))(x))(new Date(i.sent)))) : 'لم يتم التواصل بعد'; }
  function bdText(i) {
    if (i.bd) { const soon = i.bd.days <= BDAY_SOON; return soon ? 'عيد ميلاد ' + daysText(i.bd.days) + ' · يكمل ' + ar(i.bd.age) + ' سنة' : 'عيد الميلاد ' + dm(i.bd.date) + (i.ageNow != null ? ' · ' + ar(i.ageNow) + ' سنة' : ''); }
    return i.bdReview ? 'تاريخ الميلاد يحتاج مراجعة' : 'لم يُسجَّل تاريخ الميلاد';
  }
  const catLabel = c => (root.KTMeeting && root.KTMeeting.CATEGORIES && root.KTMeeting.CATEGORIES[c]) || 'لا توجد بيانات';
  const initial = s => esc((String(s.name || '').trim().split(/\s+/)[0] || '؟').slice(0, 1));
  const avInner = s => s.photo && /^data:image\//.test(s.photo) ? '<img alt="" src="' + esc(s.photo) + '">' : initial(s);
  /* الصورة بتتفتح بالضغط بس لو فيه صورة فعلاً: المدير عنده الصورة في السجل، والخادم بيعرف
     الأسماء من kt_pull وبيجيب الصورة عند الضغط. اللي مش ليه صورة مالوش أي حاجة شكلها قابل للضغط. */
  const canView = s => !!(s.photo && /^data:image\//.test(s.photo))
    || !!(root.KTDB && typeof root.KTDB.hasPhoto === 'function' && root.KTDB.hasPhoto(s.id));
  const photoAttrs = s => canView(s)
    ? ' data-photo-open="' + esc(s.id) + '" role="button" tabindex="0" aria-label="عرض صورة ' + esc(KTText.name(s)) + '"'
    : '';
  const gClass = s => s.gender === 'ولد' ? 'boy' : s.gender === 'بنت' ? 'girl' : '';
  const ico = (id, cls) => '<svg class="ico ' + (cls || 'ico-sm') + '" aria-hidden="true" focusable="false"><use href="#' + id + '"/></svg>';

  /* ---------- مكوّنات ---------- */
  function dots(i) {
    if (!i.hist.length) return '<span class="sd-nodots">لا توجد اجتماعات محتسبة بعد</span>';
    return '<span class="sd-dots" role="img" aria-label="آخر ' + ar(i.hist.length) + ' اجتماعات">' + i.hist.slice(-8).map((h, k) => '<i class="d-' + h.status + '" style="--k:' + k + '" title="' + esc((h.date || '') + ' · ' + (HIST_LBL[h.status] || '')) + '"></i>').join('') + '</span>';
  }
  function ring(s, i, anim) {
    const off = i.pct == null ? RING : RING * (1 - i.pct / 100); const none = !i.pct;
    return '<span class="sd-ring' + (anim ? ' go' : '') + '"><svg viewBox="0 0 48 48" aria-hidden="true"><circle class="trk" cx="24" cy="24" r="21"/><circle class="arc" cx="24" cy="24" r="21" style="stroke-dasharray:' + RING + ';stroke-dashoffset:' + off.toFixed(1) + (none ? ';opacity:0' : '') + '"/></svg><span class="sd-av ' + gClass(s) + (s.photo ? ' has-photo' : '') + (canView(s) ? ' tappable' : '') + '"' + photoAttrs(s) + '>' + avInner(s) + '</span></span>';
  }
  function chips(s) {
    return '<span class="chip navy">' + esc(s.grade || 'بلا صف') + '</span>'
      + (s.active === false ? '<span class="chip orange">غير نشط</span>' : '');
  }
  function actions(s, i) {
    return '<div class="sd-actions">'
      + '<button type="button" class="sd-btn main" data-act="profile" data-id="' + esc(s.id) + '">' + ico('i-qr') + '<span>الملف و QR</span></button>'
      + '<button type="button" class="sd-btn admin-only" data-act="edit" data-id="' + esc(s.id) + '">' + ico('i-edit') + '<span>تعديل</span></button>'
      + (i.waUrl ? '<a class="sd-btn icon wa" href="' + esc(i.waUrl) + '" target="_blank" rel="noopener" aria-label="فتح محادثة واتساب مع ' + esc(KTText.name(s)) + '">' + ico('i-wa') + '</a>' : '')
      + (i.tel ? '<a class="sd-btn icon" href="' + esc(i.tel) + '" aria-label="اتصال بـ ' + esc(KTText.name(s)) + '">' + ico('i-phone') + '</a>' : '')
      + '</div>';
  }
  /* الكارت المصغّر: الصورة أو الحرف، الاسم، الصف، الانتظام، وزرّان — الباقي في الملف.
     للخادم مفيش صورة أصلًا (السيرفر بيشيلها)، فالحرف هو الحالة الوحيدة اللي هيشوفها، وبيترسم
     بنفس الثقل البصري اللي الصورة بتاخده عند الأمين. */
  function card(s, n, fresh) {
    const i = info(s); const pct = i.pct == null ? '—' : Math.round(i.pct);
    const nm = esc(KTText.name(s));
    const contact = i.waUrl
      ? '<a class="sd-btn icon wa" href="' + esc(i.waUrl) + '" target="_blank" rel="noopener" aria-label="فتح محادثة واتساب مع ' + nm + '">' + ico('i-wa') + '</a>'
      : (i.tel ? '<a class="sd-btn icon" href="' + esc(i.tel) + '" aria-label="اتصال بـ ' + nm + '">' + ico('i-phone') + '</a>' : '');
    return '<article class="sd-card t-' + i.cat + (s.active === false ? ' inactive' : '') + (fresh ? ' sd-new' : '') + '" role="listitem" data-id="' + esc(s.id) + '" style="--i:' + n + '">'
      + '<div class="sd-top">' + ring(s, i, fresh)
      + '<div class="sd-who"><strong>' + nm + '</strong>' + (KTText.badName(s) ? '<span class="chip orange">اسم غير صالح</span>' : '')
      + '<div class="sd-chips">' + chips(s) + '</div>'
      + (i.phone ? '<small class="sd-tel" dir="ltr">' + esc(i.phone) + '</small>' : '') + '</div>'
      /* مخدوم بلا سجل حضور: «— انتظام» بتتقرا كرقم ضايع. الكلمة بتقول الحقيقة. */
      + '<div class="sd-pctbox"><b' + (i.pct == null ? ' class="none"' : '') + '>' + pct + (i.pct == null ? '' : '<i>%</i>') + '</b><small>' + (i.pct == null ? 'لا سجل' : 'انتظام') + '</small></div></div>'
      + '<div class="sd-actions"><button type="button" class="sd-btn main" data-act="profile" data-id="' + esc(s.id) + '">' + ico('i-qr') + '<span>الملف و QR</span></button>' + contact + '</div>'
      + '</article>';
  }
  function trow(s, n, fresh) {
    const i = info(s); const pct = i.pct == null ? null : Math.round(i.pct);
    return '<tr class="sd-row t-' + i.cat + (s.active === false ? ' inactive' : '') + (fresh ? ' sd-new' : '') + '" tabindex="0" data-act="profile" data-id="' + esc(s.id) + '" style="--i:' + n + '">'
      + '<th scope="row"><div class="sd-nm"><span class="sd-av sm ' + gClass(s) + (s.photo ? ' has-photo' : '') + (canView(s) ? ' tappable' : '') + '"' + photoAttrs(s) + '>' + avInner(s) + '</span><strong>' + esc(KTText.name(s)) + '</strong>' + (KTText.badName(s) ? '<span class="chip orange">اسم غير صالح</span>' : '') + '</div></th>'
      + '<td>' + esc(s.grade || '—') + (s.education ? '<small>' + esc(s.education) + '</small>' : '') + '</td>'
      + '<td><div class="sd-mini"><span class="sd-minibar"><i style="width:' + (pct == null ? 0 : pct) + '%"></i></span><b>' + (pct == null ? '—' : pct + '%') + '</b></div></td>'
      + '<td><span class="sd-badge">' + esc(catLabel(i.cat)) + '</span></td>'
      + '<td dir="ltr" class="sd-num">' + esc(i.phone || '—') + '</td>'
      + '<td class="' + (i.bd && i.bd.days <= BDAY_SOON ? 'hot' : '') + '">' + (i.bd ? esc(dm(i.bd.date)) + (i.bd.days <= BDAY_SOON ? '<small>' + esc(daysText(i.bd.days)) + '</small>' : '') : '—') + '</td>'
      + '<td class="sd-acts">' + (i.waUrl ? '<a class="sd-btn icon wa" href="' + esc(i.waUrl) + '" target="_blank" rel="noopener" aria-label="واتساب ' + esc(KTText.name(s)) + '">' + ico('i-wa') + '</a>' : '') + '<button type="button" class="sd-btn icon admin-only" data-act="edit" data-id="' + esc(s.id) + '" aria-label="تعديل ' + esc(KTText.name(s)) + '">' + ico('i-edit') + '</button></td></tr>';
  }
  function groupsOf(arr) {
    const m = new Map(); arr.forEach(s => { const k = s.grade || 'بلا صف'; if (!m.has(k)) m.set(k, []); m.get(k).push(s); });
    return [...m.entries()].sort((a, b) => { const x = GRADES.indexOf(a[0]), y = GRADES.indexOf(b[0]); return (x < 0 ? 9 : x) - (y < 0 ? 9 : y); });
  }
  function avgPct(list) {
    let p = 0, a = 0; list.forEach(s => { const r = info(s).row; if (r && r.analyzed) { p += r.present; a += r.analyzed; } });
    return a ? Math.round(p / a * 100) : null;
  }
  function sortList(arr) {
    const nm = (a, b) => KTText.name(a).localeCompare(KTText.name(b), 'ar');
    const by = {
      name: nm,
      'pct-asc': (a, b) => { const x = info(a).pct, y = info(b).pct; return (x == null ? 1e9 : x) - (y == null ? 1e9 : y) || nm(a, b); },
      'pct-desc': (a, b) => { const x = info(a).pct, y = info(b).pct; return (y == null ? -1 : y) - (x == null ? -1 : x) || nm(a, b); },
      bday: (a, b) => { const x = info(a).bd, y = info(b).bd; return (x ? x.days : 1e9) - (y ? y.days : 1e9) || nm(a, b); },
      new: (a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')) || nm(a, b)
    };
    return arr.slice().sort(by[P.sort] || nm);
  }

  /* ---------- أرقام متحركة ---------- */
  function countTo(el, to, suffix) {
    suffix = suffix || '';
    const fmt = v => (v == null ? '—' : ar(v) + suffix);
    if (to == null || reduced()) { el.textContent = fmt(to); el.dataset.v = to == null ? '' : to; return; }
    const from = el.dataset.v === '' || el.dataset.v == null ? 0 : +el.dataset.v;
    el.dataset.v = to; if (from === to) { el.textContent = fmt(to); return; }
    const t0 = performance.now(), dur = 800;
    cancelAnimationFrame(el._raf);
    const step = now => { const p = Math.max(0, Math.min(1, (now - t0) / dur)), e = 1 - Math.pow(1 - p, 3); el.textContent = fmt(Math.round(from + (to - from) * e)); if (p < 1) el._raf = requestAnimationFrame(step); };
    el._raf = requestAnimationFrame(step);
    clearTimeout(el._to); el._to = setTimeout(() => { cancelAnimationFrame(el._raf); el.textContent = fmt(to); }, dur + 250);
  }

  /* ---------- هيكل ثابت ---------- */
  function build() {
    if (S.built) return; S.built = true;
    $('sdKpis').innerHTML = [
      ['all', 'i-cap', 'المخدومون النشطون', ''],
      ['avg', 'i-percent', 'متوسط الانتظام', ''],
      ['follow', 'i-alert', 'يحتاجون افتقاد', 'follow'],
      ['bday', 'i-gift', 'أعياد ميلاد قريبة', 'bday']
    ].map((k, n) => '<' + (k[3] ? 'button type="button"' : 'div') + ' class="sd-kpi k-' + k[0] + '" style="--i:' + n + '"' + (k[3] ? ' data-quick="' + k[3] + '" aria-label="' + k[2] + ': تصفية القائمة"' : '') + '><span class="sd-kico">' + ico(k[1], 'ico') + '</span><strong data-k="' + k[0] + '">0</strong><small>' + k[2] + '</small>' + (k[0] === 'avg' ? '<span class="sd-kbar"><i></i></span>' : '') + '</' + (k[3] ? 'button' : 'div') + '>').join('');
    $('sdTabs').innerHTML = '<span class="sd-ind" aria-hidden="true"></span>' + [['', 'الكل'], ...GRADES.map(g => [g, g.replace(' ثانوي', '')])].map(g => '<button type="button" role="tab" data-grade="' + esc(g[0]) + '"><span>' + esc(g[1]) + '</span><b></b></button>').join('');
    $('sdTabs').addEventListener('click', e => { const b = e.target.closest('[data-grade]'); if (!b) return; $('gradeFilter').value = b.dataset.grade; root.renderStudents(); });
    $('sdQuick').innerHTML = QUICK.map(q => '<button type="button" data-quick="' + q[0] + '"><span>' + q[1] + '</span><b></b></button>').join('');
    document.addEventListener('click', e => {
      const q = e.target.closest('#sdQuick [data-quick],#sdKpis [data-quick],#sdFollowChip'); if (!q) return;
      P.quick = (P.quick === q.dataset.quick && q.dataset.quick) ? '' : q.dataset.quick; savePrefs(); root.renderStudents();
      if (q.closest('#sdKpis')) $('sdQuick').scrollIntoView({ block: 'nearest', behavior: reduced() ? 'auto' : 'smooth' });
    });
    $('sdSort').value = P.sort; $('sdSort').addEventListener('change', e => { P.sort = e.target.value; savePrefs(); S.shown = new Set(); root.renderStudents(); });
    $('sdGroupBtn').addEventListener('click', () => { P.group = !P.group; savePrefs(); S.shown = new Set(); root.renderStudents(); });
    $('sdViewCards').addEventListener('click', () => { P.view = 'cards'; savePrefs(); root.renderStudents(); });
    $('sdViewTable').addEventListener('click', () => { P.view = 'table'; savePrefs(); root.renderStudents(); });
    $('sdClearSearch').addEventListener('click', () => { const i = $('studentSearch'); i.value = ''; i.dispatchEvent(new Event('input')); i.focus(); });
    const list = $('studentsList');
    list.addEventListener('click', e => {
      const a = e.target.closest('a'); if (a) return;                           /* روابط واتساب/اتصال تعمل كما هي */
      const b = e.target.closest('[data-act]'); const art = e.target.closest('.sd-card');
      const act = b ? b.dataset.act : (art ? 'profile' : ''); const id = b ? b.dataset.id : (art ? art.dataset.id : '');
      if (act === 'edit' && id) { e.stopPropagation(); root.openStudentForm(id); }
      else if (act === 'profile' && id) { if (root.KTQR) root.KTQR.openProfile(id); else root.openDetails(id); }
      const sb = e.target.closest('[data-sort]');
      if (sb) { const k = sb.dataset.sort; P.sort = k === 'pct' ? (P.sort === 'pct-asc' ? 'pct-desc' : 'pct-asc') : k; $('sdSort').value = P.sort; savePrefs(); S.shown = new Set(); root.renderStudents(); }
      const rs = e.target.closest('[data-reset]'); if (rs) $('clearFiltersBtn').click();
      const ad = e.target.closest('[data-add]'); if (ad) $('addStudentBtn').click();
    });
    list.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('tr.sd-row')) { e.preventDefault(); const id = e.target.dataset.id; if (root.KTQR) root.KTQR.openProfile(id); else root.openDetails(id); } });
    /* عند مغادرة الصفحة وعودتها، يعاد تشغيل حركة الدخول */
    const v = $('studentsView');
    if (root.ResizeObserver) new ResizeObserver(() => placeIndicator()).observe($('sdTabs'));
    new MutationObserver(() => { if (!v.classList.contains('active')) { S.shown = new Set(); S.kv = {}; } }).observe(v, { attributes: true, attributeFilter: ['class'] });
  }

  /* ---------- الرسم ---------- */
  function placeIndicator() {
    const t = $('sdTabs'), a = t.querySelector('[aria-selected="true"]'), ind = t.querySelector('.sd-ind'); if (!a || !ind) return;
    if (!a.offsetWidth) return; const first = !ind.style.width; if (first) ind.style.transition = 'none';
    ind.style.width = a.offsetWidth + 'px'; ind.style.transform = 'translateX(' + a.offsetLeft + 'px)';
    if (first) { void ind.offsetWidth; ind.style.transition = ''; }
  }
  function render(arr) {
    build();
    const st = D(); const all = st.students || [];
    const active = all.filter(s => s.active !== false);
    const mode = P.view + '|' + P.group + '|' + P.sort;
    if (mode !== S.lastMode) { S.shown = new Set(); S.lastMode = mode; }
    const firstPaint = S.shown.size === 0;

    /* العنوان الفرعي + لوحة الأرقام */
    $('sdSub').textContent = all.length ? ar(active.length) + ' مخدوم نشط في ' + ar(new Set(active.map(s => s.grade)).size) + ' صفوف' : (isAdmin() ? 'ابدأ بإضافة أول مخدوم أو استورد قائمة من Excel من الإعدادات' : EMPTY_SERVANT);
    const k = { all: active.length, avg: avgPct(active), follow: active.filter(s => isFollow(info(s))).length, bday: active.filter(s => { const b = info(s).bd; return b && b.days <= BDAY_SOON; }).length };
    $('sdKpis').querySelectorAll('[data-k]').forEach(el => { const key = el.dataset.k; countTo(el, k[key], key === 'avg' ? '%' : ''); });
    const bar = $('sdKpis').querySelector('.sd-kbar i'); if (bar) bar.style.width = (k.avg == null ? 0 : k.avg) + '%';
    $('sdKpis').querySelectorAll('[data-quick]').forEach(b => b.classList.toggle('on', P.quick === b.dataset.quick));

    /* تبويبات الصف */
    const cur = $('gradeFilter').value;
    $('sdTabs').querySelectorAll('[data-grade]').forEach(b => {
      const g = b.dataset.grade; const n = g ? active.filter(s => s.grade === g).length : active.length;
      b.setAttribute('aria-selected', String(g === cur)); b.classList.toggle('on', g === cur); b.querySelector('b').textContent = ar(n);
    });
    placeIndicator();

    /* الفلاتر السريعة وعدّاداتها: على نتائج الفلاتر الأخرى بدون الفلتر السريع نفسه */
    S.ignoreQuick = true; let base = []; try { base = root.filteredStudents(); } finally { S.ignoreQuick = false; }
    /* شريحة الصف العلوي: نفس فلتر «يحتاج افتقاد» اللي في اللوحة، بنفس العدّاد */
    const fc = $('sdFollowChip');
    if (fc) { fc.classList.toggle('on', P.quick === 'follow'); fc.setAttribute('aria-pressed', String(P.quick === 'follow')); const b = fc.querySelector('b'); if (b) b.textContent = ar(base.filter(s => quickOk('follow', s, info(s))).length); }
    $('sdQuick').querySelectorAll('[data-quick]').forEach(b => {
      const q = b.dataset.quick; const n = q ? base.filter(s => quickOk(q, s, info(s))).length : base.length;
      b.classList.toggle('on', P.quick === q); b.setAttribute('aria-pressed', String(P.quick === q)); b.querySelector('b').textContent = ar(n);
    });

    /* أزرار التحكم */
    $('sdSort').value = P.sort;
    $('sdGroupBtn').setAttribute('aria-pressed', String(P.group)); $('sdGroupBtn').classList.toggle('on', P.group);
    $('sdViewCards').setAttribute('aria-pressed', String(P.view === 'cards')); $('sdViewTable').setAttribute('aria-pressed', String(P.view === 'table'));
    $('sdClearSearch').hidden = !$('studentSearch').value;
    const adv = ($('genderFilter').value ? 1 : 0) + ($('educationFilter').value ? 1 : 0) + ($('statusFilter').value !== 'active' ? 1 : 0);
    const ac = $('sdAdvCount'); ac.hidden = !adv; ac.textContent = ar(adv);
    const filtered = !!($('studentSearch').value || cur || adv || P.quick);
    $('clearFiltersBtn').hidden = !filtered;
    $('studentsCount').textContent = 'عرض ' + ar(arr.length) + ' من ' + ar(all.length) + ' مخدوم';

    /* القائمة */
    const list = $('studentsList'); list.dataset.view = P.view;
    const sorted = sortList(arr);
    if (!sorted.length) {
      list.innerHTML = all.length
        ? '<div class="sd-empty"><span class="sd-eico">' + ico('i-search', 'ico') + '</span><h3>لا توجد نتائج مطابقة</h3><p>جرّب كلمة بحث أخرى أو شيل بعض الفلاتر.</p><button type="button" class="secondary-btn" data-reset>مسح الفلاتر</button></div>'
        : (isAdmin()
          ? '<div class="sd-empty"><span class="sd-eico">' + ico('i-cap', 'ico') + '</span><h3>لسه مفيش مخدومين</h3><p>أضف أول مخدوم، أو استورد قائمة كاملة من ملف Excel من الإعدادات.</p><button type="button" class="primary-btn admin-only" data-add>إضافة مخدوم</button></div>'
          : '<div class="sd-empty"><span class="sd-eico">' + ico('i-cap', 'ico') + '</span><h3>لسه مفيش مخدومين مسندوين ليك</h3><p>كلّم أمين الخدمة يسنّد لك صفوفك.</p></div>');
      S.shown = new Set(); return;
    }
    let n = 0; const next = new Set();
    const one = (s) => { const fresh = firstPaint || !S.shown.has(s.id); next.add(s.id); const idx = fresh ? Math.min(n++, 14) : 0; return P.view === 'table' ? trow(s, idx, fresh) : card(s, idx, fresh); };
    const THEAD = '<thead><tr><th scope="col"><button type="button" data-sort="name">الاسم</button></th><th scope="col">الصف</th><th scope="col"><button type="button" data-sort="pct">الانتظام</button></th><th scope="col">الحالة</th><th scope="col">الموبايل</th><th scope="col"><button type="button" data-sort="bday">الميلاد</button></th><th scope="col"><span class="vh">إجراءات</span></th></tr></thead>';
    let html = '';
    if (P.group) {
      groupsOf(sorted).forEach(([g, items]) => {
        const a = avgPct(items);
        const gh = '<div class="sd-gh"><h3>' + esc(g) + '</h3><span>' + ar(items.length) + ' مخدوم' + (a != null ? ' · انتظام <bdi dir="ltr">' + ar(a) + '%</bdi>' : '') + '</span></div>';
        html += P.view === 'table' ? '<div class="sd-grp">' + gh + '<div class="sd-tablewrap"><table class="sd-table">' + THEAD + '<tbody>' + items.map(one).join('') + '</tbody></table></div></div>' : '<section class="sd-grp">' + gh + '<div class="sd-grid">' + items.map(one).join('') + '</div></section>';
      });
    } else html = P.view === 'table' ? '<div class="sd-tablewrap"><table class="sd-table">' + THEAD + '<tbody>' + sorted.map(one).join('') + '</tbody></table></div>' : '<div class="sd-grid">' + sorted.map(one).join('') + '</div>';
    list.innerHTML = html; S.shown = next;
  }
  function reset() { P.quick = ''; savePrefs(); }

  root.KTStudentsUI = { render, extraOk, reset, _prefs: P };
  root.addEventListener('resize', () => { try { placeIndicator(); } catch (e) { /* لا شيء */ } });
  try { const v = $('studentsView'); if (v && v.classList.contains('active') && root.renderStudents) root.renderStudents(); } catch (e) { /* يُرسم عند أول دخول */ }
})(window);

