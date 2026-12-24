/* خدمة ثانوي — شاشة ترقية السنة (promotion-ui.js)
   شاشة واحدة: معاينة بأسماء، أسباب الرفض ظاهرة، تنفيذ واحد على السيرفر (kt_promote)،
   وبعد التنفيذ تنبيه بالتوزيعة اللي بقت ناقصة. الشاشة مابتكتبش صفوف بنفسها:
   التنفيذ كله جوه ترانزاكشن السيرفر، والشاشة بتقرا النتيجة اللي رجعت منه. */
(function (root) {
  const P = root.KTPromotion;
  const $ = id => document.getElementById(id);
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const state = { year: '', reason: '', plan: null, base: null, unticked: new Set(), revs: null, busy: false, lastRun: null, undoBusy: false, loadedFor: null, frozen: null, backupAt: null };

  const db = () => (root.KTData && root.KTData.state) || {};
  const isAdmin = () => !!(root.KTRole && root.KTRole.isAdmin && root.KTRole.isAdmin());
  const pending = () => {
    try { const i = root.KTData && root.KTData.pendingInfo && root.KTData.pendingInfo(); return (i && i.count) || 0; } catch (_) { return 0; }
  };
  const online = () => (typeof navigator === 'undefined' ? true : navigator.onLine !== false);
  const toast = m => { try { root.toast(m); } catch (_) { } };
  const refreshAll = () => { try { root.refreshAll(); } catch (_) { } };

  function defaultYear() {
    const t = new Date();
    /* الترقية بتحصل بداية السنة الميلادية الجديدة: بعد ١ سبتمبر بنقترح السنة الجاية */
    return String(t.getMonth() >= 8 ? t.getFullYear() + 1 : t.getFullYear());
  }

  /* نفس شرط السيرفر بالحرف: السنة مقفولة بس لو الترقية مسجّلة **ولسه ما اترجعتش**.
     قبل كده كان مجرد وجود السجل بيقفل السنة، فالتراجع كان بيشتغل على السيرفر
     والزر يفضل مقفول في الشاشة. */
  function alreadyRun(year) { return P.yearBlocked(db(), year); }

  async function loadRevs() {
    try { const rows = await root.KTDB.rpc('kt_student_revs'); const map = {}; (rows || []).forEach(r => { if (r && r.id) map[r.id] = r.rev; }); return map; }
    /* فشل القراءة معناه مفيش أرقام إصدارات — والشاشة مش هتنفّذ من غيرهم */
    catch (e) { return null; }
  }

  /* أرقام الإصدارات بتتجاب أول ما الشاشة تتفتح: من غيرها الشاشة بتقول إنها مش قادرة
     تقراها، ومابتسمحش بالتنفيذ. null = لسه ماجابتش، {} = فشلت القراءة. */
  function ensureRevs() {
    if (state.revs !== null || state.loadingRevs) return;
    state.loadingRevs = true;
    loadRevs().then(map => { state.revs = map || {}; state.loadingRevs = false; render(); },
                      () => { state.revs = {}; state.loadingRevs = false; render(); });
  }

  /* كتابة سجل الترقية في settings المحلية — مصدر الشاشة الفوري بعد التنفيذ أو التراجع. */
  function rememberRun(rec) {
    try {
      const s = root.KTData && root.KTData.state && root.KTData.state.settings;
      if (s && rec && rec.year) s['promotionRun:' + rec.year] = rec;
    } catch (_) { }
  }

  async function build() {
    state.base = P.plan(db(), { year: state.year });
    pruneTicks();
    state.plan = P.withTicks(state.base, state.unticked);
    state.revs = await loadRevs();
    state.loadedFor = state.year;
  }

  /* الشيل متعلّق بالكود: مخدوم اتشال من القايمة (اتخرج أو بقى غير نشط) ما يفضلش
     معلّم كإنه متشال، ومخدوم جديد يدخل معلم زي الباقي. */
  function pruneTicks() {
    const live = new Set(((state.base && state.base.moves) || []).concat((state.base && state.base.graduating) || []).map(m => String(m.id)));
    Array.from(state.unticked).forEach(id => { if (!live.has(String(id))) state.unticked.delete(id); });
  }

  /* لمسة واحدة بتشيل أو بترجّع، والأرقام والقوايم بتتحدّث في نفس اللحظة */
  function toggleTick(id, on) {
    const key = String(id || '');
    if (!key) return;
    if (on) state.unticked.delete(key); else state.unticked.add(key);
    render(true);
  }

  function revsMissing() { return !P.revsComplete(state.plan, state.revs); }

  function preflightList() {
    const stops = P.preflight({
      admin: isAdmin(), year: state.year, plan: state.plan,
      pending: pending(), online: online(), alreadyRun: alreadyRun(state.year),
    });
    /* أرقام الإصدارات إلزامية: من غيرها حارس الطابور القديم بيبقى مفيش */
    if (revsMissing()) stops.push('مش قادر أقرا أرقام إصدارات المخدومين من السيرفر — الترقية محتاجة مراجعة كاملة قبل التنفيذ');
    return stops;
  }

  /* صف مخدوم واحد: المربع نفسه هو اللي بيتلمس، والاسم كله علامة عليه — هدف لمس
     كبير على الموبايل بدل مربع ١٦ بكسل. */
  function tickRow(m, toLabel, cls) {
    const on = !state.unticked.has(String(m.id));
    return '<label class="promo-tick' + (on ? '' : ' off') + '">' +
      '<input type="checkbox" data-tick="' + esc(m.id) + '"' + (on ? ' checked' : '') + ' aria-label="' + esc(m.name) + '">' +
      '<span class="promo-tick-name">' + esc(m.name) + '</span>' +
      '<span class="chip ' + (cls || '') + '">' + esc(toLabel) + '</span>' +
      '</label>';
  }

  function names(list, cls) {
    return list.map(x => '<span class="chip ' + (cls || '') + '">' + esc(x.name) + (x.why ? ' — ' + esc(x.why) : '') + '</span>').join(' ');
  }

  function render(keepScroll) {
    const host = $('promotionRoot');
    if (!host) return;
    /* التحديد بيعيد رسم الشاشة، فبنرجّع مكان التمرير زي ما كان — على الموبايل
       إعادة الرسم من غير ده بترجّع الأمين لأول الصفحة مع كل لمسة. */
    const sy = keepScroll ? (root.pageYOffset || 0) : 0;
    if (!isAdmin()) { host.innerHTML = '<div class="panel empty-hint">ترقية السنة لأمين الخدمة بس.</div>'; return; }
    if (!state.year) state.year = defaultYear();
    ensureRevs();
    state.base = P.plan(db(), { year: state.year });
    pruneTicks();
    const p = P.withTicks(state.base, state.unticked);
    state.plan = p;
    state.frozen = P.freeze(state.plan, state.revs, state.year);
    const stops = preflightList();
    const gaps = P.servantGaps(db(), p);
    const rounds = P.openRounds(db());
    /* الاسم هنا «rec» مقصود: «run» اسم دالة التنفيذ، ولو استخدمت نفس الاسم هنا
       اللي بيتحط على الزر بيبقى السجل مش الدالة — والزر يبقى ميّت من غير أي خطأ. */
    const rec = state.lastRun || P.lastRunOf(db(), state.year);
    const undo = P.undoOf(db(), rec, Date.now());
    const total = p.moves.length + p.graduating.length;

    host.innerHTML = [
      '<div class="page-heading"><div><span class="eyebrow">مرة واحدة في السنة</span><h2>ترقية السنة</h2></div></div>',
      '<div class="panel data-panel">',
      '  <p class="dh-line">الترقية بتنفّذ مرة واحدة على السيرفر في ترانزاكشن واحد. لو حاجة اتغيّرت بعد المعاينة، الدفعة كلها بتترفض وباسم اللي اتغيّر.</p>',
      '  <div class="btn-row">',
      '    <label class="dh-line">سنة الترقية <input id="promoYear" inputmode="numeric" maxlength="4" value="' + esc(state.year) + '" style="width:6rem"></label>',
      '  </div>',
      '  <label class="dh-line" style="display:block;margin-top:8px">سبب الترقية (بيسجّل في سجل الترقية)<input id="promoReason" value="' + esc(state.reason) + '" style="width:100%"></label>',
      '</div>',

      stops.length ? '<div class="panel data-panel" id="promoStops"><h3>قبل ما تنفّذ</h3><ul>' + stops.map(s => '<li>' + esc(s) + '</li>').join('') + '</ul></div>' : '',

      '<h3 class="group-title">المعاينة</h3>',
      '<div class="panel data-panel">',
      '  <p class="dh-line" id="promoCounts"><strong>' + total + '</strong> في الدفعة — <strong>' + p.moves.length + '</strong> بيتنقلوا، <strong>' + p.graduating.length + '</strong> بيتخرجوا، <strong>' + p.excluded.length + '</strong> مستثنى' + (p.unticked ? ' (منهم <strong>' + p.unticked + '</strong> شلتهم بنفسك)' : '') + '.</p>',
      '  <p class="dh-line">كل الأسماء متعلمة. شيل علامة أي حد مش عايزه يتحرك — اللي تشيله بيتحوّل باسمه تحت «المستثنيين»، والأرقام بتتحدّث في نفس اللحظة.</p>',
      state.frozen ? '  <p class="dh-line">هيتنفّذ بالظبط القايمة دي (' + (state.frozen.moves.length + state.frozen.graduating.length) + ' اسم) بأرقام إصداراتها وقت المعاينة — أي إضافة بعد كده مش هتدخل، وأي تعديل على حد فيها بيرفض الدفعة.</p>' : '',
      '  <p class="dh-line">خارج القوايم خالص: ' + p.hidden.inactive + ' غير نشط، ' + p.hidden.graduated + ' متخرج بالفعل — ما بيتنقلوش وما بيتفعّلوش تلقائيًا.</p>',
      p.issues.length ? '  <p class="dh-line">صفوف فيها مسافات زيادة اتصلّحت في الحساب: ' + p.issues.map(i => esc(i.name) + ' (' + esc(i.raw) + ')').join('، ') + '</p>' : '',
      '</div>',

      '<div class="panel data-panel"><h3>اللي بيتنقل (' + p.moves.length + ')</h3>',
      p.moves.length ? '<div class="promo-list">' + p.moves.map(m => tickRow(m, m.from + ' ← ' + m.to, '')).join('') + '</div>' : '<p class="dh-line">مفيش حد بيتنقل.</p>',
      '</div>',

      '<div class="panel data-panel"><h3>اللي بيتخرج (' + p.graduating.length + ')</h3>',
      p.graduating.length ? '<div class="promo-list">' + p.graduating.map(m => tickRow(m, 'متخرج — كان ' + m.from, 'green')).join('') + '</div>' : '<p class="dh-line">مفيش حد بيتخرج.</p>',
      '</div>',

      '<div class="panel data-panel"><h3 id="promoExcludedTitle">المستثنيين (' + p.excluded.length + ')</h3>',
      p.excluded.length ? '<div class="promo-list">' + p.excluded.map(x => x.manual
        ? tickRow(x, P.MANUAL_WHY, 'orange')
        : '<div class="dh-line"><span class="chip orange">' + esc(x.name) + ' — ' + esc(x.why) + '</span></div>').join('') + '</div>'
        : '<p class="dh-line">مفيش مستثنيين.</p>',
      p.unticked ? '<p class="dh-line">شلتهم بنفسك (' + p.unticked + '): ' + p.untickedNames.map(esc).join('، ') + ' — دوس على الاسم لو رجعت في كلامك.</p>' : '',
      '</div>',

      '<div class="panel data-panel"><h3>الخدام والتوزيعة</h3>',
      '  <p class="dh-line">الخدام مابيتحركوش مع الدفعة. بعد الترقية الفصول دي هتبقى بلا خادم متخصّص في الاجتماعات اللي لسه مابدأتش، ويعيد التوزيعة بنفسه:</p>',
      gaps.length ? '<div>' + gaps.map(g => '<div class="dh-line">' + esc(g.meetingName) + ' <span class="chip orange">' + esc(g.grade) + ' — ' + g.students + ' مخدوم بلا خادم</span></div>').join('') + '</div>' : '<p class="dh-line">كل الفصول اللي فيها مخدومين ليها خادم في الاجتماعات الجاية.</p>',
      '</div>',

      '<div class="panel data-panel"><h3>الجولات المفتوحة</h3>',
      rounds.length ? '<p class="dh-line">' + rounds.length + ' جولة مفتوحة — الترقية بتعدي، وبنود الجولات بتحتفظ بالصف اللي اتكتبت بيه: ' + rounds.map(r => esc(r.name) + ' (' + r.items + ' بند)').join('، ') + '</p>' : '<p class="dh-line">مفيش جولات مفتوحة.</p>',
      '</div>',

      '<div class="panel data-panel"><h3>الكارنيهات والـQR</h3>',
      '  <p class="dh-line">الترقية بتغيّر بيانات المخدوم بس. الكارنيه المطبوع ممكن يفضل عليه الصف القديم، والـQR ما بيتغيّرش — مفيش إعادة طباعة ولا تجديد توكن.</p>',
      '</div>',

      '<div class="panel data-panel"><h3>التراجع</h3>',
      '  <p class="dh-line">التراجع متاح لحد أول اجتماع أو جولة تبدأ بعد الترقية، وبحد أقصى ' + P.UNDO_DAYS + ' يوم — أيهما أقرب. بيرجّع نفس القيم اللي الترقية سجّلتها قبل التنفيذ.</p>',
      rec ? '  <p class="dh-line">ترقية ' + esc(rec.year || state.year) + ' اتنفّذت ' + esc(String(rec.at || '').slice(0, 16).replace('T', ' ')) + (undo && undo.allowed ? ' — التراجع متاح لحد ' + esc(String(undo.until).slice(0, 10).replace(/-/g, '/')) : (undo && undo.undone ? '' : (undo ? ' — ' + esc(undo.reason) : ''))) + '</p>' : '',
      (undo && undo.undone) ? '  <p class="dh-line">اترجعت يوم ' + esc(String(undo.undoneAt).slice(0, 16).replace('T', ' ')) + ' — الترقية دي مقفولة، ولو محتاج ترقية السنة دي تاني ابدأ ترقية جديدة.</p>' : '',
      (rec && undo && undo.allowed) ? '  <div class="btn-row"><button class="secondary-btn" id="promoUndoBtn"' + (state.undoBusy ? ' disabled' : '') + '>تراجع عن الترقية</button></div>' : '',
      '</div>',

      state.lastRun ? resultHtml(state.lastRun) : '',

      '<div class="btn-row"><button class="primary-btn" id="promoRunBtn"' + (stops.length || state.busy ? ' disabled' : '') + '>تنفيذ الترقية</button></div>',
    ].join('\n');

    $('promoYear').oninput = e => { state.year = String(e.target.value || '').trim(); state.plan = P.plan(db(), { year: state.year }); render(); };
    $('promoReason').oninput = e => { state.reason = String(e.target.value || ''); };
    Array.prototype.forEach.call(host.querySelectorAll('input[data-tick]'), box => {
      box.onchange = e => toggleTick(e.target.getAttribute('data-tick'), !!e.target.checked);
    });
    if (keepScroll && root.scrollTo) root.scrollTo(0, sy);
    const runBtn = $('promoRunBtn');
    if (runBtn) runBtn.onclick = run;
    const undoBtn = $('promoUndoBtn');
    if (undoBtn) undoBtn.onclick = undoRun;
  }

  function resultHtml(run) {
    const moved = (run.movedNames || []).join('، ');
    const grad = (run.graduatedNames || []).join('، ');
    return '<div class="panel data-panel" id="promoResult"><h3>اتنفّذت — ' + esc(run.year) + '</h3>' +
      '<p class="dh-line">المنفّذ: ' + esc(run.actor || '—') + ' · ' + esc(String(run.at || '').slice(0, 16).replace('T', ' ')) + '</p>' +
      '<p class="dh-line">اتنقل ' + (run.moved || 0) + (moved ? ': ' + esc(moved) : '') + '</p>' +
      '<p class="dh-line">اتخرج ' + (run.graduated || 0) + (grad ? ': ' + esc(grad) : '') + '</p>' +
      '<p class="dh-line">راجع التوزيعة: الفصول اللي بقت بلا خادم ظاهرة فوق.</p></div>';
  }

  async function run() {
    if (state.busy) return;
    const stops = preflightList();
    if (stops.length) { toast(stops[0]); return; }
    /* رمز المدير: نفس بوابة باقي العمليات الحساسة. التحقق النهائي على السيرفر. */
    if (root.KTManager && root.KTManager.isConfigured && root.KTManager.isConfigured()) {
      const fz = state.frozen || { moves: [], graduating: [] };
      const ok = await root.KTManager.prompt({ title: 'رمز المدير مطلوب — ترقية ' + state.year, message: 'الترقية بتغيّر صف ' + fz.moves.length + ' مخدوم وبتخرّج ' + fz.graduating.length + ' — القايمة اللي شفتها بالظبط.', okText: 'تنفيذ', danger: true });
      if (!ok) return;
    }
    /* ممنوع إعادة البناء هنا: القايمة اللي هتتنفّذ هي اللي اتفرج عليها بالظبط */
    const frozen = state.frozen;
    if (!frozen) { toast('القايمة مش جاهزة — راجع المعاينة الأول'); return; }
    state.busy = true; render();
    try {
      /* نسخة أمان على الجهاز قبل الترانزاكشن — لو فشلت، الترقية مابتتمشيش */
      if (!root.KTBackup || typeof root.KTBackup.createSafetyBackup !== 'function') throw new Error('نسخة الأمان مش متاحة — الترقية مابتدأتش');
      const safety = await root.KTBackup.createSafetyBackup('before-promotion');
      if (!safety || !safety.createdAt) throw new Error('تعذر حفظ نسخة الأمان قبل الترقية — الترقية مابتدأتش');
      state.backupAt = safety.createdAt;
      /* الإصدارات اللي المعاينة شافتها بالظبط — مش إعادة قراءة وقت التنفيذ */
      const payload = frozen.moves.concat(frozen.graduating).map(m => ({ id: m.id, from: m.from, to: m.to, rev: m.rev }));
      const run = await root.KTDB.rpc('kt_promote', { p_year: frozen.year, p_moves: payload, p_excluded: frozen.excluded, p_reason: state.reason });
      state.lastRun = run || null;
      state.frozen = null;
      state.busy = false;
      try { if (root.KTData && root.KTData.reload) await root.KTData.reload(); } catch (_) { }
      /* بعد الـreload مش قبله: kt_pull ليه كاش ١.٥ ثانية وبيرجّع نسخة قبل التنفيذ، فلو كتبنا
         السجل المحلي قبل الـreload بيتدهس بسجل قديم (اترجع قبل كده) والتراجع يترفض غلط. */
      rememberRun(run);
      state.plan = P.plan(db(), { year: state.year });
      refreshAll(); render();
      toast('اتنفّذت ترقية ' + state.year);
    } catch (e) {
      state.busy = false; render();
      toast(String((e && e.message) || 'السيرفر رفض الترقية'));
    }
  }

  async function undoRun() {
    if (state.undoBusy) return;
    const rec = state.lastRun || P.lastRunOf(db(), state.year);
    /* السجل اللي في الإيد، مش نسخة settings: نفس سبب الكتابة بعد الـreload */
    const u = rec ? P.undoOf(db(), rec, Date.now()) : { allowed: false, reason: 'مفيش ترقية مسجّلة' };
    if (!u.allowed) { toast(u.reason); return; }
    if (root.KTManager && root.KTManager.isConfigured && root.KTManager.isConfigured()) {
      const ok = await root.KTManager.prompt({ title: 'رمز المدير مطلوب — تراجع عن ترقية ' + (rec.year || state.year), message: 'التراجع بيرجّع صف ' + (rec.moved || 0) + ' مخدوم وحالة ' + (rec.graduated || 0) + ' متخرج زي ما كانوا قبل الترقية.', okText: 'تراجع', danger: true });
      if (!ok) return;
    }
    state.undoBusy = true; render();
    try {
      const res = await root.KTDB.rpc('kt_unpromote', { p_year: rec.year || state.year, p_reason: state.reason || '' });
      state.lastRun = res || null;
      rememberRun(res);
      state.undoBusy = false;
      try { if (root.KTData && root.KTData.reload) await root.KTData.reload(); } catch (_) { }
      state.plan = P.plan(db(), { year: state.year });
      refreshAll(); render();
      toast('اترجعت ترقية ' + ((res && res.year) || state.year));
    } catch (e) {
      state.undoBusy = false; render();
      toast(String((e && e.message) || 'السيرفر رفض التراجع'));
    }
  }

  function init() { render(); }
  root.KTPromotionUI = { init, render, __state: state, build, run, undoRun };
})(typeof window !== 'undefined' ? window : globalThis);
