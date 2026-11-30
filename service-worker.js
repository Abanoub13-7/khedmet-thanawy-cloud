/* خدمة ثانوي — النسخة السحابية — Service Worker
   - كل ملفات التطبيق (صفحة، سكربتات، أنماط، خط Cairo، أيقونات، مكتبة مسح الـ QR، مكتبة Supabase) تتحمّل في الكاش وقت التثبيت.
     لو فشل تحميل أي ملف، التثبيت كله يفشل ويُعاد لاحقًا (بدل نسخة ناقصة تنكسر بدون نت).
   - التشغيل: الكاش أولًا (فوري)، وفي الخلفية يتحدّث الملف من الشبكة للمرة الجاية.
   - واجهة التطبيق تفتح بدون نت، لكن البيانات نفسها على Supabase: القراءة والكتابة محتاجة نت (عكس النسخة العادية).
   - لا يخزّن أي بيانات للمستخدم ولا أي طلب لـ Supabase (طرف خارجي لا يعترضه هذا الملف أصلًا).
   - عند إضافة/حذف ملف في SHELL أو تعديل أي ملف: غيّر VERSION لتحديث الكاش. */
const VERSION = 'v1-2.0.2-cloud';
const CACHE = 'khedmet-thanawy-cloud-shell-' + VERSION;
const SHELL = [
  './', './index.html', './supabase.min.js', './cloud-config.js', './cloud-auth.js', './roles.js', './notifications.js', './team-ui.js', './style.css', './redesign.css', './meetings.css', './identity.css', './students.css', './meetings-pro.css', './meetings-pro.js', './birthday-pro.css', './outreach-pro.css', './contest.css', './contest-service.js', './contest-ui.js', './contest-cert.js', './exam.css', './exam-ui.js', './app-lock.js', './drive-backup.js', './drive-backup.css', './app-lock.css', './weekly-dashboard.js', './followup.js', './followup.css', './synaxarium/synaxarium-index.js', './synaxarium.js', './synaxarium.css', './coptic-calendar.js', './coptic-ui.js', './coptic.css', './birthday-pro.js', './motion.js',
  './db.js', './data-service.js', './contacts.js', './contacts-ui.js', './people-service.js', './xlsx-export.js', './xlsx-import.js', './outreach-service.js', './outreach-ui.js', './outreach.css', './birthday-service.js', './birthday-ui.js', './birthday.css', './design-system.css', './shell.js', './backup-service.js',
  './app.js', './attendance.js', './jsqr.js', './qr-gen.js', './pico.js', './resume.js', './face-crop.js', './qr-attendance.js', './students-ui.js', './plan.js', './settings-ui.js', './ui.js', './main.js',
  './dialogs.js', './manager-pin.js', './meeting-service.js', './meetings-ui.js', './regularity-ui.js', './reports-pdf.js',
  './pdf.js', './pdf-assets.js', './offline-ui.js', './manifest.webmanifest',
  /* ملفات نص السنكسار لكل شهر (synaxarium/synaxarium-mNN.js) مش في القايمة عن قصد: بتتحمّل أول مرة يتفتح فيها
     يوم من الشهر، وبعدها بتتخزّن في الكاش تلقائيًا (نفس سياسة الملفات التانية). كده تثبيت التطبيق ما بيستناش 1.7 ميجا. */
  './assets/fonts/cairo-arabic.woff2', './assets/fonts/cairo-latin.woff2',
  './assets/logo-khedmet-thanawy.png', './assets/logo-khedmet-thanawy-sm.png',
  './assets/facefinder.bin', './assets/icon-192.png', './assets/pwa-icon-192.png', './assets/pwa-icon-512.png',
  './assets/pwa-icon-maskable-512.png'
  /* صفحة المخدوم (student.html/student.js/student.css) مش في الكاش عن قصد: دي صفحة عامة بتتفتح على موبايل المخدوم
     (مش بتسجّل الـ SW أصلًا)، وسيبها خارج الكاش يضمن إنها دايمًا بآخر نسخة من الشبكة على أجهزة الخدام. */
];

self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CACHE)
      .then(c => Promise.all(SHELL.map(u => c.add(new Request(u, { cache: 'reload' })))))   // أي فشل = فشل التثبيت (لا نسخة ناقصة)
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k.startsWith('khedmet-thanawy-cloud-shell-') && k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

/* الكاش أولًا + تحديث في الخلفية. أي طلب تنقّل (فتح الصفحة) غير موجود في الكاش يرجع index.html */
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;     // لا نخزّن أي طرف ثالث
  if (/\/data\//.test(url.pathname)) return;           // البيانات الأولية: دائمًا من الشبكة، لا تُخزَّن
  e.respondWith(
    caches.open(CACHE).then(async cache => {
      const hit = await cache.match(req, { ignoreSearch: true });
      const refresh = fetch(req).then(res => { if (res && res.ok && res.type === 'basic') cache.put(req, res.clone()).catch(() => {}); return res; });
      if (hit) { e.waitUntil(refresh.catch(() => {})); return hit; }
      try { return await refresh; }
      catch (err) {
        if (req.mode === 'navigate') { const idx = await cache.match('./index.html'); if (idx) return idx; }
        return Response.error();
      }
    })
  );
});

/* الصفحة تسأل: هل كل الملفات في الكاش؟ (تُعرض في الإعدادات) */
self.addEventListener('message', e => {
  if (!e.data || e.data.type !== 'kt-status' || !e.source) return;
  e.waitUntil(caches.open(CACHE).then(async c => {
    const missing = [];
    for (const u of SHELL) { if (!(await c.match(u, { ignoreSearch: true }))) missing.push(u); }
    e.source.postMessage({ type: 'kt-status', version: VERSION, total: SHELL.length, cached: SHELL.length - missing.length, missing });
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
    for (const c of all) { if ('focus' in c) { try { c.postMessage({ type: 'kt-open-meeting', meetingId: mid }); } catch (_) {} return c.focus(); } }
    if (self.clients.openWindow) return self.clients.openWindow('./');
  })());
});
