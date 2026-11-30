/* خدمة ثانوي — حساب نقاط المسابقات (contest-service.js)
 * المسابقة تُخزَّن داخل settings.contests (مصفوفة)، فتدخل في الحفظ والنسخ الاحتياطي بدون مخزن جديد.
 * النقاط = نقاط الحضور (تلقائية من سجلات الاجتماعات في الفترة) + بونص الالتزام + درجات الاختبارات المُدخلة. */
(function (root) {
  'use strict';
  const DEFAULT_RULES = { present: 10, excused: 3, streakN: 4, streakBonus: 5 };
  const DEFAULT_EXAM = { max: 10, points: 30 };
  const num = (v, d) => { const n = Number(v); return Number.isFinite(n) && n >= 0 ? n : d; };
  const r1 = n => Math.round(n * 10) / 10;
  const todayLocal = () => { const t = new Date(); return t.getFullYear() + '-' + String(t.getMonth() + 1).padStart(2, '0') + '-' + String(t.getDate()).padStart(2, '0'); };
  const uid = p => p + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6);

  function list(state) { const s = state.settings = state.settings || {}; if (!Array.isArray(s.contests)) s.contests = []; return s.contests; }
  const TEAM_COLORS = ['#C0392B', '#1F6FB5', '#2E8B57', '#E08A00', '#7B4BB7', '#0E8F8F', '#C2185B', '#5D4037'];
  const TEAM_NAMES = ['الفريق الأول', 'الفريق الثاني', 'الفريق الثالث', 'الفريق الرابع', 'الفريق الخامس', 'الفريق السادس', 'الفريق السابع', 'الفريق الثامن', 'الفريق التاسع', 'الفريق العاشر', 'الفريق الحادي عشر', 'الفريق الثاني عشر'];
  const MAX_TEAMS = 12;
  function newTeam(i, name) { return { id: uid('T'), name: String(name || TEAM_NAMES[i] || 'فريق ' + (i + 1)).trim(), color: TEAM_COLORS[i % TEAM_COLORS.length], members: [] }; }
  function isTeams(c) { return c && c.type === 'teams'; }
  function teamOf(c, sid) { return (c.teams || []).find(t => t.members.includes(sid)) || null; }
  /* قاعدة: المخدوم في فريق واحد فقط داخل المسابقة. opts.move = نقله من فريقه الحالي. */
  function addMember(c, teamId, sid, opts) {
    const t = (c.teams || []).find(x => x.id === teamId); if (!t) return { kind: 'noteam' };
    const cur = teamOf(c, sid);
    if (cur && cur.id === t.id) return { kind: 'dup', team: t, from: cur };
    if (cur && !(opts && opts.move)) return { kind: 'other', team: t, from: cur };
    if (maxOf(c, t) && t.members.length >= maxOf(c, t)) return { kind: 'full', team: t, max: maxOf(c, t) };
    if (cur) cur.members = cur.members.filter(x => x !== sid);
    t.members.push(sid); return { kind: 'ok', team: t, from: cur };
  }
  /* الحد الأقصى لأعضاء الفريق: اختياري (0 = بدون حد). حد الفريق أولًا ثم حد المسابقة. */
  function maxOf(c, t) { const v = Math.floor(Number(t && t.max != null && t.max !== '' ? t.max : c.maxPerTeam)); return v > 0 ? v : 0; }
  function removeMember(c, sid) { (c.teams || []).forEach(t => { t.members = t.members.filter(x => x !== sid); }); }
  function validateTeamName(c, name, exceptId) {
    const n = String(name || '').trim(); if (!n) return 'اكتب اسم الفريق.';
    if ((c.teams || []).some(t => t.id !== exceptId && t.name === n)) return 'اسم الفريق «' + n + '» مكرر. اختار اسم مختلف.'; return null;
  }
  function create(o) {
    const teams = o.type === 'teams' ? (o.teamNames && o.teamNames.length ? o.teamNames : [null, null]).slice(0, MAX_TEAMS).map((n, i) => newTeam(i, n)) : [];
    return { id: uid('C'), type: o.type === 'teams' ? 'teams' : 'individual', maxPerTeam: Math.max(0, Math.floor(Number(o.maxPerTeam) || 0)), teams, name: String(o.name || '').trim(), from: o.from, to: o.to, createdAt: new Date().toISOString(),
      rules: { ...DEFAULT_RULES }, prizes: ['', '', ''], exams: [], scores: {} };
  }
  function normalize(c) {
    c.type = c.type === 'teams' ? 'teams' : 'individual'; c.maxPerTeam = Math.max(0, Math.floor(Number(c.maxPerTeam) || 0));
    if (!Array.isArray(c.teams)) c.teams = [];
    const seen = new Set(); c.teams = c.teams.filter(t => t && t.id).map(t => { t.name = String(t.name || 'فريق'); t.color = t.color || TEAM_COLORS[0]; t.members = (Array.isArray(t.members) ? t.members : []).filter(id => id && !seen.has(id) && seen.add(id)); return t; });
    c.rules = { ...DEFAULT_RULES, ...(c.rules || {}) }; c.prizes = Array.isArray(c.prizes) ? c.prizes.slice(0, 3) : ['', '', '']; while (c.prizes.length < 3) c.prizes.push('');
    c.exams = Array.isArray(c.exams) ? c.exams : []; c.scores = c.scores && typeof c.scores === 'object' ? c.scores : {}; return c;
  }
  function validateRange(from, to) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from || '') || !/^\d{4}-\d{2}-\d{2}$/.test(to || '')) return 'اكتب تاريخ البداية والنهاية.';
    if (to < from) return 'تاريخ النهاية لازم يكون بعد البداية أو نفس اليوم.'; return null;
  }
  function status(c, today) { today = today || todayLocal(); return today < c.from ? 'upcoming' : today > c.to ? 'ended' : 'active'; }
  function heldMeetings(c, st) {
    return st.meetings.filter(m => m.date >= c.from && m.date <= c.to && KTMeeting.recordsOf(m, st).size > 0).sort((a, b) => (a.date + (a.startTime || '')).localeCompare(b.date + (b.startTime || '')) || String(a.id).localeCompare(String(b.id)));
  }
  function examPoints(ex, score) { if (score == null || score === '') return 0; const mx = num(ex.max, DEFAULT_EXAM.max) || 1; return r1(Math.min(Number(score), mx) / mx * num(ex.points, DEFAULT_EXAM.points)); }

  function compute(c, st) {
    normalize(c); const R = c.rules, meetings = heldMeetings(c, st);
    const studs = st.students.filter(s => s.active !== false);
    const byId = new Map(studs.map(s => [s.id, { student: s, att: 0, bonus: 0, exam: 0, presentCount: 0, excusedCount: 0, heldCount: 0, streak: 0, bestStreak: 0, examsTaken: 0 }]));
    meetings.forEach(m => {
      const rec = KTMeeting.recordsOf(m, st), exp = new Set(KTMeeting.expectedStudents(m, st).map(x => x.id));
      byId.forEach((row, id) => {
        if (!exp.has(id) && !rec.has(id)) return; row.heldCount++;
        const v = rec.get(id);
        if (v === 'present') {
          row.presentCount++; row.att += num(R.present, 0); row.streak++; row.bestStreak = Math.max(row.bestStreak, row.streak);
          if (num(R.streakN, 0) > 0 && row.streak % num(R.streakN, 0) === 0) row.bonus += num(R.streakBonus, 0);
        } else { if (v === 'excused') { row.excusedCount++; row.att += num(R.excused, 0); } row.streak = 0; }
      });
    });
    c.exams.forEach(ex => { const sc = c.scores[ex.id] || {}; byId.forEach((row, id) => { if (sc[id] != null && sc[id] !== '') { row.exam += examPoints(ex, sc[id]); row.examsTaken++; } }); });
    const rows = [...byId.values()].map(r => ({ ...r, att: r1(r.att), bonus: r1(r.bonus), exam: r1(r.exam), total: r1(r.att + r.bonus + r.exam) }));
    rows.sort((a, b) => b.total - a.total || b.presentCount - a.presentCount || String(a.student.name).localeCompare(String(b.student.name), 'ar'));
    /* التعادل في النقط = نفس المركز، والمركز اللي بعده بيكمّل من غير قفز (ترتيب متتالي: 1،1،2،3). الحضور والاسم للترتيب جوه المركز بس. */
    rows.forEach((r, i) => { const p = rows[i - 1]; r.rank = !p ? 1 : p.total === r.total ? p.rank : p.rank + 1; });
    return { rows, meetings: meetings.length, maxPoints: r1(meetings.length * num(R.present, 0) + (num(R.streakN, 0) > 0 ? Math.floor(meetings.length / num(R.streakN, 0)) * num(R.streakBonus, 0) : 0) + c.exams.reduce((s, e) => s + num(e.points, 0), 0)) };
  }
  /* ترتيب الفرق: إجمالي الفريق = مجموع نقط أعضائه (من نفس حساب الأفراد). نقاط الفريق المشتركة تُضاف في مرحلة النقط. */
  function computeTeams(c, st, res) {
    normalize(c); res = res || compute(c, st);
    const byId = new Map(res.rows.map(r => [r.student.id, r]));
    const inTeam = new Map(); c.teams.forEach(t => t.members.forEach(m => inTeam.set(m, t)));
    const teams = c.teams.map(t => {
      const mem = t.members.map(id => byId.get(id)).filter(Boolean);
      const sum = k => r1(mem.reduce((s, r) => s + r[k], 0));
      const total = sum('total');
      return { team: t, members: mem, count: mem.length, total, avg: mem.length ? r1(total / mem.length) : 0, att: sum('att'), bonus: sum('bonus'), exam: sum('exam'), presentCount: mem.reduce((s, r) => s + r.presentCount, 0), max: maxOf(c, t) };
    });
    teams.sort((a, b) => b.total - a.total || b.presentCount - a.presentCount || String(a.team.name).localeCompare(String(b.team.name), 'ar'));
    teams.forEach((r, i) => { const p = teams[i - 1]; r.rank = !p ? 1 : p.total === r.total ? p.rank : p.rank + 1; });
    /* المتميزون: أعضاء الفرق فقط، بترتيب جديد بينهم */
    const rows = res.rows.filter(r => inTeam.has(r.student.id)).map(r => ({ ...r, team: inTeam.get(r.student.id) }));
    rows.forEach((r, i) => { const p = rows[i - 1]; r.rank = !p ? 1 : p.total === r.total ? p.rank : p.rank + 1; });
    return { teams, individuals: { ...res, rows } };
  }

  /* ---------- ربط الامتحانات الأونلاين بالمسابقة ----------
     الامتحان المربوط بيدخل المسابقة كاختبار عادي بالظبط (c.exams + c.scores)، فالحساب واحد: درجة / الدرجة الكاملة × قيمة الاختبار.
     الفرق إن الدرجات بتتسحب تلقائي من السيرفر (applyAttempts) بدل ما تتكتب بالإيد. علامة online/examId هي الفرق الوحيد. */
  const overlaps = (c, from, to) => !!from && !!to && c.from <= to && c.to >= from;
  function onlineEntry(c, examId) { return (c.exams || []).find(e => e.online && e.examId === examId) || null; }
  function linkOf(st, examId) { for (const c of list(st)) { const e = onlineEntry(c, examId); if (e) return { contest: c, entry: e }; } return null; }
  function overlapping(st, from, to) { return list(st).filter(c => overlaps(c, from, to)); }
  const hasScores = (c, e) => Object.keys((c.scores && c.scores[e.id]) || {}).length > 0;
  function linkExam(c, exam, points) {
    normalize(c);
    const mx = Math.max(1, (exam.questions || []).length);
    let e = onlineEntry(c, exam.id);
    if (!e) { e = { id: 'OX-' + exam.id, examId: exam.id, online: true, name: '', max: mx, points: DEFAULT_EXAM.points, date: '' }; c.exams.push(e); }
    e.name = exam.title || 'امتحان'; if (!hasScores(c, e)) e.max = mx; e.points = num(points, DEFAULT_EXAM.points); e.date = exam.closesOn || exam.opensOn || '';
    return e;
  }
  function unlinkExam(st, examId, exceptContestId) {
    list(st).forEach(c => {
      if (c.id === exceptContestId) return; normalize(c);
      const e = onlineEntry(c, examId); if (!e) return;
      c.exams = c.exams.filter(x => x !== e); delete c.scores[e.id];
    });
  }
  /* بيحط درجات اللي سلّموا بس. المقام (e.max) بيتثبّت أول ما تتسجل درجات. كل محاولة بتتحوّل بالنسبة لدرجتها الكاملة المحفوظة وقت التسليم
     (score/max المحفوظين في المحاولة)، فنقط اللي اتكسبت ما بتتغيرش لو عدد الأسئلة اتعدّل بعد كده. بيرجع true لو فيه تغيير. */
  function applyAttempts(c, e, attempts) {
    const m = {}; let mixed = false;
    (attempts || []).forEach(a => {
      if (!a || !a.submittedAt || a.score == null || !a.studentId) return;
      let v = Number(a.score); if (!Number.isFinite(v)) return;
      const am = Number(a.max); if (am > 0 && am !== Number(e.max)) { v = Math.round(v / am * Number(e.max) * 10000) / 10000; mixed = true; }
      m[a.studentId] = v;
    });
    const prev = JSON.stringify(c.scores[e.id] || {}) + !!e.mixed; c.scores[e.id] = m; if (mixed) e.mixed = true; else delete e.mixed;
    return JSON.stringify(m) + !!e.mixed !== prev;
  }
  /* ---------- لقطة الترتيب لصفحة الطالب ----------
     صفحة الطالب (من غير تسجيل دخول) مبتشوفش حساب المسابقة، فالتطبيق بيحسب الترتيب ويحط لقطة صغيرة (c.pub) جوه المسابقة:
     ترتيب كل متسابق بنقاط أكبر من صفر (بنفس حساب شاشة الترتيب). الطالب بيشوف ترتيبه هو بس، من غير أسماء زمايله.
     اللقطة بتتحدّث لما المسؤول يفتح المسابقة (مش لحظي). */
  function publish(c, st) {
    normalize(c);
    const res = compute(c, st), teams = isTeams(c);
    const tr = teams ? computeTeams(c, st, res) : null;
    const rows = (teams ? tr.individuals.rows : res.rows).filter(r => r.total > 0);
    const r = {}; rows.forEach(x => { r[x.student.id] = [x.rank, x.total, rows.filter(y => y.total > x.total).length]; });
    const pub = { v: 1, n: rows.length, r };
    if (teams) {
      const tl = tr.teams.filter(t => t.total > 0), t = {};
      tl.forEach(tm => tm.team.members.forEach(id => { if (r[id]) t[id] = [tm.rank, tl.length, tm.team.name]; }));
      pub.t = t;
    }
    return pub;
  }
  /* بيحدّث c.pub لو الترتيب اتغيّر أو عدّى أكتر من ساعة على آخر تحديث؛ بيرجع true لو محتاج حفظ. */
  function refreshPub(c, st, now) {
    now = now || Date.now();
    const next = publish(c, st), old = c.pub, same = old && JSON.stringify({ n: old.n, r: old.r, t: old.t }) === JSON.stringify({ n: next.n, r: next.r, t: next.t });
    if (same && now - Date.parse(old.at || 0) < 3600000) return false;
    next.at = new Date(now).toISOString(); c.pub = next; return true;
  }
  root.KTContest = { publish, refreshPub, hasScores, overlaps, onlineEntry, linkOf, overlapping, linkExam, unlinkExam, applyAttempts,  maxOf, computeTeams, TEAM_COLORS, TEAM_NAMES, MAX_TEAMS, newTeam, isTeams, teamOf, addMember, removeMember, validateTeamName, DEFAULT_RULES, DEFAULT_EXAM, list, create, normalize, validateRange, status, compute, examPoints, heldMeetings, todayLocal, uid, num };
})(window);

