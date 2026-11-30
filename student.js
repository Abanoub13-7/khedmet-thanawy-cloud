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
  async function load() {
    try { HOME = await call('kt_student_home', { p_token: token }); }
    catch (e) {
      if (e.message === 'bad_token') return fail('اللينك ده مش شغال', 'يمكن الكارنيه اتجدّد أو اللينك اتكتب غلط. امسح الكود على الكارنيه تاني، ولو المشكلة مستمرة كلم خادمك.');
      if (e.message === 'busy') return fail('في ضغط على السيرفر', 'جرب تفتح الصفحة تاني بعد دقيقة.');
      return fail('مفيش اتصال', 'اتأكد إن النت شغال عندك وجرب تاني.');
    }
    renderHome();
  }

  function ring(pct) {
    const r = 44, c = 2 * Math.PI * r, off = pct == null ? c : c * (1 - Math.min(100, pct) / 100);
    const col = pct == null ? '#C6CEDA' : pct >= 75 ? '#2E8B57' : pct >= 50 ? '#E08A00' : '#C0392B';
    return `<div class="stu-ring"><svg width="104" height="104" viewBox="0 0 104 104">
      <circle cx="52" cy="52" r="${r}" fill="none" stroke="#EDF0F5" stroke-width="10"/>
      <circle cx="52" cy="52" r="${r}" fill="none" stroke="${col}" stroke-width="10" stroke-linecap="round" stroke-dasharray="${c.toFixed(1)}" stroke-dashoffset="${off.toFixed(1)}"/>
      </svg><div class="pct">${pct == null ? '—' : pct + '%'}<small>حضورك</small></div></div>`;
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
    const open = (d.exams || []).filter(x => x.status === 'open');
    const results = d.results || [];
    rootEl.innerHTML = `
      <header class="stu-hero">
        <img class="stu-logo" src="assets/logo-khedmet-thanawy-sm.png" alt="">
        <div class="stu-av ${d.gender === 'ولد' ? 'boy' : d.gender === 'بنت' ? 'girl' : ''}">${d.photo ? `<img alt="" src="${esc(d.photo)}">` : esc(fn.slice(0, 1) || '؟')}</div>
        <div class="stu-hi">أهلاً يا ${esc(fn)} ${ic(IC.sparkle)}</div>
        <h1 class="stu-name">${esc(d.name)}</h1>
        <div class="stu-chips">${d.grade ? `<span class="stu-chip">${esc(d.grade)}</span>` : ''}${d.education && d.education !== 'عام' ? `<span class="stu-chip">تعليم ${esc(d.education)}</span>` : ''}</div>
      </header>

      ${open.length ? `<section class="stu-card"><h2><span class="ic">${ic(IC.exam)}</span> امتحان متاح ليك دلوقتي</h2>
        ${open.map(x => `<div class="stu-exam"><h3>${esc(x.title)}</h3>
          <div class="meta"><span>${x.count} سؤال</span><span>${x.durationMin} دقيقة</span></div>
          <p>ركّز واقرأ كل سؤال كويس قبل ما تجاوب. الوقت بيشتغل أول ما تبدأ.</p>
          <button type="button" class="stu-btn gold" data-exam="${esc(x.id)}">ابدأ الامتحان</button></div>`).join('')}
      </section>` : ''}

      <section class="stu-card"><h2><span class="ic">${ic(IC.church)}</span> حضورك في الاجتماع</h2>
        <div class="stu-ring-row">${ring(pct)}
          <div class="stu-att-stats">
            <div class="stu-att-stat"><span class="stu-dot ok"></span>حاضر<b>${a.present || 0}</b></div>
            <div class="stu-att-stat"><span class="stu-dot bad"></span>غائب<b>${a.absent || 0}</b></div>
            <div class="stu-att-stat"><span class="stu-dot warn"></span>بعذر<b>${a.excused || 0}</b></div>
          </div>
        </div>
        <div class="stu-cheer">${esc(cheer(pct, fn))}</div>
      </section>

      ${results.length ? `<section class="stu-card"><h2><span class="ic">${ic(IC.trophy)}</span> نتايجك</h2>
        ${results.map(r => `<div class="stu-grade"><div class="t"><b>${esc(r.title)}</b><small>${esc(dateAr(r.at).d || '')} ${esc(dateAr(r.at).mo || '')}</small></div><span class="sc" dir="ltr">${r.score} / ${r.max}</span></div>`).join('')}
      </section>` : ''}

      ${recent ? `<section class="stu-card"><h2><span class="ic">${ic(IC.calendar)}</span> آخر الاجتماعات</h2>${recent}</section>` : ''}

      <p class="stu-foot"><b>خدمة ثانوي</b> · الصفحة دي مخصوصة ليك انت بس، متشاركهاش مع حد.</p>`;

    rootEl.querySelectorAll('[data-exam]').forEach(b => b.addEventListener('click', () => startExam(b.getAttribute('data-exam'))));
  }

  /* ---------- الامتحان ---------- */
  const EX = { exam: null, answers: {}, timer: 0, endsAt: 0, submitting: false };
  function fmtTime(s) { s = Math.max(0, Math.round(s)); const m = Math.floor(s / 60), r = s % 60; return (m < 10 ? '0' + m : m) + ':' + (r < 10 ? '0' + r : r); }

  async function startExam(examId) {
    const btn = rootEl.querySelector(`[data-exam="${CSS.escape(examId)}"]`);
    if (btn) { btn.disabled = true; btn.textContent = 'جارٍ التجهيز…'; }
    let data;
    try { data = await call('kt_exam_start', { p_token: token, p_exam_id: examId }); }
    catch (e) {
      const msgs = { exam_closed: 'الامتحان ده مش متاح دلوقتي.', attempt_used: 'انت خلّصت الامتحان ده قبل كده. تقدر تشوف درجتك في نتايجك.', not_found: 'الامتحان ده مش موجود.', server: 'حصلت مشكلة. جرب تاني.' };
      fail('مش متاح', msgs[e.message] || msgs.server); return;
    }
    EX.exam = data; EX.answers = {}; EX.submitting = false;
    EX.endsAt = Date.now() + Math.max(0, Math.round((data.secondsLeft || data.durationMin * 60) * 1000));
    renderExam();
    clearInterval(EX.timer);
    EX.timer = setInterval(tick, 500); tick();
    window.scrollTo({ top: 0 });
  }

  function tick() {
    const left = Math.max(0, EX.endsAt - Date.now());
    const el = document.getElementById('exTimer');
    if (el) { el.textContent = fmtTime(left / 1000); el.classList.toggle('low', left <= 60000); }
    if (left <= 0) { clearInterval(EX.timer); submitExam(true); }
  }

  function renderExam() {
    const d = EX.exam, qs = d.questions || [];
    rootEl.innerHTML = `
      <div class="ex-top"><span class="t">${esc(d.title)}</span><span class="ex-timer" id="exTimer">--:--</span></div>
      <div class="ex-prog"><i id="exProg" style="width:0%"></i></div>
      ${qs.map((q, i) => {
        const t = q.type === 'tf' ? 'tf' : 'mcq', pt = i ? (qs[i - 1].type === 'tf' ? 'tf' : 'mcq') : '';
        const sec = t !== pt ? `<div class="ex-sec">${t === 'mcq' ? 'أولًا: اختر الإجابة الصحيحة' : 'ثانيًا: صح أم غلط'}</div>` : '';
        return sec + `
        <div class="ex-q" id="q${i}">
          <div class="qh"><span class="qn">${i + 1}</span><div class="qt">${esc(q.text)}</div></div>
          ${(q.type === 'tf' ? ['صح', 'غلط'] : q.options || []).map((op, j) =>
            `<button type="button" class="ex-opt" data-q="${i}" data-o="${j}"><span class="r"></span>${esc(op)}</button>`).join('')}
        </div>`;
      }).join('')}
      <div class="ex-submit-row"><button type="button" class="stu-btn gold" id="exSubmit">سلّم إجاباتك <span dir="ltr">(<span id="exDone">0</span>/${qs.length})</span></button></div>`;
    rootEl.querySelectorAll('.ex-opt').forEach(b => b.addEventListener('click', () => {
      const q = +b.getAttribute('data-q'), o = +b.getAttribute('data-o');
      EX.answers[q] = o;
      try { localStorage.setItem('kt_exam_ans_' + EX.exam.attemptId, JSON.stringify({ at: Date.now(), answers: EX.answers })); } catch (_) {} /* نسخة احتياطية على الجهاز: مبتتمسحش غير بعد تسليم ناجح */
      rootEl.querySelectorAll(`.ex-opt[data-q="${q}"]`).forEach(x => x.classList.toggle('sel', +x.getAttribute('data-o') === o));
      const done = Object.keys(EX.answers).length, total = (EX.exam.questions || []).length;
      const dn = document.getElementById('exDone'); if (dn) dn.textContent = done;
      const pg = document.getElementById('exProg'); if (pg) pg.style.width = (done / total * 100) + '%';
    }));
    document.getElementById('exSubmit').addEventListener('click', () => submitExam(false));
  }

  async function submitExam(auto) {
    if (EX.submitting || !EX.exam) return;
    const total = (EX.exam.questions || []).length, done = Object.keys(EX.answers).length;
    if (!auto && done < total) {
      const left = total - done;
      if (!window.confirm('فاضل ليك ' + left + ' سؤال من غير إجابة. متأكد إنك عايز تسلّم؟')) return;
    } else if (!auto && !window.confirm('متأكد إنك عايز تسلّم إجاباتك؟ مش هتقدر تعدّل بعد التسليم.')) return;
    EX.submitting = true; clearInterval(EX.timer);
    const btn = document.getElementById('exSubmit'); if (btn) { btn.disabled = true; btn.textContent = 'جارٍ التسليم…'; }
    let res;
    try { res = await call('kt_exam_submit', { p_token: token, p_attempt_id: EX.exam.attemptId, p_answers: EX.answers }); }
    catch (e) {
      EX.submitting = false;
      if (e.message === 'late' || e.message === 'attempt_used') { fail('انتهى الوقت', 'انتهى وقت الامتحان قبل التسليم. إجاباتك محفوظة على جهازك، كلّم خادمك.'); return; }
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
        <div style="margin-top:18px"><button type="button" class="stu-btn" id="exBack">ارجع لصفحتك</button></div>
      </section>
      <p class="stu-foot"><b>خدمة ثانوي</b> · درجتك دي ليك انت بس.</p>`;
    document.getElementById('exBack').addEventListener('click', () => location.reload());
  }

  load();
})();
