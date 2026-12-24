/* خدمة ثانوي — ترقية السنة (promotion-service.js)
   منطق خالص، بيتنادى من الشاشة (promotion-ui.js) وبيتفحص من طبقة الوحدة مباشرة.
   القرارات المقفولة (٢٤ ديسمبر ٢٠٢٦، صاحب الخدمة):
     - الخدام مابيتحركوش مع الدفعة؛ التوزيعة بتتعاد يدويًا، والشاشة بتوريه الفصول اللي بقيت بلا خادم.
     - التراجع لحد أول اجتماع أو جولة تبدأ بعد الترقية، وبحد أقصى ١٤ يوم — أيهما أقرب.
     - الجولة المفتوحة مابتوقفش الترقية؛ بتظهر كتحذير بعدد بنودها، وبنودها بتحتفظ بصفها.
     - الكارنيهات والـQR ما بيتلمسوش: الترقية بتغيّر بيانات المخدوم بس.
     - غير النشط والمتخرج ما بيظهروش في قوايم الترقية أصلًا، وما بيتفعّلوش تلقائيًا.
   كل الأرقام اللي الشاشة بتعرضها بتطلع من الدوال دي، عشان الفحص يقيس نفس اللي المستخدم شايفه. */
(function (root) {
  const ORDER = ['أولى ثانوي', 'تانية ثانوي', 'تالتة ثانوي'];
  const GRADUATED = 'graduated';
  const GRADUATED_AR = 'متخرج';
  const UNDO_DAYS = 14;

  const nameOf = s => String((s && s.name) || '').trim() || 'بلا اسم';
  const isTest = s => /^P-T/.test(String((s && s.id) || '')) || (s && s.test === true);
  const gradeOf = s => String((s && s.grade) || '').trim();

  /* الصفوف اللي مش من التلاتة المعروفة: بتتستثنى وتتسمّى، مش بتتخمّن.
     القيمة اللي فيها مسافات زيادة بتتصلّح وتتحسب، وبتتسجّل في gradeIssues. */
  function gradeIssues(st) {
    const out = [];
    ((st && st.students) || []).forEach(s => {
      const raw = String((s && s.grade) || '');
      const clean = raw.trim();
      if (!clean) return;
      if (ORDER.indexOf(clean) >= 0 && raw !== clean) out.push({ id: s.id, name: nameOf(s), raw, clean, why: 'مسافات زيادة في الصف' });
    });
    return out;
  }

  /* الخطة: مين بيتنقل لمين، مين بيتخرج، مين مستثنى وليه، ومين خارج القوايم خالص. */
  function plan(st, opts) {
    const o = opts || {};
    const students = (st && st.students) || [];
    const moves = [], graduating = [], excluded = [];
    const hidden = { inactive: 0, graduated: 0 };
    students.forEach(s => {
      if (!s) return;
      if (String(s.status || '') === GRADUATED) { hidden.graduated++; return; }
      if (s.active === false) { hidden.inactive++; return; }
      if (isTest(s)) { excluded.push({ id: s.id, name: nameOf(s), why: 'طالب اختبار' }); return; }
      const g = gradeOf(s);
      const i = ORDER.indexOf(g);
      if (i < 0) { excluded.push({ id: s.id, name: nameOf(s), why: 'صف غير معروف: ' + (g || 'فاضي') }); return; }
      if (i === ORDER.length - 1) { graduating.push({ id: s.id, name: nameOf(s), from: g, to: GRADUATED }); return; }
      moves.push({ id: s.id, name: nameOf(s), from: g, to: ORDER[i + 1] });
    });
    const byFrom = {};
    ORDER.forEach(g => { byFrom[g] = moves.filter(m => m.from === g).length; });
    return { year: String(o.year || ''), moves, graduating, excluded, hidden, byFrom, issues: gradeIssues(st) };
  }

  /* رقم إصدار كل صف وقت المراجعة. السيرفر بيرفض الدفعة كلها لو الصف اتغيّر بعده
     (خادم سجّل من جهاز أوفلاين، أو حد عدّل من تاب تاني). */
  function attachRevs(moves, revs) {
    const map = revs || {};
    return moves.map(m => {
      const r = map[m.id];
      const out = { id: m.id, from: m.from, to: m.to };
      if (Number.isFinite(Number(r)) && Number(r) > 0) out.rev = Number(r);
      return out;
    });
  }

  /* الفصول اللي بقت بلا خادم بعد الترقية: لكل اجتماع لسه مابدا(end)ش، كل صف فيه مخدومين
     ومفيش ولا فصل متخصّص له خادم. الخدام نفسهم ما بيتحركوش — ده اللي بيعرضه للامين
     عشان يعيد التوزيعة. */
  function servantGaps(st, p) {
    const gaps = [];
    const students = (st && st.students) || [];
    const meetings = (st && st.meetings) || [];
    const after = p || plan(st, {});
    const willHave = {};
    ORDER.forEach(g => { willHave[g] = 0; });
    after.moves.forEach(m => { willHave[m.to] = (willHave[m.to] || 0) + 1; });
    /* اللي بيتخرج مابيشغلش فصل جديد؛ اللي بيفضل في نفس الصف (تالتة) لسه في فصله. */
    const graduatingIds = new Set((after.graduating || []).map(g => g.id));
    students.forEach(s => {
      if (s && s.active !== false && String(s.status || '') !== GRADUATED && !graduatingIds.has(s.id)) {
        const g = gradeOf(s);
        if (ORDER.indexOf(g) === ORDER.length - 1) willHave[g] = (willHave[g] || 0) + 1;
      }
    });
    meetings.forEach(m => {
      const lc = String((m && m.lifecycle) || '');
      if (lc === 'completed' || lc === 'legacy_approved' || m.status === 'cancelled') return;
      const assigned = new Set(((m && m.classAssignments) || []).filter(c => c && c.servantId).map(c => String(c.grade || '')));
      ORDER.forEach(g => {
        if (!willHave[g]) return;
        if (assigned.has(g)) return;
        gaps.push({ meetingId: m.id, meetingName: String(m.name || m.date || ''), grade: g, students: willHave[g] });
      });
    });
    return gaps;
  }

  /* الجولات المفتوحة: الترقية بتعدي، بس بتحذير بعدد البنود. البنود بتحتفظ بالصف اللي اتكتبت بيه. */
  function openRounds(st) {
    return ((st && st.rounds) || []).filter(r => r && r.status === 'open')
      .map(r => ({ id: r.id, name: String(r.name || ''), items: ((r.items) || []).length, from: r.from || '', to: r.to || '' }));
  }

  /* التراجع: لحد أول اجتماع بدأ أو أول جولة بدأت بعد الترقية، وبحد أقصى ١٤ يوم. */
  function undoState(st, runAt, nowMs) {
    const now = Number.isFinite(nowMs) ? nowMs : Date.now();
    const at = Date.parse(String(runAt || ''));
    if (!Number.isFinite(at)) return { allowed: false, reason: 'مفيش سجل ترقية', until: null };
    const capMs = at + UNDO_DAYS * 24 * 60 * 60 * 1000;
    const blockers = [];
    ((st && st.meetings) || []).forEach(m => {
      const started = Date.parse(String((m && (m.startedAt || m.attendanceStartedAt)) || ''));
      if (Number.isFinite(started) && started > at) blockers.push({ kind: 'meeting', name: String(m.name || m.date || '') });
      else if (!Number.isFinite(started) && String((m && m.lifecycle) || '') === 'in_progress') {
        const d = Date.parse(String((m && m.date) || ''));
        if (Number.isFinite(d) && d > at) blockers.push({ kind: 'meeting', name: String(m.name || m.date || '') });
      }
    });
    ((st && st.rounds) || []).forEach(r => {
      const started = Date.parse(String((r && (r.startedAt || r.createdAt)) || ''));
      if (r && r.status === 'open' && Number.isFinite(started) && started > at) blockers.push({ kind: 'round', name: String(r.name || '') });
    });
    if (blockers.length) return { allowed: false, reason: 'بدأ ' + (blockers[0].kind === 'round' ? 'جولة' : 'اجتماع') + ' بعد الترقية: ' + blockers[0].name, until: null, blockers };
    if (now >= capMs) return { allowed: false, reason: 'عدّت ' + UNDO_DAYS + ' يوم على الترقية', until: new Date(capMs).toISOString(), blockers: [] };
    return { allowed: true, reason: '', until: new Date(capMs).toISOString(), blockers: [] };
  }

  /* كل أسباب الرفض قبل التنفيذ، في مكان واحد، عشان الشاشة تقول السبب مش تختفي. */
  function preflight(ctx) {
    const c = ctx || {};
    const out = [];
    if (!c.admin) out.push('ترقية السنة لأمين الخدمة بس');
    if (!String(c.year || '').match(/^[0-9]{4}$/)) out.push('سنة الترقية لازم تكون سنة زي 2027');
    if (!c.plan || !((c.plan.moves || []).length + (c.plan.graduating || []).length)) out.push('مفيش أسماء في قايمة الترقية');
    if (c.pending > 0) out.push('فيه ' + c.pending + ' تعديل لسه في طابور الجهاز — ارفعهم قبل الترقية');
    if (c.online === false) out.push('الترقية أونلاين بس — النت مش موجود');
    if (c.alreadyRun) out.push('ترقية ' + c.year + ' اتعملت قبل كده — مش هتتنفذ مرتين');
    return out;
  }

  root.KTPromotion = { ORDER, GRADUATED, GRADUATED_AR, UNDO_DAYS, plan, attachRevs, servantGaps, openRounds, undoState, preflight, gradeIssues, isTest, nameOf, gradeOf };
})(typeof window !== 'undefined' ? window : globalThis);
