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
    const reduce = root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches;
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

  function renderHome() {
    const d = HOME, a = d.attendance || {};
    const tot = (a.present || 0) + (a.absent || 0) + (a.excused || 0);
    const pct = tot ? Math.round((a.present || 0) / tot * 100) : null;
    const fn = firstName(d.name);
    const recent = (a.recent || []).map(m => {
      const dt = dateAr(m.date), st = STAT[m.status] || ['—', 'warn'];
      return `<div class="stu-meet"><span class="d">${esc(dt.d || '—')}<br>${esc(dt.mo || '')}</span><span class="n">${esc(m.meeting || 'الاجتماع')}</span><span class="st ${st[1]}">${st[0]}</span></div>`;
    }).join('');
    /* كارت «كمّل الامتحان»: لو السيرفر عنده الباتش بيتحدد من محاولات الطالب الشغّالة على السيرفر (يشتغل حتى من جهاز تاني). من غير الباتش بنرجع لنسخة الجهاز */
    let run0 = runFind(), run = null, act = null;
    if (ACTIVE) {
      act = ACTIVE[0] || null;
      if (run0 && !ACTIVE.some(x => x.examId === run0.examId)) { runClear(run0.attemptId); run0 = null; }
      if (act) run = { title: act.title, examId: act.examId };
    } else {
      if (run0 && run0.examId && ((d.exams || []).some(x => x.id === run0.examId) || (d.results || []).some(x => x.examId === run0.examId))) { runClear(run0.attemptId); run0 = null; }
      run = run0 && (Number(run0.endsAt) + GRACE_MS > Date.now()) ? run0 : null;
    }
    const open = (d.exams || []).filter(x => x.status === 'open' && !(run && false));
    const results = d.results || [];
    /* الترتيب من المقترح اللي اتوافق عليه: هويته وحضوره في شاشة واحدة، وبعده التفصيل،
       والامتحان المفتوح قبل النتايج لأنه الوحيد المستعجل على الصفحة. */
    const tot0 = (a.present || 0) + (a.absent || 0) + (a.excused || 0);
    const pctTxt = pct == null ? '—' : pct + '%';
    const bar = (cls, label, n) => `<div class="stu-bar"><i class="${cls}"></i>${label}<span class="t"><u style="width:${tot0 ? Math.round(n / tot0 * 100) : 0}%"></u></span><b>${n}</b></div>`;
    rootEl.innerHTML = `
      <header class="stu-hero">
        <img class="stu-logo" src="assets/logo-khedmet-thanawy-sm.png" alt="">
        <div class="stu-hero-id">
          <div class="stu-av ${d.gender === 'ولد' ? 'boy' : d.gender === 'بنت' ? 'girl' : ''}">${d.photo ? `<img alt="" src="${esc(d.photo)}">` : esc(fn.slice(0, 1) || '؟')}</div>
          <div class="stu-who">
            <div class="stu-hi">أهلاً يا ${esc(fn)} ${ic(IC.sparkle)}</div>
            <h1 class="stu-name">${esc(d.name)}</h1>
            <div class="stu-chips">${d.grade ? `<span class="stu-chip">${esc(d.grade)}</span>` : ''}${d.education && d.education !== 'عام' ? `<span class="stu-chip">تعليم ${esc(d.education)}</span>` : ''}</div>
          </div>
        </div>
        ${d.next ? `<div class="stu-next"><span class="ic">${ic(IC.calendar)}</span><span class="lbl">الاجتماع الجاي</span><b>${esc([d.next.name, whenAr(d.next.date), time12(d.next.startTime)].filter(Boolean).join(' · '))}</b></div>` : ''}
        <div class="stu-hero-num">
          <div class="stu-hero-ring">${ring(pct)}</div>
          <div class="stu-hero-txt">
            <strong>حضورك في الاجتماع</strong>
            <span>حاضر ${a.present || 0} · غائب ${a.absent || 0} · بعذر ${a.excused || 0}<br>من ${tot0} اجتماع مسجّل</span>
          </div>
        </div>
      </header>

      ${run ? `<section class="stu-card lift"><h2><span class="ic">${ic(IC.exam)}</span> امتحانك لسه شغال</h2>
        <div class="stu-exam"><h3>${esc(run.title)}</h3><p>إجاباتك محفوظة. كمّل من حيث وقفت، والوقت المتبقي زي ما هو.</p>
        <button type="button" class="stu-btn gold" id="exResume">كمّل الامتحان</button></div></section>` : ''}

      ${open.length ? `<section class="stu-card lift"><h2><span class="ic">${ic(IC.exam)}</span> امتحان متاح ليك دلوقتي</h2>
        ${open.map(x => `<div class="stu-exam"><h3>${esc(x.title)}</h3>
          <p>${x.durationMin ? esc(x.durationMin) + ' دقيقة' : ''}${x.count ? ' · ' + x.count + ' سؤال' : ''}</p>
          <button type="button" class="stu-btn gold" data-exam="${esc(x.id)}">ابدأ الامتحان</button></div>`).join('')}</section>` : ''}

      <section class="stu-card lift"><h2><span class="ic">${ic(IC.church)}</span> حضورك بالتفصيل</h2>
        <div class="stu-bars">
          ${bar('ok', 'حاضر', a.present || 0)}
          ${bar('bad', 'غائب', a.absent || 0)}
          ${bar('warn', 'بعذر', a.excused || 0)}
        </div>
        <div class="stu-cheer">${esc(cheer(pct, fn))}</div>
      </section>

      ${results.length ? `<section class="stu-card lift"><h2><span class="ic">${ic(IC.trophy)}</span> نتايجك</h2>
        ${results.map(r => `<div class="stu-grade"><div class="t"><b>${esc(r.title)}</b><small>${esc(dateAr(r.at).d || '')} ${esc(dateAr(r.at).mo || '')}</small></div><span class="sc" dir="ltr">${r.score} / ${r.max}</span>${r.examId ? `<button type="button" class="stu-rv" data-review="${esc(r.examId)}">راجع إجاباتك</button>` : ''}</div>`).join('')}
      </section>` : ''}

      ${recent ? `<section class="stu-card lift"><h2><span class="ic">${ic(IC.calendar)}</span> آخر الاجتماعات</h2>${recent}</section>` : ''}

      <p class="stu-foot"><b>خدمة ثانوي</b> · الصفحة دي مخصوصة ليك انت بس، متشاركهاش مع حد.</p>`;

    /* الحركة بعد أول رسم: المحتوى مقروء قبل أي كلاس، والصفحة اللي مالهاش حركة هي نفسها
       الصفحة النهائية بالحرف. */
    try { rootEl.classList.add('stu-anim'); requestAnimationFrame(() => requestAnimationFrame(() => rootEl.classList.add('stu-in'))); } catch (_) { }
    /* 3D خفيف على الترويسة بس، وبيتقفل لو الحركة مطلوبة أقل أو الجهاز ضعيف. */
    try { tiltHero(); } catch (_) { }

    const rb = document.getElementById('exResume'); if (rb) rb.addEventListener('click', () => { if (ACTIVE && act) startExam(act.examId, rb); else resumeExam(run); });
    rootEl.querySelectorAll('[data-review]').forEach(b => b.addEventListener('click', () => openReview(b.getAttribute('data-review'))));
    rootEl.querySelectorAll('[data-exam]').forEach(b => b.addEventListener('click', () => startExam(b.getAttribute('data-exam'))));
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
