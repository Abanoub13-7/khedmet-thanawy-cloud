/* خدمة ثانوي — النسخة السحابية: حسابات الخدام ونشاطهم (team-ui.js) — لأمين الخدمة بس
 *
 * كارت «حسابات الخدام»: يربط حساب (إيميل اتعمل في Supabase ← Authentication ← Users) بخادم من قائمة الخدام.
 *   الخادم المربوط بس هو اللي يدخل ويستلم الإشعارات. أي حساب مش متربط مبيدخلش.
 * كارت «نشاط الخدام»: مين سجّل إيه في كل اجتماع (الاسم بيتختم من السيرفر، والخادم مقدرش يغيّره).
 */
(function (root) {
  'use strict';
  const $ = id => document.getElementById(id);
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const toast = m => { try { root.toast && root.toast(m); } catch (_) { /* تجاهل */ } };
  const st = () => root.KTData.state;
  const fmtDT = iso => { try { return new Date(iso).toLocaleString('ar-EG', { dateStyle: 'medium', timeStyle: 'short' }); } catch (_) { return ''; } };
  const errTxt = e => { const c = e && e.cause && e.cause.message; return (c && String(c)) || (e && e.message) || 'حصل خطأ.'; };
  let activityMeeting = '';

  function ensureCard(id, before) {
    let card = $(id);
    if (card) return card;
    const anchor = $(before) || $('settingsSecAnchor') || $('driveCard');
    if (!anchor) return null;
    card = document.createElement('div'); card.className = 'panel data-panel'; card.id = id;
    anchor.parentNode.insertBefore(card, anchor);
    return card;
  }

  /* ---------- حسابات الخدام ---------- */
  let roleRetries = 0;

  const nm = p => esc(p.name || p.email);
  /* اسم الخادم هو هوية الصف. السيرفر (kt_admin_list) بيرجّع الاسم من
     kt_profiles.servant_id ← kt_servants.data->>'name'، ولو الخادم اتشال بيرجع
     display_name اللي اتختم وقت الدعوة. يعني الاسم بييجي جاهز، مش محتاجين نخمّنه.
     الحالة الوحيدة اللي مفيش فيها اسم: حساب من غير خادم مربوط، أو خادمه اتشال من
     القائمة. ساعتها بنقول الحقيقة — ما بنخترعش اسم، وما بنسيبش الإيميل يقرا كأنه اسم. */
  const who = p => {
    const nmv = String((p && p.name) || '').trim();
    if (nmv) return { text: nmv, bound: true };
    return p && p.servantId
      ? { text: 'الخادم المربوط مش موجود في القائمة', bound: false }
      : { text: 'مفيش خادم مربوط', bound: false };
  };

  /* صف واحد مضغوط لكل حساب: الاسم والإيميل هوية الصف، والحالة شيب بيوصف حالة
     مش زرار، والأفعال مجموعة: فعل أساسي واحد (تعطيل/تفعيل) والباقي روابط خفيفة.
     كان خمس أزرار بنفس الوزن، و«حذف» فيهم زي «نشط» بالظبط.
     الدالة برّه renderAccounts عشان الفحص يشغّلها على صف واحد من غير DOM. */
  function accountRow(p, myUid) {
    const isAdmin = p.role === 'admin';
    const off = p.active === false;
    const mine = String(p.userId) === String(myUid);
    /* كتالوج الحسابات جاي من kt_admin_list؛ الصلاحية بقت جاية مع الصف (0018)،
       ولو السيرفر لسه ما رجّعهاش، ما بنقولش شيب دور خالص بدل ما نخمّن. */
    const hasCap = p && typeof p.canManageAccounts === 'boolean';
    /* شيب واحد للصف زي الأول: الحالة بتسبق الدور، والدور بيوصف أمين شغّال بس.
       الشكل بقى شيب حالة (نقطة + خلفية) مش زرار، والفحوص I233/I2380 بتقرا
       أول .chip في الصف — فماينفعش يتحول لاتنين. */
    const chipTxt = off ? 'موقوف'
      : isAdmin ? (hasCap ? (p.canManageAccounts ? 'مدير النظام' : 'أمين خدمة') : '')
      : 'نشط';
    const state = chipTxt ? '<span class="chip acct-state' + (off ? ' is-off' : isAdmin ? ' is-role' : ' is-on') + '"><i aria-hidden="true"></i>' + chipTxt + '</span>' : '';
    /* الاسم في نوافذ التأكيد يفضل الاسم الحقيقي (أو الإيميل لو مفيش اسم)، مش جملة
       «مفيش خادم مربوط» — الجملة دي مكانها الصف، مش وسط «هتحذف حساب …». */
    const nmTxt = nm(p);
    const link = (attr, txt, cls) => '<button type="button" class="acct-link' + (cls || '') + '" ' + attr + '="' + esc(p.userId) + '" data-nm="' + nmTxt + '">' + txt + '</button>';
    const del = mine ? '' : link('data-del', 'حذف', ' danger');
    let acts = '';
    if (isAdmin) acts = del ? '<span class="acct-links">' + del + '</span>' : '';
    else acts = (p.role === 'servant'
      ? '<button type="button" class="mini-btn acct-main" ' + (off ? 'data-enable' : 'data-disable') + '="' + esc(p.userId) + '" data-nm="' + nmTxt + '">' + (off ? 'تفعيل' : 'تعطيل') + '</button>'
      : '') +
      '<span class="acct-links">' +
      (p.role === 'servant' && !off ? link('data-resend', 'إعادة الدعوة') : '') +
      link('data-unlink', 'فصل') + del + '</span>';
    const w = who(p);
    return '<div class="acct-row' + (off ? ' is-off' : '') + '">' +
      '<div class="acct-who"><strong class="acct-name' + (w.bound ? '' : ' is-unbound') + '">' + esc(w.text) + '</strong>' +
      '<span class="acct-mail">' + esc(p.email) + '</span></div>' +
      (state ? '<div class="acct-side">' + state + '</div>' : '') +
      (acts ? '<div class="acct-acts">' + acts + '</div>' : '') +
      '</div>';
  }

  /* الحاوية الثابتة في index.html لازم تختفي، مش تفضل فاضية: كارت فاضي تحت عنوان
     «الخدام والحسابات» بيبان كقسم اتحمّل ومفيش فيه حسابات، وهو في الحقيقة ما اترسمش. */
  function dropShell() { const box = $('teamCard'); if (box && box.parentNode) box.parentNode.removeChild(box); }
  async function renderAccounts() {
    /* مش مخفي بالـCSS: الكارت ما بيتبنيش أصلًا لو الحساب مش حامل صلاحية إدارة الحسابات. */
    if (!root.KTRole) {
      /* الدور لسه ما اتحمّلش: ما نسيبش قشرة فاضية، ونحاول تاني كام مرة محدودة */
      dropShell();
      if (roleRetries < 6) { roleRetries++; setTimeout(() => { try { renderAll(); } catch (_) { } }, 400 * roleRetries); }
      return;
    }
    if (!root.KTRole.isAdmin()) { dropShell(); return; }
    const me = root.KTRole.get && root.KTRole.get();
    if (!me || me.canManageAccounts !== true) { dropShell(); return; }
    const card = ensureCard('teamCard', 'settingsSecAnchor'); if (!card) return;
    let myUid = '';
    try { const sess = await root.KTDB.session(); myUid = (sess && sess.user && sess.user.id) || ''; } catch (_) { myUid = ''; }
    let data = null, problem = '';
    if (root.KTRole.get() && root.KTRole.get().legacy) problem = 'شغّل باتش supabase-patch-1.1.0.sql في Supabase الأول عشان الحسابات والأدوار تشتغل.';
    else { try { data = await root.KTDB.adminList(); } catch (e) { problem = 'تعذر تحميل الحسابات: ' + errTxt(e); } }
    const servants = (st().servants || []).filter(s => s.active !== false).sort((a, b) => KTText.name(a).localeCompare(KTText.name(b), 'ar'));
    let linkedIds = new Set(), free = servants, unl = [];
    try {
      linkedIds = new Set(data ? data.profiles.map(p => p && p.servantId).filter(Boolean) : []);
      free = servants.filter(s => !linkedIds.has(s.id));
      unl = data ? data.unlinked.map(u => u && u.email).filter(Boolean) : [];
    } catch (e) { problem = problem || ('تعذر تجهيز قائمة الحسابات: ' + errTxt(e)); }
    let renderProblem = '';
    const rows = data ? (() => { try { return data.profiles.map(p => accountRow(p, myUid)).join(''); } catch (e) { renderProblem = 'تعذر عرض الحسابات: ' + errTxt(e); return ''; } })() : '';
    const picker = id => '<select id="' + id + '"><option value="">— اختار —</option>' +
      free.map(s => '<option value="' + esc(s.id) + '">' + esc(s.name) + '</option>').join('') + '</select>';
    card.innerHTML = '<div class="acct-head"><h3>حسابات الخدام</h3><span class="acct-head-actions"><button class="secondary-btn" id="newAdminBtn" type="button">إضافة أمين خدمة</button><button class="primary-btn" id="newAccToggle" type="button">إضافة حساب</button></span></div>' +
      (problem ? '<div class="pi-error">' + esc(problem) + '</div>' : '') +
      (renderProblem ? '<div class="pi-error">' + esc(renderProblem) + ' <button type="button" class="mini-btn" id="teamRetry">حاول تاني</button></div>' : '') +
      (data ? '<div class="acct-list">' + (rows || '<p class="muted small">لا توجد حسابات.</p>') + '</div>' +
        '<div class="acct-form" id="newAccForm" hidden>' +
          '<div class="form-grid"><label>الخادم' + picker('newAccServant') + '</label>' +
          '<label>الإيميل<input id="newAccEmail" type="email" dir="ltr" placeholder="name@example.com" autocomplete="off"></label></div>' +
          '<div class="btn-row"><button class="primary-btn" id="newAccBtn" type="button">إرسال دعوة</button>' +
          '<button class="secondary-btn" id="newAccCancel" type="button">إلغاء</button></div>' +
        '</div>' +
        '<div class="acct-form" id="linkForm" hidden>' +
          '<div class="form-grid"><label>إيميل الحساب<input id="teamEmail" type="email" dir="ltr" list="teamEmails" placeholder="name@example.com" autocomplete="off"></label>' +
          '<datalist id="teamEmails">' + unl.map(e => '<option value="' + esc(e) + '">').join('') + '</datalist>' +
          '<label>الخادم' + picker('teamServant') + '</label></div>' +
          '<div class="btn-row"><button class="primary-btn" id="teamLinkBtn" type="button">ربط الحساب</button>' +
          '<button class="secondary-btn" id="linkCancel" type="button">إلغاء</button></div>' +
        '</div>' +
        '<div class="acct-foot"><button class="text-btn" id="linkToggle" type="button">ربط حساب موجود</button></div>' : '');

    const retry = $('teamRetry');
    if (retry) retry.addEventListener('click', () => { try { renderAccounts(); } catch (_) { } });
    const open = (id, on) => { const f = $(id); if (f) f.hidden = !on; };
    const tg = $('newAccToggle');
    if (tg) tg.onclick = () => {
      const f = $('newAccForm'); const on = !!f && f.hidden;
      open('newAccForm', on); open('linkForm', false);
      if (on) { const s = $('newAccServant'); if (s) s.focus(); }
    };
    const lt = $('linkToggle');
    if (lt) lt.onclick = () => { const f = $('linkForm'); const on = !!f && f.hidden; open('linkForm', on); open('newAccForm', false); };
    const nc = $('newAccCancel'); if (nc) nc.onclick = () => open('newAccForm', false);
    const lc = $('linkCancel'); if (lc) lc.onclick = () => open('linkForm', false);

    const lb = $('teamLinkBtn');
    if (lb) lb.onclick = async () => {
      const email = $('teamEmail').value.trim(), sid = $('teamServant').value;
      if (!email || !sid) { toast('اكتب الإيميل واختار الخادم'); return; }
      lb.disabled = true;
      try { await root.KTDB.adminLink(email, sid); toast('اتربط الحساب'); } catch (e) { toast(errTxt(e)); }
      lb.disabled = false; renderAccounts();
    };
    const cb = $('newAccBtn');
    if (cb) cb.onclick = async () => {
      const sid = $('newAccServant').value, email = $('newAccEmail').value.trim();
      if (!sid) { toast('اختار الخادم الأول'); return; }
      if (!email) { toast('اكتب إيميل الخادم'); return; }
      const label = cb.textContent;
      cb.disabled = true; cb.textContent = 'بتبعت…';
      try { const r = await root.KTDB.adminInviteAccount(email, sid); toast('اتبعتت الدعوة على ' + (r.email || email)); }
      catch (e) { toast(errTxt(e)); }
      cb.disabled = false; cb.textContent = label;
      renderAccounts();
    };
    card.querySelectorAll('[data-disable]').forEach(b => b.onclick = async () => {
      const ok = root.askDialog ? await root.askDialog({ title: 'تعطيل الحساب', message: 'هيتقفل حساب «' + b.dataset.nm + '» ومش هيقدر يشوف أو يعدّل بيانات الخدمة. ترجّعه من لوحة Supabase لو احتجت.', okText: 'تعطيل', cancelText: 'إلغاء', danger: true }) : true;
      if (!ok) return;
      try { await root.KTDB.adminDisableAccount(b.dataset.disable); toast('اتعطّل الحساب'); } catch (e) { toast(errTxt(e)); }
      renderAccounts();
    });
    card.querySelectorAll('[data-enable]').forEach(b => b.onclick = async () => {
      const ok = root.askDialog ? await root.askDialog({ title: 'تفعيل الحساب', message: 'هيرجع حساب «' + b.dataset.nm + '» شغّال زي الأول. تقدر تدخل بيه تاني.', okText: 'تفعيل', cancelText: 'إلغاء' }) : true;
      if (!ok) return;
      try { await root.KTDB.adminEnableAccount(b.dataset.enable); toast('اتفعّل الحساب'); } catch (e) { toast(errTxt(e)); }
      renderAccounts();
    });
    card.querySelectorAll('[data-resend]').forEach(b => b.onclick = async () => {
      const ok = root.askDialog ? await root.askDialog({ title: 'إعادة إرسال الدعوة', message: 'هتتبعت دعوة جديدة على إيميل الحساب نفسه (مش إيميل تاني). بتشتغل للحساب اللي لسه ما دخلش ولا مرة — الحساب اللي اتفعّل بيقولك تستخدم «نسيت كلمة السر».', okText: 'ابعت الدعوة', cancelText: 'إلغاء' }) : true;
      if (!ok) return;
      const label = b.textContent;
      b.disabled = true; b.textContent = 'بتبعت…';
      try { const r = await root.KTDB.adminResendInvite(b.dataset.resend); toast('اتبعتت الدعوة على ' + (r.email || 'إيميل الحساب')); }
      catch (e) { toast(errTxt(e)); }
      b.disabled = false; b.textContent = label;
      renderAccounts();
    });
    card.querySelectorAll('[data-del]').forEach(b => b.onclick = async () => {
      const ok = root.askDialog ? await root.askDialog({
        title: 'حذف الحساب نهائيًا',
        message: 'هيتشال حساب دخول «' + b.dataset.nm + '» وصفه من قائمة الحسابات. الخادم نفسه وبياناته (الحضور، المتابعة، المخدومين) ما بيتأثروش — بس مش هيقدر يدخل تاني.',
        items: ['ده مش هينفع يترجع. لو محتاج توقفه مؤقتًا استخدم «تعطيل».', 'مفيش إيميل بيتبعت للحساب في الحذف.'],
        okText: 'احذف نهائيًا', cancelText: 'إلغاء', danger: true,
      }) : false;
      if (!ok) return;
      const label = b.textContent;
      b.disabled = true; b.textContent = 'بيتحذف…';
      try { await root.KTDB.adminRemoveAccount(b.dataset.del); toast('اتحذف الحساب'); }
      catch (e) { toast(errTxt(e)); }
      b.disabled = false; b.textContent = label;
      renderAccounts();
    });
    const na = $('newAdminBtn');
    if (na) na.onclick = async () => {
      const email = root.askForm ? await root.askForm({
        title: 'إضافة أمين خدمة',
        message: 'أمين الخدمة الجديد بيدير الخدمة كلها: المخدومين، الاجتماعات، الحضور، الامتحانات والنتايج، والكارنيهات والتقارير. بس حسابات الخدام وأمناء الخدمة مش بتظهر له أصلًا، ومش هيقدر يضيف أو يحذف حساب — إدارة الحسابات تفضل عليك. اكتب إيميله وهو بيحدد كلمة سره من لينك الدعوة.',
        fields: [{ name: 'email', label: 'إيميل الأمين', type: 'email', required: true, placeholder: 'name@example.com' }],
        okText: 'التالي',
      }) : null;
      if (!email || !email.email) return;
      const addr = String(email.email).trim();
      const sure = await root.askDialog({
        title: 'تأكيد: هيدخل أمين خدمة',
        message: '«' + addr + '» هيتعمله حساب أمين خدمة — بيدير الخدمة كلها، بس من غير ما يشوف حسابات الخدام أو يضيف أو يحذف أي حساب. اكتب الإيميل صح: الدعوة بتروح عليه، وهو اللي بيحدد كلمة سره.',
        items: ['أمين الخدمة يشوف ويعدّل بيانات الخدمة كلها (مخدومين، اجتماعات، حضور، امتحانات، كارنيهات).', 'حسابات الخدام وأمناء الخدمة تفضل عند مدير النظام بس.'],
        okText: 'ابعته الدعوة كأمين', cancelText: 'إلغاء', danger: true,
      });
      if (!sure) return;
      try { const r = await root.KTDB.adminCreateAdmin(addr); toast('اتبعتت دعوة أمين خدمة على ' + (r.email || addr)); }
      catch (e) { toast(errTxt(e)); }
      renderAccounts();
    };
    card.querySelectorAll('[data-unlink]').forEach(b => b.onclick = async () => {
      const ok = root.askDialog ? await root.askDialog({ title: 'فصل الحساب', message: 'هتفصل حساب «' + b.dataset.nm + '». مش هيقدر يدخل تاني لحد ما تربطه من جديد (تسجيلاته القديمة بتفضل).', okText: 'فصل', cancelText: 'إلغاء', danger: true }) : true;
      if (!ok) return;
      try { await root.KTDB.adminUnlink(b.dataset.unlink); toast('اتفصل الحساب'); } catch (e) { toast(errTxt(e)); }
      renderAccounts();
    });
  }

  /* ---------- نشاط الخدام ---------- */
  function renderActivity() {
    if (!root.KTRole || !root.KTRole.isAdmin()) return;
    const card = ensureCard('activityCard', 'settingsSecAnchor'); if (!card) return;
    const S = st();
    const withRec = new Set((S.attendance || []).filter(a => a.recordedBy).map(a => a.meetingId));
    const meetings = (S.meetings || []).filter(m => withRec.has(m.id)).sort((a, b) => b.date.localeCompare(a.date));
    if (!activityMeeting || !meetings.some(m => m.id === activityMeeting)) activityMeeting = meetings.length ? meetings[0].id : '';
    const recs = (S.attendance || []).filter(a => a.meetingId === activityMeeting && a.recordedBy);
    const by = new Map();
    recs.forEach(a => { const k = a.recordedBy; if (!by.has(k)) by.set(k, { name: k, present: 0, absent: 0, excused: 0, last: '' }); const x = by.get(k); x[a.status] = (x[a.status] || 0) + 1; if ((a.recordedAt || '') > x.last) x.last = a.recordedAt || ''; });
    const rows = [...by.values()].sort((a, b) => (b.last || '').localeCompare(a.last || '')).map(x => '<tr><td>' + esc(x.name) + '</td><td>' + x.present + '</td><td>' + x.absent + '</td><td>' + x.excused + '</td><td>' + esc(fmtDT(x.last)) + '</td></tr>').join('');
    card.innerHTML = '<div class="card-head"><div><h3>نشاط الخدام في الحضور</h3><p class="muted small">مين سجّل حضور مين.</p></div></div>' +
      (meetings.length ? '<label class="stack-label">الاجتماع<select id="activityMeeting">' + meetings.map(m => '<option value="' + esc(m.id) + '"' + (m.id === activityMeeting ? ' selected' : '') + '>' + esc(m.name + ' · ' + m.date) + '</option>').join('') + '</select></label>' +
        '<div style="overflow:auto"><table class="kv-table" style="width:100%"><thead><tr><th>الخادم</th><th>حاضر</th><th>غائب</th><th>معتذر</th><th>آخر تسجيل</th></tr></thead><tbody>' + rows + '</tbody></table></div>'
        : '<div class="empty-hint">لسه مفيش تسجيلات منسوبة لأسماء (التسجيلات القديمة قبل التحديث ملهاش اسم).</div>');
    const sel = $('activityMeeting'); if (sel) sel.onchange = () => { activityMeeting = sel.value; renderActivity(); };
  }

  function renderAll() { renderAccounts(); renderActivity(); }
  document.addEventListener('click', e => { if (e.target.closest && e.target.closest('[data-view="settings"]')) setTimeout(renderAll, 160); });
  const onReady = () => setTimeout(renderAll, 500);
  window.addEventListener('kt:ready', onReady);
  if (window.__ktAppReady) onReady();   /* اتحمّل بعد ما التطبيق بقى جاهز */

  root.KTTeamUI = { renderAccounts, renderActivity, renderAll, accountRow };
})(window);
