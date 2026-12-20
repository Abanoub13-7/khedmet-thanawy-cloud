/* خدمة ثانوي — قفل التطبيق (app-lock.js)
 *
 * ما يفعله: شاشة قفل برمز PIN (4 إلى 8 أرقام) تظهر عند فتح التطبيق وبعد غيابه عن الشاشة مدة تختارها.
 * ما لا يفعله (مكتوب بصراحة في الإعدادات أيضًا):
 *   - يقفل الواجهة فقط، ولا يشفّر البيانات. البيانات تبقى في IndexedDB على الجهاز بدون تشفير.
 *     من يفتح أدوات المطوّر أو يملك الجهاز مفتوحًا ويعرف الطريق يقدر يقرأها.
 *   - لا يوجد خادم، فلا يوجد استرجاع من «الشركة». الاسترجاع بكود استرجاع يُعرض مرة واحدة عند التفعيل،
 *     أو بانتظار مدة (10 دقايق) ثم إلغاء القفل. في الحالتين لا تُمسح أي بيانات.
 * التخزين: localStorage 'kt-app-lock-v1' (على هذا الجهاز فقط ولا يدخل في النسخ الاحتياطي، فاستعادة نسخة
 *   على جهاز آخر لا تقفلك بقفل غير معروف). لا يُخزَّن الرمز ولا كود الاسترجاع نفسهما، فقط PBKDF2-SHA256 مع ملح. */
(function (root) {
  'use strict';
  const KEY = 'kt-app-lock-v1', SS = 'kt-app-unlocked';
  const ITER = 200000, MIN = 4, MAX = 8, RESET_WAIT_MIN = 10;
  const AUTO = { now: ['كل مرة أفتح فيها التطبيق', 0], m2: ['بعد دقيقتين خارج التطبيق', 2], m10: ['بعد 10 دقايق خارج التطبيق', 10] };
  const enc = new TextEncoder(), $ = id => document.getElementById(id);
  let hiddenAt = 0, overlay = null, entered = '', mode = 'pin', busy = false, unlockedAt = 0;

  const b64 = u => { let s = ''; u.forEach(x => { s += String.fromCharCode(x); }); return btoa(s); };
  const unb64 = t => { const s = atob(t), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u; };
  const norm = p => String(p == null ? '' : p).replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[۰-۹]/g, d => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d)).trim();
  const normCode = c => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  function rec() { try { const r = JSON.parse(localStorage.getItem(KEY) || 'null'); return r && r.hash && r.salt ? r : null; } catch (_) { return null; } }
  function save(r) { localStorage.setItem(KEY, JSON.stringify(r)); }
  const isEnabled = () => !!rec();
  function pinError(p) {
    p = norm(p);
    if (!/^\d+$/.test(p)) return 'الرمز أرقام فقط.';
    if (p.length < MIN || p.length > MAX) return 'الرمز من ' + MIN + ' إلى ' + MAX + ' أرقام.';
    if (/^(\d)\1+$/.test(p)) return 'الرمز ضعيف (رقم واحد مكرر). اختار رمز تاني.';
    return null;
  }
  async function derive(text, salt) {
    if (!root.crypto || !root.crypto.subtle) throw new Error('التشفير مش متاح هنا. افتح التطبيق من الرابط الآمن (HTTPS).');
    const k = await root.crypto.subtle.importKey('raw', enc.encode(text), 'PBKDF2', false, ['deriveBits']);
    return new Uint8Array(await root.crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: ITER, hash: 'SHA-256' }, k, 256));
  }
  const eq = (a, b) => { if (a.length !== b.length) return false; let r = 0; for (let i = 0; i < a.length; i++) r |= a[i] ^ b[i]; return r === 0; };
  async function hashOf(text) { const salt = root.crypto.getRandomValues(new Uint8Array(16)); return { salt: b64(salt), hash: b64(await derive(text, salt)) }; }
  async function matches(text, salt, hash) { return eq(await derive(text, unb64(salt)), unb64(hash)); }
  function makeRecovery() {
    const A = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789', u = root.crypto.getRandomValues(new Uint8Array(12));
    const s = Array.from(u, x => A[x % A.length]).join(''); return s.slice(0, 4) + '-' + s.slice(4, 8) + '-' + s.slice(8, 12);
  }

  /* ---------- محاولات فاشلة (تُحفظ فتبقى بعد إعادة التحميل) ---------- */
  function throttle() { const r = rec(); return r && r.lockedUntil && r.lockedUntil > Date.now() ? Math.ceil((r.lockedUntil - Date.now()) / 1000) : 0; }
  function failed() { const r = rec(); if (!r) return; r.fails = (r.fails || 0) + 1; if (r.fails >= 5) r.lockedUntil = Date.now() + Math.min(900, 15 * Math.pow(2, r.fails - 5)) * 1000; save(r); }
  function okAttempt() { const r = rec(); if (!r) return; r.fails = 0; r.lockedUntil = 0; save(r); }

  /* ---------- واجهة برمجية ---------- */
  async function setup(pin, auto) {
    const e = pinError(pin); if (e) throw new Error(e);
    const code = makeRecovery(), p = await hashOf(norm(pin)), rc = await hashOf(normCode(code));
    save({ v: 1, algo: 'PBKDF2-SHA256', iter: ITER, len: norm(pin).length, salt: p.salt, hash: p.hash, rsalt: rc.salt, rhash: rc.hash, auto: AUTO[auto] ? auto : 'm2', createdAt: new Date().toISOString(), fails: 0, lockedUntil: 0, resetAt: 0 });
    try { sessionStorage.setItem(SS, String(Date.now())); } catch (_) { }
    return { recoveryCode: code };
  }
  async function verify(pin) { const r = rec(); if (!r) return true; if (throttle()) return false; const ok = await matches(norm(pin), r.salt, r.hash); if (ok) okAttempt(); else failed(); return ok; }
  async function changePin(oldPin, newPin) {
    const e = pinError(newPin); if (e) throw new Error(e);
    if (!(await verify(oldPin))) throw new Error('الرمز الحالي غلط.');
    const r = rec(), p = await hashOf(norm(newPin)); Object.assign(r, { salt: p.salt, hash: p.hash, len: norm(newPin).length }); save(r);
  }
  async function newRecovery(pin) {
    if (!(await verify(pin))) throw new Error('الرمز غلط.');
    const code = makeRecovery(), rc = await hashOf(normCode(code)), r = rec(); r.rsalt = rc.salt; r.rhash = rc.hash; save(r); return code;
  }
  async function disable(pin) { if (!(await verify(pin))) throw new Error('الرمز غلط.'); remove(); }
  function remove() { localStorage.removeItem(KEY); try { sessionStorage.removeItem(SS); } catch (_) { } document.documentElement.classList.remove('kt-locked'); if (overlay) overlay.hidden = true; }
  async function recover(code) { const r = rec(); if (!r) return true; if (throttle()) return false; const ok = await matches(normCode(code), r.rsalt, r.rhash); if (ok) remove(); else failed(); return ok; }
  function startReset() { const r = rec(); if (!r) return 0; if (!r.resetAt) { r.resetAt = Date.now() + RESET_WAIT_MIN * 60000; save(r); } return r.resetAt; }
  function resetLeftMs() { const r = rec(); return r && r.resetAt ? Math.max(0, r.resetAt - Date.now()) : -1; }
  function finishReset() { if (resetLeftMs() === 0) { remove(); return true; } return false; }
  function cancelReset() { const r = rec(); if (r) { r.resetAt = 0; save(r); } }
  function setAuto(a) { const r = rec(); if (r && AUTO[a]) { r.auto = a; save(r); } }
  const getAuto = () => (rec() || {}).auto || 'm2';

  /* ---------- البصمة / الوجه (WebAuthn، اختياري، والرمز يفضل الأساس) ----------
   * بنطلب من الموبايل «تحقق المستخدم» (بصمة أو وجه أو قفل الشاشة) عن طريق مفتاح منصة محفوظ على الجهاز نفسه.
   * مفيش خادم: الاستجابة بتتفحص محليًا بس (نوع العملية والـ challenge والـ origin)، والتوقيع نفسه مش بيتفحص. يعني هو بوابة محلية زي القفل نفسه.
   * الرمز يفضل شغال دايمًا، ولو البصمة فشلت أو اتلغت تقدر تكتب الرمز. */
  const b64u = u => b64(u).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const bioOn = () => { const r = rec(); return !!(r && r.bio && r.bio.id); };
  async function bioSupported() {
    try { return !!(root.isSecureContext && root.PublicKeyCredential && navigator.credentials && root.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable && await root.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()); } catch (_) { return false; }
  }
  async function bioEnable(pin) {
    if (!(await verify(pin))) throw new Error('الرمز غلط.');
    if (!(await bioSupported())) throw new Error('الموبايل أو المتصفح ده مش بيدعم البصمة هنا. استخدم الرمز.');
    const ch = root.crypto.getRandomValues(new Uint8Array(32)), uid = root.crypto.getRandomValues(new Uint8Array(16));
    let cred; try {
      cred = await navigator.credentials.create({ publicKey: { rp: { name: 'خدمة ثانوي', id: root.location.hostname }, user: { id: uid, name: 'خدمة ثانوي', displayName: 'خدمة ثانوي' }, challenge: ch, pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }], authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'discouraged' }, timeout: 60000, attestation: 'none' } });
    } catch (e) { throw new Error(e && e.name === 'NotAllowedError' ? 'اتلغت العملية أو فشل التحقق. حاول تاني.' : 'مقدرتش أفعّل البصمة على الجهاز ده.'); }
    if (!cred || !cred.rawId) throw new Error('مقدرتش أفعّل البصمة على الجهاز ده.');
    const r = rec(); r.bio = { id: b64(new Uint8Array(cred.rawId)), at: new Date().toISOString() }; save(r); return true;
  }
  function bioDisable() { const r = rec(); if (r) { delete r.bio; save(r); } }
  async function bioUnlock() {
    const r = rec(); if (!r || !r.bio) return false;
    const ch = root.crypto.getRandomValues(new Uint8Array(32));
    let a; try { a = await navigator.credentials.get({ publicKey: { challenge: ch, allowCredentials: [{ type: 'public-key', id: unb64(r.bio.id), transports: ['internal'] }], userVerification: 'required', rpId: root.location.hostname, timeout: 60000 } }); } catch (_) { return false; }
    try { const cd = JSON.parse(new TextDecoder().decode(a.response.clientDataJSON)); return cd.type === 'webauthn.get' && cd.challenge === b64u(ch) && cd.origin === root.location.origin; } catch (_) { return false; }
  }
  let bioTried = false;
  async function tryBio(auto) {
    if (!bioOn() || busy || throttle() || (mode !== 'pin' && mode !== 'bio') || (overlay && overlay.hidden)) return;
    busy = true; const ok = await bioUnlock().catch(() => false); busy = false;
    if (ok) { okAttempt(); unlocked(); return; }
    const sub = $('ktlSub'); if (sub && !auto && (mode === 'pin' || mode === 'bio')) { sub.classList.add('err'); sub.textContent = 'البصمة مأخدتش. جرب تاني أو ادخل بالحساب.'; }
  }

  /* ---------- شاشة القفل ---------- */
  /* الشاشة موجودة جاهزة في index.html عشان تظهر فورًا قبل تشغيل التطبيق. لو مش موجودة (نسخة قديمة) نعملها. */
  function build() {
    if (overlay) return overlay;
    overlay = document.getElementById('ktLock');
    if (!overlay) {
      overlay = document.createElement('div'); overlay.id = 'ktLock'; overlay.className = 'ktl'; overlay.setAttribute('role', 'dialog'); overlay.setAttribute('aria-modal', 'true'); overlay.setAttribute('aria-label', 'قفل التطبيق');
      document.body.appendChild(overlay);
    }
    if (!overlay.__wired) { overlay.addEventListener('click', onClick); overlay.__wired = 1; }
    return overlay;
  }
  function dots(len, n) { let h = ''; for (let i = 0; i < len; i++) h += '<i class="' + (i < n ? 'on' : '') + '"></i>'; return h; }
  function pad() { return ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', 'del'].map(k => k === '' ? '<span></span>' : k === 'del' ? '<button type="button" class="ktl-k del" data-k="del" aria-label="مسح رقم">&#9003;</button>' : '<button type="button" class="ktl-k" data-k="' + k + '">' + k + '</button>').join(''); }
  function head(sub) { return '<img class="ktl-logo" src="assets/logo-khedmet-thanawy-sm.png" alt="" width="84" height="84"><h2>خدمة ثانوي</h2><p class="ktl-sub" id="ktlSub">' + sub + '</p>'; }
  /* شاشة القفل بالبصمة فقط (الدخول بالحساب بيحصل في شاشة تسجيل الدخول، فمفيش رمز يتكتب هنا) */
  function showBio(msg) {
    mode = 'bio'; entered = ''; const r = rec(); if (!r) return; build(); overlay.hidden = false;
    overlay.innerHTML = '<div class="ktl-card">' + head(msg || 'افتح التطبيق بالبصمة') +
      '<button type="button" class="ktl-btn" data-k="bio">افتح بالبصمة</button>' +
      '<button type="button" class="ktl-link" data-k="acct">البصمة مش شغالة؟ ادخل بالإيميل والباسورد</button></div>';
    if (!bioTried) { bioTried = true; setTimeout(() => tryBio(true), 350); }
  }
  function showAcct() {
    mode = 'acct'; build();
    overlay.innerHTML = '<div class="ktl-card">' + head('ادخل بحساب الخادم عشان تفتح القفل') +
      '<label class="ktl-lab" for="ktlEmail">الإيميل</label><input id="ktlEmail" class="ktl-in" dir="ltr" type="email" autocomplete="username" style="font-size:16px">' +
      '<label class="ktl-lab" for="ktlPw">كلمة السر</label><input id="ktlPw" class="ktl-in" dir="ltr" type="password" autocomplete="current-password" style="font-size:16px">' +
      '<button type="button" class="ktl-btn" data-k="acctgo">دخول</button>' +
      '<button type="button" class="ktl-link" data-k="back">رجوع</button></div>';
    /* إظهار/إخفاء كلمة السر بنفس طريقة باقي الشاشات (pw-eye.js): بيغيّر نوع الحقل بس، وبيبدأ مخفي */
    if (root.KTPwEye && $('ktlPw')) root.KTPwEye.attach($('ktlPw'));
  }
  function showPin(msg) {
    { const r0 = rec(); if (r0 && r0.bio) return showBio(msg); }
    mode = 'pin'; entered = ''; const r = rec(); if (!r) return; build(); overlay.hidden = false;
    overlay.innerHTML = '<div class="ktl-card">' + head(msg || 'اكتب الرمز عشان تفتح') + '<div class="ktl-dots" id="ktlDots" dir="ltr">' + dots(r.len, 0) + '</div><div class="ktl-pad" dir="ltr">' + pad() + '</div>' + (r.bio ? '<button type="button" class="ktl-bio" data-k="bio"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4a6 6 0 0 0-6 6v2M12 4a6 6 0 0 1 6 6v3.5c0 2-.5 3.5-1.5 5M9 10a3 3 0 0 1 6 0v3.5c0 2-.5 3.5-1.5 5M12 10v4c0 1.5-.3 3-1 4.5M6 15c0 1.6-.3 3-.9 4"/></svg>افتح بالبصمة أو الوجه</button>' : '') + '<button type="button" class="ktl-link" data-k="forgot">نسيت الرمز؟</button></div>';
    tickThrottle(); if (r.bio && !bioTried) { bioTried = true; setTimeout(() => tryBio(true), 350); }
  }
  function tickThrottle() { const s = throttle(), sub = $('ktlSub'); if (!sub || mode !== 'pin') return; if (s) { sub.textContent = 'محاولات كتير غلط. استنى ' + s + ' ثانية.'; sub.classList.add('err'); setTimeout(tickThrottle, 1000); } else if (sub.classList.contains('err') && /استنى/.test(sub.textContent)) { sub.textContent = 'اكتب الرمز عشان تفتح'; sub.classList.remove('err'); } }
  function showForgot() {
    mode = 'forgot'; build();
    const left = resetLeftMs();
    overlay.innerHTML = '<div class="ktl-card">' + head('نسيت الرمز؟ بياناتك مش هتتمسح في أي حالة.') +
      '<label class="ktl-lab" for="ktlCode">كود الاسترجاع (اتعرض لك مرة واحدة وقت التفعيل)</label><input id="ktlCode" class="ktl-in" dir="ltr" autocomplete="off" autocapitalize="characters" placeholder="XXXX-XXXX-XXXX" maxlength="14">' +
      '<button type="button" class="ktl-btn" data-k="code">استرجاع بالكود</button>' +
      '<div class="ktl-or">أو</div>' +
      '<div class="ktl-wait" id="ktlWait">' + (left < 0 ? '<p>لو ضاع الكود: ابدأ انتظار ' + RESET_WAIT_MIN + ' دقايق، وبعدها تقدر تلغي القفل. بياناتك تفضل زي ما هي.</p><button type="button" class="ktl-btn ghost" data-k="wait">ابدأ الانتظار</button>' : '') + '</div>' +
      '<button type="button" class="ktl-link" data-k="back">رجوع</button></div>';
    if (left >= 0) tickWait();
  }
  function tickWait() {
    const el = $('ktlWait'); if (!el || mode !== 'forgot') return; const left = resetLeftMs();
    if (left < 0) return;
    if (left === 0) { el.innerHTML = '<p>خلص الانتظار. تقدر تلغي القفل دلوقتي (بياناتك سليمة)، وبعدها تفعّله تاني من الإعدادات.</p><button type="button" class="ktl-btn" data-k="finish">إلغاء القفل</button><button type="button" class="ktl-link" data-k="cancelwait">إلغاء الانتظار</button>'; return; }
    const m = Math.floor(left / 60000), s = Math.floor(left % 60000 / 1000);
    el.innerHTML = '<p>الانتظار شغال: فاضل <b dir="ltr">' + m + ':' + String(s).padStart(2, '0') + '</b></p><button type="button" class="ktl-link" data-k="cancelwait">إلغاء الانتظار</button>'; setTimeout(tickWait, 1000);
  }
  function unlocked() { try { sessionStorage.setItem(SS, String(Date.now())); } catch (_) { } document.documentElement.classList.remove('kt-locked'); if (overlay) { overlay.hidden = true; overlay.innerHTML = ''; } entered = ''; unlockedAt = Date.now(); hiddenAt = 0; }
  async function onClick(e) {
    const b = e.target.closest('[data-k]'); if (!b) return; const k = b.dataset.k;
    if (busy && (k === 'acct' || k === 'back')) busy = false;   /* لو نافذة البصمة معلقة، رابط الدخول بالحساب يفضل شغال */
    if (busy) return;
    if (k === 'bio') return tryBio(false);
    if (k === 'acct') return showAcct();
    if (k === 'acctgo') {
      const em = $('ktlEmail').value, pw = $('ktlPw').value, sub = $('ktlSub'); if (!em || !pw) { sub.textContent = 'اكتب الإيميل وكلمة السر.'; sub.classList.add('err'); return; }
      busy = true; sub.classList.remove('err'); sub.textContent = 'جارٍ التحقق…';
      try {
        await root.KTDB.signIn(em, pw);
        /* الدخول من شاشة القفل ما يفتحش القفل على أي حساب: لازم يكون نفس الحساب اللي
           التطبيق اللي تحت اتبنى عليه، وإلا واجهة وبيانات حساب تاني تفضل معروضة. (Muse REV-029) */
        let uid = '';
        try { const s = await root.KTDB.session(); uid = s && s.user && s.user.id ? String(s.user.id) : ''; } catch (_) { uid = ''; }
        const want = root.KTCloudAuth && root.KTCloudAuth.sessionUid ? String(root.KTCloudAuth.sessionUid() || '') : '';
        if (want && uid && uid !== want) {
          busy = false;
          if (root.KTCloudAuth && root.KTCloudAuth.dropSessionUid) root.KTCloudAuth.dropSessionUid();
          root.toast && root.toast('الحساب اللي دخل مش الحساب اللي التطبيق فاتح عليه. بنعيد التحميل بالحساب الجديد.');
          try { location.replace(location.pathname + location.search); } catch (_) { location.reload(); }
          return;
        }
        busy = false; remove(); root.toast && root.toast('اتفتح القفل. فعّل البصمة تاني من الإعدادات.'); return;
      }
      catch (er) { busy = false; if (root.KTPwEye) root.KTPwEye.reset($('ktlPw')); sub.classList.add('err'); sub.textContent = 'الإيميل أو كلمة السر غلط (أو مفيش نت).'; return; }
    }
    if (k === 'forgot') return showForgot(); if (k === 'back') return showPin();
    if (k === 'wait') { startReset(); return showForgot(); } if (k === 'cancelwait') { cancelReset(); return showForgot(); }
    if (k === 'finish') { if (finishReset()) { root.toast && root.toast('اتلغى القفل. بياناتك زي ما هي.'); } return; }
    if (k === 'code') {
      const v = $('ktlCode').value; busy = true; try { const ok = await recover(v); if (ok) { root.toast && root.toast('اتلغى القفل. فعّله تاني من الإعدادات برمز جديد.'); } else { const s = throttle(); const sub = $('ktlSub'); sub.textContent = s ? 'استنى ' + s + ' ثانية.' : 'الكود غلط.'; sub.classList.add('err'); } } catch (er) { $('ktlSub').textContent = er.message; } busy = false; return;
    }
    if (mode !== 'pin') return; const r = rec(); if (!r) return;
    if (throttle()) return tickThrottle();
    if (k === 'del') entered = entered.slice(0, -1); else if (/^\d$/.test(k) && entered.length < r.len) entered += k;
    const d = $('ktlDots'); if (d) d.innerHTML = dots(r.len, entered.length);
    if (entered.length === r.len) {
      busy = true; const pin = entered; let ok = false; try { ok = await verify(pin); } catch (er) { const sub = $('ktlSub'); if (sub) sub.textContent = er.message; }
      busy = false; if (ok) return unlocked();
      entered = ''; const card = overlay.querySelector('.ktl-card'); if (card) { card.classList.remove('shake'); void card.offsetWidth; card.classList.add('shake'); }
      const dd = $('ktlDots'); if (dd) dd.innerHTML = dots(r.len, 0); const sub = $('ktlSub'); if (sub) { sub.classList.add('err'); sub.textContent = throttle() ? 'محاولات كتير غلط. استنى ' + throttle() + ' ثانية.' : 'الرمز غلط. حاول تاني.'; if (throttle()) tickThrottle(); }
    }
  }
  function lock(msg) { if (!isEnabled()) return; bioTried = false; try { sessionStorage.removeItem(SS); } catch (_) { } document.documentElement.classList.add('kt-locked'); showPin(msg); }
  /* لوحة المفاتيح الفعلية (كمبيوتر) */
  document.addEventListener('keydown', e => {
    if (!overlay || !isEnabled() || overlay.hidden || mode !== 'pin' || busy) return; const t = e.target; if (t && /input|textarea/i.test(t.tagName)) return;
    if (/^\d$/.test(e.key)) { const b = overlay.querySelector('[data-k="' + e.key + '"]'); b && b.click(); } else if (e.key === 'Backspace') { const b = overlay.querySelector('[data-k="del"]'); b && b.click(); }
  });
  document.addEventListener('visibilitychange', () => {
    if (!isEnabled()) return;
    if (document.visibilityState === 'hidden') { hiddenAt = Date.now(); return; }
    const mins = (AUTO[getAuto()] || AUTO.m2)[1];
    /* لو رجع من نافذة البصمة/الوجه أو من ثانية غياب بعد ما فتح التطبيق، ما نقفلوش فورًا */
    const grace = Date.now() - unlockedAt < 4000;
    if (!grace && hiddenAt && Date.now() - hiddenAt >= mins * 60000 && (!overlay || overlay.hidden)) lock();
    hiddenAt = 0;
  });

  /* ---------- كارت الإعدادات ---------- */
  const ICON = '<div class="settings-icon" aria-hidden="true"><svg class="ico" aria-hidden="true" focusable="false"><use href="#i-shield"/></svg></div>';
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const NOTE = 'القفل بيمنع أي حد يفتح التطبيق من غير الرمز، لكنه مش تشفير: بياناتك على الموبايل نفسه بتفضل زي ما هي. يعني بيحميك من فضول الناس، مش من حد متخصص ماسك الموبايل مفتوح وعارف يدوّر في المتصفح.';
  function renderCard() {
    const card = $('lockCard'); if (!card) return; const on = isEnabled(), r = rec(), has = bioOn();
    const head = '<div class="settings-card nobox">' + ICON + '<div><h3>قفل التطبيق</h3>';
    if (!on) {
      card.innerHTML = head + '<p>البصمة بتفتح التطبيق على الجهاز ده. الدخول بالإيميل والباسورد زي ما هو.</p></div></div><div class="lk-actions"><button class="primary-btn" id="lkBioOn">فعّل البصمة</button></div><p class="muted small" id="lkBioMsg"></p>';
      $('lkBioOn').onclick = enableBioOnly;
      bioSupported().then(sup => { if (!sup && $('lkBioMsg')) { $('lkBioMsg').textContent = 'البصمة مش متاحة على الجهاز أو المتصفح ده (لازم الموقع يتفتح بـ HTTPS وعلى موبايل فيه بصمة أو قفل شاشة).'; $('lkBioOn').disabled = true; } });
      return;
    }
    if (!has) {
      card.innerHTML = head + '<p>فيه قفل قديم بالرمز مفعّل على الجهاز ده.</p></div></div><div class="lk-actions"><button class="secondary-btn" id="lkOff">إيقاف القفل القديم</button></div>';
      $('lkOff').onclick = async () => { const v = await root.askForm({ title: 'إيقاف القفل', message: 'اكتب الرمز الحالي. بياناتك مش بتتأثر.', okText: 'إيقاف', fields: [{ name: 'o', label: 'الرمز', type: 'password', required: true, inputMode: 'numeric', maxLength: MAX }] }); if (!v) return; try { await disable(v.o); root.toast && root.toast('اتوقف القفل'); renderCard(); } catch (e) { root.toast && root.toast(e.message); } };
      return;
    }
    card.innerHTML = head + '<p>البصمة شغّالة على الجهاز ده. بتتطلب: ' + esc(AUTO[r.auto || 'm2'][0]) + '.</p></div></div>' +
      '<div class="lk-actions"><button class="primary-btn" id="lkNow">قفل الآن</button><button class="secondary-btn" id="lkOff">إيقاف البصمة</button></div>' +
      '<label class="stack-label" for="lkAuto">يتقفل تاني<select id="lkAuto">' + Object.keys(AUTO).map(k => '<option value="' + k + '"' + (k === (r.auto || 'm2') ? ' selected' : '') + '>' + AUTO[k][0] + '</option>').join('') + '</select></label>';
    $('lkNow').onclick = () => lock();
    $('lkAuto').onchange = e => { setAuto(e.target.value); root.toast && root.toast('اتحفظ'); renderCard(); };
    $('lkOff').onclick = async () => {
      if (!await bioUnlock().catch(() => false)) { root.toast && root.toast('لازم تأكد بالبصمة الأول.'); return; }
      remove(); root.toast && root.toast('اتوقفت البصمة'); renderCard();
    };
  }
  /* تفعيل البصمة بدون رمز: بنعمل رمز عشوائي داخلي مش بيتعرض ومش بيتسأل عنه، والبصمة هي الوحيدة */
  async function enableBioOnly() {
    const btn = $('lkBioOn'); if (btn) btn.disabled = true;
    try {
      if (!(await bioSupported())) throw new Error('البصمة مش متاحة على الجهاز أو المتصفح ده.');
      const u = root.crypto.getRandomValues(new Uint32Array(2)); let pin = String(u[0]).padStart(10, '0').slice(-4) + String(u[1]).padStart(10, '0').slice(-4);
      if (/^(\d)\1+$/.test(pin)) pin = '73920461';
      await setup(pin, 'm2');
      try { await bioEnable(pin); } catch (e) { remove(); throw e; }
      root.toast && root.toast('اتفعّلت البصمة'); renderCard();
    } catch (e) { root.toast && root.toast(e.message || 'تعذر تفعيل البصمة'); renderCard(); }
  }
  async function showCode(code) {
    const box = document.createElement('div'); box.className = 'lk-code-wrap'; box.innerHTML = '<div class="lk-code" role="alertdialog" aria-modal="true" aria-label="كود الاسترجاع"><h3>كود الاسترجاع</h3><p>ده الكود اللي هيفتحلك لو نسيت الرمز. بيظهر مرة واحدة بس. اكتبه أو صوّره واحفظه بعيد عن الموبايل.</p><div class="lk-code-val" dir="ltr">' + esc(code) + '</div><div class="lk-actions"><button type="button" class="secondary-btn" id="lkCopy">نسخ</button><button type="button" class="secondary-btn" id="lkSave">تنزيل كملف</button></div><button type="button" class="primary-btn" id="lkDone">حفظته</button></div>';
    document.body.appendChild(box);
    $('lkCopy').onclick = async () => { try { await navigator.clipboard.writeText(code); root.toast && root.toast('اتنسخ'); } catch (_) { root.toast && root.toast('انسخه يدوي'); } };
    $('lkSave').onclick = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['كود استرجاع قفل تطبيق خدمة ثانوي: ' + code + '\n'], { type: 'text/plain' })); a.download = 'khedmet-thanawy-recovery-code.txt'; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500); };
    $('lkDone').onclick = () => box.remove();
  }

  function init() {
    build();
    renderCard();
    if (isEnabled()) {
      let fresh = false; try { fresh = !!sessionStorage.getItem(SS); } catch (_) { }
      const mins = (AUTO[getAuto()] || AUTO.m2)[1];
      if (fresh && mins > 0) { try { fresh = Date.now() - Number(sessionStorage.getItem(SS)) < 24 * 3600e3; } catch (_) { fresh = false; } } else fresh = false;
      if (fresh) { document.documentElement.classList.remove('kt-locked'); overlay.hidden = true; } else lock();
    } else if (overlay) overlay.hidden = true;
  }
  root.KTAppLock = { renderCard, bioSupported, bioEnable, bioDisable, bioUnlock, bioOn, isEnabled, setup, verify, changePin, newRecovery, disable, recover, startReset, resetLeftMs, finishReset, cancelReset, lock, pinError, renderCard, getAuto, setAuto, RESET_WAIT_MIN, _rec: rec };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
  window.addEventListener('kt:ready', renderCard);
  document.addEventListener('click', e => { if (e.target.closest && e.target.closest('[data-view="settings"]')) setTimeout(renderCard, 50); });
})(window);

