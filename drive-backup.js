/* خدمة ثانوي — رفع النسخة الاحتياطية على Google Drive (drive-backup.js)
 * بدون خادم وبدون حساب Google Cloud: التطبيق بيبعت النسخة لسكربت Google Apps Script بتاعك (انت اللي ناشره بحسابك)
 * والسكربت بيحفظها في الفولدر. "وصلت" بتظهر بس لو السكربت رجّع نفس الحجم ونفس البصمة (SHA-256).
 * - الرفع التلقائي متوقف (AUTO_UPLOAD_DISABLED): مفيش رفع بعد الاجتماع ولا عند الفتح ولا لما النت يرجع.
 *   الرفع بيحصل بس من زر «ارفع دلوقتي» — النسخة المشفرة في الريبو الخاص هي المسار المعتمد دلوقتي.
 * - الرابط والكلمة السرية محفوظين على الجهاز بس (localStorage) ومش بيدخلوا في النسخة الاحتياطية.
 * - لو المتصفح منع قراءة الرد، الحالة بتبقى "اتبعتت ومش متأكد" ومبنقولش "وصلت". */
(function (root) {
  'use strict';
  const DEFAULT_URL = 'https://script.google.com/macros/s/AKfycbxQwV4andWmsjxNZ7dwKfPRX63y9vQLiJ9To2aargGcJ6vWPbpX_y8qADFT4nJMxvOfHg/exec', KEY = 'kt-drive-v1', DAY = 86400000, CHUNK = 900000, STALE_DAYS = 7, $ = id => document.getElementById(id);
  /* الرفع التلقائي متوقف في النسخة دي. النسخة المشفرة (age) في الريبو الخاص بقت المسار المعتمد،
     والرفع القديم ده كان بيبعت البيانات كاملة نص صريح لسكربت Apps Script. الكود فاضل زي ما هو
     والرفع اليدوي «ارفع دلوقتي» شغال، بس مفيش رفع بيحصل من غير ما المستخدم يدوس بنفسه.
     المفتاح ده فوق أي إعداد محفوظ: toggle أو secret قديم على الجهاز مش بيقدر يشغّله تاني. */
  const AUTO_UPLOAD_DISABLED = true;
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const toast = m => { try { root.toast && root.toast(m); } catch (_) { } };
  function cfg() { let c = {}; try { c = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch (_) { } return c; }
  function put(c) { try { localStorage.setItem(KEY, JSON.stringify(c)); } catch (_) { } }
  const okUrl = u => /^https:\/\/script\.google(usercontent)?\.com\//.test(String(u || '').trim());
  const configured = () => { const c = cfg(); return !!(c.url && c.secret); };
  async function sha256(bytes) { const d = await crypto.subtle.digest('SHA-256', bytes); return Array.from(new Uint8Array(d)).map(b => b.toString(16).padStart(2, '0')).join(''); }
  function chunksOf(text) { const out = []; let i = 0; while (i < text.length) { let e = Math.min(text.length, i + CHUNK); if (e < text.length) { const cc = text.charCodeAt(e - 1); if (cc >= 0xD800 && cc <= 0xDBFF) e++; } out.push(text.slice(i, e)); i = e; } return out.length ? out : ['']; }
  const pad = n => String(n).padStart(2, '0');
  function stampName(ar) { const d = new Date(); return (ar ? 'نسخة-خدمة-ثانوي-' : 'khedmet-thanawy-backup-') + d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + '-' + pad(d.getHours()) + pad(d.getMinutes()) + '.json'; }
  const fmtSize = n => n > 1048576 ? (n / 1048576).toFixed(1) + ' ميجا' : Math.max(1, Math.round(n / 1024)) + ' كيلو';
  const fmtWhen = t => t ? new Date(t).toLocaleString('ar-EG', { day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' }) : '';

  /* بيبعت طلب للسكربت. يرجّع {readable:true, json} أو {readable:false} لو الرد مش مقروء (CORS)، أو يرمي لو مفيش نت */
  async function post(url, body) {
    let res;
    try { res = await root.fetch(url, { method: 'POST', body: JSON.stringify(body), redirect: 'follow' }); }
    catch (e) { if (navigator.onLine === false) throw new Error('offline'); return { readable: false }; }
    try { const t = await res.text(); const j = JSON.parse(t); return { readable: true, json: j }; } catch (_) { return { readable: res.ok ? false : false, httpOk: res.ok }; }
  }

  let busy = false;
  /* reason: 'manual' | 'meeting' | 'open' | 'online'. يرجّع {status:'verified'|'unconfirmed'|'failed'|'skipped', ...} */
  async function upload(reason) {
    /* I53: الرفع اليدوي بيبعت النسخة الكاملة نص صريح — لأمين الخدمة بس،
       عند التنفيذ مش بالإخفاء بس. التلقائي متوقف أصلًا وبيتخطى بصمت. */
    if (!(root.KTRole && root.KTRole.canExport())) {
      if (reason === 'manual' && root.KTRole) root.KTRole.guardExport();
      return { status: 'skipped', why: 'forbidden' };
    }
    const c = cfg(); if (!configured()) return { status: 'skipped', why: 'not-configured' };
    if (busy) return { status: 'skipped', why: 'busy' };
    if (!root.KTBackup) return { status: 'failed', error: 'no-backup' };
    if (navigator.onLine === false) { c.pending = true; put(c); render(); return { status: 'failed', error: 'offline', queued: true }; }
    busy = true; render();
    try {
      const b = await root.KTBackup.createBackup(), text = JSON.stringify(b), bytes = new TextEncoder().encode(text);
      const sha = await sha256(bytes), size = bytes.length, parts = chunksOf(text), id = 'u' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), name = stampName(), nameAr = stampName(true);
      const photos = (b.data.students || []).filter(s => s && s.photo).length;
      let blind = false, final = null;
      for (let i = 0; i < parts.length; i++) {
        const r = await post(c.url, { secret: c.secret, action: 'chunk', id, name, nameAr, i, n: parts.length, size, sha, data: parts[i] });
        if (!r.readable) { blind = true; continue; }
        if (!r.json.ok) { const x = cfg(); x.lastTry = Date.now(); x.lastErr = r.json.error || 'error'; x.pending = true; put(x); return { status: 'failed', error: r.json.error || 'error' }; }
        if (r.json.done) final = r.json;
      }
      const x = cfg(); x.lastTry = Date.now(); x.pending = false; x.lastErr = '';
      if (!blind && final && final.size === size && final.sha === sha) {
        x.last = { at: new Date().toISOString(), name, size, sha, fileId: final.id || '', counts: b.counts || null, photos, verified: true, reason };
        put(x); try { await root.KTDB.setMeta('lastBackup', { at: x.last.at, counts: b.counts }); } catch (_) { }
        return { status: 'verified', size, sha, photos, name };
      }
      x.lastUnconfirmed = { at: new Date().toISOString(), name, size, sha }; put(x);
      return { status: 'unconfirmed', size, sha, name };
    } catch (e) {
      const x = cfg(); x.lastTry = Date.now(); x.pending = true; x.lastErr = String(e && e.message || e); put(x); return { status: 'failed', error: x.lastErr };
    } finally { busy = false; render(); }
  }
  function say(r, reason) {
    if (r.status === 'verified') toast('اترفعت نسخة على الدرايف ووصلت كاملة' + (r.photos ? ' (مع ' + r.photos + ' صورة)' : ''));
    else if (r.status === 'unconfirmed') toast('النسخة اتبعتت بس مقدرتش أتأكد إنها وصلت. شوف الدرايف.');
    else if (r.status === 'failed') toast(r.queued ? 'مفيش نت. النسخة هتترفع لما النت يرجع.' : 'رفع النسخة فشل. هحاول تاني بعدين.');
  }
  async function auto(reason) {
    if (AUTO_UPLOAD_DISABLED) return null; /* مفيش رفع تلقائي — اليدوي بس */
    if (!configured()) return null; const c = cfg(); if (c.auto === false) return null;
    const hasData = root.KTData && root.KTData.state && ((root.KTData.state.students || []).length || (root.KTData.state.meetings || []).length); if (!hasData) return null;
    const r = await upload(reason); if (r.status !== 'skipped') say(r, reason); return r;
  }
  function dueOnOpen(now) { if (AUTO_UPLOAD_DISABLED) return false; const c = cfg(); if (!configured() || c.auto === false) return false; now = now || Date.now(); if (c.lastTry && now - c.lastTry < 30 * 60000 && !c.pending) return false; if (c.lastTry && now - c.lastTry < 5 * 60000) return false; const last = c.last && c.last.verified ? Date.parse(c.last.at) : 0; return !last || now - last >= STALE_DAYS * DAY; }

  async function ping() {
    const c = cfg(); if (!c.url) return { ok: false, why: 'no-url' };
    try { const r = await post(c.url, { secret: c.secret || '', action: 'ping' }); if (!r.readable) return { ok: false, why: 'unreadable' }; return r.json.ok ? { ok: true, folder: r.json.folder || '' } : { ok: false, why: r.json.error || 'secret' }; } catch (e) { return { ok: false, why: 'offline' }; }
  }
  async function share() {
    if (!(root.KTRole && root.KTRole.guardExport())) return { ok: false, forbidden: true }; /* I53: مشاركة/تنزيل النسخة الكاملة */
    if (!root.KTBackup) return { ok: false };
    const b = await root.KTBackup.createBackup(), text = JSON.stringify(b), name = root.KTBackup.filename();
    const file = new File([text], name, { type: 'application/json' });
    if (navigator.canShare && navigator.canShare({ files: [file] }) && navigator.share) {
      try { await navigator.share({ files: [file], title: name }); try { await root.KTDB.setMeta('lastBackup', { at: b.createdAt, counts: b.counts }); } catch (_) { } return { ok: true, how: 'share' }; }
      catch (e) { if (e && e.name === 'AbortError') return { ok: false, cancelled: true }; }
    }
    root.KTBackup.triggerDownload(name, text); try { await root.KTDB.setMeta('lastBackup', { at: b.createdAt, counts: b.counts }); } catch (_) { }
    return { ok: true, how: 'download' };
  }

  /* ---------- كارت الإعدادات ---------- */
  const ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 18a4 4 0 0 1-.6-7.96A6 6 0 0 1 18 9a4.5 4.5 0 0 1 .5 9H7zM12 15v-5M9.7 12.2 12 10l2.3 2.2"/></svg>';
  function render() {
    const card = $('driveCard'); if (!card) return;
    /* I53: الكارت نفسه ما يترسمش لغير الأمين (مش CSS بس) — إعادة الرسم
       بتحصل عند kt:ready وفتح الإعدادات، فالأمين بيشوفه بعد تحميل دوره */
    if (root.KTRole && !root.KTRole.isAdmin()) { card.innerHTML = ''; return; }
    const c = cfg(), on = configured(), L = c.last;
    let st = '';
    if (busy) st = '<div class="dv-st busy">بيتم الرفع دلوقتي...</div>';
    else if (L && L.verified) st = '<div class="dv-st ok"><b>وصلت كاملة</b> ' + esc(fmtWhen(L.at)) + ' · ' + esc(fmtSize(L.size)) + (L.photos ? ' · ' + L.photos + ' صورة' : '') + '</div>';
    else if (c.lastUnconfirmed) st = '<div class="dv-st warn">آخر رفع اتبعت بس مقدرتش أتأكد إنه وصل. شوف الفولدر في الدرايف.</div>';
    else if (on) st = '<div class="dv-st">لسه مفيش رفع متأكد منه.</div>';
    if (on && c.pending && !busy) st += '<div class="dv-st warn">فيه نسخة مستنية تترفع' + (c.lastErr === 'offline' ? ' (مفيش نت)' : '') + '.</div>';
    const form = on ? '' : '<p class="dv-help">اكتب الكلمة السرية (نفس SECRET في السكربت) واضغط حفظ.</p><label class="stack-label" for="dvUrl">رابط السكربت<input id="dvUrl" type="url" dir="ltr" inputmode="url" value="' + esc(c.url || DEFAULT_URL) + '" autocomplete="off"></label><label class="stack-label" for="dvSec">الكلمة السرية<input id="dvSec" type="password" dir="ltr" autocomplete="off"></label><div class="lk-actions"><button class="primary-btn" id="dvSave">حفظ</button></div>';
    const acts = on ? '<div class="lk-actions"><button class="primary-btn" id="dvNow"' + (busy ? ' disabled' : '') + '>ارفع دلوقتي</button><button class="secondary-btn" id="dvShare">مشاركة</button></div>' : '<div class="lk-actions"><button class="secondary-btn" id="dvShare">مشاركة النسخة</button></div>';
    const more = on ? '<details class="set-more"><summary>إعدادات الدرايف</summary><div class="lk-actions"><button class="secondary-btn" id="dvPing">اختبار الاتصال</button><button class="secondary-btn" id="dvOff">فصل الدرايف</button></div><p class="muted small dv-note">الرفع التلقائي متوقف في النسخة دي: مفيش نسخة بتترفع لوحدها. الرفع بيحصل بس لما تدوس «ارفع دلوقتي».</p><p class="muted small dv-note">الرابط والكلمة السرية على الموبايل ده بس، ومش داخلين في النسخة الاحتياطية.</p></details>' : '';
    card.innerHTML = '<div class="card-head"><div class="dv-ic">' + ICON + '</div><div><h3>نسخة على جوجل درايف</h3></div></div>' + st + form + acts + more;
    const g = i => $(i);
    if (g('dvSec') && root.KTPwEye) root.KTPwEye.attach(g('dvSec'));   /* إظهار/إخفاء الكلمة السرية */
    if (g('dvSave')) g('dvSave').onclick = () => { const u = g('dvUrl').value.trim() || DEFAULT_URL, s = g('dvSec').value.trim(); if (!okUrl(u)) { toast('الرابط لازم يبدأ بـ https://script.google.com/'); return; } if (s.length < 4) { toast('الكلمة السرية قصيرة'); return; } const x = cfg(); x.url = u; x.secret = s; x.auto = false; put(x); toast('اتحفظ. دوس "اختبار الاتصال".'); render(); };
    if (g('dvNow')) g('dvNow').onclick = async () => { const r = await upload('manual'); say(r, 'manual'); };
    if (g('dvPing')) g('dvPing').onclick = async () => { toast('بجرّب الاتصال...'); const r = await ping(); toast(r.ok ? 'الاتصال شغال. الفولدر: ' + (r.folder || '') : r.why === 'unreadable' ? 'مقدرتش أقرا رد السكربت. الرفع هيشتغل بس مش هقدر أأكد الوصول.' : r.why === 'offline' ? 'مفيش نت.' : 'السكربت رفض. اتأكد من الكلمة السرية والنشر.'); };
    if (g('dvOff')) g('dvOff').onclick = async () => { const ok = root.askDialog ? await root.askDialog({ title: 'فصل الدرايف', message: 'هيتمسح الرابط والكلمة السرية من الموبايل ده. النسخ اللي على الدرايف مش هتتأثر.', okText: 'فصل', cancelText: 'إلغاء', danger: true }) : true; if (ok) { localStorage.removeItem(KEY); render(); } };
    if (g('dvShare')) g('dvShare').onclick = async () => { const r = await share(); if (r.ok) toast(r.how === 'share' ? 'تمت المشاركة' : 'اتنزّلت النسخة كملف'); render(); };
  }

  /* ---------- الربط بالتطبيق ---------- */
  function hookMeeting() {
    if (AUTO_UPLOAD_DISABLED) return; /* مفيش رفع بعد إنهاء الاجتماع */
    const M = root.KTMeeting; if (!M || M.__ktDrive || typeof M.finalize !== 'function') return; const orig = M.finalize; M.__ktDrive = true;
    M.finalize = function () { const r = orig.apply(this, arguments); if (r && r.ok && configured()) { const x = cfg(); x.pending = true; put(x); setTimeout(() => auto('meeting'), 4000); } return r; };
  }
  hookMeeting(); window.addEventListener('kt:ready', hookMeeting);
  if (window.__ktAppReady) hookMeeting();   /* اتحمّل بعد ما التطبيق بقى جاهز */
  window.addEventListener('kt:ready', () => { render(); setTimeout(() => { if (dueOnOpen()) auto('open'); }, 7000); });
  window.addEventListener('online', () => { if (AUTO_UPLOAD_DISABLED) return; const c = cfg(); if (configured() && c.pending && c.auto !== false) setTimeout(() => auto('online'), 3000); });
  document.addEventListener('click', e => { if (e.target.closest && e.target.closest('[data-view="settings"]')) setTimeout(render, 90); });

  root.KTDrive = { DEFAULT_URL, put, upload, auto, ping, share, render, cfg, configured, dueOnOpen, chunksOf, sha256, okUrl, CHUNK, STALE_DAYS, autoDisabled: AUTO_UPLOAD_DISABLED };
})(window);

