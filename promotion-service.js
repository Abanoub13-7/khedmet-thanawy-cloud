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

  /* التحديد اليدوي: كل الأسماء متعلمة افتراضيًا، واللي بيتشال بيتسجّل بكوده ويفضل
     مستثنى بالاسم في «المستثنيين». اللي بيتنفّذ هو القايمة بعد الشيل — والسيرفر
     ما بياخدش غير اللي فيها، فمخدوم مش في الدفعة ما بيتلمسش أصلًا. */
  const MANUAL_WHY = 'اتشال من الدفعة يدويًا';
  function withTicks(p, unticked) {
    const off = unticked instanceof Set ? unticked : new Set(unticked || []);
    const keep = m => !off.has(String(m.id));
    const moves = ((p && p.moves) || []).filter(keep);
    const graduating = ((p && p.graduating) || []).filter(keep);
    const dropped = ((p && p.moves) || []).concat((p && p.graduating) || [])
      .filter(m => off.has(String(m.id)))
      .map(m => ({ id: m.id, name: m.name, from: m.from, why: MANUAL_WHY, manual: true }));
    const byFrom = {};
    ORDER.forEach(g => { byFrom[g] = moves.filter(m => m.from === g).length; });
    return Object.assign({}, p, {
      moves, graduating, byFrom,
      excluded: ((p && p.excluded) || []).concat(dropped),
      ticked: moves.length + graduating.length,
      unticked: dropped.length,
      untickedNames: dropped.map(m => m.name),
    });
  }

  /* رقم إصدار كل صف وقت المراجعة. السيرفر بيرفض الدفعة كلها لو الصف اتغيّر بعده
     (خادم سجّل من جهاز أوفلاين، أو حد عدّل من تاب تاني). */
  function attachRevs(moves, revs) {
    const map = revs || {};
    return moves.map(m => {
      const out = { id: m.id, from: m.from, to: m.to };
      /* نفس قاعدة revsComplete: صفر رقم إصدار حقيقي. الدالة مش على مسار التنفيذ
         (المجمّد هو اللي بيتنادى)، بس ما ينفعش تفضل نسخة من القاعدة الغلط. */
      if (Object.prototype.hasOwnProperty.call(map, m.id) && Number.isFinite(Number(map[m.id]))) out.rev = Number(map[m.id]);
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

  /* سجل الترقية المحفوظ على السيرفر (kt_settings.'promotionRun:<year>'). */
  function lastRunOf(st, year) {
    const s = (st && st.settings) || {};
    const r = s['promotionRun:' + String(year || '')];
    return r && typeof r === 'object' ? r : null;
  }

  /* التراجع: نفس شروط السيرفر بالحرف (kt_unpromote) — أول اجتماع أو جولة بدأت بعد
     الترقية، وبحد أقصى ١٤ يوم. الرفض بيسمّي السبب، مش «مقدرش». */
  function undoState(st, runAt, nowMs, undoneAt) {
    const now = Number.isFinite(nowMs) ? nowMs : Date.now();
    /* ترقية اترجعت خلاص: مفيش زر تراجع، والشاشة بتقول امتى — السيرفر بيرفض كمان */
    if (undoneAt) {
      const d = String(undoneAt).slice(0, 16).replace('T', ' ');
      return { allowed: false, undone: true, undoneAt, reason: 'الترقية دي اترجعت يوم ' + d, until: null, blockers: [] };
    }
    const at = Date.parse(String(runAt || ''));
    if (!Number.isFinite(at)) return { allowed: false, reason: 'مفيش ترقية مسجّلة — مفيش حاجة تترجع', until: null, blockers: [] };
    const capMs = at + UNDO_DAYS * 24 * 60 * 60 * 1000;
    const blockers = [];
    const runDay = new Date(at).toISOString().slice(0, 10);
    ((st && st.meetings) || []).forEach(m => {
      if (!m) return;
      const started = Date.parse(String(m.startedAt || m.attendanceStartedAt || ''));
      const done = ['in_progress', 'completed', 'legacy_approved'].indexOf(String(m.lifecycle || '')) >= 0;
      const name = String(m.name || m.date || '');
      if (Number.isFinite(started) && started > at) blockers.push({ kind: 'meeting', name });
      else if (done && String(m.date || '') > runDay) blockers.push({ kind: 'meeting', name });
    });
    /* الجولة بتمنع بالوقت اللي بدأت فيه، مش بحالتها دلوقتي: جولة بدأت بعد الترقية
       واتقفلت بعدها لسه بتعرقل التراجع — البنود اشتغلت على الصفوف الجديدة. */
    ((st && st.rounds) || []).forEach(r => {
      if (!r) return;
      const started = Date.parse(String(r.startedAt || r.createdAt || ''));
      if (Number.isFinite(started) && started > at) blockers.push({ kind: 'round', name: String(r.name || '') });
    });
    if (blockers.length) {
      const b = blockers[0];
      return { allowed: false, reason: 'بدأ ' + (b.kind === 'round' ? 'جولة' : 'اجتماع') + ' بعد الترقية: ' + b.name + ' — التراجع مابعدش متاح', until: null, blockers };
    }
    if (now >= capMs) return { allowed: false, reason: 'عدّت ' + UNDO_DAYS + ' يوم على الترقية (' + runDay + ') — التراجع مابعدش متاح', until: new Date(capMs).toISOString(), blockers: [] };
    return { allowed: true, reason: '', until: new Date(capMs).toISOString(), blockers: [] };
  }

  /* أرقام الإصدارات إلزامية: بند من غير rev معناه إن حارس الطابور القديم مالوش قيمة،
     فالشاشة ما بتنفّذش وبالسيرفر بيرفض كمان. */
  function revsComplete(p, revs) {
    const all = ((p && p.moves) || []).concat((p && p.graduating) || []);
    if (!revs || !all.length) return false;
    /* rev = 0 رقم إصدار حقيقي (صف عمره ما اتعدّل من ساعة ما اتزرع)، مش «مفيش رقم».
       اللي ما ينفعش هو صف مفيهوش قيمة أصلًا أو قيمة مش رقم. */
    return all.every(m => Object.prototype.hasOwnProperty.call(revs, m.id) && Number.isFinite(Number(revs[m.id])));
  }

  /* القايمة المجمّدة: المعاينة اللي المستخدم شافها بالظبط، بأرقام إصداراتها.
     التنفيذ بيمشي على دي — مش على إعادة بناء بعد ما يدخل الرمز، فمخدوم اتضاف
     بعد المعاينة ما بيدخلش، ومخدوم اتعدّل بيعمل رفض على السيرفر. */
  function freeze(p, revs, year) {
    if (!p || !revsComplete(p, revs)) return null;
    const pack = (list, to) => list.map(m => ({ id: m.id, name: m.name, from: m.from, to: to || m.to, rev: Number(revs[m.id]) }));
    return {
      year: String(year || ''),
      moves: pack((p.moves || [])),
      graduating: pack((p.graduating || []), 'graduated'),
      excluded: (p.excluded || []).slice(),
      at: new Date().toISOString(),
    };
  }

  /* السنة مقفولة بس لو الترقية مسجّلة ولسه ما اترجعتش — نفس شرط السيرفر. */
  function yearBlocked(st, year) {
    const r = lastRunOf(st, year);
    return !!(r && !r.undoneAt);
  }

  /* حالة التراجع لسنة معيّنة، من سجلها المحفوظ — بما فيها إنها اترجعت خلاص. */
  function undoFor(st, year, nowMs) {
    const rec = lastRunOf(st, year);
    if (!rec) return null;
    return undoState(st, rec.at, nowMs, rec.undoneAt);
  }

  /* حالة التراجع من السجل اللي في الإيد مباشرة — مش من settings، لأن السجل ممكن
     يكون لسه ما وصلش للعميل بعد التنفيذ (kt_pull بيتأخر أو بيرجع نسخة قديمة). */
  function undoOf(st, rec, nowMs) {
    if (!rec || !rec.at) return null;
    return undoState(st, rec.at, nowMs, rec.undoneAt);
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

  root.KTPromotion = { ORDER, GRADUATED, GRADUATED_AR, UNDO_DAYS, MANUAL_WHY, withTicks, plan, attachRevs, servantGaps, openRounds, undoState, undoFor, undoOf, lastRunOf, revsComplete, yearBlocked, freeze, preflight, gradeIssues, isTest, nameOf, gradeOf };
})(typeof window !== 'undefined' ? window : globalThis);
