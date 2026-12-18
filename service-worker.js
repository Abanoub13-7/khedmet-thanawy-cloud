/* خدمة ثانوي — النسخة السحابية — Service Worker (v1-2.5.2)
   - كل ملفات التطبيق (صفحة، سكربتات، أنماط، خط Cairo، أيقونات، مكتبة مسح الـ QR، مكتبة Supabase) تتحمّل في الكاش وقت التثبيت.
     لو فشل تحميل أي ملف، التثبيت كله يفشل ويُعاد لاحقًا (بدل نسخة ناقصة تنكسر بدون نت).
   - فتح الصفحة (navigation): الشبكة أولًا مع مهلة قصيرة، والكاش بديل. كده أي رفع جديد بيظهر فورًا،
     والنسخة القديمة ما تقدرش تثبّت نفسها على الجهاز.
   - باقي الملفات: الكاش أولًا (فوري)، وفي الخلفية يتحدّث الملف من الشبكة للمرة الجاية.
   - 2.5.2: قبل ما نخدم صفحة من الكاش بنتأكد إنها كاملة (فيها علامة kt-app-end). أي نسخة ناقصة/فاضية
     بتترمي وبنروح للشبكة، وأي رد ناقص من الشبكة ما بيتخزّنش. ده كان بيخلي الصفحة تفضل فاضية للأبد.
   - واجهة التطبيق تفتح بدون نت، لكن البيانات نفسها على Supabase: القراءة والكتابة محتاجة نت.
   - لا يخزّن أي بيانات للمستخدم ولا أي طلب لـ Supabase (طرف خارجي لا يعترضه هذا الملف أصلًا).
   - عند إضافة/حذف ملف في SHELL أو تعديل أي ملف: غيّر VERSION لتحديث الكاش. */
const VERSION = 'v1-2.6.11-cloud';
const CACHE = 'khedmet-thanawy-cloud-shell-' + VERSION;
const DOC_MARK = 'kt-app-end';          // علامة آخر index.html — بنستخدمها للتأكد إن الصفحة كاملة
const NAV_TIMEOUT = 4500;               // مهلة فتح الصفحة من الشبكة قبل ما نرجع للكاش
const SHELL = [
  './', './index.html', './supabase.min.js', './cloud-config.js', './cloud-auth.js', './roles.js', './notifications.js', './team-ui.js', './style.css', './redesign.css', './meetings.css', './identity.css', './students.css', './meetings-pro.css', './meetings-pro.js', './birthday-pro.css', './outreach-pro.css', './contest.css', './contest-service.js', './contest-ui.js', './contest-cert.js', './exam.css', './exam-ui.js', './app-lock.js', './drive-backup.js', './drive-backup.css', './app-lock.css', './weekly-dashboard.js', './followup.js', './followup.css', './synaxarium/synaxarium-index.js', './synaxarium.js', './synaxarium.css', './coptic-calendar.js', './coptic-ui.js', './coptic.css', './birthday-pro.js', './motion.js',
  './db.js', './data-service.js', './contacts.js', './contacts-ui.js', './people-service.js', './xlsx-export.js', './xlsx-import.js', './outreach-service.js', './outreach-ui.js', './outreach.css', './birthday-service.js', './birthday-ui.js', './birthday.css', './design-system.css', './shell.js', './backup-service.js',
  './app.js', './attendance.js', './jsqr.js', './qr-gen.js', './pico.js', './resume.js', './face-crop.js', './qr-attendance.js', './students-ui.js', './plan.js', './settings-ui.js', './pw-eye.js', './pw-eye.css', './data-hub.js', './data-hub.css', './save-state.js', './pdf-loader.js', './ui.js', './main.js',
  './dialogs.js', './manager-pin.js', './meeting-service.js', './meetings-ui.js', './regularity-ui.js', './reports-pdf.js',
  './pdf.js', './offline-ui.js', './manifest.webmanifest',
  /* ملفات نص السنكسار لكل شهر (synaxarium/synaxarium-mNN.js) مش في القايمة عن قصد: بتتحمّل أول مرة يتفتح فيها
     يوم من الشهر، وبعدها بتتخزّن في الكاش تلقائيًا (نفس سياسة الملفات التانية). كده تثبيت التطبيق ما بيستناش 1.7 ميجا. */
  './assets/fonts/cairo-arabic.woff2', './assets/fonts/cairo-latin.woff2',
  './assets/logo-khedmet-thanawy.png', './assets/logo-khedmet-thanawy-sm.png',
  './assets/icon-192.png'
  /* أصول مش محتاجة عشان التطبيق يفتح، وشيلناها من التثبيت المسبق (كانت ~440 ك.ب بتتنزّل مع أول فتح):
     facefinder.bin (قص الوش، 240 ك.ب)، وأيقونات 512/512-maskable/192-pwa (بتتحمّل وقت التثبيت من المتصفح)،
     وبتتخزّن تلقائيًا في الكاش أول مرة تُستخدم. */
  
  /* صفحة المخدوم (student.html/student.js/student.css) مش في الكاش عن قصد: دي صفحة عامة بتتفتح على موبايل المخدوم
     (مش بتسجّل الـ SW أصلًا)، وسيبها خارج الكاش يضمن إنها دايمًا بآخر نسخة من الشبكة على أجهزة الخدام. */
];

/* ملفات بتتحمل عند الحاجة (مش وقت التثبيت) — بنحسبها في فحص «جاهز للعمل بدون نت» بس */
const OPTIONAL = ['./pdf-assets.js'];

/* نسخة الصفحة من ميتا kt-version */
async function docVersion(res) {
  try { const t = await res.text(); const m = /meta name="kt-version" content="([^"]+)"/.exec(t); return m ? m[1] : null; }
  catch (_) { return null; }
}

/* هل الصفحة المحفوظة كاملة؟ (وجود علامة النهاية في آخر الملف) */
async function docIsComplete(res) {
  if (!res || !res.ok) return false;
  try {
    const t = await res.clone().text();
    return t.indexOf(DOC_MARK) !== -1;
  } catch (_) { return false; }
}

/* آخر حل: صفحة بسيطة تقول اللي حصل بدل صفحة فاضية */
function recoveryHtml() {
  return '<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8">'
    + '<meta name="viewport" content="width=device-width,initial-scale=1">'
    + '<title>خدمة ثانوي</title></head>'
    + '<body style="margin:0;background:#F4F6FA;color:#142D4E;font:600 15px/1.7 Cairo,Tahoma,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;padding:22px;text-align:center">'
    + '<div style="max-width:380px"><div style="font-size:21px;font-weight:800;margin-bottom:10px">خدمة ثانوي</div>'
    + '<div style="font-weight:500;color:#3A4A63;margin-bottom:14px">مفيش نت ومفيش نسخة محفوظة من التطبيق على الجهاز. اتأكد من الاتصال وافتح الصفحة تاني.</div>'
    + '<a href="./index.html" style="display:inline-block;padding:12px 18px;border-radius:12px;background:#142D4E;color:#fff;text-decoration:none;font-weight:800">إعادة المحاولة</a>'
    + '</div></body></html>';
}

let HAD_OLD_CACHE = false;

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    HAD_OLD_CACHE = (await caches.keys()).some(k => k.startsWith('khedmet-thanawy-cloud-shell-'));
    const c = await caches.open(CACHE);
    /* كل ملف بيتحاول ٣ مرات. ملف واحد بيفشل مايقدرش يوقف التحديث للأبد (كان ده اللي بيخلّي
       جهاز على نسخة قديمة مايقدرش يوصل للجديدة أبدًا)، والملف الناقص بيتجاب من الشبكة أول ما
       يُطلب ويتخزّن وقتها. الملف الحاسم — الصفحة نفسها — لسه شرط تثبيت، وفحص الاكتمال زي ما هو. */
    const missing = [];
    await Promise.all(SHELL.map(async u => {
      for (let attempt = 0; attempt < 3; attempt++) {
        try { await c.add(new Request(u, { cache: 'reload' })); return; }
        catch (e) { if (attempt === 2) missing.push(u); else await new Promise(r => setTimeout(r, 400 * (attempt + 1))); }
      }
    }));
    if (missing.length) { try { console.warn('[kt-sw] installed with missing files:', missing.join(', ')); } catch (_) { } }
    /* الصفحة نفسها لازم تكون كاملة، وإلا التثبيت يفشل والنسخة القديمة تفضل شغالة بدل ما نثبّت نسخة فاضية */
    const doc = await c.match('./index.html') || await c.match('./');
    if (!doc || !(await docIsComplete(doc))) throw new Error('shell-doc-incomplete');
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k.startsWith('khedmet-thanawy-cloud-shell-') && k !== CACHE).map(k => caches.delete(k)));
    await self.clients.claim();
    /* لو ده تحديث مش أول تثبيت: نبلّغ الصفحات المفتوحة تعرض شريط «نسخة جديدة» */
    if (HAD_OLD_CACHE) {
      try {
        const cs = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
        cs.forEach(c => { try { c.postMessage({ type: 'kt-updated', version: VERSION }); } catch (_) { } });
      } catch (_) { }
    }
  })());
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;     // لا نخزّن أي طرف ثالث
  if (/\/data\//.test(url.pathname)) return;           // البيانات الأولية: دائمًا من الشبكة، لا تُخزَّن

  /* ---------- فتح الصفحة: الشبكة أولًا، والكاش بديل ---------- */
  if (req.mode === 'navigate') {
    /* غلاف التطبيق هو الصفحة الجذر بس. أي صفحة تانية (زي student.html) ممنوع نرد عليها
       بالغلاف المحفوظ: علامة kt-app-end موجودة في index.html بس، فكانت أي صفحة تانية
       بتتحسب «ناقصة» ويرجع لها التطبيق — وده اللي كان بيخلي كود المخدوم يفتح المنصة. */
    const isShellNav = url.pathname === '/' || url.pathname === '/index.html' || url.pathname === '';
    if (!isShellNav) {
      e.respondWith((async () => {
        try {
          const res = await fetch(req);
          if (res) return res;                        // اللي ترجعه الشبكة زي ما هو، حتى لو 404
          throw new Error('nav-empty');
        } catch (err) {
          return new Response(recoveryHtml(), { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
        }
      })());
      return;
    }
    e.respondWith((async () => {
      const cache = await caches.open(CACHE);
      let cached = await cache.match(req, { ignoreSearch: true }) || await cache.match('./index.html') || await cache.match('./');
      if (cached && !(await docIsComplete(cached))) cached = null;     // نسخة ناقصة/فاضية: مش بنستخدمها
      try {
        const res = await Promise.race([
          fetch(req),
          new Promise((_, rej) => setTimeout(() => rej(new Error('nav-timeout')), NAV_TIMEOUT))
        ]);
        if (res && res.ok) {
          if (await docIsComplete(res)) {
            /* خلط النسخ ممنوع: لو الصفحة اللي جاية من الشبكة نسخة أحدث من الـ SW اللي شغال،
               سكربتاتها هتتقرأ من الكاش القديم (كاش-أولًا)، فنطلع صفحة جديدة بكود قديم.
               في الحالة دي بنخدم النسخة المحفوظة المتسقة، والـ SW الجديد بيثبت وياخد المكان. */
            const netVer = await docVersion(res.clone());
            if (netVer && netVer !== VERSION && cached) return cached;
            cache.put('./index.html', res.clone()).catch(() => { }); return res;
          }
          if (cached) return cached;                                    // رد ناقص: نستخدم المحفوظ الكامل
          /* مفيش نسخة محفوظة والرد ناقص: صفحة ناقصة = شاشة فاضية للأبد. بنقولها بالعربي بدل كده. */
          return new Response(recoveryHtml(), { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
        }
        throw new Error('nav-status');
      } catch (err) {
        if (cached) return cached;
        return new Response(recoveryHtml(), { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
      }
    })());
    return;
  }

  /* ---------- الملفات: الكاش أولًا + تحديث في الخلفية ---------- */
  e.respondWith(
    caches.open(CACHE).then(async cache => {
      const hit = await cache.match(req, { ignoreSearch: true });
      const refresh = fetch(req).then(res => { if (res && res.ok && res.type === 'basic') cache.put(req, res.clone()).catch(() => { }); return res; });
      if (hit) { e.waitUntil(refresh.catch(() => { })); return hit; }
      try { return await refresh; }
      catch (err) { return Response.error(); }
    })
  );
});

/* الصفحة تسأل: هل كل الملفات في الكاش؟ (تُعرض في الإعدادات) */
self.addEventListener('message', e => {
  if (!e.data || e.data.type !== 'kt-status' || !e.source) return;
  e.waitUntil(caches.open(CACHE).then(async c => {
    const missing = [];
    for (const u of SHELL) { if (!(await c.match(u, { ignoreSearch: true }))) missing.push(u); }
    const total = SHELL.length + OPTIONAL.length;
    for (const u of OPTIONAL) { if (!(await c.match(u, { ignoreSearch: true }))) missing.push(u); }
    e.source.postMessage({ type: 'kt-status', version: VERSION, total, cached: total - missing.length, missing });
  }));
});



/* ---------- Web Push (باتش 1.2.0): تنبيه حقيقي حتى والتطبيق مقفول ---------- */
self.addEventListener('push', e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (_) { d = { title: 'خدمة ثانوي', body: e.data ? e.data.text() : '' }; }
  const title = d.title || 'خدمة ثانوي';
  e.waitUntil(self.registration.showNotification(title, {
    body: d.body || '', tag: d.tag || 'kt-push', renotify: true, requireInteraction: true, silent: false,
    vibrate: [300, 120, 300, 120, 600], dir: 'rtl', lang: 'ar', icon: 'assets/pwa-icon-192.png', badge: 'assets/pwa-icon-192.png',
    data: { meetingId: d.meetingId || null }
  }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const mid = e.notification.data && e.notification.data.meetingId;
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of all) { if ('focus' in c) { try { c.postMessage({ type: 'kt-open-meeting', meetingId: mid }); } catch (_) { } return c.focus(); } }
    if (self.clients.openWindow) return self.clients.openWindow('./');
  })());
});
