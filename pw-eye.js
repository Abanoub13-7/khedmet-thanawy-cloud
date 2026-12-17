/* خدمة ثانوي — زر إظهار/إخفاء كلمة السر (pw-eye.js)
 * طريقة واحدة لكل حقل كلمة سر في التطبيق: شاشة دخول السحابة، قفل التطبيق، حقول الرمز في الحوارات، وكلمة سر الدرايف.
 * الزر بيغيّر نوع الحقل بس: مفيش قراءة ولا نسخ ولا تسجيل للقيمة في أي مكان،
 * وبيبدأ مخفي دايمًا، وبيتصفّر عند أي محاولة دخول فاشلة.
 * الاستخدام: KTPwEye.attach(inputEl) → { reset(), input, button } */
(function (root) {
  'use strict';
  const SVG =
    '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false">' +
    '<path class="e-on" fill="currentColor" d="M12 5c-5.05 0-9 4.06-9 7s3.95 7 9 7 9-4.06 9-7-3.95-7-9-7zm0 11.6A4.6 4.6 0 1 1 12 7.4a4.6 4.6 0 0 1 0 9.2zm0-2.1a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z"/>' +
    '<path class="e-off" fill="currentColor" d="M3.3 4.7 4.7 3.3l16 16-1.4 1.4-2.7-2.7A10.7 10.7 0 0 1 12 19c-5.05 0-9-4.06-9-7 0-1.26 1.02-2.94 2.64-4.3L3.3 4.7zM12 16.6c1.05 0 2.02-.26 2.86-.71l-2.1-2.1a4.6 4.6 0 0 1-5.6-5.6L5.5 6.5C4.24 7.6 3.4 8.9 3.4 10c0 1.9 3.4 6.6 8.6 6.6zM12 5c5.05 0 9 4.06 9 7 0 1.06-.72 2.4-1.9 3.6l-1.5-1.5c.78-.86 1.24-1.66 1.4-2.1-.5-1.9-3.7-5.4-7-5.4-.6 0-1.19.09-1.75.26L8.8 5.34A10 10 0 0 1 12 5z"/>' +
    '</svg>';

  function set(btn, input, on) {
    input.type = on ? 'text' : 'password';
    btn.classList.toggle('is-on', !!on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    const lbl = on ? 'إخفاء كلمة السر' : 'إظهار كلمة السر';
    btn.setAttribute('aria-label', lbl);
    btn.setAttribute('title', lbl);
  }

  /* attach(input): يلفّ الحقل ويزرّ عليه زرًا واحدًا. لو الحقل متظبط قبل كده يرجّع نفس الواجهة. */
  function attach(input) {
    if (!input) return null;
    if (input.__ktEye) return input.__ktEye;
    const parent = input.parentNode;
    if (!parent) return null;
    const wrap = document.createElement('span');
    wrap.className = 'kt-pw';
    parent.insertBefore(wrap, input);
    wrap.appendChild(input);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'kt-eye';
    btn.innerHTML = SVG;
    wrap.appendChild(btn);
    set(btn, input, false);
    btn.addEventListener('click', e => {
      e.preventDefault();          /* مش زر إرسال، ومش بيقفل أي حوار */
      e.stopPropagation();         /* ما يوصلش لمستمع الحاوية (شاشة القفل بتقرأ data-k) */
      set(btn, input, input.type === 'password');
      try { input.focus({ preventScroll: true }); } catch (_) { try { input.focus(); } catch (__) { } }
    });
    const api = { reset: () => set(btn, input, false), input, button: btn };
    input.__ktEye = api;
    return api;
  }

  /* reset(input): يرجّع الحقل مخفي (يُستدعى بعد أي دخول فاشل). */
  const reset = input => { if (input && input.__ktEye) input.__ktEye.reset(); };

  root.KTPwEye = { attach, reset };
})(window);
