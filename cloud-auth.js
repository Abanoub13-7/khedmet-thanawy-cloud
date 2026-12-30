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
#ktCloudGate button.cg-back{width:100%;margin-top:8px;padding:10px;border:0;border-radius:12px;background:rgba(255,255,255,.14);color:#fff;font-family:inherit;font-size:14px;cursor:pointer}
#ktCloudGate button.cg-link{display:block;width:100%;margin-top:10px;padding:4px;border:0;background:none;color:#CFE0F5;font-family:inherit;font-size:14px;text-decoration:underline;cursor:pointer}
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
        : (mode === 'noprofile' || mode === 'staging')
        ? '<p class="cg-err" style="font-size:15px;color:#FFE9B0">' + message + '</p><button class="cg-go" id="cgOut" type="button">تسجيل الخروج</button><button class="cg-go" id="cgRetry" type="button" style="background:rgba(255,255,255,.15);color:#fff">حاول تاني</button>'
        : (mode === 'forgot')
        ? '<form id="cgForgotForm" novalidate>' +
          '<label>الإيميل<input id="cgForgotEmail" type="email" inputmode="email" autocomplete="username" placeholder="name@example.com" required></label>' +
          '<button class="cg-go" id="cgForgotGo" type="submit">ابعت لينك استعادة كلمة السر</button>' +
          '<button class="cg-back" id="cgBackToLogin" type="button">رجوع للدخول</button>' +
          '<p class="cg-err" id="cgForgotErr"></p>' +
          '</form>'
        : '<form id="cgForm" novalidate>' +
          '<label>الإيميل<input id="cgEmail" type="email" inputmode="email" autocomplete="username" placeholder="name@example.com" required></label>' +
          '<label>كلمة السر<input id="cgPass" type="password" autocomplete="current-password" placeholder="••••••••" aria-label="كلمة السر" required></label>' +
          '<button class="cg-go" id="cgGo" type="submit">دخول</button>' +
          '<button class="cg-link" id="cgForgot" type="button">نسيت كلمة السر؟</button>' +
          '<p class="cg-err" id="cgErr"></p>' +
          '</form>');
    document.body.appendChild(gateEl);
    /* زر إظهار كلمة السر: نفس مكوّن pw-eye.js المستخدم في باقي التطبيق، مش نسخة تانية هنا */
    try {
      const eyeApi = root.KTPwEye && root.KTPwEye.attach($('cgPass'));
      if (eyeApi) eyeReset = () => eyeApi.reset();
    } catch (_) { }
    /* شاشة الدخول شاشة صالحة: بنوقف شبكات الأمان (الووتش دوج وشاشة الاسترجاع) عشان ما تغطّيهاش */
    try {
      window.__ktGateOpen = true; window.__ktAppReady = true; window.__ktRendered = true;
      if (window.__ktRecoverHide) window.__ktRecoverHide();
    } catch (_) { }
    if (mode === 'config') { const r = $('cgRetry'); if (r) r.onclick = () => location.reload(); }
    if (mode === 'noprofile' || mode === 'staging') {
      $('cgOut').onclick = async () => { try { await root.KTDB.signOut(); } catch (_) { /* تجاهل */ } location.reload(); };
      $('cgRetry').onclick = () => location.reload();
    }
    if (mode === 'forgot') {
      const ff = $('cgForgotForm'), ferr = $('cgForgotErr'), fgo = $('cgForgotGo');
      const back = $('cgBackToLogin');
      if (back) back.onclick = () => showGate('login');
      ff.addEventListener('submit', async e => {
        e.preventDefault();
        ferr.style.color = '#FFD2D2';
        ferr.textContent = '';
        const em = String($('cgForgotEmail').value || '').trim();
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(em)) { ferr.textContent = 'اكتب إيميل صحيح.'; return; }
        fgo.disabled = true; fgo.textContent = 'بيتبعت…';
        const r = await root.KTDB.resetPassword(em);
        fgo.disabled = false; fgo.textContent = 'ابعت لينك استعادة كلمة السر';
        /* نفس الرد لكل إيميل، مسجّل أو لأ: الشاشة ما بتقولش مين عنده حساب. */
        ferr.style.color = r && r.ok ? '#CDEBC8' : '#FFD2D2';
        ferr.textContent = r && r.ok
          ? 'لو الإيميل ده مسجّل عندنا، هيوصلك لينك لتعيين كلمة سر جديدة. اللينك بيشتغل مرة واحدة.'
          : 'مقدرناش نبعت اللينك دلوقتي. جرّب تاني بعد شوية.';
      });
      setTimeout(() => { const f1 = $('cgForgotEmail'); if (f1) f1.focus(); }, 60);
    }
    if (mode !== 'config' && mode !== 'noprofile' && mode !== 'staging' && mode !== 'forgot') {
      const form = $('cgForm'), err = $('cgErr'), go = $('cgGo');
      const forgot = $('cgForgot');
      if (forgot) forgot.onclick = () => showGate('forgot');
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
  /* ---- الفتح بدون إنترنت + ربط الطابور بالحساب ----
     الدوال دي على نطاق الوحدة عن قصد: معالج تسجيل الخروج برة init بيستخدمها،
     ولما كانت جواه كان الخروج بيرمي ReferenceError وما بيمسحش الطابور. */
  const ME_KEY = 'kt-me-cache-v1';
  const readMe = () => { try { return JSON.parse(localStorage.getItem(ME_KEY) || 'null'); } catch (_) { return null; } };
  /* الكاش ما ينفعش يبقى هوية: بيستخدم بس لو بتاع نفس صاحب الجلسة الحالية.
     من غير جلسة، أو جلسة حد تاني → مفيش دور من localStorage خالص. */
  const cachedFor = uid => {
    if (!uid) return null;
    const c = readMe();
    return (c && c.userId && String(c.userId) === String(uid)) ? c : null;
  };
  const saveMe = v => { try { localStorage.setItem(ME_KEY, JSON.stringify(v)); } catch (_) { } };
  const dropMe = () => { try { localStorage.removeItem(ME_KEY); } catch (_) { } };
  const SCOPE_KEY = 'kt-account-scope-v1';
  const saveScope = id => { try { if (id) localStorage.setItem(SCOPE_KEY, String(id)); } catch (_) { } };
  const readScope = () => { try { return localStorage.getItem(SCOPE_KEY) || ''; } catch (_) { return ''; } };
  const dropScope = () => { try { localStorage.removeItem(SCOPE_KEY); } catch (_) { } };
  /* مين الحساب اللي التطبيق اتبنى عليه. لو الجلسة بقت لحساب تاني، الصفحة كلها
     (الدور + البيانات في الذاكرة) بقت بتاعة حد تاني — فبنتحمّل من جديد. */
  const UID_KEY = 'kt-session-uid-v1';
  const saveSessionUid = id => { try { if (id) localStorage.setItem(UID_KEY, String(id)); } catch (_) { } };
  const readSessionUid = () => { try { return localStorage.getItem(UID_KEY) || ''; } catch (_) { return ''; } };
  const dropSessionUid = () => { try { localStorage.removeItem(UID_KEY); } catch (_) { } };
  const hardReload = () => { try { location.replace(location.pathname + location.search); } catch (_) { location.reload(); } };
  /* الشبكة وصلت لمرحلة إنها مش موجودة: أي SIGNED_OUT بعد كده مش قرار مستخدم،
     فما ينفعش يمسح الهوية المحفوظة ويقفل التطبيق على شاشة دخول (FIX-048). */
  let netDown = false;
  let explicitSignOut = false;
  try { root.addEventListener('online', () => { netDown = false; }); } catch (_) { }
  const isNetErr = e => !!e && (e.name === 'KTTimeout' || /network|fetch|Failed|timeout|اتصال|offline/i.test(String(e.message || '')));

  /* عميل staging (FIX-007): التحميل نفسه مقفول لغير حساب الاختبار، مش
     الكتابة بس — نسخة التجربة ما تعرضش بيانات حقيقية لأي حساب حقيقي. */
  const isStagingHost = () => (root.KTRole && root.KTRole.isStagingHost)
    ? root.KTRole.isStagingHost()
    : /(^|[.-])staging([.-]|$)/.test(String((root.location && root.location.hostname) || ''));

  root.KTData.init = async function (hooks) {
    const prob = root.KTDB.configProblem ? root.KTDB.configProblem() : null;
    if (prob) { showGate('config', prob); throw new Error(prob); }

    let sess = null, sessErr = null, offlineMode = false, offlineMe = null;
    try { sess = await withTimeout(root.KTDB.session(), 9000, 'مفيش رد من السيرفر'); } catch (e) { sessErr = e; sess = null; if (isNetErr(e)) netDown = true; }
    /* جلسة منتهية = مفيش جلسة. الدخول الجديد محتاج نت بطبيعته، فما نبنish التطبيق على توكن ميت */
    if (sess && sess.expires_at && (Number(sess.expires_at) * 1000) < Date.now()) sess = null;
    if (!sess) {
      /* «مفيش جلسة» مش دايمًا معناها «مفيش حد مسجّل»: KTDB.session() بيرجّع null من غير
         أي خطأ لما النداء نفسه يفشل بسرعة، ولما التوكن يقدم. فالحكم مش على نوع الخطأ
         لوحده: الشبكة الغايبة (أو نداء فشل شبكيًا) معناها إن الجهاز مش قادر يسأل،
         والجهاز اللي كان فاتح قبل كده بيفتح على نسخته. أونلاين ومن غير جلسة = دخول. */
      let netish = (sessErr && isNetErr(sessErr)) || (root.navigator && root.navigator.onLine === false);
      if (netish) {
        if (!sessErr) netDown = true;
        const uid = readSessionUid() || readScope();
        offlineMe = uid ? cachedFor(uid) : null;
        if (!offlineMe && uid && root.KTDB && typeof root.KTDB.snapshotLoad === 'function') {
          try {
            const snap = await root.KTDB.snapshotLoad(uid, { dataVersion: hooks && hooks.dataVersion });
            if (snap && snap.rec && snap.rec.me && snap.rec.me.role) offlineMe = snap.rec.me;
          } catch (_) { offlineMe = null; }
        }
        if (!offlineMe) {
          showGate('config', 'مفيش اتصال بالسيرفر. اتأكد من النت. ولو مشروع Supabase متوقف (paused) بعد فترة بدون استخدام، رجّعه من لوحة Supabase وبعدها اضغط «حاول تاني».');
          throw sessErr || new Error('offline_no_identity');
        }
        offlineMode = true;
        /* الفتح من النسخة المحفوظة بياخد ثانية أو اتنين (IndexedDB)، والمراقب بيعدّ 10 ثواني
           من أول تحميل — والنداء اللي فشل كان واخد 9 منها. من غير العلامة دي المراقب بيرسم
           كارت «مفيش رد من السيرفر» فوق تطبيق فتح فعلًا. (FIX-048) */
        try { root.__ktOfflineBoot = true; } catch (_) { }
        sess = { user: { id: uid }, offline: true };
      } else {
        sess = await askLogin();
      }
    }
    /* الهوية اللي الصفحة اتبنت عليها تتسجّل على كل مسار، مش على مسار me() الناجح بس.
       مسار offline (السحب نجح و me() ما ردّش) كان بيبني واجهة الأمين من الكاش بدون ما
       يسجّل uid — فتبديل الحساب بعدها مكانش بيلاقي حاجة يقارن بها. (Muse REV-029) */
    const bootUid = sess && sess.user && sess.user.id ? String(sess.user.id) : '';
    if (bootUid) {
      const prevUid = readSessionUid();
      if (prevUid && prevUid !== bootUid) {
        /* التطبيق اتبنى لحساب، والجلسة بقت لحساب تاني: مفيش تبديل دور في الذاكرة */
        dropMe(); dropScope(); dropSessionUid(); saveSessionUid(bootUid);
        /* الخروج وتبديل الحساب بيجمّدوا الطابور لحسابه (مفتاح مربوط بالحساب) — ما بيتمسحش */
        hardReload();
        return null;
      }
      saveSessionUid(bootUid);
    }
    /* نبدأ سحب البيانات في نفس لحظة فحص الحساب: الطلبين بيتنفذوا مع بعض بدل ورا بعض.
       لو الحساب اتقفل أو اتلغى، الرد بيتلغى معاه ومش بيتستخدم. */
    /* على staging مفيش سحب مبكر: الدور لازم يثبت test_admin قبل أي قراءة بيانات */
    if (!offlineMode && !isStagingHost() && root.KTDB.startWarmPull) { try { root.KTDB.startWarmPull(); } catch (_) { /* تجاهل */ } }
    /* الدور: أمين الخدمة أو خادم. الحساب اللي مالوش ملف متربط مبيدخلش (القفل الافتراضي) */
    let me = null;
    if (offlineMode) me = offlineMe || cachedFor(sess && sess.user && sess.user.id);
    else try { me = await withTimeout(root.KTDB.me(), 15000, 'مفيش رد من السيرفر'); netDown = false; saveMe(me); if (sess && sess.user && sess.user.id) { saveScope(sess.user.id); saveSessionUid(sess.user.id); } }
    catch (e) {
      const offline = isNetErr(e);
      if (offline) netDown = true;
      /* النت قطع بعد ما التطبيق فتح: نكمل بالملف المحفوظ بدل شاشة الخطأ */
      const cached = offline ? cachedFor(sess && sess.user && sess.user.id) : null;
      if (cached) { offlineMode = true; me = cached; }
      else if (offline && root.KTDB && typeof root.KTDB.snapshotLoad === 'function') {
        /* مفيش ملف محفوظ في الكاش، بس فيه لقطة للحساب ده: دورها هو اللي يفتح التطبيق */
        const snap = await root.KTDB.snapshotLoad(sess && sess.user ? sess.user.id : '', { dataVersion: hooks.dataVersion });
        if (snap && snap.rec && snap.rec.me && snap.rec.me.role) { offlineMode = true; me = snap.rec.me; }
        else { showGate('config', 'مفيش اتصال بالسيرفر. اتأكد من النت. ولو مشروع Supabase متوقف (paused) بعد فترة بدون استخدام، رجّعه من لوحة Supabase وبعدها اضغط «حاول تاني».'); throw e; }
      }
      else {
        showGate('config', offline
          ? 'مفيش اتصال بالسيرفر. اتأكد من النت. ولو مشروع Supabase متوقف (paused) بعد فترة بدون استخدام، رجّعه من لوحة Supabase وبعدها اضغط «حاول تاني».'
          : 'تعذر التأكد من صلاحية حسابك. اتأكد من النت وافتح التطبيق تاني.');
        throw e;
      }
    }
    if (isStagingHost() && (me === 'legacy' || !me || me.role !== 'test_admin')) {
      showGate('staging', '🧪 دي نسخة staging (test-lab) — التحميل مقفول لغير حساب الاختبار (test_admin)، وبيانات الخدمة الحقيقية مش بتتعرض هنا. سجّل خروجك وادخل بحساب الاختبار، أو ارجع للنسخة الحقيقية.');
      throw new Error('staging_test_admin_only');
    }
    if (!me) {
      showGate('noprofile', 'حسابك لسه مش متربط بخادم. كلّم مدير النظام يربطه من الإعدادات ← حسابات الخدام، وبعدها اضغط «حاول تاني».');
      throw new Error('no_profile');
    }
    /* دور غير معروف = مفيش دور. 'legacy' معناه السيرفر ناقص باتش الأدوار،
       ومش معناه «أمين الخدمة» — القفل الافتراضي أحسن من صلاحية مش متأكدين منها. */
    if (me === 'legacy') {
      showGate('config', 'السيرفر لسه ناقص باتش الأدوار (supabase-patch-1.1.0.sql). كلّم مدير النظام يظبطه وبعدها اضغط «حاول تاني».');
      throw new Error('legacy_server');
    }
    if (root.KTRole && root.KTRole.set) root.KTRole.set(me);
    /* نطاق الطابور يتظبط قبل أي قراءة أو إرسال، وإلا طابور حساب قديم ممكن يترفع لحساب تاني */
    try {
      const scopeId = (sess && sess.user && sess.user.id) || readScope();
      if (root.KTData.setAccountScope) root.KTData.setAccountScope(scopeId);
    } catch (_) { }
    /* فتح بارد بدون إنترنت: مفيش سحب ممكن. اللقطة المحفوظة لهذا الحساب بنفس الدور هي اللي بتفتح التطبيق */
    if (offlineMode) {
      const snap = (root.KTDB && typeof root.KTDB.snapshotLoad === 'function') ? await root.KTDB.snapshotLoad(bootUid, { dataVersion: hooks.dataVersion }) : { rec: null };
      const rec = snap && snap.rec;
      if (rec && String(rec.role) === String(me.role)) {
        /* نفس مسار init: اللقطة، ثم المعلّق، ثم hooks — مش رجوع مبكر بيسيب الشغل المعلّق مخفي */
        let snapInfo = null;
        try {
          snapInfo = await root.KTData.initFromSnapshot(Object.assign({ which: snap.which }, rec), hooks);
        } catch (openErr) {
          /* اللقطة الحالية فشلت في الفتح: بنجرّب الاحتياطي صراحةً قبل ما نستسلم */
          let prev = null;
          try { prev = await root.KTDB.snapshotLoad(bootUid, { forcePrev: true, dataVersion: hooks.dataVersion }); } catch (_) { prev = null; }
          /* الاحتياطي كمان لازم يكون بنفس الدور: لقطة أمين قديمة ما تفتحش في واجهة خادم */
          if (prev && prev.rec && String(prev.rec.role) === String(me.role)) {
            try { snapInfo = await root.KTData.initFromSnapshot(Object.assign({ which: 'prev' }, prev.rec), hooks); } catch (_) { snapInfo = null; }
          } else if (prev && prev.rec) {
            showGate('config', 'النسخة المحفوظة على الجهاز تبع دور تاني، مش هتفتح هنا. اتأكد من النت وافتح التطبيق تاني.');
            throw openErr;
          }
          if (!snapInfo) {
            showGate('config', 'النسخة المحفوظة على الجهاز مش مقروءة. اتأكد من النت وافتح التطبيق تاني.');
            throw openErr;
          }
        }
        /* فتح من لقطة لحساب اتبدّل في النص: نفس الرفض، مش شاشة مخلوطة */
        if (snapInfo && snapInfo.source === 'scope-changed') {
          showGate('config', 'الحساب اتغيّر أثناء فتح النسخة المحفوظة. اتأكد من النت وافتح التطبيق تاني.');
          throw new Error('snapshot: scope changed during open');
        }
        document.body.classList.add('is-offline');
        try { document.body.classList.add('from-snapshot'); } catch (_) { }
        try { toast('مفيش إنترنت — بتشوف بيانات آخر مزامنة.'); } catch (_) { }
        installAuthWatch();
        const back = () => { if (navigator.onLine !== false) { removeEventListener('online', back); location.reload(); } };
        try { addEventListener('online', back); } catch (_) { }
        try { root.dispatchEvent(new CustomEvent('kt:snapshot-open', { detail: { at: rec.at, which: snap.which, role: rec.role } })); } catch (_) { }
        watchReturnWhileOffline();   /* الحدث online هو اللي بيجدّد؛ لو ضاع، الرجوع بيعمل شغله */
        return snapInfo;
      }
      /* مفيش لقطة: بنكمّل المسار القديم. لو الذاكرة المحلية كفاية التطبيق بيفتح، ولو لأ بيقول السبب بنفسه */
    }
    const info = await origInit(hooks);
    /* الإقلاع اترفض لأن الحساب اتبدّل: مفيش أي أثر جانبي يبدأ بعد كده — لا مراقب ولا مزامنة */
    if (info && info.source === 'scope-changed') return info;
    installAuthWatch();   /* المراقب قبل الفرعين: التحميل بدون نت برضه بيراقب تبديل الحساب */
    if (offlineMode) {
      /* وضع بدون إنترنت: البيانات المحفوظة ظاهرة، والمزامنة تبدأ لما النت يرجع */
      try { document.body.classList.add('is-offline'); } catch (_) { }
      try { toast('مفيش إنترنت — بتشوف آخر بيانات محفوظة على الجهاز.'); } catch (_) { }
      const back = () => { if (navigator.onLine !== false) { removeEventListener('online', back); location.reload(); } };
      try { addEventListener('online', back); } catch (_) { }
      watchReturnWhileOffline();
    } else startSync();
    return info;
  };

  /* ---------- مراقب الجلسة ----------
     بيتثبّت على كل مسار تحميل، مش جوه startSync بس: التحميل بدون إنترنت (pull نجح،
     me() ما ردّش) كان بيبني التطبيق من غير مراقب خالص، فتبديل الحساب في تاب تاني
     مكانش بيوصل للصفحة دي. (Muse REV-029) */
  let authWatched = false;
  function installAuthWatch() {
    if (authWatched) return;
    authWatched = true;
    root.KTDB.onAuthState((ev, sess) => {
      /* أول إشعار بعد الاشتراك بيوصف الجلسة الحالية: نفس المقارنة، وإلا صفحة
         اتبنت على حساب قديم تفضل واقفة عليه */
      if (ev === 'INITIAL_SESSION') {
        const uid0 = sess && sess.user && sess.user.id ? String(sess.user.id) : '';
        const was0 = readSessionUid();
        /* إشعار «مفيش جلسة» والسيرفر مش موجود مش معناه إن الجهاز اتسجّل خروجه:
           الهوية المحفوظة بتفضل، والتطبيق بيفضل فاتح على آخر نسخة. (FIX-048) */
        if (!uid0 && (netDown || (root.navigator && root.navigator.onLine === false)) && was0) return;
        if (!uid0) { dropMe(); dropScope(); dropSessionUid(); hardReload(); return; }
        if (was0 && uid0 !== was0) {
          dropMe(); dropScope(); dropSessionUid(); saveSessionUid(uid0);
        /* الخروج وتبديل الحساب بيجمّدوا الطابور لحسابه (مفتاح مربوط بالحساب) — ما بيتمسحش */
          hardReload();
          return;
        }
        if (!was0) saveSessionUid(uid0);
        return;
      }
      if (ev === 'SIGNED_OUT') {
        /* مش خروج: السيرفر مش موجود. الهوية المحفوظة والنسخة بتفضل، والتطبيق بيفضل فاتح
           على آخر بيانات لحد ما النت يرجع. (FIX-048) */
        if (!explicitSignOut && (netDown || (root.navigator && root.navigator.onLine === false))) return;
        /* مفيش شاشة دخول فوق تطبيق شغّال: التطبيق اللي تحت لسه فيه دور وبيانات
           الحساب القديم، فأي دخول بعدها كان بيستخدمهم. الخروج = تحميل جديد دايمًا. */
        dropMe();
        dropScope();
        dropSessionUid();
        /* الطابور بيتجمّد لحسابه: الخروج ما بيمسحش شغل ما اترفعش (قرار Abn) */
        try { if (syncTimer) { clearInterval(syncTimer); syncTimer = null; } } catch (_) { }
        hardReload();
        return;
      }
      /* أي تغيير في صاحب الجلسة على نفس الصفحة = تحميل جديد، مش تبديل دور في الذاكرة */
      if (ev === 'SIGNED_IN' || ev === 'USER_UPDATED') {
        const uid = sess && sess.user && sess.user.id ? String(sess.user.id) : '';
        const was = readSessionUid();
        if (uid && was && uid !== was) {
          dropMe();
          dropScope();
          saveSessionUid(uid);
        /* الخروج وتبديل الحساب بيجمّدوا الطابور لحسابه (مفتاح مربوط بالحساب) — ما بيتمسحش */
          hardReload();
        } else if (uid && !was) {
          saveSessionUid(uid);
        }
      }
    });
  }

  /* ---------- المزامنة اللحظية ---------- */
  let syncStarted = false, syncTimer = null;
  function startSync() {
    if (syncStarted) return;
    syncStarted = true;
    clearReturnReload();   /* إقلاع أونلاين حقيقي: العلامة اللي بتمنع حلقة التحميل بتتشال هنا */
    try { root.KTDB.startRealtime(); } catch (_) { /* تجاهل */ }
    installAuthWatch();
    window.addEventListener('online', () => { try { root.KTDB.notifyChanged(); } catch (_) { /* تجاهل */ } });
    /* لما التطبيق يرجع من الخلفية (موبايل): نسحب أحدث بيانات، لأن الـ websocket ممكن يكون اتقطع وإشعارات ضاعت */
    document.addEventListener('visibilitychange', () => { if (!document.hidden) { try { root.KTDB.notifyChanged(); } catch (_) { /* تجاهل */ } } });
    /* مزامنة احتياطية كل 5 دقايق والتطبيق مفتوح، لو إشعار لحظي ضاع */
    if (syncTimer) clearInterval(syncTimer);
    syncTimer = setInterval(() => { if (!document.hidden) { try { root.KTDB.notifyChanged(); } catch (_) { /* تجاهل */ } } }, 5 * 60000);
  }

  /* ---------- الرجوع للمقدمة والتطبيق متفتح على نسخة محفوظة ----------
     التطبيق اللي فتح من غير نت بيتجدّد بحدث online: النت يرجع ← الصفحة تتحمّل من جديد.
     لو النت رجع والتطبيق في الخلفية، الحدث بيضيع (وده اللي تعليق startSync نفسه بيحذّر
     منه: السوكيت بيتقطع والإشعارات بتضيع)، والصفحة تفضل على النسخة المحفوظة وهي مش
     عارفة إنها بقت متصلة. الرجوع للمقدمة بيعمل اللي الحدث كان هيعمله: تحميل جديد.
     الحرّاس مهمين أكتر من التحميل نفسه: تحميل صفحة فيها شغل لسه ما اترفعش أو نص مكتوب
     أسوأ من قائمة قديمة. والعلامة في sessionStorage هي اللي بتمنع الحلقة: التحميل بيرجّع
     الصفحة على نفس الحالة (نسخة محفوظة و«متصلة»)، فمن غير علامة بتفضل تحمّل نفسها. */
  const RETURN_RELOAD_KEY = 'kt-return-reload-v1';
  let returnReloadArmed = true;
  let returnWatchBound = false;
  function clearReturnReload() { returnReloadArmed = true; try { sessionStorage.removeItem(RETURN_RELOAD_KEY); } catch (_) { } }
  function watchReturnWhileOffline() {
    if (returnWatchBound) return;   /* مستمع واحد: الفرعين بيستدعوها */
    returnWatchBound = true;
    /* أول رد ناجح من السيرفر بيشيل العلامة: صفحة عدّت مرة تقدر تتجدّد في الرجوع الجاي، وصفحة ما
       عدّتش ما بتقدرش تدخل حلقة لأنها ما بتشيلش العلامة أصلًا. */
    try { root.__ktServerAnswered = clearReturnReload; } catch (_) { }
    try { returnReloadArmed = sessionStorage.getItem(RETURN_RELOAD_KEY) !== '1'; } catch (_) { returnReloadArmed = true; }
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible') return;   /* الخروج مش وقته: التحميل وقتها بيضيّع مكانه */
      if (!returnReloadArmed) return;
      if (navigator.onLine === false) return;
      if (!document.body.classList.contains('from-snapshot')) return;
      /* الحرّاس: أي شغل لسه على الجهاز، أو نص مكتوب، أو نافذة مفتوحة ← ما نحمّلش */
      try { if (root.KTData && root.KTData.pendingInfo && (root.KTData.pendingInfo().count || 0) > 0) return; } catch (_) { return; }
      try { if (root.KTDrafts && typeof root.KTDrafts.list === 'function' && root.KTDrafts.list().length > 0) return; } catch (_) { return; }
      if (document.querySelector('dialog[open]')) return;
      returnReloadArmed = false;
      try { sessionStorage.setItem(RETURN_RELOAD_KEY, '1'); } catch (_) { }
      location.reload();
    });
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
      '<div class="card-head"><div class="dv-ic">' + ICON + '</div><div><h3>الحساب</h3>' +
      '' +
      '<div class="dv-st ok">مسجل دخول: <b dir="ltr">' + (email ? email.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])) : '—') + '</b></div>' +
      (root.KTRole ? root.KTRole.cardHtml() : '') +
      '<details class="set-more"><summary>تفاصيل</summary><p class="muted small">البيانات على السحابة بالصور، وأي تعديل بيظهر عند الباقي في ثواني. محتاج نت للقراءة والحفظ.</p></details>';
    /* الخروج آخر حاجة في صفحة الإعدادات، تحت «إعادة الضبط» — مش جوه كارت الحساب. */
    const view = $('settingsView');
    if (view) {
      let bottom = $('settingsSignOut');
      if (!bottom) { bottom = document.createElement('div'); bottom.id = 'settingsSignOut'; bottom.className = 'panel data-panel'; view.appendChild(bottom); }
      else view.appendChild(bottom);
      bottom.innerHTML = '<div class="lk-actions"><button class="secondary-btn" id="cloudSignOut">خروج</button></div>';
    }
    if (root.KTRole && root.KTRole.wireCard) root.KTRole.wireCard(card);
    const out = $('cloudSignOut');
    if (out) out.onclick = async () => {
      /* الخروج ما بيمسحش طابور ما اترفعش: لو فيه معلّق، الحوار بيقول عدده قبل ما يخرج */
      let pendingNow = 0;
      try { pendingNow = (root.KTData && root.KTData.pendingInfo) ? (root.KTData.pendingInfo().count || 0) : 0; } catch (_) { pendingNow = 0; }
      const outMsg = pendingNow
        ? 'فيه ' + pendingNow + (pendingNow === 1 ? ' تعديل' : ' تعديلات') + ' لسه ما اترفعش. لو خرجت، هيفضل محفوظ على الجهاز ويرجع لما تدخل بنفس الحساب. تخرج؟'
        : 'هتسجّل خروجك من الجهاز ده بس. البيانات على السحابة مش هتتأثر.';
      const ok = root.askDialog ? await root.askDialog({ title: 'تسجيل الخروج', message: outMsg, okText: 'تسجيل الخروج', cancelText: 'إلغاء' }) : true;
      if (!ok) return;
      explicitSignOut = true;
      await root.KTDB.signOut();
      location.reload();
    };
  }
  document.addEventListener('click', e => {
    if (e.target.closest && e.target.closest('[data-view="settings"]')) setTimeout(renderCard, 120);
  });
  window.addEventListener('kt:ready', () => setTimeout(renderCard, 400));

  root.KTCloudAuth = { showGate, hideGate, renderCard, sessionUid: readSessionUid, dropSessionUid };
})(window);
