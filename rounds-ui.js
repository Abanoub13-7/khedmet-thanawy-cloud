/* خدمة ثانوي — جولات الافتقاد (rounds-ui.js)
 *
 * الفكرة: أمين الخدمة بيعمل جولة باسم ومدة، ويوزّع المخدومين على الخدام (وحدة التوزيع =
 * الصف + النوع، مع تعديل فرد فرد)، والتوزيع نهائي من ناحية الخادم. كل خادم بيفتح «جولتي»
 * ويعلّم لكل مخدوم: تم / تعذر / لسه، مع طريقة الافتقاد (واتساب/مكالمة/زيارة) وملاحظة،
 * وسبب إجباري لو تعذّر الوصول. كل تعليم بيكتب سجل تواصل عادي كمان (نفس المخزن، نفس الشكل)
 * فالشاشة الرئيسية وسجل الافتقاد يفضلوا صح — مصدر حقيقة واحد مش اتنين.
 * في الآخر: تقرير بالجولة (لكل خادم: مكلّف/تم/تعذر/لسه/النسبة/ملاحظات/وقت الخلاص) وقائمة
 * واحدة بكل اللي تعذّر الوصول وسببه، وترتيب الخدام، وPDF.
 *
 * الصلاحيات الحقيقية على السيرفر (migration 0019): الخادم يكتب بند جولته هو بس، في جولة
 * مفتوحة، والحقول اللي بتتغيّر هي الحالة والطريقة والسبب والملاحظة. الواجهة بتخفي الباقي بس.
 */
(function (root) {
  'use strict';
  const $ = id => document.getElementById(id);
  const S = () => root.KTData.state;
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const toast = m => { try { root.toast && root.toast(m); } catch (_) { /* تجاهل */ } };
  const R = () => root.KTRole || { isAdmin: () => false, isServant: () => false, servantId: () => '', get: () => null };
  /* بوابة الرابط: الخطوة الأولى للأمين بس — والخادم بيفضل على شاشته زي النهاردة. */
  const canOpenStudent = () => !!(R().isAdmin && R().isAdmin());

  const GRADES = ['أولى ثانوي', 'تانية ثانوي', 'تالتة ثانوي'];
  const GEN = [['ولد', 'ولاد'], ['بنت', 'بنات'], ['غير محدد', 'غير محدد']];
  const GEN_L = Object.fromEntries(GEN);
  const ST = { pending: 'لسه', visited: 'تم', unreachable: 'تعذر' };
  const METHODS = [['whatsapp', 'واتساب'], ['call', 'مكالمة'], ['visit', 'زيارة']];
  const METH_L = Object.fromEntries(METHODS);
  /* أسباب تعذّر الوصول: نفس مفردات سجل التواصل، والسبب بيفضل ظاهر في التقرير */
  const REASONS = [['noanswer', 'مش بيرد'], ['wrongnum', 'رقم غلط'], ['travelled', 'سافر'], ['refused', 'رفض']];
  const REASON_L = Object.fromEntries(REASONS);
  const DAY = 864e5;

  const need = {};         /* بند مستني طريقة: الحالة اللي الخادم دوس عليها قبل ما يختار الطريقة */
  let tab = 'list';        /* list | assign | report (أمين الخدمة) */
  let sel = '';            /* الجولة المفتوحة على الشاشة */
  let busy = false;

  const todayStr = () => { const d = new Date(); const p = n => String(n).padStart(2, '0'); return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()); };
  const addDays = (s, n) => { const d = new Date(s + 'T12:00:00'); d.setDate(d.getDate() + n); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  const rounds = () => (S().rounds || []).slice().sort((a, b) => String(b.from || '').localeCompare(String(a.from || '')));
  const items = () => (S().roundItems || []);
  const itemsOf = id => items().filter(i => i.roundId === id);
  const roundOf = id => rounds().find(r => r.id === id) || null;
  const isOpenRound = r => !!r && r.status === 'open';
  const activeStudents = () => (S().students || []).filter(s => s.active !== false);
  const servants = () => (S().servants || []).filter(s => s.active !== false);
  const servantName = id => { const s = (S().servants || []).find(x => x.id === id); return s ? s.name : ''; };
  const me = () => (R().get && R().get()) || {};
  const mySid = () => (R().servantId && R().servantId()) || '';

  const unitKey = s => (s.grade || '') + '|' + (s.gender || 'غير محدد');
  const unitLabel = (grade, gender) => grade + ' · ' + (GEN_L[gender] || 'غير محدد');
  const phoneOf = s => String(s.whatsappNumber || s.contactNumber || s.phone || '').trim();
  const fmtDate = s => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || ''); return m ? m[3] + '/' + m[2] + '/' + m[1] : (s || '—'); };
  const fmtDT = iso => { const d = new Date(iso); return isNaN(d) ? '—' : d.toLocaleString('ar-EG', { dateStyle: 'medium', timeStyle: 'short' }); };
  const daysLeft = to => { if (!to) return null; const d = new Date(to + 'T23:59:59'); if (isNaN(d)) return null; return Math.ceil((d - Date.now()) / DAY); };

  function counts(roundId) {
    const its = itemsOf(roundId);
    const c = { total: its.length, visited: 0, unreachable: 0, pending: 0, notes: 0 };
    its.forEach(i => { c[i.status === 'visited' ? 'visited' : i.status === 'unreachable' ? 'unreachable' : 'pending']++; if (String(i.note || '').trim()) c.notes++; });
    c.done = c.visited + c.unreachable;
    c.rate = c.total ? Math.round(c.done / c.total * 100) : 0;
    return c;
  }
  function statusChip(st) {
    const cls = st === 'visited' ? 'green' : st === 'unreachable' ? 'red' : 'orange';
    return '<span class="chip ' + cls + '">' + esc(ST[st] || ST.pending) + '</span>';
  }

  /* ---------- الكتابة ---------- */
  /* بند الجولة بيكتب سجل التواصل بتاعه في نفس العملية (نفس trySave): إما الاتنين أو ولا حاجة.
     البند بيحمل outreachId، فأي تعديل تاني بيحدّث نفس السجل — مفيش سجلين لنفس الافتقاد. */
  function syncOutreach(it) {
    const st = S();
    st.outreach = st.outreach || [];
    const at = it.at || new Date().toISOString();
    if (it.status === 'pending') {
      if (it.outreachId) { const i = st.outreach.findIndex(r => r.id === it.outreachId); if (i >= 0) { try { if (root.KTData && root.KTData.markDelete) root.KTData.markDelete('outreach', [it.outreachId]); } catch (_) { } st.outreach.splice(i, 1); } it.outreachId = ''; }
      return;
    }
    const method = it.method || 'call';
    const outcome = it.status === 'visited' ? 'reached' : (it.reason || 'noanswer');
    const rec = {
      id: it.outreachId || (typeof uid === 'function' ? uid('O') : 'O-' + Date.now().toString(36)),
      studentId: it.studentId, studentName: it.studentName || '', grade: it.grade || '', education: it.education || '',
      kind: 'followup', method, outcome, note: String(it.note || ''),
      by: it.by || '', byName: it.byName || '', channel: method,
      whatsappNumber: method === 'whatsapp' ? (it.phone || '') : '', waNumber: '',
      template: '', occasion: '', message: '', batchId: 'FU',
      status: it.status === 'visited' ? 'sent_confirmed' : 'opened',
      notes: '', createdAt: at, updatedAt: at,
      roundId: it.roundId, roundItemId: it.id,
    };
    if (it.status === 'visited') rec.confirmedAt = at; else rec.openedAt = at;
    const i = st.outreach.findIndex(r => r.id === rec.id);
    if (i >= 0) st.outreach[i] = Object.assign({}, st.outreach[i], rec); else st.outreach.push(rec);
    it.outreachId = rec.id;
  }

  /* الحفظ بيرجّع نتيجة trySave نفسها (مش true/false مصنوعين)، عشان التعارض أو رفض السيرفر
     يوصل للمستخدم زي ما هو في أي شاشة تانية. */
  /* persist() بترجع false في حالتين مختلفتين: حفظ شغال بالفعل، أو حفظ فشل فعلاً.
     الشاشة كانت بتقول للخدام «تعذر الحفظ» في الحالة الأولى — كذب. العلم ده بيفرّقهم. */
  let busyRefused = false;
  async function persist() {
    if (busy) { busyRefused = true; return false; }
    busyRefused = false; busy = true;
    /* await مقصود: من غير كده الـfinally بيقفل busy وقت الـreturn نفسه، والحفظ لسه شغال —
       فالحارس ما بيحرسش حاجة، والضغطة التانية بتعدّي على حفظ شغال. */
    try { return await trySave(); }
    finally { busy = false; }
  }

  /* تعليم بند: البند + سجل التواصل في نفس الحفظ */
  async function markItem(id, patch) {
    const it = items().find(x => x.id === id); if (!it) return;
    const r = roundOf(it.roundId);
    if (!isOpenRound(r)) { toast('الجولة دي اتقفلت، مش ينفع تعدّل فيها'); return; }
    if ((patch.status === 'visited' || patch.status === 'unreachable') && !(patch.method || it.method)) {
      /* الضغط على «تم» من غير طريقة مش بيتجاهل: بنعلّم صف الطريقة إنه هو المطلوب،
         وأول ما يختارها بنسجّل الحالة والطريقة مع بعض. */
      need[id] = patch.status;
      toast('اختار الطريقة: واتساب أو مكالمة أو زيارة');
      render();
      return;
    }
    if (patch.status === 'unreachable' && !(patch.reason || it.reason)) {
      toast('سبب تعذّر الوصول مطلوب'); return;
    }
    const before = Object.assign({}, it);
    Object.assign(it, patch, { at: new Date().toISOString(), by: mySid() || it.by || '', byName: me().name || it.byName || '' });
    syncOutreach(it);
    const ok = await persist();
    if (!ok) { Object.assign(it, before); syncOutreach(it); const back = await persist(); if (!back) console.warn('round revert not saved'); return; }
    render();
  }

  /* ---------- شاشة أمين الخدمة: قايمة الجولات ---------- */
  /* الحالة اللي بتتشاف على الكارت: مش معناها «اتحفظ» إلا لما الكتابة تتأكد.
     الجولة اللي المستخدم شافها وضاعت كان سببها إن الشاشة ما قالتش إنها مش محفوظة. */
  function saveStateChip() {
    let st = null;
    try { st = root.KTData && root.KTData.saveState ? root.KTData.saveState() : null; } catch (_) { st = null; }
    if (!st) return '';
    if (st.notStored || st.pending > 0) return '<span class="chip warn rd-save-chip" title="فيه تعديلات لسه ما وصلتش للسيرفر">مش محفوظ بعد</span>';
    if (!st.confirmed) return '<span class="chip warn rd-save-chip" title="لسه ما اتأكدش أي حفظ">لسه ما اتحفظش</span>';
    return '<span class="chip rd-save-chip ok" title="آخر حفظ اتأكد">محفوظ</span>';
  }
  function canManage() {
    try { return !!(root.KTRole && root.KTRole.isAdmin && root.KTRole.isAdmin()); } catch (_) { return false; }
  }

  function roundCard(r) {
    const c = counts(r.id);
    const left = daysLeft(r.to);
    return '<article class="rd-card' + (r.id === sel ? ' on' : '') + '">' +
      '<div class="rd-card-top"><div><h3>' + esc(r.name) + '</h3><p>' + fmtDate(r.from) + ' ← ' + fmtDate(r.to) +
      (isOpenRound(r) ? (left == null ? '' : left >= 0 ? ' · فاضل ' + left + ' يوم' : ' · المدة خلصت') : ' · مقفولة') + '</p></div>' +
      '<div class="rd-card-badges"><span class="chip ' + (isOpenRound(r) ? 'green' : 'navy') + '">' + (isOpenRound(r) ? 'مفتوحة' : 'مقفولة') + '</span>' + saveStateChip() + '</div></div>' +
      '<div class="rd-nums"><span><b>' + c.total + '</b> مكلّف</span><span><b>' + c.visited + '</b> تم</span><span><b>' + c.unreachable + '</b> تعذر</span><span><b>' + c.pending + '</b> لسه</span><span><b>%' + c.rate + '</b> الإنجاز</span></div>' +
      '<div class="rd-acts"><button type="button" class="secondary-btn" data-rd-open="' + esc(r.id) + '" data-rd-tab="assign">التوزيع</button>' +
      '<button type="button" class="secondary-btn" data-rd-open="' + esc(r.id) + '" data-rd-tab="report">التقرير</button>' +
      (isOpenRound(r) ? '<button type="button" class="secondary-btn" data-rd-close="' + esc(r.id) + '">إقفال الجولة</button>' : '') +
      (canManage() ? '<button type="button" class="danger-btn" data-rd-delete="' + esc(r.id) + '">حذف الجولة</button>' : '') + '</div></article>';
  }

  function newRoundForm() {
    return '<section class="panel rd-new"><div class="section-heading"><div><h3>جولة جديدة</h3><p>اسم ومدة، وبعدها توزّع المخدومين على الخدام.</p></div></div>' +
      '<div class="rd-form"><label>اسم الجولة<input id="rdName" maxlength="60" placeholder="جولة افتقاد ديسمبر"></label>' +
      '<label>من<input type="date" id="rdFrom" value="' + todayStr() + '"></label>' +
      '<label>إلى<input type="date" id="rdTo" value="' + addDays(todayStr(), 14) + '"></label>' +
      '<button type="button" class="primary-btn" id="rdCreate">إنشاء الجولة</button></div>' +
      '<p class="muted small">المستهدف: كل المخدومين النشطين (' + activeStudents().length + '). تقدر تعمل أكتر من جولة، وكل جولة بتتحفظ بتقريرها.</p></section>';
  }

  /* ---------- جولة من غائبي اجتماع ----------
     نفس مسار الإنشاء الموجود (نفس الكتابة على rounds/roundItems)، بس البنود
     بتتولد من حضور الاجتماع: الغائب بس — مش المعتذر ومش اللي ما اتسجلش.
     الغائبين دالة صافية على الحالة عشان تتفحص من غير متصفح. */
  function absenteesOf(meetingId, state) {
    const st = state || S();
    const byId = new Map(((st && st.students) || []).map(s => [s.id, s]));
    const seen = new Set(), out = [];
    ((st && st.attendance) || []).forEach(a => {
      if (!a || a.meetingId !== meetingId || a.status !== 'absent') return;
      const s = byId.get(a.studentId);
      if (!s || s.active === false || seen.has(s.id)) return;
      seen.add(s.id); out.push(s);
    });
    return out;
  }

  /* توزيع بالوحدة زي evenSplit: الوحدة = صف + نوع، وكل وحدة على خادم واحد، والخدادم بالدور.
     الدالة صافية على (الطلبة، الخدادم) عشان تتفحص من غير متصفح. */
  function planUnits(students, pool) {
    const groups = new Map();
    (students || []).forEach(s => {
      const g = s.grade || '', gen = GEN_L[s.gender] ? s.gender : 'غير محدد';
      const k = g + '|' + gen;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(s);
    });
    const plan = [];
    let turn = 0;
    groups.forEach((list, key) => { plan.push({ key: key, students: list, servant: pool[turn % pool.length] }); turn++; });
    return plan;
  }

  /* جولة من غائبي اجتماع. بتتعمل بس، والتوزيع بيتعرض على الأمين قبل أي إشعار:
     الإرسال قراره هو، مش أثر جانبي لضغطة. */
  let creating = false;
  async function fromMeeting(meetingId) {
    if (!meetingId) return null;
    if (!R().isAdmin || !R().isAdmin()) { toast('الجولة للأمين بس'); return null; }
    if (creating) return null;   /* ضغطتين ورا بعض = جولة واحدة */
    const st = S();
    const existing = (st.rounds || []).find(r => r.meetingId === meetingId && isOpenRound(r));
    if (existing) {
      toast('فيه جولة مفتوحة للاجتماع ده — فتحتها');
      if (root.KTLink && root.KTLink.openRound) await root.KTLink.openRound(existing.id);
      sel = existing.id; tab = 'assign'; render();
      return existing.id;
    }
    const absent = absenteesOf(meetingId);
    if (!absent.length) { toast('مفيش غائبين في الاجتماع ده'); return null; }
    const pool = servants();
    if (!pool.length) { toast('مفيش خدام نشطين'); return null; }
    creating = true;
    try {
      st.rounds = st.rounds || []; st.roundItems = st.roundItems || [];
      const m = (st.meetings || []).find(x => x.id === meetingId);
      const from = todayStr(), to = addDays(from, 14);
      const r = { id: (typeof uid === 'function' ? uid('R') : 'R-' + Date.now().toString(36)),
        name: 'جولة غائبي ' + (m ? (m.name || fmtDate(m.date)) : 'الاجتماع'), from, to, status: 'open',
        createdAt: new Date().toISOString(), createdBy: (me() && me().name) || '', meetingId };
      const roundsBefore = st.rounds.length, itemsBefore = st.roundItems.length;
      st.rounds.push(r);
      const plan = planUnits(absent, pool);
      let n = 0;
      plan.forEach(g => { n += addItems(r.id, g.students, g.servant); });
      const ok = await persist();
      if (!ok) {
        /* نفس دلالة التراجع في createRound: مفيش جولة نصّ-نص */
        st.rounds.length = roundsBefore; st.roundItems.length = itemsBefore;
        return null;
      }
      sel = r.id; tab = 'assign'; render();
      /* مفيش notifyStart هنا: الخادم ما يتنبّهش قبل ما الأمين يشوف التوزيع ويبعته بنفسه */
      toast('اتعملت جولة على ' + n + ' غائب، موزّعين على ' + plan.length + ' وحدة — راجع التوزيع وابعت لما تكون جاهز');
      if (root.KTLink && root.KTLink.openRound) await root.KTLink.openRound(r.id);
      sel = r.id; tab = 'assign'; render();
      return r.id;
    } finally { creating = false; }
  }

  async function createRound() {
    const name = String(($('rdName') || {}).value || '').trim() || ('جولة افتقاد ' + fmtDate(todayStr()));
    const from = ($('rdFrom') || {}).value || todayStr();
    const to = ($('rdTo') || {}).value || addDays(from, 14);
    if (to < from) { toast('تاريخ النهاية قبل البداية'); return; }
    const st = S();
    st.rounds = st.rounds || [];
    const r = { id: (typeof uid === 'function' ? uid('R') : 'R-' + Date.now().toString(36)), name, from, to, status: 'open', createdAt: new Date().toISOString(), createdBy: me().name || '' };
    st.rounds.push(r);
    sel = r.id; tab = 'assign';
    const ok = await persist();
    if (!ok) { const i = st.rounds.indexOf(r); if (i >= 0) st.rounds.splice(i, 1); return; }
    toast('اتعملت الجولة — وزّع المخدومين على الخدام');
    render();
  }

  /* الجولة اللي بنود الجولة الحالية هتنتقل لها: أول جولة مفتوحة غير اللي بتتقفل،
     ولو مفيش، بنعمل واحدة جديدة بنفس الاسم والتواريخ الافتراضية. */
  function nextRoundFor(excludeId) {
    const open = rounds().filter(r => isOpenRound(r) && r.id !== excludeId)
      .sort((a, b) => String(a.from || '').localeCompare(String(b.from || '')));
    return open[0] || null;
  }
  function newCarryRound(from) {
    const st = S();
    st.rounds = st.rounds || [];
    const start = addDays(from || todayStr(), 1);
    const r = { id: (typeof uid === 'function' ? uid('R') : 'R-' + Date.now().toString(36)),
      name: 'متابعة افتقاد ' + fmtDate(start), from: start, to: addDays(start, 14),
      status: 'open', createdAt: new Date().toISOString(), createdBy: me().name || '' };
    st.rounds.push(r);
    return r;
  }

  async function closeRound(id) {
    const r = roundOf(id); if (!r) return;
    const c = counts(id);
    /* F5: البنود اللي لسه ما اتزارتش كانت بتضيع مع الإقفال. بقت تنتقل للجولة الجاية،
       والدايلوج بيقول الكام بند رايح فين قبل ما يتأكد. */
    const pending = (S().roundItems || []).filter(i => i && i.roundId === id && (i.status || 'pending') === 'pending');
    const target = pending.length ? nextRoundFor(id) : null;
    const carryLine = pending.length
      ? (target ? 'هينتقل: ' + pending.length + ' بند لـ«' + (target.name || 'جولة مفتوحة') + '»'
                : 'هينتقل: ' + pending.length + ' بند لجولة متابعة جديدة')
      : 'مفيش بنود لسه — مفيش حاجة تنتقل';
    const ask = root.askDialog ? await root.askDialog({
      title: 'إقفال الجولة', message: 'بعد الإقفال مفيش خادم يقدر يعلّم حاجة في الجولة دي.',
      items: ['مكلّف: ' + c.total, 'تم: ' + c.visited + ' · تعذر: ' + c.unreachable + ' · لسه: ' + c.pending, carryLine],
      okText: 'أقفل الجولة', cancelText: 'رجوع', danger: true
    }) : true;
    if (!ask) return;
    const before = Object.assign({}, r);
    /* مكان كل بند قبل النقل: لو الحفظ فشل لازم يرجع لمكانه، وإلا يفضل شايل معرّف
       جولة اتشالت (بند معلّق على جولة مش موجودة) أو يتنقل لجولة تانية والإقفال ما تمّش. */
    const beforeItemRounds = pending.map(i => [i, i.roundId]);
    let created = null, moved = 0;
    if (pending.length) {
      const dest = target || (created = newCarryRound(r.to || r.from));
      pending.forEach(i => { i.roundId = dest.id; moved++; });
    }
    r.status = 'closed'; r.closedAt = new Date().toISOString(); r.closedBy = me().name || '';
    const ok = await persist();
    if (!ok) {
      Object.assign(r, before);
      beforeItemRounds.forEach(([it, rid]) => { it.roundId = rid; });
      if (created) { const i = S().rounds.indexOf(created); if (i >= 0) S().rounds.splice(i, 1); }
      toast('الإقفال ما تمّش — الجولة زي ما هي، جرّب تاني');
      return;
    }
    toast(moved
      ? 'اتقفلت الجولة — ' + moved + ' بند انتقل لـ' + ((target || created || {}).name || 'جولة جديدة')
      : 'اتقفلت الجولة — التقرير جاهز');
    tab = 'report';
    render();
  }

  /* ---------- شاشة التوزيع ---------- */
  /* وحدات التوزيع: الصف + النوع. المخدوم اللي نوعه «غير محدد» ليه وحدته لوحده،
     مش بيتحسب مع الولاد ولا البنات. */
  function units() {
    const map = new Map();
    activeStudents().forEach(s => {
      const g = s.grade || '', gen = GEN_L[s.gender] ? s.gender : 'غير محدد';
      const k = g + '|' + gen;
      if (!map.has(k)) map.set(k, { key: k, grade: g, gender: gen, students: [] });
      map.get(k).students.push(s);
    });
    const order = g => { const i = GRADES.indexOf(g); return i < 0 ? 9 : i; };
    return [...map.values()].sort((a, b) => order(a.grade) - order(b.grade) || GEN.findIndex(x => x[0] === a.gender) - GEN.findIndex(x => x[0] === b.gender));
  }

  function assignScreen(r) {
    if (!r) return '<div class="empty-hint">اختار جولة من القايمة، أو اعمل جولة جديدة.</div>';
    const us = units();
    const its = itemsOf(r.id);
    const assignedIds = new Set(its.map(i => i.studentId));
    const sv = servants();
    const locked = !isOpenRound(r);
    const unitRows = us.map(u => {
      const mine = its.filter(i => i.servantId && u.students.some(s => s.id === i.studentId));
      const covered = u.students.filter(s => assignedIds.has(s.id)).length;
      const byServant = [...new Set(mine.map(i => i.servantName))].filter(Boolean).join('، ');
      return '<tr><td class="rd-u"><b>' + esc(unitLabel(u.grade, u.gender)) + '</b><small>' + u.students.length + ' مخدوم · متوزّع ' + covered + '</small></td>' +
        '<td>' + (byServant ? esc(byServant) : '<span class="muted">—</span>') + '</td>' +
        '<td class="rd-u-act">' + (locked ? '' : '<select data-rd-unit-sv="' + esc(u.key) + '"><option value="">اختار خادم</option>' + sv.map(x => '<option value="' + esc(x.id) + '">' + esc(x.name) + '</option>').join('') + '</select>' +
          '<button type="button" class="mini-btn" data-rd-fill="' + esc(u.key) + '">وزّع الوحدة</button>') + '</td></tr>';
    }).join('');
    const rows = its.slice().sort((a, b) => String(a.studentName).localeCompare(String(b.studentName), 'ar')).map(i =>
      '<tr><td>' + (canOpenStudent() ? '<button type="button" class="rd-open-student" data-rd-student="' + esc(i.studentId) + '"><b>' + esc(i.studentName) + '</b></button>' : '<b>' + esc(i.studentName) + '</b>') + '<small>' + esc(i.grade || '') + '</small></td>' +
      '<td>' + esc(i.servantName || '—') + '</td><td>' + statusChip(i.status) + '</td>' +
      '<td>' + (locked ? '' : '<select data-rd-move="' + esc(i.id) + '"><option value="">—</option>' + sv.map(x => '<option value="' + esc(x.id) + '"' + (x.id === i.servantId ? ' selected' : '') + '>' + esc(x.name) + '</option>').join('') + '</select>') + '</td></tr>').join('');
    const unassigned = activeStudents().filter(s => !assignedIds.has(s.id)).length;
    return '<div class="rd-bar"><div><h3>' + esc(r.name) + '</h3><p>' + fmtDate(r.from) + ' ← ' + fmtDate(r.to) + (locked ? ' · الجولة مقفولة (توزيع للعرض بس)' : '') + '</p></div>' +
      (locked ? '' : '<div class="rd-bar-acts"><label class="rd-inline">توزيع بالتساوي على<select id="rdEven"><option value="">كل الخدام النشطين</option>' + sv.map(x => '<option value="' + esc(x.id) + '">' + esc(x.name) + '</option>').join('') + '</select></label>' +
        '<button type="button" class="primary-btn" id="rdEvenGo">وزّع بالتساوي</button>' +
        '<button type="button" class="primary-btn" id="rdSaveAssign">حفظ التوزيع</button>' +
        (canManage() ? '<button type="button" class="danger-btn" data-rd-delete="' + esc(r.id) + '">حذف الجولة</button>' : '') + '</div>') + '</div>' +
      '<p class="muted small">متبقّي بلا توزيع: <b>' + unassigned + '</b> من ' + activeStudents().length + '. التوزيع نهائي من ناحية الخادم: هو ما يقدرش يرجّع مخدوم، وأنت بس اللي تعدّل.</p>' +
      '<section class="panel"><div class="section-heading"><div><h3>الوحدات</h3><p>الصف + النوع. وزّع الوحدة كلها على خادم بضغطة.</p></div></div>' +
      '<div class="rd-scroll"><table class="rd-table"><thead><tr><th>الوحدة</th><th>الخدام المسؤولون</th><th>التوزيع</th></tr></thead><tbody>' + unitRows + '</tbody></table></div></section>' +
      '<section class="panel"><div class="section-heading"><div><h3>المكلّفون (' + its.length + ')</h3><p>تعديل فرد فرد: غيّر الخادم من القايمة.</p></div></div>' +
      (its.length ? '<div class="rd-scroll"><table class="rd-table"><thead><tr><th>المخدوم</th><th>الخادم</th><th>الحالة</th><th>تغيير</th></tr></thead><tbody>' + rows + '</tbody></table></div>' : '<div class="empty-hint">لسه مفيش حد متوزّع. وزّع وحدة أو استخدم «وزّع بالتساوي».</div>') + '</section>';
  }

  function addItems(roundId, students, servant) {
    const st = S(); st.roundItems = st.roundItems || [];
    const have = new Set(itemsOf(roundId).map(i => i.studentId));
    let n = 0;
    students.forEach(s => {
      if (have.has(s.id)) return;
      have.add(s.id);
      st.roundItems.push({
        id: (typeof uid === 'function' ? uid('RI') : 'RI-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)),
        roundId, studentId: s.id, studentName: s.name || '', grade: s.grade || '', gender: s.gender || '', education: s.education || '', phone: phoneOf(s),
        servantId: servant.id, servantName: servant.name || '', status: 'pending', method: '', reason: '', note: '', by: '', byName: '', at: '', outreachId: ''
      });
      n++;
    });
    return n;
  }

  async function fillUnit(key) {
    const r = roundOf(sel); if (!isOpenRound(r)) { toast('الجولة مقفولة'); return; }
    const svSel = document.querySelector('[data-rd-unit-sv="' + key + '"]');
    const sid = svSel ? svSel.value : '';
    const s = servants().find(x => x.id === sid);
    if (!s) { toast('اختار الخادم الأول'); return; }
    const u = units().find(x => x.key === key);
    if (!u) return;
    const n = addItems(r.id, u.students, s);
    if (!n) { toast('الوحدة دي متوزّعة بالكامل'); return; }
    const ok = await persist();
    /* الإشعار بيتبعت بعد حفظ ناجح بس: الفشل ما يصحّيش الخدام على توزيعة ما اتحفظتش */
    if (!ok) {
      /* ضغط أثناء حفظ شغال: الحفظ الأول هيكمّل، والضغطة دي مستنية مش فاشلة */
      if (busyRefused) toast('جارٍ الحفظ — استنى ثانية، الحفظ اللي شغال هيكمّل');
      render(); return;
    }
    await notifyStart(r.id);
    toast('اتوزّع ' + n + ' مخدوم على ' + s.name);
    render();
  }

  async function evenSplit() {
    const r = roundOf(sel); if (!isOpenRound(r)) { toast('الجولة مقفولة'); return; }
    const pick = ($('rdEven') || {}).value || '';
    const pool = pick ? servants().filter(s => s.id === pick) : servants();
    if (!pool.length) { toast('مفيش خدام نشطين'); return; }
    const its = itemsOf(r.id);
    const have = new Set(its.map(i => i.studentId));
    const rest = activeStudents().filter(s => !have.has(s.id));
    if (!rest.length) { toast('كل المخدومين متوزّعين خلاص'); return; }
    /* بالتساوي: بالوحدة — كل وحدة بتتوزّع على الخدام بالدور، فالولاد والبنات ما يختلطوش
       في نفس القايمة عند خادم واحد بالغلط. */
    const us = units().filter(u => u.students.some(s => !have.has(s.id)));
    const st = S(); st.roundItems = st.roundItems || [];
    let n = 0, turn = its.length ? its.length % pool.length : 0;
    us.forEach(u => {
      const left = u.students.filter(s => !have.has(s.id));
      if (!left.length) return;
      n += addItems(r.id, left, pool[turn % pool.length]);
      turn++;
    });
    if (!n) { toast('مفيش حد جديد يتوزّع'); return; }
    const ok = await persist();
    if (ok) await notifyStart(r.id);
    toast('اتوزّع ' + n + ' مخدوم على ' + pool.length + ' خادم');
    render();
  }

  async function moveItem(itemId, sid) {
    const it = items().find(x => x.id === itemId); if (!it) return;
    const r = roundOf(it.roundId); if (!isOpenRound(r)) { toast('الجولة مقفولة'); return; }
    const s = servants().find(x => x.id === sid);
    if (!s) return;
    const before = { servantId: it.servantId, servantName: it.servantName };
    it.servantId = s.id; it.servantName = s.name;
    const ok = await persist();
    if (!ok) Object.assign(it, before);
    render();
  }

  /* إشعار البدء: بيتحسب على السيرفر لكل خادم عنده بنود، ومرة واحدة لكل جولة */
  async function notifyStart(roundId) {
    try { await root.KTDB.rpc('kt_round_notify', { p_round_id: roundId, p_mode: 'start' }); }
    catch (e) { console.warn('round notify failed', e); }
  }

  /* ---------- التقرير ---------- */
  function reportData(r) {
    const its = itemsOf(r.id), bySv = new Map();
    its.forEach(i => {
      const k = i.servantId || 'n:' + (i.servantName || '');
      if (!bySv.has(k)) bySv.set(k, { servantId: i.servantId || '', name: i.servantName || servantName(i.servantId) || 'بدون خادم', items: [] });
      bySv.get(k).items.push(i);
    });
    const rows = [...bySv.values()].map(g => {
      const t = g.items.length;
      const v = g.items.filter(i => i.status === 'visited').length;
      const u = g.items.filter(i => i.status === 'unreachable').length;
      const p = g.items.filter(i => i.status === 'pending').length;
      const notes = g.items.filter(i => String(i.note || '').trim()).length;
      const marks = g.items.filter(i => i.at).map(i => Date.parse(i.at)).filter(n => !isNaN(n));
      const finishedAt = (t && !p && marks.length) ? new Date(Math.max(...marks)).toISOString() : '';
      return { name: g.name, servantId: g.servantId, items: g.items, total: t, visited: v, unreachable: u, pending: p, notes, rate: t ? Math.round((v + u) / t * 100) : 0, finishedAt };
    });
    /* الترتيب: النسبة، ثم عدد اللي كتب فيهم ملاحظات، ثم اللي خلّص بدري */
    rows.sort((a, b) => b.rate - a.rate || b.notes - a.notes ||
      String(a.finishedAt || '9999').localeCompare(String(b.finishedAt || '9999')) || String(a.name).localeCompare(String(b.name), 'ar'));
    return { round: r, rows, unreachable: its.filter(i => i.status === 'unreachable'), c: counts(r.id) };
  }

  function reportScreen(r) {
    if (!r) return '<div class="empty-hint">اختار جولة الأول.</div>';
    const d = reportData(r), c = d.c;
    const medal = i => i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : (i + 1) + '.';
    const svRows = d.rows.map((g, i) => '<tr><td class="rd-rank">' + medal(i) + '</td><td><b>' + esc(g.name) + '</b>' + (g.finishedAt ? '<small>خلّص ' + esc(fmtDT(g.finishedAt)) + '</small>' : g.pending ? '<small>فاضل ' + g.pending + '</small>' : '') + '</td>' +
      '<td class="num">' + g.total + '</td><td class="num">' + g.visited + '</td><td class="num">' + g.unreachable + '</td><td class="num">' + g.pending + '</td>' +
      '<td class="num"><b>%' + g.rate + '</b></td><td class="num">' + g.notes + '</td></tr>').join('');
    const unRows = d.unreachable.map(i => '<tr><td><b>' + esc(i.studentName) + '</b><small>' + esc(i.grade || '') + '</small></td><td>' + esc(i.servantName || '—') + '</td>' +
      '<td><span class="chip red">' + esc(REASON_L[i.reason] || i.reason || '—') + '</span></td><td>' + esc(i.note || '—') + '</td><td>' + esc(i.byName || '') + '</td><td>' + esc(i.at ? fmtDT(i.at) : '—') + '</td></tr>').join('');
    return '<div class="rd-bar"><div><h3>تقرير ' + esc(r.name) + '</h3><p>' + fmtDate(r.from) + ' ← ' + fmtDate(r.to) + ' · ' + (isOpenRound(r) ? 'الجولة مفتوحة (الأرقام لحظية)' : 'مقفولة') + '</p></div>' +
      '<div class="rd-bar-acts">' + (canManage() ? '<button type="button" class="danger-btn" data-rd-delete="' + esc(r.id) + '">حذف الجولة</button>' : '') + '<button type="button" class="primary-btn" id="rdPdf" data-rd-pdf="1">تقرير PDF</button></div></div>' +
      '<div class="rd-kpis"><div><b>' + c.total + '</b><span>مكلّف</span></div><div><b>' + c.visited + '</b><span>تم الافتقاد</span></div>' +
      '<div><b>' + c.unreachable + '</b><span>تعذر الوصول</span></div><div><b>' + c.pending + '</b><span>لسه</span></div>' +
      '<div><b>%' + c.rate + '</b><span>نسبة الإنجاز</span></div><div><b>' + c.notes + '</b><span>ملاحظات مكتوبة</span></div></div>' +
      '<section class="panel"><div class="section-heading"><div><h3>الخدام</h3><p>الترتيب: النسبة، ثم الملاحظات، ثم اللي خلّص بدري.</p></div></div>' +
      (d.rows.length ? '<div class="rd-scroll"><table class="rd-table"><thead><tr><th>#</th><th>الخادم</th><th>مكلّف</th><th>تم</th><th>تعذر</th><th>لسه</th><th>النسبة</th><th>ملاحظات</th></tr></thead><tbody>' + svRows + '</tbody></table></div>' : '<div class="empty-hint">مفيش توزيع في الجولة دي.</div>') + '</section>' +
      '<section class="panel"><div class="section-heading"><div><h3>تعذّر الوصول (' + d.unreachable.length + ')</h3><p>كل واحد وسببه، عشان تتصل بيه بنفسك.</p></div></div>' +
      (d.unreachable.length ? '<div class="rd-scroll"><table class="rd-table"><thead><tr><th>المخدوم</th><th>الخادم</th><th>السبب</th><th>ملاحظة</th><th>سجّلها</th><th>الوقت</th></tr></thead><tbody>' + unRows + '</tbody></table></div>' : '<div class="empty-hint">مفيش حد تعذّر الوصول ليه.</div>') + '</section>';
  }

  function pdf(r) {
    /* نفس حارس التصدير في باقي التطبيق: تقرير الجولة فيه أسماء وأرقام مخدومين */
    if (!(root.KTRole && root.KTRole.guardExport && root.KTRole.guardExport())) return;
    if (!root.KTReportsPDF || !root.KTReportsPDF.roundReport) { toast('ملف التقارير لسه ما اتحمّلش، جرّب تاني'); return; }
    /* معاينة قبل التصدير: نفس مسار باقي التقارير — الصفحات تتعرض في العارض والتنزيل من جواه،
       بدل ما الزر ينزّل الملف على طول. بلا opts: reports-pdf هو اللي بيبني بياناته من الحالة
       (roundReportData)؛ شكل الشاشة ({round, rows, unreachable, c}) مش شكل roundReport. */
    if (root.KTMeetingsUI && root.KTMeetingsUI.showPdfPreview) {
      try { return root.KTMeetingsUI.showPdfPreview('تقرير جولة افتقاد — ' + (r.name || ''), () => root.KTReportsPDF.roundReport(r.id)); }
      catch (e) { console.error(e); toast('تعذّر تجهيز التقرير'); return; }
    }
    /* لو العارض مش متحمّل لأي سبب: مسار التنزيل القديم بدل ما الزر يبقى ميّت */
    try {
      const out = root.KTReportsPDF.roundReport(r.id);
      const url = URL.createObjectURL(out.blob), a = document.createElement('a');
      a.href = url; a.download = out.name; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      toast('اتجهّز التقرير');
    } catch (e) { console.error(e); toast('تعذّر تجهيز التقرير'); }
  }

  /* ---------- شاشة الخادم: جولتي ---------- */
  function servantRow(it) {
    const openR = isOpenRound(roundOf(it.roundId));
    const chips = ['visited', 'unreachable', 'pending'].map(st =>
      '<button type="button" class="rd-c' + (it.status === st ? ' on ' + st : '') + '" data-rd-mark="' + esc(it.id) + '" data-rd-val="' + st + '"' + (openR ? '' : ' disabled') + '>' + ST[st] + '</button>').join('');
    const meths = METHODS.map(m => '<button type="button" class="rd-c sm' + (it.method === m[0] ? ' on' : '') + '" data-rd-meth="' + esc(it.id) + '" data-rd-val="' + m[0] + '"' + (openR ? '' : ' disabled') + '>' + m[1] + '</button>').join('');
    const needCls = need[it.id] ? ' need' : '';
    const reason = it.status === 'unreachable'
      ? '<select class="rd-reason" data-rd-reason="' + esc(it.id) + '"' + (openR ? '' : ' disabled') + '>' + '<option value="">السبب…</option>' + REASONS.map(x => '<option value="' + x[0] + '"' + (it.reason === x[0] ? ' selected' : '') + '>' + x[1] + '</option>').join('') + '</select>'
      : '';
    const wa = it.phone && it.status !== 'visited' && openR ? '<button type="button" class="mini-btn" data-rd-wa="' + esc(it.id) + '">واتساب برسالة</button>' : '';
    return '<div class="rd-row' + (it.status === 'visited' ? ' done' : it.status === 'unreachable' ? ' un' : '') + '">' +
      '<div class="rd-who"><b>' + esc(it.studentName) + '</b><small>' + esc(it.grade || '') + (it.phone ? ' · <span dir="ltr">' + esc(it.phone) + '</span>' : '') + '</small></div>' +
      '<div class="rd-set"><div class="rd-chips">' + chips + '</div><div class="rd-chips' + needCls + '">' + meths + '</div>' + reason + wa + '</div>' +
      '<div class="rd-note"><input data-rd-note="' + esc(it.id) + '" maxlength="300" value="' + esc(it.note || '') + '" placeholder="ملاحظة (اختياري)"' + (openR ? '' : ' disabled') + '></div></div>';
  }

  function servantScreen() {
    const mine = items().filter(i => i.servantId === mySid());
    if (!mine.length) return '<div class="empty-hint">لسه مفيش جولة متوزّعة عليك. أول ما أمين الخدمة يوزّعك هتيجيلك رسالة هنا وفي الجرس.</div>';
    const openRounds = rounds().filter(r => isOpenRound(r) && mine.some(i => i.roundId === r.id));
    const closed = rounds().filter(r => !isOpenRound(r) && mine.some(i => i.roundId === r.id));
    const block = r => {
      const its = mine.filter(i => i.roundId === r.id);
      const c = counts(r.id);
      const done = its.filter(i => i.status !== 'pending').length;
      const left = daysLeft(r.to);
      return '<section class="panel rd-my"><div class="rd-my-top"><div><h3>' + esc(r.name) + '</h3><p>بتنتهي ' + fmtDate(r.to) +
        (left == null ? '' : left >= 0 ? ' · فاضل ' + left + ' يوم' : ' · المدة خلصت') + '</p></div>' +
        '<div class="rd-prog"><b>' + done + '/' + its.length + '</b><span>خلصت</span></div></div>' +
        '<div class="rd-bar-line"><i style="width:' + (its.length ? Math.round(done / its.length * 100) : 0) + '%"></i></div>' +
        '<p class="muted small">المخدومين بتوعك ' + its.length + ' · تم ' + its.filter(i => i.status === 'visited').length + ' · تعذر ' + its.filter(i => i.status === 'unreachable').length + ' · لسه ' + its.filter(i => i.status === 'pending').length + '</p>' +
        its.slice().sort((a, b) => (a.status === 'pending' ? 0 : 1) - (b.status === 'pending' ? 0 : 1) || String(a.studentName).localeCompare(String(b.studentName), 'ar'))
          .map(servantRow).join('') + '</section>';
    };
    const closedBlock = closed.length ? '<section class="panel"><div class="section-heading"><div><h3>جولات خلصت</h3><p>للعلم — ما ينفعش تتعدّل.</p></div></div>' +
      closed.map(r => { const c = counts(r.id), its = mine.filter(i => i.roundId === r.id); return '<div class="rd-closed"><b>' + esc(r.name) + '</b><small>' + fmtDate(r.from) + ' ← ' + fmtDate(r.to) + ' · عليك ' + its.length + ' · تم ' + c.visited + ' · تعذر ' + c.unreachable + '</small></div>'; }).join('') + '</section>' : '';
    return '<div class="rd-servant-note">الجولة دي مسؤوليتك: علّم كل مخدوم <b>تم</b> أو <b>تعذر</b> أو <b>لسه</b>، واختار الطريقة. اللي بتعلّمه بيتسجل في سجل الافتقاد تلقائيًا.</div>' +
      openRounds.map(block).join('') + closedBlock;
  }

  async function whatsapp(it) {
    const s = (S().students || []).find(x => x.id === it.studentId) || { name: it.studentName, grade: it.grade, education: it.education };
    const C = root.KTContacts;
    let text = '', url = '';
    try {
      const tpl = (S().settings && S().settings.followupTemplate) || (root.KTFollowup && root.KTFollowup.DEFAULT_TPL) || '';
      text = C ? C.renderMessage(tpl, s).text : tpl;
      url = C ? C.waUrl(it.phone, text) : '';
    } catch (_) { text = ''; url = ''; }
    if (!url) url = 'https://wa.me/' + String(it.phone || '').replace(/\D/g, '') + (text ? '?text=' + encodeURIComponent(text) : '');
    const a = document.createElement('a'); a.href = url; a.target = '_blank'; a.rel = 'noopener'; document.body.appendChild(a); a.click(); a.remove();
    /* الإرسال من قالب = واتساب: الطريقة بتتسجل لوحدها من غير ما الخادم يختارها */
    await markItem(it.id, { method: 'whatsapp' });
  }

  /* ---------- الرسم والتنقّل ---------- */
  function tabsBar() {
    const t = [['list', 'الجولات'], ['assign', 'التوزيع'], ['report', 'التقرير']];
    return '<div class="tabs rd-tabs" role="tablist">' + t.map(x => '<button class="tab' + (tab === x[0] ? ' active' : '') + '" data-rd-tab="' + x[0] + '" role="tab">' + x[1] + '</button>').join('') + '</div>';
  }

  function render() {
    const host = $('rdBody'); if (!host) return;
    wire();
    const admin = R().isAdmin && R().isAdmin();
    const servant = R().isServant && R().isServant();
    const sub = $('rdSub');
    if (!admin && !servant) { host.innerHTML = '<div class="empty-hint">جولات الافتقاد لأمين الخدمة والخدام.</div>'; return; }
    if (!admin) {
      if (sub) sub.textContent = 'المخدومين اللي أمين الخدمة وزّعهم عليك، وكل واحد بحالته.';
      host.innerHTML = servantScreen();
      tick();
      return;
    }
    if (sub) sub.textContent = 'جولة باسم ومدة، المخدومين متوزعين على الخدام، وكل خادم بيعلّم اللي افتقده. في الآخر تقرير كامل بالجولة.';
    if (!sel || !roundOf(sel)) { const first = rounds().find(isOpenRound) || rounds()[0]; sel = first ? first.id : ''; }
    const r = roundOf(sel);
    let body = '';
    if (tab === 'assign') body = assignScreen(r);
    else if (tab === 'report') body = reportScreen(r);
    else body = (newRoundForm() + '<section class="panel"><div class="section-heading"><div><h3>الجولات</h3><p>' + rounds().length + ' جولة</p></div></div>' +
      (rounds().length ? rounds().map(roundCard).join('') : '<div class="empty-hint">لسه مفيش جولات. اعمل جولة جديدة من فوق.</div>') + '</section>');
    host.innerHTML = tabsBar() + body;
    tick();
  }

  /* التذكير قبل النهاية بـ24 ساعة: مرة واحدة في الجلسة، والسيرفر بيمنع التكرار */
  let reminded = false;
  async function tick() {
    if (reminded || !root.KTDB || !R().get || !R().get()) return;
    const soon = rounds().filter(r => isOpenRound(r) && r.to && daysLeft(r.to) <= 1 && daysLeft(r.to) >= 0);
    if (!soon.length) return;
    reminded = true;
    for (const r of soon) {
      try { await root.KTDB.rpc('kt_round_notify', { p_round_id: r.id, p_mode: 'remind' }); } catch (e) { /* السيرفر بيرفض التكرار بهدوء */ }
    }
  }

  /* ---------- حذف جولة: نيّة صريحة، حفظ واحد ---------- */
  async function deleteRound(id) {
    const r = roundOf(id); if (!r) return;
    if (!canManage()) { toast('حذف الجولة لأمين الخدمة بس'); return; }
    const its = itemsOf(id);
    const msg = 'حذف «' + r.name + '» و' + its.length + ' بند معاها؟ ما ينفعش الرجوع.';
    let okAsk = false;
    try {
      okAsk = root.askDialog
        ? await root.askDialog({ title: 'حذف الجولة', message: msg, okText: 'احذف', hideCancel: false, danger: true })
        : root.confirm(msg);
    } catch (_) { okAsk = false; }
    if (!okAsk) return;
    const st = S();
    try {
      if (root.KTData && root.KTData.markDelete) {
        root.KTData.markDelete('roundItems', its.map(i => i.id));
        root.KTData.markDelete('rounds', [id]);
      }
    } catch (_) { }
    st.roundItems = (st.roundItems || []).filter(i => i.roundId !== id);
    st.rounds = (st.rounds || []).filter(x => x.id !== id);
    if (sel === id) { sel = ''; tab = 'list'; }
    if (focusRoundId === id) focusRoundId = '';
    if (!await persist()) { toast('تعذر حذف الجولة — جرّب تاني'); render(); return; }
    toast('اتحذفت الجولة');
    render();
  }

  /* ---------- حفظ التوزيع كله مرة واحدة ---------- */
  async function saveAssignments() {
    const r = roundOf(sel);
    if (!isOpenRound(r)) { toast('الجولة مقفولة'); return; }
    let n = 0;
    document.querySelectorAll('[data-rd-unit-sv]').forEach(el => {
      const sid = el.value; if (!sid) return;
      const u = units().find(x => x.key === el.dataset.rdUnitSv); if (!u) return;
      const sv = servants().find(x => x.id === sid); if (!sv) return;
      n += addItems(r.id, u.students, sv);
    });
    document.querySelectorAll('[data-rd-move]').forEach(el => {
      const sid = el.value; if (!sid) return;
      const it = items().find(x => x.id === el.dataset.rdMove); if (!it) return;
      if (it.servantId === sid) return;
      const sv = servants().find(x => x.id === sid); if (!sv) return;
      it.servantId = sv.id; it.servantName = sv.name || ''; n++;
    });
    if (!n) { toast('مفيش تغيير جديد يتسجّل'); return; }
    if (!await persist()) {
      toast(busyRefused ? 'جارٍ الحفظ — استنى ثانية، الحفظ اللي شغال هيكمّل' : 'تعذر حفظ التوزيع — جرّب تاني');
      return;
    }
    /* التوزيع ده قرار صريح من أمين الخدمة بيكلّف مخدومين حقيقيين: بيبعت إشعار البدء
       زي «توزيع بالتساوي»، وبعد الحفظ الناجح بس. */
    await notifyStart(r.id);
    toast('اتحفظ التوزيع: ' + n + ' تغيير');
    render();
  }

  /* ---------- من الإشعار: الخادم يشوف بنوده بس ---------- */
  let focusRoundId = '';
  function focus(roundId) {
    focusRoundId = roundId || '';
    try { if (root.go) root.go('outreach'); } catch (_) { }
    try { const t = document.querySelector('#outTabs [data-otab="send"]'); if (t) t.click(); } catch (_) { }
    try { if (root.KTOutreachUI && root.KTOutreachUI.render) root.KTOutreachUI.render(); } catch (_) { }
  }
  function focusRound() { return focusRoundId; }
  function clearFocus() { focusRoundId = ''; }

  function markFromOutreach(studentId, method, outreachId) {
    const open = (S().rounds || []).filter(isOpenRound);
    if (!open.length) return null;
    const cands = items().filter(i => i.studentId === studentId && i.status === 'pending' && open.some(r => r.id === i.roundId));
    if (!cands.length) return null;
    const it = cands.find(i => i.roundId === focusRoundId) || cands[0];
    it.status = 'visited';
    it.method = method || 'whatsapp';
    it.at = new Date().toISOString();
    it.by = mySid() || it.by || '';
    it.byName = me().name || it.byName || '';
    if (outreachId) it.outreachId = outreachId;
    return it;
  }

  function wire() {
    const host = $('rdBody'); if (!host || host.dataset.wired) return;
    host.dataset.wired = '1';
    host.addEventListener('click', async e => {
      const t = e.target.closest('[data-rd-tab],[data-rd-open],[data-rd-close],[data-rd-delete],[data-rd-create],#rdSaveAssign,[data-rd-fill],[data-rd-even],[data-rd-mark],[data-rd-meth],[data-rd-wa],[data-rd-pdf],[data-rd-student],#rdCreate,#rdEvenGo,#rdPdf');
      if (!t) return;
      if (t.dataset.rdTab) { tab = t.dataset.rdTab; render(); return; }
      if (t.id === 'rdCreate') { await createRound(); return; }
      if (t.id === 'rdPdf') { pdf(roundOf(sel)); return; }
      if (t.id === 'rdEvenGo') { await evenSplit(); return; }
      if (t.dataset.rdOpen) { sel = t.dataset.rdOpen; if (t.dataset.rdTab) tab = t.dataset.rdTab; render(); return; }
      if (t.dataset.rdClose) { await closeRound(t.dataset.rdClose); return; }
      if (t.dataset.rdDelete) { await deleteRound(t.dataset.rdDelete); return; }
      if (t.id === 'rdSaveAssign') { await saveAssignments(); return; }
      if (t.dataset.rdStudent) { if (root.KTLink) root.KTLink.openStudent(t.dataset.rdStudent); return; }
      if (t.dataset.rdFill) { await fillUnit(t.dataset.rdFill); return; }
      if (t.dataset.rdMark) { await markItem(t.dataset.rdMark, { status: t.dataset.rdVal }); return; }
      if (t.dataset.rdMeth) {
        const id = t.dataset.rdMeth, it = items().find(x => x.id === id);
        if (!it) return;
        if (need[id]) { const st = need[id]; delete need[id]; await markItem(id, { method: t.dataset.rdVal, status: st }); return; }
        if (it.status === 'visited' || it.status === 'unreachable') await markItem(id, { method: t.dataset.rdVal });
        else { /* الطريقة لوحدها من غير حالة: تتحفظ على البند من غير ما تعلّمه */ it.method = t.dataset.rdVal; const ok = await persist(); if (!ok) it.method = ''; render(); }
        return;
      }
      if (t.dataset.rdWa) { const it = items().find(x => x.id === t.dataset.rdWa); if (it) await whatsapp(it); return; }
    });
    host.addEventListener('change', async e => {
      const el = e.target;
      if (el.dataset.rdNote) { await markItem(el.dataset.rdNote, { note: String(el.value || '').slice(0, 300) }); return; }
      if (el.dataset.rdReason) { await markItem(el.dataset.rdReason, { reason: el.value, status: 'unreachable' }); return; }
      if (el.dataset.rdMove) { await moveItem(el.dataset.rdMove, el.value); return; }
      if (el.dataset.rdUnitSv) { /* الاختيار نفسه مش بيتحفظ: «وزّع الوحدة» هي اللي بتكتب */ }
    });
  }

  function open(id) { if (id) { sel = id; tab = R().isAdmin && R().isAdmin() ? 'report' : 'list'; } render(); }

  root.KTRoundsUI = { render, refresh: render, open, tick, reportData, counts, units, _mark: markItem, _closeRound: closeRound, fillUnit, focus, focusRound, clearFocus, markFromOutreach, deleteRound, saveAssignments, fromMeeting, absenteesOf, planUnits };
  const onReady = () => setTimeout(() => { wire(); render(); }, 400);
  root.addEventListener('kt:ready', onReady);
  if (window.__ktAppReady) onReady();   /* اتحمّل بعد ما التطبيق بقى جاهز */
})(window);
