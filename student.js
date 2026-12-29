/* خدمة ثانوي — صفحة الطالب (student.js)
   بتتفتح من كود الكارنيه (student.html#t=<الرمز>)، من غير تسجيل دخول.
   بتوصل للبيانات عن طريق دوال آمنة على السيرفر بترجع بيانات صاحب الرمز بس.
   الصفحة دي للطالب: بنخاطبه باسمه، من غير أي مصطلحات داخلية. */
(function () {
  'use strict';
  const rootEl = document.getElementById('stuRoot');
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const token = (/#t=([A-Za-z0-9_\-]{16,80})/.exec(location.hash || '') || [])[1] || '';

  /* أيقونات SVG مضمونة على أي جهاز (من غير ما نعتمد على خطوط الإيموجي) */
  const ic = p => '<svg class="sic" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">' + p + '</svg>';
  const IC = {
    sparkle: '<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"/>',
    exam: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
    church: '<path d="M12 2v4"/><path d="M10 4h4"/><path d="M4 22v-9l8-5 8 5v9"/><path d="M2 22h20"/><path d="M10 22v-4a2 2 0 0 1 4 0v4"/>',
    trophy: '<path d="M8 4h8v6a4 4 0 0 1-8 0z"/><path d="M8 6H5v2a3 3 0 0 0 3 3M16 6h3v2a3 3 0 0 1-3 3M12 14v4M9 20h6"/>',
    calendar: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
    thumbs: '<path d="M14 9V5a3 3 0 0 0-3-3l-4 9v11h11.28a2 2 0 0 0 2-1.7l1.38-9a2 2 0 0 0-2-2.3z"/><path d="M7 22H4a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2h3"/>',
    sprout: '<path d="M7 20h10"/><path d="M10 20c5.5-2.5.8-6.4 3-10"/><path d="M9.5 9.4c1.1.8 1.8 2.2 2.3 3.7-2 .4-3.5.4-4.8-.3-1.2-.6-2.3-1.9-3-4.2 2.8-.5 4.4 0 5.5.8z"/><path d="M14.1 6a7 7 0 0 0-1.1 4c1.9-.1 3.3-.6 4.3-1.4 1-1 1.6-2.3 1.7-4.6-2.7.1-4 1-4.9 2z"/>'
  };

  function fail(title, msg) {
    rootEl.innerHTML = `<div class="stu-err">
      <img class="stu-logo" src="assets/logo-khedmet-thanawy-sm.png" alt="">
      <h1>${esc(title)}</h1><p>${esc(msg)}</p></div>`;
  }

  if (!token) { fail('اللينك ده مش شغال', 'افتح الصفحة من مسح كود الكارنيه بتاعك. لو المشكلة مستمرة، كلم خادمك.'); return; }
  const cfg = window.KTCloudConfig;
  if (!cfg || !cfg.ok || !cfg.ok()) { fail('مشكلة في الإعداد', 'الصفحة لسه متظبطتش على السيرفر. كلم خادمك.'); return; }
  const sb = window.supabase.createClient(cfg.normalized().url, cfg.normalized().anonKey, { auth: { persistSession: false, autoRefreshToken: false } });

  async function call(name, args) {
    let r;
    try { r = await sb.rpc(name, args || {}); }
    catch (e) { throw new Error('network'); }
    if (r.error) { const m = String(r.error.message || ''); const code = /bad_token|busy|exam_closed|attempt_used|late|not_found|bad_input/.exec(m); throw new Error(code ? code[0] : 'server'); }
    if (r.data && r.data.error) throw new Error(String(r.data.error)); /* الرمز الغلط بيرجع كده (من غير exception) عشان عدّاد الحماية يتسجّل */
    return r.data;
  }

  /* ---------- تنسيقات ---------- */
  const MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
  function dateAr(iso) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || ''); if (!m) return '';
    return { d: String(+m[3]), mo: MONTHS[+m[2] - 1] || '' };
  }
  const STAT = { present: ['حاضر', 'ok'], absent: ['غائب', 'bad'], excused: ['بعذر', 'warn'] };
  function firstName(name) { return String(name || '').trim().split(/\s+/)[0] || ''; }
  function cheer(pct, name) {
    if (pct == null) return 'لسه مفيش حضور محسوب ليك يا ' + name + '. أول خطوة بتفرق!';
    if (pct >= 90) return 'ما شاء الله عليك يا ' + name + '! انتظامك مثال يتكرر. كمّل!';
    if (pct >= 75) return 'برافو يا ' + name + '! حضورك كويس جدًا، ولسه تقدر توصل للقمة.';
    if (pct >= 50) return 'حضورك متوسط يا ' + name + '. محاولة صغيرة كل أسبوع هتفرق كتير.';
    return 'وحشتنا يا ' + name + '! تعالى الاجتماع الجاي، هنستناك.';
  }
  function gradeMsg(pct, name) {
    if (pct >= 85) return 'ممتاز يا ' + name + '! نتيجة تفرح القلب.';
    if (pct >= 65) return 'برافو يا ' + name + '! نتيجة كويسة جدًا.';
    if (pct >= 50) return 'كويس يا ' + name + '. راجع الأسئلة والمرة الجاية هتبقى أحسن.';
    return 'متزعلش يا ' + name + '. المهم إنك حاولت، وربنا بيكافئ التعب.';
  }

  /* ---------- الصفحة الرئيسية ---------- */
  let HOME = null;
  let ACTIVE = null; /* null = السيرفر لسه من غير باتش 2.4.0 (بنرجع لاستكمال الجهاز بس) */
  async function load() {
    try { const r = await call('kt_exam_active', { p_token: token }); ACTIVE = Array.isArray(r && r.active) ? r.active : null; }
    catch (e) { ACTIVE = null; }
    try { HOME = await call('kt_student_home', { p_token: token }); }
    catch (e) {
      if (e.message === 'bad_token') return fail('اللينك ده مش شغال', 'يمكن الكارنيه اتجدّد أو اللينك اتكتب غلط. امسح الكود على الكارنيه تاني، ولو المشكلة مستمرة كلم خادمك.');
      if (e.message === 'busy') return fail('في ضغط على السيرفر', 'جرب تفتح الصفحة تاني بعد دقيقة.');
      /* عطل السيرفر مش انقطاع نت: قبل كده أي خطأ غير متطابق كان بيقول للمخدوم «اتأكد إن
         النت شغال»، فيروح يدوّر في المكان الغلط. الفصل بينهم على شكل الخطأ نفسه. */
      const netDown = (typeof navigator !== 'undefined' && navigator.onLine === false)
        || /failed to fetch|networkerror|load failed|fetch/i.test(String((e && (e.name || e.message)) || ''));
      if (netDown) return fail('مفيش اتصال', 'اتأكد إن النت شغال عندك وجرب تاني.');
      return fail('السيرفر مش قادر يرد دلوقتي', 'المشكلة عندنا مش عندك. جرّب تفتح الصفحة تاني بعد شوية، ولو فضلت كلم خادمك.');
    }
    renderHome();
  }

  /* «الجمعة ٢ يناير» من تاريخ ISO، ومن غير وقت لو مش مسجّل. */
  function whenAr(iso) {
    if (!iso) return '';
    const dt = dateAr(iso) || {};
    let wd = '';
    try { wd = ['الأحد', 'الاتنين', 'التلات', 'الأربع', 'الخميس', 'الجمعة', 'السبت'][new Date(iso + 'T00:00:00').getDay()] || ''; } catch (_) { }
    return [wd, dt.d, dt.mo].filter(Boolean).join(' ');
  }
  /* الوقت زي ما التطبيق بيقولو: 6:00 م مش 18:00 — بأرقام لاتينية زي باقي الصفحة. */
  function time12(t) {
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(t || '').trim());
    if (!m) return '';
    let h = +m[1]; const suffix = h >= 12 ? 'م' : 'ص';
    h = h % 12 || 12;
    return h + ':' + m[2] + ' ' + suffix;
  }

  function ring(pct) {
    const r = 44, c = 2 * Math.PI * r, off = pct == null ? c : c * (1 - Math.min(100, pct) / 100);
    const col = pct == null ? '#C6CEDA' : pct >= 75 ? '#2E8B57' : pct >= 50 ? '#E08A00' : '#C0392B';
    return `<div class="stu-ring"><svg width="104" height="104" viewBox="0 0 104 104">
      <circle cx="52" cy="52" r="${r}" fill="none" stroke="#EDF0F5" stroke-width="10"/>
      <circle cx="52" cy="52" r="${r}" fill="none" stroke="${col}" stroke-width="10" stroke-linecap="round" stroke-dasharray="${c.toFixed(1)}" stroke-dashoffset="${off.toFixed(1)}"/>
      </svg><div class="pct">${pct == null ? '—' : pct + '%'}<small>حضورك</small></div></div>`;
  }

  /* ميل بسيط للترويسة مع المؤشر: 6° على المحور الرأسي و5° على الأفقي، وبيترجع مكانه لما
     المؤشر يخرج. مفيش WebGL ولا مكتبة، ومفيش أي بايت بيتحمّل عشانه. */
  function tiltHero() {
    const el = rootEl.querySelector('.stu-hero');
    if (!el) return;
    const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const weak = (navigator.hardwareConcurrency || 4) <= 2 || (navigator.deviceMemory || 4) <= 2;
    if (reduce || weak) return;
    el.style.transition = 'transform .3s ease';
    el.addEventListener('pointermove', e => {
      const r = el.getBoundingClientRect();
      const dx = (e.clientX - (r.left + r.width / 2)) / r.width;
      const dy = (e.clientY - (r.top + r.height / 2)) / r.height;
      el.style.transform = 'perspective(900px) rotateX(' + (-dy * 5).toFixed(2) + 'deg) rotateY(' + (dx * 6).toFixed(2) + 'deg)';
    }, { passive: true });
    el.addEventListener('pointerleave', () => { el.style.transform = ''; });
  }

  /* ---------- الصفحة: النسخة المعتمدة في REQ-010 ---------- */
  /* عتبة «قرب يخلص»: 5 دقايق. اختيارنا وموثّق: أقل من كده الطالب مش هيلحق يبدأ ويخلّص،
     وأكتر منه التنبيه بيبقى ضجيج على امتحان لسه طويل. */
  const SOON_S = 300;
  /* حالة الامتحان بتتحدد من اللي السيرفر بيقوله فعلاً. محاولة شغالة عندها endsAt حقيقي
     فعدّادها حقيقي؛ امتحان مفتوح من غير وقت في الـpayload مكتوب عليه «متاح» بالتاريخ بس،
     من غير ساعة ولا عدّاد بيدّعي حاجة مش موجودة. */
  function examState(run, open, upcoming) {
    if (run && Number(run.endsAt) > Date.now()) {
      const left = Math.max(0, Math.round((Number(run.endsAt) - Date.now()) / 1000));
      return left <= SOON_S ? { k: 'closing', left } : { k: 'running', left };
    }
    if (open.length) return { k: 'open' };
    if (upcoming.length) return { k: 'soon' };
    return { k: 'none' };
  }
  const EX_LABEL = { running: ['شغال دلوقتي', 'live'], closing: ['قرب يخلص', 'hot'], open: ['متاح ليك', 'ok'], soon: ['هيبدأ قريب', 'warn'], none: ['مفيش امتحان', 'off'] };
  const EX_DOT = { running: 'live', closing: 'hot', open: 'ok', soon: 'warn', none: 'off' };
  function clockTxt(s) {
    s = Math.max(0, Math.round(s));
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
    const two = n => (n < 10 ? '0' + n : '' + n);
    return h ? h + ':' + two(m) + ':' + two(r) : two(m) + ':' + two(r);
  }
  /* سلسلة الحضور: آخر اجتماعات متتالية حاضر، من الأحدث لقدام. */
  function streakOf(rec) {
    let n = 0;
    for (const m of rec) { if (m.status === 'present') n++; else break; }
    return n;
  }
  /* هدف الحضور الجاي: أقل عدد حضور إضافي يوصّل لنسبة أعلى 5 نقاط. */
  function nextGoal(present, tot) {
    if (!tot) return null;
    const cur = Math.round(present / tot * 100);
    const target = Math.min(100, (Math.floor(cur / 5) + 1) * 5);
    for (let k = 1; k <= 200; k++) if (Math.round((present + k) / (tot + k) * 100) >= target) return { target, need: k };
    return null;
  }
  const CHEERS = [
    n => n + '، خطوة صغيرة كل أسبوع بتعمل فرق كبير. تعالى الاجتماع الجاي.',
    n => n + '، انتظامك بيكبر كل مرة بتحضر فيها. كمّل كده.',
    n => n + '، حضورك مش رقم في جدول — ده وقت بتقضيه مع اللي بتحبهم.',
    n => n + '، لو فاتك اجتماع، الجاي فرصة جديدة تبدأ منها.',
    n => n + '، خد وقتك في الامتحان وراجع إجاباتك قبل ما تسلّم.',
    n => n + '، كل اجتماع بيعرّفك على حد جديد. ابقى قابلني هناك.'
  ];
  function dayIndex() { return Math.floor((Date.now() - new Date(new Date().getFullYear(), 0, 0).getTime()) / 86400000); }

  function renderHome() {
    const d = HOME, a = d.attendance || {};
    const present = a.present || 0, absent = a.absent || 0, excused = a.excused || 0;
    const tot = present + absent + excused;
    const pct = tot ? Math.round(present / tot * 100) : null;
    const fn = firstName(d.name);
    const initial = (fn.slice(0, 1) || '؟');
    const rec = (a.recent || []).slice();
    const streak = streakOf(rec);
    const results = d.results || [];
    const best = results.reduce((b, r) => (!b || (r.score / (r.max || 1)) > (b.score / (b.max || 1)) ? r : b), null);
    const goal = nextGoal(present, tot);
    const photo = typeof d.photo === 'string' && /^data:image\//.test(d.photo) ? d.photo : '';
    const nx = d.next || null;
    const nxTime = nx ? time12(nx.startTime) : '';
    const nxWhen = nx ? [whenAr(nx.date), nxTime].filter(Boolean).join(' · ') : '';

    /* محاولة شغالة: من السيرفر لو عنده الباتش، وإلا من نسخة الجهاز */
    let run0 = runFind(), run = null, act = null;
    if (ACTIVE) {
      act = ACTIVE[0] || null;
      if (run0 && !ACTIVE.some(x => x.examId === run0.examId)) { runClear(run0.attemptId); run0 = null; }
      if (act) run = { title: act.title, examId: act.examId, endsAt: act.endsAt };
    } else {
      if (run0 && run0.examId && ((d.exams || []).some(x => x.id === run0.examId) || results.some(x => x.examId === run0.examId))) { runClear(run0.attemptId); run0 = null; }
      run = run0 && (Number(run0.endsAt) + GRACE_MS > Date.now()) ? run0 : null;
    }
    const open = (d.exams || []).filter(x => x.status === 'open');
    const upcoming = (d.exams || []).filter(x => x.status && x.status !== 'open');
    const st = examState(run, open, upcoming);
    const stLbl = EX_LABEL[st.k];

    /* المسار: آخر الاجتماعات محطات، والجاي محطة دهبية نابضة */
    const stations = rec.slice().reverse().map(m => {
      const dt = dateAr(m.date), s = STAT[m.status] || ['—', 'warn'];
      return `<li class="stn ${s[1]}"><i></i><b>${esc(s[0])}</b><span>${esc(dt.d || '')} ${esc(dt.mo || '')}</span></li>`;
    }).join('') + (nx ? `<li class="stn next"><i></i><b>الجاي</b><span>${esc(whenAr(nx.date))}</span></li>` : '');

    /* تقويم الشهر: أيامه وأسماء أيامه مولدة من التاريخ، مش مكتوبة بإيد */
    const today = new Date();
    const y = today.getFullYear(), mo = today.getMonth();
    const WD = ['أحد', 'اتنين', 'تلات', 'أربع', 'خميس', 'جمعة', 'سبت'];
    const first = new Date(y, mo, 1).getDay(), dim = new Date(y, mo + 1, 0).getDate();
    const byDate = {};
    rec.forEach(m => { if (m.date) byDate[m.date] = m.status; });
    if (nx) byDate[nx.date] = 'next';
    const pad = n => (n < 10 ? '0' + n : '' + n);
    const todayIso = y + '-' + pad(mo + 1) + '-' + pad(today.getDate());
    let cal = WD.map(w => `<span class="wd">${w}</span>`).join('');
    for (let i = 0; i < first; i++) cal += '<span class="dy blank"></span>';
    for (let day = 1; day <= dim; day++) {
      const iso = y + '-' + pad(mo + 1) + '-' + pad(day);
      const s = byDate[iso];
      cal += `<span class="dy${s ? ' ' + (s === 'next' ? 'next' : (STAT[s] || ['', 'warn'])[1]) : ''}${iso === todayIso ? ' today' : ''}">${day}</span>`;
    }
    const monthName = MONTHS[mo] + ' ' + y;

    const goalTxt = goal ? `لو حضرت ${goal.need} اجتماع كمان توصل ${goal.target}%` : 'أول اجتماع مسجّل يبدأ منه الحساب';
    const bar = (cls, label, n) => `<div class="stu-bar"><i class="${cls}"></i>${label}<span class="t"><u style="width:${tot ? Math.round(n / tot * 100) : 0}%"></u></span><b>${n}</b></div>`;

    rootEl.innerHTML = `
      <header class="stu-hero" id="top">
        <img class="stu-logo" src="assets/logo-khedmet-thanawy-sm.png" alt="">
        <div class="stu-hero-id">
          <div class="stu-av ${d.gender === 'ولد' ? 'boy' : d.gender === 'بنت' ? 'girl' : ''}"><b>${esc(initial)}</b>${photo ? `<img alt="" src="${esc(photo)}" onerror="this.remove()">` : ''}</div>
          <div class="stu-who">
            <div class="stu-hi">أهلاً يا ${esc(fn)} ${ic(IC.sparkle)}</div>
            <h1 class="stu-name">${esc(d.name)}</h1>
            <div class="stu-chips">${d.grade ? `<span class="stu-chip">${esc(d.grade)}</span>` : ''}${d.education && d.education !== 'عام' ? `<span class="stu-chip">تعليم ${esc(d.education)}</span>` : ''}<span class="stu-chip ex ${stLbl[1]}">${stLbl[0]}</span></div>
          </div>
        </div>
        ${nx ? `<div class="stu-next"><span class="ic">${ic(IC.calendar)}</span><span class="lbl">الاجتماع الجاي</span><b>${esc([nx.name, nxWhen].filter(Boolean).join(' · '))}</b></div>` : ''}
        <div class="stu-hero-num">
          <div class="stu-hero-ring">${ring(pct)}</div>
          <div class="stu-hero-txt">
            <strong>حضورك في الاجتماع</strong>
            <span>حاضر ${present} · غائب ${absent} · بعذر ${excused}<br>من ${tot} اجتماع مسجّل</span>
          </div>
        </div>
      </header>

      <section class="stu-card lift stu-idcard" id="idCard" tabindex="0" role="button" aria-label="كارنيه العضوية — دوس لتقلبه">
        <div class="flip">
          <div class="face front">
            <div class="medal"><b>${esc(initial)}</b>${photo ? `<img alt="" src="${esc(photo)}" onerror="this.remove()">` : ''}</div>
            <h2>${esc(d.name)}</h2>
            <p class="sub">${esc([d.grade, d.education && d.education !== 'عام' ? 'تعليم ' + d.education : ''].filter(Boolean).join(' · '))}</p>
            <span class="badge ${stLbl[1]}">${stLbl[0]}</span>
            <div class="nums">
              <div><b>${pct == null ? '—' : pct + '%'}</b><small>حضورك</small></div>
              <div><b>${present}</b><small>من ${tot}</small></div>
              <div><b>${streak}</b><small>ورا بعض</small></div>
            </div>
          </div>
          <div class="face back">
            <div class="row">${ic(IC.church)}<span>نسبة الحضور</span><b>${pct == null ? '—' : present + '/' + tot + ' · ' + pct + '%'}</b></div>
            <div class="row">${ic(IC.calendar)}<span>الاجتماع الجاي</span><b>${esc(nxWhen || 'مفيش')}</b></div>
            <div class="row">${ic(IC.sparkle)}<span>سلسلة الحضور</span><b>${streak}</b></div>
            <div class="row">${ic(IC.trophy)}<span>آخر نتيجة</span><b>${best ? esc(best.score + ' / ' + best.max) : '—'}</b></div>
            <div class="row">${ic(IC.exam)}<span>حالة الامتحان</span><b>${stLbl[0]}</b></div>
            <p class="priv">الكارنيه ده ليك انت بس — متشاركهوش مع حد.</p>
          </div>
        </div>
      </section>

      <section class="stu-card lift">
        <h2><span class="ic">${ic(IC.sparkle)}</span> رسالتك النهاردة</h2>
        <p class="stu-msg" id="stuMsg">${esc(CHEERS[dayIndex() % CHEERS.length](fn))}</p>
        <button type="button" class="stu-btn ghost" id="stuNewMsg">رسالة تانية</button>
      </section>

      ${nx ? `<section class="stu-card lift">
        <h2><span class="ic">${ic(IC.calendar)}</span> فاضل على الاجتماع الجاي</h2>
        <div class="stu-count" data-date="${esc(nx.date)}" data-time="${esc(nx.startTime || '')}">
          ${nxTime
        ? `<div class="cell"><b id="cdD">—</b><small>يوم</small></div><div class="cell"><b id="cdH">—</b><small>ساعة</small></div><div class="cell"><b id="cdM">—</b><small>دقيقة</small></div><div class="cell"><b id="cdS">—</b><small>ثانية</small></div>`
        : `<div class="cell wide"><b>${esc(whenAr(nx.date))}</b><small>${esc(nx.name || '')}</small></div>`}
        </div>
        <p class="hint">${nxTime ? 'العدّاد بيشتغل على وقت الاجتماع المسجّل.' : 'مفيش ساعة مسجّلة للاجتماع ده، فبنقولك اليوم بس — مفيش عدّاد بيدّعي حاجة مش موجودة.'}</p>
      </section>` : ''}

      <section class="stu-card lift" id="exams">
        <h2><span class="ic">${ic(IC.exam)}</span> امتحاناتك</h2>
        ${st.k === 'none' ? `<div class="stu-empty"><div class="env">${ic(IC.exam)}</div><p>مفيش امتحان متاح دلوقتي — هنعرفك هنا أول ما ينزل امتحان جديد</p></div>` : ''}
        ${st.k === 'open' ? open.map(x => `<div class="stu-exam"><h3>${esc(x.title)}</h3>
          <p>${x.durationMin ? esc(x.durationMin) + ' دقيقة' : ''}${x.count ? ' · ' + x.count + ' سؤال' : ''}</p>
          <button type="button" class="stu-btn gold" data-exam="${esc(x.id)}">افتح الامتحان</button></div>`).join('') : ''}
        ${st.k === 'running' || st.k === 'closing' ? `<div class="stu-exam"><h3>${esc(run.title)}</h3>
          <p>${st.k === 'closing' ? 'خد بالك، فاضل على قفل الامتحان ' + clockTxt(st.left) : 'الامتحان مفتوح، وفاضل على قفله ' + clockTxt(st.left)}</p>
          <button type="button" class="stu-btn gold" id="exResume">${st.k === 'closing' ? 'افتح بسرعة قبل ما يخلص' : 'افتح الامتحان'}</button></div>` : ''}
        ${st.k === 'soon' ? `<div class="stu-exam"><h3>${esc(upcoming[0].title || 'امتحان')}</h3><p>الامتحان هيفتح ${esc(whenAr(upcoming[0].opensOn || '') || 'قريب')}</p></div>` : ''}
      </section>

      ${stations ? `<section class="stu-card lift" id="journey">
        <h2><span class="ic">${ic(IC.church)}</span> رحلة اجتماعاتك</h2>
        <ul class="stu-rail">${stations}</ul>
        <div class="legend"><span class="ok">حاضر</span><span class="bad">غائب</span><span class="warn">بعذر</span><span class="next">الجاي</span></div>
      </section>` : ''}

      <section class="stu-card lift">
        <h2><span class="ic">${ic(IC.trophy)}</span> إنجازاتك</h2>
        <div class="stu-ach">
          <div><b>${streak}</b><small>حضور ورا بعض</small></div>
          <div><b>${best ? esc(best.score + '/' + best.max) : '—'}</b><small>أعلى نتيجة</small></div>
          <div><b>${pct == null ? '—' : pct + '%'}</b><small>نسبة الحضور</small></div>
        </div>
        <p class="hint">هدفك الجاي: ${esc(goalTxt)}</p>
        <div class="stu-bars">
          ${bar('ok', 'حاضر', present)}
          ${bar('bad', 'غائب', absent)}
          ${bar('warn', 'بعذر', excused)}
        </div>
        <div class="stu-cheer">${esc(cheer(pct, fn))}</div>
      </section>

      <section class="stu-card lift">
        <h2><span class="ic">${ic(IC.sparkle)}</span> تحدي الأسبوع</h2>
        <ul class="stu-todo">
          <li class="${streak >= 2 ? 'done' : ''}">${streak >= 2 ? 'تم' : 'لسه'} — سلسلة حضور من اجتماعين</li>
          <li class="${nx ? 'done' : ''}">${nx ? 'تم' : 'لسه'} — الاجتماع الجاي محدد</li>
          <li class="${results.length ? 'done' : ''}">${results.length ? 'تم' : 'لسه'} — سلّمت امتحان</li>
        </ul>
        <div class="stu-prog"><u style="width:${Math.round(([streak >= 2, !!nx, results.length > 0].filter(Boolean).length) / 3 * 100)}%"></u></div>
      </section>

      <section class="stu-card lift">
        <h2><span class="ic">${ic(IC.calendar)}</span> حضورك في ${esc(monthName)}</h2>
        <div class="stu-cal">${cal}</div>
      </section>

      ${results.length ? `<section class="stu-card lift" id="res">
        <h2><span class="ic">${ic(IC.trophy)}</span> نتايجك</h2>
        ${results.map(r => `<div class="stu-grade"><div class="t"><b>${esc(r.title)}</b><small>${esc(dateAr(r.at).d || '')} ${esc(dateAr(r.at).mo || '')}</small></div><span class="sc" dir="ltr">${r.score} / ${r.max}</span>${r.examId ? `<button type="button" class="stu-rv" data-review="${esc(r.examId)}">راجع إجاباتك</button>` : ''}</div>`).join('')}
      </section>` : ''}

      <nav class="stu-tabs">
        <a href="#top" class="on">صفحتي</a>
        <a href="#exams">امتحاناتي${st.k !== 'none' ? `<i class="dot ${EX_DOT[st.k]}"></i>` : ''}</a>
        <a href="#res">نتايجي</a>
        <a href="#journey">رحلتي</a>
      </nav>

      <p class="stu-foot"><b>خدمة ثانوي</b> · الصفحة دي مخصوصة ليك انت بس، متشاركهاش مع حد.</p>`;

    /* الحركة بعد أول رسم: مفيش حاجة مخفية قبل الكلاس */
    try { rootEl.classList.add('stu-anim'); requestAnimationFrame(() => requestAnimationFrame(() => rootEl.classList.add('stu-in'))); } catch (_) { }
    try { tiltHero(); } catch (_) { }

    /* الكارنيه بينقلب بالدوس أو بالكيبورد */
    const card = document.getElementById('idCard');
    if (card) {
      const flip = () => card.classList.toggle('flipped');
      card.addEventListener('click', () => flip());
      card.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); flip(); } });
    }
    /* رسالة تانية */
    let mi = 0;
    const mb = document.getElementById('stuNewMsg'), msg = document.getElementById('stuMsg');
    if (mb && msg) mb.addEventListener('click', () => { mi++; msg.textContent = CHEERS[(dayIndex() + mi) % CHEERS.length](fn); });

    /* عدّاد الاجتماع الجاي: بيشتغل بس لما فيه وقت مسجّل */
    const cd = rootEl.querySelector('.stu-count');
    if (cd && cd.getAttribute('data-time')) {
      const at = new Date(cd.getAttribute('data-date') + 'T' + cd.getAttribute('data-time') + ':00');
      const put = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
      const tickCd = () => {
        const left = Math.max(0, Math.round((at.getTime() - Date.now()) / 1000));
        put('cdD', Math.floor(left / 86400)); put('cdH', Math.floor((left % 86400) / 3600));
        put('cdM', Math.floor((left % 3600) / 60)); put('cdS', left % 60);
      };
      tickCd(); setInterval(tickCd, 1000);
    }

    /* بوابة الدخول: أول مرة بس، وبس لو الحركة مسموحة. مفيش حاجة بتختفي وراها لو الحركة
       معطلة أو الجهاز ضعيف، وفي كل الأحوال بتفتح لوحدها بعد 6 ثواني. */
    try {
    const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const weak = (navigator.hardwareConcurrency || 4) <= 2 || (navigator.deviceMemory || 4) <= 2;
    let seen = false; try { seen = localStorage.getItem('kt_gate_seen') === '1'; } catch (_) { }
    if (!reduce && !weak && !seen) {
      const g = document.createElement('div');
      g.className = 'stu-gate';
      g.innerHTML = `<div class="doors"><i></i><i></i></div><div class="gate-txt"><img src="assets/logo-khedmet-thanawy-sm.png" alt=""><b>أهلًا يا ${esc(fn)}</b><small>دوس في أي مكان</small></div>`;
      rootEl.appendChild(g);
      const open = () => {
        if (g.classList.contains('open')) return;
        g.classList.add('open');
        try { localStorage.setItem('kt_gate_seen', '1'); } catch (_) { }
        setTimeout(() => g.remove(), 900);
      };
      g.addEventListener('click', open);
      setTimeout(open, 6000);
    }
    } catch (_) { }

    const rb = document.getElementById('exResume');
    if (rb) rb.addEventListener('click', () => { if (ACTIVE && act) startExam(act.examId, rb); else resumeExam(run); });
    rootEl.querySelectorAll('[data-review]').forEach(b => b.addEventListener('click', () => openReview(b.getAttribute('data-review'))));
    /* بدء الامتحان خطوتين دايمًا: أول دوسة بتفتح تأكيد، والتانية هي اللي بتبدأ */
    rootEl.querySelectorAll('[data-exam]').forEach(b => b.addEventListener('click', () => {
      const id = b.getAttribute('data-exam');
      const box = b.closest('.stu-exam') || b.parentNode;
      if (box.querySelector('.stu-confirm')) return;
      const c = document.createElement('div');
      c.className = 'stu-confirm';
      c.innerHTML = `<p>الامتحان هيبدأ وقته من دلوقتي. متأكد؟</p><button type="button" class="stu-btn gold" data-go="1">ابدأ الامتحان دلوقتي</button><button type="button" class="stu-btn ghost" data-back="1">رجوع</button>`;
      box.appendChild(c);
      c.querySelector('[data-go]').addEventListener('click', () => startExam(id));
      c.querySelector('[data-back]').addEventListener('click', () => c.remove());
    }));
  }

  /* ---------- الامتحان ---------- */
  const EX = { exam: null, answers: {}, timer: 0, endsAt: 0, submitting: false, order: [], optOrder: {}, leaves: [], ep: null, hiddenAt: 0, busy: false, examId: '' };
  /* ---- حماية الامتحان (بتقلّل الغش، مش حماية مضمونة): منع النسخ، إخفاء الأسئلة عند الخروج، تسجيل الخروج، وخلط الترتيب بعد الرجوع ----
     الإجابات متخزنة دايمًا بترتيب السؤال/الاختيار الأصلي، فالتصحيح على السيرفر مش بيتأثر بالخلط. */
  const SHUFFLE_AT_START = false, GRACE_MS = 90000, RUNK = 'kt_exam_run_';
  const shuf = a => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); const t = a[i]; a[i] = a[j]; a[j] = t; } return a; };
  const isTf = q => q && q.type === 'tf';
  function makeOrder(qs, doShuffle) {
    const idx = qs.map((_, i) => i);
    if (!doShuffle) return { order: idx, optOrder: {} };
    const mc = shuf(idx.filter(i => !isTf(qs[i]))), tf = shuf(idx.filter(i => isTf(qs[i])));
    const oo = {}; qs.forEach((q, i) => { if (!isTf(q)) oo[i] = shuf((q.options || []).map((_, j) => j)); });
    return { order: mc.concat(tf), optOrder: oo };
  }
  function reshuffle() {
    const qs = EX.exam.questions || [], prev = EX.order.join();
    let o; for (let k = 0; k < 4; k++) { o = makeOrder(qs, true); if (qs.length < 2 || o.order.join() !== prev) break; }
    EX.order = o.order; EX.optOrder = o.optOrder;
  }
  function runSave() {
    if (!EX.exam) return;
    try { localStorage.setItem(RUNK + EX.exam.attemptId, JSON.stringify({ token, examId: EX.examId || '', attemptId: EX.exam.attemptId, title: EX.exam.title, durationMin: EX.exam.durationMin, questions: EX.exam.questions, endsAt: EX.endsAt, answers: EX.answers, order: EX.order, optOrder: EX.optOrder, leaves: EX.leaves, hiddenAt: EX.hiddenAt || 0 })); } catch (_) {}
  }
  /* حفظ الإجابات على السيرفر أثناء الحل (باتش 2.4.0): لو فشل بيجرّب تاني، ولو السيرفر من غير الباتش بيتجاهل */
  let saveT = 0, dirty = false, saveGone = false;
  function payloadNow() { return Object.assign({}, EX.answers, { _meta: { v: 1, n: EX.leaves.length, leaves: EX.leaves.slice(0, 50) } }); }
  function markDirty() { dirty = true; if (!saveT) saveT = setTimeout(flushSave, 1200); }
  async function flushSave() {
    clearTimeout(saveT); saveT = 0;
    if (!dirty || !EX.exam || EX.submitting || saveGone) return;
    dirty = false;
    try { await call('kt_exam_save', { p_token: token, p_attempt_id: EX.exam.attemptId, p_answers: payloadNow() }); }
    catch (e) { if (e.message === 'late' || e.message === 'attempt_used' || e.message === 'not_found') saveGone = true; else dirty = true; }
  }
  setInterval(() => { if (dirty) flushSave(); }, 15000);
  function runClear(id) { try { localStorage.removeItem(RUNK + id); } catch (_) {} }
  function runFind() {
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i); if (!k || k.indexOf(RUNK) !== 0) continue;
        const r = JSON.parse(localStorage.getItem(k) || 'null');
        if (r && r.token === token && r.attemptId && Array.isArray(r.questions)) return r;
      }
    } catch (_) {}
    return null;
  }
  function setCover(on) {
    let c = document.getElementById('exCover');
    if (on) {
      if (!c) { c = document.createElement('div'); c.id = 'exCover'; c.setAttribute('role', 'alert'); c.textContent = 'الامتحان مخفي لحد ما ترجع للصفحة'; document.body.appendChild(c); }
    } else if (c) c.remove();
  }
  function epStart() {
    if (!EX.exam || EX.submitting || EX.busy || EX.ep) return;
    EX.ep = { at: Date.now() }; setCover(true);
    if (document.hidden) { EX.hiddenAt = Date.now(); runSave(); dirty = true; flushSave(); }
  }
  function epEnd() {
    const ep = EX.ep; if (!ep) return;
    EX.ep = null; EX.hiddenAt = 0; setCover(false);
    const dur = Date.now() - ep.at;
    if (EX.exam && dur >= 800) { logLeave(ep.at, dur); reshuffle(); renderExam(); tick(); window.scrollTo({ top: 0 }); }
    runSave(); markDirty();
  }
  function logLeave(at, durMs) { EX.leaves.push({ at: new Date(at).toISOString(), s: Math.max(1, Math.round(durMs / 1000)) }); if (EX.leaves.length > 50) EX.leaves.length = 50; }
  document.addEventListener('visibilitychange', () => { if (document.hidden) epStart(); else epEnd(); });
  window.addEventListener('blur', () => { if (!document.hidden) epStart(); });
  window.addEventListener('focus', () => { if (!document.hidden) epEnd(); });
  ['copy', 'cut', 'contextmenu', 'selectstart', 'dragstart'].forEach(ev => document.addEventListener(ev, e => { if (EX.exam && document.body.classList.contains('ex-run')) e.preventDefault(); }, true));

  function fmtTime(s) { s = Math.max(0, Math.round(s)); const m = Math.floor(s / 60), r = s % 60; return (m < 10 ? '0' + m : m) + ':' + (r < 10 ? '0' + r : r); }

  const numAns = a => { const o = {}; if (a && typeof a === 'object') Object.keys(a).forEach(k => { if (/^\d{1,3}$/.test(k) && typeof a[k] === 'number') o[k] = a[k]; }); return o; };
  async function startExam(examId, btn0) {
    const btn = btn0 || rootEl.querySelector(`[data-exam="${CSS.escape(examId)}"]`);
    if (btn) { btn.disabled = true; btn.textContent = 'جارٍ التجهيز…'; }
    let data;
    try { data = await call('kt_exam_start', { p_token: token, p_exam_id: examId }); }
    catch (e) {
      const msgs = { exam_closed: 'الامتحان ده مش متاح دلوقتي.', attempt_used: 'انت خلّصت الامتحان ده قبل كده. تقدر تشوف درجتك في نتايجك.', not_found: 'الامتحان ده مش موجود.', server: 'حصلت مشكلة. جرب تاني.' };
      fail('مش متاح', msgs[e.message] || msgs.server); return;
    }
    const loc = runFind(), same = loc && String(loc.attemptId) === String(data.attemptId) ? loc : null; /* نسخة الجهاز بتزوّد الترتيب وسجل الخروج بس؛ الوقت والمحاولة من السيرفر */
    saveGone = false; EX.examId = examId; EX.exam = data; EX.submitting = false; EX.ep = null; EX.hiddenAt = 0; EX.busy = false;
    EX.answers = Object.assign({}, numAns(data.answers), same ? numAns(same.answers) : {});
    const sl = data.answers && data.answers._meta && Array.isArray(data.answers._meta.leaves) ? data.answers._meta.leaves : [], ll = same && Array.isArray(same.leaves) ? same.leaves : [];
    EX.leaves = (ll.length >= sl.length ? ll : sl).slice(0, 50);
    EX.endsAt = Date.now() + Math.max(0, Math.round((data.secondsLeft != null ? data.secondsLeft : data.durationMin * 60) * 1000));
    const qn = (data.questions || []).length;
    if (same && Array.isArray(same.order) && same.order.length === qn) { EX.order = same.order; EX.optOrder = same.optOrder || {}; }
    else { const o = makeOrder(data.questions || [], SHUFFLE_AT_START); EX.order = o.order; EX.optOrder = o.optOrder; }
    if (same && same.hiddenAt) { /* الصفحة اتقفلت وهي مخفية: ريلود = مش خروج (من غير حد زمني)، فتح من جديد = خروج حقيقي */
      const nav = (performance.getEntriesByType && performance.getEntriesByType('navigation')[0]) || {};
      if (nav.type !== 'reload') { logLeave(same.hiddenAt, Date.now() - same.hiddenAt); reshuffle(); }
    }
    runSave(); markDirty();
    renderExam();
    clearInterval(EX.timer);
    EX.timer = setInterval(tick, 500); tick();
    window.scrollTo({ top: 0 });
  }

  /* ريفريش/ريلود وسط الامتحان: بيكمّل من نفس الجهاز بنفس الأسئلة والإجابات والترتيب ونفس وقت النهاية. السيرفر لسه هو اللي بيحكم على الوقت والمحاولة. */
  function resumeExam(r) {
    EX.exam = { attemptId: r.attemptId, title: r.title, durationMin: r.durationMin, questions: r.questions };
    EX.answers = r.answers || {}; EX.submitting = false; EX.busy = false; EX.ep = null; EX.hiddenAt = 0;
    EX.leaves = Array.isArray(r.leaves) ? r.leaves : []; EX.endsAt = Number(r.endsAt) || 0;
    EX.order = Array.isArray(r.order) && r.order.length === r.questions.length ? r.order : r.questions.map((_, i) => i);
    EX.optOrder = r.optOrder || {};
    EX.examId = r.examId || '';
    if (r.hiddenAt) { /* الصفحة اتقفلت وهي مخفية: لو الدخول الحالي ريلود/ريفريش يبقى مش خروج (من غير حد زمني)؛ غير كده (فتح من جديد/تبويب اتقفل) خروج حقيقي */
      const nav = (performance.getEntriesByType && performance.getEntriesByType('navigation')[0]) || {};
      if (nav.type !== 'reload') { logLeave(r.hiddenAt, Date.now() - r.hiddenAt); reshuffle(); }
    }
    runSave(); renderExam(); clearInterval(EX.timer); EX.timer = setInterval(tick, 500); tick(); window.scrollTo({ top: 0 });
  }

  function tick() {
    const left = Math.max(0, EX.endsAt - Date.now());
    const el = document.getElementById('exTimer');
    if (el) { el.textContent = fmtTime(left / 1000); el.classList.toggle('low', left <= 60000); }
    if (left <= 0) { clearInterval(EX.timer); submitExam(true); }
  }

  function renderExam() {
    const d = EX.exam, qs = d.questions || [];
    document.body.classList.add('ex-run');
    rootEl.innerHTML = `
      <div class="ex-top"><span class="t">${esc(d.title)}</span><span class="ex-timer" id="exTimer">--:--</span></div>
      <div class="ex-prog"><i id="exProg" style="width:0%"></i></div>
      ${EX.order.map((qi, i) => {
        const q = qs[qi], t = isTf(q) ? 'tf' : 'mcq', pq = i ? qs[EX.order[i - 1]] : null, pt = i ? (isTf(pq) ? 'tf' : 'mcq') : '';
        const sec = t !== pt ? `<div class="ex-sec">${t === 'mcq' ? 'أولًا: اختر الإجابة الصحيحة' : 'ثانيًا: صح أم غلط'}</div>` : '';
        const ops = isTf(q) ? ['صح', 'غلط'] : (q.options || []), oord = isTf(q) ? ops.map((_, j) => j) : (EX.optOrder[qi] && EX.optOrder[qi].length === ops.length ? EX.optOrder[qi] : ops.map((_, j) => j));
        return sec + `
        <div class="ex-q" id="q${qi}">
          <div class="qh"><span class="qn">${i + 1}</span><div class="qt">${esc(q.text)}</div></div>
          ${oord.map(j => `<button type="button" class="ex-opt${EX.answers[qi] === j ? ' sel' : ''}" data-q="${qi}" data-o="${j}"><span class="r"></span>${esc(ops[j])}</button>`).join('')}
        </div>`;
      }).join('')}
      <div class="ex-submit-row"><button type="button" class="stu-btn gold" id="exSubmit">سلّم إجاباتك <span dir="ltr">(<span id="exDone">0</span>/${qs.length})</span></button></div>`;
    const upd = () => { const done = Object.keys(EX.answers).length, total = qs.length; const dn = document.getElementById('exDone'); if (dn) dn.textContent = done; const pg = document.getElementById('exProg'); if (pg) pg.style.width = (done / total * 100) + '%'; };
    upd();
    rootEl.querySelectorAll('.ex-opt').forEach(b => b.addEventListener('click', () => {
      const q = +b.getAttribute('data-q'), o = +b.getAttribute('data-o');
      EX.answers[q] = o;
      try { localStorage.setItem('kt_exam_ans_' + EX.exam.attemptId, JSON.stringify({ at: Date.now(), answers: EX.answers })); } catch (_) {} /* نسخة احتياطية على الجهاز: مبتتمسحش غير بعد تسليم ناجح */
      runSave(); markDirty();
      rootEl.querySelectorAll(`.ex-opt[data-q="${q}"]`).forEach(x => x.classList.toggle('sel', +x.getAttribute('data-o') === o));
      upd();
    }));
    document.getElementById('exSubmit').addEventListener('click', () => submitExam(false));
  }

  async function submitExam(auto) {
    if (EX.submitting || !EX.exam) return;
    const total = (EX.exam.questions || []).length, done = Object.keys(EX.answers).length;
    EX.busy = true; /* نافذة التأكيد ممكن تعمل blur، فمش بنحسبها خروج */
    let okc = true;
    if (!auto && done < total) {
      const left = total - done;
      okc = window.confirm('فاضل ليك ' + left + ' سؤال من غير إجابة. متأكد إنك عايز تسلّم؟');
    } else if (!auto) okc = window.confirm('متأكد إنك عايز تسلّم إجاباتك؟ مش هتقدر تعدّل بعد التسليم.');
    if (!okc) { setTimeout(() => { EX.busy = false; }, 600); return; }
    if (EX.ep) { EX.ep = null; setCover(false); }
    EX.submitting = true; clearInterval(EX.timer);
    const btn = document.getElementById('exSubmit'); if (btn) { btn.disabled = true; btn.textContent = 'جارٍ التسليم…'; }
    let res;
    const payload = Object.assign({}, EX.answers, { _meta: { v: 1, n: EX.leaves.length, leaves: EX.leaves.slice(0, 50) } });
    try { res = await call('kt_exam_submit', { p_token: token, p_attempt_id: EX.exam.attemptId, p_answers: payload }); }
    catch (e) {
      EX.submitting = false;
      if (e.message === 'late' || e.message === 'attempt_used') { runClear(EX.exam.attemptId); fail('انتهى الوقت', 'انتهى وقت الامتحان. الإجابات اللي حلّيتها اتحفظت واتصحّحت تلقائيًا، وهتلاقي درجتك في نتايجك. لو في مشكلة كلّم خادمك.'); return; }
      if (btn) { btn.disabled = false; btn.textContent = 'حاول التسليم تاني'; }
      /* رسالة واضحة + العداد يكمّل لو فيه وقت (إجاباته لسه في الصفحة، متتمسحش) */
      const row = document.querySelector('.ex-submit-row');
      if (row) {
        let er = document.getElementById('exErr');
        if (!er) { er = document.createElement('div'); er.id = 'exErr'; er.className = 'ex-err'; er.setAttribute('role', 'alert'); row.insertBefore(er, row.firstChild); }
        er.textContent = e.message === 'network' ? 'مفيش اتصال دلوقتي. إجاباتك لسه موجودة، اتأكد من النت وجرب تسلّم تاني.' : 'التسليم ما تمّش بسبب مشكلة عندنا. إجاباتك لسه موجودة في الصفحة، متقفلهاش، وجرب تاني بعد شوية.';
      }
      if (EX.endsAt - Date.now() > 0) { clearInterval(EX.timer); EX.timer = setInterval(tick, 500); }
      return;
    }
    try { localStorage.removeItem('kt_exam_ans_' + EX.exam.attemptId); } catch (_) {}
    runClear(EX.exam.attemptId); document.body.classList.remove('ex-run'); setCover(false);
    renderResult(res);
    window.scrollTo({ top: 0 });
  }

  function renderResult(res) {
    const fn = firstName(HOME && HOME.name);
    const pct = res.max ? Math.round(res.score / res.max * 100) : 0;
    rootEl.innerHTML = `
      <section class="stu-card ex-result">
        <div class="stu-res-ic">${ic(pct >= 65 ? IC.trophy : pct >= 50 ? IC.thumbs : IC.sprout)}</div>
        <div class="big" dir="ltr">${res.score}<span class="of"> / ${res.max}</span></div>
        <p class="msg">${esc(gradeMsg(pct, fn))}</p>
        ${EX.examId ? `<div style="margin-top:18px"><button type="button" class="stu-btn gold" id="exReview">راجع إجاباتك</button></div>` : ''}
        <div style="margin-top:10px"><button type="button" class="stu-btn" id="exBack">ارجع لصفحتك</button></div>
      </section>
      <p class="stu-foot"><b>خدمة ثانوي</b> · درجتك دي ليك انت بس.</p>`;
    const rvb = document.getElementById('exReview'); if (rvb) rvb.addEventListener('click', () => openReview(EX.examId));
    document.getElementById('exBack').addEventListener('click', () => location.reload());
  }

  /* ---------- مراجعة الإجابات + الترتيب ---------- */
  function rankCard(rk, fn) {
    if (!rk || !rk.ranked) return '';
    const up = dateAr(rk.at), when = rk.at ? `آخر تحديث: ${esc(up.d || '')} ${esc(up.mo || '')}` : '';
    const r = rk.rank, of = rk.of || 0, pos = of ? rk.ahead / of : 1;
    const msg = r === 1 ? `ما شاء الله يا ${fn}! انت الأول في المسابقة` : r <= 3 ? `شغل جامد يا ${fn}! ضمن أول ٣ في المسابقة` : pos <= 0.5 ? `كويس يا ${fn}، انت في النص الأول من المسابقة` : `كمّل يا ${fn}، الجاي أحسن بإذن الله`;
    return `<section class="stu-card rv-rank"><div class="rv-rk-h">${esc(rk.contest || 'المسابقة')}</div>
      <div class="rv-rk-n" dir="ltr"><b>${r}</b><span> / ${of}</span></div>
      <p class="msg">${esc(msg)}</p><small>ترتيبك انت بس بيظهر هنا${when ? ' · ' + when : ''}</small></section>`;
  }
  async function openReview(examId) {
    rootEl.innerHTML = '<p class="stu-foot">ثواني…</p>';
    let rv = null, rk = null, bad = false;
    try { [rv, rk] = await Promise.all([call('kt_exam_review', { p_token: token, p_exam_id: examId }), call('kt_exam_rank', { p_token: token, p_exam_id: examId }).catch(() => null)]); } catch (e) { bad = true; }
    const fn = firstName(HOME && HOME.name);
    const back = `<div style="margin-top:14px"><button type="button" class="stu-btn" id="rvBack">ارجع لصفحتك</button></div>`;
    if (bad || !rv || rv.error) { rootEl.innerHTML = `<section class="stu-card"><p class="msg">مقدرناش نفتح المراجعة دلوقتي. جرّب تاني بعد شوية.</p>${back}</section>`; document.getElementById('rvBack').addEventListener('click', () => location.reload()); return; }
    let body = '';
    const head = `<section class="stu-card ex-result"><h2>${esc(rv.title || 'الامتحان')}</h2><div class="big" dir="ltr">${rv.score}<span class="of"> / ${rv.max}</span></div></section>`;
    if (!rv.released) {
      const d = rv.releaseOn ? dateAr(rv.releaseOn) : null;
      body = head + rankCard(rk, fn) + `<section class="stu-card"><p class="msg">${rv.stillRunning ? 'الإجابات الصح هتظهر لك بعد ما الامتحان يتقفل خالص. حاول تاني بعد شوية.' : `الإجابات الصح هتظهر لك لما الامتحان يتقفل${d ? ` (بعد ${esc(d.d || '')} ${esc(d.mo || '')})` : ''}.`}</p></section>`;
    } else {
      const qs = rv.questions || [], an = rv.answers || {};
      let ok = 0, wr = 0, un = 0;
      const items = qs.map((q, i) => {
        const mine = an[i], has = mine !== undefined && mine !== null && mine !== '';
        const good = has && Number(mine) === q.correct;
        if (!has) un++; else if (good) ok++; else wr++;
        const lab = o => q.type === 'tf' ? (o === 0 ? 'صح' : 'غلط') : '';
        const opts = (q.type === 'tf' ? ['صح', 'غلط'] : (q.options || [])).map((o, k) => {
          const cls = k === q.correct ? 'ok' : (has && k === Number(mine) ? 'bad' : '');
          return `<li class="${cls}">${esc(o)}${k === q.correct ? (has && k === Number(mine) ? ' <i>إجابتك وهي الصح ✓</i>' : ' <i>الصح</i>') : (has && k === Number(mine) ? ' <i>إجابتك</i>' : '')}</li>`;
        }).join('');
        return `<div class="rv-q ${!has ? 'un' : good ? 'ok' : 'bad'}" data-st="${!has ? 'un' : good ? 'ok' : 'bad'}"><b>سؤال ${i + 1}</b><p>${esc(q.text)}</p><ul>${opts}</ul>${has ? '' : '<small>مجاوبتش على السؤال ده</small>'}</div>`;
      }).join('');
      body = head + rankCard(rk, fn) + `<section class="stu-card"><div class="rv-sum"><span class="ok">صح ${ok}</span><span class="bad">غلط ${wr}</span><span class="un">من غير إجابة ${un}</span></div>
        <label class="rv-tg"><input type="checkbox" id="rvWrong"> الغلط بس</label><div id="rvList">${items}</div></section>`;
    }
    rootEl.innerHTML = body + back + `<p class="stu-foot"><b>خدمة ثانوي</b> · المراجعة دي ليك انت بس.</p>`;
    document.getElementById('rvBack').addEventListener('click', () => location.reload());
    const tg = document.getElementById('rvWrong');
    if (tg) tg.addEventListener('change', () => rootEl.querySelectorAll('.rv-q').forEach(e => { e.hidden = tg.checked && e.getAttribute('data-st') === 'ok'; }));
  }

  load();
})();
