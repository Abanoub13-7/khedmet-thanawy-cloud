/* خدمة ثانوي — النسخة السحابية: بوابة تسجيل الدخول والمزامنة اللحظية (cloud-auth.js)
 *
 * قبل ما التطبيق يقرأ أي بيانات، لازم الخادم يسجّل دخوله بالإيميل والباسورد اللي اتعملاله في Supabase.
 * الجلسة بتتخزن على الجهاز، فالمطلوب تسجيل الدخول مرة واحدة بس.
 * بعد الدخول: المزامنة اللحظية بتشتغل — أي تغيير من خادم تاني يظهر هنا من غير ما يعمل حاجة.
 * وفي الإعدادات كارت «الحساب السحابي»: مين مسجل + زر تسجيل الخروج.
 */
(function (root) {
  'use strict';
  const $ = id => document.getElementById(id);
  const toast = m => { try { root.toast && root.toast(m); } catch (_) { } };

  const CSS = `
#ktCloudGate{position:fixed;inset:0;z-index:9500;display:grid;place-items:center;padding:24px;background:radial-gradient(120% 90% at 50% 0%,#1E4585 0%,#14305F 45%,#0A1A3A 100%);color:#fff;font-family:'Cairo',system-ui,sans-serif}
#ktCloudGate .cg-card{width:100%;max-width:380px;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.16);border-radius:20px;padding:26px 22px;backdrop-filter:blur(8px)}
#ktCloudGate h1{font-size:20px;margin:0 0 4px;text-align:center;color:#fff}
#ktCloudGate p.sub{margin:0 0 18px;text-align:center;font-size:13px;opacity:.8}
#ktCloudGate label{display:block;font-size:13px;margin:0 0 12px}
#ktCloudGate input{display:block;width:100%;box-sizing:border-box;margin-top:5px;padding:11px 12px;border-radius:12px;border:1px solid rgba(255,255,255,.25);background:rgba(255,255,255,.1);color:#fff;font-family:inherit;font-size:15px;direction:ltr;text-align:left}
#ktCloudGate input::placeholder{color:rgba(255,255,255,.45)}
#ktCloudGate button.cg-go{width:100%;padding:12px;border:0;border-radius:12px;background:#F5B301;color:#142D4E;font-weight:700;font-size:16px;font-family:inherit;cursor:pointer;margin-top:6px}
#ktCloudGate button.cg-go:disabled{opacity:.6;cursor:default}
#ktCloudGate .cg-err{min-height:20px;font-size:13px;color:#FFD2D2;margin:8px 0 0;text-align:center}
#ktCloudGate .cg-pass{position:relative;display:block}
#ktCloudGate .cg-pass input{padding-right:46px}
#ktCloudGate .cg-eye{position:absolute;top:50%;right:6px;transform:translateY(-50%);width:36px;height:36px;padding:0;border:0;border-radius:10px;background:rgba(255,255,255,.12);color:#E8EEF9;display:grid;place-items:center;cursor:pointer;line-height:0}
#ktCloudGate .cg-eye:hover{background:rgba(255,255,255,.2)}
#ktCloudGate .cg-eye:focus-visible{outline:2px solid #F5B301;outline-offset:2px}
#ktCloudGate .cg-eye .e-off{display:none}
#ktCloudGate .cg-eye.is-on{background:#F5B301;color:#142D4E}
#ktCloudGate .cg-eye.is-on .e-on{display:none}
#ktCloudGate .cg-eye.is-on .e-off{display:block}
#ktCloudGate .cg-logo{display:block;margin:0 auto 12px;width:72px;height:72px;border-radius:18px}`;

  let gateEl = null;
  let eyeReset = null;   // إرجاع كلمة السر مخفية بعد أي محاولة دخول فاشلة
  function injectStyles() {
    if ($('ktCloudGateCss')) return;
    const st = document.createElement('style');
    st.id = 'ktCloudGateCss';
    st.textContent = CSS;
    document.head.appendChild(st);
  }

  function showGate(mode, message) {
    injectStyles();
    if (gateEl) gateEl.remove();
    gateEl = document.createElement('div');
    gateEl.id = 'ktCloudGate';
    gateEl.innerHTML =
      '<div class="cg-card">' +
      '<img class="cg-logo" alt="" src="assets/logo-khedmet-thanawy-sm.png">' +
      '<h1>خدمة ثانوي — النسخة السحابية</h1>' +
      '<p class="sub">البيانات مشتركة بين كل الخدام. سجّل دخولك بحسابك.</p>' +
      (mode === 'config'
        ? '<p class="cg-err">' + message + '</p><button class="cg-go" id="cgRetry" type="button" style="background:rgba(255,255,255,.15);color:#fff">حاول تاني</button>'
        : mode === 'noprofile'
        ? '<p class="cg-err" style="font-size:15px;color:#FFE9B0">' + message + '</p><button class="cg-go" id="cgOut" type="button">تسجيل الخروج</button><button class="cg-go" id="cgRetry" type="button" style="background:rgba(255,255,255,.15);color:#fff">حاول تاني</button>'
        : '<form id="cgForm" novalidate>' +
          '<label>الإيميل<input id="cgEmail" type="email" inputmode="email" autocomplete="username" placeholder="name@example.com" required></label>' +
          '<label>كلمة السر<span class="cg-pass">' +
          '<input id="cgPass" type="password" autocomplete="current-password" placeholder="••••••••" aria-label="كلمة السر" required>' +
          '<button class="cg-eye" id="cgEye" type="button" aria-label="إظهار كلمة السر" aria-pressed="false" title="إظهار كلمة السر">' +
          '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false">' +
          '<path class="e-on" fill="currentColor" d="M12 5c-5.05 0-9 4.06-9 7s3.95 7 9 7 9-4.06 9-7-3.95-7-9-7zm0 11.6A4.6 4.6 0 1 1 12 7.4a4.6 4.6 0 0 1 0 9.2zm0-2.1a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z"/>' +
          '<path class="e-off" fill="currentColor" d="M3.3 4.7 4.7 3.3l16 16-1.4 1.4-2.7-2.7A10.7 10.7 0 0 1 12 19c-5.05 0-9-4.06-9-7 0-1.26 1.02-2.94 2.64-4.3L3.3 4.7zM12 16.6c1.05 0 2.02-.26 2.86-.71l-2.1-2.1a4.6 4.6 0 0 1-5.6-5.6L5.5 6.5C4.24 7.6 3.4 8.9 3.4 10c0 1.9 3.4 6.6 8.6 6.6zM12 5c5.05 0 9 4.06 9 7 0 1.06-.72 2.4-1.9 3.6l-1.5-1.5c.78-.86 1.24-1.66 1.4-2.1-.5-1.9-3.7-5.4-7-5.4-.6 0-1.19.09-1.75.26L8.8 5.34A10 10 0 0 1 12 5z"/>' +
          '</svg></button></span></label>' +
          '<button class="cg-go" id="cgGo" type="submit">دخول</button>' +
          '<p class="cg-err" id="cgErr"></p>' +
          '</form>');
    document.body.appendChild(gateEl);
    /* شاشة الدخول شاشة صالحة: بنوقف شبكات الأمان (الووتش دوج وشاشة الاسترجاع) عشان ما تغطّيهاش */
    try { window.__ktGateOpen = true; window.__ktAppReady = true; if (window.__ktRecoverHide) window.__ktRecoverHide(); } catch (_) { }
    if (mode === 'config') { const r = $('cgRetry'); if (r) r.onclick = () => location.reload(); }
    if (mode === 'noprofile') {
      $('cgOut').onclick = async () => { try { await root.KTDB.signOut(); } catch (_) { /* تجاهل */ } location.reload(); };
      $('cgRetry').onclick = () => location.reload();
    }
    if (mode !== 'config' && mode !== 'noprofile') {
      const form = $('cgForm'), err = $('cgErr'), go = $('cgGo');
      /* إظهار/إخفاء كلمة السر: بيغيّر نوع الحقل بس. مفيش قراءة ولا نسخ ولا تسجيل للقيمة في أي مكان. */
      const pass = $('cgPass'), eye = $('cgEye');
      function setEye(on) {
        if (!pass || !eye) return;
        pass.type = on ? 'text' : 'password';
        eye.classList.toggle('is-on', !!on);
        eye.setAttribute('aria-pressed', on ? 'true' : 'false');
        const lbl = on ? 'إخفاء كلمة السر' : 'إظهار كلمة السر';
        eye.setAttribute('aria-label', lbl);
        eye.setAttribute('title', lbl);
      }
      eyeReset = () => setEye(false);
      if (eye) {
        setEye(false);                       // مخفية دايمًا أول ما الشاشة تفتح
        eye.addEventListener('click', e => {
          e.preventDefault();                // ما يعملش submit للفورم ولا يقفل الشاشة
          setEye(pass.type === 'password');
          try { pass.focus({ preventScroll: true }); } catch (_) { pass.focus(); }
        });
      }
      form.addEventListener('submit', async e => {
        e.preventDefault();
        err.textContent = '';
        go.disabled = true; go.textContent = 'جارٍ الدخول…';
        try {
          const sess = await root.KTDB.signIn($('cgEmail').value, $('cgPass').value);
          if (!sess) throw new Error('no-session');
          hideGate();
          if (gateResolve) { const r = gateResolve; gateResolve = null; r(sess); }
        } catch (ex) {
          const m = ex && ex.message ? String(ex.message) : '';
          err.textContent = /invalid|credentials/i.test(m) ? 'الإيميل أو كلمة السر غلط.' : /network|fetch|اتصال/i.test(m) ? 'مفيش اتصال بالسيرفر. اتأكد من النت.' : 'تعذر تسجيل الدخول. حاول تاني.';
          if (eyeReset) eyeReset();          // ترجع مخفية بعد المحاولة الفاشلة
          go.disabled = false; go.textContent = 'دخول';
        }
      });
      setTimeout(() => { const em = $('cgEmail'); if (em) em.focus(); }, 60);
    }
  }
  function hideGate() { if (gateEl) { gateEl.remove(); gateEl = null; } try { window.__ktGateOpen = false; } catch (_) { } }

  let gateResolve = null;
  function askLogin() {
    return new Promise(res => { gateResolve = res; showGate('login'); });
  }

  /* مهلة لأي طلب شبكة: مفيش انتظار لا نهائي (ده كان بيسيب التطبيق على شاشة الافتتاح للأبد) */
  function withTimeout(p, ms, label) {
    return Promise.race([p, new Promise((_, rej) => setTimeout(() => { const e = new Error(label || 'مفيش رد من السيرفر'); e.name = 'KTTimeout'; rej(e); }, ms))]);
  }

  /* ---------- بوابة التهيئة: تسجيل الدخول قبل أول قراءة ---------- */
  const origInit = root.KTData.init.bind(root.KTData);
  root.KTData.init = async function (hooks) {
    const prob = root.KTDB.configProblem ? root.KTDB.configProblem() : null;
    if (prob) { showGate('config', prob); throw new Error(prob); }
    let sess = null;
    try { sess = await withTimeout(root.KTDB.session(), 9000, 'مفيش رد من السيرفر'); } catch (_) { sess = null; }
    if (!sess) sess = await askLogin();
    /* الدور: أمين الخدمة أو خادم. الحساب اللي مالوش ملف متربط مبيدخلش (القفل الافتراضي) */
    let me = null;
    try { me = await withTimeout(root.KTDB.me(), 15000, 'مفيش رد من السيرفر'); }
    catch (e) {
      const offline = e && (e.name === 'KTTimeout' || /network|fetch|Failed|timeout|اتصال/i.test(String(e.message || '')));
      showGate('config', offline
        ? 'مفيش اتصال بالسيرفر. اتأكد من النت. ولو مشروع Supabase متوقف (paused) بعد فترة بدون استخدام، رجّعه من لوحة Supabase وبعدها اضغط «حاول تاني».'
        : 'تعذر التأكد من صلاحية حسابك. اتأكد من النت وافتح التطبيق تاني.');
      throw e;
    }
    if (!me) {
      showGate('noprofile', 'حسابك لسه مش متربط بخادم. كلّم أمين الخدمة يربطه من الإعدادات ← حسابات الخدام، وبعدها اضغط «حاول تاني».');
      throw new Error('no_profile');
    }
    if (root.KTRole && root.KTRole.set) root.KTRole.set(me === 'legacy' ? { role: 'admin', legacy: true, name: 'أمين الخدمة', email: (sess && sess.user && sess.user.email) || '' } : me);
    const info = await origInit(hooks);
    startSync();
    return info;
  };

  /* ---------- المزامنة اللحظية ---------- */
  let syncStarted = false;
  function startSync() {
    if (syncStarted) return;
    syncStarted = true;
    try { root.KTDB.startRealtime(); } catch (_) { /* تجاهل */ }
    root.KTDB.onAuthState(ev => {
      if (ev === 'SIGNED_OUT') {
        toast('اتسجّل خروجك. سجّل دخولك من جديد.');
        /* من غير حلقة تحديث: مرة واحدة بس كل 20 ثانية، وبعدها تظهر شاشة الدخول على طول */
        let last = 0;
        try { last = Number(sessionStorage.getItem('kt-signout-at') || 0) || 0; } catch (_) { }
        try { sessionStorage.setItem('kt-signout-at', String(Date.now())); } catch (_) { }
        if (!last || Date.now() - last > 20000) setTimeout(() => location.reload(), 1200);
        else { try { root.KTCloudAuth.showGate('login'); } catch (_) { } }
      }
    });
    window.addEventListener('online', () => { try { root.KTDB.notifyChanged(); } catch (_) { /* تجاهل */ } });
    /* لما التطبيق يرجع من الخلفية (موبايل): نسحب أحدث بيانات، لأن الـ websocket ممكن يكون اتقطع وإشعارات ضاعت */
    document.addEventListener('visibilitychange', () => { if (!document.hidden) { try { root.KTDB.notifyChanged(); } catch (_) { /* تجاهل */ } } });
    /* مزامنة احتياطية كل 5 دقايق والتطبيق مفتوح، لو إشعار لحظي ضاع */
    setInterval(() => { if (!document.hidden) { try { root.KTDB.notifyChanged(); } catch (_) { /* تجاهل */ } } }, 5 * 60000);
  }

  /* ---------- كارت «الحساب السحابي» في الإعدادات ---------- */
  const ICON = '<svg viewBox="0 0 24 24" aria-hidden="true" width="26" height="26"><path fill="currentColor" d="M7 18a4 4 0 0 1-.6-7.96A6 6 0 0 1 18 9a4.5 4.5 0 0 1 .5 9H7z"/></svg>';
  async function renderCard() {
    const anchor = $('settingsSecAnchor') || $('driveCard');   /* كارت الحساب في مجموعة الأمان، مش جوه قسم البيانات */
    if (!anchor) return;
    let card = $('cloudCard');
    if (!card) {
      card = document.createElement('div');
      card.className = 'panel data-panel';
      card.id = 'cloudCard';
      anchor.parentNode.insertBefore(card, anchor);
    }
    let email = '';
    try { const s = await root.KTDB.session(); email = s && s.user && s.user.email ? s.user.email : ''; } catch (_) { /* تجاهل */ }
    card.innerHTML =
      '<div class="card-head"><div class="dv-ic">' + ICON + '</div><div><h3>الحساب السحابي</h3>' +
      '<p class="muted small">النسخة دي بتخزّن كل حاجة (بالصور) على السحابة، وأي خادم يسجّل حاجة بتظهر عند الباقي فورًا. النسخ على جوجل درايف لسه شغالة تحت كنسخة احتياطية.</p></div></div>' +
      '<div class="dv-st ok">مسجل دخول بحساب: <b dir="ltr">' + (email ? email.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])) : '—') + '</b></div>' +
      (root.KTRole ? root.KTRole.cardHtml() : '') +
      '<div class="lk-actions"><button class="secondary-btn" id="cloudSignOut">تسجيل الخروج من الجهاز ده</button></div>';
    if (root.KTRole && root.KTRole.wireCard) root.KTRole.wireCard(card);
    const out = $('cloudSignOut');
    if (out) out.onclick = async () => {
      const ok = root.askDialog ? await root.askDialog({ title: 'تسجيل الخروج', message: 'هتسجّل خروجك من الجهاز ده بس. البيانات على السحابة مش هتتأثر.', okText: 'تسجيل الخروج', cancelText: 'إلغاء' }) : true;
      if (!ok) return;
      await root.KTDB.signOut();
      location.reload();
    };
  }
  document.addEventListener('click', e => {
    if (e.target.closest && e.target.closest('[data-view="settings"]')) setTimeout(renderCard, 120);
  });
  window.addEventListener('kt:ready', () => setTimeout(renderCard, 400));

  root.KTCloudAuth = { showGate, hideGate, renderCard };
})(window);
