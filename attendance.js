/* خدمة ثانوي — شاشة الحضور (attendance.js)
 *
 * - تسجيل فردي سريع: أزرار (حاضر / غائب / معتذر) في كل صف، والضغط على الحالة الحالية يعيدها «لم يسجل».
 * - تسجيل جماعي: الكل حاضر / الكل غائب (على الصف المختار فقط)، وتحديد متعدد مع تطبيق حالة على المحدد.
 * - كل التغييرات «معلّقة» في الذاكرة (pending) حتى الضغط على «حفظ الحضور»، ثم تُحفظ بمعاملة واحدة.
 * - هوية السجل = (اجتماع، مخدوم) وتحميها القاعدة بفهرس فريد، فلا يتكرر سجل مهما تكررت التعديلات.
 * - «لم يسجل» لا يُحتسب غائبًا، ولا يُنشأ له سجل أبدًا.
 * - سجلات الاجتماعات السابقة لا تتغير إلا بتعديل صريح؛ المخدوم الجديد يظهر «لم يسجل» دون إنشاء سجل له.
 */
(function (root) {
  'use strict';
  const $ = id => document.getElementById(id);
  const STATUS = ['present', 'absent', 'excused'];
  const LABEL = { present: 'حاضر', absent: 'غائب', excused: 'معتذر', '': 'لم يسجل' };

  let meetingId = null;
  const pending = new Map();   // studentId → status ('' = مسح السجل)  [للاجتماع الحالي فقط]
  const selected = new Set();  // studentIds المحددة بالمربعات
  let saving = false;
  let lastVisible = [];
  let lastRecs = new Map();   // studentId → سجل الحضور المحفوظ (فيه recordedBy/recordedAt من السيرفر)

  const db = () => root.KTData.state;
  /* بوابة التعديل: مقفل بعد الإنهاء، وممنوع قبل موعد بداية الاجتماع (لا يوجد تجاوز إداري في التطبيق) */
  const curGate = () => root.KTMeeting.attendanceGate(meetingById(meetingId));
  function guard() { const g = curGate(); if (!g.editable) { toast(g.reason); return false; } return true; }

  /* ---------- مساعدات ---------- */
  function savedMap() {
    const m = new Map();
    if (!meetingId) return m;
    lastRecs = new Map();
    db().attendance.forEach(a => { if (a.meetingId === meetingId) { m.set(a.studentId, a.status); lastRecs.set(a.studentId, a); } });
    return m;
  }
  function statusOf(sid, saved) { return pending.has(sid) ? pending.get(sid) : (saved.get(sid) || ''); }

  /* طلاب «نطاق الكشف»: الصف + نوع التعليم (بدون البحث)، مع المخدومين غير النشطين الذين لهم سجل في هذا الاجتماع */
  /* فلتر الصف حسب نطاق الخادم في الاجتماع الحالي:
     فصل واحد ⇒ لا فلتر أصلًا والشاشة على فصله مباشرة؛ أكثر من فصل ⇒
     الاختيارات هي فصوله المسندة فقط؛ أمين الخدمة ⇒ كل الصفوف كما هو. */
  function renderGradeFilter(curM) {
    const gs = $('attendanceGrade'), field = $('attendanceGradeField');
    if (!gs) return;
    const prev = gs.value;
    let grades, showAll = false;
    if (!root.KTRole || root.KTRole.isAdmin()) { grades = root.KTRole ? root.KTRole.ALL_GRADES : ['أولى ثانوي', 'تانية ثانوي', 'تالتة ثانوي']; showAll = true; }
    else grades = root.KTRole.scopeGrades(curM);
    if (field) field.hidden = grades.length <= 1 && !showAll;
    gs.innerHTML = (showAll ? '<option value="">كل الصفوف</option>' : '')
      + grades.map(g => `<option value="${esc(g)}">${esc(g)}</option>`).join('');
    gs.value = grades.includes(prev) ? prev : (grades[0] || '');
    if (showAll && prev === '') gs.value = '';
  }
  function scopeStudents(saved) {
    const curM = meetingById(meetingId);
    renderGradeFilter(curM);
    const grade = $('attendanceGrade').value, edu = $('attendanceEducation').value;
    return db().students.filter(s => {
      if (root.KTRole && !root.KTRole.canSee(curM, s)) return false;   /* الخادم يشوف فصله هو بس في الاجتماع ده */
      const inClass = (!grade || s.grade === grade) && (!edu || (edu === EDU_NONE ? !s.education : s.education === edu));
      if (!inClass) return false;
      return s.active !== false || saved.has(s.id) || pending.has(s.id);
    }).sort((a, b) => KTText.name(a).localeCompare(KTText.name(b), 'ar'));
  }
  /* كل مخدومي نطاق الخادم في الاجتماع الحالي، عبر كل فصوله المسندة،
     من غير فلتر الصف/التعليم/البحث. canSee هي نفس شرط الحفظ على السيرفر
     (scopeGrades)، فمفيش مخدوم بره النطاق يقدر يدخل هنا أصلًا (I53). */
  function myScopeStudents(saved) {
    const m = meetingById(meetingId);
    if (!m || !root.KTRole) return [];
    return db().students.filter(s => root.KTRole.canSee(m, s)
      && (s.active !== false || saved.has(s.id) || pending.has(s.id)));
  }
  /* جملة اكتمال النطاق: «الحضور مكتمل» للخادم على فصوله هو، ولازم تتقال
     صريحة إنها مش إغلاق الاجتماع كله (I53). أمين الخدمة ما يشوفهاش. */
  function renderScopeNote(saved) {
    const note = $('attScopeNote'); if (!note) return;
    const m = meetingById(meetingId);
    if (!m || !root.KTRole || !root.KTRole.isServant()) { note.hidden = true; note.textContent = ''; return; }
    const mine = myScopeStudents(saved);
    const recorded = mine.filter(s => statusOf(s.id, saved)).length;
    if (!mine.length || recorded < mine.length) { note.hidden = true; note.textContent = ''; return; }
    const unsaved = mine.some(s => pending.has(s.id));
    note.hidden = false;
    note.textContent = `✅ حضور فصولك مكتمل (${recorded}/${mine.length}) — ده اكتمال نطاقك بس، مش إغلاق الاجتماع كله؛ باقي الفصول وإنهاء الاجتماع عند أمين الخدمة.`
      + (unsaved ? ' (لسه فيه تغييرات غير محفوظة — اضغط «حفظ الحضور»)' : '');
  }
  function visibleStudents(scope) {
    const q = normAr($('attendanceSearch').value);
    return q ? scope.filter(s => normAr(s.name).includes(q)) : scope;
  }

  /* ---------- مسودة الحضور (drafts.js) ----------
     الشاشة دي اللي الخادم واقف بيها وسط الناس: العلامات المعلّقة كانت في الذاكرة بس، فقفل
     التطبيق أو إعادة تحميل الصفحة في النص كان بيضيّع التسجيل كله. المسودة مربوطة بالحساب
     وبالاجتماع، وبتحمل بصمة المحفوظ وقت الكتابة: لو حد تاني حفظ في النص، الحفظ بيسأل الأول. */
  const draftHash = saved => JSON.stringify([...saved.entries()].map(([k, v]) => [String(k), String(v || '')]).sort((a, b) => a[0].localeCompare(b[0])));
  function draftSave(saved) {
    if (!root.KTDrafts || !meetingId) return;
    if (!pending.size) { root.KTDrafts.clear('attendance', meetingId); return; }
    const marks = {};
    pending.forEach((st, sid) => { marks[sid] = st; });
    root.KTDrafts.setKeepingBase('attendance', meetingId, { marks, meeting: meetingId }, draftHash(saved));
  }
  /* كل طريق بيخرج من الشاشة دي لازم يمسح مسودتها: اللي المستخدم قال «تجاهل» ما ينفعش يرجع
     بعد إعادة التحميل، والبيانات اللي اتسترجعت/اتستوردت ما ينفعش تتكتب فوقها مسودة قديمة. */
  function clearDraftFor(id) {
    if (!root.KTDrafts || !id) return;
    try { root.KTDrafts.clear('attendance', id); } catch (_) { }
    if (id === meetingId) { draftNote = ''; draftBase = null; }
  }
  function clearAllDrafts() {
    if (!root.KTDrafts || typeof root.KTDrafts.list !== 'function') return 0;
    const items = root.KTDrafts.list('attendance') || [];
    items.forEach(d => { try { root.KTDrafts.clear('attendance', d.id); } catch (_) { } });
    draftNote = ''; draftBase = null;
    return items.length;
  }
  function setStatus(sid, st, saved) {
    const base = saved.get(sid) || '';
    if (st === base) pending.delete(sid); else pending.set(sid, st);
    draftSave(saved);
  }

  /* ---------- الرسم ---------- */
  function renderMeetingSelect() {
    const t = today();
    if (!meetingId || !meetingById(meetingId)) meetingId = defaultMeetingId();
    /* زرار الجولة تابع للدور: بيتظبط مع كل رسم، مش مرة واحدة وقت التحميل،
       لأن الدور بيوصل بعد الإقلاع. */
    const rb = $('attRoundBtn');
    if (rb) rb.hidden = !(root.KTRole && root.KTRole.isAdmin && root.KTRole.isAdmin());
    const sel = $('meetingSelect');
    const upcoming = db().meetings.filter(m => m.date > t).sort((a, b) => a.date.localeCompare(b.date));
    const past = db().meetings.filter(m => m.date <= t).sort((a, b) => b.date.localeCompare(a.date));
    const opt = m => `<option value="${esc(m.id)}">${esc(meetingLabel(m))}</option>`;
    sel.innerHTML = `<optgroup label="اليوم والاجتماعات السابقة">${past.map(opt).join('')}</optgroup><optgroup label="الاجتماعات القادمة">${upcoming.map(opt).join('')}</optgroup>`;
    sel.value = meetingId || '';
  }

  function renderSummary(scope, saved) {
    let p = 0, a = 0, e = 0, u = 0;
    scope.forEach(s => { const st = statusOf(s.id, saved); if (st === 'present') p++; else if (st === 'absent') a++; else if (st === 'excused') e++; else u++; });
    const card = (cls, label, n) => `<div class="att-stat ${cls}"><strong>${n}</strong><span>${label}</span></div>`;
    $('attSummary').innerHTML = card('total', 'الإجمالي', scope.length) + card('present', 'حاضر', p) + card('absent', 'غائب', a) + card('excused', 'معتذر', e) + card('unrec', 'لم يسجل', u);
  }

  function rowHtml(s, saved) {
    const st = statusOf(s.id, saved);
    const isPending = pending.has(s.id);
    const lockedAtt = !curGate().editable;
    const btn = k => `<button type="button" class="st-btn ${k}" data-st="${k}" aria-pressed="${st === k}"${lockedAtt ? ' disabled' : ''}>${LABEL[k]}</button>`;
    return `<div class="roster-row att-row ${st} ${isPending ? 'is-pending' : ''}" data-sid="${esc(s.id)}">
      <label class="att-check"><input type="checkbox" data-sel ${selected.has(s.id) ? 'checked' : ''} aria-label="تحديد ${esc(s.name)}"></label>
      <div class="roster-name">${esc(s.name)}<span class="roster-sub">${esc(s.grade)}${s.education ? ' · ' + esc(s.education) : ''}${s.active === false ? ' · غير نشط' : ''}${isPending ? ' · <b class="pend-dot">● على الجهاز، لسه ما اترفعش</b>' : ''}${!isPending && st && lastRecs.get(s.id) && lastRecs.get(s.id).recordedBy ? ' · <span class="rec-by">سجّله: ' + esc(lastRecs.get(s.id).recordedBy) + '</span>' : ''}</span></div>
      <div class="seg-status" role="group" aria-label="حالة ${esc(s.name)}">${btn('present')}${btn('absent')}${btn('excused')}</div>
    </div>`;
  }

  let draftNote = '';            /* اللي اترجع من المسودة: بيتقال على الشاشة، مش بيتخبى */
  let draftBase = null;
  function restoreDraft(mid, saved) {
    if (!root.KTDrafts || !mid) return;
    const d = root.KTDrafts.value('attendance', mid);
    if (!d || !d.marks) return;
    /* المسودة بتتحط جنب اللي مستني، مش فوقه: اللي في الذاكرة (أو في الطابور) أحدث من المسودة
       دايمًا، لأن المسودة اتكتبت قبل الريفريش. والعدّاد بيعدّ اللي اتضاف فعلًا، مش اللي في المسودة —
       الشكل القديم كان بيقول «رجّعت 5» وأربعة منهم كانوا مستنيين أصلًا، فالشاشة كانت بتضيّع الحساب
       اللي الخادم شافه في الشريط. */
    let added = 0, kept = 0;
    Object.keys(d.marks).forEach(sid => {
      const st = d.marks[sid];
      if (st === (saved.get(sid) || '')) return;
      if (pending.has(sid)) { kept++; return; }      /* في الذاكرة أحدث: ما يتكتبش فوقه */
      pending.set(sid, st); added++;
    });
    draftBase = (d.base && d.base.hash) || null;
    if (added || kept) {
      const parts = [];
      if (added) parts.push('رجّعت ' + added + ' علامة كنت مسجلها ولسه ما اتحفظتش (من مسودة على الجهاز)');
      if (kept) parts.push(kept + ' علامة كانت مستنية عندك بالفعل، مش من المسودة');
      draftNote = parts.join('، ') + '. راجعها واضغط «حفظ الحضور».';
    }
  }
  function renderDraftNote() {
    const el = $('attDraftNote'); if (!el) return;
    if (!draftNote) { el.hidden = true; el.textContent = ''; return; }
    el.hidden = false; el.textContent = draftNote;
  }

  /* فتح الصفحة على شاشة الحضور أو إعادة تحميلها بيختار الاجتماع الافتراضي في renderMeetingSelect،
     والمسار ده ما كانش بيمر على setMeeting — فالمسودة ما كانتش بترجع غير لو المستخدم غيّر
     الاجتماع بنفسه. استرجاع مرة واحدة لكل اجتماع، قبل رسم الكشف. */
  let restoredFor = null;
  function ensureRestored() {
    if (!meetingId || restoredFor === meetingId) return;
    restoredFor = meetingId;
    restoreDraft(meetingId, savedMap());
  }
  function renderRoster() {
    const m = meetingById(meetingId);
    const saved = savedMap();
    renderDraftNote();
    const scope = m ? scopeStudents(saved) : [];
    const vis = visibleStudents(scope);
    lastVisible = vis;
    /* لا نُبقي تحديدًا لمخدومين مخفيين: العمليات الجماعية تطبَّق على ما يراه المستخدم فقط.
       استثناء واحد مقصود (I53): الخادم متعدد الفصول تحديدُه يعيش عبر فصوله
       المسندة كلها (عشان «تحديد كل فصولي» يشتغل)، لكنه بيتقصّ على نطاقه في
       الاجتماع الحالي — أي مخدوم بره النطاق بيتمسح من التحديد فورًا. */
    const visIds = new Set(vis.map(s => s.id));
    const multiClassServant = root.KTRole && root.KTRole.isServant() && m && root.KTRole.scopeGrades(m).length > 1;
    const keepIds = multiClassServant ? new Set(myScopeStudents(saved).map(s => s.id)) : visIds;
    [...selected].forEach(id => { if (!keepIds.has(id)) selected.delete(id); });

    const grade = $('attendanceGrade').value;
    $('attendanceListTitle').textContent = `كشف ${grade || 'كل الصفوف'}`;
    renderSummary(scope, saved);
    renderScopeNote(saved);
    const box = $('attendanceRoster');
    if (!m) box.innerHTML = '<div class="empty-hint">لا يوجد اجتماع محدد.</div>';
    else if (root.KTRole && !root.KTRole.isAdmin() && !root.KTRole.scopeGrades(m).length) box.innerHTML = '<div class="empty-hint">مش متوزّع على فصل في الاجتماع ده، فمفيش مخدومين تسجّلهم فيه. التوزيعة بيحددها أمين الخدمة.</div>';
    else if (!scope.length) box.innerHTML = '<div class="empty-hint">لا يوجد مخدومون نشطون في هذا الصف/نوع التعليم. يمكنك تغيير الاختيارات أو إضافة مخدومين.</div>';
    else if (!vis.length) box.innerHTML = '<div class="empty-hint">لا توجد نتائج مطابقة للبحث.</div>';
    else box.innerHTML = vis.map(s => rowHtml(s, saved)).join('');
    updateControls(scope, vis);
    applyUnassignedView(m);
    if (root.KTMeetingsUI) root.KTMeetingsUI.renderAttendanceBar(meetingId);
  }

  /* خادم مش متوزّع في الاجتماع (مش في فقراته ولا في توزيع فروعه): مفيش حد يسجّله،
     فما ينفعش الشاشة تعرض له كشف فاضي وأزرار ميتة — دايرة 0% مكتوب عليها «تم التسجيل»،
     خمس كروت صفر، بحث، فلاتر، تحديد الكل، وشريط حفظ معطّل. السبب بيبقى هو الشاشة،
     وفوق بانر «لسه ما بدأش» كمان. أمين الخدمة بيفضل شايف كل حاجة زي ما هو. */
  function applyUnassignedView(m) {
    const un = !!(m && root.KTRole && !root.KTRole.isAdmin() && !root.KTRole.scopeGrades(m).length);
    const note = $('attUnassignedNote');
    if (note) {
      note.hidden = !un;
      note.textContent = un ? 'مش متوزّع على فصل في الاجتماع ده، فمفيش مخدومين تسجّلهم فيه. التوزيعة بيحددها أمين الخدمة.' : '';
    }
    /* مسح QR كمان: القارئ بيسجّل حضور الاجتماع الحالي، وqr-attendance بيرفض
       بنفس الجملة (reason: 'noscope') — يعني زرار بيعرض شغل السيرفر بيرفضه. */
    /* #attProg هي كارت «لا يوجد مخدومون في هذا الكشف» بدايرة 0% و«تم التسجيل» —
       أوضح حاجة في الشاشة على إن التطبيق سجّل حاجة والخادم جاب صفر. */
    const hide = ['.form-grid', '#attProg', '#attSummary', '#attScopeNote', '#attDraftNote', '.att-search', '.attendance-toolbar', '.att-select-bar', '#attApplyRow', '#attendanceRoster', '.save-row'];
    hide.forEach(sel => { const el = document.querySelector('#attendancePanel ' + sel); if (!el) return; if (un) el.hidden = true; else if (sel !== '#attScopeNote' && sel !== '#attDraftNote' && sel !== '#attApplyRow') el.hidden = false; });
    const qr = $('qrScanBtn');
    if (qr) qr.hidden = un;
    return un;
  }

  function updateControls(scope, vis) {
    const n = pending.size;
    $('attendanceCount').textContent = `${vis.length} ظاهر من ${scope.length}`;
    $('dirtyBadge').hidden = n === 0;
    $('dirtyBadge').textContent = n ? `${n} تغيير غير محفوظ` : '';
    const ed = curGate().editable;
    $('attSaveBtn').disabled = saving || n === 0 || !ed;
    /* العدد اللي بيتحفظ دلوقتي على الزر نفسه: اللي بيسجّل في اجتماع لازم يشوف الدفعة شغالة
       وكام علامة جوّاها، مش نقطة ونقطتين */
    $('attSaveBtn').textContent = saving ? `جارٍ الحفظ — ${n}` : (n ? `حفظ الحضور (${n})` : 'حفظ الحضور');
    $('attDiscardBtn').hidden = n === 0;
    const sc = selected.size;
    const hiddenSel = sc - vis.filter(s => selected.has(s.id)).length;
    $('attSelectedCount').textContent = sc
      ? `${sc} محدد${hiddenSel > 0 ? ` (${hiddenSel} منهم مش ظاهرين)` : ''}`
      : 'لم يتم تحديد أحد';
    $('attApplyRow').hidden = sc === 0;
    $('attClearSelection').hidden = sc === 0;
    /* «تحديد كل فصولي»: للخادم متعدد الفصول بس؛ فصل واحد يكفيه تحديد الظاهر،
       وبلا إسناد مفيش نطاق أصلًا، وأمين الخدمة عنده «كل الصفوف» (I53) */
    const myBtn = $('attSelectMyClasses');
    if (myBtn) {
      const m = meetingById(meetingId);
      const grades = (root.KTRole && root.KTRole.isServant() && m) ? root.KTRole.scopeGrades(m) : [];
      myBtn.hidden = grades.length <= 1;
      myBtn.disabled = !ed;
    }
    const all = $('attSelectAll');
    all.checked = vis.length > 0 && vis.every(s => selected.has(s.id));
    all.indeterminate = sc > 0 && !all.checked;
    all.disabled = vis.length === 0;
    ['allPresentBtn', 'allAbsentBtn', 'clearStatusBtn'].forEach(id => { $(id).disabled = scope.length === 0 || !ed; });
    document.querySelectorAll('.att-apply .st-btn').forEach(b => { b.disabled = !ed; });
  }

  /* تحديث صف واحد دون إعادة بناء القائمة (يحفظ موضع التمرير والتركيز) */
  function patchRow(sid) {
    const saved = savedMap();
    const row = $('attendanceRoster').querySelector(`[data-sid="${CSS.escape(sid)}"]`);
    const s = studentById(sid);
    if (row && s) { const t = document.createElement('div'); t.innerHTML = rowHtml(s, saved); row.replaceWith(t.firstElementChild); }
  }
  function refreshChrome() {
    const saved = savedMap(); const scope = meetingById(meetingId) ? scopeStudents(saved) : [];
    renderSummary(scope, saved); renderScopeNote(saved); updateControls(scope, visibleStudents(scope));
  }

  /* ---------- الأفعال ---------- */
  function applyTo(ids, st) {
    if (!guard()) return;
    const saved = savedMap();
    ids.forEach(sid => setStatus(sid, st, saved));
  }
  function bulkAll(st) {
    if (!guard()) return;
    const saved = savedMap();
    const scope = scopeStudents(saved);
    if (!scope.length) return;
    applyTo(scope.map(s => s.id), st);
    renderRoster();
    toast(st === 'present' ? `تم تعليم ${scope.length} حاضر (لم يُحفظ بعد)` : st === 'absent' ? `تم تعليم ${scope.length} غائب (لم يُحفظ بعد)` : 'تم تفريغ الحالات (لم يُحفظ بعد)');
  }

  /* تحديد كل مخدومي فصولي المسندة دفعة واحدة — من myScopeStudents بس،
     فالنطاق مضمون بـ canSee/scopeGrades ومفيش تجاوز لأي فصل غير مسند (I53) */
  function selectMyClasses() {
    const m = meetingById(meetingId);
    if (!m || !root.KTRole || !root.KTRole.isServant()) return;
    const grades = root.KTRole.scopeGrades(m);
    if (grades.length <= 1) return;
    const mine = myScopeStudents(savedMap());
    mine.forEach(s => selected.add(s.id));
    renderRoster();
    toast(`تم تحديد ${mine.length} مخدوم من فصولك (${grades.join('، ')})`);
  }

  async function save() {
    /* الحفظ شغال: الزر معطّل في الشاشة، فالسطر ده للمتصل البرمجي (اختصار لوحة المفاتيح،
       نداء من كود تاني). الرد لسه مهم: مش «تم»، ومش صمت — الحفظ اللي شغال هيكمّل. */
    if (saving) { toast('جارٍ الحفظ — استنى ثانية، الحفظ اللي شغال هيكمّل'); return; }
    const m = meetingById(meetingId);
    if (!m) { toast('اختر اجتماعًا أولًا'); return; }
    /* الاجتماع المقفول على السيرفر (منتهي/معتمد أو ملغي) بيرفض أي كتابة حضور —
       وبنقولها هنا بنفس لفظ السيرفر، بدل ما نقول «تم الحفظ» والرفض ييجي بعد دقايق
       في إشعار تاني. المقفول عند السيرفر = lifecycle completed/legacy_approved أو status cancelled
       (kt__locked)، والقفل المحلي في meeting-service ما بيعرفش «ملغي» — فالفحص هنا بالكامل. */
    if (m.status === 'cancelled' || m.lifecycle === 'completed' || m.lifecycle === 'legacy_approved') {
      toast('الاجتماع مُنهى أو ملغي ولا يقبل تعديل الحضور'); return;
    }
    if (!guard()) return;
    if (!pending.size) { toast('لا توجد تغييرات للحفظ'); return; }
    if (draftBase && draftBase !== draftHash(savedMap())) {
      const go = await askDialog({ title: 'الحضور اتغيّر بعد المسودة', message: 'في علامات محفوظة اتغيّرت بعد ما المسودة دي اتكتبت (حد تاني سجّل حضور في الاجتماع ده). الحفظ هيكتب فوقها باللي عندك.', okText: 'اكتب اللي عندي', cancelText: 'رجعني أراجع', danger: true });
      if (!go) return;
      draftBase = null;
    }
    saving = true; refreshChrome();
    const snapshot = new Map(pending);
    try {
      const existing = new Map();
      db().attendance.forEach(a => { if (a.meetingId === m.id) existing.set(a.studentId, a); });
      const toRemove = new Set(); const changeList = [];
      let up = 0, del = 0;
      snapshot.forEach((st, sid) => {
        const ex = existing.get(sid);
        changeList.push({ studentId: sid, from: ex ? ex.status : null, to: st || null });
        if (!st) { if (ex) { toRemove.add(ex); del++; } return; }
        /* وقت الضغطة: بيتحفظ مع الصف ويتبعت مع العملية، فالرفع بعد ساعات ما بيغيّرش وقت التسجيل */
        const markedAt = new Date().toISOString();
        /* الكتابة في مكان واحد (KTMeeting.recordAttendance): الصف بيتحفظ مع السجل وقت
           التسجيل، وسجل موجود ما بيتكتبش فوقه صف محفوظ. */
        root.KTMeeting.recordAttendance(db(), { id: uid('A'), meetingId: m.id, studentId: sid, status: st, at: markedAt });
        up++;
      });
      if (toRemove.size) {
        /* مسح العلامة = حذف الصف على السيرفر. الصف اللي بيتشال من الذاكرة من غير «نية حذف»
           الفرق مش بيشوفه، فمفيش del بيتحط في الطابور، والعلامة بترجع بعد الريفريش. */
        const goneIds = [...toRemove].map(a => a.id).filter(x => x != null);
        if (goneIds.length && root.KTData && root.KTData.markDelete) root.KTData.markDelete('attendance', goneIds);
        db().attendance = db().attendance.filter(a => !toRemove.has(a));
      }
      root.KTMeeting.syncLifecycle(m, db());                         /* جارٍ تسجيل الحضور + اكتمال الحضور */
      root.KTMeeting.logAttendanceChange(m, db(), changeList.filter(c => c.from !== c.to));
      const ok = await trySave();
      if (!ok) return;     /* فشل حقيقي: trySave أعادت الذاكرة للمحفوظ وأظهرت الخطأ */
      const queued = (root.KTData && KTData.pendingInfo) ? KTData.pendingInfo().count : 0;
      snapshot.forEach((_, sid) => { if (pending.get(sid) === snapshot.get(sid)) pending.delete(sid); });
      selected.clear();
      draftNote = ''; draftBase = null;
      if (root.KTDrafts) { if (pending.size) draftSave(savedMap()); else root.KTDrafts.clear('attendance', m.id); }
      /* علامات اتسجلت والدفعة شغالة: بتفضل في pending (الشرط فوق بيحذف اللي زي ما هو بس)،
         فلازم تتقال — مش تتفاجئ بعدين إنها ما اتحفظتش في الدفعة اللي فاتت. */
      const late = pending.size;
      const base = queued ? `الحضور محفوظ على الجهاز (${up} حالة) ومستني النت يترفع` : `تم حفظ الحضور: ${up} حالة${del ? ' و' + del + ' مسح' : ''} في «${m.name}»`;
      toast(late ? `${base} — و${late} علامة اتسجلت أثناء الحفظ، في الدفعة الجاية` : base);
      refreshAll();
    } finally { saving = false; refreshChrome(); }
  }

  function discard() {
    clearDraftFor(meetingId);
    pending.clear(); selected.clear();
    renderRoster();
  }

  async function createExtraMeeting() {
    const date = $('extraMeetingDate').value, name = $('extraMeetingName').value.replace(/\s+/g, ' ').trim();
    if (!date || !name) { toast('اكتب اسم الاجتماع وتاريخه'); return; }
    let m = db().meetings.find(x => x.type === 'manual' && x.date === date && normAr(x.name) === normAr(name));
    let created = false;
    if (!m) { m = { id: uid('M'), date, name, grade: '', type: 'manual', status: date < today() ? 'completed' : 'upcoming', lifecycle: 'preparing', startTime: '', endTime: '', notes: '', segments: defaultSegments(db()), createdAt: new Date().toISOString() }; db().meetings.push(m); created = true; }
    if (created && !await trySave()) return;
    toast(created ? 'تم إنشاء الاجتماع الإضافي' : 'هذا الاجتماع موجود بالفعل، تم فتحه');
    $('extraMeetingDialog').close();
    await switchMeeting(m.id, true);
    refreshAll();
  }

  async function switchMeeting(id, force) {
    if (!force && pending.size && id !== meetingId) {
      const ok = await askDialog({ title: 'تغييرات غير محفوظة', message: `لديك ${pending.size} تغيير غير محفوظ في كشف الحضور. هل تريد تجاهلها والانتقال لاجتماع آخر؟`, okText: 'تجاهل وانتقل', cancelText: 'البقاء', danger: true });
      if (!ok) { $('meetingSelect').value = meetingId || ''; return false; }
    }
    if (id !== meetingId) { const left = meetingId; pending.clear(); selected.clear(); draftNote = ''; draftBase = null; clearDraftFor(left); }
    meetingId = id;
    if (id) restoreDraft(id, savedMap());
    const m = meetingById(id);
    if (m && m.type !== 'weekly' && m.grade && GRADES.includes(m.grade)) $('attendanceGrade').value = m.grade;
    renderMeetingSelect(); renderRoster();
    return true;
  }

  /* ---------- الربط ---------- */
  function wire() {
    $('meetingSelect').addEventListener('change', () => switchMeeting($('meetingSelect').value));
    ['attendanceGrade', 'attendanceEducation'].forEach(id => $(id).addEventListener('change', renderRoster));
    $('attendanceSearch').addEventListener('input', renderRoster);

    $('attendanceRoster').addEventListener('click', e => {
      const b = e.target.closest('[data-st]'); if (!b) return;
      if (!guard()) return;
      const row = b.closest('[data-sid]'); const sid = row.dataset.sid;
      const saved = savedMap();
      const cur = statusOf(sid, saved);
      setStatus(sid, cur === b.dataset.st ? '' : b.dataset.st, saved);
      patchRow(sid); refreshChrome();
    });
    $('attendanceRoster').addEventListener('change', e => {
      if (!e.target.matches('[data-sel]')) return;
      const sid = e.target.closest('[data-sid]').dataset.sid;
      if (e.target.checked) selected.add(sid); else selected.delete(sid);
      refreshChrome();
    });
    $('attSelectAll').addEventListener('change', e => {
      if (e.target.checked) lastVisible.forEach(s => selected.add(s.id)); else lastVisible.forEach(s => selected.delete(s.id));
      renderRoster();
    });
    $('attClearSelection').addEventListener('click', () => { selected.clear(); renderRoster(); });
    const myBtn = $('attSelectMyClasses');
    if (myBtn) myBtn.addEventListener('click', selectMyClasses);
    $('attApplyRow').addEventListener('click', e => {
      const b = e.target.closest('[data-apply]'); if (!b || !selected.size) return;
      const n = selected.size; applyTo([...selected], b.dataset.apply); selected.clear(); renderRoster();
      toast(`تم تطبيق «${LABEL[b.dataset.apply]}» على ${n} (لم يُحفظ بعد)`);
    });
    $('allPresentBtn').addEventListener('click', () => bulkAll('present'));
    $('allAbsentBtn').addEventListener('click', () => bulkAll('absent'));
    $('clearStatusBtn').addEventListener('click', () => bulkAll(''));
    $('attSaveBtn').addEventListener('click', save);
    $('attDiscardBtn').addEventListener('click', async () => {
      if (await askDialog({ title: 'تجاهل التغييرات', message: `تجاهل ${pending.size} تغيير غير محفوظ والرجوع لآخر حالة محفوظة؟`, okText: 'تجاهل', cancelText: 'إلغاء', danger: true })) discard();
    });

    $('openExtraMeetingBtn').addEventListener('click', () => { $('extraMeetingForm').reset(); $('extraMeetingDate').value = today(); $('extraMeetingDialog').showModal(); });
    $('closeExtraDialog').addEventListener('click', () => $('extraMeetingDialog').close());
    $('cancelExtraBtn').addEventListener('click', () => $('extraMeetingDialog').close());
    $('extraMeetingForm').addEventListener('submit', e => { e.preventDefault(); createExtraMeeting(); });

    window.addEventListener('beforeunload', e => { if (pending.size) { e.preventDefault(); e.returnValue = ''; } });

    /* رابط ١: جولة من غائبي الاجتماع المحفوظ. البوابة هنا (أمين بس)، والكتابة نفس
       مسار الإنشاء الموجود جوه rounds-ui. لو فيه تعديلات حضور لسه ما اتحفظتش،
       بنطلب الحفظ الأول — الجولة بتتعمل من الحضور المحفوظ مش من المسودة. */
    const roundBtn = $('attRoundBtn');
    if (roundBtn) {
      roundBtn.hidden = !(root.KTRole && root.KTRole.isAdmin && root.KTRole.isAdmin());
      roundBtn.addEventListener('click', async () => {
        /* الدور بيتقرأ وقت الضغط مش وقت التحميل: الحساب بيوصل بعد الإقلاع */
        const admin = !!(root.KTRole && root.KTRole.isAdmin && root.KTRole.isAdmin());
        if (!admin) return;
        if (pending.size) { if (root.toast) root.toast('احفظ الحضور الأول — الجولة بتتعمل من الحضور المحفوظ'); return; }
        if (!meetingId) { if (root.toast) root.toast('اختار اجتماع الأول'); return; }
        if (root.KTRoundsUI && root.KTRoundsUI.fromMeeting) await root.KTRoundsUI.fromMeeting(meetingId);
      });
    }
  }

  root.KTAttendance = {
    render() { renderMeetingSelect(); ensureRestored(); renderRoster(); },
    refresh() {
      if (pending.size && meetingId && !meetingById(meetingId)) { pending.clear(); selected.clear(); clearDraftFor(meetingId); }
      renderMeetingSelect(); ensureRestored(); renderRoster();
    },
    setMeeting(id) { if (id !== meetingId) { pending.clear(); selected.clear(); draftNote = ''; draftBase = null; } meetingId = id; if (id) { restoredFor = id; restoreDraft(id, savedMap()); } },
    hasPending: () => pending.size > 0,
    pendingCount: () => pending.size,
    discardPending(id) { const t = id || meetingId; if (!id || id === meetingId) { pending.clear(); selected.clear(); } clearDraftFor(t); },
    forgetAll() { pending.clear(); selected.clear(); clearAllDrafts(); },
    clearDraftFor,
    currentMeetingId: () => meetingId,
    isEditable: () => curGate().editable,
    wire,
    /* مقبض للفحص فقط: الفحص لازم يمشي على نفس مسار الحفظ الحقيقي (save)، مش على نسخة منه */
    __setStatus: setStatus, __save: save, __savedMap: savedMap
  };
})(window);

