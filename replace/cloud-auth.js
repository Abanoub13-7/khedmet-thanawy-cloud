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
#ktCloudGate h1{font-size:20px;margin:0 0 4px;text-align:center}
#ktCloudGate p.sub{margin:0 0 18px;text-align:center;font-size:13px;opacity:.8}
#ktCloudGate label{display:block;font-size:13px;margin:0 0 12px}
#ktCloudGate input{display:block;width:100%;box-sizing:border-box;margin-top:5px;padding:11px 12px;border-radius:12px;border:1px solid rgba(255,255,255,.25);background:rgba(255,255,255,.1);color:#fff;font-family:inherit;font-size:15px;direction:ltr;text-align:left}
#ktCloudGate input::placeholder{color:rgba(255,255,255,.45)}
#ktCloudGate button.cg-go{width:100%;padding:12px;border:0;border-radius:12px;background:#F5B301;color:#142D4E;font-weight:700;font-size:16px;font-family:inherit;cursor:pointer;margin-top:6px}
#ktCloudGate button.cg-go:disabled{opacity:.6;cursor:default}
#ktCloudGate .cg-err{min-height:20px;font-size:13px;color:#FFD2D2;margin:8px 0 0;text-align:center}
#ktCloudGate .cg-logo{display:block;margin:0 auto 12px;width:72px;height:72px;border-radius:18px}`;

  let gateEl = null;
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
        ? '<p class="cg-err">' + message + '</p>'
        : mode === 'noprofile'
        ? '<p class="cg-err" style="font-size:15px;color:#FFE9B0">' + message + '</p><button class="cg-go" id="cgOut" type="button">تسجيل الخروج</button><button class="cg-go" id="cgRetry" type="button" style="background:rgba(255,255,255,.15);color:#fff">حاول تاني</button>'
        : '<form id="cgForm" novalidate>' +
          '<label>الإيميل<input id="cgEmail" type="email" inputmode="email" autocomplete="username" placeholder="name@example.com" required></label>' +
          '<label>كلمة السر<input id="cgPass" type="password" autocomplete="current-password" placeholder="••••••••" required></label>' +
          '<button class="cg-go" id="cgGo" type="submit">دخول</button>' +
          '<p class="cg-err" id="cgErr"></p>' +
          '</form>');
    document.body.appendChild(gateEl);
    if (mode === 'noprofile') {
      $('cgOut').onclick = async () => { try { await root.KTDB.signOut(); } catch (_) { /* تجاهل */ } location.reload(); };
      $('cgRetry').onclick = () => location.reload();
    }
    if (mode !== 'config' && mode !== 'noprofile') {
      const form = $('cgForm'), err = $('cgErr'), go = $('cgGo');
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
          go.disabled = false; go.textContent = 'دخول';
        }
      });
      setTimeout(() => { const em = $('cgEmail'); if (em) em.focus(); }, 60);
    }
  }
  function hideGate() { if (gateEl) { gateEl.remove(); gateEl = null; } }

  let gateResolve = null;
  function askLogin() {
    return new Promise(res => { gateResolve = res; showGate('login'); });
  }

  /* ---------- بوابة التهيئة: تسجيل الدخول قبل أول قراءة ---------- */
  const origInit = root.KTData.init.bind(root.KTData);
  root.KTData.init = async function (hooks) {
    const prob = root.KTDB.configProblem ? root.KTDB.configProblem() : null;
    if (prob) { showGate('config', prob); throw new Error(prob); }
    let sess = null;
    try { sess = await root.KTDB.session(); } catch (_) { sess = null; }
    if (!sess) sess = await askLogin();
    /* الدور: أمين الخدمة أو خادم. الحساب اللي مالوش ملف متربط مبيدخلش (القفل الافتراضي) */
    let me = null;
    try { me = await root.KTDB.me(); }
    catch (e) { showGate('config', 'تعذر التأكد من صلاحية حسابك. اتأكد من النت وافتح التطبيق تاني.'); throw e; }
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
      if (ev === 'SIGNED_OUT') { toast('اتسجّل خروجك. سجّل دخولك من جديد.'); setTimeout(() => location.reload(), 1200); }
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
    const anchor = $('driveCard');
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
