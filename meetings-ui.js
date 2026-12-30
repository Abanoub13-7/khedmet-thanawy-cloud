/* خدمة ثانوي — واجهة الاجتماع الموحّد (meetings-ui.js)
 *
 * شريط تبويبات واحد يظهر في شاشة الاجتماع (بيانات / توزيعة / حضور / تقرير) وفي شاشة الحضور، لنفس meeting.id دون نسخ.
 * يحتوي أيضًا مسارات: اعتماد التوزيعة، إنهاء الاجتماع، إعادة الفتح (المدير + PIN)، سجل التدقيق، مراجعة السجلات القديمة، وتقارير PDF.
 * المنطق في meeting-service.js، وهذه الوحدة تعرض وتستدعي وتحفظ (trySave) فقط.
 */
(function (root) {
  'use strict';
  const $ = id => document.getElementById(id);
  const M = () => root.KTMeeting;
  const st = () => root.KTData.state;
  const TABS = [['info', 'بيانات الاجتماع'], ['distribution', 'توزيعة الفقرات'], ['attendance', 'تسجيل الحضور'], ['report', 'التقرير النهائي']];
  const LC_TONE = { preparing: 'orange', distribution_ready: 'navy', in_progress: 'gold', completed: 'green', legacy_review: 'red', legacy_approved: 'green' };

  const lifecycleChip = m => `<span class="chip ${LC_TONE[m.lifecycle] || ''}" data-lc="${esc(m.lifecycle || '')}">${esc(M().LC_LABEL[m.lifecycle] || '—')}</span>`;
  const meeting = id => st().meetings.find(m => m.id === id);
  const fmtDT = iso => root.KTReportsPDF ? root.KTReportsPDF.fmtDateTime(iso) : (iso || '—');
  /* «الحضور مكتمل» للخادم على نطاقه هو في الاجتماع؛ أمين الخدمة على الكل.
     ده عرض فقط: attendanceCompletedAt العام في syncLifecycle لا يتأثر. */
  const scopedStats = m => (root.KTRole && !root.KTRole.isAdmin())
    ? M().attendanceStats(m, st(), s => root.KTRole.canSee(m, s))
    : M().attendanceStats(m, st());
  /* اكتمال الخادم اكتمال نطاقه بس، مش إغلاق الاجتماع: الكلمة بتتقال صريحة (I53) */
  const scopedSuffix = () => (root.KTRole && root.KTRole.isServant && root.KTRole.isServant()) ? ' (نطاقك)' : '';

  function refreshEverything() {
    try { refreshAll(); } catch (e) { console.warn(e); }
    if (activeView === 'attendance' && root.KTAttendance) root.KTAttendance.render();
    if (activeView === 'regularity' && root.KTRegularityUI) root.KTRegularityUI.render();
  }

  /* ---------- بطاقة الاجتماع في القائمة ---------- */
  function cardHtml(m) {
    const a = scopedStats(m), d = M().distributionInfo(m), [y, mo, dd] = m.date.split('-');
    const locked = M().isLocked(m);
    const distChip = d.approved ? '<span class="chip green">التوزيعة: معتمدة</span>' : (d.stale ? '<span class="chip red">التوزيعة: عُدِّلت وتحتاج اعتمادًا</span>' : `<span class="chip orange">التوزيعة: غير معتمدة${d.unassigned ? ' (' + d.unassigned + ' بلا خادم)' : ''}</span>`);
    const attChip = `<span class="chip ${a.complete ? 'green' : 'orange'}">الحضور: ${a.recorded}/${a.expected}${a.complete ? ' مكتمل' + scopedSuffix() : ''}</span>`;
    const btn = (act, text, cls) => `<button class="mini-btn ${cls || ''}" data-mc-act="${act}" data-mc-id="${esc(m.id)}">${text}</button>`;
    let acts = '';
    if (m.status === 'cancelled') acts = '';
    else if (m.lifecycle === 'completed' || m.lifecycle === 'legacy_approved') acts = btn('pdf', 'تقرير PDF') + btn('audit', 'سجل التدقيق') + btn('reopen', 'إعادة فتح (المدير)');
    else if (m.lifecycle === 'legacy_review') acts = btn('legacy', 'مراجعة واعتماد') + btn('att', 'الحضور');
    else if (m.lifecycle === 'in_progress') acts = btn('att', 'فتح الحضور') + btn('dist', 'مراجعة التوزيعة');
    else acts = btn('dist', 'إدارة التوزيعة') + btn('att', 'الحضور');
    const cancelNote = m.status === 'cancelled'
      ? '<p class="mc-cancel-note">سبب الإلغاء: ' + esc(m.cancelledReason || '—') + (m.cancelledBy ? ' · ' + esc(m.cancelledBy) : '') + '</p>'
      : '';
    return `<article class="plan-card meeting-card ${m.status === 'cancelled' ? 'cancelled' : ''}" data-meeting="${esc(m.id)}">
      <div class="mc-top"><div class="meeting-date-badge"><strong>${esc(dd)}</strong><span>${esc(mo)}/${esc(y)}</span></div>
      <div class="meeting-main"><strong class="mc-title">${esc(m.name)}</strong><small class="mc-date">${esc(weekdayName(m.date))} ${esc(fmtDate(m.date))}${m.startTime ? ` · ${esc(PlanPDF.time12(m.startTime))}` : ''}</small></div></div>
      <div class="mc-status">${lifecycleChip(m)}${m.status === 'cancelled' ? '<span class="chip orange">ملغي</span>' : ''}${distChip}${attChip}${locked ? '<span class="chip">🔒 مقفل</span>' : ''}</div>
      <div class="mc-counts"><span><b>${a.expected}</b> مخدوم</span><span><b>${d.people}</b> خادم</span><span><b>${d.segments}</b> فقرة</span></div>
      ${cancelNote}
      <div class="mc-actions">${acts}</div>
      <button class="primary-btn mc-open" data-open-plan="${esc(m.id)}">فتح الاجتماع</button></article>`;
  }
  /* ---------- إلغاء جمعة الخدمة وإرجاعها ----------
     الإلغاء بيحط حالة على نفس الصف ومش بيمسحه: صف الجمعة اللي بيفضل هو اللي بيمنع توليدها تاني
     على أي جهاز (KTMeeting.weeklyMissingDays). السبب مطلوب وبيظهر على الكارت. */
  const actorName = () => {
    try { const me = root.KTRole && root.KTRole.get ? root.KTRole.get() : null; return (me && me.name) || ''; } catch (_) { return ''; }
  };
  async function cancelMeetingFlow(id) {
    const m = meeting(id); if (!m) return;
    if (!(root.KTRole && root.KTRole.isAdmin && root.KTRole.isAdmin())) { toast('إلغاء الاجتماع لأمين الخدمة بس.'); return; }
    const g = M().cancelGate(m, st());
    if (!g.ok) { await root.askDialog({ title: 'مش هينفع تلغي الاجتماع', message: g.reason, okText: 'حسنًا', hideCancel: true }); return; }
    const v = await root.askForm({
      title: 'إلغاء اجتماع',
      message: 'الجمعة دي هتفضل في قائمة الاجتماعات معلّمة «ملغي»، وما هترجعش تتولّد لوحدها على أي جهاز.',
      fields: [{ name: 'reason', label: 'سبب الإلغاء (هيظهر على كارت الاجتماع)', type: 'text', required: true, maxLength: 120 }],
      okText: 'إلغاء الاجتماع', cancelText: 'رجوع', danger: true,
    });
    if (!v) return;
    const r = M().cancelMeeting(m, st(), { by: actorName(), reason: String(v.reason || '').replace(/\s+/g, ' ').trim() });
    if (!r.ok) { await root.askDialog({ title: 'مش هينفع تلغي الاجتماع', message: r.reason, okText: 'حسنًا', hideCancel: true }); return; }
    if (!await trySave()) return;
    refreshEverything(); toast('تم إلغاء الاجتماع — ظاهر في القائمة معلّم «ملغي»');
  }
  async function uncancelMeetingFlow(id) {
    const m = meeting(id); if (!m) return;
    if (!(root.KTRole && root.KTRole.isAdmin && root.KTRole.isAdmin())) { toast('إرجاع الاجتماع لأمين الخدمة بس.'); return; }
    const g = M().uncancelGate(m);
    if (!g.ok) { await root.askDialog({ title: 'مش هينفع ترجّع الاجتماع', message: g.reason, okText: 'حسنًا', hideCancel: true }); return; }
    const ok = await root.askDialog({ title: 'إرجاع الاجتماع', message: 'الاجتماع هيرجع زي ما كان، والسبب اللي اتكتب هيتشال من الكارت.', okText: 'إرجاع الاجتماع', cancelText: 'رجوع' });
    if (!ok) return;
    const r = M().uncancelMeeting(m, st(), { by: actorName() });
    if (!r.ok) { await root.askDialog({ title: 'مش هينفع ترجّع الاجتماع', message: r.reason, okText: 'حسنًا', hideCancel: true }); return; }
    if (!await trySave()) return;
    refreshEverything(); toast('تم إرجاع الاجتماع');
  }

  async function cardAction(act, id) {
    const m = meeting(id); if (!m) return;
    if (act === 'dist') return root.openPlan(id, 'distribution');
    if (act === 'att') return openTab(id, 'attendance');
    if (act === 'pdf') return exportReport(id);
    if (act === 'audit') return showAudit(id);
    if (act === 'reopen') return reopen(id);
    if (act === 'finalize') return finalize(id);
    if (act === 'legacy') return root.openPlan(id, 'report');
    if (act === 'cancel') return cancelMeetingFlow(id);
    if (act === 'uncancel') return uncancelMeetingFlow(id);
  }

  /* ---------- شريط التبويبات ---------- */
  function mountBar(el, m, active) {
    const locked = M().isLocked(m);
    const dateLine = `${weekdayName(m.date)} ${fmtDate(m.date)}${m.startTime ? ' · ' + PlanPDF.time12(m.startTime) : ''}`;
    el.innerHTML = `<section class="meeting-unified-head" data-mid="${esc(m.id)}">
        <img class="meeting-unified-logo" src="assets/logo-khedmet-thanawy-sm.png" alt="شعار خدمة ثانوي" width="52" height="57">
        <div class="meeting-unified-title"><h2>${esc(m.name)}</h2><p>${esc(dateLine)}</p><div class="meeting-unified-meta">${lifecycleChip(m)}${m.type === 'weekly' ? '<span class="chip">أسبوعي تلقائي</span>' : ''}</div></div>
      </section>
      <nav class="meeting-tabs" role="tablist" aria-label="مراحل الاجتماع">${TABS.filter(([k]) => k !== 'distribution' || !!(root.KTRole && root.KTRole.isAdmin && root.KTRole.isAdmin())).map(([k, t]) => `<button type="button" role="tab" class="tab ${k === active ? 'active' : ''}" aria-selected="${k === active}" data-mtab="${k}">${t}</button>`).join('')}</nav>
      <div class="meeting-statusbar">${locked ? '<span class="chip">🔒 مقفل ضد التعديل العادي</span>' : ''}<span class="mb-spacer"></span><span class="mb-actions"></span></div>`;
    el.querySelectorAll('[data-mtab]').forEach(b => b.addEventListener('click', () => openTab(m.id, b.dataset.mtab)));
    const box = el.querySelector('.mb-actions');
    const add = (txt, cls, fn) => { const b = document.createElement('button'); b.type = 'button'; b.className = cls; b.textContent = txt; b.addEventListener('click', fn); box.appendChild(b); return b; };
    if (active === 'attendance' && !locked && m.lifecycle !== 'legacy_review' && m.status !== 'cancelled') add('إنهاء الاجتماع واعتماد السجل', 'primary-btn js-finalize', () => finalize(m.id));
    if (locked) add('إعادة فتح الاجتماع للتعديل', 'secondary-btn js-reopen', () => reopen(m.id));
    const isAdmin = !!(root.KTRole && root.KTRole.isAdmin && root.KTRole.isAdmin());
    if (isAdmin && m.status === 'cancelled') add('إرجاع الاجتماع', 'secondary-btn js-uncancel', () => uncancelMeetingFlow(m.id));
    else if (isAdmin && !locked && m.lifecycle !== 'legacy_review') add('إلغاء الاجتماع', 'secondary-btn js-cancel', () => cancelMeetingFlow(m.id));
  }
  async function openTab(id, tab) {
    if (tab === 'attendance') {
      if (root.planLeaveCheck && !await root.planLeaveCheck()) return;
      root.KTAttendance.setMeeting(id);
      await root.go('attendance'); root.KTAttendance.render(); return;
    }
    return root.openPlanTab(id, tab);
  }
  function renderAttendanceBar(meetingId) {
    const box = $('attMeetingBar'); if (!box) return;
    const m = meetingId && meeting(meetingId);
    if (!m) { box.innerHTML = ''; return; }
    mountBar(box, m, 'attendance');
    const g = M().attendanceGate(m); const ban = $('attLockBanner');
    if (ban) { ban.hidden = g.editable; ban.textContent = g.editable ? '' : '🔒 ' + g.reason; ban.className = 'plan-banner' + (g.locked ? '' : ' err'); }
  }

  /* ---------- تبويب بيانات الاجتماع ---------- */
  function renderInfo(el, m) {
    const locked = M().isLocked(m); const d = M().distributionInfo(m); const a = scopedStats(m);
    const row = (k, v) => `<tr><th>${k}</th><td>${v}</td></tr>`;
    const time = m.startTime && m.endTime ? `${PlanPDF.time12(m.startTime)} — ${PlanPDF.time12(m.endTime)}` : m.startTime ? PlanPDF.time12(m.startTime) : '—';
    el.innerHTML = `<div class="panel"><table class="kv-table"><tbody>
      ${row('اسم الاجتماع', esc(m.name))}${row('التاريخ', esc(weekdayName(m.date) + ' ' + fmtDate(m.date)))}${row('الوقت', esc(time))}${row('الفئة المستهدفة', esc(m.grade || 'كل الصفوف'))}
      ${row('ملاحظات', m.notes && m.notes.trim() ? esc(m.notes) : '—')}${row('الحالة', lifecycleChip(m))}
      ${row('توزيعة الخدام', d.approved ? 'معتمدة · ' + esc(fmtDT(m.distributionApprovedAt)) : 'غير معتمدة')}${row('الحضور', `${a.recorded} من ${a.expected} مسجَّل${a.complete ? ' (مكتمل' + scopedSuffix() + ')' : ''}`)}
      ${m.finalizedAt && locked ? row('تاريخ الإنهاء', esc(fmtDT(m.finalizedAt))) : ''}${m.reopenedAt ? row('آخر إعادة فتح', esc(fmtDT(m.reopenedAt)) + ' · ' + esc(m.reopeningReason || '')) : ''}
      </tbody></table>
      <div class="plan-actions"><button class="secondary-btn" id="infoEditBtn" ${locked ? 'disabled title="الاجتماع مقفل"' : ''}>✎ تعديل بيانات الاجتماع</button><button class="secondary-btn" id="infoAuditBtn">سجل التدقيق</button></div></div>`;
    const nxt = document.createElement('div'); nxt.className = 'meeting-next';
    nxt.innerHTML = `<h3 class="meeting-next-title">الخطوة التالية في هذا الاجتماع</h3><div class="meeting-next-grid">
      <button type="button" class="next-card" data-next="distribution"><span class="next-ico" aria-hidden="true"><svg class="ico"><use href="#i-list"/></svg></span><span class="next-txt"><strong>توزيعة الفقرات</strong><small>${d.approved ? 'معتمدة' : 'ترتيب الفقرات والخدام المسؤولين'} · ${d.segments} فقرة</small></span></button>
      <button type="button" class="next-card" data-next="attendance"><span class="next-ico" aria-hidden="true"><svg class="ico"><use href="#i-clipboard"/></svg></span><span class="next-txt"><strong>تسجيل الحضور</strong><small>${a.recorded} من ${a.expected} مسجَّل${a.complete ? ' · مكتمل' + scopedSuffix() : ''}</small></span></button>
      <button type="button" class="next-card" data-next="report"><span class="next-ico" aria-hidden="true"><svg class="ico"><use href="#i-chart"/></svg></span><span class="next-txt"><strong>التقرير النهائي</strong><small>ملخص الاجتماع وملف PDF</small></span></button></div>`;
    el.appendChild(nxt);
    nxt.querySelectorAll('[data-next]').forEach(b => b.addEventListener('click', () => openTab(m.id, b.dataset.next)));
    $('infoEditBtn').addEventListener('click', () => root.openPlanMeetingForm(m.id));
    $('infoAuditBtn').addEventListener('click', () => showAudit(m.id));
  }

  function classAssignmentsHtml(m) {
    const list = m.classAssignments || []; if (!list.length) return '';
    const by = {}; list.forEach(c => { (by[c.grade] = by[c.grade] || []).push(c.servantName || '—'); });
    return `<div class="panel class-assign-view"><h3 class="sub-h">توزيع الخدام على الفصول</h3>${Object.keys(by).map(g => `<div class="ca-row"><strong>${esc(g)}</strong><span>${by[g].map(esc).join('، ')}</span></div>`).join('')}</div>`;
  }

  /* ---------- تبويب التقرير النهائي ---------- */
  function renderReport(el, m) {
    const a = scopedStats(m), d = M().distributionInfo(m); const final = m.lifecycle === 'completed' || m.lifecycle === 'legacy_approved';
    const card = (l, v, c) => `<div class="att-stat ${c || ''}"><strong>${v}</strong><span>${l}</span></div>`;
    let note = '';
    if (!final) note = `<div class="plan-banner err"><b>مسودة:</b> هذا الاجتماع لم يُنهَ بعد، فأي تقرير يُصدَّر الآن يُعلَّم «مسودة — غير معتمد».</div>`;
    if (m.lifecycle === 'legacy_review') {
      const as = M().legacyAssessment(m, st());
      note += `<div class="plan-banner ${as.eligible ? '' : 'err'}"><b>سجل قديم يحتاج مراجعة المدير.</b> لا يدخل في «متابعة الانتظام» قبل اعتماده.${as.eligible ? '' : '<br>' + as.problems.map(esc).join('<br>')}</div>`;
    }
    el.innerHTML = `${note}<div class="att-summary">${card('الإجمالي', a.expected, 'total')}${card('حاضر', a.present, 'present')}${card('غائب', a.absent, 'absent')}${card('معتذر', a.excused, 'excused')}${card('لم يسجل', a.unrecorded, 'unrec')}</div>
      <div class="panel"><div class="student-meta"><span class="chip">نسبة الحضور: ${a.rate == null ? '—' : a.rate + '%'}</span><span class="chip">${d.people} خادم</span><span class="chip">${d.segments} فقرة</span>${d.approved ? '<span class="chip green">التوزيعة معتمدة</span>' : '<span class="chip orange">التوزيعة غير معتمدة</span>'}</div>
      <p class="muted small">نسبة الحضور = الحاضرون ÷ (الحاضرون + الغائبون + المعتذرون). الاعتذار يدخل في المقام ولا يُحسب حضورًا، و«لم يسجل» لا يُحسب غيابًا.</p>
      <div class="plan-actions" id="reportActions"></div></div>`;
    const box = $('reportActions'); const add = (t, c, fn, id) => { const b = document.createElement('button'); b.className = c; b.textContent = t; if (id) b.id = id; b.addEventListener('click', fn); box.appendChild(b); };
    add('معاينة PDF', 'secondary-btn', () => previewReport(m.id), 'rpPreview'); add(final ? 'تصدير التقرير الكامل PDF' : 'تصدير مسودة PDF', 'primary-btn', () => exportReport(m.id), 'rpExport');
    add('سجل التدقيق', 'secondary-btn', () => showAudit(m.id), 'rpAudit');
    if (m.lifecycle === 'legacy_review') add('اعتماد السجل القديم (المدير)', 'primary-btn', () => approveLegacy(m.id), 'rpLegacy');
  }

  /* ---------- اعتماد التوزيعة ---------- */
  async function approveDistribution(id) {
    const m = meeting(id); if (!m) return;
    const r = M().approveDistribution(m, st(), M().ACTOR_LOCAL);
    if (!r.ok) { await askDialog({ title: r.started ? 'انتهت مهلة اعتماد التوزيعة' : 'لا يمكن اعتماد التوزيعة', message: r.started ? '' : 'أكمل التالي أولًا:', items: r.errors, okText: 'حسنًا', hideCancel: true }); return; }
    if (!await trySave()) return;
    toast('تم اعتماد توزيعة الخدام'); refreshEverything();
  }

  /* ---------- إنهاء الاجتماع ---------- */
  async function finalize(id) {
    const m = meeting(id); if (!m) return;
    if (root.KTAttendance.hasPending() && root.KTAttendance.currentMeetingId() === id) {
      await askDialog({ title: 'احفظ الحضور أولًا', message: `يوجد ${root.KTAttendance.pendingCount()} تغيير في الحضور لم يُحفظ بعد. احفظه ثم أنهِ الاجتماع.`, okText: 'حسنًا', hideCancel: true }); return;
    }
    const chk = M().finalizeChecks(m, st());
    if (!chk.ok) { await askDialog({ title: 'لا يمكن إنهاء الاجتماع بعد', message: 'يلزم استكمال التالي:', items: chk.errors, okText: 'حسنًا', hideCancel: true }); return; }
    const s = chk.stats;
    const ok = await askDialog({
      title: 'إنهاء الاجتماع واعتماد السجل', message: `مراجعة أخيرة لاجتماع «${m.name}» بتاريخ ${m.date}:`,
      items: [`المخدومون: ${s.expected} (حاضر ${s.present} · غائب ${s.absent} · معتذر ${s.excused}) · نسبة الحضور ${s.rate}%`, `الخدام المشاركون: ${chk.dist.people} · الفقرات: ${chk.dist.segments}`,
        'بعد الإنهاء تُقفل بيانات الاجتماع وتوزيعته وسجل حضوره ضد التعديل العادي.', 'لا يستطيع إعادة فتحه إلا المدير برمزه وبسبب مكتوب، ويُسجَّل ذلك في سجل التدقيق.'],
      okText: 'إنهاء واعتماد', cancelText: 'مراجعة مرة أخرى', danger: true
    });
    if (!ok) return;
    const r = M().finalize(m, st(), M().ACTOR_LOCAL);
    if (!r.ok) { await askDialog({ title: 'تعذر الإنهاء', message: '', items: r.errors, okText: 'حسنًا', hideCancel: true }); return; }
    if (!await trySave()) return;
    toast('تم إنهاء الاجتماع واعتماد السجل'); refreshEverything();
  }

  /* ---------- إعادة الفتح ---------- */
  async function reopen(id) {
    const m = meeting(id); if (!m || !M().isLocked(m)) return;
    const vals = await root.askForm({
      title: 'إعادة فتح الاجتماع للتعديل',
      message: `«${m.name}» — ${m.date}.`,
      items: ['إعادة الفتح بتخلي الخدام المسجّلين في توزيعة الاجتماع يسجّلوا الحضور تاني.', 'البيانات السابقة تفضل محفوظة، والسبب بيتسجّل في سجل التدقيق باسم حسابك.'],
      okText: 'إعادة الفتح', cancelText: 'إلغاء', danger: true,
      fields: [{ name: 'reason', label: 'سبب إعادة الفتح (إجباري)', type: 'textarea', required: true, maxLength: 300 }],
      validate: v => (String(v.reason || '').trim().length < 3 ? 'اكتب سببًا واضحًا (3 أحرف على الأقل).' : null)
    });
    if (!vals) return;
    const r = M().reopen(m, st(), { reason: vals.reason });
    if (!r.ok) { await askDialog({ title: 'تعذرت إعادة الفتح', message: '', items: r.errors, okText: 'حسنًا', hideCancel: true }); return; }
    if (!await trySave()) return;
    /* السجل بقى بيتكتب على السيرفر، فبنسحب عشان يظهر في سجل التدقيق فورًا */
    try { await KTData.reload(); } catch (_) { /* لو فشل، السجل هيظهر مع أول مزامنة */ }
    toast('أُعيد فتح الاجتماع للتعديل. لا تنسَ إنهاءه واعتماده بعد التعديل'); refreshEverything();
  }

  /* ---------- مراجعة السجلات القديمة ---------- */
  async function approveLegacy(id) {
    const m = meeting(id); if (!m) return;
    const as = M().legacyAssessment(m, st());
    if (!as.eligible) { await askDialog({ title: 'بيانات الحضور غير كافية للاعتماد', message: 'لا تُختلق حالات حضور. استكمل التالي أولًا:', items: as.problems, okText: 'حسنًا', hideCancel: true }); return; }
    const s = as.stats;
    const vals = await root.KTManager.promptOrConfirm({
      title: 'اعتماد سجل قديم لاحتساب الانتظام', message: `«${m.name}» — ${m.date}`, confirmWord: 'اعتماد',
      items: [`حاضر ${s.present} · غائب ${s.absent} · معتذر ${s.excused} من ${s.expected}.`, 'بعد الاعتماد يدخل في «متابعة الانتظام» ويُقفل ضد التعديل العادي.', 'لا تُنشأ لهذا الاجتماع تواريخ اعتماد توزيعة أو إنهاء قديمة؛ يُسجَّل اعتماد المدير الحالي فقط.'],
      okText: 'اعتماد', fields: [{ name: 'note', label: 'ملاحظة المراجعة (اختياري)', type: 'text', maxLength: 200 }],
      proofScope: 'legacy_approval'
    });
    if (!vals || !vals.managerProof) return;          /* إلغاء الحوار أو غياب إثبات التحقق = لا اعتماد */
    const r = M().approveLegacy(m, st(), { note: vals.note, managerProof: vals.managerProof });
    if (!r.ok) { await askDialog({ title: 'تعذر الاعتماد', message: '', items: r.errors, okText: 'حسنًا', hideCancel: true }); return; }
    if (!await trySave()) return;
    toast('تم اعتماد السجل القديم'); refreshEverything();
  }

  /* ---------- سجل التدقيق ---------- */
  function describe(ev) {
    const pv = ev.previousValues || {}, nv = ev.newValues || {};
    const parts = [];
    if (pv.lifecycle !== undefined || nv.lifecycle !== undefined) parts.push(`الحالة: ${M().LC_LABEL[pv.lifecycle] || pv.lifecycle || '—'} ← ${M().LC_LABEL[nv.lifecycle] || nv.lifecycle || '—'}`);
    if (ev.eventType === 'finalized' && nv.finalizedAt) parts.push('وقت الإنهاء: ' + fmtDT(nv.finalizedAt));
    if (nv.changesSinceReopen) { const c = nv.changesSinceReopen; parts.push(`تغييرات منذ إعادة الفتح: ${c.attendance.length} في الحضور${c.distributionChanged ? '، تغيير في التوزيعة' : ''}`); }
    if (ev.eventType === 'change_attendance' && nv.changes) { const nm = id => (st().students.find(s => s.id === id) || {}).name || id; parts.push(nv.changes.map(c => `${nm(c.studentId)}: ${c.from || 'لم يسجل'} ← ${c.to || 'لم يسجل'}`).join('؛ ')); }
    return parts;
  }
  function showAudit(id) {
    const m = meeting(id); const dlg = $('auditDialog'); if (!m || !dlg) return;
    $('auditTitle').textContent = `سجل التدقيق — ${m.name} (${m.date})`;
    const body = $('auditBody'); body.textContent = '';
    const evs = M().auditOf(id, st());
    if (!evs.length) { const p = document.createElement('p'); p.className = 'empty-hint'; p.textContent = 'لا توجد أحداث مسجّلة لهذا الاجتماع بعد.'; body.appendChild(p); }
    evs.forEach(ev => {
      const d = document.createElement('div'); d.className = 'audit-item'; d.dataset.event = ev.eventType;
      const h = document.createElement('strong'); h.textContent = M().EVENT_LABEL[ev.eventType] || ev.eventType; d.appendChild(h);
      const meta = document.createElement('small'); meta.textContent = `${fmtDT(ev.timestamp)} · ${ev.actor === M().ACTOR_MANAGER ? 'المدير (PIN)' : ev.actor === M().ACTOR_LOCAL ? M().ACTOR_LOCAL_AR : ev.actor}`; d.appendChild(meta);
      if (ev.reason) { const r = document.createElement('p'); r.textContent = 'السبب: ' + ev.reason; d.appendChild(r); }
      describe(ev).forEach(t => { const p = document.createElement('p'); p.className = 'muted small'; p.textContent = t; d.appendChild(p); });
      body.appendChild(d);
    });
    dlg.showModal();
  }

  /* ---------- معاينة/تصدير PDF (يعيد استخدام نافذة المعاينة الحالية) ---------- */
  async function showPdfPreview(title, make, opts) {
    const box = $('previewPages'); box.innerHTML = '<div class="empty-hint">جارٍ تجهيز المعاينة…</div>';
    /* الكارنيهات بتروح المطبعة كملف: مفيش «طباعة» في المتصفح جانبها. باقي التقارير زي ما هي. */
    const pr = $('previewPrint');
    if (pr) { const noPrint = !!(opts && opts.noPrint); pr.hidden = noPrint; pr.style.display = noPrint ? 'none' : ''; }
    $('previewTitle').textContent = title; $('previewShare').hidden = true; $('previewDialog').showModal();
    try {
      if (typeof DecompressionStream === 'undefined') throw new Error('nostream');
      const r = make();
      /* التصدير ممكن ييجي من السيرفر (كارنيهات): المعاينة محلية والملف اللي بينزل من السيرفر.
         كله بيمر من سطر تنزيل واحد، فالحارس والاختبارات بتشوف مسار واحد. */
      const custom = {
        r,
        export() {
          const save = (blob, name, local) => {
            downloadBlob(blob, name);
            /* نافذة المعاينة native dialog في الـtop layer، فالتوست بيختفي وراها.
               بنقفلها بعد ما الملف نزل عشان الرسالة تتشاف فعلًا. */
            const dlg = $('previewDialog');
            if (dlg && dlg.open) dlg.close();
            toast((local ? 'تم تصدير الملف (اتعمل على الجهاز — السيرفر مش متاح): ' : 'تم تصدير الملف: ') + name);
          };
          if (r.serverFetch) {
            toast('بيتجهّز على السيرفر…');
            r.serverFetch().then(f => save(f.blob, f.name, f.local)).catch(e => {
              /* نفس سبب إغلاق النافذة في مسار النجاح: الرفض كمان توست، والتوست بيختفي
                 ورا نافذة المعاينة المفتوحة (native dialog في الـtop layer). */
              const dlg = $('previewDialog');
              if (dlg && dlg.open) dlg.close();
              toast((e && e.message) || 'تعذر تجهيز الملف.');
            });
            return;
          }
          save(r.blob, r.name);
        },
        async print() { await printCanvases(r); },
      };
      previewState = { id: null, r: null, custom };
      const canvases = await PlanPDF.renderCanvases(r.layout, 1.6);
      box.textContent = ''; canvases.forEach(c => { c.setAttribute('role', 'img'); c.setAttribute('aria-label', 'صفحة من التقرير'); box.appendChild(c); });
    } catch (e) { console.error(e); box.innerHTML = '<div class="empty-hint">المعاينة غير مدعومة في هذا المتصفح. يمكنك استخدام «تصدير PDF» مباشرة.</div>'; previewState = { id: null, r: null, custom: { r: null, export() { try { const r = make(); downloadBlob(r.blob, r.name); } catch (x) { toast('تعذر إنشاء ملف PDF'); } }, print() { toast('الطباعة غير مدعومة هنا. صدّر الملف ثم اطبعه.'); } } }; }
  }
  async function printCanvases(r) {
    try {
      const canvases = await PlanPDF.renderCanvases(r.layout, 3); const area = $('printArea'); area.textContent = '';
      canvases.forEach(c => { const i = new Image(); i.alt = ''; i.src = c.toDataURL('image/png'); area.appendChild(i); });
      const cleanup = () => { area.textContent = ''; window.removeEventListener('afterprint', cleanup); }; window.addEventListener('afterprint', cleanup);
      await Promise.all([...area.querySelectorAll('img')].map(i => i.decode ? i.decode().catch(() => {}) : Promise.resolve())); setTimeout(() => window.print(), 50);
    } catch (e) { toast('تعذرت الطباعة من هذا المتصفح.'); }
  }
  function previewReport(id) { if (!(root.KTRole && root.KTRole.guardExport())) return; const m = meeting(id); if (m) return showPdfPreview(`تقرير ${m.name} — ${fmtDate(m.date)}`, () => root.KTReportsPDF.meetingReport(id)); } /* I53 */
  function exportReport(id) {
    if (!(root.KTRole && root.KTRole.guardExport())) return; /* I53 */
    try { const r = root.KTReportsPDF.meetingReport(id); downloadBlob(r.blob, r.name); toast('تم تصدير الملف: ' + r.name); }
    catch (e) { console.error(e); toast('تعذر إنشاء ملف PDF'); }
  }

  root.KTMeetingsUI = { cardHtml, cardAction, cancelMeetingFlow, uncancelMeetingFlow, lifecycleChip, mountBar, renderAttendanceBar, renderInfo, renderReport, classAssignmentsHtml, approveDistribution, finalize, reopen, approveLegacy, showAudit, showPdfPreview, previewReport, exportReport, openTab };
})(window);


