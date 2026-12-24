/* خدمة ثانوي — خدمة الاجتماع الموحّد (meeting-service.js)
 *
 * الاجتماع كيان واحد (meetings[]) يحمل: بياناته + توزيعته (segments / classAssignments) + حالته (lifecycle) + بيانات الاعتماد.
 * الحضور يبقى في مخزن attendance مرتبطًا بنفس meeting.id، وسجل التدقيق في مخزن auditLog.
 *
 * حقول الاجتماع المضافة (كلها اختيارية ومتوافقة مع السجلات القديمة):
 *   lifecycle: preparing | distribution_ready | in_progress | completed | legacy_review | legacy_approved
 *   distributionApprovedAt/By/Hash, attendanceCompletedAt, finalizedAt/By, finalSummary,
 *   reopenedAt/By, reopeningReason, reopenCount, reopenActive, reopenBaseline,
 *   legacyReview {approvedAt, approvedBy, note}, lifecycleSource, classAssignments[]
 * الحقل القديم status (upcoming|completed|cancelled) يبقى كما هو (حالة تقويمية قديمة تتغير تلقائيًا بالتاريخ)، ولا يُعتمد عليه للاعتماد.
 *
 * لا تُنفِّذ هذه الوحدة الحفظ بنفسها: تُعدِّل الذاكرة (KTData.state) والواجهة تستدعي trySave() (معاملة واحدة تشمل سجل التدقيق).
 */
(function (root) {
  'use strict';
  const LC = { PREPARING: 'preparing', DIST_READY: 'distribution_ready', IN_PROGRESS: 'in_progress', COMPLETED: 'completed', LEGACY: 'legacy_review', LEGACY_OK: 'legacy_approved' };
  const LC_VALUES = Object.values(LC);
  const LC_LABEL = {
    preparing: 'قيد التحضير', distribution_ready: 'التوزيعة معتمدة', in_progress: 'جارٍ تسجيل الحضور', completed: 'مكتمل ومعتمد',
    legacy_review: 'سجل قديم — يحتاج مراجعة', legacy_approved: 'سجل قديم — معتمد'
  };
  const ACTOR_LOCAL = 'Local user (unverified)';
  const ACTOR_LOCAL_AR = 'مستخدم محلي (غير موثّق)';
  const ACTOR_MANAGER = 'Manager (PIN)';
  const STATUSES = ['present', 'absent', 'excused'];
  const DEFAULT_THRESHOLDS = { regular: 90, follow: 75 };     /* منتظم تمامًا = 100% ثابتة */
  const CATEGORIES = { perfect: 'منتظم تمامًا', regular: 'منتظم', follow: 'يحتاج متابعة', irregular: 'غير منتظم', nodata: 'لا توجد بيانات' };
  const SETTINGS_KEY = 'regularitySettings';

  const D = () => root.KTData.state;
  const nowIso = () => new Date().toISOString();
  const pad = n => String(n).padStart(2, '0');
  const ymdOf = dt => dt.getFullYear() + '-' + pad(dt.getMonth() + 1) + '-' + pad(dt.getDate());
  const rnd = () => Math.random().toString(36).slice(2, 8);
  const validYmd = s => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || ''); if (!m) return false; const dt = new Date(+m[1], +m[2] - 1, +m[3]); return dt.getFullYear() === +m[1] && dt.getMonth() === +m[2] - 1 && dt.getDate() === +m[3]; };
  const toMin = t => { const m = /^(\d{1,2}):(\d{2})$/.exec(t || ''); return m ? (+m[1]) * 60 + (+m[2]) : null; };
  const norm = s => String(s || '').replace(/[\u064B-\u065F\u0670\u0640]/g, '').replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/\s+/g, ' ').trim().toLowerCase();

  /* ---------- الوقت ---------- */
  function startsAt(m) {
    if (!validYmd(m.date)) return null;
    const [y, mo, d] = m.date.split('-').map(Number);
    const t = /^(\d{1,2}):(\d{2})$/.exec(m.startTime || '');
    return new Date(y, mo - 1, d, t ? +t[1] : 0, t ? +t[2] : 0, 0, 0);   /* بدون وقت بداية = من أول اليوم */
  }
  function hasStarted(m, now) { const s = startsAt(m); return !!s && (now || new Date()) >= s; }

  /* ---------- الحالة ---------- */
  const isLocked = m => !!m && (m.lifecycle === LC.COMPLETED || m.lifecycle === LC.LEGACY_OK);
  const isCountable = m => !!m && m.status !== 'cancelled' && (m.lifecycle === LC.COMPLETED || m.lifecycle === LC.LEGACY_OK) && validYmd(m.date);

  function recordsOf(m, d) { const map = new Map(); (d || D()).attendance.forEach(a => { if (a.meetingId === m.id) map.set(a.studentId, a.status); }); return map; }

  /* صف المخدوم وقت الاجتماع (2.11.13): سجل الحضور بيحمل الصف اللي كان عليه وقت التسجيل،
     فتقارير الاجتماعات القديمة ما بتتقلبش لو الصف اتغيّر بعدين. سجل قديم (قبل 2.11.13)
     أو عضو ليه سطر من غير سجل: نرجع لصفه الحالي. الحضور كان فاضي وقت الإضافة، فمفيش
     سجل قديم فعليًا محتاج ترقيع. */
  const gradeAt = (rec, s) => ((rec && rec.grade) ? rec.grade : ((s && s.grade) || ''));

  /* كتابة سطر حضور — المكان الوحيد اللي بيكتب السطور، عشان القاعدة تتفحص سلوكيًا مش نصيًا.
     سطر جديد بياخد صف المخدوم وقت التسجيل؛ وسطر موجود ما بيتكتبش فوقه صف محفوظ،
     بيسدّ الفراغ بس لو الصف ناقص (سجل قبل 2.11.13). */
  function recordAttendance(st, o) {
    const list = st.attendance || (st.attendance = []);
    const stu = (st.students || []).find(x => x.id === o.studentId) || {};
    const grade = stu.grade || '';
    const ex = list.find(a => a.meetingId === o.meetingId && a.studentId === o.studentId);
    if (ex) {
      ex.status = o.status;
      ex.markedAt = o.at;
      if (!ex.grade) ex.grade = grade;
      return ex;
    }
    const rec = { id: o.id, meetingId: o.meetingId, studentId: o.studentId, status: o.status, markedAt: o.at, grade };
    list.push(rec);
    return rec;
  }

  /* المخدومون المتوقَّع حضورهم في الاجتماع:
     - اجتماع مفتوح: المخدومون النشطون من صف الاجتماع (إن حُدِّد)، إضافة إلى كل من له سجل حضور.
     - اجتماع مُنهى/معتمد: القائمة «المجمَّدة» وقت الإنهاء (expectedIds) فلا يتغير السجل بإضافة مخدومين جدد لاحقًا.
     (حقل createdAt لا يصلح لتحديد من كان موجودًا: هو تاريخ إدخال السجل في التطبيق وليس تاريخ الانضمام.) */
  const frozenIds = m => { const sm = (m.lifecycle === LC.COMPLETED && m.finalSummary) || (m.lifecycle === LC.LEGACY_OK && m.legacyReview && m.legacyReview.summary); return sm && Array.isArray(sm.expectedIds) ? sm.expectedIds : null; };
  function expectedStudents(m, d) {
    const st = d || D(); const rec = recordsOf(m, st); const fz = frozenIds(m); const fset = fz ? new Set(fz) : null;
    return st.students.filter(s => {
      const has = rec.has(s.id);
      if (fset) return fset.has(s.id) || has;
      if (!(s.active !== false || has)) return false;
      if (m.grade && s.grade !== m.grade && !has) return false;
      return true;
    });
  }
  /* filterFn اختياري لحساب «مكتمل» على نطاق الخادم في العرض فقط؛
     attendanceCompletedAt في syncLifecycle يبقى على كل المتوقعين حتى لا
     يُقفل الاجتماع كليًا باكتمال فصل خادم واحد. */
  function attendanceStats(m, d, filterFn) {
    const st = d || D(); const rec = recordsOf(m, st);
    const exp = expectedStudents(m, st).filter(s => !filterFn || filterFn(s));
    const o = { expected: exp.length, present: 0, absent: 0, excused: 0, unrecorded: 0, unrecordedIds: [] };
    exp.forEach(s => { const v = rec.get(s.id); if (STATUSES.includes(v)) o[v]++; else { o.unrecorded++; o.unrecordedIds.push(s.id); } });
    const ids = new Set(st.students.map(s => s.id));
    o.orphans = filterFn ? [] : [...rec.keys()].filter(id => !ids.has(id));
    o.recorded = o.present + o.absent + o.excused;
    o.complete = o.expected > 0 && o.unrecorded === 0 && o.orphans.length === 0;
    o.rate = o.recorded ? Math.round(o.present / o.recorded * 1000) / 10 : null;   /* الاعتذار في المقام لا في البسط */
    return o;
  }

  /* ---------- التوزيعة ---------- */
  const segKey = g => g.servantId || (g.servantName ? 'n:' + norm(g.servantName) : '');
  function distHash(m) {
    const segs = (m.segments || []).map(g => [g.title || '', segKey(g), g.start || '', g.end || '', g.duration || '', g.notes || '']);
    const cls = (m.classAssignments || []).map(c => [c.grade || '', c.servantId || norm(c.servantName)]);
    return JSON.stringify([segs, cls]);
  }
  function distributionInfo(m) {
    const segs = m.segments || [];
    const unassigned = segs.filter(g => !segKey(g)).length;
    const people = new Set([...segs.map(segKey).filter(Boolean), ...(m.classAssignments || []).map(c => c.servantId || (c.servantName ? 'n:' + norm(c.servantName) : '')).filter(Boolean)]);
    const approved = !!m.distributionApprovedAt && m.distributionApprovedHash === distHash(m);
    return { segments: segs.length, unassigned, people: people.size, classAssignments: (m.classAssignments || []).length, approved, approvedAt: m.distributionApprovedAt || null, stale: !!m.distributionApprovedAt && !approved };
  }
  function distributionProblems(m) {
    const p = [], segs = m.segments || [];
    if (!segs.length) p.push('لا توجد فقرات في التوزيعة.');
    segs.forEach((g, i) => {
      const label = g.title ? '«' + g.title + '»' : 'الفقرة رقم ' + (i + 1);
      if (!String(g.title || '').trim()) p.push('الفقرة رقم ' + (i + 1) + ' بلا اسم.');
      if (!segKey(g)) p.push('الفقرة ' + label + ' بلا خادم مسؤول.');
      const a = toMin(g.start), b = toMin(g.end); if (a != null && b != null && b <= a) p.push('وقت نهاية ' + label + ' يجب أن يكون بعد بدايتها.');
    });
    return p;
  }
  function detailsProblems(m) {
    const p = [];
    if (!String(m.name || '').trim()) p.push('اسم الاجتماع فارغ.');
    if (!validYmd(m.date)) p.push('تاريخ الاجتماع غير صحيح.');
    const a = toMin(m.startTime), b = toMin(m.endTime); if (a != null && b != null && b <= a) p.push('وقت نهاية الاجتماع يجب أن يكون بعد وقت بدايته.');
    return p;
  }

  /* ---------- سجل التدقيق ---------- */
  function coreOf(m) {
    return { lifecycle: m.lifecycle || null, status: m.status || null, distributionApprovedAt: m.distributionApprovedAt || null, attendanceCompletedAt: m.attendanceCompletedAt || null,
      finalizedAt: m.finalizedAt || null, finalizedBy: m.finalizedBy || null, reopenedAt: m.reopenedAt || null, reopenedBy: m.reopenedBy || null, reopenCount: m.reopenCount || 0 };
  }
  function audit(d, m, eventType, o) {
    const st = d || D(); if (!Array.isArray(st.auditLog)) st.auditLog = [];
    const ev = { id: (String(m.id || '').startsWith('test-') ? 'test-AU-' : 'AU-') + Date.now().toString(36) + '-' + rnd(), meetingId: m.id, meetingName: m.name || '', meetingDate: m.date || '', eventType,
      previousValues: (o && o.previousValues) || null, newValues: (o && o.newValues) || null, reason: (o && o.reason) || '', timestamp: nowIso(), actor: (o && o.actor) || ACTOR_LOCAL };
    st.auditLog.push(ev); return ev;
  }
  const auditOf = (meetingId, d) => (d || D()).auditLog.filter(e => e.meetingId === meetingId).sort((a, b) => a.timestamp.localeCompare(b.timestamp) || a.id.localeCompare(b.id));
  const EVENT_LABEL = {
    cancelled: 'إلغاء الاجتماع', restored: 'إرجاع الاجتماع بعد إلغائه',
    distribution_approved: 'اعتماد توزيعة الخدام', distribution_unapproved: 'إلغاء اعتماد التوزيعة بعد تعديلها', finalized: 'إنهاء الاجتماع واعتماد السجل',
    reopened: 'إعادة فتح الاجتماع للتعديل', legacy_approved: 'اعتماد سجل قديم لاحتساب الانتظام', change_attendance: 'تعديل الحضور بعد إعادة الفتح',
    change_distribution: 'تعديل التوزيعة بعد إعادة الفتح', change_details: 'تعديل بيانات الاجتماع بعد إعادة الفتح'
  };

  /* ---------- مزامنة الحالة ---------- */
  function deriveLifecycle(m, d) {
    if (m.lifecycle === LC.COMPLETED || m.lifecycle === LC.LEGACY_OK || m.lifecycle === LC.LEGACY) return m.lifecycle;
    if (recordsOf(m, d).size > 0) return LC.IN_PROGRESS;
    return distributionInfo(m).approved ? LC.DIST_READY : LC.PREPARING;
  }
  function syncLifecycle(m, d) {
    const st = d || D(); const next = deriveLifecycle(m, st);
    const changed = m.lifecycle !== next; m.lifecycle = next;
    const stats = attendanceStats(m, st);
    if (stats.complete && !m.attendanceCompletedAt && !isLocked(m)) { m.attendanceCompletedAt = nowIso(); }
    if (!stats.complete && m.attendanceCompletedAt && !isLocked(m)) { m.attendanceCompletedAt = null; }
    return changed;
  }

  /* ترحيل آمن (idempotent): يُعلِّم السجلات القديمة دون لمس بياناتها ودون اختلاق اعتماد أو سجل تدقيق */
  function ensureLifecycle(d) {
    const st = d || D(); let changed = false; const t = ymdOf(new Date());
    if (!Array.isArray(st.auditLog)) { st.auditLog = []; changed = true; }
    const withRec = new Set(st.attendance.map(a => a.meetingId));
    st.meetings.forEach(m => {
      if (LC_VALUES.includes(m.lifecycle)) return;
      const hasServant = (m.segments || []).some(g => g.servantId || g.servantName);
      const untouchedFuture = !withRec.has(m.id) && !hasServant && validYmd(m.date) && m.date >= t;
      m.lifecycle = untouchedFuture ? LC.PREPARING : LC.LEGACY;
      m.lifecycleSource = untouchedFuture ? 'migration-v5' : 'legacy-migration-v5';
      changed = true;
    });
    return changed;
  }

  /* ---------- القفل والصلاحيات ---------- */
  function attendanceGate(m, now) {
    if (!m) return { editable: false, reason: 'لا يوجد اجتماع محدد.' };
    if (isLocked(m)) return { editable: false, locked: true, reason: 'الاجتماع مُنهى ومعتمد، وسجل الحضور مقفل. يمكن للمدير فقط إعادة فتحه للتعديل.' };
    if (m.status === 'cancelled') return { editable: false, reason: 'هذا الاجتماع ملغي.' };
    if (!hasStarted(m, now)) return { editable: false, notStarted: true, reason: 'لا يمكن تسجيل الحضور قبل موعد بداية الاجتماع (' + (m.date || '') + (m.startTime ? ' ' + m.startTime : '') + ').' };
    return { editable: true };
  }
  function editGate(m) {
    if (isLocked(m)) return { editable: false, reason: 'الاجتماع مُنهى ومعتمد، وبياناته وتوزيعته مقفلة. يمكن للمدير فقط إعادة فتحه للتعديل.' };
    return { editable: true };
  }
  function deleteGate(m, d) {
    if (isLocked(m)) return { ok: false, reason: 'لا يمكن حذف اجتماع مُنهى ومعتمد أو مسح حضوره. أعد فتحه بواسطة المدير أولًا إن لزم.' };
    if (auditOf(m.id, d).length) return { ok: false, reason: 'لهذا الاجتماع سجل تدقيق دائم، لذلك لا يمكن حذفه.' };
    return { ok: true };
  }

  /* ---------- إلغاء اجتماع (جمعة الخدمة ما تحصلش) ---------- */
  /* الاجتماع الملغي بيفضل صف في البيانات وما بيتمسحش أبدًا: توليد جُمَع الخدمة بيبني «الموجود»
     من صفوف الاجتماعات الأسبوعية بمفتاح slot، فالصف اللي بيفضل هو اللي بيمنع الجمعة دي إنها
     ترجع تتولّد تاني على أي جهاز. الحذف الحقيقي هو اللي بيرجّعها، مش الإلغاء. */
  function cancelGate(m, d) {
    if (!m) return { ok: false, reason: 'لا يوجد اجتماع محدد.' };
    if (m.status === 'cancelled') return { ok: false, reason: 'الاجتماع ملغي بالفعل.' };
    if (isLocked(m)) return { ok: false, reason: 'الاجتماع مُنهى ومقفل. أعد فتحه أولًا إن كان لا بد من إلغائه.' };
    /* الحضور المسجَّل مش بيتشال بالإلغاء: تقارير الاجتماعات الملغية مش بتتحسب، فالسجلات كانت
       هتفضل في القاعدة وتختفي من كل رقم من غير ما حد يمسحها — قرار صريح أحسن من فقدان صامت. */
    if (((d && d.attendance) || []).some(a => a && a.meetingId === m.id)) {
      return { ok: false, reason: 'فيه سجلات حضور مسجلة على الاجتماع ده. امسحها الأول من كارت الاجتماع، وبعدها تقدر تلغيه.' };
    }
    return { ok: true };
  }
  function cancelMeeting(m, d, meta) {
    const g = cancelGate(m, d);
    if (!g.ok) return g;
    m.status = 'cancelled';
    m.cancelledAt = (meta && meta.at) || nowIso();
    m.cancelledBy = (meta && meta.by) || '';
    m.cancelledReason = (meta && meta.reason) || '';
    audit(d, m, 'cancelled', { actor: m.cancelledBy || ACTOR_LOCAL, reason: m.cancelledReason, newValues: { status: 'cancelled', cancelledAt: m.cancelledAt, cancelledBy: m.cancelledBy } });
    return { ok: true, meeting: m };
  }
  function uncancelGate(m) {
    if (!m) return { ok: false, reason: 'لا يوجد اجتماع محدد.' };
    if (m.status !== 'cancelled') return { ok: false, reason: 'الاجتماع مش ملغي.' };
    if (isLocked(m)) return { ok: false, reason: 'الاجتماع مُنهى ومقفل.' };
    return { ok: true };
  }
  /* الإرجاع ما بيمسحش تاريخ الإلغاء: cancelledAt/By/Reason بيفضلوا، وبيتضاف عليهم مين رجّعه وامتى،
     والاتنين بيتكتبوا في سجل التدقيق — إلغاء جمعة قرار لازم يفضل له أثر. */
  function uncancelMeeting(m, d, meta) {
    const g = uncancelGate(m);
    if (!g.ok) return g;
    const today = (meta && meta.today) || ymdOf(new Date());
    m.status = validYmd(m.date) && m.date < today ? 'completed' : 'upcoming';
    m.restoredAt = (meta && meta.at) || nowIso();
    m.restoredBy = (meta && meta.by) || '';
    audit(d, m, 'restored', { actor: m.restoredBy || ACTOR_LOCAL, reason: m.cancelledReason || '', newValues: { status: m.status, restoredAt: m.restoredAt, restoredBy: m.restoredBy, cancelledAt: m.cancelledAt || null } });
    return { ok: true, meeting: m };
  }
  /* الجُمَع اللي لسه مالهاش صف أسبوعي بين start و end (شاملة). القاعدة هنا عشان تتختبر،
     وapp.js بيستخدمها بدل ما يكرّرها: أي صف أسبوعي — ولو ملغي — بيمنع توليد جمعته. */
  function weeklyMissingDays(d, start, end) {
    if (!validYmd(start) || !validYmd(end) || end < start) return [];
    const list = (d && d.meetings) || [];
    const have = new Set(list.filter(m => m && m.type === 'weekly').map(m => m.slot || m.date));
    const haveIds = new Set(list.map(m => m && m.id));
    const out = [];
    const [y, mo, dd] = start.split('-').map(Number);
    const dt = new Date(y, mo - 1, dd);
    for (; ;) {
      const day = ymdOf(dt);
      if (day > end) break;
      if (!have.has(day) && !haveIds.has('W-' + day)) out.push(day);
      dt.setDate(dt.getDate() + 7);
    }
    return out;
  }

  /* ---------- اعتماد التوزيعة ---------- */
  /* يمكن إعداد واعتماد التوزيعة قبل الاجتماع أو أثناءه أو بعد موعده؛ القيد الوحيد هو أن الاجتماع الملغي أو المُنهى والمقفل لا يقبل التعديل. */
  const DIST_AFTER_START_MSG = '';
  function distributionApprovalGate(m, now) {
    if (!m) return { allowed: false, reason: 'لا يوجد اجتماع محدد.' };
    if (isLocked(m)) return { allowed: false, locked: true, reason: editGate(m).reason };
    if (m.status === 'cancelled') return { allowed: false, reason: 'هذا الاجتماع ملغي.' };
    return { allowed: true };
  }
  function approveDistribution(m, d, actor, now) {
    const st = d || D();
    const g = editGate(m); if (!g.editable) return { ok: false, errors: [g.reason] };
    const ag = distributionApprovalGate(m, now); if (!ag.allowed) return { ok: false, started: !!ag.started, errors: [ag.reason] };
    const errors = distributionProblems(m); if (errors.length) return { ok: false, errors };
    const prev = coreOf(m);
    m.distributionApprovedAt = nowIso(); m.distributionApprovedBy = actor || ACTOR_LOCAL; m.distributionApprovedHash = distHash(m);
    syncLifecycle(m, st);
    audit(st, m, 'distribution_approved', { previousValues: prev, newValues: coreOf(m), actor: actor || ACTOR_LOCAL });
    return { ok: true };
  }
  /* بعد أي تعديل على التوزيعة: إن لم تعد مطابقة لما اعتُمد يسقط الاعتماد ويُسجَّل ذلك */
  function afterDistributionEdit(m, d, prevHash) {
    const st = d || D(); let unapproved = false;
    if (m.distributionApprovedAt && m.distributionApprovedHash !== distHash(m)) {
      const prev = coreOf(m);
      m.distributionApprovedAt = null; m.distributionApprovedBy = null; m.distributionApprovedHash = null; unapproved = true;
      syncLifecycle(m, st);
      audit(st, m, 'distribution_unapproved', { previousValues: prev, newValues: coreOf(m), reason: 'عُدِّلت التوزيعة بعد اعتمادها', actor: ACTOR_LOCAL });
    } else syncLifecycle(m, st);
    if (m.reopenActive) audit(st, m, 'change_distribution', { previousValues: { hash: prevHash || null }, newValues: { hash: distHash(m) }, actor: ACTOR_MANAGER });
    return { unapproved };
  }
  function afterDetailsEdit(m, d, before) {
    const st = d || D();
    if (m.reopenActive) audit(st, m, 'change_details', { previousValues: before, newValues: detailsOf(m), actor: ACTOR_MANAGER });
  }
  const detailsOf = m => ({ name: m.name, date: m.date, startTime: m.startTime || '', endTime: m.endTime || '', notes: m.notes || '', status: m.status });

  /* ---------- الإنهاء ---------- */
  function finalizeChecks(m, d, now) {
    const st = d || D(); const errors = [], warnings = [];
    if (isLocked(m)) { errors.push('الاجتماع مُنهى بالفعل.'); return { ok: false, errors, warnings }; }
    if (m.lifecycle === LC.LEGACY) errors.push('هذا سجل قديم يحتاج مراجعة المدير ولا يُنهى بهذه الطريقة.');
    if (m.status === 'cancelled') errors.push('لا يمكن إنهاء اجتماع ملغي.');
    errors.push(...detailsProblems(m));
    const dist = distributionInfo(m);
    if (!dist.approved) errors.push('يجب إكمال توزيعة الخدام واعتمادها أولًا قبل إنهاء الاجتماع.' + (dist.stale ? ' (عُدِّلت التوزيعة بعد اعتمادها وتحتاج اعتمادًا جديدًا.)' : ''));
    if (validYmd(m.date) && !hasStarted(m, now)) errors.push('لا يمكن إنهاء الاجتماع قبل موعد بدايته.');
    const a = attendanceStats(m, st);
    if (a.expected === 0) errors.push('لا يوجد مخدومون متوقَّع حضورهم في هذا الاجتماع.');
    if (a.unrecorded > 0) errors.push('الحضور غير مكتمل: ' + a.unrecorded + ' مخدوم بلا حالة (حاضر/غائب/معتذر). «لم يسجل» لا يُعتبر غيابًا.');
    if (a.orphans.length) errors.push('يوجد ' + a.orphans.length + ' سجل حضور يشير إلى مخدوم غير موجود.');
    const seen = new Set(); let dup = 0; st.attendance.forEach(r => { if (r.meetingId !== m.id) return; if (seen.has(r.studentId)) dup++; seen.add(r.studentId); if (!STATUSES.includes(r.status)) errors.push('حالة حضور غير صالحة (' + r.status + ').'); });
    if (dup) errors.push('يوجد ' + dup + ' سجل حضور مكرر.');
    return { ok: errors.length === 0, errors: [...new Set(errors)], warnings, stats: a, dist };
  }
  function summaryOf(m, d) {
    const st = d || D(); const a = attendanceStats(m, st); const dist = distributionInfo(m);
    return { expected: a.expected, expectedIds: expectedStudents(m, st).map(x => x.id), present: a.present, absent: a.absent, excused: a.excused, unrecorded: a.unrecorded, rate: a.rate, servants: dist.people, segments: dist.segments, computedAt: nowIso() };
  }
  function snapshotAttendance(m, d) { const o = {}; recordsOf(m, d).forEach((v, k) => { o[k] = v; }); return o; }
  function finalize(m, d, actor, now) {
    const st = d || D(); const chk = finalizeChecks(m, st, now);
    if (!chk.ok) return chk;
    const prev = coreOf(m); const stamp = nowIso();
    let changes = null;
    if (m.reopenBaseline) {
      const base = m.reopenBaseline, cur = snapshotAttendance(m, st), ch = [];
      new Set([...Object.keys(base.attendance || {}), ...Object.keys(cur)]).forEach(id => { if ((base.attendance || {})[id] !== cur[id]) ch.push({ studentId: id, from: (base.attendance || {})[id] || null, to: cur[id] || null }); });
      changes = { attendance: ch, distributionChanged: base.distributionHash !== distHash(m), detailsBefore: base.details, detailsAfter: detailsOf(m) };
    }
    m.lifecycle = LC.COMPLETED; m.status = 'completed'; m.finalizedAt = stamp; m.finalizedBy = actor || ACTOR_LOCAL;
    m.attendanceCompletedAt = m.attendanceCompletedAt || stamp; m.finalSummary = summaryOf(m, st); m.reopenActive = false; m.reopenBaseline = null;
    const nv = coreOf(m); if (changes) nv.changesSinceReopen = changes; nv.summary = m.finalSummary;
    audit(st, m, 'finalized', { previousValues: prev, newValues: nv, actor: actor || ACTOR_LOCAL });
    return { ok: true, errors: [], warnings: chk.warnings };
  }

  /* ---------- إعادة الفتح (أمين الخدمة فقط؛ والخادم هو اللي بيفرضها) ----------
     مفيش رمز مدير هنا: الدور بيمنع أي حد تاني، والخادم بيرفض أي كتابة على اجتماع مقفول
     من غير أمين الخدمة، والسبب بيتسجّل في سجل التدقيق باسم الحساب اللي عملها. */
  function reopen(m, d, o) {
    const st = d || D(); const reason = String(o && o.reason || '').trim();
    if (!root.KTRole || typeof root.KTRole.isAdmin !== 'function' || !root.KTRole.isAdmin()) {
      return { ok: false, errors: ['إعادة فتح اجتماع مُنهى من صلاحية أمين الخدمة بس.'] };
    }
    if (!isLocked(m)) return { ok: false, errors: ['الاجتماع غير مُنهى، لا حاجة لإعادة فتحه.'] };
    if (reason.length < 3) return { ok: false, errors: ['سبب إعادة الفتح إجباري (3 أحرف على الأقل).'] };
    const prev = coreOf(m); const wasLegacy = m.lifecycle === LC.LEGACY_OK;
    const me = (root.KTRole && root.KTRole.get && root.KTRole.get()) || null;
    const actor = (me && (me.name || me.email)) || 'أمين الخدمة';
    m.reopenedAt = nowIso(); m.reopenedBy = actor; m.reopeningReason = reason; m.reopenCount = (m.reopenCount || 0) + 1;
    m.reopenActive = true;
    m.reopenBaseline = { at: m.reopenedAt, attendance: snapshotAttendance(m, st), distributionHash: distHash(m), details: detailsOf(m) };
    if (wasLegacy) { m.lifecycle = LC.LEGACY; m.legacyReview = Object.assign({}, m.legacyReview, { reopenedAt: m.reopenedAt }); }
    else { m.lifecycle = LC.IN_PROGRESS; m.attendanceCompletedAt = null; }
    m.finalizedAt_previous = m.finalizedAt || null;   /* التاريخ السابق يبقى ظاهرًا؛ والسجل الكامل في auditLog */
    /* سجل التدقيق لإعادة الفتح بقى بيتكتب من السيرفر (باتش 1.2.0) باسم الحساب والسبب،
       فمافيش سجل من العميل هنا: العميل يقدر يتخطاه، والسيرفر لأ. */
    return { ok: true, errors: [] };
  }
  function logAttendanceChange(m, d, changes) {
    if (!m.reopenActive || !changes.length) return;
    audit(d || D(), m, 'change_attendance', { previousValues: null, newValues: { changes }, actor: ACTOR_MANAGER });
  }

  /* ---------- مراجعة السجلات القديمة ---------- */
  function legacyAssessment(m, d, now) {
    const st = d || D(); const problems = [];
    if (m.lifecycle !== LC.LEGACY) return { eligible: false, problems: ['ليس سجلًا قديمًا يحتاج مراجعة.'] };
    if (m.status === 'cancelled') problems.push('الاجتماع ملغي.');
    if (!validYmd(m.date)) problems.push('تاريخ الاجتماع غير صالح.');
    else if (!hasStarted(m, now)) problems.push('الاجتماع لم يبدأ بعد.');
    const a = attendanceStats(m, st);
    if (a.recorded === 0) problems.push('لا توجد أي سجلات حضور.');
    if (a.unrecorded > 0) problems.push(a.unrecorded + ' مخدوم بلا حالة حضور؛ أكمل التسجيل أولًا (لا تُختلق حالات).');
    if (a.orphans.length) problems.push(a.orphans.length + ' سجل حضور يشير إلى مخدوم غير موجود.');
    return { eligible: problems.length === 0, problems, stats: a };
  }
  function approveLegacy(m, d, o) {
    const st = d || D();
    /* لا يكفي علم managerVerified:true: يلزم إثبات تحقق فعلي من الرمز صادر عن KTManager (لمرة واحدة، ومربوط بهذا الغرض). */
    const proofOk = !!(o && root.KTManager && typeof root.KTManager.consumeProof === 'function' && root.KTManager.consumeProof(o.managerProof, 'legacy_approval'));
    if (!proofOk) return { ok: false, errors: ['اعتماد السجلات القديمة يتطلب التحقق من رمز المدير.'] };
    const as = legacyAssessment(m, st, o.now); if (!as.eligible) return { ok: false, errors: as.problems };
    const prev = coreOf(m);
    m.lifecycle = LC.LEGACY_OK; m.legacyReview = { approvedAt: nowIso(), approvedBy: ACTOR_MANAGER, note: String(o.note || '').trim(), summary: summaryOf(m, st) };
    m.status = m.status === 'cancelled' ? m.status : 'completed';
    audit(st, m, 'legacy_approved', { previousValues: prev, newValues: coreOf(m), reason: m.legacyReview.note, actor: ACTOR_MANAGER });
    return { ok: true, errors: [] };
  }

  /* ---------- متابعة الانتظام ---------- */
  function getSettings(d) {
    const raw = ((d || D()).settings || {})[SETTINGS_KEY] || {};
    const t = Object.assign({}, DEFAULT_THRESHOLDS, raw.thresholds || {});
    return { thresholds: thresholdsOk(t) ? t : Object.assign({}, DEFAULT_THRESHOLDS), period: raw.period || { mode: 'last', n: 8 } };
  }
  const thresholdsOk = t => Number.isFinite(t.regular) && Number.isFinite(t.follow) && t.follow > 0 && t.follow < t.regular && t.regular <= 100;
  function categoryOf(present, analyzed, t) {
    if (!analyzed) return 'nodata';
    const th = Object.assign({}, DEFAULT_THRESHOLDS, t || {});
    if (present === analyzed) return 'perfect';                 /* 100% */
    if (present * 100 >= th.regular * analyzed) return 'regular';
    if (present * 100 >= th.follow * analyzed) return 'follow';
    return 'irregular';
  }
  const pctOf = (p, n) => n ? Math.round(p / n * 1000) / 10 : null;

  /* opts: {mode:'last'|'range', n, from, to, grade, education, studentId, category, thresholds} */
  function regularity(d, opts) {
    const st = d || D(); const o = Object.assign({ mode: 'last', n: 8 }, opts || {}); const th = Object.assign({}, getSettings(st).thresholds, o.thresholds || {});
    const all = st.meetings.filter(isCountable);
    const legacyPending = st.meetings.filter(m => m.lifecycle === LC.LEGACY).length;
    const applies = m => !o.grade || !m.grade || m.grade === o.grade;
    let pool = all.filter(applies).sort((a, b) => b.date.localeCompare(a.date) || String(b.startTime || '').localeCompare(String(a.startTime || '')) || String(b.id).localeCompare(String(a.id)));
    if (o.mode === 'range') pool = pool.filter(m => (!o.from || m.date >= o.from) && (!o.to || m.date <= o.to));
    else { const n = Math.max(1, parseInt(o.n, 10) || 8); pool = pool.slice(0, n); }
    const meetings = pool.slice().sort((a, b) => a.date.localeCompare(b.date) || String(a.startTime || '').localeCompare(String(b.startTime || '')) || String(a.id).localeCompare(String(b.id)));   /* الترتيب بتاريخ الاجتماع نفسه (ثم وقته ثم المعرّف) وليس بوقت التسجيل */
    const recByMeeting = new Map(meetings.map(m => [m.id, recordsOf(m, st)]));
    const fullByMeeting = new Map(meetings.map(m => [m.id, new Map(((st.attendance) || []).filter(a => a.meetingId === m.id).map(a => [a.studentId, a]))]));
    const expByMeeting = new Map(meetings.map(m => [m.id, new Set(expectedStudents(m, st).map(x => x.id))]));
    let students = st.students.filter(s => (!o.grade || s.grade === o.grade) && (!o.education || (o.education === '__none' ? !s.education : s.education === o.education)) && (!o.studentId || s.id === o.studentId));
    const rows = [];
    students.forEach(s => {
      const history = []; let present = 0, absent = 0, excused = 0, unrecorded = 0;
      let gradeSeen = '';                                  /* الصف اللي التجميع بيمشي عليه: آخر صف مسجَّل في الفترة */
      meetings.forEach(m => {
        const rec = recByMeeting.get(m.id);
        if (!expByMeeting.get(m.id).has(s.id)) return;     /* لم يكن ضمن المتوقَّعين في ذلك الاجتماع */
        const v = rec.get(s.id);
        const full = fullByMeeting.get(m.id).get(s.id);
        if (full && full.grade) gradeSeen = full.grade;   /* آخر صف مسجَّل — الحدّ مكتوب في INVARIANTS I18b */
        if (v === 'present') present++; else if (v === 'absent') absent++; else if (v === 'excused') excused++; else unrecorded++;
        history.push({ meetingId: m.id, date: m.date, name: m.name, status: STATUSES.includes(v) ? v : 'unrecorded' });
      });
      const analyzed = present + absent + excused;
      if (!history.length && s.active === false) return;
      rows.push({ student: s, grade: gradeSeen || s.grade || '', present, absent, excused, unrecorded, analyzed, pct: pctOf(present, analyzed), category: categoryOf(present, analyzed, th), incomplete: unrecorded > 0, history });
    });
    let filtered = o.category ? rows.filter(r => r.category === o.category) : rows;
    filtered.sort((a, b) => (a.pct == null ? 1e9 : a.pct) - (b.pct == null ? 1e9 : b.pct) || KTText.name(a.student).localeCompare(KTText.name(b.student), 'ar'));
    /* التجميع بآخر صف مسجَّل للمخدوم في الفترة. ده حدّ مقبول ومكتوب (INVARIANTS I18b)، مش سهو:
       اللي اترقّى في نص الفترة بيتحسب على صفه الجديد بكل حضوره، فمجاميع الفترة لكل صف مش
       هتطابق مجموع تقارير الاجتماعات لوحدها، وفلتر الصف فوق لسه بيستخدم الصف الحالي. */
    const group = keyFn => { const g = new Map(); rows.forEach(r => { const k = keyFn(r) || '—'; if (!g.has(k)) g.set(k, { key: k, students: 0, present: 0, analyzed: 0, absent: 0, excused: 0, cats: { perfect: 0, regular: 0, follow: 0, irregular: 0, nodata: 0 } }); const x = g.get(k); x.students++; x.present += r.present; x.analyzed += r.analyzed; x.absent += r.absent; x.excused += r.excused; x.cats[r.category]++; }); return [...g.values()].map(x => Object.assign(x, { pct: pctOf(x.present, x.analyzed) })); };
    return { options: o, thresholds: th, meetings, rows: filtered, allRows: rows, byGrade: group(r => r.grade), byEducation: group(r => r.student.education || 'غير محدد'), legacyPending, countableTotal: all.length, needFollowUp: rows.filter(r => r.category === 'follow' || r.category === 'irregular') };
  }

  root.KTMeeting = {
    LC, LC_LABEL, LC_VALUES, ACTOR_LOCAL, ACTOR_LOCAL_AR, ACTOR_MANAGER, EVENT_LABEL, CATEGORIES, DEFAULT_THRESHOLDS, SETTINGS_KEY, STATUSES, gradeAt, recordAttendance,
    startsAt, hasStarted, isLocked, isCountable, recordsOf, expectedStudents, attendanceStats, distHash, distributionInfo, distributionProblems, detailsProblems, detailsOf,
    audit, auditOf, coreOf, syncLifecycle, deriveLifecycle, ensureLifecycle, attendanceGate, editGate, deleteGate,
    cancelGate, cancelMeeting, uncancelGate, uncancelMeeting, weeklyMissingDays,
    approveDistribution, distributionApprovalGate, DIST_AFTER_START_MSG, afterDistributionEdit, afterDetailsEdit, finalizeChecks, finalize, summaryOf, reopen, logAttendanceChange,
    legacyAssessment, approveLegacy, getSettings, thresholdsOk, categoryOf, pctOf, regularity
  };
})(typeof window !== 'undefined' ? window : globalThis);


