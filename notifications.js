/* خدمة ثانوي — النسخة السحابية: الإشعارات + «مهامي» للخادم (notifications.js)
 *
 * الإشعار بيتسجّل على السيرفر لما أمين الخدمة يحط خادم في توزيعة (جدول kt_notifications) ويوصل للخادم:
 *   - فورًا لو التطبيق مفتوح (Realtime) أو في الخلفية، وبيظهر في الجرس فوق وفي كارت «مهامي» في الرئيسية.
 *   - لو التطبيق كان مقفول: أول ما يفتحه (أو يرجع له) بيتسحب ويظهر.
 *   - لو الخادم فعّل «تنبيهات الجهاز»، التطبيق بيطلع تنبيه من النظام وقت وصول الإشعار (والتطبيق شغّال/في الخلفية).
 * ⚠ ده مش Push حقيقي: لو التطبيق مقفول خالص على الموبايل مفيش حاجة بتصحّيه. Push الحقيقي محتاج خدمة سيرفر إضافية
 *   (مفاتيح VAPID + Edge Function)، وعلى الآيفون بيشتغل بس لو التطبيق مضاف للشاشة الرئيسية (iOS 16.4+).
 */
(function (root) {
  'use strict';
  const $ = id => document.getElementById(id);
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const toast = m => { try { root.toast && root.toast(m); } catch (_) { /* تجاهل */ } };
  const SEEN_KEY = 'kt_notif_seen';

  const DISM_KEY = 'kt_notif_dismissed';
  const dismissed = () => { try { return new Set(JSON.parse(localStorage.getItem(DISM_KEY) || '[]')); } catch (_) { return new Set(); } };
  const saveDismissed = s => { try { localStorage.setItem(DISM_KEY, JSON.stringify([...s].slice(-300))); } catch (_) { /* تجاهل */ } };
  const visible = () => { const d = dismissed(); return list.filter(n => !d.has(n.id)); };
  const reduceMotion = () => { try { return root.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (_) { return false; } };

  let list = [];
  let started = false;
  let panelOpen = false;
  let timer = null;

  const seen = () => { try { return new Set(JSON.parse(localStorage.getItem(SEEN_KEY) || '[]')); } catch (_) { return new Set(); } };
  const saveSeen = s => { try { localStorage.setItem(SEEN_KEY, JSON.stringify([...s].slice(-200))); } catch (_) { /* تجاهل */ } };
  const unread = () => list.filter(n => !n.read_at && !dismissed().has(n.id));
  const fmt = iso => { try { return new Date(iso).toLocaleString('ar-EG', { dateStyle: 'medium', timeStyle: 'short' }); } catch (_) { return ''; } };

  /* ---------- الجرس ---------- */
  function mountBell() {
    if ($('notifBtn')) return;
    const bar = document.querySelector('.topbar'); if (!bar) return;
    const b = document.createElement('button');
    b.id = 'notifBtn'; b.className = 'icon-btn'; b.type = 'button'; b.title = 'الإشعارات'; b.setAttribute('aria-label', 'الإشعارات');
    b.style.position = 'relative'; b.style.color = '#fff';
    b.innerHTML = '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 22a2.2 2.2 0 0 0 2.1-1.6h-4.2A2.2 2.2 0 0 0 12 22zm6-6.4V11a6 6 0 0 0-4.5-5.8V4.5a1.5 1.5 0 0 0-3 0v.7A6 6 0 0 0 6 11v4.6l-1.7 1.7v.8h15.4v-.8z"/></svg><span id="notifBadge" hidden style="position:absolute;top:-2px;left:-2px;min-width:18px;height:18px;border-radius:9px;background:#D93025;color:#fff;font-size:11px;font-weight:700;display:grid;place-items:center;padding:0 4px"></span>';
    const ref = $('backupBtn');
    if (ref && ref.parentNode === bar) bar.insertBefore(b, ref); else bar.appendChild(b);
    b.addEventListener('click', () => togglePanel());
  }
  function renderBadge() {
    const n = unread().length, bd = $('notifBadge');
    if (!bd) return;
    bd.hidden = n === 0; bd.style.display = n ? 'grid' : 'none'; bd.textContent = n > 9 ? '9+' : String(n);
  }
  function togglePanel(force) {
    panelOpen = force == null ? !panelOpen : force;
    let p = $('notifPanel');
    if (!panelOpen) { if (p) p.remove(); return; }
    if (!p) { p = document.createElement('div'); p.id = 'notifPanel'; document.body.appendChild(p); }
    p.style.cssText = 'position:fixed;top:64px;left:10px;right:10px;max-width:420px;margin-inline:auto;max-height:70vh;overflow-y:auto;overflow-x:hidden;z-index:9000;background:#fff;color:#142D4E;border:1px solid #DCE4F2;border-radius:16px;box-shadow:0 12px 40px rgba(10,26,58,.25);padding:12px;font-family:inherit;overscroll-behavior:contain';
    const vis = visible();
    const items = vis.length ? vis.map(n => '<div class="kt-n" data-nid="' + esc(n.id) + '" style="margin:8px 0;overflow:hidden;touch-action:pan-y"><div class="ma-item kt-n-card ' + (n.read_at ? '' : 'unread') + '" style="padding:10px;border:1px solid #E3E9F4;border-radius:12px;background:#fff;will-change:transform,opacity;user-select:none;-webkit-user-select:none;' + (n.read_at ? '' : 'background:#FFFBEF;border-color:#F5B301') + '">' +
      '<strong>' + esc(n.title) + '</strong><div style="white-space:pre-line;font-size:13px;margin-top:3px">' + esc(n.body) + '</div><small style="opacity:.65">' + esc(fmt(n.created_at)) + '</small>' +
      /* زر الإجراء بيتحدد من نوع الإشعار: إشعار جولة مالوش meeting_id، فما ينفعش
         يطلع زرار «فتح الاجتماع» ويفتح على الفاضي. */
      (n.round_id ? '<div style="margin-top:6px"><button class="mini-btn" data-open-round="' + esc(n.round_id) + '">فتح الجولة</button></div>' : '')
      + (n.meeting_id ? '<div style="margin-top:6px"><button class="mini-btn" data-open-mtg="' + esc(n.meeting_id) + '">فتح الاجتماع</button></div>' : '') + '</div></div>').join('') + '<div style="text-align:center;font-size:11px;opacity:.5;margin-top:4px">اسحب الإشعار يمين أو شمال لمسحه</div>' : '<div class="empty-hint">مفيش إشعارات.</div>';
    p.innerHTML = '<div style="display:flex;justify-content:space-between;align-items:center"><strong>الإشعارات</strong><span><button class="mini-btn" id="notifReadAll">تعليم الكل كمقروء</button> <button class="mini-btn" id="notifClose">إغلاق</button></span></div>' + items;
    $('notifClose').onclick = () => togglePanel(false);
    $('notifReadAll').onclick = async () => { await markRead(); togglePanel(true); };
    p.querySelectorAll('[data-open-mtg]').forEach(b => b.addEventListener('click', async () => { togglePanel(false); await openMeeting(b.dataset.openMtg); }));
    p.querySelectorAll('[data-open-round]').forEach(b => b.addEventListener('click', async () => { togglePanel(false); await openRound(b.dataset.openRound); }));
    p.querySelectorAll('.kt-n').forEach(wireSwipe);
  }

  /* ---------- سحب الإشعار يمين/شمال لمسحه (باتش 1.3.0) ---------- */
  function wireSwipe(wrap) {
    const card = wrap.firstElementChild, id = wrap.dataset.nid;
    let sx = 0, sy = 0, dx = 0, t0 = 0, active = false, locked = false, pid = null, swiped = false;
    const THRESH = 0.35; /* لازم تسحب 35% من عرض الكارت، أو سحبة سريعة */
    const panel = () => $('notifPanel');
    const setDrag = v => { const p = panel(); if (p) p.dataset.drag = v ? '1' : ''; };
    card.addEventListener('pointerdown', ev => {
      if (ev.button > 0) return;
      active = true; locked = false; sx = ev.clientX; sy = ev.clientY; dx = 0; t0 = ev.timeStamp; pid = ev.pointerId;
      card.style.transition = 'none';
    });
    card.addEventListener('pointermove', ev => {
      if (!active || ev.pointerId !== pid) return;
      const mx = ev.clientX - sx, my = ev.clientY - sy;
      if (!locked) {
        if (Math.abs(my) > 10 && Math.abs(my) > Math.abs(mx)) { active = false; return; } /* ده سكرول عمودي */
        if (Math.abs(mx) < 6) return;
        locked = true; setDrag(true);
        try { card.setPointerCapture(pid); } catch (_) { /* تجاهل */ }
      }
      dx = mx;
      const w = card.offsetWidth || 300;
      card.style.transform = 'translateX(' + dx + 'px) rotate(' + (dx / w * 4) + 'deg)';
      card.style.opacity = String(Math.max(0.15, 1 - Math.abs(dx) / (w * 0.9)));
    });
    const end = ev => {
      if (!active || (ev && ev.pointerId !== pid)) return;
      active = false;
      if (!locked) return;
      swiped = true; setTimeout(() => { swiped = false; }, 400);
      try { card.releasePointerCapture(pid); } catch (_) { /* تجاهل */ }
      const w = card.offsetWidth || 300, dt = Math.max(1, (ev ? ev.timeStamp : t0 + 1) - t0), v = Math.abs(dx) / dt;
      if (ev && ev.type !== 'pointercancel' && (Math.abs(dx) > w * THRESH || (v > 0.6 && Math.abs(dx) > 30))) fling(dx < 0 ? -1 : 1);
      else { /* رجوع ناعم لمكانه */
        card.style.transition = reduceMotion() ? 'none' : 'transform .28s cubic-bezier(.2,.8,.2,1), opacity .28s ease';
        card.style.transform = 'translateX(0)'; card.style.opacity = '1';
        setTimeout(() => setDrag(false), 300);
      }
    };
    /* لو الصباع اتحرك سحب، نمنع الضغطة على الزرار اللي تحت الصباع */
    wrap.addEventListener('click', ev => { if (swiped) { ev.stopPropagation(); ev.preventDefault(); swiped = false; } }, true);
    card.addEventListener('pointerup', end);
    card.addEventListener('pointercancel', end);
    function fling(dir) {
      const w = card.offsetWidth || 300, rm = reduceMotion();
      card.style.transition = rm ? 'none' : 'transform .24s cubic-bezier(.4,0,1,1), opacity .24s ease';
      card.style.transform = 'translateX(' + (dir * (w + 40)) + 'px) rotate(' + (dir * 5) + 'deg)'; card.style.opacity = '0';
      const collapse = () => { /* باقي الكروت بتقفل الفراغ بنعومة */
        const h = wrap.offsetHeight;
        wrap.style.height = h + 'px'; wrap.style.transition = rm ? 'none' : 'height .22s ease, margin .22s ease';
        void wrap.offsetHeight;
        wrap.style.height = '0px'; wrap.style.marginTop = '0'; wrap.style.marginBottom = '0';
        setTimeout(finish, rm ? 0 : 240);
      };
      setTimeout(collapse, rm ? 0 : 230);
    }
    async function finish() {
      const d = dismissed(); d.add(id); saveDismissed(d);
      wrap.remove(); setDrag(false);
      const n = list.find(x => x.id === id);
      if (n && !n.read_at) { n.read_at = new Date().toISOString(); renderBadge(); try { await root.KTDB.notifRead([id]); } catch (e) { console.warn('notif read failed', e); } }
      const p = panel();
      if (p && !p.querySelector('.kt-n')) togglePanel(true); /* آخر كارت اتمسح: نعرض "مفيش إشعارات" */
    }
  }
  /* إشعار جولة: نفتح شاشة الجولات على الجولة نفسها */
  async function openRound(id) {
    try {
      /* الخادم مش محتاج شاشة إدارة: الإشعار بيوديه على «إرسال رسائل» ببنود جولته بس،
         والرسالة اللي بيبعتها هي الافتقاد نفسه. الأمين بيفتح الجولة زي الأول. */
      const servant = !!(root.KTRole && root.KTRole.isServant && root.KTRole.isServant());
      if (servant && root.KTRoundsUI && root.KTRoundsUI.focus) { root.KTRoundsUI.focus(id); return; }
      if (root.go) await root.go('outreach');
      try { const t = document.querySelector('#outTabs [data-otab="rounds"]'); if (t) t.click(); } catch (_) { }
      if (root.KTRoundsUI && root.KTRoundsUI.open) root.KTRoundsUI.open(id);
    } catch (e) { console.warn(e); }
  }
  async function openMeeting(id) {
    try {
      if (root.KTRole && root.KTRole.isServant() && root.KTMeetingsUI) return root.KTMeetingsUI.openTab(id, 'attendance');
      if (root.go) await root.go('plans');
      if (root.openPlan) root.openPlan(id, 'distribution');
    } catch (e) { console.warn(e); }
  }
  /* تنبيه جولة والتطبيق مقفول: الـ service worker بيفتح التطبيق على ?round=ID، وهنا نفتح الجولة
     ونشيل الباراميتر من العنوان عشان إعادة التحميل ماتفتحهاش تاني. */
  function openFromUrl() {
    try {
      const u = new URL(root.location.href);
      const rid = u.searchParams.get('round');
      if (!rid) return;
      u.searchParams.delete('round');
      const q = u.searchParams.toString();
      root.history.replaceState(null, '', u.pathname + (q ? '?' + q : '') + u.hash);
      openRound(rid);
    } catch (e) { console.warn('open round from url failed', e); }
  }

  /* ---------- القراءة ---------- */
  async function markRead(ids) {
    try { await root.KTDB.notifRead(ids); } catch (e) { console.warn('notif read failed', e); }
    await refresh(true);
  }

  /* ---------- صوت جوه التطبيق (لما يكون مفتوح) ---------- */
  let audioCtx = null;
  function unlockAudio() {
    try {
      const AC = root.AudioContext || root.webkitAudioContext; if (!AC) return;
      if (!audioCtx) audioCtx = new AC();
      if (audioCtx.state === 'suspended') audioCtx.resume();
    } catch (_) { /* تجاهل */ }
  }
  ['pointerdown', 'keydown', 'touchstart'].forEach(ev => root.addEventListener(ev, unlockAudio, { passive: true }));
  function playAlert() {
    try {
      unlockAudio();
      if (audioCtx && audioCtx.state === 'running') {
        const t0 = audioCtx.currentTime;
        [[880, 0], [1175, 0.28], [880, 0.56], [1175, 0.84]].forEach(([f, d]) => {
          const o = audioCtx.createOscillator(), g = audioCtx.createGain();
          o.type = 'square'; o.frequency.value = f; o.connect(g); g.connect(audioCtx.destination);
          g.gain.setValueAtTime(0.0001, t0 + d); g.gain.exponentialRampToValueAtTime(0.9, t0 + d + 0.02);
          g.gain.exponentialRampToValueAtTime(0.0001, t0 + d + 0.24);
          o.start(t0 + d); o.stop(t0 + d + 0.26);
        });
      }
      if (navigator.vibrate) navigator.vibrate([300, 120, 300, 120, 600]);
    } catch (_) { /* تجاهل */ }
  }
  async function showDeviceNotification(n) {
    try {
      if (!('Notification' in root) || Notification.permission !== 'granted') return;
      const opts = { body: n.body || '', tag: n.id, dir: 'rtl', lang: 'ar', icon: 'assets/pwa-icon-192.png', silent: false, renotify: true, requireInteraction: true, vibrate: [300, 120, 300, 120, 600] };
      const reg = navigator.serviceWorker && (await navigator.serviceWorker.getRegistration());
      if (reg && reg.showNotification) await reg.showNotification(n.title, opts); else new Notification(n.title, opts);
    } catch (_) { /* تجاهل */ }
  }
  async function refresh(quiet) {
    let rows;
    try { rows = await root.KTDB.notifList(30); } catch (e) { return; }
    list = rows;
    renderBadge();
    renderMine();
    { const pp = $('notifPanel'); if (panelOpen && !(pp && pp.dataset.drag)) togglePanel(true); }
    if (quiet) return;
    const s = seen(); const fresh = unread().filter(n => !s.has(n.id));
    if (fresh.length) {
      fresh.forEach(n => s.add(n.id)); saveSeen(s);
      toast('🔔 ' + fresh[0].title + (fresh.length > 1 ? ' (+' + (fresh.length - 1) + ')' : ''));
      playAlert();
      fresh.forEach(showDeviceNotification);
    }
  }

  /* ---------- كارت «مهامي» للخادم في الرئيسية ---------- */
  function renderMine() {
    const R = root.KTRole;
    const dash = $('dashboardView');
    if (!dash || !R || !R.isServant()) return;
    let card = $('myAssignCard');
    if (!card) {
      card = document.createElement('section'); card.id = 'myAssignCard'; card.className = 'panel';
      const ref = $('nextMeetingCard'); if (ref && ref.parentNode) ref.parentNode.insertBefore(card, ref.nextSibling); else dash.appendChild(card);
    }
    const st = root.KTData && root.KTData.state; if (!st) return;
    const t = new Date(); const pad = n => String(n).padStart(2, '0'); const today = t.getFullYear() + '-' + pad(t.getMonth() + 1) + '-' + pad(t.getDate());
    const mine = (st.meetings || []).filter(m => m.status !== 'cancelled' && m.date >= today && R.placedIn(m)).sort((a, b) => a.date.localeCompare(b.date)).slice(0, 5);
    const un = unread();
    const newBy = new Set(un.map(n => n.meeting_id));
    /* جولات الافتقاد: بند لكل جولة مفتوحة ليّا، بعدد اللي خلص واللي فاضل */
    const myItems = (st.roundItems || []).filter(i => i.servantId === R.servantId());
    const roundCards = (st.rounds || []).filter(r => r.status === 'open').map(r => {
      const its = myItems.filter(i => i.roundId === r.id); if (!its.length) return '';
      const done = its.filter(i => i.status !== 'pending').length;
      const isNew = un.some(n => n.round_id === r.id);
      return '<div class="ma-item ' + (isNew ? 'unread' : '') + '"><strong>' + esc(r.name) + '</strong>' + (isNew ? ' <span class="chip orange">جديد</span>' : '') +
        '<small>مخدومينك: ' + its.length + ' · خلّصت ' + done + ' · فاضل ' + (its.length - done) + '</small><small>بتنتهي ' + esc(r.to || '—') + '</small>' +
        '<div class="ma-actions"><button class="primary-btn" data-ma-round="' + esc(r.id) + '">افتح جولتي</button></div></div>';
    }).join('');
    const mineCards = mine.map(m => '<div class="ma-item ' + (newBy.has(m.id) ? 'unread' : '') + '"><strong>' + esc(m.name) + '</strong>' + (newBy.has(m.id) ? ' <span class="chip orange">جديد</span>' : '') +
      '<small>' + esc(m.date) + (m.startTime ? ' · ' + esc(m.startTime) : '') + '</small><small>' + esc(R.myPart(m) || 'متوزّع في الاجتماع') + '</small>' +
      '<div class="ma-actions">' + (R.scopeGrades(m).length ? '<button class="primary-btn" data-ma-att="' + esc(m.id) + '">تسجيل الحضور</button>' : '') + '<button class="secondary-btn" data-ma-dist="' + esc(m.id) + '">عرض التوزيعة</button></div></div>').join('');
    card.innerHTML = '<div class="section-heading"><div><h3>مهامي</h3><p>الاجتماعات والجولات اللي أمين الخدمة حطك فيها.</p></div></div>' +
      ((mineCards + roundCards) || '<div class="empty-hint">لسه مفيش حاجة متوزّعة عليك. أول ما أمين الخدمة يحطك في توزيعة اجتماع أو جولة افتقاد هيجيلك إشعار هنا.</div>');
    card.querySelectorAll('[data-ma-round]').forEach(b => b.addEventListener('click', async () => { markRead(un.filter(n => n.round_id === b.dataset.maRound).map(n => n.id)); await root.go('rounds'); if (root.KTRoundsUI && root.KTRoundsUI.open) root.KTRoundsUI.open(b.dataset.maRound); }));
    card.querySelectorAll('[data-ma-att]').forEach(b => b.addEventListener('click', () => { markRead(un.filter(n => n.meeting_id === b.dataset.maAtt).map(n => n.id)); root.KTMeetingsUI.openTab(b.dataset.maAtt, 'attendance'); }));
    card.querySelectorAll('[data-ma-dist]').forEach(b => b.addEventListener('click', async () => { markRead(un.filter(n => n.meeting_id === b.dataset.maDist).map(n => n.id)); await root.go('plans'); root.openPlan(b.dataset.maDist, 'distribution'); }));
  }

  /* ---------- التشغيل ---------- */
  function start() {
    if (started) return; started = true;
    mountBell();
    refresh(false);
    setTimeout(() => { try { root.KTPush.resync(); } catch (_) { /* تجاهل */ } }, 3000);
    root.addEventListener('kt:notif', () => refresh(false));
    document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(false); });
    /* احتياطي لو الـ websocket اتقطع: كل دقيقة والتطبيق ظاهر */
    if (timer) clearInterval(timer);   /* ما نكررش المؤقت لو start اتنادت أكتر من مرة */
    timer = setInterval(() => { if (!document.hidden) refresh(false); }, 60000);
    /* لما البيانات تتحدث (مزامنة)، نحدّث كارت مهامي */
    const orig = root.refreshAll;
    if (typeof orig === 'function') root.refreshAll = function () { const r = orig.apply(this, arguments); try { renderMine(); } catch (_) { /* تجاهل */ } return r; };
    openFromUrl();
  }
  window.addEventListener('kt:ready', () => setTimeout(start, 200));


  /* ---------- Web Push حقيقي (باتش 1.2.0) ---------- */
  const b64u = k => { const pad = '='.repeat((4 - k.length % 4) % 4); const b = atob((k + pad).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(b, c => c.charCodeAt(0)); };
  const toB64u = buf => btoa(String.fromCharCode.apply(null, new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isStandalone = () => (navigator.standalone === true) || (root.matchMedia && root.matchMedia('(display-mode: standalone)').matches);
  const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in root && 'Notification' in root;
  async function pushState() {
    if (!pushSupported()) return isIOS() && !isStandalone() ? 'ios-install' : 'unsupported';
    if (Notification.permission === 'denied') return 'denied';
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      const sub = reg && reg.pushManager && await reg.pushManager.getSubscription();
      if (sub && Notification.permission === 'granted') return 'on';
    } catch (_) { /* تجاهل */ }
    return 'off';
  }
  async function pushEnable() {
    if (!pushSupported()) throw new Error(isIOS() ? 'على الآيفون لازم تضيف التطبيق للشاشة الرئيسية (مشاركة > إضافة إلى الشاشة الرئيسية) وتفتحه من هناك.' : 'المتصفح ده مش بيدعم تنبيهات الخلفية.');
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') throw new Error('الإذن اترفض. فعّل التنبيهات للموقع من إعدادات المتصفح/الموبايل.');
    const key = await root.KTDB.pushKey();
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64u(key) });
    const j = sub.toJSON ? sub.toJSON() : {};
    const k = j.keys || { p256dh: toB64u(sub.getKey('p256dh')), auth: toB64u(sub.getKey('auth')) };
    await root.KTDB.pushSave(sub.endpoint, k.p256dh, k.auth);
    return true;
  }
  async function pushDisable() {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = reg && await reg.pushManager.getSubscription();
    if (sub) { try { await root.KTDB.pushRemove(sub.endpoint); } catch (_) { /* تجاهل */ } await sub.unsubscribe(); }
  }
  /* لو الإذن موجود والاشتراك اتمسح من المتصفح: نجدده بهدوء ونحدّث السيرفر */
  async function pushResync() {
    try { if (pushSupported() && Notification.permission === 'granted' && root.KTRole && root.KTRole.get()) await pushEnable(); } catch (_) { /* تجاهل */ }
  }
  if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', ev => {
    if (!ev.data) return;
    if (ev.data.type === 'kt-open-round' && ev.data.roundId) openRound(ev.data.roundId);
    else if (ev.data.type === 'kt-open-meeting' && ev.data.meetingId) openMeeting(ev.data.meetingId);
  });
  root.KTPush = { supported: pushSupported, state: pushState, enable: pushEnable, disable: pushDisable, resync: pushResync, isIOS, isStandalone };

  root.KTNotify = { playAlert, refresh, markRead, list: () => list.slice(), unreadCount: () => unread().length, renderMine };
})(window);
