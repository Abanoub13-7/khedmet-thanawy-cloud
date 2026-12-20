/* خدمة ثانوي — شاشة «حدد كلمة السر» (invite.js)
 *
 * لينك الدعوة من Supabase بيرجع على التطبيق بـ #access_token=…&type=invite.
 * من غير الشاشة دي التوكن بيضيع على شاشة الدخول والخادم ما بيعرفش يحدد كلمة سره.
 * الملف بيتحمّل قبل التطبيق: بياخد الجلسة من الهاش، بيسأل عن كلمة السر، بيحدّثها،
 * وبعدين بيشيل الهاش ويعيد التحميل عادي. نفس المسار بيخدم استعادة كلمة السر (type=recovery).
 */
(function (root) {
  'use strict';
  const hash = String(location.hash || '').replace(/^#/, '');
  if (!hash) return;
  const params = new URLSearchParams(hash);
  const access = params.get('access_token');
  const refresh = params.get('refresh_token') || '';
  const type = params.get('type') || '';
  const errCode = params.get('error_code') || params.get('error') || '';
  const isInvite = (type === 'invite' || type === 'recovery');
  if (!isInvite && !errCode) return;

  root.__ktInvite = true;
  /* الشاشة دي شاشة صالحة: نعلّم الصفحة إنها اترسمت، ونشيل لوحة «النت قطع» لو كانت
     ظهرت، عشان كارت «اللينك انتهت صلاحيته» ما يتغطّاش برسالة مضلّلة. */
  try { root.__ktRendered = true; if (root.__ktRecoverHide) root.__ktRecoverHide(); } catch (_) { }
  /* الهاش بيتشال فورًا بعد قراءته: reload أو رجوع من التاريخ ما يعيدش استهلاكه،
     ومفيش توكن بيفضل في العنوان. */
  try { history.replaceState(null, '', location.pathname + location.search); } catch (_) { }
  /* أي هاش دعوة/استعادة بيمسح كاش الهوية: مفيش دور قديم يظهر في الشاشة. */
  try { localStorage.removeItem('kt-me-cache-v1'); } catch (_) { }
  const cfg = root.KTCloudConfig;

  function el(tag, props, kids) {
    const n = document.createElement(tag);
    Object.keys(props || {}).forEach(k => {
      if (k === 'text') n.textContent = props[k];
      else if (k === 'style') n.setAttribute('style', props[k]);
      else if (k === 'class') n.className = props[k];
      else n.setAttribute(k, props[k]);
    });
    (kids || []).forEach(c => c && n.appendChild(c));
    return n;
  }

  function box() {
    let host = document.getElementById('ktSetPw');
    if (host) return host;
    host = el('div', {
      id: 'ktSetPw', dir: 'rtl',
      style: 'position:fixed;inset:0;z-index:9999;background:#eef2f8;display:flex;align-items:center;justify-content:center;padding:18px;overflow:auto',
    });
    document.body.appendChild(host);
    return host;
  }

  function showExpired(extra) {
    const host = box();
    host.textContent = '';
    const card = el('div', { class: 'panel', style: 'max-width:420px;width:100%;padding:20px' });
    card.appendChild(el('h3', { text: 'اللينك ده انتهت صلاحيته', style: 'margin:0 0 6px' }));
    card.appendChild(el('p', { class: 'muted small', text: 'لينك الدعوة بيشتغل مرة واحدة. اطلب من أمين الخدمة دعوة جديدة.', style: 'margin:0 0 12px' }));
    if (extra) card.appendChild(el('p', { class: 'muted small', text: extra, style: 'margin:0 0 12px' }));
    const out = el('button', { class: 'secondary-btn', type: 'button', text: 'تسجيل الخروج من الجهاز' });
    out.onclick = async () => {
      try {
        if (root.supabase && cfg && cfg.ok()) {
          const c = root.supabase.createClient(cfg.url, cfg.anonKey, { auth: { persistSession: true } });
          await c.auth.signOut({ scope: 'local' });
        }
      } catch (_) { }
      try { localStorage.removeItem('kt-me-cache-v1'); localStorage.removeItem('kt-account-scope-v1'); } catch (_) { }
      location.replace(location.pathname);
    };
    card.appendChild(el('div', { class: 'btn-row' }, [out]));
    host.appendChild(card);
  }

  function show(msg, fields) {
    const host = box();
    host.textContent = '';
    const card = el('div', { class: 'panel', style: 'max-width:420px;width:100%;padding:20px' });
    card.appendChild(el('h3', { text: 'حدد كلمة السر', style: 'margin:0 0 6px' }));
    card.appendChild(el('p', { class: 'muted small', text: 'اكتب كلمة سر لحسابك، وهتستخدمها في الدخول بعد كده.', style: 'margin:0 0 14px' }));
    if (msg) card.appendChild(el('div', { class: 'pi-error', text: msg, style: 'margin-bottom:12px' }));
    if (fields) {
      const pw = el('input', { id: 'ktSetPw1', type: 'password', dir: 'ltr', autocomplete: 'new-password', placeholder: '8 حروف على الأقل' });
      const pw2 = el('input', { id: 'ktSetPw2', type: 'password', dir: 'ltr', autocomplete: 'new-password', placeholder: 'اكتبها تاني' });
      const grid = el('div', { class: 'form-grid', style: 'grid-template-columns:1fr;margin-bottom:12px' }, [
        el('label', { style: 'display:flex;flex-direction:column;gap:6px' }, [el('span', { text: 'كلمة السر' }), pw]),
        el('label', { style: 'display:flex;flex-direction:column;gap:6px' }, [el('span', { text: 'تأكيد كلمة السر' }), pw2]),
      ]);
      card.appendChild(grid);
      const btn = el('button', { class: 'primary-btn', type: 'button', text: 'حفظ كلمة السر' });
      card.appendChild(el('div', { class: 'btn-row' }, [btn]));
      btn.onclick = () => submit(pw.value, pw2.value, btn);
    }
    host.appendChild(card);
  }

  function boot() {
    const o = document.getElementById('bootOverlay');
    if (o) o.hidden = true;
    document.body.classList.remove('booting');
  }

  let client = null;
  function submit(pw, pw2, btn) {
    const bad = (m) => show(m, true);
    if (pw.length < 8 || !/[A-Za-z]/.test(pw) || !/\d/.test(pw)) return bad('كلمة السر لازم 8 حروف على الأقل وفيها حرف ورقم.');
    if (pw !== pw2) return bad('الكلمتين مش زي بعض.');
    btn.disabled = true; btn.textContent = 'بيتحفظ…';
    client.auth.updateUser({ password: pw }).then(r => {
      if (r && r.error) { btn.disabled = false; btn.textContent = 'حفظ كلمة السر'; return bad('مقدرناش نحفظ كلمة السر: ' + (r.error.message || 'جرّب تاني.')); }
      try { history.replaceState(null, '', location.pathname + location.search); } catch (_) { }
      location.reload();
    }, e => {
      btn.disabled = false; btn.textContent = 'حفظ كلمة السر';
      bad('مشكلة في الاتصال. جرّب تاني.');
    });
  }

  function start() {
    boot();
    if (!root.supabase || !cfg || !cfg.ok()) { show('مش قادرين نجهّز الصفحة. اتأكد من النت وافتح اللينك تاني.'); return; }
    client = root.supabase.createClient(cfg.url, cfg.anonKey, { auth: { persistSession: true, autoRefreshToken: true } });
    if (!access) { showExpired(errCode ? 'اللينك اتفتح قبل كده أو مدته خلصت.' : ''); return; }
    /* الجلسة السابقة على الجهاز بتتقفل الأول، فمفيش خلط بين حسابين. */
    client.auth.signOut({ scope: 'local' }).catch(() => { }).then(() =>
      client.auth.setSession({ access_token: access, refresh_token: refresh })
    ).then(r => {
      if (r && r.error) { showExpired(''); return; }
      show('', true);
    }, () => show('مشكلة في الاتصال. جرّب تاني.'));
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})(window);
