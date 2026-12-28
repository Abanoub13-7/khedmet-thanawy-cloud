/* خدمة ثانوي — النسخة السحابية — Service Worker (v1-2.6.18)
   - كل ملفات التطبيق (صفحة، سكربتات، أنماط، خط Cairo، أيقونات، مكتبة مسح الـ QR، مكتبة Supabase) تتحمّل في الكاش وقت التثبيت.
     لو فشل تحميل أي ملف، التثبيت كله يفشل ويُعاد لاحقًا (بدل نسخة ناقصة تنكسر بدون نت).
   - فتح الصفحة (navigation): الكاش أولًا (فوري) لو فيه نسخة كاملة، والتحديث في الخلفية.
     نسخة قديمة بترسم أحسن من شاشة بداية ما تخلصش أبدًا؛ والنسخة الجديدة بتوصل مع تحديث الـ SW.
     2.6.18: كل طلب شبكة (الصفحة وأي ملف) له ميزانية، والملف اللي ميزانيته تخلص بيرجع فشل صريح
     بدل ما يعلّق الرسم. ولو الكاش ناقص ملف، بندوّر في الكاش القديم قبل الشبكة، وما بنمسحش
     الكاش القديم إلا لما الجديد يبقى كامل. الشاشة ما تفضلش على شاشة بداية النظام أبدًا.
   - باقي الملفات: الكاش أولًا (فوري)، وفي الخلفية يتحدّث الملف من الشبكة للمرة الجاية.
   - 2.5.2: قبل ما نخدم صفحة من الكاش بنتأكد إنها كاملة (فيها علامة kt-app-end). أي نسخة ناقصة/فاضية
     بتترمي وبنروح للشبكة، وأي رد ناقص من الشبكة ما بيتخزّنش. ده كان بيخلي الصفحة تفضل فاضية للأبد.
   - واجهة التطبيق تفتح بدون نت، لكن البيانات نفسها على Supabase: القراءة والكتابة محتاجة نت.
   - لا يخزّن أي بيانات للمستخدم ولا أي طلب لـ Supabase (طرف خارجي لا يعترضه هذا الملف أصلًا).
   - عند إضافة/حذف ملف في SHELL أو تعديل أي ملف: غيّر VERSION لتحديث الكاش. */
const VERSION = 'v1-2.11.66-cloud';
const CACHE = 'khedmet-thanawy-cloud-shell-' + VERSION;
const DOC_MARK = 'kt-app-end';          // علامة آخر index.html — بنستخدمها للتأكد إن الصفحة كاملة
const NAV_TIMEOUT = 6000;               // ميزانية الصفحة من الشبكة لما مفيش نسخة محفوظة (هيدرز + جسم)
const SUB_TIMEOUT = 6000;               // ميزانية أي ملف: بعدها نسيب المتصفح يفكّ الرسم بدل ما يعلّق
const INSTALL_BATCH = 6;                // التثبيت على دفعات صغيرة، عشان ما يزنقش أول فتح على نت بطيء
const SHELL_PREFIX = 'khedmet-thanawy-cloud-shell-';
const SHELL = [
  /* ملفات الفتح: اللي التطبيق محتاجها عشان يفتح ويرسم أول شاشة. أي ملف مش هنا
     بيتحمّل أول مرة يحتاجه (شاشة تتفتح، زرار يتضغط) وبيتخزّن وقتها في الكاش
     تلقائيًا، لأن كل طلب GET من نفس الموقع بيتخزّن (شوف fetch تحت).
     سبب التقسيم: ٦٧ سكربت كانت بتتحمّل مع أول فتح (٦٦١ ك.ب) قبل أي رسم. */
  './index.html',
  './dialogs.js', './supabase.min.js', './cloud-config.js', './db.js', './data-service.js', './drafts.js', './cloud-auth.js', './invite.js', './roles.js', './contacts.js', './people-service.js', './outreach-service.js', './birthday-service.js', './meeting-service.js', './manager-pin.js', './backup-service.js', './contacts-ui.js', './lazy.js', './app.js', './attendance.js', './settings-ui.js', './offline-ui.js', './app-lock.js', './links.js', './notifications.js', './ui.js', './shell.js', './pw-eye.js', './save-state.js', './main.js', './motion.js', './resume.js',
  './style.css', './redesign.css', './meetings.css', './outreach.css', './birthday.css', './design-system.css', './identity.css', './students.css', './meetings-pro.css', './birthday-pro.css', './outreach-pro.css', './contest.css', './exam.css', './app-lock.css', './drive-backup.css', './pw-eye.css', './data-hub.css', './followup.css', './rounds.css', './coptic.css', './synaxarium.css', './ux-pass.css',
  './manifest.webmanifest',
  './assets/fonts/cairo-arabic.woff2', './assets/fonts/cairo-latin.woff2',
  './assets/logo-khedmet-thanawy.png', './assets/logo-khedmet-thanawy-sm.png',
  './assets/icon-192.png'
  /* أصول مش محتاجة عشان التطبيق يفتح: facefinder.bin (قص الوش، ٢٤٠ ك.ب)،
     وأيقونات 512/512-maskable/192-pwa، وملفات نص السنكسار لكل شهر، وصفحة المخدوم
     (student.html/student.js/student.css) — كلها بتتخزّن تلقائيًا أول مرة تُستخدم. */
];

/* ملفات بتتحمل عند الحاجة (مش وقت التثبيت) — بنحسبها في فحص «جاهز للعمل بدون نت» بس */
const OPTIONAL = ['./pdf-assets.js'];

/* ملفات الشاشات اللي بتتحمّل وقت الحاجة: العامل بيقبل يخزّنها لما الصفحة تطلب.
   القائمة دي نسخة من خريطة lazy.js، وفي فحص في البوابة (I454) بيفشل لو اختلفوا. */
const VIEW_FILES = [
  'students-ui.js',
  'xlsx-export.js',
  'xlsx-import.js',
  'cards-render.js',
  'qr-gen.js',
  'jsqr.js',
  'qr-attendance.js',
  'exam-ui.js',
  'meetings-ui.js',
  'meetings-pro.js',
  'rounds-ui.js',
  'plan.js',
  'pdf-loader.js',
  'pdf.js',
  'reports-pdf.js',
  'team-ui.js',
  'pico.js',
  'face-crop.js',
  'regularity-ui.js',
  'followup.js',
  'birthday-ui.js',
  'birthday-pro.js',
  'outreach-ui.js',
  'contest-service.js',
  'contest-cert.js',
  'contest-ui.js',
  'data-hub.js',
  'drive-backup.js',
  'promotion-service.js',
  'promotion-ui.js',
  'weekly-dashboard.js',
  'synaxarium/synaxarium-index.js',
  'coptic-calendar.js',
  'synaxarium.js',
  'coptic-ui.js',
];

/* هل الصفحة المحفوظة كاملة؟ (وجود علامة النهاية في آخر الملف) */
async function docIsComplete(res) {
  if (!res || !res.ok) return false;
  try {
    const t = await res.clone().text();
    return t.indexOf(DOC_MARK) !== -1;
  } catch (_) { return false; }
}

/* ---------- جلب بميزانية ----------
   المشكلة اللي كانت بتخلّي الشاشة تعلّق للأبد: fetch() بترجع لما الهيدرز توصل، وبعدها قراءة
   الجسم (docIsComplete / text) كانت من غير أي مؤقت. اتصال بيوصل هيدرز وبيقف في نص الجسم
   كان بيخلّي الرد على الصفحة ما يوصلش أبدًا. المؤقت هنا بيمتد على الاتنين، ولما يخلص بنلغي الطلب. */
async function fetchBounded(req, ms) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => { try { ctrl.abort(); } catch (_) { } }, ms);
  try { return await fetch(req, { signal: ctrl.signal }); }
  finally { clearTimeout(timer); }
}
async function fetchTextBounded(req, ms) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => { try { ctrl.abort(); } catch (_) { } }, ms);
  try {
    const res = await fetch(req, { signal: ctrl.signal });
    if (!res) return { res: null, text: '' };
    const text = await res.text();                 /* نفس الإشارة: التعليق في الجسم بيقطع هنا */
    return { res, text };
  } finally { clearTimeout(timer); }
}
const docMetaVersion = text => { const m = /meta name="kt-version" content="([^"]+)"/.exec(text || ''); return m ? m[1] : null; };
const htmlResponse = text => new Response(text, { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } });

/* تحديث نسخة الصفحة في الخلفية بعد ما سلّمنا المحفوظ. ممنوع نكتب نسخة مختلفة عن نسخة الـ SW
   الشغال (خلط صفحة جديدة بكود قديم)، والنسخة الأحدث بياخدها الـ SW الجديد لما يثبت. */
async function refreshShellDoc(cache, req) {
  const got = await fetchTextBounded(req, NAV_TIMEOUT);
  const text = got.text || '';
  if (!got.res || !got.res.ok || text.indexOf(DOC_MARK) === -1) return;
  const ver = docMetaVersion(text);
  if (ver && ver !== VERSION) return;
  await cache.put('./index.html', htmlResponse(text));
}

/* ملف ناقص في الكاش الحالي: بندوّر في نسخة تانية قبل ما نروح للشبكة.
   كده نسخة ناقصة واحدة ما تقدرش تعلّق الصفحة على نت واقف. */
async function matchOlderShell(req) {
  try {
    const keys = await caches.keys();
    for (const k of keys) {
      if (k === CACHE || !k.startsWith(SHELL_PREFIX)) continue;
      const c = await caches.open(k);
      const hit = await c.match(req, { ignoreSearch: true });
      if (hit) return hit;
    }
  } catch (_) { }
  return null;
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
    const one = async u => {
      for (let attempt = 0; attempt < 3; attempt++) {
        try { await c.add(new Request(u, { cache: 'reload' })); return; }
        catch (e) { if (attempt === 2) missing.push(u); else await new Promise(r => setTimeout(r, 400 * (attempt + 1))); }
      }
    };
    /* على دفعات: تثبيت ٩٠ ملف مرة واحدة بيسحب النت كله من أول فتح للصفحة */
    for (let i = 0; i < SHELL.length; i += INSTALL_BATCH) {
      await Promise.all(SHELL.slice(i, i + INSTALL_BATCH).map(one));
    }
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
    const old = keys.filter(k => k.startsWith(SHELL_PREFIX) && k !== CACHE);
    /* الكاش القديم بيتشال بس لو الجديد كامل. نسخة ناقصة (ملف فشل تحميله) بتسيب القديم
       كطبقة احتياطية، فالملف الناقص يتجاب من هناك بدل ما يعلّق الصفحة على نت واقف. */
    const mine = await caches.open(CACHE);
    const have = (await mine.keys()).length;
    if (have >= SHELL.length - 3) await Promise.all(old.map(k => caches.delete(k)));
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

/* الحارس ده بيمنع العامل القديم إنه يكتب في كاش النسخة الشغالة بعد ما يبقى فيه
   عامل جديد مستني أو بيثبت: الكتابة وقتها بتبقى من نسخة اتأخرت، ومكانها الكاش الجديد مش القديم. */
async function isSuperseded() {
  try { const r = self.registration; return !!(r && (r.installing || r.waiting)); } catch (_) { return false; }
}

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
      /* نسخة محفوظة كاملة = بنسلّمها فورًا، من غير أي انتظار للشبكة.
         كل ثانية انتظار هنا معناها ثانية شاشة البداية بتاعة النظام على الموبايل،
         ولو الشبكة واقفة كان الانتظار بيوصل ٤.٥ ثانية قبل أي رسم. التحديث في الخلفية. */
      if (cached) {
        e.waitUntil(refreshShellDoc(cache, req).catch(() => { }));
        return cached;
      }
      /* مفيش نسخة محفوظة: الشبكة بميزانية واحدة على الهيدرز والجسم */
      try {
        const got = await fetchTextBounded(req, NAV_TIMEOUT);
        const text = got.text || '';
        if (got.res && got.res.ok && text.indexOf(DOC_MARK) !== -1) {
          const ver = docMetaVersion(text);
          if (!ver || ver === VERSION) {
            const res = htmlResponse(text);
            cache.put('./index.html', htmlResponse(text)).catch(() => { });
            return res;
          }
        }
      } catch (_) { /* الميزانية خلصت أو الاتصال قطع */ }
      /* صفحة ناقصة = شاشة فاضية للأبد. بنقولها بالعربي بدل كده. */
      return new Response(recoveryHtml(), { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
    })());
    return;
  }

  /* ---------- الملفات: الكاش أولًا + تحديث في الخلفية ---------- */
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    let hit = await cache.match(req, { ignoreSearch: true });
    if (!hit) hit = await matchOlderShell(req);
    const refresh = (async () => {
      try {
        const res = await fetchBounded(req, SUB_TIMEOUT);
        /* ممنوع نكتب ملف فرعي في الكاش والعامل الجديد مستني: ده كان بيخلط نسختين */
        if (res && res.ok && res.type === 'basic' && !(await isSuperseded())) cache.put(req, res.clone()).catch(() => { });
        return res;
      } catch (_) { return null; }
    })();
    if (hit) { e.waitUntil(refresh.catch(() => { })); return hit; }
    const res = await refresh;
    /* ملف مش موجود في الكاش والشبكة واقفة: بنرجّع فشل صريح. المتصفح بيفكّ الرسم،
       وشاشة الاسترجاع بتظهر، بدل ما الستايل يفضل «مستني» والصفحة ما ترسمش أبدًا. */
    return res || Response.error();
  })());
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



/* الصفحة بتطلب من العامل إنه يخلّي ملفات شاشة اتفتحت دائمة على الجهاز.
   السبب المقاس: في أول ثواني الجلسة الصفحة مش مسيطر عليها العامل، فملفات الشاشات
   اللي بتتحمّل في الثواني دي ما بتوصلش للعامل أصلًا وما بتتخزّنش — شاشة تقيلة كانت
   تفتح أونلاين وتقول «مش على الجهاز» أول ما النت يقطع. الطلب ده بيسدّ الفجوة. */
self.addEventListener('message', e => {
  const d = e.data || {};
  if (d.type !== 'kt-cache-view' || !Array.isArray(d.urls)) return;
  /* مش بنثق في اللي جاي: بنقبل بس ملفات الشاشات اللي التطبيق بيعلنها (VIEW_FILES)،
     بنفس أصل الصفحة، وبنفس استثناء /data/ اللي في معالج الطلبات — البيانات الأولية
     عمرها ما تدخل الكاش. */
  const urls = [];
  for (const u of d.urls) {
    if (typeof u !== 'string' || urls.length >= 80) continue;
    let parsed;
    try { parsed = new URL(u); } catch (_) { continue; }
    if (parsed.origin !== self.location.origin) continue;
    if (/\/data\//.test(parsed.pathname)) continue;
    const name = parsed.pathname.split('/').pop();
    if (!VIEW_FILES.includes(name)) continue;
    /* المسار الكامل مش نسبي: new Request('/x.js') بيرمي في المتصفح، وطلب الشبكة لازم يبقى مطلق */
    if (!urls.includes(parsed.href)) urls.push(parsed.href);
  }
  if (!urls.length) return;
  e.waitUntil((async () => {
    try {
      const cache = await caches.open(CACHE);
      for (const u of urls) {
        /* الفحص جوه اللوب زي مسار الطلبات: عامل اتبدّل في نص الكتابة ما يكمّلش يكتب
           في كاش بايظ */
        if (await isSuperseded()) return;
        try {
          if (await cache.match(u, { ignoreSearch: true })) continue;
          const res = await fetchBounded(new Request(u, { credentials: 'same-origin' }), SUB_TIMEOUT);
          if (res && res.ok && res.type === 'basic') await cache.put(u, res.clone());
        } catch (_) { }
      }
    } catch (_) { }
  })());
});

/* ---------- Web Push (باتش 1.2.0): تنبيه حقيقي حتى والتطبيق مقفول ---------- */
self.addEventListener('push', e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (_) { d = { title: 'خدمة ثانوي', body: e.data ? e.data.text() : '' }; }
  const title = d.title || 'خدمة ثانوي';
  e.waitUntil(self.registration.showNotification(title, {
    body: d.body || '', tag: d.tag || 'kt-push', renotify: true, requireInteraction: true, silent: false,
    vibrate: [300, 120, 300, 120, 600], dir: 'rtl', lang: 'ar', icon: 'assets/pwa-icon-192.png', badge: 'assets/pwa-icon-192.png',
    data: { meetingId: d.meetingId || null, roundId: d.roundId || null }
  }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const dt = e.notification.data || {};
  const mid = dt.meetingId, rid = dt.roundId;
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of all) { if ('focus' in c) { try { if (rid) c.postMessage({ type: 'kt-open-round', roundId: rid }); else if (mid) c.postMessage({ type: 'kt-open-meeting', meetingId: mid }); } catch (_) { } return c.focus(); } }
    /* التطبيق مقفول: الهدف بيسافر مع الفتح، للجولة وللاجتماع.
       الصيغة القديمة ?round= لسه مقروءة عند العميل، فتنبيه قديم ما يضيعش. */
    if (self.clients.openWindow) {
      const target = rid ? './?open=round&id=' + encodeURIComponent(rid)
        : mid ? './?open=meeting&id=' + encodeURIComponent(mid)
        : './';
      return self.clients.openWindow(target);
    }
  })());
});
