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

  /* النسخة اللي Abn بعتها، منقولة كما هي: نفس الأسماء ونفس الترتيب ونفس الـSVG. */
  const V2_TPL = `<header class="topbar">
<div class="brand-mark"><img src="assets/logo-khedmet-thanawy-sm.png" alt="شعار خدمة ثانوي"></div>
<div class="brand-copy"><h1>خدمة ثانوي</h1><p>كنيسة الملكة والأنبا إبرام بالتحدي</p></div>
<span class="page-pill">صفحة المخدوم</span>
</header>

<main class="content">
<div class="col col-a">
<section class="flip-wrap" id="sec-home" style="--d:.05s">
<div class="flip-tilt" id="flipTilt">
<div class="flip" id="flipCard" role="button" aria-label="بطاقة عضوية المخدوم — دوس لقلبها">
<div class="face front">
<svg class="skyline" viewBox="0 0 360 74" preserveAspectRatio="none" aria-hidden="true"><path d="M0 74V52h26V38h10v-9h4V18h5v11h4v9h14v14h30V34h9V22h4V10h5v12h4v12h12v18h34V40h26V28h9V16h4V5h5v11h4v12h11v12h30v12h28V38h10v-9h4V18h5v11h4v9h16v36Z" fill="#081A3C"/></svg>
<div class="face-in">
<div class="card-top"><img src="assets/logo-khedmet-thanawy-sm.png" alt=""><span>بطاقتك في الخدمة</span><span class="flip-hint">دوس اقلب البطاقة</span></div>
<div class="id-row">
<div class="medal-wrap">
<div class="medal"><div class="student-photo" role="img" aria-label="الصورة الشخصية للمخدوم"><svg viewBox="0 0 200 200" aria-hidden="true">
<defs><linearGradient id="phBg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#BFD6F2"/><stop offset=".6" stop-color="#EAF0F8"/><stop offset="1" stop-color="#F3E6C6"/></linearGradient>
<linearGradient id="phShirt" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2A4E86"/><stop offset="1" stop-color="#0D2147"/></linearGradient></defs>
<rect width="200" height="200" fill="url(#phBg)"/>
<circle cx="162" cy="38" r="24" fill="#E9C46A" opacity=".75"/>
<path d="M18 200c4-42 38-62 82-62s78 20 82 62Z" fill="url(#phShirt)"/>
<path d="M82 140h36l-18 24Z" fill="#F3E6C6"/>
<rect x="88" y="112" width="24" height="34" rx="10" fill="#D99E73"/>
<ellipse cx="58" cy="88" rx="10" ry="14" fill="#E8AC7E"/>
<ellipse cx="142" cy="88" rx="10" ry="14" fill="#E8AC7E"/>
<ellipse cx="100" cy="86" rx="44" ry="50" fill="#F0B98A"/>
<path d="M53 86C49 44 71 24 100 24s51 20 47 62c-3-24-13-36-29-39-15 8-37 8-51-1-8 7-12 20-14 40Z" fill="#2B1D16"/>
<ellipse cx="82" cy="90" rx="5" ry="6.5" fill="#241812"/>
<ellipse cx="118" cy="90" rx="5" ry="6.5" fill="#241812"/>
<circle cx="83.5" cy="87.5" r="1.6" fill="#fff"/><circle cx="119.5" cy="87.5" r="1.6" fill="#fff"/>
<path d="M72 78q10-6 20-1M108 77q10-5 20 1" stroke="#2B1D16" stroke-width="4" stroke-linecap="round" fill="none"/>
<path d="M100 94v10q0 5-6 5" stroke="#C9824F" stroke-width="3.5" stroke-linecap="round" fill="none"/>
<path d="M84 118q16 13 32 0" stroke="#8A4B2A" stroke-width="4.5" stroke-linecap="round" fill="none"/>
<ellipse cx="70" cy="108" rx="9" ry="5" fill="#E58E6B" opacity=".55"/>
<ellipse cx="130" cy="108" rx="9" ry="5" fill="#E58E6B" opacity=".55"/>
</svg></div></div>
<span class="av-badge">م</span>
</div>
<div style="min-width:0">
<span class="eyebrow">✦ أهلًا بيك في خدمتك</span>
<h2>مينا سمير فهمي</h2>
<div class="chips"><span class="chip">تانية ثانوي</span><span class="chip">تعليم لغات</span></div>
<span class="exam-pill" id="cardExamPill"><i></i><span id="cardExamPillText">امتحان الميلاد شغال دلوقتي</span></span>
</div>
</div>
<div class="id-stats">
<div class="id-stat"><b><span>75</span><span style="font-family:Arial,sans-serif;font-size:16px">%</span></b><span>نسبة الحضور</span></div>
<div class="id-stat"><b>2</b><span>حضور ورا بعض</span></div>
</div>
</div>
</div>
<div class="face back">
<div class="face-in">
<div class="card-top"><img src="assets/logo-khedmet-thanawy-sm.png" alt=""><span>تفاصيلك بسرعة</span><span class="flip-hint">دوس ارجع</span></div>
<div class="back-rows">
<div class="back-row"><span class="ri"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M4 20V10M10 20V4M16 20v-8M22 20H2"/></svg></span><small>نسبة الحضور</small><b class="gold"><span class="ltr">12 / 16</span> · 75%</b></div>
<div class="back-row"><span class="ri"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/></svg></span><small>الاجتماع الجاي</small><b>الجمعة 1 يناير · 6:00 م</b></div>
<div class="back-row"><span class="ri"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2c1 4-4 6-4 10a4.5 4.5 0 0 0 9 0c0-2-1-3.5-2-5-.3 1.2-1 2-2 2.5C13.6 6.6 13 4 12 2Z"/></svg></span><small>سلسلة الحضور</small><b class="gold">آخر اجتماعين حاضر</b></div>
<div class="back-row"><span class="ri"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0z"/></svg></span><small>آخر نتيجة</small><b class="gold"><span class="ltr">18 / 20</span></b></div>
<div class="back-row"><span class="ri"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="6" width="18" height="13" rx="2.5"/><path d="m3 8 9 6 9-6"/></svg></span><small>الامتحان</small><b id="backExamState">امتحان الميلاد · شغال دلوقتي</b></div>
</div>
<div class="back-foot">
<p><b>دي بطاقتك انت بس</b><br>متشاركش صفحتك أو الكارنيه بتاعك مع حد.</p>
</div>
</div>
</div>
</div>
</div>
</section>

<div class="msg-strip">
<span class="mi"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21s-7-4.6-9.5-9A5.5 5.5 0 0 1 12 6.5 5.5 5.5 0 0 1 21.5 12C19 16.4 12 21 12 21Z"/></svg></span>
<p><small>رسالة ليك النهاردة يا مينا</small><span id="dailyMsg">وجودك في الاجتماع بيفرق، وآخر اجتماعين حضور ورا بعض بداية حلوة — كمّلها الجمعة الجاية.</span></p>
<button id="msgBtn">رسالة تانية</button>
</div>

<section class="card count-card">
<h3><span class="ic"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg></span>فاضل قد إيه على الاجتماع الجاي؟</h3>
<div class="count-grid">
<div class="count-box"><b id="cdD">–</b><span>يوم</span></div>
<div class="count-box"><b id="cdH">–</b><span>ساعة</span></div>
<div class="count-box"><b id="cdM">–</b><span>دقيقة</span></div>
<div class="count-box"><b id="cdS">–</b><span>ثانية</span></div>
</div>
<p class="count-note">اجتماع الجمعة <b id="cdDate">1 يناير</b> الساعة <b>6:00 م</b> — مستنينك يا مينا</p>
</section>

<section class="card" id="sec-journey">
<h3><span class="ic"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 19c6 0 4-8 10-8 4 0 3-4 4-6"/><circle cx="5" cy="19" r="2.2"/><path d="M19 2v7M19 2l4 2.5L19 7"/></svg></span>رحلتك في الاجتماعات</h3>
<div class="journey" id="journey">
<svg viewBox="0 0 340 196" preserveAspectRatio="none" aria-hidden="true">
<path class="jpath-bg" d="M34 148 C92 62 132 168 178 96 C214 40 262 34 308 72"/>
<path class="jpath" id="jpath" d="M34 148 C92 62 132 168 178 96 C214 40 262 34 308 72"/>
</svg>
<div class="jnode bad" style="left:10%;top:75%"><div class="pin">11</div><small>11 ديسمبر</small></div>
<div class="jnode ok" style="left:37%;top:58%"><div class="pin">18</div><small>18 ديسمبر</small></div>
<div class="jnode ok" style="left:63%;top:40%"><div class="pin">25</div><small>25 ديسمبر</small></div>
<div class="jnode next" style="left:88%;top:37%"><div class="pin">1</div><small>الجمعة الجاية</small></div>
<div class="traveler" id="traveler">م</div>
</div>
<div class="journey-legend"><span><i style="background:#2E8B57"></i>حاضر</span><span><i style="background:#C0392B"></i>غائب</span><span><i style="background:#C9973A"></i>الاجتماع الجاي</span></div>
</section>

<section class="card exam-card" id="sec-exam" data-state="live">
<div class="exam-flap"></div>
<div class="exam-seal"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M12 3v18M7 8h10"/></svg></div>
<h3 style="margin-top:24px"><span class="ic"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="6" width="18" height="13" rx="2.5"/><path d="m3 8 9 6 9-6"/></svg></span>ليك امتحان مستنيك<span class="live-badge" id="examBadge"><i></i><span id="examBadgeText">شغال دلوقتي</span></span></h3>
<div class="exam-name" id="examName">امتحان الميلاد</div>
<p class="exam-status-line" id="examStatusLine">الامتحان مفتوح، وفاضل على قفله <b id="examTimer">14:32</b></p>
<div class="exam-progress"><i id="examProgressBar"></i></div>
<div class="exam-meta"><span>20 سؤال</span><span>20 دقيقة</span><span>ركّز وابدأ على مهلك</span></div>
<button class="btn-gold" id="examBtn">افتح الامتحان</button>
</section>

</div><div class="col col-b">
<section class="card" id="sec-badges">
<h3><span class="ic"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="10" r="6"/><path d="m8.5 15-2 6 5.5-3 5.5 3-2-6"/></svg></span>إنجازاتك</h3>
<div class="badges">
<button class="badge gold" data-msg="سلسلة حضور: حاضر آخر اجتماعين — كمّل كده يا بطل">
<span class="medal-b"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2c1 4-4 6-4 10a4.5 4.5 0 0 0 9 0c0-2-1-3.5-2-5-.3 1.2-1 2-2 2.5C13.6 6.6 13 4 12 2Z"/></svg></span>
<b>سلسلة حضور</b><small>اجتماعين ورا بعض</small></button>
<button class="badge navy" data-msg="أعلى نتيجة ليك: 18 من 20 في امتحان القديس أثناسيوس">
<span class="medal-b"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0z"/><path d="M7 6H4a3 3 0 0 0 3 3M17 6h3a3 3 0 0 1-3 3"/></svg></span>
<b>أعلى نتيجة</b><small>18 / 20</small></button>
<button class="badge green" data-msg="حضورك 75% — 12 اجتماع من 16">
<span class="medal-b"><svg viewBox="0 0 24 24" fill="currentColor"><path d="m12 2.5 2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.4l-5.9 3.1 1.2-6.5L2.5 9.4l6.6-.9z"/></svg></span>
<b>نجم الحضور</b><small>75% حضور</small></button>
</div>
<div class="milestone">هدفك الجاي: 4 اجتماعات حضور ورا بعض وتوصل <b>80%</b></div>
</section>

<section class="card" id="sec-challenge">
<h3><span class="ic"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.4" fill="currentColor"/></svg></span>تحدي الأسبوع ده</h3>
<div class="challenge-steps">
<div class="step done"><span class="box"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="m5 13 4 4L19 7"/></svg></span><p>سلسلة حضور اجتماعين<small>خلصتها — برافو يا مينا</small></p><span class="tag">تم</span></div>
<div class="step"><span class="box"></span><p>امتحان الميلاد<small>20 سؤال في 20 دقيقة</small></p><span class="tag wait">لسه</span></div>
<div class="step"><span class="box"></span><p>حضور اجتماع الجمعة<small>1 يناير · 6:00 م</small></p><span class="tag wait">لسه</span></div>
</div>
<div class="challenge-bar"><i id="challengeBar"></i></div>
<p class="count-note">خلصت <b>خطوة من 3</b> — فاضل خطوتين وتكمل تحدي الأسبوع</p>
</section>

<section class="card" id="sec-calendar">
<h3><span class="ic"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/></svg></span>تقويم حضورك — ديسمبر</h3>
<div class="cal-grid" id="calGrid"></div>
<div class="cal-legend"><span><i style="background:#2B7A57"></i>حاضر</span><span><i style="background:#C0392B"></i>غائب</span><span><i style="background:#C9973A"></i>الاجتماع الجاي</span><span><i style="background:#fff;box-shadow:inset 0 0 0 2px #14305F"></i>النهاردة</span></div>
</section>

<section class="card" id="sec-results">
<h3><span class="ic"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5M9 13l2 2 4-4"/></svg></span>نتايجك</h3>
<div class="grade-row"><div class="t"><b>امتحان القديس أثناسيوس</b><small>15 ديسمبر</small></div><span class="score">18 / 20</span></div>
<div class="grade-row"><div class="t"><b>امتحان الإيمان</b><small>1 ديسمبر</small></div><span class="score">16 / 20</span></div>
<div class="grade-row"><div class="t"><b>امتحان الكنيسة</b><small>17 نوفمبر</small></div><span class="score">14 / 20</span></div>
</section>

</div>
<div class="foot">
<img src="assets/logo-khedmet-thanawy-sm.png" alt="">
<b>خدمة ثانوي</b> · كنيسة الملكة والأنبا إبرام بالتحدي<br>
الصفحة دي مخصوصة ليك انت بس، متشاركهاش مع حد.
</div>
<div class="toast" id="toast"></div>
</main>

<nav class="bottom-nav">
<button class="nav-item active" data-go="sec-home"><span class="ni"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 11l8-7 8 7v9a1 1 0 0 1-1 1h-5v-6h-4v6H5a1 1 0 0 1-1-1z"/></svg></span><small>صفحتي</small></button>
<button class="nav-item" data-go="sec-exam"><span class="nav-dot" id="examNavDot"></span><span class="ni"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5M9 13l2 2 4-4"/></svg></span><small>امتحاناتي</small></button>
<button class="nav-item" data-go="sec-results"><span class="ni"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0z"/><path d="M7 6H4a3 3 0 0 0 3 3M17 6h3a3 3 0 0 1-3 3"/></svg></span><small>نتايجي</small></button>
<button class="nav-item" data-go="sec-journey"><span class="ni"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/></svg></span><small>رحلتي</small></button>
</nav>`;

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

    rootEl.innerHTML = '<div class="stu-v2">' + V2_TPL + '</div>';
    const q = s => rootEl.querySelector(s);
    const qa = s => [...rootEl.querySelectorAll(s)];
    const set = (s, v) => { const el = q(s); if (el) el.textContent = v; };

    /* الهوية */
    set('.id-row h2', d.name || '');
    set('.av-badge', initial);
    const chips = qa('.id-row .chip');
    if (chips[0]) { if (d.grade) chips[0].textContent = d.grade; else chips[0].remove(); }
    if (chips[1]) { if (d.education && d.education !== 'عام') chips[1].textContent = 'تعليم ' + d.education; else chips[1].remove(); }
    const medal = q('.student-photo');
    if (medal) {
      if (photo) medal.innerHTML = `<img alt="" src="${esc(photo)}" onerror="this.remove()">`;
      else medal.innerHTML = `<b class="init">${esc(initial)}</b>`;
    }
    /* الأرقام على وش الكارنيه */
    const stats = qa('.id-stat');
    if (stats[0]) { stats[0].querySelector('b').innerHTML = (pct == null ? '—' : pct) + '<span style="font-family:Arial,sans-serif;font-size:16px">%</span>'; }
    /* الرقم الوسط («12 من 16») اتشال بقرار المالك: النسبة هي المكان الوحيد اللي بتقول الحضور */
    if (stats[1]) { stats[1].querySelector('b').textContent = streak; }
    /* شارة الامتحان */
    const pill = q('#cardExamPill'); const pillT = q('#cardExamPillText');
    if (pillT) pillT.textContent = stLbl[0];
    if (pill) { pill.className = 'exam-pill ' + stLbl[1]; }
    /* ظهر الكارنيه */
    const rows = qa('.back-row b');
    if (rows[0]) rows[0].innerHTML = (pct == null ? '—' : '<span class="ltr">' + present + ' / ' + tot + '</span> · ' + pct + '%');
    if (rows[1]) rows[1].textContent = nxWhen || 'مفيش';
    if (rows[2]) rows[2].textContent = streak ? 'آخر ' + streak + ' اجتماع حاضر' : 'لسه مفيش سلسلة';
    if (rows[3]) rows[3].innerHTML = best ? '<span class="ltr">' + best.score + ' / ' + best.max + '</span>' : '—';
    set('#backExamState', (open[0] && open[0].title ? open[0].title + ' · ' : '') + stLbl[0]);
    /* الرسالة */
    set('.msg-strip p small', 'رسالة ليك النهاردة يا ' + fn);
    set('#dailyMsg', CHEERS[dayIndex() % CHEERS.length](fn));
    /* العدّاد */
    const cd = q('.count-card');
    if (cd) {
      if (!nx) cd.remove();
      else {
        cd.setAttribute('data-date', nx.date || '');
        cd.setAttribute('data-time', nx.startTime || '');
        set('#cdDate', whenAr(nx.date));
        const note = q('.count-note');
        if (note) note.innerHTML = esc([nx.name, whenAr(nx.date)].filter(Boolean).join(' ')) + (nxTime ? ' الساعة <b>' + esc(nxTime) + '</b>' : '') + ' — مستنينك يا ' + esc(fn);
        if (!nxTime) {
          const grid = q('.count-grid');
          if (grid) grid.innerHTML = `<div class="count-box wide"><b>${esc(whenAr(nx.date))}</b><span>${esc(nx.name || '')}</span></div>`;
        }
      }
    }
    /* المسار */
    const jr = q('#journey');
    if (jr) {
      qa('#journey .jnode').forEach(n => n.remove());
      const allSt = rec.slice().reverse().map(m => {
        const dt = dateAr(m.date), s = STAT[m.status] || ['—', 'warn'];
        return { cls: s[1], pin: dt.d || '', mo: dt.mo || '', lbl: (dt.d || '') + ' ' + (dt.mo || '') };
      });
      if (nx) allSt.push({ cls: 'next', pin: (dateAr(nx.date).d || ''), mo: (dateAr(nx.date).mo || ''), lbl: (dateAr(nx.date).d || '') + ' ' + (dateAr(nx.date).mo || '') });
      /* المسار: على الموبايل زي رسمته بالظبط (أربع محطات ونفس المنحنى)، وعلى العرض
         الواسع كل الاجتماعات اللي معانا بتتوزع على العرض كله والمنحنى بيترسم عليها —
         عشان الكارت الواسع يبان مرسوم لعرضه، مش شخبطة صغيرة في نص أبيض. */
      const HIS_J = { xy: [[10, 75], [37, 58], [63, 40], [88, 37]], d: 'M34 148 C92 62 132 168 178 96 C214 40 262 34 308 72' };
      const drawJourney = () => {
        const jr2 = q('#journey'); if (!jr2) return;
        const wide = (jr2.getBoundingClientRect().width || 300) >= 520;
        const list = wide ? allSt : allSt.slice(-4);
        qa('#journey .jnode, #journey .jmonth').forEach(n => n.remove());
        const n = list.length || 1;
        const xs = list.map((_, i) => (wide && n > 1) ? 6 + (88 * i) / (n - 1) : HIS_J.xy[Math.min(i, 3)][0]);
        const ys = list.map((_, i) => (wide && n > 1) ? 62 - (26 * i) / (n - 1) + 7 * Math.sin(i * 1.6) : HIS_J.xy[Math.min(i, 3)][1]);
        list.forEach((s, i) => {
          const el = document.createElement('div');
          el.className = 'jnode ' + s.cls;
          el.style.left = xs[i].toFixed(1) + '%'; el.style.top = ys[i].toFixed(1) + '%';
          /* المحطة بتحمل اليوم جوه الدايرة بس، والشهر بيتكتب مرة واحدة تحت أول محطة
             فيه — نفس القاعدة على الموبايل والتابلت والكمبيوتر، عشان الكارت ما يتقريش
             بقاعدتين مختلفتين حسب حجم الشباك. */
          el.innerHTML = `<div class="pin">${esc(s.pin)}</div><small>${esc(s.lbl)}</small>`;
          jr2.appendChild(el);
        });
        let d = HIS_J.d;
        if (wide && n > 1) {
          const px = xs.map(x => x * 3.4), py = ys.map(y => y * 1.96);
          d = 'M' + px[0].toFixed(1) + ' ' + py[0].toFixed(1);
          for (let i = 1; i < n; i++) {
            const mx = ((px[i - 1] + px[i]) / 2).toFixed(1);
            d += ' C' + mx + ' ' + py[i - 1].toFixed(1) + ' ' + mx + ' ' + py[i].toFixed(1) + ' ' + px[i].toFixed(1) + ' ' + py[i].toFixed(1);
          }
        }
        const p1 = q('#jpath'), p2 = q('.jpath-bg');
        if (p1) p1.setAttribute('d', d);
        if (p2) p2.setAttribute('d', d);
      };
      drawJourney();
      window.__stuJourneyDraw = drawJourney;
      if (!window.__stuJourneyOn) {
        window.__stuJourneyOn = true;
        let jt;
        window.addEventListener('resize', () => { clearTimeout(jt); jt = setTimeout(() => { if (window.__stuJourneyDraw) window.__stuJourneyDraw(); }, 150); });
      }
      const tr = q('#traveler');
      if (tr) {
        tr.textContent = initial;
        /* نقطة الاسم بتمشي على المسار نفسه لحد آخر محطة، مش واقفة فوق الكارت */
        const path = q('#jpath');
        const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        if (path && path.getTotalLength) {
          const len = path.getTotalLength();
          const place = t => { const pt = path.getPointAtLength(len * t); tr.style.left = (pt.x / 340 * 100) + '%'; tr.style.top = (pt.y / 196 * 100) + '%'; };
          if (reduce) place(0.86);
          else {
            const t0 = performance.now(), dur = 2600;
            const step = now => { const p = Math.min(1, (now - t0) / dur); const e = p < .5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2; place(0.04 + 0.82 * e); if (p < 1) requestAnimationFrame(step); };
            requestAnimationFrame(step);
          }
        }
      }
      const leg = q('.journey-legend');
      if (leg && !nx) { /* مفيش محطة جاية: نشيل مفتاح اللون بتاعها */ const n = leg.querySelectorAll('span')[2]; if (n) n.remove(); }
    } else { const sec = q('#sec-journey'); if (sec) sec.remove(); }
    /* الامتحان */
    const ex = q('.exam-card');
    if (ex) {
      ex.setAttribute('data-state', st.k);
      /* الظرف يفضل مقفول بختمه لحد ما المخدوم يدوس «افتح الامتحان» بنفسه:
         دي فكرة التصميم المعتمد وخطوة الحماية من البدء بضغطة غلط. */
      /* في حالة «مفيش امتحان» الشريحة بتتشال: العنوان لوحده بيقولها، وجملة واحدة معناها جملة واحدة */
      const badge = q('#examBadge');
      if (st.k === 'none') { if (badge) badge.remove(); }
      else { set('#examBadgeText', stLbl[0]); if (badge) badge.className = 'live-badge ' + stLbl[1]; }
      const title = (st.k === 'open' && open[0]) ? open[0].title : (run ? run.title : (st.k === 'soon' && upcoming[0] ? (upcoming[0].title || 'امتحان') : ''));
      set('#examName', title || 'مفيش امتحان دلوقتي');
      const line = q('#examStatusLine');
      const timer = q('#examTimer');
      if (st.k === 'none') {
        /* حالة «مفيش امتحان» جملة واحدة بس: العنوان نفسه بيقولها، فمفيش سطر تاني ولا شرائح */
        if (line) line.remove();
        if (timer) timer.remove();
      } else if (st.k === 'running' || st.k === 'closing') {
        if (line) line.innerHTML = (st.k === 'closing' ? 'خد بالك، فاضل على قفل الامتحان ' : 'الامتحان مفتوح، وفاضل على قفله ') + '<b id="examTimer">' + clockTxt(st.left) + '</b>';
      } else {
        if (line) line.textContent = st.k === 'soon' ? 'الامتحان هيفتح ' + (whenAr(upcoming[0] && upcoming[0].opensOn) || 'قريب') : 'الامتحان مفتوح النهاردة';
        if (timer) timer.remove();
      }
      const meta = q('.exam-meta');
      if (meta && st.k === 'none') { meta.remove(); }
      else if (meta) {
        const exx = (st.k === 'open' && open[0]) ? open[0] : null;
        meta.innerHTML = (exx && exx.count ? `<span>${esc(exx.count)} سؤال</span>` : '') + (exx && exx.durationMin ? `<span>${esc(exx.durationMin)} دقيقة</span>` : '') + '<span>ركّز وابدأ على مهلك</span>';
      }
      const btn = q('#examBtn');
      if (btn) {
        if (st.k === 'none') btn.remove();
        else if (st.k === 'running' || st.k === 'closing') { btn.textContent = st.k === 'closing' ? 'افتح بسرعة قبل ما يخلص' : 'افتح الامتحان'; }
        else if (st.k === 'soon') { btn.remove(); }
        else { btn.textContent = 'افتح الامتحان'; btn.setAttribute('data-exam', open[0].id); }
      }
      const prog = q('#examProgressBar');
      if (prog) prog.style.width = (st.k === 'running' || st.k === 'closing') ? Math.max(4, Math.min(100, Math.round(st.left / 600 * 100))) + '%' : '0%';
    }
    /* الإنجازات */
    const badges = qa('.badges .badge');
    const bData = [
      { cls: 'gold', t: 'سلسلة حضور', s: streak ? 'اجتماعين ورا بعض'.replace('اجتماعين', streak === 2 ? 'اجتماعين' : streak + ' اجتماعات') : 'لسه مفيش' },
      { cls: 'navy', t: 'أعلى نتيجة', s: best ? best.score + ' / ' + best.max : '—' },
      { cls: 'green', t: 'نجم الحضور', s: pct == null ? '—' : pct + '% حضور' }
    ];
    badges.forEach((b, i) => { if (bData[i]) { b.className = 'badge ' + bData[i].cls; const bb = b.querySelector('b'); const ss = b.querySelector('small'); if (bb) bb.textContent = bData[i].t; if (ss) ss.textContent = bData[i].s; } });
    const mile = q('.milestone');
    if (mile) mile.innerHTML = goal ? `هدفك الجاي: <b>${goal.need}</b> اجتماع كمان وتوصل <b>${goal.target}%</b>` : 'أول اجتماع مسجّل يبدأ منه الحساب';
    /* تحدي الشهر: الهدف هو عدد اجتماعات الشهر اللي في البيانات، مش رقم مكتوب.
       الصفوف هي اجتماعات الشهر نفسها بتاريخها وحضورها، والعدّاد من الحضور الحقيقي. */
    const chSec = q('#sec-challenge');
    if (chSec) {
      /* الشهر من يوم القاهرة، زي باقي الصفحة — مش من ساعة الجهاز: تليفون في منطقة تانية
         بيفتح يناير والسيرفر لسه في ديسمبر (أو العكس) عند نص الليل. */
      const todayIsoCairo = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
      const ym = todayIsoCairo.slice(0, 7);
      /* المصدر: HOME.monthMeetings لو السيرفر بيرجّعه (اجتماعات الشهر الحقيقية)،
         وإلا سجلات الحضور بتاعت المخدوم — وساعتها الرقم ده سجلات مش اجتماعات. */
      /* الاجتماع الملغي مش اجتماع يقدر المخدوم يحضره: يطلع من الصفوف ومن المقام،
         وإلا الشريط عمره ما يوصل 100%. */
      const srcList = (HOME && Array.isArray(HOME.monthMeetings)) ? HOME.monthMeetings.filter(m => !m.cancelled) : rec;
      /* شهر فيه اجتماعات بس كلها اتلغت ≠ شهر مفيهوش اجتماعات متسجلة أصلًا. */
      const cancelledMonth = (HOME && Array.isArray(HOME.monthMeetings))
        ? HOME.monthMeetings.filter(m => m.cancelled && (m.date || '').slice(0, 7) === ym).length : 0;
      const byDate = {};
      rec.forEach(m => { if (m.date) byDate[m.date] = m; });
      /* «جاي» معناها الاجتماع لسه مجاش. اجتماع عدّى ومفيش له سجل حالة تانية خالص:
         محدش سجّل حضرته، مش إنه جاي. التاريخ من توقيت القاهرة، زي باقي الصفحة. */
      const todayIso = todayIsoCairo;
      /* السيرفر بيبعت آخر 8 سجلات بس (limit 8 في kt__student_home_base). لو الشهر فيه
         اجتماعات أقدم من أقدم سجل وصلنا، فإحنا مش عارفين حالتها: ما نقولش «لم يُسجّل»
         على حاجة يمكن اتحضرت، وما نعدّهاش في العدّاد كأنها غياب. */
      const oldestRec = rec.reduce((m, r) => (!m || (r.date || '') < m ? (r.date || '') : m), '');
      const recCapped = rec.length >= 8;
      const unknownBefore = recCapped ? oldestRec : '';
      const monthRecs = srcList.filter(m => (m.date || '').slice(0, 7) === ym)
        .map(m => byDate[m.date] || { date: m.date, meeting: m.name || m.meeting || '',
          status: (unknownBefore && (m.date || '') < unknownBefore) ? 'unknown'
            : ((m.date || '') < todayIso ? 'unrecorded' : 'upcoming') })
        .sort((a, b) => (a.date || '').localeCompare(b.date || ''));
      /* المقام بيتعدّ الاجتماعات اللي إحنا عارفين حالتها بس: اللي أقدم من آخر 8 سجلات
         داخلة الصفوف بعلامة «—» ومش داخلة الحساب، وإلا النسبة تبقى أقل من الحقيقة. */
      const total = monthRecs.filter(m => m.status !== 'unknown').length;
      const attended = monthRecs.filter(m => m.status === 'present').length;
      const stepsBox = q('.challenge-steps');
      const cb2 = q('#challengeBar');
      const cn2 = q('#sec-challenge .count-note');
      const chH = q('#sec-challenge h3');
      if (chH) chH.innerHTML = chH.innerHTML.replace(/تحدي الأسبوع ده/, 'تحدي الشهر');
      if (total === 0) {
        /* حالتين مختلفتين، جملتين مختلفتين: «مفيش حاجة اتسجلت» غلط لما الاجتماعات موجودة وملغية. */
        if (stepsBox) stepsBox.innerHTML = cancelledMonth > 0
          ? '<p class="challenge-empty">اجتماعات الشهر ده كلها اتلغت</p>'
          : '<p class="challenge-empty">مفيش اجتماعات متسجلة الشهر ده لسه</p>';
        if (cb2) cb2.style.width = '0%';
        if (cn2) cn2.remove();
      } else {
        if (stepsBox) stepsBox.innerHTML = monthRecs.map(m => {
          const d = dateAr(m.date), done = m.status === 'present';
          const lbl = (d.d || '') + ' ' + (d.mo || '');
          const st = done ? 'حضرت' : (m.status === 'absent' ? 'غبت' : (m.status === 'excused' ? 'مأذون' : (m.status === 'unrecorded' ? 'لم يُسجّل' : (m.status === 'upcoming' ? 'جاي' : '—'))));
          /* 'unknown': أقدم من آخر 8 سجلات، فمش معروف — علامة شرطة مش حكم */
          return '<div class="step' + (done ? ' done' : '') + '"><span class="box">' + (done ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="m5 13 4 4L19 7"/></svg>' : '') + '</span><p>' + esc(m.meeting || 'اجتماع') + '<small>' + esc(lbl) + '</small></p><span class="tag' + (done ? '' : ' wait') + '">' + st + '</span></div>';
        }).join('');
        if (cb2) cb2.style.width = Math.round(attended / total * 100) + '%';
        /* السطر ده بيظهر لما الشهر المعروض نفسه فيه صف مجهول — مش لمجرد إن العضو عنده 8 سجلات،
           وإلا يبقى أثاث دايم على الكارت وهو بيشرح حاجة مش موجودة. */
        const hasUnknown = monthRecs.some(m => m.status === 'unknown');
        if (cn2) cn2.innerHTML = 'حضرت <b>' + attended + ' من ' + total + '</b> اجتماعات الشهر'
          + (hasUnknown ? ' <small>(فيه اجتماعات أقدم من آخر 8 سجلات، حالتها مش معروفة)</small>' : '');
      }
    }
    /* التقويم */
    const grid = q('#calGrid');
    if (grid) {
      const today = new Date(), y = today.getFullYear(), mo = today.getMonth();
      const WD = ['أحد', 'اتنين', 'تلات', 'أربع', 'خميس', 'جمعة', 'سبت'];
      const first = new Date(y, mo, 1).getDay(), dim = new Date(y, mo + 1, 0).getDate();
      const pad = n => (n < 10 ? '0' + n : '' + n);
      const byDate = {};
      rec.forEach(m => { if (m.date) byDate[m.date] = m.status; });
      if (nx) byDate[nx.date] = 'next';
      const todayIso = y + '-' + pad(mo + 1) + '-' + pad(today.getDate());
      /* أسماء أيام التقويم وخلاياه بأسماء الكلاسات اللي في ملفه: dow و cal-day */
      let html = WD.map(w => `<span class="dow">${w}</span>`).join('');
      for (let i = 0; i < first; i++) html += '<span class="cal-day blank" style="background:transparent"></span>';
      for (let day = 1; day <= dim; day++) {
        const iso = y + '-' + pad(mo + 1) + '-' + pad(day);
        const s = byDate[iso];
        const fri = new Date(y, mo, day).getDay() === 5 ? ' fri' : '';
        html += `<span class="cal-day${s ? ' ' + (s === 'next' ? 'next' : (STAT[s] || ['', 'warn'])[1]) : ''}${fri}${iso === todayIso ? ' today' : ''}">${day}</span>`;
      }
      /* الشهر بيقف عند آخره: مفيش خلايا من الشهر اللي بعده جوه شبكة الشهر ده.
         قبل كده كان الاجتماع الجاي (٢ يناير) بيتحط خلية دهبية تحت ٣١ ديسمبر، فكان
         بيتقري كأنه ٢ ديسمبر. الاجتماع الجاي مكانه العدّاد والرحلة، مش شبكة شهر تاني. */
      grid.innerHTML = html;
      const h3 = q('#sec-calendar h3');
      if (h3) h3.innerHTML = h3.innerHTML.replace(/—[^<]*$/, '— ' + MONTHS[mo] + ' ' + y);
    }
    /* النتايج */
    const resSec = q('#sec-results');
    if (resSec) {
      if (!results.length) resSec.remove();
      else {
        qa('#sec-results .grade-row').forEach(n => n.remove());
        results.forEach(r => {
          const dt = dateAr(r.at);
          const el = document.createElement('div');
          el.className = 'grade-row';
          el.innerHTML = `<div class="t"><b>${esc(r.title)}</b><small>${esc((dt.d || '') + ' ' + (dt.mo || ''))}</small></div><span class="score" dir="ltr">${esc(r.score)} / ${esc(r.max)}</span>`;
          if (r.examId) { const b = document.createElement('button'); b.className = 'stu-rv'; b.setAttribute('data-review', r.examId); b.textContent = 'راجع إجاباتك'; el.appendChild(b); }
          resSec.appendChild(el);
        });
      }
    }
    /* نقطة الامتحان على الشريط السفلي */
    const navEx = qa('.bottom-nav .nav-item')[1];
    if (navEx && st.k !== 'none') { const i = document.createElement('i'); i.className = 'dot ' + EX_DOT[st.k]; navEx.appendChild(i); }

    /* ---------- السلوك ---------- */
    /* عدد الكروت في الشبكة: لو فردي، آخر كارت بياخد الصف كامل على التابلت
       عشان ما يفضلش لوحده في نص صف بفراغ جنبه. */
    try {
      const gridN = qa('.content > section.card, .content > .msg-strip').length;
      const ct = q('.content'); if (ct) ct.setAttribute('data-odd', gridN % 2 ? '1' : '0');
    } catch (_) { }
    const card = q('#flipCard');
    if (card) {
      const flip = () => card.classList.toggle('flipped');
      card.addEventListener('click', () => flip());
      card.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); flip(); } });
    }
    let mi = 0;
    const mb = q('#msgBtn'), msg = q('#dailyMsg');
    if (mb && msg) mb.addEventListener('click', () => { mi++; msg.textContent = CHEERS[(dayIndex() + mi) % CHEERS.length](fn); });
    const cdc = q('.count-card');
    if (cdc && cdc.getAttribute('data-time')) {
      const at = new Date(cdc.getAttribute('data-date') + 'T' + cdc.getAttribute('data-time') + ':00');
      const put = (id, v) => { const el = q('#' + id); if (el) el.textContent = v; };
      const tickCd = () => {
        const left = Math.max(0, Math.round((at.getTime() - Date.now()) / 1000));
        const two = n => (n < 10 ? '0' + n : '' + n);
        put('cdD', two(Math.floor(left / 86400))); put('cdH', two(Math.floor((left % 86400) / 3600)));
        put('cdM', two(Math.floor((left % 3600) / 60))); put('cdS', two(left % 60));
      };
      tickCd(); setInterval(tickCd, 1000);
    }
    qa('.bottom-nav .nav-item').forEach(b => b.addEventListener('click', () => {
      qa('.bottom-nav .nav-item').forEach(x => x.classList.toggle('active', x === b));
      const id = b.getAttribute('data-go');
      const target = id && document.getElementById(id);
      if (target && target.scrollIntoView) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }));
    const rb = q('#examBtn');
    if (rb) rb.addEventListener('click', e => {
      const exCard = q('.exam-card');
      if (exCard && !exCard.classList.contains('open')) {
        exCard.classList.add('open');
        rb.textContent = rb.getAttribute('data-exam') ? 'ابدأ الامتحان' : 'كمّل الامتحان';
        return;
      }
      if (rb.getAttribute('data-exam')) {
        /* بدء الامتحان خطوتين دايمًا */
        if (q('.stu-confirm')) return;
        const c = document.createElement('div');
        c.className = 'stu-confirm';
        c.innerHTML = '<p>الامتحان هيبدأ وقته من دلوقتي. متأكد؟</p><button type="button" class="stu-btn gold" data-go="1">ابدأ الامتحان دلوقتي</button><button type="button" class="stu-btn ghost" data-back="1">رجوع</button>';
        rb.parentNode.appendChild(c);
        c.querySelector('[data-go]').addEventListener('click', () => {
          /* التأكيد بيطلع من المسار بأول دوسة: الزرين يتعطلوا والتأكيد يتشال قبل
             أي نداء، فدوسة تانية في نفس اللحظة ما تلاقيش زر شغال (FIX-067) */
          c.querySelectorAll('button').forEach(b => { b.disabled = true; });
          c.remove();
          startExam(rb.getAttribute('data-exam'));
        });
        c.querySelector('[data-back]').addEventListener('click', () => c.remove());
      } else if (ACTIVE && act) startExam(act.examId, rb);
      else resumeExam(run);
    });
    qa('[data-review]').forEach(b => b.addEventListener('click', () => openReview(b.getAttribute('data-review'))));
    /* بوابة الدخول: أول مرة بس، وبس لو الحركة مسموحة، وبتفتح لوحدها كمان */
    try {
      const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const weak = (navigator.hardwareConcurrency || 4) <= 2 || (navigator.deviceMemory || 4) <= 2;
      let seen = false; try { seen = localStorage.getItem('kt_gate_seen') === '1'; } catch (_) { }
      if (!reduce && !weak && !seen) {
        const g = document.createElement('div');
        g.className = 'stu-gate';
        g.innerHTML = '<div class="doors"><i></i><i></i></div><div class="gate-txt"><img src="assets/logo-khedmet-thanawy-sm.png" alt=""><b>أهلًا يا ' + esc(fn) + '</b><p>خدمة ثانوي · كنيسة الملكة والأنبا إبرام بالتحدي</p><small>دوس في أي مكان للتخطي</small></div>';
        rootEl.appendChild(g);
        const open = () => { if (g.classList.contains('open')) return; g.classList.add('open'); try { localStorage.setItem('kt_gate_seen', '1'); } catch (_) { } setTimeout(() => g.remove(), 900); };
        g.addEventListener('click', open);
        setTimeout(open, 6000);
      }
    } catch (_) { }
  }

  /* ---------- الامتحان ---------- */
  const EX = { exam: null, answers: {}, timer: 0, endsAt: 0, submitting: false, starting: false, order: [], optOrder: {}, leaves: [], ep: null, hiddenAt: 0, busy: false, examId: '' };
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
    /* حارس البدء (FIX-067): دوسة تانية قبل ما الرد يرجع ما تبعتش kt_exam_start
       تاني — النداءين كانوا بيتسابقوا على الـinsert والخاسر بياخد attempt_used
       فتترسم «خلّصت الامتحان ده قبل كده» فوق محاولة شغالة. بيتصفّر عند الفشل بس؛
       بعد بدء ناجح الامتحان شغال ومفيش بدء تاني من نفس الصفحة. */
    if (EX.starting) return;
    EX.starting = true;
    const btn = btn0 || rootEl.querySelector(`[data-exam="${CSS.escape(examId)}"]`);
    if (btn) { btn.disabled = true; btn.textContent = 'جارٍ التجهيز…'; }
    let data;
    try { data = await call('kt_exam_start', { p_token: token, p_exam_id: examId }); }
    catch (e) {
      /* سباق جهازين: الجهازين بينادوا في نفس اللحظة، واحد بيكتب الصف والتاني بياخد
         attempt_used — والمحاولة شغالة على الجهاز الأول. النداء التاني بقى بيلاقي الصف
         فبيرجّعها استئناف، فبنسأل مرة واحدة قبل ما نقول «خلّصت»: الرسالة دي مكانها
         المحاولة المتسلّمة بس، مش محاولة شغالة. */
      if (e && e.message === 'attempt_used') {
        /* الفاصل ثابت 400ms كان تخمين على سرعة الشبكة، وعلى نت الموبايل البطيء الصف
           ممكن يتكتب بعدها. بنسأل بفواصل بتكبر، وبحد أقصى أربع محاولات (~3.25s)، وبعدها
           بنسلّم: محاولة متسلّمة فعلًا ما ينفعش تفضل بتلف. */
        const gaps = [250, 500, 1000, 1500];
        for (let i = 0; i < gaps.length; i++) {
          await new Promise(r => setTimeout(r, gaps[i]));
          try { data = await call('kt_exam_start', { p_token: token, p_exam_id: examId }); e = null; break; }
          catch (e2) { e = e2; if (!e2 || e2.message !== 'attempt_used') break; }
        }
      }
      if (!data) {
        EX.starting = false;
        const msgs = { exam_closed: 'الامتحان ده مش متاح دلوقتي.', attempt_used: 'انت خلّصت الامتحان ده قبل كده. تقدر تشوف درجتك في نتايجك.', not_found: 'الامتحان ده مش موجود.', server: 'حصلت مشكلة. جرب تاني.' };
        fail('مش متاح', msgs[e.message] || msgs.server); return;
      }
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
