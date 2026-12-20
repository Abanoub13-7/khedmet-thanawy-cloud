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
  async function renderAccounts() {
    if (!root.KTRole || !root.KTRole.isAdmin()) return;
    const card = ensureCard('teamCard', 'settingsSecAnchor'); if (!card) return;
    let data = null, problem = '';
    if (root.KTRole.get() && root.KTRole.get().legacy) problem = 'شغّل باتش supabase-patch-1.1.0.sql في Supabase الأول عشان الحسابات والأدوار تشتغل.';
    else { try { data = await root.KTDB.adminList(); } catch (e) { problem = 'تعذر تحميل الحسابات: ' + errTxt(e); } }
    const servants = (st().servants || []).filter(s => s.active !== false).sort((a, b) => KTText.name(a).localeCompare(KTText.name(b), 'ar'));
    const linkedIds = new Set(data ? data.profiles.map(p => p.servantId).filter(Boolean) : []);
    const free = servants.filter(s => !linkedIds.has(s.id));
    const rows = data ? data.profiles.map(p => '<tr><td dir="ltr" style="text-align:left">' + esc(p.email) + '</td><td>' + (p.role === 'admin' ? 'أمين الخدمة' : p.role === 'test_admin' ? 'أمين اختبار' : 'خادم') + '</td><td>' + esc(p.name || '—') + (p.active === false ? ' <span class="muted small">(موقوف)</span>' : '') + '</td><td>' +
      (p.role === 'admin' ? '' : '<button class="mini-btn" data-unlink="' + esc(p.userId) + '" data-nm="' + esc(p.name || p.email) + '">فصل</button>') +
      (p.role === 'servant' && p.active !== false ? '<button class="mini-btn" data-disable="' + esc(p.userId) + '" data-nm="' + esc(p.name || p.email) + '">تعطيل</button>' : '') + '</td></tr>').join('') : '';
    const unl = data ? data.unlinked.map(u => u.email) : [];
    card.innerHTML = '<div class="card-head"><div><h3>حسابات الخدام</h3><p class="muted small">اربط كل خادم بحسابه من Supabase.</p></div></div>' +
      (problem ? '<div class="pi-error">' + esc(problem) + '</div>' : '') +
      (data ? '<div style="overflow:auto"><table class="kv-table" style="width:100%"><thead><tr><th>الإيميل</th><th>الدور</th><th>الخادم</th><th></th></tr></thead><tbody>' + (rows || '<tr><td colspan="4">لا توجد حسابات.</td></tr>') + '</tbody></table></div>' +
        '<h4 class="sub-h">ربط حساب بخادم</h4>' +
        '<div class="form-grid"><label>إيميل الحساب<input id="teamEmail" type="email" dir="ltr" list="teamEmails" placeholder="name@example.com" autocomplete="off"></label>' +
        '<datalist id="teamEmails">' + unl.map(e => '<option value="' + esc(e) + '">').join('') + '</datalist>' +
        '<label>الخادم<select id="teamServant"><option value="">— اختار —</option>' + free.map(s => '<option value="' + esc(s.id) + '">' + esc(s.name) + '</option>').join('') + '</select></label></div>' +
        '<div class="btn-row"><button class="primary-btn" id="teamLinkBtn">ربط الحساب</button></div>' +
        (unl.length ? '<p class="muted small">حسابات موجودة في Supabase ومش متربطة لسه: <b dir="ltr">' + esc(unl.join(' ، ')) + '</b></p>' : '') +
        '<p class="muted small">لو انت كمان خادم وعايز اسمك الحقيقي يظهر على تسجيلك: اربط إيميلك انت بنفسك بخادم (دورك هيفضل أمين الخدمة).</p>' +
        '<h4 class="sub-h">إنشاء حساب خادم جديد</h4>' +
        '<p class="muted small">للخادم اللي لسه معندوش حساب. الحساب بيتعمل على السيرفر، ومفتاح الإدارة مش موجود في المتصفح.</p>' +
        '<div class="form-grid"><label>الخادم<select id="newAccServant"><option value="">— اختار —</option>' + free.map(s2 => '<option value="' + esc(s2.id) + '">' + esc(s2.name) + '</option>').join('') + '</select></label>' +
        '<label>الإيميل<input id="newAccEmail" type="email" dir="ltr" placeholder="name@example.com" autocomplete="off"></label>' +
        '<label>كلمة السر<input id="newAccPw" type="password" dir="ltr" autocomplete="new-password" placeholder="8 حروف على الأقل"></label></div>' +
        '<div class="btn-row"><button class="primary-btn" id="newAccBtn">إنشاء الحساب</button></div>' : '');
    const lb = $('teamLinkBtn');
    if (lb) lb.onclick = async () => {
      const email = $('teamEmail').value.trim(), sid = $('teamServant').value;
      if (!email || !sid) { toast('اكتب الإيميل واختار الخادم'); return; }
      lb.disabled = true;
      try { await root.KTDB.adminLink(email, sid); toast('اتربط الحساب'); } catch (e) { toast(errTxt(e)); }
      lb.disabled = false; renderAccounts();
    };
    const cb = $('newAccBtn');
    if (cb) {
      const pwIn = $('newAccPw');
      if (pwIn && root.KTPwEye) root.KTPwEye.attach(pwIn);
      cb.onclick = async () => {
        const sid = $('newAccServant').value, email = $('newAccEmail').value.trim(), pw = $('newAccPw').value;
        if (!sid) { toast('اختار الخادم الأول'); return; }
        if (!email) { toast('اكتب إيميل الحساب'); return; }
        if (pw.length < 8 || !/[A-Za-z]/.test(pw) || !/\d/.test(pw)) { toast('كلمة السر لازم 8 حروف على الأقل وفيها حرف ورقم'); return; }
        const label = cb.textContent;
        cb.disabled = true; cb.textContent = 'بيتعمل…';
        try { const r = await root.KTDB.adminCreateAccount(email, pw, sid); toast('اتعمل الحساب: ' + (r.email || email)); }
        catch (e) { toast(errTxt(e)); }
        cb.disabled = false; cb.textContent = label;
        renderAccounts();
      };
    }
    card.querySelectorAll('[data-disable]').forEach(b => b.onclick = async () => {
      const ok = root.askDialog ? await root.askDialog({ title: 'تعطيل الحساب', message: 'هيتقفل حساب «' + b.dataset.nm + '» ومش هيقدر يشوف أو يعدّل بيانات الخدمة. ترجّعه من لوحة Supabase لو احتجت.', okText: 'تعطيل', cancelText: 'إلغاء', danger: true }) : true;
      if (!ok) return;
      try { await root.KTDB.adminDisableAccount(b.dataset.disable); toast('اتعطّل الحساب'); } catch (e) { toast(errTxt(e)); }
      renderAccounts();
    });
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
  window.addEventListener('kt:ready', () => setTimeout(renderAll, 500));

  root.KTTeamUI = { renderAccounts, renderActivity, renderAll };
})(window);
