/* خدمة ثانوي — واجهة «متابعة الانتظام» (regularity-ui.js)
 * تحليل الحضور عبر الاجتماعات المُنهاة والمعتمدة فقط. الحساب في KTMeeting.regularity (meeting-service.js):
 *   النسبة = الحاضر ÷ إجمالي الاجتماعات المُنهاة المحلَّلة × 100 (الاعتذار في المقام لا في البسط؛ «لم يسجل» لا يُحسب غيابًا).
 */
(function (root) {
  'use strict';
  const $ = id => document.getElementById(id);
  const M = () => root.KTMeeting, st = () => root.KTData.state;
  const f = { period: 'last8', n: 8, from: '', to: '', grade: '', education: '', studentId: '', category: '', view: 'focus', more: false };
  let inited = false;
  const TONE = { perfect: 'green', regular: 'green', follow: 'orange', irregular: 'red', nodata: '' };
  const STAT_AR = { present: 'حاضر', absent: 'غائب', excused: 'معتذر', unrecorded: 'لم يُسجَّل' };

  function options() {
    const o = { grade: f.grade, education: f.education, studentId: f.studentId, category: f.category };
    if (f.period === 'range') Object.assign(o, { mode: 'range', from: f.from, to: f.to });
    else Object.assign(o, { mode: 'last', n: f.period === 'custom' ? Math.max(1, parseInt(f.n, 10) || 8) : parseInt(f.period.replace('last', ''), 10) });
    return o;
  }
  const opt = (v, t, sel) => `<option value="${esc(v)}" ${String(sel) === String(v) ? 'selected' : ''}>${esc(t)}</option>`;

  const SEV = { irregular: ['عاجل', 'red'], follow: ['متابعة', 'orange'] };
  function dots(history) {
    const h = history.slice().sort((a, b) => a.date.localeCompare(b.date)).slice(-8);
    return h.map((x, i) => `<i class="rg-dot ${x.status}" style="--i:${i}" title="${esc(x.date)}: ${esc(STAT_AR[x.status])}"></i>`).join('');
  }
  function trailingAbsent(history) {
    const h = history.slice().sort((a, b) => b.date.localeCompare(a.date)); let n = 0;
    for (const x of h) { if (x.status === 'absent') n++; else break; } return n;
  }
  function renderFocus(host, S) {
    const o = options(); o.category = ''; o.studentId = '';
    const rep = M().regularity(S, o), rows = rep.allRows;
    const cnt = k => rows.filter(r => r.category === k).length;
    const need = rows.filter(r => r.category === 'follow' || r.category === 'irregular').map(r => ({ r, run: trailingAbsent(r.history) }))
      .sort((a, b) => ((100 - (b.r.pct == null ? 0 : b.r.pct)) + b.run * 10) - ((100 - (a.r.pct == null ? 0 : a.r.pct)) + a.run * 10));
    const totP = rows.reduce((z, r) => z + r.present, 0), totA = rows.reduce((z, r) => z + r.analyzed, 0), avg = totA ? Math.round(totP / totA * 100) : 0;
    const grades = [...new Set(S.students.map(s => s.grade).filter(Boolean))];
    const tot = rows.length || 1;
    const seg = (k, c) => `<div class="rg-seg ${c}" style="width:${(cnt(k) / tot * 100).toFixed(1)}%"></div>`;
    const chip = (k, c, label) => `<button type="button" class="rg-cat ${c}" data-cat="${k}"><b data-count="${cnt(k)}">${cnt(k)}</b><span>${label}</span></button>`;
    const shown = f.more ? need : need.slice(0, 8);
    const card = ({ r, run }, i) => {
      const sv = SEV[r.category];
      return `<article class="rg-card ${r.category}" style="--i:${i}"><div class="rg-card-top"><div class="rg-av">${(window.KTFace && KTFace.photoImg(r.student)) || esc((r.student.name || '؟').trim().charAt(0))}</div><div class="rg-who"><strong>${esc(r.student.name)}</strong><small>${esc(r.student.grade || '—')}${r.student.education ? ' · ' + esc(r.student.education) : ''}</small></div><span class="chip ${sv[1]}">${sv[0]}</span></div>
        <div class="rg-card-mid"><div class="rg-pct"><b>${r.pct == null ? '—' : Math.round(r.pct) + '%'}</b><small>نسبة الحضور</small></div><div class="rg-trail"><div class="rg-dots">${dots(r.history)}</div><small>${r.present} حضور · ${r.absent} غياب${r.excused ? ' · ' + r.excused + ' اعتذار' : ''}</small></div></div>
        ${run >= 2 ? `<p class="rg-warn">غائب آخر ${run} اجتماعات متتالية</p>` : ''}
        <div class="rg-actions"><button type="button" class="primary-btn" data-follow="${esc(r.student.id)}">افتقاد</button><button type="button" class="secondary-btn" data-detail="${esc(r.student.id)}">التفاصيل</button></div></article>`;
    };
    host.innerHTML = `
      <section class="rg-hero"><div class="ts-ring rg-ring"><svg viewBox="0 0 100 100" role="img" aria-label="متوسط الحضور ${avg}%"><circle class="ts-ring-bg" cx="50" cy="50" r="42"/><circle class="ts-ring-fg" cx="50" cy="50" r="42" pathLength="100" style="--v:${avg}"/></svg><div class="ts-ring-txt"><strong data-count="${avg}" data-suffix="%">${avg}%</strong><small>متوسط الحضور</small></div></div>
        <div class="rg-dist"><h3>انتظام ${rows.length} مخدوم</h3><div class="rg-stack" role="img" aria-label="توزيع الانتظام">${seg('perfect', 'perfect')}${seg('regular', 'regular')}${seg('follow', 'follow')}${seg('irregular', 'irregular')}</div><p class="muted small">آخر ${rep.meetings.length} اجتماع مُنهى${rep.meetings.length ? ' (من ' + esc(rep.meetings[0].date) + ' إلى ' + esc(rep.meetings[rep.meetings.length - 1].date) + ')' : ''}</p></div></section>
      <div class="rg-cats">${chip('perfect', 'perfect', 'منتظم تمامًا')}${chip('regular', 'regular', 'منتظم')}${chip('follow', 'follow', 'يحتاج متابعة')}${chip('irregular', 'irregular', 'غير منتظم')}</div>
      <div class="rg-bar"><label>الفترة<select id="rgPeriod">${opt('last4', 'آخر 4 اجتماعات', f.period)}${opt('last8', 'آخر 8 اجتماعات', f.period)}${opt('last12', 'آخر 12 اجتماعًا', f.period)}</select></label>
        <label>الصف<select id="rgGrade">${opt('', 'كل الصفوف', f.grade)}${grades.map(g => opt(g, g, f.grade)).join('')}</select></label></div>
      <section class="rg-pdf"><div><strong>تقرير PDF للانتظام</strong><p>${rep.meetings.length ? 'تقرير احترافي بالشعار: الملخص، أولوية المتابعة، مقارنة الصفوف وسجل الحضور.' : 'التصدير والمعاينة بيشتغلوا بعد ما يكون فيه اجتماع واحد على الأقل مكتمل ومعتمد في الفترة دي.'}</p></div><div class="rg-pdf-btns"><button class="primary-btn" id="rgExport"${rep.meetings.length ? '' : ' disabled'}>تصدير PDF</button><button class="secondary-btn" id="rgPreview"${rep.meetings.length ? '' : ' disabled'}>معاينة</button><button class="secondary-btn" id="rgThresholds">⚙ حدود التصنيف</button></div></section>
      ${rep.legacyPending ? `<div class="plan-banner"><b>${rep.legacyPending} اجتماع قديم لم يُراجَع</b> وغير محتسب هنا. <button class="mini-btn" id="rgGoLegacy">فتح المراجعة</button></div>` : ''}
      ${rep.meetings.length ? '' : '<div class="panel empty-hint" id="rgEmpty">لا توجد اجتماعات مُنهاة ومعتمدة في هذه الفترة بعد. أنهِ اجتماعًا من قسم «الاجتماعات» ليظهر هنا.</div>'}
      ${rep.meetings.length ? `<div class="section-heading"><div><h3>يحتاجون متابعة <span class="rg-count">${need.length}</span></h3><p>مرتبون بالأولوية: الأقل حضورًا وأكثرهم غيابًا متتاليًا أولًا.</p></div></div>
      ${need.length ? `<div class="rg-list">${shown.map(card).join('')}</div>${need.length > 8 ? `<button type="button" class="soft-btn rg-more" id="rgMore">${f.more ? 'عرض أقل' : 'عرض كل المحتاجين (' + need.length + ')'}</button>` : ''}` : '<div class="rg-ok"><svg class="ico" aria-hidden="true" focusable="false"><use href="#i-checkcircle"/></svg><div><strong>ما فيش حد محتاج متابعة دلوقتي</strong><p>كل المخدومين في الفترة دي منتظمين.</p></div></div>'}` : ''}
      <button type="button" class="primary-btn rg-all" id="rgAll">عرض انتظام كل المخدومين (${rows.length})</button>
      `;
    const on = (id, ev, fn) => { const e = $(id); if (e) e.addEventListener(ev, fn); };
    on('rgPeriod', 'change', e => { f.period = e.target.value; render(); });
    on('rgGrade', 'change', e => { f.grade = e.target.value; f.studentId = ''; render(); });
    on('rgAll', 'click', () => { f.view = 'all'; f.category = ''; render(); window.scrollTo({ top: 0 }); });
    on('rgMore', 'click', () => { f.more = !f.more; render(); });
    on('rgThresholds', 'click', editThresholds); on('rgExport', 'click', exportPdf);
    on('rgPreview', 'click', () => { if (root.KTRole && root.KTRole.guardExport()) root.KTMeetingsUI.showPdfPreview('تقرير متابعة الانتظام', () => root.KTReportsPDF.regularityReport(options())); }); /* I53 */
    on('rgGoLegacy', 'click', () => { root.go('plans'); setPlanTab('legacy'); });
    host.querySelectorAll('[data-cat]').forEach(b => b.addEventListener('click', () => { f.view = 'all'; f.category = b.dataset.cat; render(); window.scrollTo({ top: 0 }); }));
    host.querySelectorAll('[data-detail]').forEach(b => b.addEventListener('click', () => studentDetail(b.dataset.detail, rep)));
    host.querySelectorAll('[data-follow]').forEach(b => b.addEventListener('click', async () => {
      /* «يحتاج متابعة» بيفتح صفحة المخدوم (فيها آخر تواصل وأزرار الافتقاد)،
         ولغير الأمين بيفضل يروح للافتقاد مباشرة زي الأول. */
      if (root.KTLink && root.KTRole && root.KTRole.isAdmin && root.KTRole.isAdmin() && root.KTLink.openStudent(b.dataset.follow)) return;
      const stu = S.students.find(x => x.id === b.dataset.follow); if (!stu) return;
      await root.go('outreach'); const q = $('outSearch'); if (q) { q.value = stu.name; q.dispatchEvent(new Event('input')); }
    }));
  }

  function render() {
    const host = $('regularityRoot'); if (!host) return;
    const S = st();
    if (f.view !== 'all') return renderFocus(host, S);
    const grades = [...new Set(S.students.map(s => s.grade).filter(Boolean))];
    const edus = [...new Set(S.students.map(s => s.education).filter(Boolean))];
    const stus = S.students.filter(s => (!f.grade || s.grade === f.grade)).slice().sort((a, b) => KTText.name(a).localeCompare(KTText.name(b), 'ar'));
    const rep = M().regularity(S, options());
    const cnt = k => rep.allRows.filter(r => r.category === k).length;
    const card = (l, v, c) => `<div class="att-stat ${c || ''}"><strong>${v}</strong><span>${l}</span></div>`;

    host.innerHTML = `
      <div class="rg-back"><button type="button" class="secondary-btn" id="rgBack">← العودة لمن يحتاجون متابعة</button></div>
      <section class="panel reg-filters" aria-label="خيارات التحليل">
        <div class="reg-grid">
          <label class="stack-label">الفترة<select id="rgPeriod">${opt('last4', 'آخر 4 اجتماعات مُنهاة', f.period)}${opt('last8', 'آخر 8 اجتماعات مُنهاة', f.period)}${opt('last12', 'آخر 12 اجتماعًا مُنهى', f.period)}${opt('custom', 'عدد مخصص…', f.period)}${opt('range', 'نطاق تاريخ…', f.period)}</select></label>
          <label class="stack-label" ${f.period === 'custom' ? '' : 'hidden'}>عدد الاجتماعات<input id="rgN" type="number" min="1" max="200" value="${esc(f.n)}"></label>
          <label class="stack-label" ${f.period === 'range' ? '' : 'hidden'}>من تاريخ<input id="rgFrom" type="date" value="${esc(f.from)}"></label>
          <label class="stack-label" ${f.period === 'range' ? '' : 'hidden'}>إلى تاريخ<input id="rgTo" type="date" value="${esc(f.to)}"></label>
          <label class="stack-label">المرحلة / الصف<select id="rgGrade">${opt('', 'كل الصفوف', f.grade)}${grades.map(g => opt(g, g, f.grade)).join('')}</select></label>
          <label class="stack-label">الفصل / نوع التعليم<select id="rgEdu">${opt('', 'الكل', f.education)}${edus.map(g => opt(g, g, f.education)).join('')}</select></label>
          <label class="stack-label">المخدوم<select id="rgStudent">${opt('', 'كل المخدومين', f.studentId)}${stus.map(s => opt(s.id, s.name, f.studentId)).join('')}</select></label>
          <label class="stack-label">تصنيف الانتظام<select id="rgCat">${opt('', 'كل التصنيفات', f.category)}${['perfect', 'regular', 'follow', 'irregular', 'nodata'].map(k => opt(k, M().CATEGORIES[k], f.category)).join('')}</select></label>
        </div>
        <div class="plan-actions"><button class="secondary-btn" id="rgThresholds">⚙ حدود التصنيف</button><button class="secondary-btn" id="rgPreview">معاينة PDF</button><button class="primary-btn" id="rgExport">تصدير تقرير الانتظام PDF</button></div>
      </section>
      ${rep.legacyPending ? `<div class="plan-banner"><b>${rep.legacyPending} اجتماع قديم لم يُراجَع</b> وغير محتسب هنا. راجعه واعتمده من المدير (قسم «الاجتماعات» ← «تحتاج مراجعة»). <button class="mini-btn" id="rgGoLegacy">فتح المراجعة</button></div>` : ''}
      <p class="muted small" id="rgMeta">عدد الاجتماعات المحلَّلة: <b>${rep.meetings.length}</b> من ${rep.countableTotal} مُنهى${rep.meetings.length ? ` · من ${esc(rep.meetings[0].date)} إلى ${esc(rep.meetings[rep.meetings.length - 1].date)}` : ''}. تُستبعد الاجتماعات غير المُنهاة. النسبة = الحاضر ÷ إجمالي الاجتماعات المُنهاة؛ الاعتذار في المقام لا البسط.</p>
      ${rep.meetings.length ? '' : '<div class="panel empty-hint" id="rgEmpty">لا توجد اجتماعات مُنهاة ومعتمدة في هذه الفترة بعد. أنهِ اجتماعًا من قسم «الاجتماعات» ليظهر هنا.</div>'}
      <div class="att-summary" id="rgSummary">${card('المخدومون', rep.allRows.length, 'total')}${card('منتظم تمامًا', cnt('perfect'), 'present')}${card('منتظم', cnt('regular'), 'present')}${card('يحتاج متابعة', cnt('follow'), 'excused')}${card('غير منتظم', cnt('irregular'), 'absent')}</div>
      <section class="panel"><h3 class="sub-h">ملخص حسب الصف والفصل</h3><div class="plan-table-wrap"><table class="plan-table" id="rgGroups"><thead><tr><th>المجموعة</th><th>المخدومون</th><th>متوسط الحضور</th><th>يحتاجون متابعة</th></tr></thead><tbody>
        ${[...rep.byGrade.map(g => ['صف', g]), ...rep.byEducation.map(g => ['تعليم', g])].map(([k, g]) => `<tr><td>${esc(g.key)} <small class="muted">(${k})</small></td><td>${g.students}</td><td>${g.pct == null ? '—' : g.pct + '%'}</td><td>${g.cats.follow + g.cats.irregular}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">لا بيانات</td></tr>'}</tbody></table></div></section>
      <section class="panel"><h3 class="sub-h">المخدومون (${rep.rows.length})</h3><div class="plan-table-wrap"><table class="plan-table" id="rgTable"><thead><tr><th>الاسم</th><th>الصف</th><th>حاضر</th><th>غائب</th><th>معتذر</th><th>النسبة</th><th>التصنيف</th></tr></thead><tbody>
        ${rep.rows.map(r => `<tr class="reg-row" tabindex="0" role="button" data-sid="${esc(r.student.id)}"><td>${esc(r.student.name)}${r.incomplete ? ' <span class="chip red" title="اجتماع مُنهى بلا حالة لهذا المخدوم — استُبعد من حسابه">ناقص</span>' : ''}</td><td>${esc(r.student.grade || '')}</td><td>${r.present}</td><td>${r.absent}</td><td>${r.excused}</td><td><b>${r.pct == null ? '—' : r.pct + '%'}</b></td><td><span class="chip ${TONE[r.category]}" data-cat="${r.category}">${esc(M().CATEGORIES[r.category])}</span></td></tr>`).join('') || '<tr><td colspan="7" class="muted">لا توجد نتائج مطابقة.</td></tr>'}</tbody></table></div></section>`;

    const on = (id, ev, fn) => { const e = $(id); if (e) e.addEventListener(ev, fn); };
    on('rgBack', 'click', () => { f.view = 'focus'; f.category = ''; f.studentId = ''; render(); window.scrollTo({ top: 0 }); });
    on('rgPeriod', 'change', e => { f.period = e.target.value; render(); });
    on('rgN', 'change', e => { f.n = e.target.value; render(); });
    on('rgFrom', 'change', e => { f.from = e.target.value; render(); }); on('rgTo', 'change', e => { f.to = e.target.value; render(); });
    on('rgGrade', 'change', e => { f.grade = e.target.value; f.studentId = ''; render(); });
    on('rgEdu', 'change', e => { f.education = e.target.value; render(); });
    on('rgStudent', 'change', e => { f.studentId = e.target.value; render(); });
    on('rgCat', 'change', e => { f.category = e.target.value; render(); });
    on('rgThresholds', 'click', editThresholds);
    on('rgGoLegacy', 'click', () => { root.go('plans'); setPlanTab('legacy'); });
    on('rgExport', 'click', exportPdf); on('rgPreview', 'click', () => { if (root.KTRole && root.KTRole.guardExport()) root.KTMeetingsUI.showPdfPreview('تقرير متابعة الانتظام', () => root.KTReportsPDF.regularityReport(options())); }); /* I53 */
    host.querySelectorAll('.reg-row').forEach(tr => { const open = () => studentDetail(tr.dataset.sid, rep); tr.addEventListener('click', open); tr.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } }); });
  }
  function setPlanTab(t) { try { planTab = t; renderPlansView(); } catch (e) { console.warn(e); } }

  function exportPdf() {
    if (!(root.KTRole && root.KTRole.guardExport())) return; /* I53 */
    try { const r = root.KTReportsPDF.regularityReport(options()); downloadBlob(r.blob, r.name); toast('تم تصدير الملف: ' + r.name); }
    catch (e) { console.error(e); toast('تعذر إنشاء ملف PDF'); }
  }

  function studentDetail(id, rep) {
    const r = (rep || M().regularity(st(), options())).allRows.find(x => x.student.id === id); if (!r) return;
    const dlg = $('regStudentDialog'); $('regStudentTitle').textContent = r.student.name;
    const b = $('regStudentBody'); b.textContent = '';
    const mk = (tag, txt, cls) => { const e = document.createElement(tag); if (txt != null) e.textContent = txt; if (cls) e.className = cls; return e; };
    const meta = mk('div', null, 'student-meta');
    [`${r.student.grade || '—'}${r.student.education ? ' · ' + r.student.education : ''}`, `اجتماعات محلَّلة: ${r.analyzed}`, `حاضر ${r.present}`, `غائب ${r.absent}`, `معتذر ${r.excused}`, `النسبة ${r.pct == null ? '—' : r.pct + '%'}`].forEach(t => meta.appendChild(mk('span', t, 'chip')));
    meta.appendChild(mk('span', M().CATEGORIES[r.category], 'chip ' + TONE[r.category]));
    b.appendChild(meta);
    if (r.incomplete) b.appendChild(mk('p', `تنبيه: ${r.unrecorded} اجتماع بلا حالة لهذا المخدوم؛ استُبعد من الحساب ولم يُعتبر غيابًا.`, 'plan-banner err'));
    const hist = mk('div', null, 'plan-table-wrap'), t = mk('table', null, 'plan-table'); t.id = 'regHistory';
    t.innerHTML = '<thead><tr><th>التاريخ</th><th>الاجتماع</th><th>الحالة</th></tr></thead>';
    const tb = document.createElement('tbody');
    r.history.slice().sort((a, c) => a.date.localeCompare(c.date)).forEach(h => { const tr = document.createElement('tr'); tr.appendChild(mk('td', h.date)); tr.appendChild(mk('td', h.name)); const td = mk('td'); td.appendChild(mk('span', STAT_AR[h.status], 'chip ' + ({ present: 'green', absent: 'red', excused: 'orange' }[h.status] || ''))); tr.appendChild(td); tb.appendChild(tr); });
    if (!r.history.length) { const tr = document.createElement('tr'); tr.appendChild(mk('td', 'لا اجتماعات مُنهاة في الفترة.', 'muted')); tr.firstChild.colSpan = 3; tb.appendChild(tr); }
    t.appendChild(tb); hist.appendChild(t); b.appendChild(hist);
    /* رابط ٤: من تفاصيل الانتظام لصفحة المخدوم نفسها. القايمة والتفاصيل زي ما هي،
       والصفحة بتتفتح جنبها مش بدلها. */
    const acts = mk('div', null, 'btn-row');
    const pb = mk('button', 'صفحة المخدوم', 'secondary-btn'); pb.type = 'button';
    pb.addEventListener('click', () => {
      if (!(root.KTRole && root.KTRole.isAdmin && root.KTRole.isAdmin())) { toast('صفحة المخدوم للأمين بس في الخطوة دي'); return; }
      dlg.close();
      if (root.KTLink) root.KTLink.openStudent(r.student.id);
    });
    acts.appendChild(pb); b.appendChild(acts);
    dlg.showModal();
  }

  async function editThresholds() {
    const cur = M().getSettings(st());
    const vals = await root.askForm({
      title: 'حدود تصنيف الانتظام', message: 'منتظم تمامًا = 100% دائمًا. عدِّل الحدين التاليين (نسبة مئوية). تُحفظ للاستخدام في كل التقارير.',
      fields: [{ name: 'regular', label: 'منتظم: من (%)', type: 'text', inputMode: 'numeric', required: true, value: String(cur.thresholds.regular), maxLength: 3 }, { name: 'follow', label: 'يحتاج متابعة: من (%)', type: 'text', inputMode: 'numeric', required: true, value: String(cur.thresholds.follow), maxLength: 3 }],
      okText: 'حفظ',
      validate: v => { const t = { regular: Number(v.regular), follow: Number(v.follow) }; return M().thresholdsOk(t) ? null : 'القيم غير صالحة: يجب أن يكون الحد الأدنى للمتابعة أكبر من 0 وأقل من حد «منتظم»، وحد «منتظم» ≤ 100.'; }
    });
    if (!vals) return;
    const S = st(); S.settings[M().SETTINGS_KEY] = { thresholds: { regular: Number(vals.regular), follow: Number(vals.follow) }, period: { mode: f.period === 'range' ? 'range' : 'last', n: f.period === 'custom' ? f.n : (parseInt(f.period.replace('last', ''), 10) || 8) } };
    if (!await root.trySave()) return; toast('تم حفظ حدود التصنيف'); render();
  }

  function init() {
    if (inited) return; inited = true;
    const dlg = $('regStudentDialog'); const c = $('regStudentClose'); if (c) c.addEventListener('click', () => dlg.close());
    const d = $('auditDialog'), ac = $('auditClose'); if (ac) ac.addEventListener('click', () => d.close());
    const def = M().getSettings(st()).period; if (def && def.mode === 'last' && [4, 8, 12].includes(Number(def.n))) f.period = 'last' + Number(def.n);
  }
  root.KTRegularityUI = { render: () => { init(); render(); }, init, options, filters: f, studentDetail };
  document.addEventListener('DOMContentLoaded', () => { try { init(); } catch (_) { /* تجاهل: الحالة غير جاهزة بعد */ } });
})(window);


