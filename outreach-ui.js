/* خدمة ثانوي — واجهة التواصل والافتقاد (outreach-ui.js) — v2.3: يُعاد استخدام نفس سير الإرسال والسجل لتهنئات أعياد الميلاد (birthday-ui.js)
 * اختيار المخدومين ← كتابة الرسالة ← مراجعة المستلمين ← إرسال متتابع (مخدوم واحد في كل مرة) ← سجل الافتقاد.
 * المنطق النقي والسجلات في outreach-service.js؛ الأرقام في contacts.js. لا إرسال تلقائي ولا مجموعات.
 * يعتمد على دوال app.js العامة: esc, toast, trySave, askDialog, fmtDate, openStudentForm, activeView. */
(function (root) {
  'use strict';
  const $ = id => document.getElementById(id);
  const S = () => root.KTData.state, O = () => root.KTOutreach, C = () => root.KTContacts;
  const EXAMPLE = 'مساء الخير يا {اسم المخدوم} ❤️\n\nعامل إيه؟ وحشتنا جدًا، كنا حابين نطمن عليك ونعرف أخبارك.\n\nربنا يبارك حياتك وينور طريقك 🙏';
  const SAMPLE = { name: 'مينا', grade: 'أولى ثانوي', education: 'عام' };

  let selected = new Set();
  let session = null;        // { batchId, tpl, queue[{student,message,url,rec,...}], idx, ended, cancelled, blocked, meta }
  let inited = false, tab = 'send', busy = false, previewId = '';

  const fmtDT = iso => { const d = new Date(iso); return isNaN(d) ? '—' : d.toLocaleString('ar-EG', { dateStyle: 'medium', timeStyle: 'short' }); };
  /* حالة السجل كما تُعرض: في تهنئات أعياد الميلاد «التأكيد اليدوي» يُسمّى «تم تسجيل المتابعة يدويًا» */
  const recLabel = r => (r.kind === 'followup' && root.KTFollowup) ? root.KTFollowup.recLabel(r) : (r.kind === 'birthday' && r.status === 'sent_confirmed') ? 'تم تسجيل المتابعة يدويًا' : (O().STATUS_LABELS[r.status] || r.status);
  const gradeEdu = s => [s.grade, s.education ? 'تعليم ' + s.education : ''].filter(Boolean).join(' · ');
  const statusChip = st => st.status === 'valid' ? `<span class="chip green">${st.label}</span>` : st.status === 'invalid' ? `<span class="chip red">${st.label}</span>` : `<span class="chip orange">${st.label}</span>`;

  /* ---------- الاختيار ---------- */
  const filters = () => ({ q: $('outSearch').value, grade: $('outGrade').value, education: $('outEdu').value, wa: $('outWa').value, status: $('outStatus').value });
  const lastSent = () => O().lastSentMap(S().outreach);
  const sentPass = (s, mode, map) => { if (!mode) return true; const t = map.get(s.id); if (mode === 'sent') return !!t; if (mode === 'never') return !t; const days = mode === 'd7' ? 7 : 30; return !t || (Date.now() - new Date(t).getTime()) > days * 864e5; };
  const sentMode = () => ($('outSent') ? $('outSent').value : '');
  /* جولة محددة: الخادم اللي جاله إشعار جولة بيشوف بنود الجولة بتاعته بس. */
  const focusIds = () => {
    try {
      const f = root.KTRoundsUI && root.KTRoundsUI.focusRound && root.KTRoundsUI.focusRound();
      if (!f) return null;
      const items = ((root.KTData && KTData.state && KTData.state.roundItems) || []).filter(i => i.roundId === f);
      const me = (root.KTRole && root.KTRole.servantId) ? root.KTRole.servantId() : '';
      const mine = me ? items.filter(i => i.servantId === me) : items;
      return new Set(mine.map(i => i.studentId));
    } catch (_) { return null; }
  };
  const visible = () => { const m = lastSent(), md = sentMode(), fids = focusIds(); return O().filterStudents(S().students, filters()).filter(s => sentPass(s, md, m)).filter(s => !fids || fids.has(s.id)); };
  const ago = iso => { const d = Math.floor((Date.now() - new Date(iso).getTime()) / 864e5); return d <= 0 ? 'اليوم' : d === 1 ? 'أمس' : 'قبل ' + d + ' يوم'; };
  const selectedStudents = () => S().students.filter(s => selected.has(s.id)).sort((a, b) => String(a.name).localeCompare(String(b.name), 'ar'));

  function renderList() {
    const vis = visible(), selVis = vis.filter(s => selected.has(s.id)).length, sentMap = lastSent();
    const fids = focusIds();
    $('outCount').innerHTML = `المعروض: ${vis.length} · المحدد من المعروض: ${selVis} · إجمالي المحدد: ${selected.size}` +
      (fids ? ' · <span class="chip navy">بنود جولتك بس</span> <button type="button" class="mini-btn" id="outClearRound">إظهار الكل</button>' : '');
    const clr = $('outClearRound');
    if (clr) clr.onclick = () => { try { root.KTRoundsUI.clearFocus(); } catch (_) { } renderAll(); };
    $('outList').innerHTML = vis.length ? vis.map(s => {
      const st = C().channelStatus(s);
      return `<label class="out-row ${s.active === false ? 'inactive' : ''}"><input type="checkbox" data-sid="${esc(s.id)}" ${selected.has(s.id) ? 'checked' : ''} aria-label="تحديد ${esc(s.name)}">
        <span class="op-av" aria-hidden="true">${(window.KTFace && KTFace.photoImg(s)) || esc(String(s.name).trim().slice(0,1)||'؟')}</span><div class="out-main"><strong>${esc(s.name)}</strong><small>${esc(gradeEdu(s))}${s.active === false ? ' · غير نشط' : ''}</small></div>
        <div class="out-wa">${st.number ? `<span dir="ltr" class="out-num">${esc(st.number)}</span>` : ''}${statusChip(st)}${sentMap.get(s.id) ? `<span class="chip navy">أُرسل له ${ago(sentMap.get(s.id))}</span>` : ''}</div></label>`;
    }).join('') : '<div class="empty-hint">لا توجد نتائج مطابقة. غيّر البحث أو الفلاتر.</div>';
  }

  /* ---------- الرسالة والمعاينة ---------- */
  function renderMessagePart() {
    const tpl = $('outTemplate').value, sel = selectedStudents();
    $('outLen').textContent = tpl.length ? tpl.length + ' حرف' : '';
    const v = O().validateMessage(tpl, sel), box = $('outMsgWarn'), notes = [];
    if (tpl.trim()) v.warnings.forEach(w => notes.push(`<div class="pi-warn">${esc(w)}</div>`));
    box.innerHTML = notes.join('');
    /* معاينة */
    const sel2 = $('outPreviewSel'), prev = previewId;
    sel2.innerHTML = sel.length ? sel.map(s => `<option value="${esc(s.id)}">${esc(s.name)}${C().channelStatus(s).status === 'valid' ? '' : ' ⚠'}</option>`).join('') : '<option value="">لا يوجد مستلم محدد — معاينة تجريبية</option>';
    sel2.disabled = !sel.length;
    if (sel.some(s => s.id === prev)) sel2.value = prev; else previewId = sel[0] ? sel[0].id : '';
    if (sel.length) sel2.value = previewId;
    const st = sel.find(s => s.id === previewId) || SAMPLE;
    const pv = $('outPreview');
    if (!tpl.trim()) { pv.textContent = 'اكتب نص الرسالة لتظهر المعاينة هنا.'; pv.classList.add('empty'); }
    else { const r = C().renderMessage(tpl, st); pv.textContent = (sel.length ? '' : '(معاينة تجريبية باسم «مينا»)\n\n') + r.text; pv.classList.remove('empty'); }
  }

  function renderRecipients() {
    const sel = selectedStudents(), sum = O().summarize(sel);
    const card = (cls, n, l) => `<div class="pi-stat ${cls}"><strong>${n}</strong><span>${l}</span></div>`;
    $('outSummary').innerHTML = card('', sum.total, 'إجمالي المحددين') + card('new', sum.valid, 'لديهم واتساب صالح') + card('arch', sum.missing, 'بلا رقم واتساب') + card('del', sum.invalid, 'رقم واتساب غير صالح') + card('upd', sum.canPrepare, 'رسائل يمكن تجهيزها') + (sum.sms ? card('', sum.sms, 'منها SMS (لا واتساب)') : '');
    $('outRecipients').innerHTML = sel.length ? sel.map(s => {
      const st = C().channelStatus(s);
      return `<div class="out-row ${st.status !== 'valid' ? 'out-bad' : ''}"><span class="op-av" aria-hidden="true">${(window.KTFace && KTFace.photoImg(s)) || esc(String(s.name).trim().slice(0,1)||'؟')}</span><div class="out-main"><strong>${esc(s.name)}</strong><small>${esc(gradeEdu(s))}</small></div>
        <div class="out-wa">${st.number ? `<span dir="ltr" class="out-num">${esc(st.number)}</span>` : ''}${statusChip(st)}</div>
        <div class="out-act"><button type="button" class="mini-btn" data-nowa="${esc(s.id)}">${s.noWhatsapp ? 'له واتساب' : 'لا يوجد واتساب'}</button>${st.status !== 'valid' ? `<button type="button" class="mini-btn" data-fix="${esc(s.id)}">تصحيح الرقم</button>` : ''}<button type="button" class="mini-btn" data-rm="${esc(s.id)}" aria-label="إزالة ${esc(s.name)}">إزالة</button></div></div>`;
    }).join('') : '<div class="empty-hint">لم تحدد أي مخدوم بعد.</div>';
    $('outRecipCount').textContent = sum.canPrepare; { const h = $('opSelN'); if (h) h.textContent = sum.total; const h2 = $('opReadyN'); if (h2) h2.textContent = sum.canPrepare; }
    $('outStart').disabled = !($('outTemplate').value.trim() && sum.canPrepare > 0) || !!session;
    if (sel.length && !sum.canPrepare) $('outRecipients').insertAdjacentHTML('afterbegin', '<div class="pi-warn">لا يوجد بين المحددين من لديه رقم واتساب صالح، فلا يمكن تجهيز أي رسالة. لا تُستخدم أرقام التواصل أو أرقام الأقارب بدلًا منه.</div>');
  }

  function renderAll() {
    /* مفيش خادم مسؤول محفوظ: اللي بيسجّل هو الحساب اللي داخل، واسمه في السجل نفسه. */
    { const me = (root.KTRole && root.KTRole.get && root.KTRole.get()) || null;
      $('outWaNote').textContent = me && me.name ? 'التسجيل بيتم باسم حسابك: ' + me.name : 'التسجيل بيتم باسم الحساب اللي داخل.'; }
    renderList(); renderMessagePart(); renderRecipients(); renderSession(); renderResume();
    if (tab === 'history') renderHistory();
    if (root.KTBirthdayUI) root.KTBirthdayUI.refresh();
  }

  /* ---------- سير الإرسال ---------- */
  /* v2.6: الطابور محفوظ ويُستكمل (settings.outreachQueue)، «تم الإرسال والتالي» بزر واحد كبير، تراجع، تخطي، قفز لأي اسم، وإيقاف مؤقت.
     المنطق: العنصر «معلَّق» إن لم يُؤكَّد ولم يُتخطَّ. التالي = أول معلَّق بعد الحالي (ثم من البداية). */
  const PENDING = ['prepared', 'opened', 'failed_to_open'];
  const isPending = it => !it.rec || PENDING.includes(it.rec.status);
  const counts = () => { let sent = 0, skipped = 0, pending = 0; session.queue.forEach(i => { const st = i.rec && i.rec.status; if (st === 'sent_confirmed') sent++; else if (st === 'skipped') skipped++; else pending++; }); return { sent, skipped, pending }; };
  const nextPending = from => { const n = session.queue.length; for (let k = 1; k <= n; k++) { const j = (from + k) % n; if (isPending(session.queue[j])) return j; } return -1; };
  const lastDone = () => { let best = -1, bt = ''; session.queue.forEach((it, i) => { const r = it.rec; if (r && (r.status === 'sent_confirmed' || r.status === 'skipped') && String(r.updatedAt) >= bt) { bt = String(r.updatedAt); best = i; } }); return best; };
  const itemChip = (it, cur) => {
    const st = it.rec && it.rec.status, ch = it.channel === 'sms' ? '<span class="chip">SMS</span>' : '';
    if (cur) return ch + '<span class="chip navy">الحالي</span>';
    if (st === 'sent_confirmed') return ch + '<span class="chip green">✓ أُرسل</span>';
    if (st === 'skipped') return ch + '<span class="chip orange">تخطي</span>';
    if (st === 'opened') return ch + '<span class="chip gold">فُتحت · بانتظار التأكيد</span>';
    if (st === 'failed_to_open') return ch + '<span class="chip red">تعذر الفتح</span>';
    return ch + '<span class="chip">منتظر</span>';
  };

  function renderSession() {
    const box = $('outSession'); $('outSetup').hidden = !!session; if ($('outBdSetup')) $('outBdSetup').hidden = !!session;
    if (!session) { box.hidden = true; box.innerHTML = ''; return; }
    box.hidden = false;
    const n = session.queue.length, c = counts();
    if (session.ended) {
      const canceled = session.queue.filter(i => i.rec && i.rec.status === 'canceled').length;
      const opened = session.queue.filter(i => i.rec && (i.rec.status === 'opened' || i.rec.status === 'failed_to_open')).length;
      box.innerHTML = `<div class="section-heading"><div><h3>${session.cancelled ? 'أُنهيت العملية' : 'اكتملت العملية 🎉'}</h3><p>سجل الافتقاد يحتفظ بكل ما تمت معالجته.</p></div></div>
        <div class="pi-stats"><div class="pi-stat new"><strong>${c.sent}</strong><span>أكّدت إرسالها يدويًا</span></div><div class="pi-stat arch"><strong>${c.skipped}</strong><span>تم تخطيهم</span></div>${session.cancelled ? `<div class="pi-stat del"><strong>${canceled}</strong><span>لم يُوصَل إليهم</span></div>` : ''}${opened ? `<div class="pi-stat upd"><strong>${opened}</strong><span>فُتحت محادثتهم دون تأكيد</span></div>` : ''}</div>
        <p class="muted small">«أكّدت إرسالها» تعني أنك أرسلت الرسالة يدويًا وأكدت ذلك هنا؛ لا يتحقق واتساب من ذلك ولا يصل التطبيق أي تأكيد تسليم أو قراءة.</p>
        <div class="pi-actions">${lastDone() >= 0 && !session.cancelled ? '<button type="button" class="secondary-btn" id="osUndo">تراجع عن الأخير</button>' : ''}<button type="button" class="secondary-btn" id="osHistory">عرض السجل</button><button type="button" class="primary-btn" id="osDone">العودة</button></div>`;
      $('osDone').onclick = () => { session = null; selected = new Set(); renderAll(); };
      $('osHistory').onclick = () => { session = null; setTab('history'); renderAll(); };
      if ($('osUndo')) $('osUndo').onclick = undoLast;
      return;
    }
    const it = session.queue[session.idx], done = c.sent + c.skipped, pct = Math.round(done / n * 100);
    const listHtml = session.queue.map((x, i) => `<div class="out-q ${i === session.idx ? 'cur' : ''}"><span class="out-q-n">${i + 1}</span><span class="out-q-name">${esc(x.student.name)}</span>${itemChip(x, i === session.idx)}${i === session.idx ? '' : `<button type="button" class="mini-btn" data-go="${i}">اذهب</button>`}</div>`).join('');
    box.innerHTML = `<div class="section-heading"><div><h3>${session.meta && session.meta.title ? esc(session.meta.title) : 'جارٍ الإرسال'}</h3><p>رسالة خاصة منفصلة لكل مخدوم.</p></div></div>
      <div class="out-prog"><strong>تم ${done} من ${n} · الحالي رقم ${session.idx + 1}</strong><div class="rate-track"><div class="rate-fill" style="width:${pct}%"></div></div>
        <div class="student-meta"><span class="chip green">أُرسل: ${c.sent}</span><span class="chip orange">تخطي: ${c.skipped}</span><span class="chip">متبقٍ: ${c.pending}</span></div></div>
      <div class="detail-grid"><div class="detail-item"><small>المخدوم</small><strong>${esc(it.student.name)}</strong></div><div class="detail-item"><small>${it.channel === 'sms' ? 'رقم الموبايل (SMS)' : 'رقم واتساب المخدوم'}</small><strong dir="ltr">${esc(it.number || it.student.whatsappNumber)}</strong></div>${session.meta && session.meta.infoFor ? session.meta.infoFor(it.student).map(x => `<div class="detail-item"><small>${esc(x[0])}</small><strong>${esc(x[1])}</strong></div>`).join('') : ''}</div>
      <details class="pi-det"><summary>الرسالة الشخصية</summary><pre class="out-preview" dir="auto">${esc(it.message)}</pre></details>
      ${session.blocked ? '<div class="pi-error"><b>تعذر فتح واتساب تلقائيًا.</b> غالبًا منع المتصفح فتح نافذة جديدة. اضغط «فتح واتساب» أدناه لإعادة المحاولة بنفسك (أو اسمح بالنوافذ المنبثقة لهذا الموقع).</div>' : ''}
      ${it.channel === 'sms' ? `<div class="pi-warn">القناة: رسالة SMS عادية (لا واتساب لهذا المخدوم). ${it.smsParts > 1 ? 'الرسالة هتتبعت على ' + it.smsParts + ' أجزاء حسب طولها وقد تُحتسب بحسب باقتك.' : ''} اضغط إرسال في تطبيق الرسائل.</div>` : ''}
      ${it.tooLong ? '<div class="pi-warn">الرسالة طويلة جدًا وقد لا يحملها رابط واتساب كاملة. راجع النص في واتساب قبل الإرسال.</div>' : ''}
      ${it.missing && it.missing.length ? `<div class="pi-warn">بيانات ناقصة لهذا المخدوم: ${esc(it.missing.join('، '))}.</div>` : ''}
      <div class="out-actions out-main-actions"><a class="soft-btn out-open" id="osOpen" href="${esc(it.url)}"${it.channel === 'sms' ? '' : ' target="_blank" rel="noopener noreferrer"'}>${it.channel === 'sms' ? 'فتح الرسائل (SMS)' : 'فتح واتساب'}</a>
        <button type="button" class="primary-btn out-big" id="osSent">تم الإرسال، التالي ◀</button></div>
      <div class="out-actions"><button type="button" class="secondary-btn" id="osSkip">تخطي والتالي</button><button type="button" class="secondary-btn" id="osUndo" ${lastDone() < 0 ? 'disabled' : ''}>تراجع عن الأخير</button>${session.meta ? '' : `<button type="button" class="secondary-btn" id="osSwitch">${it.channel === 'sms' ? 'له واتساب (رجوع)' : 'لا يوجد واتساب (SMS)'}</button><button type="button" class="secondary-btn" id="osPause">حفظ والخروج</button>`}<button type="button" class="danger-btn" id="osCancel">إنهاء العملية</button></div>
      <p class="muted small">أرسل الرسالة من واتساب أو تطبيق الرسائل (اضغط إرسال بنفسك) ثم ارجع هنا واضغط «تم الإرسال، التالي». هذا تأكيد منك؛ التطبيق لا يعرف إن وصلت أو قُرئت.${session.meta ? '' : ' يمكنك الخروج في أي وقت وسيُحفظ مكانك لتكمل لاحقًا.'}</p>
      <details class="pi-det out-qlist"><summary>قائمة المستلمين (${n})</summary><div class="out-q-wrap">${listHtml}</div></details>`;
    $('osOpen').onclick = () => { let r = it.rec; if (!r) { r = it.rec = O().makeRecord(it.student, session.tpl, it.message, session.batchId, 'prepared', extraOf(it)); S().outreach.push(r); } if (r.status === 'failed_to_open' || r.status === 'prepared') { O().setStatus(r, 'opened'); session.blocked = false; persist().then(ok => { if (!ok && typeof toast === 'function') toast('تعذر حفظ الحالة على الجهاز — جرّب تاني.'); }); setTimeout(renderSession, 0); } };
    $('osSent').onclick = () => finishCurrent('sent_confirmed');
    $('osSkip').onclick = () => finishCurrent('skipped');
    $('osUndo').onclick = undoLast;
    if ($('osPause')) $('osPause').onclick = pauseSession;
    if ($('osSwitch')) $('osSwitch').onclick = () => switchChannel(session.idx);
    $('osCancel').onclick = cancelSession;
    box.querySelectorAll('[data-go]').forEach(b => b.addEventListener('click', () => { session.idx = +b.dataset.go; session.blocked = false; renderSession(); persist().then(ok => { if (!ok && typeof toast === 'function') toast('تعذر حفظ الحالة على الجهاز — جرّب تاني.'); }); }));
  }

  /* حفظ لقطة الطابور داخل الإعدادات ليُستكمل لاحقًا (للإرسال العام فقط؛ تهنئات أعياد الميلاد لها مصدرها الخاص) */
  function snapshot() {
    const st = S().settings;
    if (!session || session.meta || session.ended) { if (st.outreachQueue) delete st.outreachQueue; return; }
    st.outreachQueue = { batchId: session.batchId, tpl: session.tpl, ids: session.queue.map(i => i.student.id), idx: session.idx, startedAt: session.startedAt || '' };
  }
  async function persist() { snapshot(); return trySave(); }

  const extraOf = it => (session && session.meta && session.meta.extraFor ? session.meta.extraFor(it.student, it) : null);

  /* يفتح محادثة المستلم الحالي (يجب أن يُستدعى مباشرة من نقرة المستخدم كي لا يمنعه المتصفح) */
  function openCurrent() {
    const it = session.queue[session.idx];
    if (!it.rec) { it.rec = O().makeRecord(it.student, session.tpl, it.message, session.batchId, 'prepared', extraOf(it)); S().outreach.push(it.rec); }
    if (it.channel === 'sms') {          // sms: يفتح تطبيق الرسائل في نفس التبويب دون ترك الصفحة؛ لا يمكن معرفة نجاحه فيُعدّ مفتوحًا
      try { const a = document.createElement('a'); a.href = it.url; a.style.display = 'none'; document.body.appendChild(a); a.click(); a.remove(); O().setStatus(it.rec, 'opened'); session.blocked = false; }
      catch (_) { O().setStatus(it.rec, 'failed_to_open'); session.blocked = true; }
      return;
    }
    let w = null; try { w = root.open(it.url, '_blank'); } catch (_) { w = null; }
    if (w) { try { w.opener = null; } catch (_) { /* تجاهل */ } O().setStatus(it.rec, 'opened'); session.blocked = false; }
    else { O().setStatus(it.rec, 'failed_to_open'); session.blocked = true; }
  }

  /* بدء جلسة إرسال: المصدر العام (تحديد يدوي) أو تهنئات أعياد الميلاد (opts.meta). نفس الآلية والتأكيدات والسجل. */
  async function startSession(opts) {
    if (busy || session) return false; busy = true;
    try {
      const o = opts || {}, meta = o.meta || null;
      const sel = o.students || selectedStudents(), tpl = o.template != null ? o.template : $('outTemplate').value;
      const v = O().validateMessage(tpl, sel); if (v.errors.length) { toast(v.errors[0]); return false; }
      const { queue, excluded } = O().buildQueue(sel, tpl);
      if (!queue.length) { toast('لا يوجد مستلم برقم واتساب صالح'); return false; }
      if (!meta && S().settings.outreachQueue && !await askDialog({ title: 'يوجد طابور سابق غير مكتمل', message: 'عندك عملية إرسال محفوظة لم تكتمل. بدء عملية جديدة سيتجاهلها (سجلها يبقى).', okText: 'ابدأ الجديدة', cancelText: 'رجوع' })) return false;
      const items = [`سيتم تجهيز ${queue.length} رسالة، لكل مخدوم محادثة خاصة منفصلة.`, 'لن يرى أي مخدوم أسماء أو أرقام غيره، ولا تُنشأ أي مجموعة.',
        'يُفتح واتساب لمخدوم واحد في كل مرة؛ ترسل الرسالة بنفسك ثم تعود وتضغط «تم الإرسال، التالي» أو «تخطي».',
        'تُرسَل الرسالة من حساب واتساب النشط على جهازك؛ الموقع لا يحدد حساب الإرسال ولا يستطيع تغييره.'];
      if (excluded.length) items.push(`${excluded.length} مخدوم بلا رقم واتساب صالح لن تُجهَّز لهم رسائل: ${excluded.slice(0, 8).map(x => x.student.name).join('، ')}${excluded.length > 8 ? '…' : ''}`);
      v.warnings.forEach(w => items.push(w));
      if (!await askDialog({ title: meta && meta.dialogTitle || 'بدء الإرسال', message: 'سيبدأ إرسال رسائل فردية خاصة.', items, okText: 'بدء الإرسال', cancelText: 'مراجعة' })) return false;
      session = { batchId: O().newBatchId(), tpl, queue, idx: 0, ended: false, cancelled: false, blocked: false, meta, startedAt: new Date().toISOString() };
      if (!meta) S().settings.outreachLastTemplate = tpl;      // آخر قالب مستخدم (يُمسح بزر «مسح النص»)
      openCurrent(); renderSession(); renderRecipients();
      if (!await persist()) toast('تعذر حفظ الحالة على الجهاز. جرّب تاني.');
      return true;
    } finally { busy = false; }
  }

  async function finishCurrent(status) {
    if (busy || !session || session.ended) return; busy = true;
    try {
      const it = session.queue[session.idx];
      /* الحالة اللي هنرجع لها لو الحفظ فشل: الشاشة ما تتقدّمش على حاجة مش محفوظة */
      const prev = { idx: session.idx, ended: session.ended, blocked: session.blocked, status: it.rec ? it.rec.status : null, created: !it.rec, confirmedAt: it.rec ? (it.rec.confirmedAt || null) : null, openedAt: it.rec ? (it.rec.openedAt || null) : null };
      if (!it.rec) { it.rec = O().makeRecord(it.student, session.tpl, it.message, session.batchId, 'prepared', extraOf(it)); S().outreach.push(it.rec); }
      O().setStatus(it.rec, status);
      /* الرسالة اللي اتبعتت من هنا هي الافتقاد نفسه: البند يتعلّم في نفس الحفظ. */
      if (status === 'sent_confirmed' && it.student && root.KTRoundsUI && root.KTRoundsUI.markFromOutreach) {
        try { root.KTRoundsUI.markFromOutreach(it.student.id, 'whatsapp', it.rec.id); } catch (_) { }
      }
      const j = nextPending(session.idx);
      if (j < 0) { session.ended = true; session.blocked = false; }
      else { session.idx = j; openCurrent(); }          // ما زلنا داخل نقرة المستخدم
      renderSession();
      if (!await persist()) {
        /* رجوع كامل: الصف والسجل والمؤشر يرجعوا زي ما كانوا، والرسالة تقول إن الحفظ فشل */
        if (prev.created) { const k = S().outreach.indexOf(it.rec); if (k >= 0) S().outreach.splice(k, 1); it.rec = null; }
        else {
          if (prev.status) O().setStatus(it.rec, prev.status);
          /* الأختام اللي الجلسة الفاشلة كتبتها ترجع زي ما كانت: «تم التواصل» مش حقيقة قبل الحفظ */
          if (prev.confirmedAt) it.rec.confirmedAt = prev.confirmedAt; else delete it.rec.confirmedAt;
          if (prev.openedAt) it.rec.openedAt = prev.openedAt; else delete it.rec.openedAt;
        }
        session.idx = prev.idx; session.ended = prev.ended; session.blocked = prev.blocked;
        renderSession();
        toast('تعذر حفظ الحالة على الجهاز. جرّب تاني.');
      }
    } finally { busy = false; }
  }

  async function undoLast() {
    if (busy || !session) return;
    const j = lastDone(); if (j < 0) { toast('لا يوجد ما يُتراجع عنه'); return; }
    busy = true;
    try {
      const r = session.queue[j].rec;
      /* الحالة اللي هنرجع لها لو الحفظ فشل: مفيش «تم التراجع» قبل ما التراجع يتسجل */
      const prev = { status: r.status, confirmedAt: r.confirmedAt, ended: session.ended, cancelled: session.cancelled, idx: session.idx, blocked: session.blocked };
      O().setStatus(r, 'opened'); delete r.confirmedAt;
      session.ended = false; session.cancelled = false; session.idx = j; session.blocked = false;
      if (!await persist()) {
        if (prev.status) O().setStatus(r, prev.status);
        if (prev.confirmedAt) r.confirmedAt = prev.confirmedAt;
        session.ended = prev.ended; session.cancelled = prev.cancelled; session.idx = prev.idx; session.blocked = prev.blocked;
        renderSession();
        toast('تعذر حفظ التراجع. جرّب تاني.');
        return;
      }
      renderSession(); toast('تم التراجع: ' + session.queue[j].student.name);
    } finally { busy = false; }
  }

  /* علامة «لا يوجد واتساب»: تُحفظ في ملف المخدوم نفسه */
  async function toggleNoWhatsapp(id) {
    const s = S().students.find(x => x.id === id); if (!s) return;
    s.noWhatsapp = !s.noWhatsapp;
    if (s.noWhatsapp && C().channelStatus(s).status !== 'valid') toast('تنبيه: لا يوجد رقم موبايل صالح للـ SMS لهذا المخدوم. صحّح رقم التواصل.');
    if (!await trySave()) { s.noWhatsapp = !s.noWhatsapp; }
    renderAll();
  }
  /* تحويل المخدوم الحالي في الطابور بين واتساب و SMS (يُحفظ في ملفه) */
  async function switchChannel(idx) {
    if (busy || !session || session.ended) return; busy = true;
    try {
      const it = session.queue[idx], s = it.student; s.noWhatsapp = !s.noWhatsapp;
      const r = O().buildQueue([s], session.tpl).queue[0];
      if (!r) { s.noWhatsapp = !s.noWhatsapp; toast(s.noWhatsapp ? 'لا يوجد رقم واتساب صالح لهذا المخدوم' : 'لا يوجد رقم موبايل صالح للـ SMS. صحّح رقم التواصل.'); return; }
      Object.assign(it, { url: r.url, channel: r.channel, number: r.number, smsParts: r.smsParts, tooLong: r.tooLong, international: r.international });
      if (it.rec) { it.rec.channel = r.channel; it.rec.whatsappNumber = r.number; it.rec.waNumber = r.international || ''; if (it.rec.status === 'opened') it.rec.status = 'prepared'; }
      session.blocked = false; renderSession();
      if (!await persist()) { /* trySave يعيد الحالة عند الفشل */ }
    } finally { busy = false; }
  }

  /* حفظ والخروج: يبقى الطابور في الإعدادات ويظهر زر «استكمال» في أعلى صفحة الإرسال */
  async function pauseSession() {
    if (busy || !session || session.ended || session.meta) return; busy = true;
    try {
      if (!await persist()) { toast('تعذر حفظ مكانك. جرّب تاني.'); return; }
      session = null; renderAll(); toast('تم حفظ مكانك. اضغط «استكمال» لتكمل لاحقًا.');
    }
    finally { busy = false; }
  }

  function resumeInfo() {
    const q = S().settings.outreachQueue; if (!q || !Array.isArray(q.ids)) return null;
    const recs = S().outreach.filter(r => r.batchId === q.batchId);
    const done = new Set(recs.filter(r => r.status === 'sent_confirmed' || r.status === 'skipped').map(r => r.studentId));
    return { q, total: q.ids.length, done: q.ids.filter(id => done.has(id)).length, sent: recs.filter(r => r.status === 'sent_confirmed').length };
  }
  async function resumeSaved() {
    if (busy || session) return; const q = S().settings.outreachQueue; if (!q) return;
    const byId = new Map(S().students.map(s => [s.id, s]));
    const { queue } = O().buildQueue(q.ids.map(id => byId.get(id)).filter(Boolean), q.tpl || '');
    if (!queue.length) { delete S().settings.outreachQueue; if (!await trySave()) { S().settings.outreachQueue = q; toast('تعذر حفظ التغيير، حاول تاني'); return; } toast('لا يوجد مستلمون صالحون في الطابور المحفوظ'); renderAll(); return; }
    const recs = S().outreach.filter(r => r.batchId === q.batchId);
    queue.forEach(it => { it.rec = recs.find(r => r.studentId === it.student.id) || null; });
    session = { batchId: q.batchId, tpl: q.tpl || '', queue, idx: 0, ended: false, cancelled: false, blocked: false, meta: null, startedAt: q.startedAt || '' };
    const savedIdx = Math.min(q.idx || 0, queue.length - 1);
    const j = isPending(queue[savedIdx]) ? savedIdx : queue.findIndex(isPending);
    if (j < 0) session.ended = true; else session.idx = j;
    renderSession(); renderRecipients(); if (session.ended && !await persist()) toast('تعذر حفظ الحالة على الجهاز — جرّب تاني.');
  }
  async function discardSaved() {
    if (!await askDialog({ title: 'حذف الطابور المحفوظ', message: 'لن تُستكمل هذه العملية. ما تم إرساله يبقى في السجل.', okText: 'حذف الطابور', cancelText: 'رجوع', danger: true })) return;
    const keepQ = S().settings.outreachQueue; delete S().settings.outreachQueue; if (!await trySave()) { S().settings.outreachQueue = keepQ; toast('تعذر حفظ التغيير، حاول تاني'); return; } renderAll();
  }
  function renderResume() {
    const el = $('outResume'); if (!el) return;
    const r = session ? null : resumeInfo();
    if (!r) { el.hidden = true; el.innerHTML = ''; return; }
    el.hidden = false;
    el.innerHTML = `<div class="section-heading"><div><h3>عملية إرسال متوقفة</h3><p>تم ${r.done} من ${r.total} (أُرسل ${r.sent}). تكمل من حيث توقفت.</p></div></div><div class="pi-actions"><button type="button" class="secondary-btn" id="orDiscard">حذف الطابور</button><button type="button" class="primary-btn" id="orResume">استكمال الإرسال</button></div>`;
    $('orResume').onclick = resumeSaved; $('orDiscard').onclick = discardSaved;
  }

  async function cancelSession() {
    if (busy || !session || session.ended) return;
    if (!await askDialog({ title: 'إنهاء العملية', message: 'إيقاف الإرسال نهائيًا؟ (لو عايز تكمل بعدين استخدم «حفظ والخروج».)', items: ['ما تمت معالجته يبقى في السجل كما هو.', 'من لم يُوصَل إليهم يُسجَّلون «أُلغيت العملية قبل الوصول إليه».', 'المحادثة المفتوحة حاليًا تبقى «فُتحت المحادثة — بانتظار تأكيدك» ما لم تؤكدها.'], okText: 'إنهاء العملية', cancelText: 'متابعة الإرسال', danger: true })) return;
    busy = true;
    try {
      const cur = session.queue[session.idx];
      if (cur.rec && (cur.rec.status === 'prepared' || cur.rec.status === 'failed_to_open')) O().setStatus(cur.rec, 'canceled');
      session.queue.forEach((it, i) => {
        if (i === session.idx || it.rec) return;
        it.rec = O().makeRecord(it.student, session.tpl, it.message, session.batchId, 'canceled', extraOf(it)); S().outreach.push(it.rec);
      });
      session.ended = true; session.cancelled = true; renderSession();
      if (!await persist()) toast('تعذر حفظ الحالة على الجهاز. جرّب تاني.');
    } finally { busy = false; }
  }

  /* السجل لازم يقول الافتقاد ده تبع أنهي جولة. السجل بيعرف الجولة من نفسه (roundId)
     أو من بند الجولة اللي اتعلّم بنفس السجل (outreachId) — الاتنين موجودين في البيانات. */
  function roundOfRecord(r) {
    try {
      const st = (root.KTData && KTData.state) || {};
      if (r && r.roundId) { const x = (st.rounds || []).find(y => y.id === r.roundId); if (x) return x; }
      const it = (st.roundItems || []).find(i => i.outreachId && i.outreachId === r.id);
      if (it) return (st.rounds || []).find(y => y.id === it.roundId) || null;
      return null;
    } catch (_) { return null; }
  }
  function roundChip(r) {
    const rd = roundOfRecord(r);
    if (!rd) return '';
    return '<span class="chip green" title="ضمن جولة افتقاد">' + esc(O().roundChipLabel(rd.name)) + '</span>';
  }

  /* ---------- السجل ---------- */
  const hFilters = () => ({ q: $('ohSearch').value, from: $('ohFrom').value, to: $('ohTo').value, grade: $('ohGrade').value, status: $('ohStatus').value, kind: $('ohKind').value });
  function renderHistory() {
    const list = O().filterHistory(S().outreach, hFilters());
    $('ohCount').textContent = `${list.length} سجل من أصل ${S().outreach.length}`;
    try { const all = S().outreach, c = k => all.filter(r => r.status === k).length, hs = $('ohStats'); if (hs) { const day = 864e5, wk = all.filter(r => Date.now() - new Date(r.createdAt).getTime() < 7 * day).length;
      const card = (cls, n, l) => `<div class="op-stat ${cls}"><strong>${n}</strong><span>${l}</span></div>`;
      hs.innerHTML = card('', all.length, 'إجمالي السجلات') + card('ok', c('sent_confirmed'), 'تم تأكيدها') + card('nv', c('opened') + c('prepared'), 'مفتوحة / مجهزة') + card('wn', c('skipped') + c('canceled') + c('failed_to_open'), 'تخطي / إلغاء / فشل') + card('wk', wk, 'آخر 7 أيام'); } } catch (e) { /* عرض فقط */ }
    $('ohList').innerHTML = list.length ? list.map(r => `<article class="out-row out-hist st-${esc(r.status)}"><span class="op-av" aria-hidden="true">${(window.KTFace && KTFace.photoImg(KTFace.byId(r.studentId))) || esc(String(r.studentName).trim().slice(0,1)||'؟')}</span><div class="out-main"><strong>${esc(r.studentName)}</strong><small>${r.kind === 'birthday' ? '<span class=\"chip gold\">عيد ميلاد</span> ' : ''}${r.channel === 'sms' ? '<span class=\"chip\">SMS</span> ' : ''}${esc(r.grade)} · ${esc(fmtDT(r.createdAt))}</small>
        <small class="out-snip">${esc(String(r.message).replace(/\s+/g, ' ').slice(0, 90))}${r.message.length > 90 ? '…' : ''}</small></div>
        <div class="out-wa">${roundChip(r)}<span dir="ltr" class="out-num">${esc(r.whatsappNumber)}</span><span class="chip ${O().STATUS_CHIP[r.status] || ''}">${esc(recLabel(r))}</span></div>
        <div class="out-act"><button type="button" class="mini-btn" data-rec="${esc(r.id)}">عرض</button></div></article>`).join('')
      : '<div class="panel empty-hint">لا توجد سجلات بعد. ستظهر هنا كل محاولات التواصل.</div>';
  }
  let openRecId = null;
  function openRecord(id) {
    const r = S().outreach.find(x => x.id === id); if (!r) return; openRecId = id;
    $('orTitle').textContent = r.studentName;
    const item = (k, v) => `<div class="detail-item"><small>${k}</small><strong>${v}</strong></div>`;
    $('orBody').innerHTML = `<div class="detail-grid">${item('الفصل', esc(r.grade || '—'))}${item('الرقم المستخدم', `<span dir="ltr">${esc(r.whatsappNumber)}</span>`)}${item('التاريخ والوقت', esc(fmtDT(r.createdAt)))}${item('الحالة', `<span class="chip ${O().STATUS_CHIP[r.status] || ''}">${esc(recLabel(r))}</span>`)}</div>
      ${r.kind === 'birthday' ? `<div class="detail-grid">${item('نوع التواصل', 'عيد ميلاد')}${item('تاريخ عيد الميلاد المقصود', esc(root.KTBirthday.dmy(r.birthdayDate)))}${item('سجّله', esc(r.servantName || 'غير مسجّل'))}${item('القالب', esc(r.templateName || (r.messageSource === 'custom' ? 'نص مخصص' : '—')))}${item('فتح محادثة واتساب', esc(r.openedAt ? fmtDT(r.openedAt) : 'لم تُفتح'))}${item('التأكيد اليدوي', esc(r.confirmedAt ? fmtDT(r.confirmedAt) : (r.status === 'sent_confirmed' ? 'مؤكَّد' : 'لم يُؤكَّد')))}</div>` : ''}
      <p class="muted small">الحالة تعكس ما سجّله التطبيق وما أكدته أنت فقط؛ لا يوجد تأكيد تسليم أو قراءة من واتساب.</p>
      <h4 class="sub-h">الرسالة النهائية</h4><pre class="out-preview" dir="auto">${esc(r.message)}</pre>
      <details class="pi-det"><summary>النص الأصلي (القالب) ودفعة الإرسال</summary><pre class="out-preview" dir="auto">${esc(r.template)}</pre><small class="muted">معرّف الدفعة: ${esc(r.batchId)}</small></details>`;
    $('orNotes').value = r.notes || ''; $('outRecordDialog').showModal();
  }
  async function saveRecordNotes() {
    const r = S().outreach.find(x => x.id === openRecId); if (!r) return;
    r.notes = $('orNotes').value.trim(); r.updatedAt = new Date().toISOString();
    if (!await trySave()) return; $('outRecordDialog').close(); toast('تم حفظ الملاحظات'); renderHistory();
  }

  /* ---------- ربط ---------- */
  function setTab(t) {
    tab = t; $('outSendPane').hidden = t !== 'send'; $('outHistoryPane').hidden = t !== 'history'; $('outBirthdayPane').hidden = t !== 'birthdays'; $('outRoundsPane').hidden = t !== 'rounds';
    document.querySelectorAll('#outTabs .tab').forEach(b => b.classList.toggle('active', b.dataset.otab === t));
    if (t === 'history') renderHistory();
    if (t === 'birthdays' && root.KTBirthdayUI) root.KTBirthdayUI.refresh(true);
    if (t === 'rounds' && root.KTRoundsUI) (root.KTRoundsUI.refresh || root.KTRoundsUI.render).call(root.KTRoundsUI);
  }
  function selectWhere(pred, label) {
    const st = filters().status, m = lastSent(), md = sentMode(), list = S().students.filter(s => (st === 'all' || (st === 'inactive' ? s.active === false : s.active !== false)) && sentPass(s, md, m) && pred(s));
    list.forEach(s => selected.add(s.id)); toast(`تم تحديد ${list.length} مخدوم${label ? ' — ' + label : ''}`); renderAll();
  }
  function insertAtCursor(text) {
    const ta = $('outTemplate'), a = ta.selectionStart == null ? ta.value.length : ta.selectionStart, b = ta.selectionEnd == null ? a : ta.selectionEnd;
    ta.value = ta.value.slice(0, a) + text + ta.value.slice(b); ta.focus(); ta.selectionStart = ta.selectionEnd = a + text.length; renderMessagePart(); renderRecipients();
  }
  function init() {
    if (inited) return; inited = true;
    $('outVars').innerHTML = Object.keys(C().VARIABLES).map(v => `<button type="button" class="mini-btn" data-var="${esc(v)}">${esc(v)}</button>`).join('');
    $('ohStatus').insertAdjacentHTML('beforeend', O().STATUSES.map(k => `<option value="${k}">${esc(O().STATUS_LABELS[k])}</option>`).join(''));
    const fr = $('outStatus') && $('outStatus').parentElement;
    if (fr && !$('outSent')) fr.insertAdjacentHTML('beforeend', '<select id="outSent" aria-label="فلتر حالة الإرسال"><option value="">كل حالات الإرسال</option><option value="never">لم تُرسل له رسالة من قبل</option><option value="d7">لم تُرسل له آخر 7 أيام</option><option value="d30">لم تُرسل له آخر 30 يومًا</option><option value="sent">سبق الإرسال له</option></select>');
    if (!$('outResume') && $('outSetup')) $('outSetup').insertAdjacentHTML('afterbegin', '<div id="outResume" class="panel out-resume" hidden></div>');
    $('outSent').addEventListener('change', renderList);
    document.addEventListener('visibilitychange', () => { if (!document.hidden && session && !session.ended) { const b = $('osSent'); if (b) { b.classList.add('pulse'); setTimeout(() => b.classList.remove('pulse'), 4000); } } });
    document.querySelectorAll('#outTabs .tab').forEach(b => b.addEventListener('click', () => setTab(b.dataset.otab)));
    ['outSearch', 'outGrade', 'outEdu', 'outWa', 'outStatus'].forEach(id => $(id).addEventListener(id === 'outSearch' ? 'input' : 'change', renderList));
    $('outList').addEventListener('change', e => { const sid = e.target && e.target.dataset && e.target.dataset.sid; if (!sid) return; e.target.checked ? selected.add(sid) : selected.delete(sid); renderList(); renderMessagePart(); renderRecipients(); });
    $('outSelFiltered').addEventListener('click', () => { const v = visible(); v.forEach(s => selected.add(s.id)); toast(`تم تحديد ${v.length} مخدوم (المعروضين فقط)`); renderAll(); });
    $('outSelNone').addEventListener('click', () => { selected = new Set(); renderAll(); });
    $('outSelGrade').addEventListener('change', e => { const g = e.target.value; e.target.value = ''; if (g) selectWhere(s => s.grade === g, g); });
    $('outSelEdu').addEventListener('change', e => { const g = e.target.value; e.target.value = ''; if (g) selectWhere(s => s.education === g, 'تعليم ' + g); });
    $('outRecipients').addEventListener('click', e => {
      const rm = e.target.closest('[data-rm]'), fix = e.target.closest('[data-fix]');
      const nw = e.target.closest('[data-nowa]');
      if (nw) toggleNoWhatsapp(nw.dataset.nowa); else if (rm) { selected.delete(rm.dataset.rm); renderAll(); } else if (fix) openStudentForm(fix.dataset.fix);
    });
    $('outTemplate').addEventListener('input', () => { renderMessagePart(); renderRecipients(); });
    $('outVars').addEventListener('click', e => { const b = e.target.closest('[data-var]'); if (b) insertAtCursor(b.dataset.var); });
    $('outExample').addEventListener('click', () => { const ta = $('outTemplate'); ta.value = ta.value.trim() ? ta.value + '\n\n' + EXAMPLE : EXAMPLE; renderMessagePart(); renderRecipients(); });
    $('outClear').addEventListener('click', async () => {
      $('outTemplate').value = ''; renderMessagePart(); renderRecipients();
      if (S().settings.outreachLastTemplate) { const keepT = S().settings.outreachLastTemplate; delete S().settings.outreachLastTemplate; if (!await trySave()) S().settings.outreachLastTemplate = keepT; }
    });
    $('outPreviewSel').addEventListener('change', e => { previewId = e.target.value; renderMessagePart(); });
    $('outStart').addEventListener('click', () => startSession());
    ['ohSearch', 'ohFrom', 'ohTo', 'ohGrade', 'ohStatus', 'ohKind'].forEach(id => $(id).addEventListener(id === 'ohSearch' ? 'input' : 'change', renderHistory));
    $('ohClear').addEventListener('click', () => { ['ohSearch', 'ohFrom', 'ohTo', 'ohGrade', 'ohStatus', 'ohKind'].forEach(id => { $(id).value = ''; }); renderHistory(); });
    $('ohList').addEventListener('click', e => { const b = e.target.closest('[data-rec]'); if (b) openRecord(b.dataset.rec); });
    $('orClose').addEventListener('click', () => $('outRecordDialog').close()); $('orCancel').addEventListener('click', () => $('outRecordDialog').close());
    $('orSave').addEventListener('click', saveRecordNotes);
    const last = S().settings.outreachLastTemplate; if (typeof last === 'string' && last && !$('outTemplate').value) $('outTemplate').value = last;
  }

  function render() { init(); renderAll(); }
  function refresh() {
    /* أول مرة الصفحة تتفتح، refresh هي اللي بتتنادى من الراوتر (app.js)، مش render.
       كان `return` صامت هنا، فالصفحة كانت بتفضل من غير تهيئة: التبويبات مش مربوطة
       وقائمة المخدومين فاضية — الصفحة كلها ميتة من غير أي خطأ في الكونسول. */
    if (!inited) { render(); return; }
    const ids = new Set(S().students.map(s => s.id)); selected.forEach(id => { if (!ids.has(id)) selected.delete(id); });
    if (typeof activeView !== 'undefined' && activeView === 'outreach') renderAll();
  }

  /* openTab: يفتح التبويب المطلوب (تُستخدم من لوحة التحكم). hasSession: هل توجد عملية إرسال جارية. */
  const openTab = t => { init(); setTab(t); renderAll(); };
  root.KTOutreachUI = { render, refresh, openTab, startSession, hasSession: () => !!session, isBusy: () => busy, _state: () => ({ selected, session }) };
})(window);


