/* tools/gate/checks/browser.mjs — L4: the real app in a real Chrome.
 *
 * Covers the two things that only a browser can prove: what the service worker
 * serves for each kind of navigation, and that the app reaches a usable screen
 * without a single script error.
 *
 * Needs playwright-core. It is deliberately NOT a dependency of this repo
 * (a root package.json would change how Vercel builds the site). Install it
 * outside the repo and point the gate at it:
 *     npm i playwright-core --prefix /workspace/gate-deps
 * or set KTGATE_DEPS to any directory that has node_modules/playwright-core.
 */
import http from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { ROOT, createRun, read } from '../lib/harness.mjs';

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8', '.png': 'image/png',
  '.woff2': 'font/woff2', '.bin': 'application/octet-stream', '.svg': 'image/svg+xml',
};

async function loadChromium() {
  const candidates = [
    process.env.KTGATE_DEPS ? path.join(process.env.KTGATE_DEPS, 'node_modules/playwright-core/index.js') : null,
    '/workspace/gate-deps/node_modules/playwright-core/index.js',
  ].filter(Boolean);
  const pick = m => m.chromium || (m.default && m.default.chromium) || null;
  try { const m = await import('playwright-core'); if (pick(m)) return pick(m); } catch { /* fall through */ }
  for (const c of candidates) {
    if (!existsSync(c)) continue;
    try { const m = await import('file://' + c); if (pick(m)) return pick(m); } catch { /* next */ }
  }
  return null;
}

/* A stalled connection: the server accepts the request and never answers.
   This is what the worker sees on a bad mobile network, and it is the only way to
   reproduce the endless OS splash, because the page never gets a frame to paint. */
let STALL = false;
const HELD = [];

function startServer() {
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    if (u.pathname === '/__stall/on') { STALL = true; res.writeHead(200, { 'Content-Type': 'text/plain' }); res.end('on'); return; }
    if (u.pathname === '/__stall/off') { STALL = false; HELD.splice(0).forEach(r => { try { r.destroy(); } catch (_) { } }); res.writeHead(200, { 'Content-Type': 'text/plain' }); res.end('off'); return; }
    if (STALL) { HELD.push(res); return; }
    let rel = decodeURIComponent(u.pathname);
    if (rel === '/' || rel === '') rel = '/index.html';
    const file = path.join(ROOT, rel);
    if (!file.startsWith(ROOT) || !existsSync(file)) { res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('not found'); return; }
    const type = MIME[path.extname(file)] || 'application/octet-stream';
    const body = readFileSync(file);
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' });
    res.end(body);
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port })));
}


/* FIX-048: a cold open with no usable session and no network. The cache is the real
   service-worker cache, the saved copy is written by the app's own snapshotSave, and only
   the session call is stubbed — because that is the boundary that varies (hang, silent
   null, aged token). mode: 'hang' | 'null' | 'expired'. */
async function coldOpenCase(browser, base, o) {
  const uid = 'u-offline-check';
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'ar-EG', timezoneId: 'Africa/Cairo' });
  await ctx.route('**/*.supabase.co/**', r => r.abort());
  await ctx.route('**/supabase.co/**', r => r.abort());
  await ctx.addInitScript(({ mode, uid }) => {
    let real;
    Object.defineProperty(window, 'KTDB', {
      configurable: true,
      get() { return real; },
      set(v) {
        real = v;
        try {
          if (mode === 'hang') v.session = () => { const e = new Error('no reply'); e.name = 'KTTimeout'; return Promise.reject(e); };
          else if (mode === 'slowhang') v.session = () => new Promise((_, rej) => setTimeout(() => { const e = new Error('no reply'); e.name = 'KTTimeout'; rej(e); }, 12000));
          else if (mode === 'null') v.session = () => Promise.resolve(null);
          else v.session = () => Promise.resolve({ user: { id: uid, email: 'offline@example.test' }, expires_at: Math.floor(Date.now() / 1000) - 3600, access_token: 'x' });
        } catch (_) { }
      },
    });
  }, { mode: o.session, uid });
  const cp = await ctx.newPage();
  try {
    await cp.goto(base + '/', { waitUntil: 'load', timeout: 30000 });
    await cp.evaluate(() => navigator.serviceWorker.ready.then(r => !!r.active));
    await cp.waitForTimeout(700);
    const cached = await cp.evaluate(async () => { const ks = await caches.keys(); if (!ks.length) return 0; const c = await caches.open(ks[0]); return (await c.keys()).length; });
    const seed = await cp.evaluate(async ({ uid, identity, cacheFile, snap }) => {
      const me = { userId: uid, role: 'admin', name: 'admin', canManageAccounts: true };
      if (identity) { localStorage.setItem('kt-session-uid-v1', uid); localStorage.setItem('kt-account-scope-v1', uid); }
      if (identity && cacheFile) localStorage.setItem('kt-me-cache-v1', JSON.stringify(me));
      let saved = { ok: false };
      if (snap) {
        saved = await window.KTDB.snapshotSave({
          uid, role: 'admin', me, at: new Date().toISOString(), appVersion: 'gate', dataVersion: 8, counts: { students: 1 },
          data: { version: 8, students: [{ id: 'S-OFF1', name: 'SAVED-ROW', grade: 'g', active: true }], meetings: [], servants: [], attendance: [], outreach: [], settings: {}, auditLog: [] },
        });
      }
      return { ok: saved && saved.ok };
    }, { uid, identity: o.identity !== false, cacheFile: o.cacheFile !== false, snap: o.snap !== false });
    await ctx.setOffline(true);
    await cp.reload({ waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => { });
    await cp.waitForTimeout(o.waitMs || 6000);
    const seen = await cp.evaluate(() => {
      const g = document.getElementById('ktCloudGate');
      const body = (document.body ? document.body.innerText : '') || '';
      return {
        gate: !!(g && getComputedStyle(g).display !== 'none'),
        gateText: g ? (g.innerText || '').replace(/\s+/g, ' ').slice(0, 200) : '',
        offline: document.body.classList.contains('is-offline'),
        rows: window.KTData && window.KTData.state && window.KTData.state.students ? window.KTData.state.students.length : 0,
        deadEnd: /\u0645\u0641\u064a\u0634 \u0627\u062a\u0635\u0627\u0644|\u0645\u0641\u064a\u0634 \u0631\u062f \u0645\u0646/.test(body),
        fromSnapshot: document.body.classList.contains('from-snapshot'),
        bootHidden: !!(document.getElementById('bootOverlay') && document.getElementById('bootOverlay').hidden),
      };
    });
    return { cached, seed, seen };
  } finally { try { await ctx.close(); } catch (_) { } }
}

/* A device that has never opened a screen, with the network cut for that screen's files.
   Two silent paths shipped in 2.11.62 and neither said anything: the plans button on the
   dashboard did nothing, and the dashboard's own late cards never arrived. This case drives
   both through the real buttons and requires a note the user can read. */
async function offlineNoteCase(browser, base) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'ar-EG', timezoneId: 'Africa/Cairo' });
  await ctx.route('**/*.supabase.co/**', r => r.abort());
  await ctx.route('**/supabase.co/**', r => r.abort());
  /* never downloaded on this device */
  await ctx.route('**/plan.js*', r => r.abort());
  await ctx.route('**/weekly-dashboard.js*', r => r.abort());
  const p = await ctx.newPage();
  try {
    await p.goto(base + '/', { waitUntil: 'domcontentloaded', timeout: 30000 });
    await p.waitForSelector('#dashboardView', { timeout: 20000 });
    await p.waitForFunction(() => window.__ktAppReady === true, null, { timeout: 20000 }).catch(() => { });
    const seeded = await p.evaluate(() => {
      const st = window.KTData.state;
      const t = new Date();
      const friday = new Date(t.getTime() + 7 * 86400000);
      /* «اليوم» عند التطبيق بتوقيت القاهرة، مش UTC (I319): التاريخ من toISOString كان
         بيختلف يوم بين ٢٢:٠٠ و٢٤:٠٠ UTC. */
      const iso = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(friday);
      st.meetings = [{ id: 'M-OFF', name: 'اجتماع', date: iso, type: 'weekly', status: 'upcoming', grade: '' }];
      if (window.KTRole && window.KTRole.set) window.KTRole.set({ role: 'admin', name: 'أمين الخدمة', servantId: '' });
      try { window.markAllDirty(); } catch (_) { }
      window.go('dashboard');
      return { meetings: st.meetings.length, date: iso };
    });
    await p.waitForTimeout(900);
    const dashNote = await p.evaluate(() => {
      const n = document.querySelector('#dashboardView .kt-lazy-note');
      return n ? (n.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 140) : '';
    });
    const clicked = await p.evaluate(() => {
      const b = document.getElementById('openNextPlan');
      if (!b) return false;
      b.click();
      return true;
    });
    await p.waitForTimeout(1400);
    const after = await p.evaluate(() => {
      const n = document.querySelector('#plansView .kt-lazy-note') || document.getElementById('ktLazyNote-plans');
      const active = document.querySelector('.view.active');
      return {
        planNote: n ? (n.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 140) : '',
        active: active ? active.id : '',
        body: (document.body.innerText || '').replace(/\s+/g, ' ').slice(0, 200),
      };
    });
    return { seeded, clicked, dashNote, ...after };
  } finally { try { await ctx.close(); } catch (_) { } }
}

/* I458: offline, the settings storage card must say so at once. The card used to await
   KTData.diagnostics(), which reads the cloud and never settles without a network, so it drew
   nothing at all. With the fix it reads navigator.onLine and paints one honest line immediately;
   the 2.5 s bound is only for a slow cloud. The timing matters: a card that appears after a
   timeout has still failed the person looking at it. */
async function offlineSettingsCase(browser, base) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'ar-EG', timezoneId: 'Africa/Cairo' });
  const p = await ctx.newPage();
  try {
    await p.goto(base + '/', { waitUntil: 'domcontentloaded', timeout: 30000 });
    await p.waitForFunction(() => window.__ktAppReady === true, null, { timeout: 20000 });
    await p.evaluate(async () => { try { await navigator.serviceWorker.ready; } catch (_) { } });
    await p.evaluate(async () => { await window.go('settings'); });
    await p.waitForTimeout(1200);
    await ctx.setOffline(true);
    await p.reload({ waitUntil: 'domcontentloaded', timeout: 30000 });
    await p.waitForFunction(() => window.__ktAppReady === true, null, { timeout: 20000 });
    const t0 = Date.now();
    await p.evaluate(async () => { await window.go('settings'); });
    let text = '';
    let ms = 0;
    for (let i = 0; i < 40; i++) {
      text = await p.evaluate(() => { const b = document.getElementById('storageInfo'); return b ? (b.innerText || '').trim() : ''; });
      if (text.includes('\u0645\u0634 \u0645\u062a\u0627\u062d \u0628\u062f\u0648\u0646 \u0646\u062a')) { ms = Date.now() - t0; break; }
      await p.waitForTimeout(100);
    }
    const details = await p.evaluate(() => { const b = document.getElementById('storageInfo'); const d = b && b.querySelector('details'); return d ? (d.textContent || '') : ''; });
    return { said: text.includes('\u0645\u0634 \u0645\u062a\u0627\u062d \u0628\u062f\u0648\u0646 \u0646\u062a'), ms, hasVersion: /\d+\.\d+\.\d+/.test(details), card: text.replace(/\s+/g, ' ').slice(0, 140) };
  } finally { try { await ctx.close(); } catch (_) { } }
}

/* ---------- I460/I461: الامتحان الحقيقي من صفحة المخدوم ----------
   student.js كله closure واحد من غير أي نقطة دخول مصدّرة، فالسؤال «الامتحان بيمشي
   من أوله لآخره؟» ما ينفعش يتجاوب عليه بنداء دالة في sandbox: لازم الصفحة نفسها،
   والأزرار الحقيقية، والسيرفر بيترد عليه على حدود الشبكة (نفس حدود التسجيل والدخول
   اللي الطبقة دي بتشتغل عليها). الفحص بيحل امتحان كامل: يبدأ، يجاوب، الحفظ التلقائي
   يوصل للسيرفر، يسلّم بالزرار، ويشوف درجته. والحالة التانية: الوقت بيخلص لوحده
   فالصفحة بتسلّم من غير ما تسأل حد. */
function studentExamCase(browser, base, o) {
  const QUESTIONS = [
    { text: 'عاصمة مصر هي؟', type: 'mcq', options: ['الإسكندرية', 'القاهرة', 'أسوان'], correct: 1 },
    { text: 'الصلاة أهم من الدراسة', type: 'tf', options: ['صح', 'غلط'], correct: 0 },
  ];
  return (async () => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'ar-EG', timezoneId: 'Africa/Cairo' });
    const calls = [];
    let raceT0 = 0;
    await ctx.route('**/*.supabase.co/**', async route => {
      const req = route.request();
      const u = new URL(req.url());
      const name = (u.pathname.split('/rpc/')[1] || '').trim();
      let body = null; try { body = req.postDataJSON(); } catch (_) { }
      calls.push({ name, body });
      let data = {};
      if (name === 'kt_exam_active') data = { active: [] };
      else if (name === 'kt_student_home') {
        data = {
          name: 'أحمد مينا', gender: 'ولد', grade: 'أولى ثانوي', education: 'عام', photo: null,
          attendance: { present: 3, absent: 1, excused: 0, recent: [] },
          exams: [{ id: 'E-1', title: 'امتحان الترم', count: QUESTIONS.length, durationMin: 10, status: 'open' }],
          results: [],
        };
      } else if (name === 'kt_exam_start') {
        const nth = calls.filter(c => c.name === 'kt_exam_start').length;
        /* محاكاة سباق جهازين: النداء الأول بياخد attempt_used والمحاولة شغالة،
           والنداء التاني بيلاقي الصف فبيرجّعها استئناف. */
        if (o.firstStart === 'attempt_used' && nth === 1) data = { error: 'attempt_used' };
        else if (o.raceMs && (Date.now() - (raceT0 || (raceT0 = Date.now()))) < o.raceMs) data = { error: 'attempt_used' };
        else data = { attemptId: 'A-GATE-1', title: 'امتحان الترم', durationMin: 10, secondsLeft: o.secondsLeft, questions: QUESTIONS, answers: {} };
      } else if (name === 'kt_exam_save') data = { ok: true };
      else if (name === 'kt_exam_submit') data = { score: 2, max: 2 };
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(data) });
    });
    const page = await ctx.newPage();
    const dialogs = [];
    page.on('dialog', async d => { dialogs.push(d.message()); if (o.dismiss) await d.dismiss(); else await d.accept(); });
    const pageErrors = [];
    page.on('pageerror', e => pageErrors.push(e.message));
    const seen = { home: false, questions: 0, selected: 0, result: '', timer: '' };
    const waitFor = async (fn, ms) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (fn()) return true; await page.waitForTimeout(100); } return fn(); };
    try {
      await page.goto(base + '/student.html#t=AbCdEfGhIjKlMnOpQrStUvWx', { waitUntil: 'domcontentloaded', timeout: 20000 });
      await page.waitForSelector('[data-exam="E-1"]', { timeout: 10000 });
      seen.home = true;
      await page.click('[data-exam="E-1"]');
      /* الظرف مقفول لحد الدوسة: الدوسة الأولى بتفتح الكارت (exam-card.open) وبتغيّر
         نص الزر لـ«ابدأ الامتحان»، والدوسة التانية على نفس الزر بتطلع تأكيد البدء،
         والتالتة على [data-go] هي اللي بتبدأ فعلًا. */
      await page.waitForSelector('.exam-card.open', { timeout: 10000 });
      await page.click('#examBtn');
      await page.waitForSelector('.stu-confirm [data-go]', { timeout: 10000 });
      seen.startLabel = await page.evaluate(() => { const b = document.getElementById('examBtn'); return b ? (b.textContent || '').trim() : ''; });
      if (o.doubleStart) {
        /* ضغطتان في نفس اللحظة على زر البدء جوه التأكيد (FIX-067): الحدثين بيطلعوا
           قبل ما أي رد يرجع من السيرفر، زي دوسة مزدوجة حقيقية على موبايل. */
        await page.evaluate(() => { const b = document.querySelector('.stu-confirm [data-go]'); b.click(); b.click(); });
      } else {
        await page.click('.stu-confirm [data-go]');
      }
      await page.waitForSelector('.ex-q', { timeout: 10000 });
      seen.questions = await page.$$eval('.ex-q', els => els.length);
      for (const [q, opt] of o.pick) await page.click('.ex-opt[data-q="' + q + '"][data-o="' + opt + '"]');
      seen.selected = await page.$$eval('.ex-opt.sel', els => els.length);
      /* the label the button carries before anything is pressed: a cancel has to leave it as it was */
      seen.btnBefore = await page.evaluate(() => { const b = document.getElementById('exSubmit'); return b ? (b.textContent || '').trim() : ''; });
      /* الحفظ التلقائي (markDirty → flushSave بعد 1.2 ثانية) لازم يوصل السيرفر */
      await waitFor(() => calls.some(c => c.name === 'kt_exam_save'), 6000);
      seen.timer = await page.evaluate(() => (document.getElementById('exTimer') || {}).textContent || '');
      if (o.auto) {
        await waitFor(() => calls.some(c => c.name === 'kt_exam_submit'), (o.secondsLeft + 12) * 1000);
      } else {
        await page.click('#exSubmit');
        if (o.dismiss) {
          /* cancel: nothing should reach the server, and the page should come back to itself */
          await page.waitForTimeout(1200);
          seen.after = await page.evaluate(() => {
            const b = document.getElementById('exSubmit');
            return { questions: document.querySelectorAll('.ex-q').length, btn: b ? (b.textContent || '').trim() : '', disabled: b ? !!b.disabled : null };
          });
        } else {
          await waitFor(() => calls.some(c => c.name === 'kt_exam_submit'), 8000);
        }
      }
      await page.waitForTimeout(600);
      seen.result = await page.evaluate(() => (document.body.innerText || '').replace(/\s+/g, ' ').slice(0, 160));
      seen.timerAfter = await page.evaluate(() => (document.getElementById('exTimer') || {}).textContent || '');
    } finally { try { await ctx.close(); } catch (_) { } }
    const saves = calls.filter(c => c.name === 'kt_exam_save');
    const submits = calls.filter(c => c.name === 'kt_exam_submit');
    return {
      seen, dialogs, pageErrors,
      starts: calls.filter(c => c.name === 'kt_exam_start').length,
      saveAnswers: saves.length ? (saves[saves.length - 1].body || {}).p_answers || {} : null,
      submitAnswers: submits.length ? (submits[submits.length - 1].body || {}).p_answers || {} : null,
      submitAttempt: submits.length ? (submits[submits.length - 1].body || {}).p_attempt_id || '' : '',
    };
  })();
}

/* الجملة اللي التطبيق بيقولها لما الشبكة ميتة: أي خطأ تاني في السيناريوهات دي معناه عيب مش سيناريو */
const NET_SAID = /مفيش اتصال بالسيرفر|مشكلة في الاتصال بالسيرفر|تعذر الاتصال/;


/* ---------- offline: الشارة والحفظ الشغال ----------
   الحالتين دول مش قابلين للقياس من غير متصفح: الشارة نص على الشاشة بيتقري من الطابور،
   و«حفظ شغال» حالة زمنية لازم الضغطة التانية تجيها وهي شغالة. */
function offlineBusyCase(browser, base, o) {
  return (async () => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'ar-EG', timezoneId: 'Africa/Cairo' });
    const hold = (o && o.holdMs) || 0;
    const route = async r => { if (hold) await new Promise(x => setTimeout(x, hold)); return r.abort(); };
    await ctx.route('**/*.supabase.co/**', route);
    await ctx.route('**/supabase.co/**', route);
    /* الجهاز مسجّل دخول من قبل: البوابة السحابية مش موضوع الفحص ده، والشبكة مقطوعة فمش هتقدر تتحقق */
    await ctx.addInitScript(uid => {
      let real;
      Object.defineProperty(window, 'KTDB', {
        configurable: true,
        get() { return real; },
        set(v) {
          real = v;
          try { v.session = () => Promise.resolve({ user: { id: uid, email: 'offline@example.test' }, expires_at: Math.floor(Date.now() / 1000) + 3600, access_token: 'x' }); } catch (_) { }
        },
      });
      try {
        localStorage.setItem('kt-session-uid-v1', uid);
        localStorage.setItem('kt-account-scope-v1', uid);
        localStorage.setItem('kt-me-cache-v1', JSON.stringify({ userId: uid, role: 'admin', name: 'admin', canManageAccounts: true }));
      } catch (_) { }
    }, 'u-offline-check');
    const p = await ctx.newPage();
    const errs = [];
    p.on('pageerror', e => errs.push(e.message));
    const out = { errs };
    try {
      await p.goto(base + '/', { waitUntil: 'domcontentloaded', timeout: 30000 });
      await ctx.setOffline(true);
      await p.waitForSelector('#dashboardView', { timeout: 20000 });
      await p.waitForFunction(() => window.__ktAppReady === true, null, { timeout: 20000 }).catch(() => { });
      /* الحفظ الشغال حالة زمنية: بنبطّأ الحفظ نفسه بدل ما نستنى الشبكة، لأن الطابور بيحفظ
         على الجهاز من غير شبكة أصلًا فالحفظ بيلحق يخلص قبل ما نقيس. */
      if (hold) await p.evaluate(ms => {
        const real = window.trySave;
        window.trySave = async function () { await new Promise(r => setTimeout(r, ms)); return real.apply(this, arguments); };
      }, hold);
      await p.evaluate(() => {
        const st = window.KTData.state;
        const iso = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
        st.students = [
          { id: 'S-OB1', name: 'مينا', grade: 'أولى ثانوي', active: true },
          { id: 'S-OB2', name: 'كيرلس', grade: 'أولى ثانوي', active: true }
        ];
        st.meetings = [{ id: 'M-OB', name: 'اجتماع', date: iso, type: 'weekly', status: 'open', grade: '' }];
        st.attendance = []; st.outreach = []; st.servants = [];
        if (window.KTRole && window.KTRole.set) window.KTRole.set({ role: 'admin', name: 'أمين الخدمة', servantId: '' });
        try { window.markAllDirty(); } catch (_) { }
        window.go('attendance');
        window.KTAttendance.setMeeting('M-OB');
        window.KTAttendance.render();
      });
      await p.waitForTimeout(500);
      const badge = () => p.evaluate(() => {
        const b = document.getElementById('offlineBadge');
        const t = b && b.querySelector('span');
        return { hidden: !!(b && b.hidden), text: t ? (t.textContent || '').replace(/\s+/g, ' ').trim() : '',
          /* الشارة بتعدّ الحاجات (records) مش العمليات: نفس الرقم اللي بيتقال للخادم */
          queued: (window.KTData && window.KTData.pendingInfo) ? ((window.KTData.pendingInfo().records != null ? window.KTData.pendingInfo().records : window.KTData.pendingInfo().count) || 0) : -1 };
      });
      out.before = await badge();
      out.steps = [];
      const sids = ['S-OB1', 'S-OB2'];
      for (let i = 0; i < 3; i++) {
        await p.evaluate(sid => {
          const b = document.querySelector('.att-row[data-sid="' + sid + '"] button[data-st="present"]');
          if (b) b.click();
        }, sids[i % 2]);
        await p.waitForTimeout(120);
        const btn = await p.evaluate(() => { const b = document.getElementById('attSaveBtn'); return { text: b ? (b.textContent || '').trim() : '', disabled: !!(b && b.disabled) }; });
        await p.evaluate(() => { const b = document.getElementById('attSaveBtn'); if (b) b.click(); });
        if (hold) {
          await p.waitForTimeout(150);
          out.busyBtn = await p.evaluate(() => { const b = document.getElementById('attSaveBtn'); return b ? (b.textContent || '').trim() : ''; });
          /* الزر معطّل وهو بيحفظ، فالضغطة التانية مش بتوصل له — اللي بيوصل فعلًا هو علامة
             جديدة أثناء الحفظ. لازم تفضل في الطابور وتتقال، مش تتفاجئ بعدين. */
          await p.evaluate(() => {
            const b = document.querySelector('.att-row[data-sid="S-OB2"] button[data-st="absent"]');
            if (b) b.click();
          });
          await p.waitForTimeout(hold + 900);
          out.lateToast = await p.evaluate(() => { const t = document.getElementById('toast'); return t ? (t.textContent || '').trim() : ''; });
          out.latePending = await p.evaluate(() => (window.KTAttendance && window.KTAttendance.pendingCount) ? window.KTAttendance.pendingCount() : -1);
        } else {
          await p.waitForTimeout(700);
        }
        out.steps.push({ btn, badge: await badge() });
      }
      out.after = await badge();
      /* رجوع النت: الشارة كانت بتفضل تقول «بدون إنترنت» والنت شغال. اللي بيهم: النص
         يقول الحقيقة — متصل، وفيه شغل مستني — مش إن الشغل اترفع (ده مش من شغلنا هنا). */
      if (o && o.onlineAfter) {
        await ctx.setOffline(false);
        await p.evaluate(() => { window.dispatchEvent(new Event('online')); });
        await p.waitForTimeout(500);
        out.onlineBadge = await badge();
      }
    } catch (e) { out.error = String((e && e.message) || e); }
    try { await ctx.close(); } catch (_) { }
    return out;
  })();
}


/* ---------- I504: توزيع الوحدة أثناء حفظ شغال ----------
   persist() بترجع false في حالتين: حفظ شغال، أو فشل حقيقي. الشاشة كانت بتقول «تعذر حفظ
   التوزيع» في الأولى، أو ما تقولش حاجة خالص في «وزّع الوحدة». الفحص بيمسك حفظ شغال
   (trySave متبطّأة) ويضغط مرتين، ويقرا اللي الخادم بيشوفه. */
function roundsBusyCase(browser, base) {
  return (async () => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'ar-EG', timezoneId: 'Africa/Cairo' });
    await ctx.route('**/*.supabase.co/**', r => r.abort());
    await ctx.route('**/supabase.co/**', r => r.abort());
    await ctx.addInitScript(uid => {
      let real;
      Object.defineProperty(window, 'KTDB', {
        configurable: true,
        get() { return real; },
        set(v) { real = v; try { v.session = () => Promise.resolve({ user: { id: uid, email: 'offline@example.test' }, expires_at: Math.floor(Date.now() / 1000) + 3600, access_token: 'x' }); } catch (_) { } },
      });
      try {
        localStorage.setItem('kt-session-uid-v1', uid);
        localStorage.setItem('kt-account-scope-v1', uid);
        localStorage.setItem('kt-me-cache-v1', JSON.stringify({ userId: uid, role: 'admin', name: 'admin', canManageAccounts: true }));
      } catch (_) { }
    }, 'u-offline-check');
    const p = await ctx.newPage();
    const errs = [];
    p.on('pageerror', e => errs.push(e.message));
    const out = { errs };
    try {
      await p.goto(base + '/', { waitUntil: 'domcontentloaded', timeout: 30000 });
      await p.waitForSelector('#dashboardView', { timeout: 20000 });
      await p.waitForFunction(() => window.__ktAppReady === true, null, { timeout: 20000 }).catch(() => { });
      await p.evaluate(() => {
        const st = window.KTData.state;
        const iso = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
        st.students = [
          { id: 'S-RB1', name: 'مينا', grade: 'أولى ثانوي', gender: 'ولد', active: true },
          { id: 'S-RB2', name: 'بيشوي', grade: 'أولى ثانوي', gender: 'ولد', active: true },
          { id: 'S-RB3', name: 'مارينا', grade: 'أولى ثانوي', gender: 'بنت', active: true }
        ];
        st.servants = [{ id: 'V1', name: 'خادم أول', active: true }];
        st.rounds = [{ id: 'R1', name: 'جولة', from: iso, to: iso, status: 'open' }];
        st.roundItems = [];
        if (window.KTRole && window.KTRole.set) window.KTRole.set({ role: 'admin', name: 'أمين الخدمة', servantId: '' });
        try { window.markAllDirty(); } catch (_) { }
        window.go('outreach');
      });
      await p.waitForTimeout(600);
      out.opened = await p.evaluate(() => {
        const b = document.querySelector('[data-rd-open="R1"]');
        if (!b) return false;
        b.click();
        return true;
      });
      await p.waitForTimeout(500);
      out.hasFill = await p.evaluate(() => !!document.querySelector('[data-rd-fill]'));
      if (out.hasFill) {
        await p.evaluate(() => {
          /* وحدتين: ولاد وبنات. الأولى بتتحفظ (والحفظ متبطّأ)، والتانية بتتضغط وهي شغالة */
          document.querySelectorAll('[data-rd-unit-sv]').forEach(sel => { sel.value = 'V1'; });
          window.__toasts = []; window.__saves = 0;
          const t = document.getElementById('toast');
          if (t) new MutationObserver(() => { const x = (t.textContent || '').trim(); if (x) window.__toasts.push(x); }).observe(t, { childList: true, characterData: true, subtree: true });
          const real = window.trySave;
          window.trySave = async function () { window.__saves++; await new Promise(r => setTimeout(r, 1500)); return real.apply(this, arguments); };
        });
        const readToast = () => p.evaluate(() => { const t = document.getElementById('toast'); return t ? (t.textContent || '').replace(/\s+/g, ' ').trim() : ''; });
        out.unitCount = await p.evaluate(() => document.querySelectorAll('[data-rd-fill]').length);
        await p.evaluate(() => { const bs = document.querySelectorAll('[data-rd-fill]'); if (bs[0]) bs[0].click(); });
        await p.waitForTimeout(200);
        out.firstToast = await readToast();
        await p.evaluate(() => { const bs = document.querySelectorAll('[data-rd-fill]'); if (bs[1]) bs[1].click(); });
        await p.waitForTimeout(250);
        out.secondToast = await readToast();
        await p.waitForTimeout(2200);
        out.items = await p.evaluate(() => (window.KTData.state.roundItems || []).length);
        out.toasts = await p.evaluate(() => window.__toasts || []);
        out.saves = await p.evaluate(() => window.__saves || 0);
      }
    } catch (e) { out.error = String((e && e.message) || e); }
    try { await ctx.close(); } catch (_) { }
    return out;
  })();
}

function challengeCase(browser, base, withMonthMeetings, allCancelled, clockIso, extraMeetings) {
  return (async () => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'ar-EG', timezoneId: 'Africa/Cairo' });
    const errs = [];
    /* الساعة بتتثبّت من الفحص، مش من تاريخ الجهاز: البايلود بيقول ديسمبر، والشاشة بتحسب
       الشهر من Date. من غير التثبيت الفحص بيموت أول يناير — نفس يوم الإطلاق. */
    const clock = clockIso || '2026-12-15T12:00:00+02:00';
    await ctx.addInitScript(iso => {
      const RealDateCtor = Date;
      const fixed = new RealDateCtor(iso).getTime();
      class FakeDate extends RealDateCtor {
        constructor(...a) { if (!a.length) { super(fixed); } else { super(...a); } }
        static now() { return fixed; }
      }
      window.Date = FakeDate;
    }, clock);
    const rec = [
      { date: '2026-12-05', meeting: 'اجتماع', status: 'present' },
      { date: '2026-12-12', meeting: 'اجتماع', status: 'absent' },
      { date: '2026-12-19', meeting: 'اجتماع', status: 'present' }
    ];
    const payload = { name: 'أحمد مينا', gender: 'ولد', grade: 'أولى ثانوي', education: 'لغات', photo: null,
      attendance: { present: 2, absent: 1, excused: 0, recent: rec }, exams: [], results: [], next: null };
    if (withMonthMeetings) {
      payload.monthMeetings = [
        { id: 'W-1', date: '2026-12-05', cancelled: false },
        { id: 'W-2', date: '2026-12-12', cancelled: false },
        { id: 'W-3', date: '2026-12-19', cancelled: false },
        { id: 'W-4', date: '2026-12-26', cancelled: false },
        { id: 'W-5', date: '2026-12-28', cancelled: true }
      ];
      if (allCancelled) payload.monthMeetings = payload.monthMeetings.map(m => ({ ...m, cancelled: true }));
      if (extraMeetings) payload.monthMeetings = payload.monthMeetings.concat(extraMeetings);
    }
    await ctx.route('**/*.supabase.co/**', async route => {
      const name = (new URL(route.request().url()).pathname.split('/rpc/')[1] || '').trim();
      await route.fulfill({ status: 200, contentType: 'application/json',
        body: JSON.stringify(name === 'kt_exam_active' ? { active: [] } : payload) });
    });
    const page = await ctx.newPage();
    page.on('pageerror', e => errs.push(e.message));
    const out = { errs };
    try {
      await page.goto(base + '/student.html#t=AbCdEfGhIjKlMnOpQrStUvWx', { waitUntil: 'domcontentloaded', timeout: 20000 });
      await page.waitForSelector('.stu-v2 .flip', { timeout: 10000 });
      await page.waitForTimeout(400);
      out.note = await page.evaluate(() => {
        const n = document.querySelector('#sec-challenge .count-note');
        return n ? (n.textContent || '').replace(/\s+/g, ' ').trim() : '';
      });
      out.emptyText = await page.evaluate(() => {
        const e = document.querySelector('#sec-challenge .challenge-empty');
        return e ? (e.textContent || '').replace(/\s+/g, ' ').trim() : '';
      });
      out.tags = await page.evaluate(() => [...document.querySelectorAll('#sec-challenge .challenge-steps .step')].map(el => {
        const t = el.querySelector('.tag');
        const d = el.querySelector('small');
        return { tag: t ? (t.textContent || '').trim() : '', when: d ? (d.textContent || '').trim() : '' };
      }));
      out.rows = await page.evaluate(() => document.querySelectorAll('#sec-challenge .challenge-steps .step').length);
      out.den = (function () { const m = /من\s*(\d+)/.exec(out.note || ''); return m ? Number(m[1]) : null; })();
    } catch (e) { out.error = String(e && e.message || e); }
    try { await ctx.close(); } catch { /* ignore */ }
    return out;
  })();
}

function capCase(browser, base, opts) {
  const o = opts || {};
  return (async () => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'ar-EG', timezoneId: o.tz || 'Africa/Cairo' });
    const errs = [];
    const clockIso = o.clock || '2026-12-30T12:00:00+02:00';
    await ctx.addInitScript(iso => {
      const RealDateCtor = Date;
      const fixed = new RealDateCtor(iso).getTime();
      class FakeDate extends RealDateCtor { constructor(...a) { if (!a.length) { super(fixed); } else { super(...a); } } static now() { return fixed; } }
      window.Date = FakeDate;
    }, clockIso);
    const dates = ['2026-12-05', '2026-12-06', '2026-12-07', '2026-12-12', '2026-12-13', '2026-12-14', '2026-12-19', '2026-12-26'];
    const rec = dates.map((d, i) => ({ date: d, meeting: 'اجتماع', status: i % 3 === 0 ? 'absent' : 'present' }));
    const payload = { name: 'أحمد مينا', gender: 'ولد', grade: 'أولى ثانوي', education: 'لغات', photo: null,
      attendance: { present: 5, absent: 3, excused: 0, recent: rec }, exams: [], results: [], next: null,
      /* 'allrecorded': كل اجتماعات الشهر لها سجل — الحالة اللي السطر ما ينفعش يظهر فيها.
         'unknown': اجتماعين أقدم من آخر 8 سجلات — الحالة اللي السطر بيظهر فيها. */
      monthMeetings: (o.mode === 'allrecorded'
        ? dates.map((d, i) => ({ id: 'W-' + i, date: d, cancelled: false }))
        : [{ id: 'W-0', date: '2026-12-01', cancelled: false }, { id: 'W-00', date: '2026-12-02', cancelled: false }]
          .concat(dates.map((d, i) => ({ id: 'W-' + i, date: d, cancelled: false })))
          .concat([{ id: 'W-9', date: '2026-12-28', cancelled: false }])) };
    await ctx.route('**/*.supabase.co/**', async route => {
      const name = (new URL(route.request().url()).pathname.split('/rpc/')[1] || '').trim();
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(name === 'kt_exam_active' ? { active: [] } : payload) });
    });
    const page = await ctx.newPage();
    page.on('pageerror', e => errs.push(e.message));
    const out = { errs };
    try {
      await page.goto(base + '/student.html#t=AbCdEfGhIjKlMnOpQrStUvWx', { waitUntil: 'domcontentloaded', timeout: 20000 });
      await page.waitForSelector('.stu-v2 .flip', { timeout: 10000 });
      await page.waitForTimeout(500);
      out.tags = await page.evaluate(() => [...document.querySelectorAll('#sec-challenge .challenge-steps .step')].map(el => {
        const t = el.querySelector('.tag'); const d = el.querySelector('small');
        return { tag: t ? (t.textContent || '').trim() : '', when: d ? (d.textContent || '').trim() : '' };
      }));
      out.note = await page.evaluate(() => { const n = document.querySelector('#sec-challenge .count-note'); return n ? (n.textContent || '').replace(/\s+/g, ' ').trim() : ''; });
    } catch (e) { out.error = String((e && e.message) || e); }
    try { await ctx.close(); } catch (_) { }
    return out;
  })();
}

function navClearanceCase(browser, base) {
  return (async () => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'ar-EG', timezoneId: 'Africa/Cairo', isMobile: true, hasTouch: true });
    const errs = [];
    await ctx.route('**/*.supabase.co/**', async route => {
      const name = (new URL(route.request().url()).pathname.split('/rpc/')[1] || '').trim();
      const data = name === 'kt_exam_active' ? { active: [] } : {
        name: 'أحمد مينا', gender: 'ولد', grade: 'أولى ثانوي', education: 'لغات', photo: null,
        attendance: { present: 3, absent: 1, excused: 0, recent: [{ date: '2026-12-19', meeting: 'اجتماع الجمعة', status: 'present' }] },
        exams: [], results: [], next: { id: 'M-1', date: '2027-01-02', name: 'اجتماع الجمعة', startTime: '18:00' }
      };
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(data) });
    });
    const page = await ctx.newPage();
    page.on('pageerror', e => errs.push(e.message));
    const out = { errs, rows: [] };
    try {
      await page.goto(base + '/student.html#t=AbCdEfGhIjKlMnOpQrStUvWx', { waitUntil: 'domcontentloaded', timeout: 20000 });
      await page.waitForSelector('.stu-v2 .flip', { timeout: 10000 });
      for (const w of [320, 390, 768]) {
        await page.setViewportSize({ width: w, height: 844 });
        await page.waitForTimeout(150);
        await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
        await page.waitForTimeout(250);
        out.rows.push(await page.evaluate(() => {
          const nav = document.querySelector('.stu-v2 .bottom-nav');
          const foot = document.querySelector('.stu-v2 .foot');
          if (!nav || !foot) return { w: document.documentElement.clientWidth, gap: -9999 };
          const n = nav.getBoundingClientRect(), f = foot.getBoundingClientRect();
          return { w: document.documentElement.clientWidth, navTop: Math.round(n.top), navH: Math.round(n.height),
            footBottom: Math.round(f.bottom), gap: Math.round(n.top - f.bottom) };
        }));
      }
    } catch (e) { out.error = String(e && e.message || e); }
    try { await ctx.close(); } catch { /* ignore */ }
    return out;
  })();
}

/* ---------- I462: التطبيق رجع للمقدمة، والشغل اللي على الجهاز لازم يطلع ----------
   التطبيق في الخلفية بيضيّع حدث online، وتيمر إعادة المحاولة مش بيشتغل وهو متجمّد،
   فالشغل اللي اتسجل من غير نت بيفضل على الجهاز. الفحص بيعمل ده على صفحة حقيقية:
   يفتح التطبيق على نسخة محفوظة (الطريق اللي الخادم بيسلكه فعلًا)، يعدّل وهو مقفول
   عن السيرفر، يستنى لحد ما تكون إعادة المحاولة التلقائية بعيدة (15 ثانية)، وبعدين
   يرجّع التطبيق للمقدمة والنت شغّال — والسيرفر لازم يستقبل العملية. الخادم (servant)
   مقصود: مسار app.js بيرجع بدري لغير الأمين، فالمسار الوحيد اللي بيشتغل هنا هو
   مسار save-state نفسه. */
function foregroundResyncCase(browser, base) {
  const WINDOW_MS = 4000;   /* مدة الرصد بعد الرجوع */
  return (async () => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'ar-EG', timezoneId: 'Africa/Cairo' });
    let online = false;
    const server = [];
    await ctx.route('**/*.supabase.co/**', async route => {
      const req = route.request();
      const u = new URL(req.url());
      const name = (u.pathname.split('/rpc/')[1] || u.pathname).trim();
      if (!online) { server.push({ name, blocked: true }); return route.abort(); }
      let body = null; try { body = req.postDataJSON(); } catch (_) { }
      server.push({ name, blocked: false, body });
      const data = name === 'kt_apply' ? { ok: true, ops: 1, revs: [] }
        : name === 'kt_pull' ? { students: [], servants: [], meetings: [], attendance: [], outreach: [], rounds: [], roundItems: [], auditLog: [], settings: {} }
          : {};
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(data) });
    });
    const uid = 'u-resync-check';
    await ctx.addInitScript(({ uid }) => {
      /* الدخول والسيرفر حدود الطبقة دي: مفيش Supabase حقيقي هنا، فالجلسة بترد على
         getSession زي ما coldOpenCase بيعمل مع KTDB.session — والباقي كود التطبيق. */
      const wrap = c => {
        const sess = { access_token: 'tok', token_type: 'bearer', expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: 'r', user: { id: uid, email: 'offline@example.test', aud: 'authenticated', role: 'authenticated' } };
        try { c.auth.getSession = async () => ({ data: { session: sess }, error: null }); } catch (_) { }
        const realRpc = c.rpc.bind(c);
        window.__rpc = [];
        c.rpc = (n, a) => { try { window.__rpc.push(n); } catch (_) { } return realRpc(n, a); };
        return c;
      };
      let real;
      Object.defineProperty(window, 'supabase', {
        configurable: true,
        get() { return real; },
        set(v) { real = v; if (v && typeof v.createClient === 'function') { const rc = v.createClient.bind(v); v.createClient = (...args) => wrap(rc(...args)); } },
      });
      /* الخلفية: العلامة اللي المتصفح بيقراها من غير ما الصفحة تتقفل. الحدث نفسه حقيقي. */
      window.__HIDDEN = false;
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => window.__HIDDEN });
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (window.__HIDDEN ? 'hidden' : 'visible') });
    }, { uid });
    const page = await ctx.newPage();
    const seen = {};
    try {
      await page.goto(base + '/', { waitUntil: 'domcontentloaded', timeout: 20000 });
      await page.waitForSelector('#dashboardView', { timeout: 15000 });
      await page.evaluate(async ({ uid }) => {
        const me = { userId: uid, role: 'servant', servantId: 'V1', name: 'خادم أول', canManageAccounts: false };
        localStorage.setItem('kt-session-uid-v1', uid);
        localStorage.setItem('kt-account-scope-v1', uid);
        localStorage.setItem('kt-me-cache-v1', JSON.stringify(me));
        await window.KTDB.snapshotSave({
          uid, role: 'servant', me, at: new Date().toISOString(), appVersion: 'gate', dataVersion: 8, counts: { students: 1 },
          data: { version: 8, students: [{ id: 'S-1', name: 'مينا', grade: 'أولى ثانوي', active: true }], meetings: [], servants: [{ id: 'V1', name: 'خادم أول', active: true }], attendance: [], outreach: [], settings: {}, auditLog: [] },
        });
      }, { uid });
      await page.reload({ waitUntil: 'domcontentloaded', timeout: 20000 });
      await page.waitForFunction(() => window.__ktAppReady === true, null, { timeout: 20000 });
      seen.boot = await page.evaluate(() => ({
        admin: window.KTRole.isAdmin(), saveState: !!document.getElementById('saveState'),
        students: (window.KTData.state.students || []).length,
      }));
      /* تعديل حقيقي على الجهاز والسيرفر مقفول: بيتحفظ في الطابور، مش بيضيع */
      seen.edit = await page.evaluate(async () => {
        window.KTData.state.students[0].name = 'مينا بعد التعديل';
        try { window.markAllDirty(); } catch (_) { }
        const r = await window.KTData.commitQueued();
        return { ok: !!(r && r.ok), kind: (r && r.kind) || '', count: window.KTData.pendingInfo().count, bar: ((document.getElementById('saveState') || {}).textContent || '').slice(0, 90) };
      });
      /* نستنى لحد ما إعادة المحاولة التلقائية تبقى بعيدة (تاني محاولة عند 5 ثواني، اللي بعدها 15)،
         وإلا الفحص ما بيثبتش إن اللي بعت هو الرجوع للمقدمة مش التيمر. */
      const t0 = Date.now();
      while (Date.now() - t0 < 14000) {
        const r = await page.evaluate(() => (window.KTData.retryState ? window.KTData.retryState() : null));
        if (r && r.tries >= 2) break;
        await page.waitForTimeout(250);
      }
      seen.beforeReturn = await page.evaluate(() => ({ count: window.KTData.pendingInfo().count, retry: window.KTData.retryState ? window.KTData.retryState() : null }));
      seen.windowMs = WINDOW_MS;
      seen.sentWhileOffline = server.filter(c => c.name === 'kt_apply' && !c.blocked).length;
      online = true;
      await page.evaluate(() => { window.__rpc = []; });
      const t1 = Date.now();
      await page.evaluate(() => { window.__HIDDEN = true; document.dispatchEvent(new Event('visibilitychange')); window.__HIDDEN = false; document.dispatchEvent(new Event('visibilitychange')); });
      let flushedMs = -1;
      /* نافذة الرصد: أي إرسال جوّاها لازم يكون من مسار الرجوع مش من التيمر — والخطوة
         بتتأكد من العلاقة دي بنفسها (بتقرا BACKOFF_MS الحقيقي من data-service.js). */
      for (let i = 0; i < Math.round(WINDOW_MS / 100); i++) {
        if (server.some(c => c.name === 'kt_apply' && !c.blocked)) { flushedMs = Date.now() - t1; break; }
        await page.waitForTimeout(100);
      }
      await page.waitForTimeout(500);
      seen.return = {
        flushedMs,
        pending: await page.evaluate(() => window.KTData.pendingInfo().count),
        bar: await page.evaluate(() => ((document.getElementById('saveState') || {}).textContent || '').trim()),
        sent: server.filter(c => c.name === 'kt_apply' && !c.blocked).map(c => JSON.stringify(c.body || {}).slice(0, 300)),
      };
    } finally { try { await ctx.close(); } catch (_) { } }
    return seen;
  })();
}

/* opts.only: قائمة IDs لتشغيل جزء من الطبقة محليًا أثناء التطوير.
   السكربت في CI بينادي من غير أي باراميتر، فبتشتغل كلها. */
export async function runBrowser(opts = {}) {
  const only = (opts.only && opts.only.length) ? new Set(opts.only) : null;
  const chromium = await loadChromium();
  if (!chromium) {
    return { name: 'L4 browser', results: [], passed: 0, total: 0, skipped: 'playwright-core not found (npm i playwright-core --prefix /workspace/gate-deps)' };
  }
  const r = createRun('L4 browser');
  const { server, port } = await startServer();
  const base = `http://127.0.0.1:${port}`;
  const browser = await chromium.launch({
    executablePath: process.env.KTGATE_CHROME || '/usr/bin/google-chrome',
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });
  const errors = [];
  let ctx;
  try {
    ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'ar-EG', timezoneId: 'Africa/Cairo' });
    /* Never touch the real Supabase project from a test run. */
    await ctx.route('**/*.supabase.co/**', route => route.abort());
    await ctx.route('**/supabase.co/**', route => route.abort());
    const page = await ctx.newPage();
    page.on('pageerror', e => errors.push(e.message));

    /* الشاشات بقت بتتحمّل وقت الحاجة (lazy.js). الجهاز اللي استخدم التطبيق شوية بيبقى عنده
       ملفات كل الشاشات، وده اللي الفحوصات دي بتفترضه: كل صفحة بتفتح الشاشات مرة واحدة
       من نفس مسار الإنتاج (KTLoad.need)، مش بتحميل خاص بالاختبار. */
    const loadAllViews = async (p) => p.evaluate(async () => {
      if (!window.KTLoad || !window.KTLoad._map) return [];
      const done = [];
      for (const v of Object.keys(window.KTLoad._map)) {
        try { await window.KTLoad.need(v); done.push(v); } catch (_) { }
      }
      return done;
    });

    const step = async (id, label, fn) => {
      if (only && !only.has(id)) return true;
      /* نبضة قبل وبعد كل فحص: الطبقة دي ماتت مرتين من غير فحص فاشل ومن غير ملخص، والملخص
         بيتطبع في الآخر فبيضيع مع الموت. السطرين دول بيخلّوا آخر سطر في اللوج اسم الفحص
         اللي العملية ماتت جواه، بدل ما نخمّن أو نقلل التغطية. */
      console.log('[L4] start ' + id);
      let ok = false, detail = '';
      try { const res = await fn(page); if (res && typeof res === 'object' && 'ok' in res) { ok = !!res.ok; detail = res.detail || ''; } else ok = res !== false; }
      catch (e) { ok = false; detail = 'threw: ' + (e && e.message ? e.message.split('\n')[0] : String(e)); }
      console.log('[L4] done ' + id + ' ok=' + ok);
      r.results.push({ id, label, ok, detail });
      return ok;
    };

    await step('I11', 'the app reaches a usable screen at /', async p => {
      await p.goto(base + '/', { waitUntil: 'domcontentloaded', timeout: 20000 });
      await p.waitForSelector('#dashboardView', { timeout: 15000 });
      const hasGate = await p.evaluate(() => !!document.getElementById('ktCloudGate'));
      const hasBoot = await p.evaluate(() => {
        const o = document.getElementById('bootOverlay');
        return !!(o && !o.hidden);
      });
      return { ok: hasGate || !hasBoot, detail: 'gate=' + hasGate + ' booting=' + hasBoot };
    });

    await step('I6', 'the service worker installs and controls the page', async p => {
      const ready = await p.evaluate(() => Promise.race([
        navigator.serviceWorker.ready.then(reg => !!reg.active),
        new Promise(res => setTimeout(() => res(false), 20000)),
      ]));
      if (!ready) return { ok: false, detail: 'service worker never became ready' };
      await p.reload({ waitUntil: 'domcontentloaded' });
      const controlled = await p.evaluate(() => !!navigator.serviceWorker.controller);
      return { ok: controlled, detail: 'controlled=' + controlled };
    });

    /* ---------- 2.11.9: الروابط السبعة وإصلاح البدء البارد ---------- */
    const linkPage = async (p) => {
      await p.goto(base + '/', { waitUntil: 'domcontentloaded', timeout: 20000 });
      await p.waitForSelector('#dashboardView', { timeout: 15000 });
      await p.waitForFunction(() => window.__ktAppReady === true, null, { timeout: 20000 }).catch(() => { });
      await loadAllViews(p);
    };
    const seedLinks = async (p, role) => p.evaluate((role) => {
      const st = window.KTData.state;
      const mk = (id, name, grade, num) => ({ id, name, grade, active: true, gender: 'ولد', education: '', notes: '', address: '',
        phone: num, contactNumber: num, whatsappNumber: num, noWhatsapp: false, sameWhatsappContact: false,
        contactSchema: 1, legacyPhone: num, birthDate: id === 'S1' ? bdToday() : '', createdAt: '2026-10-01', additionalPhones: [] });
      /* عيد ميلاد المخدوم الأول = «النهارده» بساعة الصفحة نفسها، اللي التطبيق بيحسب بيها
         «النهارده». التاريخ الثابت 2003-12-26 كان بيخلّي الفحص يعدّي يوم 26 ديسمبر بس،
         وبعد كده الصف ما بقاش «قادم» فما بيتعرضش — وظهر كأنه flake على CI. */
      function bdToday() {
        const t = new Date(), p2 = n => String(n).padStart(2, '0');
        return (t.getFullYear() - 23) + '-' + p2(t.getMonth() + 1) + '-' + p2(t.getDate());
      }
      st.servants = [{ id: 'V1', name: 'خادم أول', active: true }, { id: 'V2', name: 'خادمة أولى', active: true }];
      st.students = [mk('S1', 'أحمد', 'أولى ثانوي', '01280520061'), mk('S2', 'مريم', 'أولى ثانوي', '01280520062'), mk('S3', 'كيرلس', 'تانية ثانوي', '01280520063'), Object.assign(mk('S4', 'مارينا', 'أولى ثانوي', '01280520064'), { gender: 'بنت' })];
      st.meetings = [
        { id: 'M-T1', name: 'اجتماع الجمعة', date: '2026-12-18', type: 'weekly', status: 'held', grade: 'أولى ثانوي' },
        { id: 'M-T2', name: 'اجتماع تاني', date: '2026-12-19', type: 'weekly', status: 'held', grade: 'أولى ثانوي' },
      ];
      st.attendance = [
        { id: 'A1', meetingId: 'M-T1', studentId: 'S1', status: 'absent' },
        { id: 'A2', meetingId: 'M-T1', studentId: 'S2', status: 'present' },
        { id: 'A3', meetingId: 'M-T1', studentId: 'S3', status: 'excused' },
        { id: 'A4', meetingId: 'M-T1', studentId: 'S4', status: 'absent' },
        { id: 'A5', meetingId: 'M-T2', studentId: 'S1', status: 'absent' },
        { id: 'A6', meetingId: 'M-T2', studentId: 'S4', status: 'absent' },
      ];
      st.rounds = [{ id: 'R-T1', name: 'جولة الفحص', from: '2026-12-01', to: '2026-12-31', status: 'open', createdAt: '2026-12-01T10:00:00Z' }];
      st.roundItems = [{ id: 'RI-T1', roundId: 'R-T1', servantId: 'V1', studentId: 'S1', studentName: 'أحمد', grade: 'أولى ثانوي', status: 'pending', method: '', reason: '', note: '', at: '2026-12-05T10:00:00Z' }];
      st.outreach = []; st.contests = []; st.auditLog = [];
      window.KTRole.set({ role: role || 'admin', servantId: 'V1', name: role === 'servant' ? 'خادم أول' : 'أمين الخدمة', active: true });
      try { window.markAllDirty(); } catch (_) { }
      return { rounds: st.rounds.length, items: st.roundItems.length };
    }, role || 'admin');

    await step('I264', 'the attendance screen makes a round from its absentees: admin only, and exactly the absentees', async p => {
      await linkPage(p);
      await seedLinks(p, 'admin');
      await p.evaluate(() => { window.go('attendance'); window.KTAttendance.setMeeting('M-T1'); window.KTAttendance.render(); });
      await p.waitForTimeout(500);
      const adminBtn = await p.evaluate(() => { const b = document.getElementById('attRoundBtn'); return b ? { exists: true, hidden: b.hidden } : { exists: false }; });
      /* شبكة على النداءات: مفيش kt_round_notify قبل ما الأمين يبعت بنفسه */
      await p.evaluate(() => {
        window.__rpc = [];
        const real = window.KTDB.rpc;
        window.KTDB.rpc = function (n, a) { window.__rpc.push(n); return real.call(this, n, a); };
      });
      await p.evaluate(() => { const b = document.getElementById('attRoundBtn'); if (b) b.click(); });
      await p.waitForTimeout(1500);
      const made = await p.evaluate(() => ({
        rounds: (window.KTData.state.rounds || []).map(r => r.id),
        students: (window.KTData.state.roundItems || []).filter(i => i.roundId !== 'R-T1').map(i => i.studentId),
        meetingId: (window.KTData.state.rounds || []).filter(r => r.id !== 'R-T1').map(r => r.meetingId),
        /* كل وحدة على خادم: أحمد (ولد) ومارينا (بنت) لازم يكونوا على خادمين مختلفين */
        byStudent: (window.KTData.state.roundItems || []).filter(i => i.roundId !== 'R-T1').map(i => i.studentId + ':' + i.servantId),
        notify: (window.__rpc || []).filter(n => n === 'kt_round_notify'),
      }));
      /* نفس الضغطة تاني: الجولة المفتوحة للاجتماع بتتفتح، مش بتتعمل تانية */
      await p.evaluate(() => { const b = document.getElementById('attRoundBtn'); if (b) b.click(); });
      await p.waitForTimeout(1200);
      const again = await p.evaluate(() => (window.KTData.state.rounds || []).length);
      /* ضغطتين ورا بعض على اجتماع تاني: جولة واحدة */
      const doublePress = await p.evaluate(async () => {
        window.KTAttendance.setMeeting('M-T2'); window.KTAttendance.render();
        await new Promise(r => setTimeout(r, 300));
        const b = document.getElementById('attRoundBtn');
        if (b) { b.click(); b.click(); }
        await new Promise(r => setTimeout(r, 1500));
        return { rounds: (window.KTData.state.rounds || []).length, forM2: (window.KTData.state.rounds || []).filter(r => r.meetingId === 'M-T2').length };
      });
      await p.evaluate(() => window.KTRole.set({ role: 'servant', servantId: 'V1', name: 'خادم أول', active: true }));
      await p.evaluate(() => { window.go('attendance'); window.KTAttendance.render(); });
      await p.waitForTimeout(400);
      const servantHidden = await p.evaluate(() => { const b = document.getElementById('attRoundBtn'); return b ? b.hidden : 'missing'; });
      /* البوابة نفسها: خادم بينادي الفتح مباشرةً (زي أي عنصر اتزرع في DOM) لازم يترفض،
         ومفيش صفحة مخدوم تتفتح. */
      const servantRefused = await p.evaluate(() => {
        const ret = window.KTLink ? window.KTLink.openStudent('S1') : 'no-ktlink';
        const body = document.getElementById('qpBody');
        const dlg = body && body.closest('dialog');
        return { ret, profileOpen: !!(dlg && dlg.open) };
      });
      const twoUnitsTwoServants = made.byStudent.length === 2 && made.byStudent[0].split(':')[1] !== made.byStudent[1].split(':')[1];
      const ok = adminBtn.exists && adminBtn.hidden === false && servantHidden === true
        && servantRefused.ret === false && servantRefused.profileOpen === false
        && made.rounds.length === 2 && made.students.sort().join(',') === 'S1,S4' && made.meetingId[0] === 'M-T1'
        && made.notify.length === 0 && twoUnitsTwoServants && again === 2 && doublePress.forM2 === 1;
      return { ok, detail: JSON.stringify({ adminBtn, servantHidden, servantRefused, made, again, doublePress, twoUnitsTwoServants }) };
    });

    await step('I265', 'a round item opens the member page without stealing the mark, and closing comes back to the same round', async p => {
      await linkPage(p);
      await seedLinks(p, 'admin');
      await p.evaluate(async () => { await window.go('outreach'); const t = document.querySelector('#outTabs [data-otab="rounds"]'); if (t) t.click(); await new Promise(r => setTimeout(r, 400)); window.KTRoundsUI.open('R-T1'); const at = document.querySelector('[data-rd-tab="assign"]'); if (at) at.click(); });
      await p.waitForTimeout(900);
      const hasBtn = await p.evaluate(() => !!document.querySelector('#rdBody [data-rd-student="S1"]'));
      await p.evaluate(() => { const b = document.querySelector('#rdBody [data-rd-student="S1"]'); if (b) b.click(); });
      await p.waitForTimeout(800);
      const opened = await p.evaluate(() => {
        const d = document.getElementById('qpBody');
        const dlg = d && d.closest('dialog');
        return { shown: !!(dlg && dlg.open), text: d ? d.textContent.slice(0, 120) : '' };
      });
      await p.evaluate(() => { const c = document.getElementById('qpClose'); if (c) c.click(); });
      await p.waitForTimeout(600);
      const back = await p.evaluate(() => ({ view: document.querySelector('.view.active') && document.querySelector('.view.active').id, roundOpen: !!document.querySelector('#rdBody [data-rd-student="S1"]') }));
      /* الاختبار المضاد: في شاشة الخادم، الضغط على الحالة نفسها لسه بيسجّل، مش بيفتح صفحة */
      const marked = await p.evaluate(async () => {
        window.KTRole.set({ role: 'servant', servantId: 'V1', name: 'خادم أول', active: true });
        try { window.markAllDirty(); } catch (_) { }
        await window.go('outreach');
        const rt = document.querySelector('#outTabs [data-otab="rounds"]'); if (rt) rt.click();
        await new Promise(r => setTimeout(r, 600));
        /* الضغط على «تم» لوحده بيسأل عن الطريقة بالتصميم، فبنكمل الخطوة التانية:
           اختيار الطريقة هو اللي بيسجّل الحالة — نفس مسار الخادم في الاستخدام الحقيقي. */
        const m = document.querySelector('[data-rd-mark="RI-T1"][data-rd-val="visited"]');
        if (!m) return ['no-chip'];
        m.click();
        await new Promise(r => setTimeout(r, 400));
        const meth = document.querySelector('[data-rd-meth="RI-T1"][data-rd-val="whatsapp"]');
        if (!meth) return ['no-method-chip'];
        meth.click();
        await new Promise(r => setTimeout(r, 900));
        return (window.KTData.state.roundItems || []).map(i => i.id + ':' + i.status + ':' + i.method);
      });
      const ok = hasBtn && opened.shown && opened.text.indexOf('أحمد') >= 0 && back.roundOpen && marked.join(',').indexOf('RI-T1:visited:whatsapp') >= 0;
      return { ok, detail: JSON.stringify({ hasBtn, opened: opened.shown, back, marked }) };
    });

    await step('I266', 'the member page names the last round and links back to it', async p => {
      await linkPage(p);
      await seedLinks(p, 'admin');
      await p.evaluate(() => window.KTQR.openProfile('S1'));
      await p.waitForTimeout(800);
      const line = await p.evaluate(() => { const b = document.getElementById('qpRound'); return b ? b.textContent.trim() : null; });
      await p.evaluate(() => { const b = document.getElementById('qpRound'); if (b) b.click(); });
      await p.waitForTimeout(1200);
      const after = await p.evaluate(() => ({ view: document.querySelector('.view.active') && document.querySelector('.view.active').id, pane: (document.getElementById('rdBody') || {}).textContent || '' }));
      const ok = line === 'جولة الفحص' && after.view === 'outreachView' && after.pane.indexOf('جولة الفحص') >= 0;
      return { ok, detail: JSON.stringify({ line, after }) };
    });

    await step('I267', 'regularity keeps its follow-up destination and its detail dialog now opens the member page', async p => {
      await linkPage(p);
      await seedLinks(p, 'admin');
      await p.evaluate(() => {
        const st = window.KTData.state;
        st.meetings = [
          { id: 'M-T0', name: 'اجتماع سابق', date: '2026-12-11', type: 'weekly', status: 'held', lifecycle: 'completed', grade: 'أولى ثانوي' },
          { id: 'M-T1', name: 'اجتماع الجمعة', date: '2026-12-18', type: 'weekly', status: 'held', lifecycle: 'completed', grade: 'أولى ثانوي' },
        ];
        st.attendance = [
          { id: 'A0', meetingId: 'M-T0', studentId: 'S1', status: 'absent' },
          { id: 'A1', meetingId: 'M-T1', studentId: 'S1', status: 'absent' },
          { id: 'A2', meetingId: 'M-T0', studentId: 'S2', status: 'present' },
          { id: 'A3', meetingId: 'M-T1', studentId: 'S2', status: 'present' },
          { id: 'A4', meetingId: 'M-T0', studentId: 'S3', status: 'present' },
          { id: 'A5', meetingId: 'M-T1', studentId: 'S3', status: 'absent' },
        ];
        try { window.markAllDirty(); } catch (_) { }
      });
      await p.evaluate(() => window.go('regularity'));
      await p.waitForTimeout(900);
      /* نصف أول: «يحتاج متابعة» لسه بيفتح الافتقاد — ده اختبار عدم-تغيير، لازم يعدي
         على 2.11.8 كمان. نصف تاني: زرار «صفحة المخدوم» في التفاصيل بيفتح الصفحة. */
      const follow = await p.evaluate(async () => {
        const b = document.querySelector('[data-follow]');
        if (!b) return { clicked: false };
        b.click();
        await new Promise(r => setTimeout(r, 900));
        /* اليوم «يحتاج متابعة» بيودّي على التواصل وبيحط اسم المخدوم في البحث — ده
           المسار اللي لازم يفضل زي ما هو. */
        const q = document.getElementById('outSearch');
        const profile = document.getElementById('qpBody');
        const pdlg = profile && profile.closest('dialog');
        const view = document.querySelector('.view.active');
        return { clicked: true, view: view && view.id, search: q ? q.value : null, profileOpen: !!(pdlg && pdlg.open) };
      });
      await p.evaluate(() => { const c = document.querySelector('[data-fu-close], #fuClose'); if (c) c.click(); });
      await p.waitForTimeout(300);
      const detailBtn = await p.evaluate(async () => {
        const dbtn = document.querySelector('[data-detail]');
        if (!dbtn) return 'no-detail-button';
        dbtn.click();
        await new Promise(r => setTimeout(r, 500));
        const dlg = document.getElementById('regStudentDialog');
        if (!dlg || !dlg.open) return 'no-dialog';
        const b = Array.from(dlg.querySelectorAll('button')).find(x => x.textContent.trim() === 'صفحة المخدوم');
        if (!b) return 'missing';
        b.click();
        await new Promise(r => setTimeout(r, 700));
        const pr = document.getElementById('qpBody');
        const pdlg = pr && pr.closest('dialog');
        return (pdlg && pdlg.open) ? 'opened' : 'not-opened';
      });
      const ok = follow.clicked && follow.view === 'outreachView' && follow.search === 'أحمد' && !follow.profileOpen && detailBtn === 'opened';
      return { ok, detail: JSON.stringify({ follow, detailBtn }) };
    });

    await step('I268', 'a cold start carries the target, and an unknown id clears the URL without opening anything', async p => {
      await linkPage(p);
      await seedLinks(p, 'admin');
      /* نفس المسار اللي بيحصل لما الإشعار يفتح التطبيق: العنوان + openFromUrl بعد الجاهزية */
      const good = await p.evaluate(async () => {
        history.replaceState(null, '', '/?open=meeting&id=M-T1');
        const t = await window.KTLink.openFromUrl();
        await new Promise(r => setTimeout(r, 900));
        return { target: t, url: location.search, view: document.querySelector('.view.active') && document.querySelector('.view.active').id };
      });
      /* هدف بشكل صحيح ومعرّف مش موجود: العنوان بيتنضف، ومفيش صفحة مخدوم ولا نافذة بتتفتح.
         الشاشة اللي بيقف عليها هي شاشة الاجتماعات — لأن ده مسار فتح الاجتماع نفسه،
         والفحص بيقول اللي بيحصل مش أكتر. */
      const bad = await p.evaluate(async () => {
        history.replaceState(null, '', '/?open=student&id=DOES-NOT-EXIST');
        const t = await window.KTLink.openFromUrl();
        await new Promise(r => setTimeout(r, 600));
        const body = document.getElementById('qpBody');
        const dlg = body && body.closest('dialog');
        return { target: t, url: location.search, profileOpen: !!(dlg && dlg.open) };
      });
      const badMeeting = await p.evaluate(async () => {
        history.replaceState(null, '', '/?open=meeting&id=DOES-NOT-EXIST');
        const t = await window.KTLink.openFromUrl();
        await new Promise(r => setTimeout(r, 600));
        return { target: t, url: location.search, view: document.querySelector('.view.active') && document.querySelector('.view.active').id };
      });
      const legacy = await p.evaluate(async () => {
        history.replaceState(null, '', '/?round=R-T1');
        const t = await window.KTLink.openFromUrl();
        await new Promise(r => setTimeout(r, 900));
        return { target: t, url: location.search };
      });
      const ok = good.target && good.target.type === 'meeting' && good.url === '' && good.view === 'plansView'
        && bad.target && bad.url === '' && bad.profileOpen === false
        && badMeeting.target && badMeeting.url === '' && badMeeting.view === 'plansView'
        && legacy.target && legacy.target.type === 'round' && legacy.url === '';
      return { ok, detail: JSON.stringify({ good, bad, badMeeting, legacy }) };
    });

    await step('I269', 'a contest standing opens the member page and the contest actions still work', async p => {
      await linkPage(p);
      await seedLinks(p, 'admin');
      const seeded = await p.evaluate(() => {
        const st = window.KTData.state;
        const c = window.KTContest.create({ name: 'مسابقة الفحص', type: 'individual', from: '2026-12-01', to: '2026-12-31' });
        st.settings = st.settings || {}; st.settings.contests = [c];
        return c.id;
      });
      await p.evaluate(() => { try { window.markAllDirty(); } catch (_) { } window.go('contests'); });
      await p.waitForTimeout(600);
      await p.evaluate((cid) => { const b = document.querySelector('[data-act="open"][data-id="' + cid + '"]'); if (b) b.click(); }, seeded);
      await p.waitForTimeout(900);
      const nameBtn = await p.evaluate(() => { const b = document.querySelector('[data-ct-student]'); if (!b) return false; b.click(); return true; });
      await p.waitForTimeout(800);
      const opened = await p.evaluate(() => { const d = document.getElementById('qpBody'); const dlg = d && d.closest('dialog'); return !!(dlg && dlg.open); });
      await p.evaluate(() => { const c = document.getElementById('qpClose'); if (c) c.click(); });
      await p.waitForTimeout(400);
      const stillThere = await p.evaluate(() => !!document.querySelector('#contestsRoot [data-ct-student]'));
      return { ok: nameBtn && opened && stillThere, detail: JSON.stringify({ nameBtn, opened, stillThere }) };
    });

    await step('I270', 'a birthday row opens the member page and the row is not selected by that click', async p => {
      await linkPage(p);
      await seedLinks(p, 'admin');
      /* الإقلاع الحقيقي: بنستنى __ktAppReady بدل ما نفترض إن الصفحة جاهزة بعد مدة ثابتة.
         قبل كده كان بيستنى 1200ms ويدوّر على الصف؛ وعلى CI أبطأ الصف ما كانش اترسم
         فما اتضغطش خالص (clicked:false). */
      await p.waitForFunction(() => window.__ktAppReady === true, null, { timeout: 20000 }).catch(() => { });
      await p.evaluate(async () => {
        /* النداء التاني آمن: wireOnce محروسة بـmounted، والrefresh بيرسم تاني */
        try { window.dispatchEvent(new CustomEvent('kt:ready', { detail: {} })); } catch (_) { }
        await window.go('outreach');
        const t = document.querySelector('#outTabs [data-otab="birthdays"]'); if (t) t.click();
        if (window.KTBirthdayUI) window.KTBirthdayUI.refresh(true);
      });
      /* نستنى الشرط نفسه (وجود الصف) بسقف واضح، بدل مدة ثابتة */
      const rowThere = await p.waitForFunction(() => !!document.querySelector('[data-bdprofile]'), null, { timeout: 8000 })
        .then(() => true).catch(() => false);
      const diag = await p.evaluate(() => ({
        ui: !!window.KTBirthdayUI, pane: !!document.getElementById('outBirthdayPane'),
        list: !!document.getElementById('bdList'), rows: document.querySelectorAll('[data-bdprofile]').length,
        boot: window.__ktAppReady === true,
      }));
      const clicked = rowThere ? await p.evaluate(() => { const b = document.querySelector('[data-bdprofile]'); if (!b) return false; b.click(); return true; }) : false;
      const opened = clicked ? await p.waitForFunction(() => { const d = document.getElementById('qpBody'); const dlg = d && d.closest('dialog'); return !!(dlg && dlg.open); }, null, { timeout: 5000 }).then(() => true).catch(() => false) : false;
      const res = await p.evaluate(() => {
        const d = document.getElementById('qpBody'); const dlg = d && d.closest('dialog');
        const cb = document.querySelector('[data-bk]');
        return { opened: !!(dlg && dlg.open), checked: cb ? cb.checked : null };
      });
      return { ok: clicked && opened && res.opened && res.checked === false, detail: JSON.stringify({ clicked, opened, res, diag }) };
    });

    await step('I6', 'a student page navigation is never answered with the app shell', async p => {
      await p.goto(base + '/student.html#t=AbCdEfGhIjKlMnOpQrStUv', { waitUntil: 'domcontentloaded', timeout: 15000 });
      const res = await p.evaluate(() => ({
        stuRoot: !!document.getElementById('stuRoot'),
        appShell: !!document.getElementById('dashboardView'),
        title: document.title,
      }));
      return { ok: res.stuRoot && !res.appShell, detail: JSON.stringify(res) };
    });

    await step('I6', 'an unknown path is not answered with the app shell', async p => {
      await p.goto(base + '/this-page-does-not-exist', { waitUntil: 'domcontentloaded', timeout: 15000 });
      const appShell = await p.evaluate(() => !!document.getElementById('dashboardView'));
      return { ok: !appShell, detail: 'appShell=' + appShell };
    });

    await step('I6', 'offline, a student page navigation fails honestly instead of opening the app', async p => {
      await ctx.setOffline(true);
      await p.goto(base + '/student.html#t=AbCdEfGhIjKlMnOpQrStUv', { waitUntil: 'domcontentloaded', timeout: 15000 }).catch(() => {});
      const res = await p.evaluate(() => ({
        appShell: !!document.getElementById('dashboardView'),
        text: (document.body ? document.body.textContent : '').slice(0, 120),
      }));
      return { ok: !res.appShell && res.text.includes('مفيش نت'), detail: JSON.stringify(res) };
    });

    await step('I7', 'offline, the app root still opens from the cached shell', async p => {
      await p.goto(base + '/', { waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => {});
      const shell = await p.evaluate(() => !!document.getElementById('dashboardView'));
      await ctx.setOffline(false);
      return { ok: shell, detail: 'shell=' + shell };
    });

    await step('I43', 'a rejected write is shown with the server reason, not a code', async p => {
      await p.goto(base + '/', { waitUntil: 'domcontentloaded', timeout: 20000 });
      await p.waitForSelector('#dashboardView', { timeout: 15000 });
      const reason = 'الاجتماع مُنهى أو ملغي ولا يقبل تعديل الحضور';
      const out = await p.evaluate(async (reasonText) => {
        const KEY = 'kt-rejected-writes-v1';
        localStorage.setItem(KEY, JSON.stringify([{
          id: 'rj-test-1', at: new Date().toISOString(), label: 'المخدوم مينا',
          reason: reasonText, tries: 1, op: { n: 'students', k: 'put', id: 'S1', rec: { id: 'S1', name: 'مينا' } },
        }]));
        /* الشريط والإعلان بيقروا من pendingInfo، والكارت بيرسم من نفس القائمة */
        const info = window.KTData.pendingInfo();
        window.KTState.paint(info);
        window.dispatchEvent(new CustomEvent('kt:pending', { detail: info }));
        await window.KTSettings.renderRejectedCard();
        const bar = (document.getElementById('saveState') || {}).textContent || '';
        const card = (document.getElementById('rejectedCard') || {}).textContent || '';
        const cardHidden = !!(document.getElementById('rejectedCard') || {}).hidden;
        const toastText = (document.getElementById('toast') || {}).textContent || '';
        localStorage.removeItem(KEY);
        return { bar, card, cardHidden, toastText, count: info.rejected };
      }, reason);
      const clean = !/P0001|42501|SQLSTATE/.test(out.card + out.bar + out.toastText);
      return {
        ok: out.count === 1 && !out.cardHidden && out.card.includes(reason) && out.card.includes('حاول تاني') && out.card.includes('تجاهل')
          && out.bar.includes('رفض') && out.bar.includes('شوف السبب') && out.toastText.includes(reason) && clean,
        detail: JSON.stringify({ count: out.count, bar: out.bar.slice(0, 60), toast: out.toastText.slice(0, 80), card: out.card.slice(0, 80), clean }),
      };
    });

    /* ---------- 2.11.75: صف مستني قرار مش «اتحفظ» ----------
       الحالة اللي بتضيّع شغل: السيرفر يرفض تعديل، والعميل يسيب قيمته على الجهاز. قبل الإصلاح
       كان أي حفظ بعد كده بيرجع «تم» من غير ما يبعت الصف، فالخادم يشوف «اتحفظ» والسيرفر ما شافهوش. */
    const conflictHarness = async (p, opt = {}) => {
      /* كل هارنس بيسجّل معترض على نفس العنوان: من غير ما نشيل اللي قبله، الفحص اللي بعده
         بيبعت لمعترض قديم و«bodies» بتاعه يفضل فاضي — وده كان بيخلّي الفحص يبان أحمر مرة
         وأخضر مرة على نفس الكود. */
      try { await p.unroute('**/rest/v1/rpc/kt_apply'); } catch (_) { }
      await p.addInitScript(() => {
        try {
          const now = Math.floor(Date.now() / 1000);
          localStorage.setItem('sb-ljucxyyfyuyybrlvhawm-auth-token', JSON.stringify({
            access_token: 'gate-token', token_type: 'bearer', expires_in: 3600, expires_at: now + 3600,
            refresh_token: 'gate-refresh',
            user: { id: 'u-gate', aud: 'authenticated', role: 'authenticated', email: 'gate@test' },
          }));
        } catch (_) { }
      });
      await linkPage(p);
      /* مخازن الحساب (الطابور، المرفوض، أرقام النسخ، اللقطة) بتعيش على نفس الأصل، فالفحص
         اللي بعده كان بيشوف شغل اللي قبله. بنفضّيها مرة ونعيد الفتح، فكل هارنس يبدأ نضيف. */
      await p.evaluate(() => {
        try {
          Object.keys(localStorage).forEach(k => {
            if (/^(kt-rejected-writes-v1|kt-pending-writes-v1|kt-row-revs-v1|queue:|snapshot:|kt-scan-hash-v1)/.test(k)) localStorage.removeItem(k);
          });
        } catch (_) { }
      });
      await linkPage(p);
      await seedLinks(p, 'admin');
      const bodies = [];
      let conflicted = false;
      const rev = opt.rev || 7;
      const why = opt.why || 'field';
      const target = opt.target || 'S1';
      const kind = opt.del ? 'del' : 'put';
      await p.route('**/rest/v1/rpc/kt_apply', async route => {
        const body = route.request().postData() || '';
        bodies.push(body);
        let report = { ok: true, applied: 1, revs: [], conflicts: [], ignored: [], unknownBase: [] };
        try {
          const j = JSON.parse(body);
          const ops = Array.isArray(j.ops) ? j.ops : [];
          const hit = ops.find(o => o && o.s === 'students' && String(o.id) === target && String(o.o || 'put') === kind);
          if (hit && !conflicted) {
            conflicted = true;
            report = {
              ok: true, applied: Math.max(0, ops.length - 1), revs: [], ignored: [], unknownBase: [],
              conflicts: [{
                store: 'students', id: target, rev, why,
                partial: true, fields: why === 'field' ? ['photo'] : [], readable: why === 'field' ? 1 : 0,
                server: why === 'field' ? { id: target, photo: '' } : {},
                at: '2026-12-29T12:00:00Z',
              }],
            };
          }
        } catch (_) { }
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(report) });
      });
      const firstSave = await p.evaluate(async (o) => {
        const st = window.KTData.state;
        if (o.del) {
          /* الحذف بيتولد من فرق بين الذاكرة واللقطة، فلازم الصف يبقى في اللقطة الأول */
          await window.KTData.commitQueued();
          const i = st.students.findIndex(x => x.id === o.target);
          if (i >= 0) { st.students.splice(i, 1); window.KTData.markDelete && window.KTData.markDelete('students', o.target); }
          const r = await window.KTData.commitQueued();
          const info = window.KTData.pendingInfo();
          return { ok: !!(r && r.ok), kind: (r && r.kind) || '', conflicts: (r && r.conflicts) || 0, rejected: info.rejected, lastRejected: info.lastRejected, rowGone: !st.students.find(x => x.id === o.target) };
        }
        const s = st.students.find(x => x.id === o.target);
        s.photo = o.photo;
        const r = await window.KTData.commitQueued();
        const info = window.KTData.pendingInfo();
        return { ok: !!(r && r.ok), kind: (r && r.kind) || '', conflicts: (r && r.conflicts) || 0, rejected: info.rejected, lastRejected: info.lastRejected };
      }, { del: !!opt.del, target, photo: opt.photo || 'data:image/png;base64,QUFBQQ==' });
      return { bodies, firstSave, rev, target, why };
    };

    await step('I470', 'a refused edit leaves memory on the server value, survives an unrelated save, the foreground autosave, and a reopen, and never rides out', async p => {
      const h = await conflictHarness(p);
      const adopted = await p.evaluate(() => {
        const s1 = window.KTData.state.students.find(x => x.id === 'S1');
        return { photo: (s1 && s1.photo) || '', rejected: window.KTData.pendingInfo().rejected };
      });
      const unrelated = await p.evaluate(async () => {
        const st = window.KTData.state;
        st.students.find(x => x.id === 'S2').name = 'مريم بعد التعديل';
        const ok = await window.trySave();
        document.dispatchEvent(new Event('visibilitychange'));
        await new Promise(r => setTimeout(r, 400));
        const ok2 = await window.trySave();
        return { ok, ok2, rejected: window.KTData.pendingInfo().rejected, bar: (document.getElementById('saveState') || {}).textContent || '' };
      });
      /* إعادة فتح: نسخة محفوظة على الجهاز، والكارت في التخزين — الصف في الذاكرة هو نسخة السيرفر،
         فأول حفظ بعد الفتح ما يمسحش الكارت ولا يبعت حاجة عنه. */
      const reopen = await p.evaluate(async () => {
        try { await window.KTData.saveSnapshot('gate'); } catch (_) { }
        return true;
      });
      await p.reload({ waitUntil: 'domcontentloaded' });
      await p.waitForSelector('#dashboardView', { timeout: 15000 });
      const after = await p.evaluate(async () => {
        const before = window.KTData.pendingInfo().rejected;
        const st = window.KTData.state;
        /* تعديل على صف تاني خالص — الصف اللي عليه الكارت ما يتلمسش */
        let s2 = st.students.find(x => x.id === 'S2');
        if (!s2) { s2 = { id: 'S2', name: 'مريم', grade: 'أولى ثانوي', active: true }; st.students.push(s2); }
        s2.name = 'اسم بعد الفتح';
        const ok = await window.trySave();
        return { before, ok, rejected: window.KTData.pendingInfo().rejected };
      });
      const leaked = h.bodies.slice(1).some(b => {
        try { const j = JSON.parse(b); return (j.ops || []).some(o => o && o.s === 'students' && String(o.id) === 'S1'); } catch (_) { return false; }
      });
      return {
        ok: h.firstSave.conflicts === 1 && h.firstSave.rejected === 1
          && adopted.photo === '' && adopted.rejected === 1
          && unrelated.ok === true && unrelated.rejected === 1 && /رفض/.test(unrelated.bar)
          && reopen === true && after.before === 1 && after.rejected === 1
          && !leaked,
        detail: JSON.stringify({ first: h.firstSave, adopted, unrelated, after, leaked, bodies: h.bodies.length }),
      };
    });

    await step('I471', 'after a reopen «خلّي نسختي» sends the card value on the card revision, and «خلّي نسخته» keeps the server value and writes nothing', async p => {
      const h = await conflictHarness(p);
      await p.evaluate(async () => { try { await window.KTData.saveSnapshot('gate'); } catch (_) { } });
      await p.reload({ waitUntil: 'domcontentloaded' });
      await p.waitForSelector('#dashboardView', { timeout: 15000 });
      const mine = await p.evaluate(async () => {
        const id = window.KTData.rejectedInfo()[0].id;
        const retry = window.KTData.retryRejected
          || (async (ids) => { window.KTData.requeueRejected(ids); return window.KTData.flushPending(); });
        const r = await retry([id]);
        return { ok: !!(r && r.ok), rejected: window.KTData.pendingInfo().rejected, pending: (r && r.pending) || 0, photo: (window.KTData.state.students.find(x => x.id === 'S1') || {}).photo || '' };
      });
      const sentMine = h.bodies.slice(1).map(b => { try { return JSON.parse(b); } catch (_) { return null; } })
        .flatMap(j => (j && Array.isArray(j.ops) ? j.ops : []))
        .find(o => o && o.s === 'students' && String(o.id) === 'S1');
      const h2 = await conflictHarness(p);
      const theirs = await p.evaluate(async () => {
        const id = window.KTData.rejectedInfo()[0].id;
        window.KTData.dropRejected([id]);
        const ok = await window.trySave();
        return { photo: (window.KTData.state.students.find(x => x.id === 'S1') || {}).photo || '', ok, rejected: window.KTData.pendingInfo().rejected };
      });
      const sentTheirs = h2.bodies.slice(1).some(b => { try { const j = JSON.parse(b); return (j.ops || []).some(o => o && o.s === 'students' && String(o.id) === 'S1'); } catch (_) { return false; } });
      return {
        ok: mine.ok && mine.rejected === 0 && !!sentMine && Number(sentMine.baseRev) === h.rev && /^data:image\//.test((sentMine.d && sentMine.d.photo) || '')
          && theirs.rejected === 0 && theirs.photo === '' && !sentTheirs,
        detail: JSON.stringify({ mine, sentBaseRev: sentMine && sentMine.baseRev, bodies: h.bodies.length, theirs, sentTheirs }),
      };
    });

    await step('I472', 'a genuine new edit replaces the refused value on the conflict revision and clears the card in the same save', async p => {
      const h = await conflictHarness(p);
      const out = await p.evaluate(async () => {
        const s1 = window.KTData.state.students.find(x => x.id === 'S1');
        s1.photo = 'data:image/png;base64,QkJCQg==';
        const ok = await window.trySave();
        const info = window.KTData.pendingInfo();
        return { ok, rejected: info.rejected, pending: info.count, photo: (window.KTData.state.students.find(x => x.id === 'S1') || {}).photo || '' };
      });
      const sent = h.bodies.slice(1).map(b => { try { return JSON.parse(b); } catch (_) { return null; } })
        .flatMap(j => (j && Array.isArray(j.ops) ? j.ops : []))
        .find(o => o && o.s === 'students' && String(o.id) === 'S1');
      const photo = sent && sent.d && sent.d.photo;
      return {
        ok: out.ok === true && out.rejected === 0 && !!sent && Number(sent.baseRev) === h.rev && photo === 'data:image/png;base64,QkJCQg==',
        detail: JSON.stringify({ out, baseRev: sent && sent.baseRev, photo: photo ? photo.slice(0, 24) : null }),
      };
    });

    await step('I476', 'a row deleted on another device leaves no row in memory, offers no retry, and keeps its card when someone presses it anyway', async p => {
      const h = await conflictHarness(p, { why: 'deleted-on-another-device', target: 'S1' });
      const out = await p.evaluate(async () => {
        const info = window.KTData.pendingInfo();
        const id = window.KTData.rejectedInfo()[0] && window.KTData.rejectedInfo()[0].id;
        await window.KTSettings.renderRejectedCard();
        const card = (document.getElementById('rejectedCard') || {}).textContent || '';
        const retry = await window.KTData.retryRejected([id]);
        const after = window.KTData.pendingInfo();
        return {
          rowGone: !window.KTData.state.students.find(x => x.id === 'S1'),
          rejected: info.rejected, cardHasReason: /اتمسح على جهاز تاني/.test(card), cardNoRoleAsk: !/أمين الخدمة/.test(card),
          cardHasRetry: card.includes('خلّي نسختي'), cardHasDismiss: card.includes('تمام'),
          moved: (retry && retry.moved) || 0, rejectedAfter: after.rejected,
        };
      });
      const sentAfter = h.bodies.slice(1).some(b => { try { const j = JSON.parse(b); return (j.ops || []).some(o => o && o.s === 'students' && String(o.id) === 'S1'); } catch (_) { return false; } });
      return {
        ok: h.firstSave.conflicts === 1 && h.firstSave.rejected === 1 && out.rowGone === true
          && out.cardHasReason && out.cardNoRoleAsk === true && out.cardHasRetry === false && out.cardHasDismiss === true
          && out.moved === 0 && out.rejectedAfter === 1 && !sentAfter,
        detail: JSON.stringify({ first: h.firstSave, out, sentAfter }),
      };
    });

    /* I512: الصف الممسوح على جهاز تاني — الكارت لازم يعرض اللي كان هيتحفظ من عنده
       في عمود واحد، والجملة فوقه لازم تكون جملة الحالة دي مش «اختر واحد». */
    await step('I512', 'a row deleted on another device shows the values that would have been saved, and the card does not promise a choice that does not exist', async p => {
      const h = await conflictHarness(p, { why: 'deleted-on-another-device', target: 'S1' });
      const out = await p.evaluate(async () => {
        await window.KTSettings.renderRejectedCard();
        const box = document.getElementById('rejectedCard');
        const text = (box || {}).textContent || '';
        const mineTable = box ? box.querySelector('table.cf-mine-only') : null;
        const twoCol = box ? box.querySelector('table.cf-table:not(.cf-mine-only)') : null;
        const cells = mineTable ? [...mineTable.querySelectorAll('td.cf-mine')].map(td => (td.textContent || '').trim()) : [];
        return {
          hasMineTable: !!mineTable, hasTwoCol: !!twoCol, cells: cells.slice(0, 4),
          introChooses: /اختر واحد/.test(text), introGone: /اتمسح|اتمسحت/.test(text),
        };
      });
      const ok = h.firstSave.conflicts === 1 && out.hasMineTable === true && out.hasTwoCol === false
        && out.cells.length > 0 && out.introChooses === false && out.introGone === true;
      return { ok, detail: JSON.stringify({ first: h.firstSave, out }) };
    });

    await step('I477', 'a delete refused because the row changed elsewhere still goes out on the card revision when he keeps his version', async p => {
      const h = await conflictHarness(p, { why: 'edited-after-delete', del: true, target: 'S3' });
      const out = await p.evaluate(async () => {
        const first = window.KTData.rejectedInfo()[0];
        if (!first) return { ok: false, rejected: window.KTData.pendingInfo().rejected, missing: true, pending: window.KTData.pendingInfo().count };
        const id = first.id;
        const retry = window.KTData.retryRejected || (async (ids) => { window.KTData.requeueRejected(ids); return window.KTData.flushPending(); });
        const r = await retry([id]);
        return { ok: !!(r && r.ok), rejected: window.KTData.pendingInfo().rejected, moved: (r && r.moved) || 0, rowGone: !window.KTData.state.students.find(x => x.id === 'S3') };
      });
      /* آخر عملية حذف هي محاولة «خلّي نسختي» — الأولى كانت اللي اترفضت */
      const sent = h.bodies.slice(1).map(b => { try { return JSON.parse(b); } catch (_) { return null; } })
        .flatMap(j => (j && Array.isArray(j.ops) ? j.ops : []))
        .filter(o => o && o.s === 'students' && String(o.id) === 'S3' && String(o.o || '') === 'del').pop();
      return {
        ok: h.firstSave.conflicts === 1 && out.rejected === 0 && !!sent && Number(sent.baseRev) === h.rev && out.rowGone === true,
        detail: JSON.stringify({ first: h.firstSave, out, baseRev: sent && sent.baseRev, sent: !!sent,
          dels: h.bodies.map(b => { try { return (JSON.parse(b).ops || []).filter(o => o.o === 'del').map(o => o.id + '@' + o.baseRev); } catch (_) { return []; } }),
          ops: h.bodies.map(b => { try { return (JSON.parse(b).ops || []).map(o => o.s + ':' + o.id + ':' + (o.o || 'put')); } catch (_) { return ['?']; } }) }),
      };
    });

    await step('I167', 'a boot that lost its account mid-load shows no mixed screen and asks to reload', async p => {
      await p.goto(base + '/', { waitUntil: 'domcontentloaded', timeout: 20000 });
      await p.waitForSelector('#dashboardView', { timeout: 15000 });
      const out = await p.evaluate(async () => {
        const realInit = window.KTData.init;
        window.__ktAppReady = false;
        window.__ktBootRefused = false;
        window.KTData.init = async () => ({ source: 'scope-changed', migration: { status: 'scope-changed' }, warnings: [] });
        let reloaded = false;
        const realReload = window.location.reload;
        try { await window.bootApp(); } catch (_) { }
        const msg = (document.getElementById('bootMsg') || {}).textContent || '';
        const ready = !!window.__ktAppReady;
        const refused = !!window.__ktBootRefused;
        window.KTData.init = realInit;
        try { window.location.reload = realReload; } catch (_) { }
        return { msg, ready, refused };
      });
      return {
        ok: out.refused === true && out.ready === false && /الحساب اتغيّر/.test(out.msg),
        detail: JSON.stringify(out),
      };
    });

    await step('I166', 'a conflict row shows the other admin\'s version next to mine, field by field', async p => {
      await p.goto(base + '/', { waitUntil: 'domcontentloaded', timeout: 20000 });
      await p.waitForSelector('#dashboardView', { timeout: 15000 });
      const out = await p.evaluate(async () => {
        const KEY = 'kt-rejected-writes-v1';
        localStorage.setItem(KEY, JSON.stringify([{
          id: 'cf-test-1', at: new Date().toISOString(), label: 'المخدوم مينا', kind: 'conflict', tries: 1,
          reason: 'حد تاني عدّل نفس الحقل بعد آخر نسخة عندك (خادم تاني). نسختك ونسخته ظاهرين تحت — اختر اللي يفضل.',
          op: { n: 'students', k: 'put', id: 'S1', rec: { id: 'S1', name: 'مينا' } },
          conflict: { store: 'students', id: 'S1', mine: { id: 'S1', name: 'مينا', phone: '111' }, theirs: { id: 'S1', name: 'مينا مجدي', phone: '111' }, who: 'خادم تاني', at: new Date().toISOString() },
        }]));
        const info = window.KTData.pendingInfo();
        window.dispatchEvent(new CustomEvent('kt:pending', { detail: info }));
        await window.KTSettings.renderRejectedCard();
        const box = document.getElementById('rejectedCard') || {};
        const card = box.textContent || '';
        const rows = box.querySelectorAll ? box.querySelectorAll('.cf-table tbody tr').length : 0;
        const mine = box.querySelector ? (box.querySelector('.cf-mine') || {}).textContent || '' : '';
        const theirs = box.querySelector ? (box.querySelector('.cf-theirs') || {}).textContent || '' : '';
        localStorage.removeItem(KEY);
        return { card, rows, mine, theirs, hidden: !!box.hidden };
      });
      return {
        ok: !out.hidden && out.card.includes('الاسم') && out.mine === 'مينا' && out.theirs === 'مينا مجدي'
          && out.card.includes('خادم تاني') && out.card.includes('خلّي نسختي') && out.card.includes('خلّي نسخته') && out.rows === 1,
        detail: JSON.stringify({ rows: out.rows, mine: out.mine, theirs: out.theirs, hasActions: out.card.includes('خلّي نسختي'), hidden: out.hidden }),
      };
    });

    /* stage 0: the queue has to be visible, not just stored — a silent drop is the bug */
    await step('I81', 'after a reload, the bar still names the work that is stored on the device', async p => {
      await p.goto(base + '/', { waitUntil: 'domcontentloaded', timeout: 20000 });
      await p.waitForSelector('#dashboardView', { timeout: 15000 });
      await p.evaluate(() => localStorage.setItem('kt-pending-writes-v1', JSON.stringify({
        at: new Date().toISOString(), seq: 2, ops: [
          { n: 'students', k: 'put', id: 'S-Q1', rec: { id: 'S-Q1', name: 'معلّق واحد', grade: 'أولى ثانوي', active: true }, seq: 1 },
          { n: 'students', k: 'put', id: 'S-Q2', rec: { id: 'S-Q2', name: 'معلّق اتنين', grade: 'أولى ثانوي', active: true }, seq: 2 },
        ],
      })));
      await p.reload({ waitUntil: 'domcontentloaded', timeout: 20000 });
      await p.waitForSelector('#dashboardView', { timeout: 15000 });
      const out = await p.evaluate(async () => {
        await new Promise(r => setTimeout(r, 400));
        const box = document.getElementById('saveState') || {};
        const info = window.KTData.pendingInfo();
        localStorage.removeItem('kt-pending-writes-v1');
        return { bar: box.textContent || '', hidden: !!box.hidden, count: info.count };
      });
      return { ok: out.count === 2 && !out.hidden && out.bar.includes('2'), detail: JSON.stringify({ count: out.count, hidden: out.hidden, bar: out.bar.slice(0, 70) }) };
    });

    await step('I82', 'the sign-out dialog says how many edits are still unsent', async p => {
      await p.evaluate(() => localStorage.setItem('kt-pending-writes-v1', JSON.stringify({
        at: new Date().toISOString(), seq: 2, ops: [
          { n: 'students', k: 'put', id: 'S-Q1', rec: { id: 'S-Q1' }, seq: 1 },
          { n: 'students', k: 'put', id: 'S-Q2', rec: { id: 'S-Q2' }, seq: 2 },
        ],
      })));
      await p.evaluate(async () => { try { await window.KTCloudAuth.renderCard(); } catch (_) { } });
      /* الضغط برمجيًا: الزر في شاشة الإعدادات اللي مش معروضة في الفحص ده */
      const hasBtn = await p.evaluate(() => { const b = document.getElementById('cloudSignOut'); if (b) { b.click(); return true; } return false; });
      if (!hasBtn) return { ok: false, detail: 'no sign-out button rendered' };
      await p.waitForFunction(() => { const d = document.getElementById('askDialog'); return d && d.open; }, { timeout: 5000 }).catch(() => {});
      const txt = await p.evaluate(() => (document.getElementById('askMessage') || {}).textContent || '');
      await p.evaluate(() => { const c = document.getElementById('askCancel'); if (c) c.click(); localStorage.removeItem('kt-pending-writes-v1'); });
      return { ok: /2/.test(txt) && /ما اترفعش/.test(txt) && /بنفس الحساب/.test(txt), detail: JSON.stringify({ txt: txt.slice(0, 140) }) };
    });

    /* stage 1: a snapshot has to put real rows on the screen, not a frame */
    await step('I102', 'a snapshot opens the app on real rows, per role', async p => {
      await p.goto(base + '/', { waitUntil: 'domcontentloaded', timeout: 20000 });
      await p.waitForSelector('#dashboardView', { timeout: 15000 });
      const out = await p.evaluate(async () => {
        const names = ['سناب مينا', 'سناب مارينا', 'سناب بطرس'];
        const rec = {
          uid: 'u-snap', role: 'admin', me: { role: 'admin', name: 'أمين' }, at: new Date().toISOString(),
          appVersion: 'gate', dataVersion: 8, counts: { students: names.length },
          data: {
            version: 8,
            students: names.map((n, i) => ({ id: 'SNAP-' + i, name: n, grade: 'أولى ثانوي', active: true })),
            meetings: [], attendance: [], servants: [], auditLog: [], outreach: [], settings: {},
          },
        };
        await window.KTDB.snapshotSave(rec);
        const loaded = await window.KTDB.snapshotLoad('u-snap');
        const opened = window.KTData.openFromSnapshot(Object.assign({ which: loaded.which }, loaded.rec));
        if (window.refreshAll) window.refreshAll();
        await new Promise(r => setTimeout(r, 400));
        const shown = window.KTData.state.students.filter(x => /^SNAP-/.test(x.id)).map(x => x.name);
        /* الشاشة نفسها لازم تعرض الصفوف */
        let rendered = '';
        try { window.go && window.go('students'); await new Promise(r => setTimeout(r, 400)); rendered = document.body.textContent || ''; } catch (_) { }
        const visible = names.filter(n => rendered.includes(n));
        const persisted = !!loaded.rec && loaded.which === 'current';
        return { opened, shown, visible, persisted };
      });
      await p.goto(base + '/', { waitUntil: 'domcontentloaded', timeout: 20000 });
      await p.waitForSelector('#dashboardView', { timeout: 15000 });
      return { ok: out.opened === true && out.persisted && out.shown.length === 3 && out.visible.length === 3,
               detail: JSON.stringify({ opened: out.opened, persisted: out.persisted, shown: out.shown.length, visible: out.visible.length }) };
    });

    /* I193/I194: الكارنيه المرفوض من السيرفر لازم يظهر رفضًا على الشاشة، والمسحة تفضل
       «بنتحقق» لحد ما السيرفر يرد — مش علامة صح قبل التأكيد. */
    await step('I193', 'a card the server refuses is refused on the screen with the server\'s own words', async p => {
      /* الشاشات بقت بتتحمّل وقت الحاجة: الفحص ده بيلمس موديول، فلازم يتأكد إنه موجود */
      await loadAllViews(p);
      const out = await p.evaluate(async () => {
        const today = (() => { const d = new Date(); const p = n => String(n).padStart(2, '0'); return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()); })();
        const rec = {
          uid: 'u-scan', role: 'admin', me: { role: 'admin', name: 'أمين' }, at: new Date().toISOString(),
          appVersion: 'gate', dataVersion: 8, counts: { students: 2 },
          data: {
            version: 8,
            students: [
              { id: 'SC1', name: 'مخدوم أول', grade: 'أولى ثانوي', active: true, examToken: 'Tok3nAbCdEfGhIjKlMnOp' },
              { id: 'SC2', name: 'مخدوم تاني', grade: 'أولى ثانوي', active: true, examToken: 'Zz9Yy8Xx7Ww6Vv5Uu4Tt' },
            ],
            meetings: [{ id: 'MS1', date: today, slot: today, name: 'اجتماع الفحص', grade: '', type: 'weekly', status: 'upcoming', lifecycle: 'preparing', startTime: '', endTime: '', notes: '', segments: [], classAssignments: [] }],
            attendance: [], servants: [], auditLog: [], outreach: [], settings: {},
          },
        };
        await window.KTDB.snapshotSave(rec);
        const loaded = await window.KTDB.snapshotLoad('u-scan');
        window.KTData.openFromSnapshot(Object.assign({ which: loaded.which }, loaded.rec));
        if (window.refreshAll) window.refreshAll();
        await new Promise(r => setTimeout(r, 300));
        const KEY = 'kt-rejected-writes-v1';
        localStorage.setItem(KEY, '[]');
        const reason = 'الكارنيه ده مش بتاع المخدوم ده';
        /* طبقة الطابور بتبلّغ عن رفض العملية دي بعينها (rejectionFor)، مش بعدّاد عام */
        const realCommit = window.KTData.commitQueued, realRej = window.KTData.rejectionFor;
        window.KTData.commitQueued = async () => ({ ok: false, kind: 'permanent', rejected: 1, pending: 0, reason });
        window.KTData.rejectionFor = () => ({ id: 'rj-scan-1', reason, op: { n: 'attendance', k: 'put', id: 'x1' } });
        window.KTAttendance.setMeeting('MS1');
        window.KTQR.openScanner({ noCamera: true });
        const res = await window.KTQR.handleScan('https://app.test/student.html#t=Zz9Yy8Xx7Ww6Vv5Uu4Tt&s=SC1');
        await new Promise(r => setTimeout(r, 200));
        const box = document.getElementById('qsResult') || {};
        const text = box.textContent || '';
        const rowLeft = (window.KTData.state.attendance || []).filter(a => a && a.studentId === 'SC1').length;
        window.KTData.commitQueued = realCommit;
        window.KTData.rejectionFor = realRej;
        localStorage.removeItem(KEY);
        window.KTQR.closeScanner();
        return { kind: res && res.kind, text, rowLeft };
      });
      return {
        /* المسحة بترجع قبل الحكم ('checking')، والحكم بيرسم نفسه على الشاشة لما يوصل.
           اللي بيتأكد هنا: الرفض بكلام السيرفر ظهر على شاشة المسح، والصف رجع. */
        ok: out.kind === 'checking' && out.text.includes('رفض') && out.text.includes('مش بتاع المخدوم ده') && out.rowLeft === 0,
        detail: JSON.stringify({ kind: out.kind, rowLeft: out.rowLeft, text: (out.text || '').slice(0, 90) }),
      };
    });

    await step('I194', 'a scan shows as pending until the server confirms, then as recorded', async p => {
      /* الشاشات بقت بتتحمّل وقت الحاجة: الفحص ده بيلمس موديول، فلازم يتأكد إنه موجود */
      await loadAllViews(p);
      const out = await p.evaluate(async () => {
        const KEY = 'kt-rejected-writes-v1';
        localStorage.removeItem(KEY);
        /* الشاشة تبدأ نضيفة: مفيش سجل حضور للمخدوم ده من الفحص اللي قبله */
        window.KTData.state.attendance = (window.KTData.state.attendance || []).filter(a => !a || a.studentId !== 'SC1');
        const realCommit = window.KTData.commitQueued;
        const realPendingHas = window.KTData.pendingHas, realPendingInfo = window.KTData.pendingInfo;
        /* إرسال ناجح في التزييف: بعد المهلة الطابور فاضي — نفس اللي بيحصل لما السيرفر يقبل.
           dropPending لوحده مش كفاية: الكتابة اللي في persistChain بترجّع السجل بعد المسح. */
        window.KTData.commitQueued = async () => { await new Promise(r => setTimeout(r, 600)); window.KTData.pendingHas = () => false; window.KTData.pendingInfo = () => ({ count: 0 }); return { ok: true, written: 1, pending: 0, conflicts: 0 }; };
        window.KTAttendance.setMeeting('MS1');
        window.KTQR._state.last = { text: '', at: 0 };
        window.KTQR.openScanner({ noCamera: true });
        const p2 = window.KTQR.handleScan('https://app.test/student.html#t=Tok3nAbCdEfGhIjKlMnOp&s=SC1');
        await new Promise(r => setTimeout(r, 200));
        const mid = (document.getElementById('qsResult') || {}).textContent || '';
        const res = await p2;
        /* المسحة بترجع فورًا؛ الحكم بيوصل بعد ما الحفظ يخلص (600ms في التزييف ده) */
        await new Promise(r => setTimeout(r, 900));
        const after = (document.getElementById('qsResult') || {}).textContent || '';
        window.KTData.commitQueued = realCommit;
        if (realPendingHas) window.KTData.pendingHas = realPendingHas;
        if (realPendingInfo) window.KTData.pendingInfo = realPendingInfo;
        window.KTQR.closeScanner();
        /* تشخيص للحالة اللي فشلت: عدّاد الطابور وقت الحكم، وهل العملية لسه فيه */
        const pend = window.KTData.pendingInfo ? window.KTData.pendingInfo() : null;
        const stillQueued = window.KTData.pendingHas ? window.KTData.pendingHas('attendance', (window.KTData.state.attendance || []).filter(a => a && a.studentId === 'SC1').map(a => a.id)[0]) : 'no-pendingHas';
        return { mid, after, kind: res && res.kind, pendCount: pend ? pend.count : -1, stillQueued, hasDrop: !!(window.KTData && window.KTData.dropPending) };
      });
      return {
        ok: out.mid.includes('بنتحقق') && out.kind === 'checking' && out.after.includes('تم تسجيل الحضور'),
        detail: JSON.stringify({ mid: (out.mid || '').slice(0, 40), kind: out.kind, after: (out.after || '').slice(0, 40), pendCount: out.pendCount, stillQueued: out.stillQueued, hasDrop: out.hasDrop }),
      };
    });

    /* I198: العقد نفسه — trySave ما بتقولش «تم» على رفض أو تعارض، وبتقول «اتسجل على الجهاز»
       لما الشغل يفضل في الطابور. كل مستدعي بيعلن نجاح أو بيمسح مسودة بيبني على الرد ده. */
    await step('I198', 'trySave does not report success on a rejection or a conflict', async p => {
      const out = await p.evaluate(async () => {
        const real = window.KTData.commitQueued;
        const seen = {};
        const cases = [
          ['permanent', { ok: false, kind: 'permanent', rejected: 1, pending: 0, reason: 'رفض' }],
          ['conflict', { ok: false, kind: 'conflict', conflicts: 1, pending: 0 }],
          ['auth', { ok: false, kind: 'auth', pending: 1 }],
          ['clean', { ok: true, written: 1, pending: 0, conflicts: 0 }],
        ];
        for (const [k, r] of cases) {
          window.KTData.commitQueued = async () => r;
          try { seen[k] = await window.trySave(); } catch (e) { seen[k] = 'threw:' + e.message; }
        }
        window.KTData.commitQueued = real;
        return seen;
      });
      return {
        ok: out.permanent === false && out.conflict === false && out.auth === true && out.clean === true,
        detail: JSON.stringify(out),
      };
    });

    /* I199: مسودة الامتحان ما تتمسحش على حفظ مرفوض. الحالة اللي Muse سماها الأسوأ في المرحلة:
       الطالب بيكتب إجابات، السيرفر يرفض الحفظ، والتطبيق يمسح المسودة ويقول «اتحفظ». */
    await step('I199', 'a rejected save keeps the exam draft, a saved one clears it', async p => {
      /* الشاشات بقت بتتحمّل وقت الحاجة: الفحص ده بيلمس موديول، فلازم يتأكد إنه موجود */
      await loadAllViews(p);
      const out = await p.evaluate(async () => {
        const wait = ms => new Promise(r => setTimeout(r, ms));
        const keys = () => Object.keys(localStorage).filter(k => /draft/i.test(k));
        const fire = (el, ev) => { if (el) el.dispatchEvent(new Event(ev, { bubbles: true })); };
        const today = (() => { const d = new Date(); const p = n => String(n).padStart(2, '0'); return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()); })();
        try { window.KTRole.isAdmin = () => true; } catch (_) { }
        /* شاشة الامتحان ورا تسجيل الدخول في التطبيق: اختبار بلا حساب بيفتح شاشة مستحيلة.
           المسودة مربوطة بالحساب، فبندّي الاختبار حساب زي اللي الشاشة بتشتغل تحته. */
        try { window.KTData.setAccountScope('gate-account'); } catch (_) { }
        window.KTExamUI.open();
        await wait(350);
        const nw = document.getElementById('exmNew');
        if (!nw) return { err: 'no new-exam button' };
        nw.click(); await wait(350);
        const t = document.getElementById('exfTitle');
        if (t) { t.value = 'امتحان الفحص'; fire(t, 'input'); }
        const o = document.getElementById('exfOpen'), c = document.getElementById('exfClose');
        if (o) { o.value = today; fire(o, 'change'); }
        if (c) { c.value = today; fire(c, 'change'); }
        /* سؤال واحد حقيقي عن طريق خانة اللصق، عشان الحفظ يعدّي التحقق ويوصل لـ trySave */
        const pb = document.getElementById('exmPasteBtn'); if (pb) pb.click();
        await wait(150);
        const ptx = document.getElementById('exmPasteTxt');
        if (ptx) { ptx.value = '1) اختار الكلمة المختلفة:\nتفاحة\nموزة\nكرسي\nالصح: كرسي'; fire(ptx, 'input'); }
        const pg = document.getElementById('exmPasteGo'); if (pg) pg.click();
        await wait(250);
        const pa = document.getElementById('exmPasteAdd'); if (pa) pa.click();
        await wait(250);
        const qn = (document.getElementById('exmQn') || {}).textContent;
        const before = keys().length;
        const realSave = window.trySave;
        let calls = 0;
        window.trySave = async () => { calls++; return false; };
        const saveBtn = document.getElementById('exmSave');
        if (!saveBtn) return { err: 'no save button', before, qn };
        saveBtn.click(); await wait(500);
        const afterRejected = keys().length;
        const body = document.body.textContent || '';
        const errShown = /مسودتك محفوظة/.test(body);
        const rejectedCalls = calls;
        window.trySave = async () => { calls++; return true; };
        document.getElementById('exmSave').click(); await wait(600);
        const afterSaved = keys().length;
        const savedCalls = calls - rejectedCalls;
        window.trySave = realSave;
        return { before, afterRejected, afterSaved, errShown, rejectedCalls, savedCalls, qn };
      });
      return {
        ok: out.rejectedCalls === 1 && out.afterRejected >= out.before && out.errShown === true
          && out.savedCalls === 1 && out.afterSaved < out.afterRejected,
        detail: JSON.stringify(out),
      };
    });

    /* I224: درجات المسابقة سطح كتابة تاني: اللي اتكتب ولسه ما اتحفظش بيرجع بعد إعادة الرسم */
    await step('I224', 'contest marks typed but not saved come back from the device draft', async p => {
      /* الشاشات بقت بتتحمّل وقت الحاجة: الفحص ده بيلمس موديول، فلازم يتأكد إنه موجود */
      await loadAllViews(p);
      const out = await p.evaluate(async () => {
        const wait = ms => new Promise(r => setTimeout(r, ms));
        window.KTData.setAccountScope('gate-account');
        window.KTDrafts.clearAll();
        const st = window.KTData.state;
        st.settings = st.settings || {};
        st.settings.contests = st.settings.contests || [];
        const studs = (st.students || []).slice(0, 2);
        if (studs.length < 1) return { err: 'no students' };
        const c = { id: 'CT-GATE', name: 'مسابقة الفحص', from: '2026-12-01', to: '2026-12-31', teams: [], exams: [{ id: 'EX-GATE', name: 'اختبار الفحص', max: 20, points: 10 }], scores: {}, prizes: [] };
        st.settings.contests.push(c);
        const S = window.KTContestUI._state;
        S.mode = 'scores'; S.cid = c.id; S.exam = 'EX-GATE';
        window.KTContestUI.render();
        await wait(60);
        const input = document.querySelector('#contestsRoot [data-sid="' + studs[0].id + '"]');
        if (!input) return { err: 'no score input' };
        input.value = '17';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        await wait(60);
        window.KTDrafts.flush();
        const draft = window.KTDrafts.value('scores', c.id + ':EX-GATE');
        window.KTContestUI.render();
        await wait(80);
        const again = document.querySelector('#contestsRoot [data-sid="' + studs[0].id + '"]');
        const root = document.getElementById('contestsRoot');
        const note = /مسودة/.test(root.textContent || '');
        const restored = again ? again.value : '';
        window.KTDrafts.clearAll();
        st.settings.contests = st.settings.contests.filter(x => x.id !== 'CT-GATE');
        S.mode = 'list'; S.cid = null; S.exam = null;
        window.KTContestUI.render();
        return { draft: !!draft, values: draft && draft.values, restored, note };
      });
      return {
        ok: out.draft === true && out.restored === '17' && out.note === true,
        detail: JSON.stringify({ draft: out.draft, restored: out.restored, note: out.note, err: out.err }),
      };
    });

    /* I223: من غير pendingInfo ما نعرفش إذا كانت المسحة اتحفظت — إجابة ناقصة مش نجاح */
    await step('I223', 'a scan with no pending answer is not reported as saved', async p => {
      /* الشاشات بقت بتتحمّل وقت الحاجة: الفحص ده بيلمس موديول، فلازم يتأكد إنه موجود */
      await loadAllViews(p);
      const out = await p.evaluate(async () => {
        const real = { pend: window.KTData.pendingInfo, commit: window.KTData.commitQueued, has: window.KTData.pendingHas, rej: window.KTData.rejectionFor };
        window.KTData.commitQueued = async () => ({ ok: false, kind: 'permanent', rejected: 1 });
        window.KTData.pendingHas = () => false;
        window.KTData.rejectionFor = () => null;
        window.KTData.pendingInfo = undefined;
        window.KTData.state.attendance = (window.KTData.state.attendance || []).filter(a => !a || a.studentId !== 'SC1');
        window.KTAttendance.setMeeting('MS1');
        window.KTQR.openScanner({ noCamera: true });
        window.KTQR._state.last = { text: '', at: 0 };
        let res = null, err = '';
        try { res = await window.KTQR.handleScan('https://app.test/student.html#t=Tok3nAbCdEfGhIjKlMnOp&s=SC1'); }
        catch (e) { err = String((e && e.message) || e); }
        const text = (document.getElementById('qsResult') || {}).textContent || '';
        window.KTData.pendingInfo = real.pend; window.KTData.commitQueued = real.commit;
        window.KTData.pendingHas = real.has; window.KTData.rejectionFor = real.rej;
        window.KTQR.closeScanner();
        return { kind: res && res.kind, err, text };
      });
      return { ok: out.kind === 'checking' && !/تم تسجيل الحضور/.test(out.text) && /تعذر الحفظ/.test(out.text), detail: JSON.stringify({ kind: out.kind, text: (out.text || '').slice(0, 50), err: out.err }) };
    });

    /* I206: المسحة اللي اتحفظت على الجهاز بس (الرد false، والعملية لسه في الطابور) لازم تقول
       «اتسجل على الجهاز». الفرع ده كان بيقرا متغير مش في نطاقه، فكان بيرمي ReferenceError. */
    await step('I206', 'a scan saved on the device only says so instead of throwing', async p => {
      /* الشاشات بقت بتتحمّل وقت الحاجة: الفحص ده بيلمس موديول، فلازم يتأكد إنه موجود */
      await loadAllViews(p);
      const out = await p.evaluate(async () => {
        const wait = ms => new Promise(r => setTimeout(r, ms));
        const real = { commit: window.KTData.commitQueued, pend: window.KTData.pendingHas, rej: window.KTData.rejectionFor };
        window.KTData.commitQueued = async () => ({ ok: false, kind: 'permanent', rejected: 1 });
        window.KTData.pendingHas = () => true;
        window.KTData.rejectionFor = () => null;
        window.KTData.state.attendance = (window.KTData.state.attendance || []).filter(a => !a || a.studentId !== 'SC1');
        window.KTAttendance.setMeeting('MS1');
        window.KTQR.openScanner({ noCamera: true });
        window.KTQR._state.last = { text: '', at: 0 };
        let res = null, err = '';
        try { res = await window.KTQR.handleScan('https://app.test/student.html#t=Tok3nAbCdEfGhIjKlMnOp&s=SC1'); }
        catch (e) { err = String((e && e.message) || e); }
        await wait(150);
        const text = (document.getElementById('qsResult') || {}).textContent || '';
        window.KTData.commitQueued = real.commit;
        window.KTData.pendingHas = real.pend;
        window.KTData.rejectionFor = real.rej;
        window.KTQR.closeScanner();
        return { kind: res && res.kind, err, text };
      });
      return {
        ok: out.err === '' && out.kind === 'checking' && out.text.includes('اتسجل على الجهاز'),
        detail: JSON.stringify({ kind: out.kind, err: out.err, text: (out.text || '').slice(0, 70) }),
      };
    });

    /* I207: «حفظ والخروج» بحفظ فاشل ما تقولش «تم حفظ مكانك» وما تقفلش الجلسة */
    await step('I207', 'pause-and-exit does not announce a save that failed', async p => {
      /* الفحص كان بيحكم على نص #toast اللحظي، فأي إشعار تاني بيوصل بعده (زي إشعار الطابور
         لما إعادة محاولة تخلص) بيقلبه أحمر وهو مش بيمتحن الحاجة اللي بيقول عليها. اللي
         بيهم: نداء «تعذر حفظ مكانك» حصل، وما جاءش بعده «تم حفظ مكانك». فبنسجّل كل
         الإشعارات من لحظة الدوسة، وبنقرا الزرار وقت الدوسة نفسها مش قبله بـ350ms. */
      const out = await p.evaluate(async () => {
        const wait = ms => new Promise(r => setTimeout(r, ms));
        const guard = new Promise(r => setTimeout(() => r({ timeout: true }), 6000));
        const work = (async () => {
          const st = window.KTData.state;
          if (!st.students.some(x => x.id === 'SC3')) st.students.push({ id: 'SC3', name: 'مخدوم تالت', grade: 'أولى ثانوي', active: true, whatsappNumber: '+201011000003' });
          try { window.go('outreach'); } catch (_) { }
          await wait(300);
          const student = st.students.find(x => x.id === 'SC3');
          window.KTOutreachUI.startSession({ students: [student], template: 'أهلاً {{name}}' }).catch(() => { });
          await wait(250);
          const okBtn = document.getElementById('askOk');
          if (okBtn) okBtn.click();
          await wait(350);
          if (!document.getElementById('osPause')) return { setup: false, hasSession: window.KTOutreachUI.hasSession(), toast: (document.getElementById('toast') || {}).textContent || '' };
          const seen = [];
          const t = document.getElementById('toast');
          const obs = t ? new MutationObserver(() => { const x = (t.textContent || '').trim(); if (x && seen[seen.length - 1] !== x) seen.push(x); }) : null;
          if (obs && t) obs.observe(t, { childList: true, characterData: true, subtree: true });
          const real = window.trySave;
          window.trySave = async () => false;
          const pause = document.getElementById('osPause');   /* الزرار وقت الدوسة، مش قبله */
          const connectedBefore = !!(pause && pause.isConnected);
          pause.click();
          const connectedAfter = !!(pause && pause.isConnected);
          await wait(500);
          const stillIn = window.KTOutreachUI.hasSession();
          window.trySave = real;
          if (obs) obs.disconnect();
          const iFail = seen.findIndex(x => x.includes('تعذر حفظ مكانك'));
          const iDone = seen.findIndex(x => x.includes('تم حفظ مكانك'));
          /* لو الفحص وقع في CI، السطر ده هو اللي بيجاوب: هل الضغطة وصلت للهاندلر أصلًا
             (الزرار لسه متصل والنص جه) ولا الضغطة اتلغت في إعادة رسم (الزرار بقى منفصل)؟ */
          return { setup: true, seen, stillIn, announced: iFail >= 0, doneAfter: iFail >= 0 && iDone > iFail,
            connectedBefore, connectedAfter, after: seen.slice(iFail >= 0 ? iFail : 0).map(x => String(x).slice(0, 40)) };
        })();
        return Promise.race([work, guard]);
      });
      return {
        ok: out.setup === true && out.announced === true && out.doneAfter === false && out.stillIn === true,
        detail: JSON.stringify({ setup: out.setup, announced: out.announced, doneAfter: out.doneAfter, stillIn: out.stillIn,
          connectedBefore: out.connectedBefore, connectedAfter: out.connectedAfter,
          after: (out.after || []).slice(0, 4), toasts: (out.seen || []).slice(-3).map(x => String(x).slice(0, 60)), timeout: out.timeout || false }),
      };
    });

    /* I209: مسحة اتقبلت في دفعة فيها عملية تانية اترفضت — الحكم على المسحة نفسها: مقبولة،
       مش فاشلة. (البصمة بتتشال أول ما العملية تخرج من الطابور، فغيابها مش دليل فشل.) */
    await step('I209', 'a scan accepted in a batch where another op was rejected is not reported as failed', async p => {
      /* الشاشات بقت بتتحمّل وقت الحاجة: الفحص ده بيلمس موديول، فلازم يتأكد إنه موجود */
      await loadAllViews(p);
      const out = await p.evaluate(async () => {
        const wait = ms => new Promise(r => setTimeout(r, ms));
        const real = { commit: window.KTData.commitQueued, pend: window.KTData.pendingHas, rej: window.KTData.rejectionFor };
        window.KTData.commitQueued = async () => ({ ok: false, kind: 'permanent', rejected: 1 });
        window.KTData.pendingHas = () => false;      /* مسحتنا خرجت من الطابور */
        window.KTData.rejectionFor = () => null;     /* ومفيش رفض ليها */
        window.KTData.state.attendance = (window.KTData.state.attendance || []).filter(a => !a || a.studentId !== 'SC1');
        window.KTAttendance.setMeeting('MS1');
        window.KTQR.openScanner({ noCamera: true });
        window.KTQR._state.last = { text: '', at: 0 };
        let res = null, err = '';
        try { res = await window.KTQR.handleScan('https://app.test/student.html#t=Tok3nAbCdEfGhIjKlMnOp&s=SC1'); }
        catch (e) { err = String((e && e.message) || e); }
        await wait(120);
        const text = (document.getElementById('qsResult') || {}).textContent || '';
        window.KTData.commitQueued = real.commit;
        window.KTData.pendingHas = real.pend;
        window.KTData.rejectionFor = real.rej;
        window.KTQR.closeScanner();
        return { kind: res && res.kind, err, text };
      });
      return {
        ok: out.err === '' && out.kind === 'checking' && out.text.includes('تم تسجيل الحضور'),
        detail: JSON.stringify({ kind: out.kind, err: out.err, text: (out.text || '').slice(0, 60) }),
      };
    });

    /* I208: «تم الإرسال، التالي» بحفظ فاشل ما تقدّمش الشاشة — ترجع مكانها مش تتقدّم وتعتذر */
    await step('I208', 'finish-and-next does not advance when the save failed', async p => {
      const out = await p.evaluate(async () => {
        const wait = ms => new Promise(r => setTimeout(r, ms));
        const st = window.KTData.state;
        ['SC4', 'SC5'].forEach((id, i) => {
          if (!st.students.some(x => x.id === id)) st.students.push({ id, name: 'مخدوم ' + (i + 4), grade: 'أولى ثانوي', active: true, whatsappNumber: '+20101100000' + (4 + i) });
        });
        try { window.go('outreach'); } catch (_) { }
        await wait(300);
        const studs = ['SC4', 'SC5'].map(id => st.students.find(x => x.id === id));
        window.KTOutreachUI.startSession({ students: studs, template: 'أهلاً {{name}}' }).catch(() => { });
        await wait(250);
        const okBtn = document.getElementById('askOk');
        if (okBtn) okBtn.click();
        await wait(350);
        const sent = document.getElementById('osSent');
        if (!sent) return { setup: false, toast: (document.getElementById('toast') || {}).textContent || '' };
        const before = window.KTOutreachUI._state().session;
        const beforeIdx = before.idx, beforeEnded = before.ended;
        const recsBefore = st.outreach.filter(r => r && r.batchId === before.batchId).map(r => r.status);
        const real = window.trySave;
        window.trySave = async () => false;
        sent.click();
        await wait(400);
        const after = window.KTOutreachUI._state().session;
        const recsAfter = st.outreach.filter(r => r && r.batchId === before.batchId).map(r => r.status);
        const toastText = (document.getElementById('toast') || {}).textContent || '';
        window.trySave = real;
        return { setup: true, beforeIdx, afterIdx: after && after.idx, afterEnded: after && after.ended, beforeEnded, recsBefore, recsAfter, toastText };
      });
      const sameIdx = out.beforeIdx === out.afterIdx;
      const rolledBack = JSON.stringify(out.recsBefore) === JSON.stringify(out.recsAfter);
      return {
        ok: out.setup === true && sameIdx && out.afterEnded === out.beforeEnded && rolledBack && out.toastText.includes('تعذر حفظ الحالة'),
        detail: JSON.stringify({ setup: out.setup, beforeIdx: out.beforeIdx, afterIdx: out.afterIdx, ended: [out.beforeEnded, out.afterEnded], recs: [out.recsBefore, out.recsAfter], toast: (out.toastText || '').slice(0, 50) }),
      };
    });

    /* I210: «تراجع عن الأخير» بحفظ فاشل ما تقولش «تم التراجع» وما تسيبش الحالة متقدّمة */
    await step('I210', 'undo does not announce an undo that was not saved', async p => {
      /* الشاشات بقت بتتحمّل وقت الحاجة: الفحص ده بيلمس موديول، فلازم يتأكد إنه موجود */
      await loadAllViews(p);
      const out = await p.evaluate(async () => {
        const wait = ms => new Promise(r => setTimeout(r, ms));
        const guard = new Promise(r => setTimeout(() => r({ timeout: true }), 8000));
        const work = (async () => {
          const st = window.KTData.state;
          ['SC6', 'SC7'].forEach((id, i) => {
            if (!st.students.some(x => x.id === id)) st.students.push({ id, name: 'مخدوم ' + (i + 6), grade: 'أولى ثانوي', active: true, whatsappNumber: '+20101100000' + (6 + i) });
          });
          try { window.go('outreach'); } catch (_) { }
          await wait(300);
          const studs = ['SC6', 'SC7'].map(id => st.students.find(x => x.id === id));
          window.KTOutreachUI.startSession({ students: studs, template: 'أهلاً {{name}}' }).catch(() => { });
          await wait(250);
          const okBtn = document.getElementById('askOk');
          if (okBtn) okBtn.click();
          await wait(350);
          const sent = document.getElementById('osSent');
          if (!sent) return { setup: false, toast: (document.getElementById('toast') || {}).textContent || '' };
          /* مسحة ناجحة واحدة، عشان يبقى فيه حاجة تتراجع */
          sent.click();
          await wait(400);
          const undo = document.getElementById('osUndo');
          if (!undo) return { setup: false, why: 'no undo button', toast: (document.getElementById('toast') || {}).textContent || '' };
          const sess = window.KTOutreachUI._state().session;
          const recsBefore = st.outreach.filter(r => r && r.batchId === sess.batchId).map(r => r.status);
          const real = window.trySave;
          window.trySave = async () => false;
          undo.click();
          await wait(400);
          const toastText = (document.getElementById('toast') || {}).textContent || '';
          const recsAfter = st.outreach.filter(r => r && r.batchId === sess.batchId).map(r => r.status);
          window.trySave = real;
          return { setup: true, recsBefore, recsAfter, toastText };
        })();
        return Promise.race([work, guard]);
      });
      const rolled = JSON.stringify(out.recsBefore) === JSON.stringify(out.recsAfter);
      return {
        ok: out.setup === true && out.toastText.includes('تعذر حفظ التراجع') && !out.toastText.includes('تم التراجع') && rolled,
        detail: JSON.stringify({ setup: out.setup, recs: [out.recsBefore, out.recsAfter], toast: (out.toastText || '').slice(0, 60) }),
      };
    });

    await step('I30', 'the first-paint splash hands over to the real splash', async p => {
      const res = await p.evaluate(() => ({
        painted: document.documentElement.classList.contains('kt-painted'),
        overlay: !!document.getElementById('bootOverlay'),
      }));
      return { ok: res.painted && res.overlay, detail: JSON.stringify(res) };
    });

    /* I31 runs after I11 on purpose: it raises a render error, and that error is the point. */
    await step('I31', 'a failing screen shows a message naming the screen and the suspect record', async p => {
      const res = await p.evaluate(() => {
        const api = window.KTDiag || {};
        if (typeof api.reportRenderError !== 'function') return { api: false };
        api.reportRenderError('اختبار', new Error('boom-test'));
        const box = document.getElementById('ktRenderError');
        const txt = box ? box.textContent : '';
        const bad = typeof api.badRecords === 'function'
          ? api.badRecords({ students: [{ id: 'S-BAD-1' }], meetings: [{ id: 'M-BAD-1', date: 'nope' }], attendance: [{ id: 'A-BAD-1' }] })
          : [];
        return { api: true, visible: !!box, role: box ? box.getAttribute('role') : '', txt, bad };
      });
      if (!res.api) return { ok: false, detail: 'window.KTDiag is missing' };
      const msg = res.visible && res.role === 'alert' && res.txt.includes('اختبار') && res.txt.includes('boom-test');
      const bad = (res.bad || []).some(b => b.includes('S-BAD-1')) && (res.bad || []).some(b => b.includes('M-BAD-1'));
      return { ok: msg && bad, detail: JSON.stringify({ visible: res.visible, role: res.role, txt: (res.txt || '').slice(0, 110), bad: res.bad }) };
    });

    /* I32 runs after I31 on purpose: it injects bad records and expects NO banner. */
    await step('I32', 'one bad record does not break any screen', async p => {
      /* الشاشات بقت بتتحمّل وقت الحاجة: الفحص ده بيلمس موديول، فلازم يتأكد إنه موجود */
      await loadAllViews(p);
      const res = await p.evaluate(() => {
        const x = document.getElementById('ktRenderErrorX'); if (x) x.click();
        const st = window.KTData && window.KTData.state;
        if (!st || !window.KTDiag) return { ok: false, detail: 'no state/KTDiag' };
        const bad = [
          { id: 'BAD-1', name: 12345, grade: null, active: true },
          { id: 'BAD-2', name: null, grade: 'x', active: true },
          { id: 'BAD-3', name: { first: 'x' }, grade: 3, active: true },
          { id: 'BAD-4', name: '   ', grade: 'x', active: true },
        ];
        const start = st.students.length;
        bad.forEach(b => st.students.push(b));
        const report = {};
        for (const v of window.KTDiag.views().filter(v => v !== 'settings')) {
          try { window.KTDiag.go(v); } catch (e) { report[v] = 'threw: ' + e.message; continue; }
          const el = document.getElementById(v + 'View');
          report[v] = el ? (el.textContent || '').trim().length : -1;
        }
        const banner = !!document.getElementById('ktRenderError');
        const placeholder = (document.body.textContent || '').indexOf('بدون اسم') >= 0;
        st.students.length = start;
        window.KTDiag.go('dashboard');
        window.KTDiag.refresh();
        return { report, banner, placeholder };
      });
      const badViews = Object.entries(res.report || {}).filter(([, n]) => typeof n !== 'number' || n < 20);
      return { ok: !res.banner && badViews.length === 0 && res.placeholder === true, detail: JSON.stringify({ bad: badViews, banner: res.banner, placeholder: res.placeholder }) };
    });

    /* I74: the outreach page is opened for the first time and every tab must work.
       The regression it pins: the router calls refresh(), and refresh() used to return
       silently before initialising, so the tabs were dead and the member list empty. */
    await step('I74', 'the outreach page initialises on first open: four tabs and a member list', async p => {
      await p.evaluate(() => { try { location.hash = '#view=outreach'; } catch (_) { } });
      await p.reload({ waitUntil: 'domcontentloaded' }).catch(() => { });
      /* أول فتح حقيقي: الشاشة بتتفتح من مسار التطبيق نفسه (نفس اللي بيحصل لما المستخدم
         يدوس «التواصل والافتقاد»)، والملفات بتيجي معاها. من غير ما نفترض إن التطبيق
         خلص فتح بالكامل — الفحص ده عن الشاشة، مش عن الإقلاع. */
      await p.evaluate(async () => { try { await window.KTLoad.need('outreach'); } catch (_) { } window.go('outreach'); });
      await p.waitForFunction(() => !!document.querySelector('#outTabs .tab.active'), null, { timeout: 20000 }).catch(() => { });
      const res = await p.evaluate(() => {
        try { window.KTDiag && window.KTDiag.go('outreach'); } catch (_) { }
        const tabs = [...document.querySelectorAll('#outTabs .tab')];
        const pane = t => document.getElementById(t === 'send' ? 'outSendPane' : t === 'birthdays' ? 'outBirthdayPane' : t === 'rounds' ? 'outRoundsPane' : 'outHistoryPane');
        const out = { tabs: tabs.map(t => t.dataset.otab), panes: {}, list: document.querySelectorAll('#outList input').length };
        for (const t of tabs) {
          t.click();
          const mine = pane(t.dataset.otab);
          const others = tabs.filter(x => x !== t).map(x => pane(x.dataset.otab));
          out.panes[t.dataset.otab] = !!mine && !mine.hidden && others.every(o => !o || o.hidden);
        }
        const active = document.querySelector('#outTabs .tab.active');
        out.active = active ? active.dataset.otab : '';
        return out;
      });
      const bad = Object.entries(res.panes || {}).filter(([, v]) => !v).map(([k]) => k);
      return { ok: (res.tabs || []).length === 4 && bad.length === 0 && res.active === 'rounds', detail: JSON.stringify(res) };
    });

    /* I78: the cards dialog searches by name, and the selection lives outside the rendered
       rows — filtering or searching must not wipe what was already picked. */
    await step('I78', 'the cards dialog searches by name and keeps the selection across filters', async p => {
      /* الشاشات بقت بتتحمّل وقت الحاجة: الفحص ده بيلمس موديول، فلازم يتأكد إنه موجود */
      await loadAllViews(p);
      const res = await p.evaluate(async () => {
        const st = window.KTData.state;
        const seed = [
          { id: 'S-QC1', name: 'أنطونيوس البحري', grade: 'أولى ثانوي', active: true },
          { id: 'S-QC2', name: 'مريم صادق', grade: 'أولى ثانوي', active: true },
          { id: 'S-QC3', name: 'بيتر جرجس', grade: 'تانية ثانوي', active: true },
          { id: 'S-QC4', name: 'مارينا فؤاد', grade: 'تالتة ثانوي', active: true },
        ];
        st.students.push(...seed);
        if (window.KTRole && KTRole.set) KTRole.set({ role: 'admin', name: 'أمين الخدمة', servantId: '' });
        window.KTQR.openCards();
        await new Promise(r => setTimeout(r, 300));
        const d = document.getElementById('qrCardsDialog');
        if (!d) return { error: 'no dialog' };
        const rows = () => [...document.querySelectorAll('#qcList .qc-row input')];
        const txt = () => document.getElementById('qcCount').textContent;
        const pickedCount = () => rows().filter(r => r.checked).length;
        /* الاختيار الكلي من سطر العدّ، مش من الصفوف المعروضة */
        const total = () => Number((txt().match(/^(\d+)/) || [])[1] || 0);
        const out = { steps: [] };
        out.start = { shown: rows().length, picked: pickedCount(), count: txt() };
        const first = rows().find(r => r.value === 'S-QC2');
        first.checked = false; first.dispatchEvent(new Event('change', { bubbles: true }));
        out.steps.push({ step: 'uncheck one', picked: pickedCount(), count: txt() });
        const grade = document.getElementById('qcGrade');
        grade.value = 'تانية ثانوي'; grade.dispatchEvent(new Event('change'));
        await new Promise(r => setTimeout(r, 150));
        out.steps.push({ step: 'grade filter', shown: rows().length, picked: total(), count: txt() });
        const search = document.getElementById('qcSearch');
        grade.value = ''; grade.dispatchEvent(new Event('change'));
        if (search) { search.value = 'مارينا'; search.dispatchEvent(new Event('input')); }
        await new Promise(r => setTimeout(r, 150));
        out.steps.push({ step: 'search', shown: rows().length, names: rows().map(r => r.parentElement.querySelector('span').textContent), picked: total(), count: txt() });
        if (search) { search.value = ''; search.dispatchEvent(new Event('input')); }
        grade.value = ''; grade.dispatchEvent(new Event('change'));
        await new Promise(r => setTimeout(r, 150));
        const back = rows().find(r => r.value === 'S-QC2');
        out.afterReset = { shown: rows().length, picked: pickedCount(), count: txt(), uncheckedSurvived: !!back && !back.checked };
        grade.value = 'أولى ثانوي'; grade.dispatchEvent(new Event('change'));
        await new Promise(r => setTimeout(r, 120));
        const all = document.getElementById('qcAll');
        all.checked = false; all.dispatchEvent(new Event('change', { bubbles: true }));
        out.bulkOff = { picked: total(), count: txt() };
        grade.value = ''; grade.dispatchEvent(new Event('change'));
        await new Promise(r => setTimeout(r, 120));
        out.afterBulkReset = { shown: rows().length, picked: total(), count: txt(), unchecked1: !rows().find(r => r.value === 'S-QC1').checked, unchecked2: !rows().find(r => r.value === 'S-QC2').checked };
        d.close();
        st.students = st.students.filter(x => !seed.some(y => y.id === x.id));
        return out;
      });
      const st = res.steps || [];
      const survived = res.afterReset && res.afterReset.uncheckedSurvived === true;
      const keptAcrossFilter = st[1] && st[1].picked === 3;
      const searched = st[2] && st[2].names && st[2].names.length === 1 && st[2].names[0].includes('مارينا') && st[2].picked === 3;
      const bulkHonest = res.afterBulkReset && res.afterBulkReset.picked === 2 && res.afterBulkReset.unchecked1 && res.afterBulkReset.unchecked2;
      return { ok: survived && keptAcrossFilter && searched && bulkHonest, detail: JSON.stringify(res) };
    });

    /* I76: every screen shows its rows, not just its markup.
       I32 only asserts a view has 20 characters of text, which static markup satisfies — that is
       how the outreach page shipped with zero rows and dead tabs. This step seeds data, fires
       kt:ready (modules that mount on it, like the birthdays pane, stay blank without it), then
       requires each view's own list to hold rows. */
    await step('I76', 'the students list and the outreach member list draw rows, and the four outreach tabs open their own pane', async p => {
      const res = await p.evaluate(async () => {
        const st = window.KTData && window.KTData.state;
        if (!st) return { ok: false, detail: 'no state' };
        const student = { id: 'S-ROWS-1', name: 'مخدوم صفوف', grade: 'أولى ثانوي', active: true, birthDate: '2009-05-01', whatsappNumber: '01000000000' };
        st.students.push(student);
        if (!(st.servants || []).length) st.servants = [{ id: 'V-ROWS-1', name: 'خادم صفوف', active: true }];
        try { window.dispatchEvent(new CustomEvent('kt:ready', { detail: {} })); } catch (_) { }
        await new Promise(r => setTimeout(r, 400));
        /* الصفوف اللي بيعرضها كل مخزن: المخدومون في .sd-card، وقائمة الإرسال في .out-row.
           الاتنين بيرسموا من نفس المخزن اللي إحنا بنحقن فيه. */
        const sel = { students: '#studentsList .sd-card', outreach: '#outList .out-row' };
        const out = {};
        for (const [view, s2] of Object.entries(sel)) {
          try { window.KTDiag.go(view); } catch (_) { }
          if (view === 'outreach') {
            /* فلاتر الصفحة الافتراضية بتخفي اللي ملوش رقم واتساب صالح: نوسّعها قبل العدّ */
            for (const [id, val] of [['outStatus', 'all'], ['outGrade', ''], ['outEdu', ''], ['outWa', ''], ['outSent', '']]) {
              const el = document.getElementById(id); if (el) { el.value = val; el.dispatchEvent(new Event('change', { bubbles: true })); }
            }
          }
          await new Promise(r => setTimeout(r, 600));
          out[view] = document.querySelectorAll(s2).length;
        }
        /* the outreach tabs again, now with a member in state */
        window.KTDiag.go('outreach');
        await new Promise(r => setTimeout(r, 400));
        const tabs = [...document.querySelectorAll('#outTabs .tab')];
        out.tabs = {};
        for (const t of tabs) {
          t.click();
          const pane = document.getElementById(t.dataset.otab === 'send' ? 'outSendPane' : t.dataset.otab === 'birthdays' ? 'outBirthdayPane' : t.dataset.otab === 'rounds' ? 'outRoundsPane' : 'outHistoryPane');
          out.tabs[t.dataset.otab] = !!pane && !pane.hidden;
        }
        st.students.pop();
        window.KTDiag.go('dashboard'); window.KTDiag.refresh();
        return out;
      });
      const bad = Object.entries(res).filter(([k, v]) => k !== 'tabs' && !(typeof v === 'number' && v > 0)).map(([k, v]) => k + '=' + v);
      const deadTabs = Object.entries(res.tabs || {}).filter(([, v]) => !v).map(([k]) => k);
      return { ok: bad.length === 0 && deadTabs.length === 0, detail: JSON.stringify(res) };
    });

    /* I17 across a deferred render: attendance is only rendered when it is opened,
       so its unsaved marks have to survive being deferred. */
    await step('I17', 'attendance keeps its unsaved marks when the screen is deferred', async p => {
      const res = await p.evaluate(() => {
        const st = window.KTData && window.KTData.state;
        const A = window.KTAttendance;
        if (!st || !A) return { ok: false, detail: 'no state/KTAttendance' };
        const g = document.getElementById('attendanceGrade');
        const grade = (document.getElementById('attendanceGrade') || {}).value || 'أولى ثانوي';
        st.students.push({ id: 'S-T1', name: 'طالب اختبار', grade: grade, active: true, education: '' });
        if (window.KTRole && KTRole.set) KTRole.set({ role: 'admin', name: 'أمين الخدمة', servantId: '' });
        const me = window.KTRole && KTRole.servantId ? KTRole.servantId() : '';
        st.meetings.push({ id: 'M-T1', date: '2026-12-18', type: 'weekly', grade: grade, status: 'open', name: 'اجتماع اختبار', classAssignments: [{ grade: grade, servantId: me }], segments: [] });
        window.KTDiag.go('attendance');
        A.setMeeting('M-T1');
        A.refresh();
        const row = document.querySelector('#attendanceRoster [data-sid="S-T1"]');
        if (!row) {
          const box = document.getElementById('attendanceRoster');
          const sel = document.getElementById('attendanceGrade');
          const msel = document.getElementById('attendanceMeeting');
          return { ok: false, detail: 'not in roster: ' + JSON.stringify({ box: box ? (box.textContent || '').slice(0, 90) : null, grade: sel ? sel.value : null, meetingSel: msel ? msel.value : null, cur: A.currentMeetingId() }) };
        }
        const btn = row.querySelector('[data-st="present"]');
        if (!btn) return { ok: false, detail: 'no status button in the row' };
        btn.click();
        const marked = A.pendingCount();
        /* now defer it: mark it dirty again (what a data change does) and re-enter the screen */
        window.KTDiag.go('dashboard');
        window.KTDiag.markAllDirty();
        const deferred = window.KTDiag.dirty().indexOf('attendance') >= 0;
        window.KTDiag.go('attendance');
        const after = A.pendingCount();
        const badge = document.getElementById('dirtyBadge');
        return {
          ok: marked > 0 && after === marked && deferred && !!(badge && !badge.hidden),
          detail: JSON.stringify({ marked, after, deferred, badge: badge ? !badge.hidden : null, badgeText: badge ? badge.textContent : '' }),
        };
      });
      return res;
    });

    /* I49 in a real DOM: the attendance grade filter follows the servant's scope
       in the current meeting (REQ-001). Runs the real renderGradeFilter through
       the real screen: role via KTRole.set, meeting switches via the select. */
    const reqSetup = async p => p.evaluate(() => {
      const st = window.KTData.state, A = window.KTAttendance;
      A.discardPending();
      const add = (id, grade) => { if (!st.students.some(s => s.id === id)) st.students.push({ id, name: 'طالب ' + id, grade, active: true, education: '' }); };
      add('S-REQ-1A', 'أولى ثانوي'); add('S-REQ-2A', 'تانية ثانوي'); add('S-REQ-2B', 'تانية ثانوي'); add('S-REQ-3A', 'تالتة ثانوي');
      const meet = (id, type, grade, mine) => {
        if (st.meetings.some(m => m.id === id)) return;
        const others = ['أولى ثانوي', 'تانية ثانوي', 'تالتة ثانوي'].filter(g => !mine.includes(g))
          .map(g => ({ grade: g, servantId: 'SV-OTHER' }));
        st.meetings.push({
          id, date: '2026-12-18', type, grade, status: 'open', lifecycle: 'in_progress',
          name: 'اجتماع ' + id, segments: [],
          classAssignments: mine.map(g => ({ grade: g, servantId: 'SV-REQ' })).concat(others),
        });
      };
      meet('M-REQ-1', 'weekly', '', ['تانية ثانوي']);
      meet('M-REQ-2', 'weekly', '', ['أولى ثانوي', 'تالتة ثانوي']);
      meet('M-REQ-3', 'manual', 'تانية ثانوي', ['أولى ثانوي']);
      window.KTRole.set({ role: 'servant', name: 'خادم اختبار', servantId: 'SV-REQ' });
      window.KTDiag.go('attendance');
    });
    const reqSwitch = async (p, id) => p.evaluate(async mid => {
      const sel = document.getElementById('meetingSelect');
      window.KTAttendance.render();
      sel.value = mid;
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      await new Promise(r => setTimeout(r, 50));
      const gs = document.getElementById('attendanceGrade');
      const field = document.getElementById('attendanceGradeField');
      return {
        meeting: window.KTAttendance.currentMeetingId(),
        value: gs.value,
        options: [...gs.options].map(o => o.value),
        fieldHidden: !!(field && field.hidden),
        fieldVisible: !!(field && field.getBoundingClientRect().height > 0),
        title: (document.getElementById('attendanceListTitle') || {}).textContent || '',
        roster: [...document.querySelectorAll('#attendanceRoster [data-sid]')].map(el => el.dataset.sid),
      };
    }, id);

    await step('I49', 'servant with one class: no grade filter, screen opens on his class', async p => {
      await reqSetup(p);
      const r = await reqSwitch(p, 'M-REQ-1');
      return {
        ok: r.meeting === 'M-REQ-1' && r.fieldHidden && !r.fieldVisible
          && JSON.stringify(r.options) === JSON.stringify(['تانية ثانوي']) && r.value === 'تانية ثانوي'
          && r.title.includes('تانية ثانوي')
          && r.roster.includes('S-REQ-2A') && !r.roster.includes('S-REQ-1A') && !r.roster.includes('S-REQ-3A'),
        detail: JSON.stringify(r),
      };
    });

    await step('I49', 'servant with two classes: only his classes, no all-grades option', async p => {
      const r = await reqSwitch(p, 'M-REQ-2');
      return {
        ok: r.meeting === 'M-REQ-2' && !r.fieldHidden && r.fieldVisible
          && JSON.stringify(r.options) === JSON.stringify(['أولى ثانوي', 'تالتة ثانوي'])
          && !r.options.includes('') && !r.options.includes('تانية ثانوي')
          && r.value === 'أولى ثانوي' && r.roster.includes('S-REQ-1A') && !r.roster.includes('S-REQ-2A'),
        detail: JSON.stringify(r),
      };
    });

    await step('I49', 'filter never stands on an unassigned class after switching meetings', async p => {
      /* M-REQ-3 is a manual meeting whose own grade is تانية, which is NOT
         assigned to this servant; switchMeeting presets the select to the
         meeting grade, and renderGradeFilter must pull it back to his class. */
      const r = await reqSwitch(p, 'M-REQ-3');
      return {
        ok: r.meeting === 'M-REQ-3' && r.value === 'أولى ثانوي'
          && JSON.stringify(r.options) === JSON.stringify(['أولى ثانوي']) && r.fieldHidden
          && r.roster.includes('S-REQ-1A') && !r.roster.includes('S-REQ-2A'),
        detail: JSON.stringify(r),
      };
    });

    await step('I49', 'attendance complete is counted on the servant scope on screen', async p => {
      const r = await p.evaluate(async () => {
        const st = window.KTData.state, A = window.KTAttendance;
        const sel = document.getElementById('meetingSelect');
        A.render(); sel.value = 'M-REQ-1';
        sel.dispatchEvent(new Event('change', { bubbles: true }));
        await new Promise(res => setTimeout(res, 50));
        const m = st.meetings.find(x => x.id === 'M-REQ-1');
        st.students.filter(s => s.grade === 'تانية ثانوي' && s.active !== false).forEach(s => {
          if (!st.attendance.some(a => a.meetingId === m.id && a.studentId === s.id))
            st.attendance.push({ id: 'A-REQ-' + s.id, meetingId: m.id, studentId: s.id, status: 'present' });
        });
        A.refresh();
        const card = window.KTMeetingsUI.cardHtml(m);
        const global = window.KTMeeting.attendanceStats(m, st);
        const summary = (document.getElementById('attSummary') || {}).textContent || '';
        window.KTRole.set({ role: 'admin', name: 'أمين الخدمة', servantId: '' });
        return { card, globalComplete: global.complete, globalExpected: global.expected, summary };
      });
      return {
        ok: /الحضور: \d+\/\d+ مكتمل/.test(r.card) && r.globalComplete === false,
        detail: JSON.stringify({ chip: (r.card.match(/الحضور: [^<]*/) || [])[0], globalComplete: r.globalComplete, globalExpected: r.globalExpected }),
      };
    });

    /* I53 in a real DOM: servant export/photo block, scoped-complete wording,
       and select-my-classes staying inside the assigned scope. */
    await step('I53', 'servant sees no export buttons and guardExport refuses; admin keeps both', async p => {
      /* الشاشات بقت بتتحمّل وقت الحاجة: الفحص ده بيلمس موديول، فلازم يتأكد إنه موجود */
      await loadAllViews(p);
      await reqSetup(p);
      const r = await p.evaluate(async () => {
        const disp = id => { const e = document.getElementById(id); return e ? getComputedStyle(e).display : 'missing'; };
        window.KTRole.set({ role: 'servant', name: 'خادم اختبار', servantId: 'SV-REQ' });
        const servant = {
          xlsx: disp('exportStudentsXlsxBtn'), csv: disp('exportCsvBtn'), cards: disp('qrCardsBtn'),
          people: disp('dataHubPeopleGroup'), guard: window.KTRole.guardExport(), can: window.KTRole.canExport(),
        };
        window.KTDrive.render();
        servant.driveCardEmpty = document.getElementById('driveCard').innerHTML === '';
        servant.driveShare = await window.KTDrive.share();
        window.KTRole.set({ role: 'admin', name: 'أمين الخدمة', servantId: '' });
        window.KTDrive.render();
        const admin = {
          xlsx: disp('exportStudentsXlsxBtn'), csv: disp('exportCsvBtn'), cards: disp('qrCardsBtn'),
          guard: window.KTRole.guardExport(), can: window.KTRole.canExport(),
          driveCardEmpty: document.getElementById('driveCard').innerHTML === '',
        };
        return { servant, admin };
      });
      return {
        ok: r.servant.xlsx === 'none' && r.servant.csv === 'none' && r.servant.cards === 'none'
          && r.servant.people === 'none' && r.servant.guard === false && r.servant.can === false
          && r.servant.driveCardEmpty === true && r.servant.driveShare && r.servant.driveShare.forbidden === true
          && r.admin.xlsx !== 'none' && r.admin.csv !== 'none' && r.admin.cards !== 'none'
          && r.admin.guard === true && r.admin.can === true && r.admin.driveCardEmpty === false,
        detail: JSON.stringify(r),
      };
    });

    await step('I53', 'photo delete button is absent for servant, present for admin', async p => {
      const r = await p.evaluate(async () => {
        const st = window.KTData.state;
        const s = st.students.find(x => x.id === 'S-REQ-1A');
        s.photo = 'data:image/png;base64,iVBORw0KGgo=';
        window.KTRole.set({ role: 'servant', name: 'خادم اختبار', servantId: 'SV-REQ' });
        window.KTQR.openProfile('S-REQ-1A');
        await new Promise(res => setTimeout(res, 50));
        const servant = {
          del: !!document.getElementById('qpPhotoDel'),
          card: (() => { const e = document.getElementById('qpCard'); return e ? getComputedStyle(e).display : 'missing'; })(),
        };
        window.KTRole.set({ role: 'admin', name: 'أمين الخدمة', servantId: '' });
        window.KTQR.openProfile('S-REQ-1A');
        await new Promise(res => setTimeout(res, 50));
        const admin = { del: !!document.getElementById('qpPhotoDel') };
        const dlg = document.querySelector('dialog[open]');
        if (dlg) dlg.close();
        delete s.photo;
        return { servant, admin };
      });
      return {
        ok: r.servant.del === false && r.servant.card === 'none' && r.admin.del === true,
        detail: JSON.stringify(r),
      };
    });

    await step('I53', 'select-my-classes selects exactly the assigned classes, nothing outside', async p => {
      const r = await p.evaluate(async () => {
        const st = window.KTData.state, A = window.KTAttendance;
        window.KTRole.set({ role: 'servant', name: 'خادم اختبار', servantId: 'SV-REQ' });
        window.KTDiag.go('attendance');
        const sel = document.getElementById('meetingSelect');
        A.render(); sel.value = 'M-REQ-2';
        sel.dispatchEvent(new Event('change', { bubbles: true }));
        await new Promise(res => setTimeout(res, 50));
        const btn = document.getElementById('attSelectMyClasses');
        const btnVisible = !!btn && !btn.hidden && btn.getBoundingClientRect().height > 0;
        btn.click();
        await new Promise(res => setTimeout(res, 50));
        const m = st.meetings.find(x => x.id === 'M-REQ-2');
        const savedIds = new Set(st.attendance.filter(a => a.meetingId === m.id).map(a => a.studentId));
        const expected = st.students.filter(s => window.KTRole.canSee(m, s)
          && (s.active !== false || savedIds.has(s.id))).length;
        const countText = (document.getElementById('attSelectedCount') || {}).textContent || '';
        const count = parseInt(countText, 10) || 0;
        /* switch the visible class: the other assigned class must still be selected */
        const gs = document.getElementById('attendanceGrade');
        gs.value = 'تالتة ثانوي';
        gs.dispatchEvent(new Event('change', { bubbles: true }));
        await new Promise(res => setTimeout(res, 50));
        const row3 = document.querySelector('#attendanceRoster [data-sid="S-REQ-3A"] [data-sel]');
        const countAfter = parseInt((document.getElementById('attSelectedCount') || {}).textContent, 10) || 0;
        return { btnVisible, expected, count, countAfter, row3Checked: !!(row3 && row3.checked) };
      });
      return {
        ok: r.btnVisible && r.expected >= 2 && r.count === r.expected
          && r.countAfter === r.expected && r.row3Checked,
        detail: JSON.stringify(r),
      };
    });

    await step('I53', 'select-my-classes hidden for one class, no assignment, and admin', async p => {
      const r = await p.evaluate(async () => {
        const st = window.KTData.state, A = window.KTAttendance;
        if (!st.meetings.some(m => m.id === 'M-REQ-0')) {
          st.meetings.push({
            id: 'M-REQ-0', date: '2026-12-18', type: 'weekly', grade: '', status: 'open',
            lifecycle: 'in_progress', name: 'اجتماع M-REQ-0', segments: [],
            classAssignments: ['أولى ثانوي', 'تانية ثانوي', 'تالتة ثانوي']
              .map(g => ({ grade: g, servantId: 'SV-OTHER' })),
          });
        }
        const btnHiddenIn = async (role, mid) => {
          window.KTRole.set(role);
          window.KTDiag.go('attendance');
          const sel = document.getElementById('meetingSelect');
          A.render(); sel.value = mid;
          sel.dispatchEvent(new Event('change', { bubbles: true }));
          await new Promise(res => setTimeout(res, 50));
          const btn = document.getElementById('attSelectMyClasses');
          return !!btn && btn.hidden;
        };
        const servant = { role: 'servant', name: 'خادم اختبار', servantId: 'SV-REQ' };
        return {
          oneClass: await btnHiddenIn(servant, 'M-REQ-1'),
          unassigned: await btnHiddenIn(servant, 'M-REQ-0'),
          admin: await btnHiddenIn({ role: 'admin', name: 'أمين الخدمة', servantId: '' }, 'M-REQ-2'),
        };
      });
      return { ok: r.oneClass && r.unassigned && r.admin, detail: JSON.stringify(r) };
    });

    await step('I53', 'scope-complete sentence shows for servant only, and only when his scope is complete', async p => {
      const r = await p.evaluate(async () => {
        const st = window.KTData.state, A = window.KTAttendance;
        window.KTRole.set({ role: 'servant', name: 'خادم اختبار', servantId: 'SV-REQ' });
        window.KTDiag.go('attendance');
        const sel = document.getElementById('meetingSelect');
        A.render(); sel.value = 'M-REQ-2';
        sel.dispatchEvent(new Event('change', { bubbles: true }));
        await new Promise(res => setTimeout(res, 50));
        const m = st.meetings.find(x => x.id === 'M-REQ-2');
        /* incomplete scope: drop one in-scope record, note must stay hidden */
        st.attendance = st.attendance.filter(a => !(a.meetingId === m.id && a.studentId === 'S-REQ-1A'));
        A.refresh();
        const note = document.getElementById('attScopeNote');
        const incompleteHidden = !!note && note.hidden;
        /* complete his two classes; تانية stays unrecorded in this meeting */
        st.students.filter(s => window.KTRole.canSee(m, s) && s.active !== false).forEach(s => {
          if (!st.attendance.some(a => a.meetingId === m.id && a.studentId === s.id))
            st.attendance.push({ id: 'A-I53-' + s.id, meetingId: m.id, studentId: s.id, status: 'present' });
        });
        A.refresh();
        const servantNote = { hidden: note.hidden, text: note.textContent || '' };
        const card = window.KTMeetingsUI.cardHtml(m);
        window.KTRole.set({ role: 'admin', name: 'أمين الخدمة', servantId: '' });
        A.refresh();
        const adminHidden = note.hidden;
        return { incompleteHidden, servantNote, adminHidden, chip: (card.match(/الحضور: [^<]*/) || [])[0] || '' };
      });
      return {
        ok: r.incompleteHidden && !r.servantNote.hidden
          && r.servantNote.text.includes('مش إغلاق الاجتماع كله')
          && r.servantNote.text.includes('حضور فصولك مكتمل')
          && r.adminHidden && r.chip.includes('مكتمل (نطاقك)'),
        detail: JSON.stringify(r),
      };
    });

    /* I11-hang: when a dependency hangs instead of failing, the user must still get a message.
       Nothing in the boot path is allowed to leave an indefinite blank screen. */
    await step('I11', 'a hanging dependency still ends in a visible error, never a blank screen', async () => {
      const hctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'ar-EG', timezoneId: 'Africa/Cairo' });
      /* never answer any Supabase call: this is a stall, not a failure */
      await hctx.route('**/*.supabase.co/**', () => {});
      const hp = await hctx.newPage();
      let out = { ok: false, detail: '' };
      try {
        await hp.goto(base + '/', { waitUntil: 'domcontentloaded', timeout: 30000 });
        const t0 = Date.now();
        /* A visible login gate IS a usable screen: the watchdog must not cover it
           (2.6.45 — it used to paint «النت قطع» over the login form while the
           servant was typing). The check passes on the gate, on the recovery
           panel, or on an error overlay — and still fails on a blank screen. */
        const seen = await hp.waitForFunction(() => {
          const rec = document.getElementById('__ktRecover');
          const ov = document.getElementById('bootOverlay');
          const msg = document.getElementById('bootMsg');
          const em = document.getElementById('cgEmail');
          const gate = em && em.getBoundingClientRect().height > 0 && em.getBoundingClientRect().width > 0;
          const overlayError = ov && !ov.hidden && msg && /تعذر|مفيش|وقت أطول|مش قادر/i.test(msg.textContent || '');
          const panel = rec && (rec.textContent || '').length > 20;
          if (panel || overlayError || gate) {
            return {
              panel: !!panel, overlayError: !!overlayError, gate: !!gate,
              text: ((panel ? rec.textContent : (overlayError ? msg.textContent : 'login-gate')) || '').slice(0, 80),
            };
          }
          return false;
        }, null, { timeout: 16000 }).catch(() => null);
        const value = seen ? await seen.jsonValue() : null;
        const ms = Date.now() - t0;
        out = { ok: !!value && ms < 16000, detail: JSON.stringify({ ms, value }) };
      } finally { try { await hctx.close(); } catch (_) { } }
      return out;
    });

    /* I176/I176b: تحميل بارد والشبكة قاطعة من المتصفح نفسه.
       اللي بيتقاس مش إن التطبيق بيفتح، لكن إنه بيقول الحقيقة عن السبب: كل سبب ليه جملته،
       وممنوع سبب يلبس جملة سبب تاني. الشكل القديم كان بيقبل أي جملة من قايمة، وده بيمرّر
       «السيرفر رفض» على شبكة قاطعة — نفس الغلطة اللي بنصلحها بشكل تاني. */
    const OTHER_REASONS = /انتهت الجلسة|محتاج تسجيل دخول|السيرفر رفض/;
    const coldStartNoSession = async () => {
      const cctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'ar-EG', timezoneId: 'Africa/Cairo' });
      await cctx.route('**/*.supabase.co/**', route => route.abort());
      await cctx.route('**/supabase.co/**', route => route.abort());
      const cp = await cctx.newPage();
      try {
        /* تحميل أونلاين مرة واحدة عشان القشرة تتخزن */
        await cp.goto(base + '/', { waitUntil: 'load', timeout: 30000 });
        await cp.evaluate(() => navigator.serviceWorker.ready.then(r => !!r.active));
        await cp.waitForTimeout(600);
        /* تعديلين على الجهاز، مستنيين */
        await cp.evaluate(() => localStorage.setItem('kt-pending-writes-v1', JSON.stringify({
          at: new Date().toISOString(), seq: 2, ops: [
            { n: 'students', k: 'put', id: 'S-Q1', rec: { id: 'S-Q1', name: 'مستني واحد', grade: 'أولى ثانوي', active: true }, seq: 1 },
            { n: 'students', k: 'put', id: 'S-Q2', rec: { id: 'S-Q2', name: 'مستني اتنين', grade: 'أولى ثانوي', active: true }, seq: 2 },
          ],
        })));
        const readBar = () => cp.evaluate(() => {
          const body = (document.body ? document.body.innerText : '') || '';
          const bar = document.getElementById('saveState') || {};
          const txt = (bar.textContent || '').replace(/\s+/g, ' ').trim();
          return {
            shell: !!document.getElementById('dashboardView'),
            hidden: !!bar.hidden,
            bar: txt.slice(0, 160),
            retry: !!document.getElementById('ssRetry'),
            claimsSaved: /تم الحفظ|اترفع|محفوظ على السيرفر|تم الرفع/.test(body),
          };
        });
        /* التحميل البارد والشبكة قاطعة */
        await cctx.setOffline(true);
        await cp.goto(base + '/', { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => { });
        await cp.waitForTimeout(2500);
        const offline = await readBar();
        /* والشبكة ترجع: كل نداءات Supabase لسه مقطوعة، والجهاز ده ملهوش جلسة أصلًا،
           فالسبب الصح هو «محتاج تسجيل دخول» — مش «مستني النت» ومش «انتهت الجلسة». */
        await cctx.setOffline(false);
        await cp.waitForTimeout(2500);
        const after = await readBar();
        return { offline, after };
      } finally { try { await cctx.close(); } catch (_) { } }
    };

    await step('I176', 'a cold start with the network failing says the network is the reason, and claims no save', async () => {
      const { offline } = await coldStartNoSession();
      const isNetwork = /مستني النت/.test(offline.bar);
      const wrongReason = OTHER_REASONS.test(offline.bar);
      return { ok: offline.shell && !offline.hidden && isNetwork && !wrongReason && /\b2\b|٢/.test(offline.bar) && offline.retry && !offline.claimsSaved,
        detail: JSON.stringify({ offline, isNetwork, wrongReason }) };
    });

    await step('I176b', 'a device with no session says it needs a sign-in, not the network and not an ended session', async () => {
      const { after } = await coldStartNoSession();
      const needsSignIn = /محتاج تسجيل دخول/.test(after.bar);
      const wrongReason = /مستني النت|انتهت الجلسة|السيرفر رفض/.test(after.bar);
      return { ok: !after.hidden && needsSignIn && !wrongReason && /\b2\b|٢/.test(after.bar) && !after.claimsSaved,
        detail: JSON.stringify({ after, needsSignIn, wrongReason }) };
    });

    /* I243-I247 (FIX-048): the real set of ways the session can be unusable offline.
       KTDB.session() swallows every getSession error and returns null, so the hang path is
       only one of them; the fast silent null and the aged token are the others. */
    await step('I243', 'offline cold open, the session call hangs: opens on the saved copy', async () => {
      const r = await coldOpenCase(browser, base, { session: 'hang' });
      return { ok: r.cached > 0 && r.seed.ok && !r.seen.gate && r.seen.offline && r.seen.rows > 0 && r.seen.fromSnapshot && !r.seen.deadEnd && r.seen.bootHidden !== false, detail: JSON.stringify(r) };
    });
    await step('I244', 'offline cold open, the session call returns null fast: opens on the saved copy', async () => {
      const r = await coldOpenCase(browser, base, { session: 'null' });
      return { ok: r.cached > 0 && r.seed.ok && !r.seen.gate && r.seen.offline && r.seen.rows > 0 && r.seen.fromSnapshot && !r.seen.deadEnd && r.seen.bootHidden !== false, detail: JSON.stringify(r) };
    });
    await step('I245', 'offline cold open with an aged token: opens on the saved copy', async () => {
      const r = await coldOpenCase(browser, base, { session: 'expired' });
      return { ok: r.cached > 0 && r.seed.ok && !r.seen.gate && r.seen.offline && r.seen.rows > 0 && r.seen.fromSnapshot && !r.seen.deadEnd && r.seen.bootHidden !== false, detail: JSON.stringify(r) };
    });
    await step('I246', 'offline cold open with no cached profile file: the role comes from the snapshot', async () => {
      const r = await coldOpenCase(browser, base, { session: 'hang', cacheFile: false });
      return { ok: r.cached > 0 && r.seed.ok && !r.seen.gate && r.seen.offline && r.seen.rows > 0 && r.seen.fromSnapshot && !r.seen.deadEnd && r.seen.bootHidden !== false, detail: JSON.stringify(r) };
    });
    await step('I247', 'offline cold open with no stored identity at all still asks for a connection, not a login', async () => {
      const r = await coldOpenCase(browser, base, { session: 'hang', identity: false, snap: false });
      const said = r.seen.gate && /\u0645\u0641\u064a\u0634 \u0627\u062a\u0635\u0627\u0644/.test(r.seen.gateText) && !/\u0643\u0644\u0645\u0629 \u0627\u0644\u0633\u0631/.test(r.seen.gateText);
      return { ok: r.cached > 0 && r.seen.gate && said && r.seen.rows === 0, detail: JSON.stringify(r) };
    });

    /* I450/I451: a screen that was never downloaded says so, on both silent paths of 2.11.62.
       One boot serves both checks: each boot is a full app start and CI pays for it. */
    let offlineNoteRun = null;
    const offlineNote = () => (offlineNoteRun ||= offlineNoteCase(browser, base));
    await step('I450', 'the plans button on the dashboard tells the user the screen is not on this device', async () => {
      const r = await offlineNote();
      const said = /\u0644\u0633\u0647 \u0645\u0627 \u0646\u0632\u0644\u062a\u0634|\u062c\u0627\u0631\u064a \u062a\u062d\u0645\u064a\u0644/.test(r.planNote);
      return { ok: r.clicked && r.active === 'plansView' && said, detail: JSON.stringify(r) };
    });
    await step('I451', 'the dashboard cards that arrive late say so instead of silently staying empty', async () => {
      const r = await offlineNote();
      const said = /\u0644\u0633\u0647 \u0645\u0627 \u0646\u0632\u0644\u062a\u0634|\u062c\u0627\u0631\u064a \u062a\u062d\u0645\u064a\u0644/.test(r.dashNote);
      return { ok: said, detail: JSON.stringify(r) };
    });
    await step('I458', 'offline, the settings storage card says so at once instead of staying empty', async () => {
      const r = await offlineSettingsCase(browser, base);
      return { ok: r.said && r.ms > 0 && r.ms < 1500 && r.hasVersion, detail: JSON.stringify(r) };
    });

    /* I248 (FIX-049): a successful open must clear any error card painted before it. The session
       call here takes 12s, the boot watchdog paints at 7s, and the snapshot open finishes at ~13s.
       Before the fix the user saw «مفيش رد من السيرفر» over a working app — what happened on the
       deployed 2.9.9. */
    await step('I248', 'an open that finishes after the boot watchdog clears the error card it painted', async () => {
      const r = await coldOpenCase(browser, base, { session: 'slowhang', waitMs: 20000 });
      return {
        ok: r.cached > 0 && r.seed.ok && !r.seen.gate && r.seen.rows > 0 && r.seen.bootHidden === true && !r.seen.deadEnd,
        detail: JSON.stringify(r),
      };
    });

    await step('I38', 'the splash shows which version is running', async p => {
      const res = await p.evaluate(() => {
        const v = document.getElementById('bootVer');
        const m = document.querySelector('meta[name="kt-version"]');
        const want = m && m.getAttribute('content');
        const shown = v ? (v.textContent || '').trim() : '';
        const visible = !!v && v.getBoundingClientRect().height > 0;
        return { ok: !!want && shown === want && visible, detail: JSON.stringify({ shown, want, visible }) };
      });
      return res;
    });

    /* I44: the OS splash always resolves into a painted frame.
       Before 2.6.18 both of these held the splash forever: the navigation waited on a
       stalled network, and a render-blocking stylesheet missing from the cache was
       awaited with no timer, so the document parsed but could not paint. */
    await ctx.addInitScript(() => {
      window.__raf = 0; window.__rafT = 0;
      requestAnimationFrame(function (t) { window.__raf = 1; window.__rafT = Math.round(t); });
    });
    const stall = on => fetch(base + '/__stall/' + (on ? 'on' : 'off')).then(r => r.text());
    const frame = p => p.evaluate(() => ({
      raf: window.__raf || 0, rafT: window.__rafT || 0, rs: document.readyState,
      text: (document.body ? document.body.innerText : '').trim().slice(0, 40),
    })).catch(e => ({ err: String(e).slice(0, 70) }));

    await step('I44', 'a stalled network paints the cached shell, it does not hold the splash', async p => {
      await stall(false);
      await p.goto(base + '/', { waitUntil: 'load', timeout: 30000 });
      await p.evaluate(() => navigator.serviceWorker.ready.then(r => !!r.active));
      await p.waitForTimeout(800);
      await p.reload({ waitUntil: 'load', timeout: 30000 });
      const ctl = await p.evaluate(() => !!navigator.serviceWorker.controller);
      await stall(true);
      const t0 = Date.now();
      await p.reload({ waitUntil: 'commit', timeout: 30000 }).catch(() => { });
      const commitMs = Date.now() - t0;
      await p.waitForTimeout(4000);
      const st = await frame(p);
      await stall(false);
      return { ok: ctl && st.raf === 1 && st.rafT < 2000 && !!st.text, detail: JSON.stringify({ ctl, commitMs, ...st }) };
    });

    await step('I44', 'one stylesheet missing from the cache still paints on a stalled network', async p => {
      /* the sheet to delete comes from the page's own <link> list, not from a file name: the first
         version named './style.css', the split deleted that file, and the check went on deleting
         nothing while its detail said had:false. */
      const sheets = [...readFileSync(path.join(ROOT, 'index.html'), 'utf8').matchAll(/<link[^>]+rel="stylesheet"[^>]+href="([^"]+)"/g)].map(m => m[1]);
      const victim = './' + (sheets[0] || '');
      await p.reload({ waitUntil: 'load', timeout: 30000 }).catch(() => { });
      await p.waitForTimeout(1500);
      const del = await p.evaluate(async (victim) => {
        const ks = await caches.keys();
        const k = ks.find(x => x.startsWith('khedmet-thanawy-cloud-shell-'));
        if (!k) return { had: false, gone: false };
        const c = await caches.open(k);
        const had = !!(await c.match(victim));
        await c.delete(victim);
        return { had, gone: !(await c.match(victim)), victim };
      }, victim);
      await stall(true);
      p.reload({ waitUntil: 'commit', timeout: 30000 }).catch(() => { });
      await p.waitForTimeout(9000);
      const st = await frame(p);
      await stall(false);
      await p.reload({ waitUntil: 'load', timeout: 30000 }).catch(() => { });   /* refill the cache */
      return { ok: sheets.length > 0 && del.had && del.gone && st.raf === 1 && !!st.text, detail: JSON.stringify({ sheets: sheets.length, del, ...st }) };
    });

    /* I216: كارت المسودات في الإعدادات بيرسم فعلاً. العيب اللي كان: الدالة موجودة
       ومحدش بينادي عليها، فالمستخدم ما شافش مسوداته ولا قدر يمسحها من الإعدادات. */
    await step('I216', 'the drafts card draws in Settings with a real draft, and hides when there is none', async p => {
      await p.goto(base + '/', { waitUntil: 'domcontentloaded', timeout: 20000 });
      await p.waitForSelector('#dashboardView', { timeout: 15000 });
      const out = await p.evaluate(async () => {
        const wait = ms => new Promise(r => setTimeout(r, ms));
        window.KTData.setAccountScope('gate-account');
        window.KTDrafts.clearAll();
        window.KTSettings.render();
        await wait(80);
        const emptyHidden = !!(document.getElementById('draftsCard') || {}).hidden;
        window.KTDrafts.setNow('distribution', 'W-GATE', { segments: [{ id: 'G1' }] });
        window.KTSettings.render();
        await wait(120);
        const box = document.getElementById('draftsCard');
        const hidden = !!box.hidden;
        const text = (box.textContent || '').trim();
        const hasButton = !!document.getElementById('draftsClearAll');
        window.KTDrafts.clearAll();
        window.KTSettings.render();
        await wait(80);
        const afterClear = !!(document.getElementById('draftsCard') || {}).hidden;
        return { emptyHidden, hidden, text, hasButton, afterClear };
      });
      return {
        ok: out.emptyHidden === true && out.hidden === false && out.text.includes('مسودات محفوظة') && out.text.includes('W-GATE') && out.hasButton && out.afterClear === true,
        detail: JSON.stringify({ emptyHidden: out.emptyHidden, hidden: out.hidden, hasButton: out.hasButton, afterClear: out.afterClear, text: (out.text || '').slice(0, 70) }),
      };
    });

    /* I226: قسم «الخدام والحسابات» ما يبانش ككارت فاضي. الوصول للإعدادات من رابط أو
       إعادة تحميل (go) مش بضغطة في القائمة، وكان بيسيب الحاوية الفاضية من index.html. */
    await step('I226', 'the accounts section is never an empty card, whether reached by a click or by go', async p => {
      const out = await p.evaluate(async () => {
        const wait = ms => new Promise(r => setTimeout(r, ms));
        const read = () => {
          const box = document.getElementById('teamCard');
          return box ? { exists: true, text: (box.textContent || '').trim().length } : { exists: false, text: 0 };
        };
        const realIsAdmin = window.KTRole.isAdmin, realGet = window.KTRole.get;
        window.KTRole.isAdmin = () => true;
        window.KTRole.get = () => ({ canManageAccounts: true, role: 'admin', name: 'أمين' });
        window.KTDB.session = async () => ({ user: { id: 'u-gate' } });
        window.go('settings');
        await wait(400);
        const asAdmin = read();
        window.KTRole.isAdmin = () => false;
        window.go('settings');
        await wait(300);
        const asServant = read();
        window.KTRole.isAdmin = realIsAdmin; window.KTRole.get = realGet;
        window.go('settings');
        await wait(300);
        return { asAdmin, asServant };
      });
      return {
        ok: out.asAdmin.exists === true && out.asAdmin.text > 20 && out.asServant.exists === false,
        detail: JSON.stringify(out),
      };
    });

    /* I225: المسودة بتحمل الفرق بس — مسح درجة محفوظة يفضل ممسوح بعد إعادة الرسم،
       والخانة اللي المستخدم ما لمسهاش ما تدخلش المسودة أصلًا */
    await step('I225', 'a cleared contest mark stays cleared, and an untouched mark never enters the draft', async p => {
      /* الشاشات بقت بتتحمّل وقت الحاجة: الفحص ده بيلمس موديول، فلازم يتأكد إنه موجود */
      await loadAllViews(p);
      const out = await p.evaluate(async () => {
        const wait = ms => new Promise(r => setTimeout(r, ms));
        window.KTData.setAccountScope('gate-account');
        window.KTDrafts.clearAll();
        const st = window.KTData.state;
        const keep = { students: st.students, contests: (st.settings || {}).contests };
        st.students = [
          { id: 'SB1', name: 'مخدوم أ', grade: 'أولى ثانوي', active: true },
          { id: 'SB2', name: 'مخدوم ب', grade: 'أولى ثانوي', active: true },
        ];
        st.settings = st.settings || {};
        st.settings.contests = st.settings.contests || [];
        const c = { id: 'CT-CLR', name: 'مسابقة المسح', from: '2026-12-01', to: '2026-12-31', teams: [], exams: [{ id: 'EX-CLR', name: 'اختبار', max: 20, points: 10 }], scores: { 'EX-CLR': { SB1: 12, SB2: 9 } }, prizes: [] };
        st.settings.contests.push(c);
        const S = window.KTContestUI._state;
        S.mode = 'scores'; S.cid = c.id; S.exam = 'EX-CLR';
        window.KTContestUI.render();
        await wait(80);
        const a = document.querySelector('#contestsRoot [data-sid="SB1"]');
        const b = document.querySelector('#contestsRoot [data-sid="SB2"]');
        if (!a || !b) { st.students = keep.students; st.settings.contests = keep.contests; return { err: 'no inputs' }; }
        a.value = ''; a.dispatchEvent(new Event('input', { bubbles: true }));
        await wait(80);
        window.KTDrafts.flush();
        const draft = window.KTDrafts.value('scores', c.id + ':EX-CLR');
        window.KTContestUI.render();
        await wait(100);
        const a2 = document.querySelector('#contestsRoot [data-sid="SB1"]');
        const b2 = document.querySelector('#contestsRoot [data-sid="SB2"]');
        const res = { marks: draft && draft.marks, afterClear: a2 ? a2.value : 'missing', untouched: b2 ? b2.value : 'missing' };
        window.KTDrafts.clearAll();
        st.students = keep.students;
        st.settings.contests = (keep.contests || []).filter(x => x.id !== 'CT-CLR');
        S.mode = 'list'; S.cid = null; S.exam = null;
        window.KTContestUI.render();
        return res;
      });
      const marks = out.marks || {};
      return {
        ok: out.afterClear === '' && out.untouched === '9' && marks.SB1 === null && !('SB2' in marks),
        detail: JSON.stringify(out),
      };
    });

    /* I228: علامة حضور معلّقة (لسه ما اتحفظتش) ترجع بعد إعادة فتح الاجتماع، والشاشة تقول إنها
       رجعت من مسودة — مش ترجع في الخفاء */
    await step('I228', 'attendance marks not yet saved come back from the draft, and the screen says so', async p => {
      /* الشاشات بقت بتتحمّل وقت الحاجة: الفحص ده بيلمس موديول، فلازم يتأكد إنه موجود */
      await loadAllViews(p);
      const out = await p.evaluate(async () => {
        const wait = ms => new Promise(r => setTimeout(r, ms));
        window.KTData.setAccountScope('gate-account');
        window.KTDrafts.clearAll();
        const prevRole = window.KTRole.get();
        window.KTRole.set({ role: 'admin', name: 'أمين', canManageAccounts: true });
        const st = window.KTData.state;
        const keep = { students: st.students, meetings: st.meetings, attendance: st.attendance };
        const y = (() => { const d = new Date(Date.now() - 86400000); const p = n => String(n).padStart(2, '0'); return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()); })();
        st.students = [
          { id: 'SA1', name: 'مخدوم حضور', grade: 'أولى ثانوي', active: true },
          { id: 'SA2', name: 'مخدوم تاني', grade: 'أولى ثانوي', active: true },
        ];
        st.meetings = [{ id: 'MA1', date: y, slot: y, name: 'اجتماع الفحص', grade: 'أولى ثانوي', type: 'weekly', status: 'completed', lifecycle: 'preparing', startTime: '18:00', endTime: '20:00', notes: '', segments: [], classAssignments: [] }];
        st.attendance = [];
        const restore = () => { st.students = keep.students; st.meetings = keep.meetings; st.attendance = keep.attendance; window.KTRole.set(prevRole); window.KTDrafts.clearAll(); };
        window.KTAttendance.setMeeting('MA1');
        window.KTDiag.go('attendance');
        const gs = document.getElementById('attendanceGrade'); if (gs) gs.value = 'أولى ثانوي';
        const ed = document.getElementById('attendanceEducation'); if (ed) ed.value = '';
        window.KTAttendance.render();
        await wait(120);
        const row = document.querySelector('#attendanceRoster .att-row');
        if (!row) { const box = document.getElementById('attendanceRoster'); const t = box ? box.textContent.slice(0, 50) : 'no box'; restore(); return { err: 'no roster row', box: t }; }
        const sid = row.dataset.sid;
        const btn = row.querySelector('[data-st="present"]');
        if (!btn) { restore(); return { err: 'no present button' }; }
        btn.click();
        await wait(80);
        window.KTDrafts.flush();
        const draft = window.KTDrafts.value('attendance', 'MA1');
        window.KTAttendance.setMeeting(null);
        window.KTAttendance.setMeeting('MA1');
        window.KTAttendance.render();
        await wait(150);
        const after = document.querySelector('#attendanceRoster .att-row[data-sid="' + sid + '"]');
        const pressed = after ? after.querySelector('[data-st="present"]').getAttribute('aria-pressed') : '';
        const note = document.getElementById('attDraftNote');
        const res = { draft: !!draft, marks: draft && draft.marks, pressed, noteShown: !!(note && !note.hidden), noteText: note ? note.textContent : '' };
        window.KTAttendance.setMeeting(null);
        restore();
        return res;
      });
      return {
        ok: out.draft === true && out.pressed === 'true' && out.noteShown === true && /مسودة/.test(out.noteText || ''),
        detail: JSON.stringify({ draft: out.draft, pressed: out.pressed, noteShown: out.noteShown, note: (out.noteText || '').slice(0, 50), err: out.err, box: out.box }),
      };
    });

    /* I229: نفس القسم من المسار اللي بيستخدمه فعلًا: موبايل، «المزيد» في الشريط السفلي،
       وبعدها الإعدادات. الفحص القديم مشي على السايدبار بتاع الديسكتوب بس. */
    await step('I229', 'the accounts section draws when Settings is opened from the phone bottom nav', async p => {
      await p.goto(base + '/', { waitUntil: 'domcontentloaded', timeout: 20000 });
      await p.waitForSelector('#moreBtn', { timeout: 15000 });
      await p.evaluate(() => {
        window.KTData.setAccountScope('gate-account');
        window.KTRole.set({ role: 'admin', name: 'أمين', canManageAccounts: true });
        window.KTDB.session = async () => ({ user: { id: 'u-gate' } });
        /* القشرة الفاضية زي ما هي في index.html: من غير ما نلمسها، لازم تتشال أو تتملي */
        const box = document.getElementById('teamCard');
        if (box) { box.innerHTML = ''; }
      });
      await p.evaluate(() => { const b = document.getElementById('moreBtn'); if (b) b.click(); });
      await new Promise(r => setTimeout(r, 250));
      const sheetOpen = await p.evaluate(() => !document.getElementById('moreSheet').hidden);
      await p.evaluate(() => { const b = document.querySelector('#moreSheet .sheet-item[data-view="settings"]'); if (b) b.click(); });
      await new Promise(r => setTimeout(r, 500));
      const admin = await p.evaluate(() => {
        const box = document.getElementById('teamCard');
        return { exists: !!box, text: box ? (box.textContent || '').trim().length : 0 };
      });
      await p.evaluate(() => { window.KTRole.set({ role: 'servant', name: 'خادم', servantId: 'SV1' }); window.go('settings'); });
      await new Promise(r => setTimeout(r, 400));
      const servant = await p.evaluate(() => !!document.getElementById('teamCard'));
      await p.goto(base + '/', { waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => {});
      return {
        ok: sheetOpen === true && admin.exists === true && admin.text > 20 && servant === false,
        detail: JSON.stringify({ sheetOpen, admin, servant }),
      };
    });

    /* I230: مسودة الحضور تتمسح من كل طريق بيخرج من الشاشة، مش من زرار «تجاهل» اللي جوه الشاشة بس.
       لكل طريق: نزرع مسودة + علامة معلّقة، نعمل الطريق، ونسأل: فيه مسودة فاضلة؟ */
    await step('I230', 'every exit from the attendance screen clears its draft', async p => {
      /* الشاشات بقت بتتحمّل وقت الحاجة: الفحص ده بيلمس موديول، فلازم يتأكد إنه موجود */
      await loadAllViews(p);
      const out = await p.evaluate(async () => {
        const wait = ms => new Promise(r => setTimeout(r, ms));
        window.KTData.setAccountScope('gate-account');
        const prevRole = window.KTRole.get();
        window.KTRole.set({ role: 'admin', name: 'أمين', canManageAccounts: true });
        const st = window.KTData.state;
        const keep = { students: st.students, meetings: st.meetings, attendance: st.attendance };
        const y = (() => { const d = new Date(Date.now() - 86400000); const p = n => String(n).padStart(2, '0'); return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()); })();
        const mk = id => ({ id, date: y, slot: y, name: 'اجتماع ' + id, grade: 'أولى ثانوي', type: 'weekly', status: 'completed', lifecycle: 'preparing', startTime: '18:00', endTime: '20:00', notes: '', segments: [], classAssignments: [] });
        const results = {};
        const seed = async (mid) => {
          window.KTDrafts.clearAll();
          window.KTAttendance.setMeeting(null);
          window.KTData.state.students = [{ id: 'SX1', name: 'مخدوم مسح', grade: 'أولى ثانوي', active: true }];
          window.KTData.state.meetings = [mk('MX1'), mk('MX2')];
          window.KTData.state.attendance = [];
          window.KTAttendance.setMeeting(mid);
          window.KTDiag.go('attendance');
          const gs = document.getElementById('attendanceGrade'); if (gs) gs.value = 'أولى ثانوي';
          const ed = document.getElementById('attendanceEducation'); if (ed) ed.value = '';
          window.KTAttendance.render();
          await wait(90);
          const row = document.querySelector('#attendanceRoster .att-row');
          if (!row) return false;
          const b = row.querySelector('[data-st="present"]');
          if (!b) return false;
          b.click(); await wait(60); window.KTDrafts.flush();
          return !!window.KTDrafts.value('attendance', mid);
        };
        const draftsLeft = () => (window.KTDrafts.list('attendance') || []).map(d => d.id);
        const restore = () => { st.students = keep.students; st.meetings = keep.meetings; st.attendance = keep.attendance; window.KTRole.set(prevRole); window.KTDrafts.clearAll(); };

        /* 1) تجاهل من داخل الشاشة */
        results.inScreenDiscard = { seeded: await seed('MX1') };
        const realAsk0 = window.askDialog;
        window.askDialog = async () => true;
        const dbtn = document.getElementById('attDiscardBtn');
        if (dbtn) { dbtn.click(); await wait(150); }
        window.askDialog = realAsk0;
        results.inScreenDiscard.left = draftsLeft();
        /* 2) discardPending — اللي بيندا من حوار «تجاهل والانتقال» */
        results.discardPending = { seeded: await seed('MX1') };
        window.KTAttendance.discardPending('MX1'); await wait(60);
        results.discardPending.left = draftsLeft();
        /* 3) forgetAll — الاسترجاع/الاستيراد/إعادة الضبط */
        results.forgetAll = { seeded: await seed('MX1') };
        window.KTAttendance.forgetAll(); await wait(60);
        results.forgetAll.left = draftsLeft();
        /* 4) حذف الاجتماع: refresh لما الاجتماع يختفي */
        results.meetingGone = { seeded: await seed('MX1') };
        window.KTData.state.meetings = window.KTData.state.meetings.filter(m => m.id !== 'MX1');
        window.KTAttendance.refresh(); await wait(80);
        results.meetingGone.left = draftsLeft();
        /* 5) «تجاهل وانتقل» في switchMeeting */
        results.switchAway = { seeded: await seed('MX1') };
        const realAsk = window.askDialog;
        window.askDialog = async () => true;
        const sel = document.getElementById('meetingSelect');
        if (sel) { sel.value = 'MX2'; sel.dispatchEvent(new Event('change', { bubbles: true })); }
        await wait(150);
        window.askDialog = realAsk;
        results.switchAway.left = draftsLeft();
        window.KTAttendance.setMeeting(null);
        restore();
        const clean = k => results[k].seeded === true && Array.isArray(results[k].left) && results[k].left.length === 0;
        return { results, ok: clean('inScreenDiscard') && clean('discardPending') && clean('forgetAll') && clean('meetingGone') && clean('switchAway') };
      });
      return { ok: out.ok === true, detail: JSON.stringify(out.results) };
    });

    /* I231: المسار الناجح — القائمة بترجع صفوف حقيقية. الفحص القديم كان بيمشي على مسار
       الفشل (النداء مقطوع فالكارت بيقول تعذر التحميل)، فخطأ داخل بناء الصفوف ما كانش بيتشاف. */
    await step('I231', 'the accounts card lists real rows, and a bad row shows an error instead of an empty card', async p => {
      const out = await p.evaluate(async () => {
        const wait = ms => new Promise(r => setTimeout(r, ms));
        window.KTData.setAccountScope('gate-account');
        const prevRole = window.KTRole.get();
        const realAdminList = window.KTDB.adminList;
        window.KTRole.set({ role: 'admin', name: 'أمين', userId: 'u-me', canManageAccounts: true });
        window.KTDB.session = async () => ({ user: { id: 'u-me' } });
        window.KTDB.adminList = async () => ({
          profiles: [
            { userId: 'u-me', role: 'admin', name: 'أمين الخدمة', email: 'abanoub@thanawy.local', active: true },
            { userId: 'u-2', role: 'servant', name: 'خادم', email: 'servant@thanawy.local', active: true, servantId: 'V001' },
          ],
          unlinked: [],
        });
        window.go('settings');
        await wait(400);
        const b1 = document.getElementById('teamCard');
        const good = { exists: !!b1, text: b1 ? b1.textContent : '', rows: b1 ? b1.querySelectorAll('.acct-row').length : 0 };
        window.KTDB.adminList = async () => ({ profiles: [null], unlinked: [] });
        window.go('settings');
        await wait(400);
        const b2 = document.getElementById('teamCard');
        const bad = { text: b2 ? b2.textContent : '', retry: !!(b2 && b2.querySelector('#teamRetry')) };
        window.KTDB.adminList = realAdminList;
        window.KTRole.set(prevRole);
        return {
          good: { exists: good.exists, rows: good.rows, hasEmail: good.text.indexOf('abanoub@thanawy.local') >= 0, hasChip: good.text.indexOf('مدير النظام') >= 0 || good.text.indexOf('أمين خدمة') >= 0 },
          bad: { says: /تعذر عرض الحسابات/.test(bad.text), retry: bad.retry },
        };
      });
      return {
        ok: out.good.exists === true && out.good.rows === 2 && out.good.hasEmail === true && out.good.hasChip === true && out.bad.says === true && out.bad.retry === true,
        detail: JSON.stringify(out),
      };
    });

    /* I233: شيب الدور بيوصف الصف، مش اللي داخل. نفس الصف لازم يقرا نفسه في أي جلسة،
       ولو السيرفر ما رجّعش الصلاحية مع الصف ما فيش شيب دور بدل التخمين. */
    await step('I233', 'the role chip comes from the row, not from whoever is signed in', async p => {
      const out = await p.evaluate(async () => {
        const wait = ms => new Promise(r => setTimeout(r, ms));
        window.KTData.setAccountScope('gate-account');
        const prevRole = window.KTRole.get();
        const realAdminList = window.KTDB.adminList;
        const rows = [
          { userId: 'u-a', role: 'admin', canManageAccounts: true, name: 'صاحب الصلاحية', email: 'owner@x', active: true },
          { userId: 'u-b', role: 'admin', canManageAccounts: false, name: 'أمين تاني', email: 'other@x', active: true },
        ];
        window.KTDB.adminList = async () => ({ profiles: rows, unlinked: [] });
        const chipOf = email => {
          const all = [...document.querySelectorAll('#teamCard .acct-row')];
          const row = all.find(r => (r.textContent || '').indexOf(email) >= 0);
          return row ? (row.querySelector('.chip') || {}).textContent || '' : 'no-row';
        };
        window.KTRole.set({ role: 'admin', name: 'صاحب', userId: 'u-a', canManageAccounts: true });
        window.go('settings'); await wait(350);
        const asOwner = { owner: chipOf('owner@x'), other: chipOf('other@x') };
        /* جلسة تانية بصلاحية إدارة برضه (من غيرها القسم ما بيظهرش أصلًا)، وحساب مختلف */
        window.KTRole.set({ role: 'admin', name: 'تالت', userId: 'u-c', canManageAccounts: true });
        window.go('settings'); await wait(350);
        const asOther = { owner: chipOf('owner@x'), other: chipOf('other@x') };
        window.KTDB.adminList = async () => ({ profiles: rows.map(r => ({ userId: r.userId, role: r.role, name: r.name, email: r.email, active: r.active })), unlinked: [] });
        window.go('settings'); await wait(350);
        const noField = { owner: chipOf('owner@x'), other: chipOf('other@x') };
        window.KTDB.adminList = realAdminList;
        window.KTRole.set(prevRole);
        return { asOwner, asOther, noField };
      });
      const same = out.asOwner.owner === out.asOther.owner && out.asOwner.other === out.asOther.other;
      return {
        ok: same && out.asOwner.owner === 'مدير النظام' && out.asOwner.other === 'أمين خدمة' && out.noField.owner === '' && out.noField.other === '',
        detail: JSON.stringify(out),
      };
    });

    /* I234: إعادة تحميل على شاشة الحضور — الشاشة بتختار الاجتماع الافتراضي بنفسها، والمسار
       ده ما كانش بيمر على setMeeting، فالمسودة ما كانتش ترجع إلا لو المستخدم غيّر الاجتماع. */
    await step('I234', 'reloading onto the attendance screen restores the draft of the meeting it opens on', async p => {
      /* الشاشات بقت بتتحمّل وقت الحاجة: الفحص ده بيلمس موديول، فلازم يتأكد إنه موجود */
      await loadAllViews(p);
      const out = await p.evaluate(async () => {
        const wait = ms => new Promise(r => setTimeout(r, ms));
        window.KTData.setAccountScope('gate-account');
        window.KTDrafts.clearAll();
        const prevRole = window.KTRole.get();
        window.KTRole.set({ role: 'admin', name: 'أمين', canManageAccounts: true });
        const st = window.KTData.state;
        const keep = { students: st.students, meetings: st.meetings, attendance: st.attendance };
        const y = (() => { const d = new Date(Date.now() - 86400000); const p = n => String(n).padStart(2, '0'); return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()); })();
        const mk = id => ({ id, date: y, slot: y, name: 'اجتماع ' + id, grade: 'أولى ثانوي', type: 'weekly', status: 'completed', lifecycle: 'preparing', startTime: '18:00', endTime: '20:00', notes: '', segments: [], classAssignments: [] });
        st.students = [{ id: 'SR1', name: 'مخدوم تحميل', grade: 'أولى ثانوي', active: true }];
        st.meetings = [mk('MR1')];
        st.attendance = [];
        window.KTDrafts.setNow('attendance', 'MR1', { marks: { SR1: 'present' }, meeting: 'MR1' }, '');
        window.KTAttendance.setMeeting(null);
        window.KTDiag.go('attendance');
        const gs = document.getElementById('attendanceGrade'); if (gs) gs.value = 'أولى ثانوي';
        const ed = document.getElementById('attendanceEducation'); if (ed) ed.value = '';
        window.KTAttendance.render();
        await wait(150);
        const row = document.querySelector('#attendanceRoster .att-row[data-sid="SR1"]');
        const pressed = row ? row.querySelector('[data-st="present"]').getAttribute('aria-pressed') : 'no-row';
        const note = document.getElementById('attDraftNote');
        const res = { pressed, noteShown: !!(note && !note.hidden) };
        window.KTAttendance.setMeeting(null);
        window.KTDrafts.clearAll();
        st.students = keep.students; st.meetings = keep.meetings; st.attendance = keep.attendance;
        window.KTRole.set(prevRole);
        return res;
      });
      return { ok: out.pressed === 'true' && out.noteShown === true, detail: JSON.stringify(out) };
    });

    await step('I237', 'a stale distribution draft warns on the real plan screen, and still warns on the next visit', async p => {
      const out = await p.evaluate(async () => {
        const wait = ms => new Promise(r => setTimeout(r, ms));
        const q = s => document.querySelector(s);
        const byText = (sel, txt) => [...document.querySelectorAll(sel + ' button')].find(b => (b.textContent || '').indexOf(txt) >= 0) || null;
        const dlg = () => {
          const d = document.getElementById('askDialog');
          return {
            open: !!(d && d.open),
            title: ((document.getElementById('askTitle') || {}).textContent || '').trim(),
            msg: ((document.getElementById('askMessage') || {}).textContent || '').trim(),
          };
        };
        const settle = async () => {
          for (let i = 0; i < 4; i++) {
            const d = document.getElementById('askDialog');
            if (!d || !d.open) return;
            const ok = document.getElementById('askOk'); if (ok) ok.click();
            await wait(250);
          }
        };
        const waitFor = async (fn, ms) => {
          const t0 = Date.now();
          while (Date.now() - t0 < (ms || 3000)) { const v = fn(); if (v) return v; await wait(100); }
          return null;
        };
        const res = {};
        const st = window.KTData.state;
        const keep = { meetings: st.meetings, students: st.students, attendance: st.attendance, role: window.KTRole.get() };
        try {
          window.KTData.setAccountScope('gate-account');
          window.KTDrafts.clearAll();
          window.KTRole.set({ role: 'admin', name: 'أمين', canManageAccounts: true });
          const d = (() => { const d = new Date(); const p = n => String(n).padStart(2, '0'); return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()); })();
          st.meetings = [{
            id: 'MD1', date: d, slot: d, name: 'اجتماع مسودة قديمة', grade: 'أولى ثانوي', type: 'weekly',
            status: 'upcoming', lifecycle: 'preparing', startTime: '18:00', endTime: '20:00', notes: '',
            segments: [{ id: 'SG1', title: 'فقرة محفوظة', servantId: '', servantName: '', start: '', end: '', duration: 30, notes: '' }],
            classAssignments: [], distSavedAt: new Date(Date.now() - 3600000).toISOString(), distributionApprovedAt: null,
          }];
          st.students = []; st.attendance = [];
          window.KTDrafts.setNow('distribution', 'MD1', {
            segments: [{ id: 'SG1', title: 'فقرة من المسودة', servantId: '', servantName: '', start: '', end: '', duration: 30, notes: '' }],
            notes: '', classAssignments: [], base: { hash: 'BASE-OLD', at: new Date().toISOString() },
          });
          window.KTDiag.go('dashboard'); await wait(200);
          await settle();
          window.KTDiag.go('plans'); await wait(300);
          await settle();

          const card = q('#planMeetingsList [data-open-plan="MD1"]');
          res.cardBtn = card ? (card.textContent || '').trim() : null;
          await settle();
          if (card) card.click(); await wait(300);
          await settle();

          const tab = q('#planDetailPane [data-mtab="distribution"]');
          res.tab = tab ? (tab.textContent || '').trim() : null;
          await settle();
          if (tab) tab.click(); await wait(400);
          await settle();
          res.tabNow = (q('#planDetailPane [data-mtab="distribution"]') || {}).className || '';

          const edit = await waitFor(() => byText('#planButtons', 'تعديل التوزيعة'), 3000);
          res.editBtn = edit ? (edit.textContent || '').trim() : null;
          if (edit) edit.click();
          await waitFor(() => q('#segRows .seg-title-in'), 3000);
          await wait(150);

          const inp = q('#segRows .seg-title-in');
          res.resumed = inp ? inp.value : null;
          if (inp) { inp.value = 'فقرة بعد التعديل'; inp.dispatchEvent(new Event('input', { bubbles: true })); }
          await wait(200);
          const v = window.KTDrafts.value('distribution', 'MD1');
          res.baseAfterTyping = v && v.base ? v.base.hash : null;

          const save = byText('#planButtons', 'حفظ التوزيعة');
          res.saveBtn = save ? (save.textContent || '').trim() : null;
          await settle();
          if (save) save.click();
          await waitFor(() => { const d = document.getElementById('askDialog'); return d && d.open; }, 3000);
          const d1 = dlg();
          res.first = d1.open && /مسودة مبنية على نسخة قديمة/.test(d1.title) && /اتغيّرت/.test(d1.msg);
          res.firstTitle = d1.title;
          if (d1.open) { const c = q('#askCancel'); if (c) c.click(); await wait(350); }
          res.stillEditing = !!q('#segRows .seg-title-in');
          res.draftKept = !!window.KTDrafts.value('distribution', 'MD1');

          const back = q('#planBack'); if (back) back.click(); await wait(400);
          const d2 = dlg();
          if (d2.open) { const ok = q('#askOk'); if (ok) ok.click(); await wait(400); }

          const card2 = q('#planMeetingsList [data-open-plan="MD1"]');
          res.card2 = !!card2; await settle(); if (card2) card2.click(); await wait(300); await settle();
          const tab2 = q('#planDetailPane [data-mtab="distribution"]'); await settle(); if (tab2) tab2.click(); await wait(400);
          await settle();
          const edit2 = await waitFor(() => byText('#planButtons', 'تعديل التوزيعة'), 3000);
          res.editBtn2 = edit2 ? (edit2.textContent || '').trim() : null;
          if (edit2) edit2.click();
          await waitFor(() => q('#segRows .seg-title-in'), 3000);
          await wait(150);
          const inp2 = q('#segRows .seg-title-in');
          res.resumedAgain = inp2 ? inp2.value : null;
          const save2 = byText('#planButtons', 'حفظ التوزيعة'); await settle(); if (save2) save2.click();
          await waitFor(() => { const d = document.getElementById('askDialog'); return d && d.open; }, 3000);
          const d3 = dlg();
          res.second = d3.open && /مسودة مبنية على نسخة قديمة/.test(d3.title);
          res.secondTitle = d3.title;
          if (d3.open) { const c = q('#askCancel'); if (c) c.click(); await wait(250); }
        } catch (e) {
          res.err = String(e && e.message ? e.message : e);
        } finally {
          try {
            window.KTDrafts.clearAll();
            st.meetings = keep.meetings; st.students = keep.students; st.attendance = keep.attendance;
            window.KTRole.set(keep.role);
            const d = document.getElementById('askDialog'); if (d && d.open) d.close();
            window.KTDiag.go('dashboard');
          } catch (_) { }
        }
        return res;
      });
      const ok = out.resumed === 'فقرة من المسودة' && out.baseAfterTyping === 'BASE-OLD' && out.first === true
        && out.stillEditing === true && out.draftKept === true && out.resumedAgain === 'فقرة بعد التعديل' && out.second === true;
      return { ok, detail: JSON.stringify(out) };
    });

    await step('I240', 'a cancelled Friday stays in the list marked «ملغي» with its reason, and a device that pulls again never regenerates it', async p => {
      /* التقدم بيتكتب في sessionStorage: الحفظ ممكن يعمل إعادة تحميل، والقيم لازم تفضل مقروءة بعدها. */
      await p.evaluate(async () => {
        const wait = ms => new Promise(r => setTimeout(r, ms));
        const put = o => sessionStorage.setItem('__i240', JSON.stringify(o));
        const res = {};
        const q = s => document.querySelector(s);
        const byText = (sel, txt) => [...document.querySelectorAll(sel)].find(b => (b.textContent || '').indexOf(txt) >= 0) || null;
        const day = '2027-01-01', next = '2027-01-08';
        const wk = d => ({ id: 'W-' + d, date: d, slot: d, name: 'اجتماع الخدمة', grade: '', type: 'weekly', status: 'upcoming', lifecycle: 'preparing', startTime: '', endTime: '', notes: '', segments: [], classAssignments: [] });
        const st = window.KTData.state;
        window.KTRole.set({ role: 'admin', name: 'أمين الخدمة', canManageAccounts: true });
        st.meetings = [wk(day), wk(next)];
        st.attendance = []; st.students = [];
        st.settings = st.settings || {}; st.settings.weeklyStart = day;
        window.KTDiag.go('plans'); await wait(500);
        const allTab = document.querySelector('#planTabs [data-tab="all"]'); if (allTab) allTab.click(); await wait(300);
        const card = q('#planMeetingsList [data-open-plan="W-' + day + '"]');
        res.hasCard = !!card; put(res);
        if (card) card.click(); await wait(400);
        res.buttons = [...document.querySelectorAll('#meetingBarMount .mb-actions button')].map(b => (b.textContent || '').trim());
        res.paneHidden = (document.getElementById('planDetailPane') || {}).hidden;
        res.adminFlag = !!(window.KTRole && window.KTRole.isAdmin && window.KTRole.isAdmin());
        const cancelBtn = byText('#meetingBarMount .mb-actions button', 'إلغاء الاجتماع');
        res.hasCancelBtn = !!cancelBtn; put(res);
        if (cancelBtn) cancelBtn.click(); await wait(400);
        const dlg = document.getElementById('formDialog');
        res.formOpen = !!(dlg && dlg.open); put(res);
        const reason = document.getElementById('formField_reason');
        if (reason) reason.value = 'الخدمة مش هتقام';
        const form = document.getElementById('formDialogForm');
        if (form) form.requestSubmit();
        await wait(700);
        const row = st.meetings.find(m => m.id === 'W-' + day);
        res.status = row ? row.status : null;
        res.reason = row ? row.cancelledReason : null;
        res.by = row ? row.cancelledBy : null;
        res.rowKept = !!row;
        const fromServer = JSON.parse(JSON.stringify(st.meetings));
        res.missing = window.KTMeeting.weeklyMissingDays({ meetings: fromServer, settings: { weeklyStart: day } }, day, '2027-02-12');
        res.wouldIfLost = window.KTMeeting.weeklyMissingDays({ meetings: fromServer.filter(m => m.id !== 'W-' + day), settings: { weeklyStart: day } }, day, '2027-02-12');
        put(res);
        try {
          const back = q('#planBack'); if (back) back.click(); await wait(400);
          const d2 = document.getElementById('askDialog'); if (d2 && d2.open) { const ok = document.getElementById('askOk'); if (ok) ok.click(); await wait(300); }
          const cardEl = q('#planMeetingsList [data-meeting="W-' + day + '"]');
          res.cardText = cardEl ? (cardEl.textContent || '') : '';
          res.cardCancelledClass = !!(cardEl && cardEl.classList.contains('cancelled'));
          res.showsCancelled = /ملغي/.test(res.cardText);
          res.showsReason = /الخدمة مش هتقام/.test(res.cardText);
        } catch (e) { res.navErr = String(e && e.message ? e.message : e); }
        put(res);
      }).catch(() => { });
      await p.waitForTimeout(2500);
      const out = await p.evaluate(() => { try { return JSON.parse(sessionStorage.getItem('__i240') || '{}'); } catch (_) { return {}; } }).catch(() => ({}));
      await p.evaluate(() => { try { sessionStorage.removeItem('__i240'); } catch (_) { } }).catch(() => { });
      const ok = out.rowKept === true && out.status === 'cancelled' && out.reason === 'الخدمة مش هتقام' && out.by === 'أمين الخدمة'
        && out.showsCancelled === true && out.showsReason === true && out.cardCancelledClass === true
        && (out.missing || []).indexOf('2027-01-01') < 0 && (out.wouldIfLost || []).indexOf('2027-01-01') >= 0;
      return { ok, detail: JSON.stringify(out) };
    });

    await step('I241', 'a cancelled Friday is not offered as today\'s meeting on the home card, and the attendance screen does not default to it', async p => {
      const out = await p.evaluate(async () => {
        const wait = ms => new Promise(r => setTimeout(r, ms));
        const st = window.KTData.state;
        const keep = { meetings: st.meetings, students: st.students, attendance: st.attendance, role: window.KTRole.get(), settings: st.settings };
        const res = {};
        /* التاريخ بتوقيت المستخدم (القاهرة) مش UTC: toISOString بيرجّع تاريخ UTC دايمًا،
           فبين ٢٢:٠٠ و٢٤:٠٠ UTC التاريخ بيبقى يوم ورا اللي التطبيق بيقصده. */
        const iso = d => { const p = n => String(n).padStart(2, '0'); return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()); };
        const today = iso(new Date());
        const nextFri = iso(new Date(Date.now() + 7 * 86400000));
        const mk = (d, over) => Object.assign({ id: 'W-' + d, date: d, slot: d, name: 'اجتماع الخدمة', grade: '', type: 'weekly', status: 'upcoming', lifecycle: 'preparing', startTime: '', endTime: '', notes: '', segments: [], classAssignments: [] }, over || {});
        try {
          window.KTRole.set({ role: 'admin', name: 'أمين الخدمة', canManageAccounts: true });
          st.meetings = [mk(today, { status: 'cancelled', cancelledAt: new Date().toISOString(), cancelledBy: 'أمين الخدمة', cancelledReason: 'الخدمة مش هتقام' }), mk(nextFri)];
          st.attendance = []; st.students = [];
          st.settings = st.settings || {};
          window.KTDiag.go('dashboard'); await wait(600);
          const card = document.getElementById('nextMeetingCard');
          res.cardText = card ? (card.textContent || '') : '';
          res.showsCancelled = /ملغي/.test(res.cardText);
          res.showsReason = /الخدمة مش هتقام/.test(res.cardText);
          res.offersAttendance = !!(card && card.querySelector('#openNextMeeting'));
          res.defaultId = window.defaultMeetingId ? window.defaultMeetingId() : null;
          res.defaultIsCancelled = res.defaultId === 'W-' + today;
        } catch (e) { res.err = String(e && e.message ? e.message : e); }
        finally {
          st.meetings = keep.meetings; st.students = keep.students; st.attendance = keep.attendance; st.settings = keep.settings;
          window.KTRole.set(keep.role);
          window.KTDiag.go('dashboard');
        }
        return res;
      });
      const ok = out.showsCancelled === true && out.showsReason === true && out.offersAttendance === false && out.defaultIsCancelled === false;
      return { ok, detail: JSON.stringify(out) };
    });

    await step('I242', 'a suspended account reads «موقوف» whatever its role, and an active one keeps its role chip', async p => {
      const out = await p.evaluate(async () => {
        const wait = ms => new Promise(r => setTimeout(r, ms));
        window.KTData.setAccountScope('gate-account');
        const prevRole = window.KTRole.get();
        const realAdminList = window.KTDB.adminList;
        const rows = [
          { userId: 'u-a', role: 'admin', canManageAccounts: true, name: 'صاحب الصلاحية', email: 'owner@x', active: true },
          { userId: 'u-s', role: 'admin', canManageAccounts: false, name: 'أمين موقوف', email: 'susp@x', active: false },
          { userId: 'u-v', role: 'servant', name: 'خادم موقوف', email: 'sv@x', active: false },
        ];
        window.KTDB.adminList = async () => ({ profiles: rows, unlinked: [] });
        const chipOf = email => {
          const all = [...document.querySelectorAll('#teamCard .acct-row')];
          const row = all.find(r => (r.textContent || '').indexOf(email) >= 0);
          return row ? (row.querySelector('.chip') || {}).textContent || '' : 'no-row';
        };
        try {
          window.KTRole.set({ role: 'admin', name: 'صاحب', userId: 'u-a', canManageAccounts: true });
          window.go('settings'); await wait(400);
          return { active: chipOf('owner@x'), suspendedAdmin: chipOf('susp@x'), suspendedServant: chipOf('sv@x') };
        } finally {
          window.KTDB.adminList = realAdminList;
          window.KTRole.set(prevRole);
          try { window.go('settings'); } catch (_) { }
        }
      });
      const ok = out.active === 'مدير النظام' && out.suspendedAdmin === 'موقوف' && out.suspendedServant === 'موقوف';
      return { ok, detail: JSON.stringify(out) };
    });

    await step('I249', 'rounds live in the outreach tab, and its report button previews the real PDF before the export downloads it', async p => {
      await p.goto(base + '/', { waitUntil: 'domcontentloaded', timeout: 20000 });
      await p.waitForSelector('#dashboardView', { timeout: 15000 });
      /* الشاشات بقت بتتحمّل وقت الحاجة: الفحص ده بيلمس موديول، فلازم يتأكد إنه موجود */
      await loadAllViews(p);
      const seeded = await p.evaluate(() => {
        const st = window.KTData.state;
        st.servants = [{ id: 'V1', name: 'خادم أول', active: true }];
        st.students = [{ id: 'S1', name: 'أحمد', grade: 'أولى ثانوي', active: true }, { id: 'S2', name: 'مريم', grade: 'تانية ثانوي', active: true }];
        st.rounds = [{ id: 'R-T1', name: 'جولة الفحص', from: '2026-12-01', to: '2026-12-20', status: 'open', createdAt: '2026-12-01T10:00:00Z' }];
        st.roundItems = [
          { id: 'RI-T1', roundId: 'R-T1', servantId: 'V1', studentId: 'S1', status: 'visited', method: 'whatsapp', note: 'اتصلت' },
          { id: 'RI-T2', roundId: 'R-T1', servantId: 'V1', studentId: 'S2', status: 'unreachable', reason: 'noanswer' },
        ];
        try { window.KTRole.set({ role: 'admin', servantId: 'V1', name: 'أمين الخدمة', active: true }); } catch (_) { }
        try { window.go('outreach'); } catch (_) { }
        return { rounds: st.rounds.length, items: st.roundItems.length, admin: window.KTRole.canExport() };
      });
      await p.waitForTimeout(500);
      /* الجولات بقت تبويب جوه «التواصل والافتقاد»، ومفيش شاشة مستقلة ولا مدخل ليها. */
      const tabbed = await p.evaluate(() => {
        const tab = document.querySelector('#outTabs [data-otab="rounds"]');
        const pane = document.getElementById('outRoundsPane');
        const standalone = !!document.getElementById('roundsView');
        const nav = !!document.querySelector('[data-view="rounds"]');
        if (tab) tab.click();
        return { tab: !!tab, pane: !!pane, standalone, nav, tabText: tab ? (tab.textContent || '').trim() : '' };
      });
      await p.waitForTimeout(600);
      const shown = await p.evaluate(() => { const pane = document.getElementById('outRoundsPane'); return { visible: !!pane && !pane.hidden, body: (document.getElementById('rdBody') || {}).textContent ? document.getElementById('rdBody').textContent.trim().length : 0 }; });
      if (!tabbed.tab || tabbed.standalone || tabbed.nav || !shown.visible || !shown.body) {
        return { ok: false, detail: 'rounds tab not in place: ' + JSON.stringify({ tabbed, shown, seeded }) };
      }
      /* الزر الأول: «إنشاء الجولة» من النموذج على شاشة إدارة حقيقية */
      const createRes = await p.evaluate(() => {
        const n = document.getElementById('rdName');
        if (!n) return { ok: false, why: 'no create form on the rounds screen' };
        n.value = 'جولة الفحص'; n.dispatchEvent(new Event('input', { bubbles: true }));
        const before = (window.KTData.state.rounds || []).length;
        document.getElementById('rdCreate').click();
        return { ok: true, before };
      });
      await p.waitForTimeout(1200);
      const afterCreate = await p.evaluate(() => ({
        rounds: (window.KTData.state.rounds || []).length,
        named: (window.KTData.state.rounds || []).filter(r => r.name === 'جولة الفحص').length,
        toast: (document.querySelector('.toast.show') || {}).textContent || '',
      }));
      if (!createRes.ok || !afterCreate.named) {
        return { ok: false, detail: 'the create button produced no round: ' + JSON.stringify({ createRes, afterCreate, seeded }) };
      }
      /* الزر التاني: «وزّع بالتساوي» — لازم كل بند يتوزّع على خادم */
      const evenPressed = await p.evaluate(() => { const b = document.getElementById('rdEvenGo'); if (!b) return false; b.click(); return true; });
      await p.waitForTimeout(1200);
      const afterEven = await p.evaluate(() => {
        const its = window.KTData.state.roundItems || [];
        const assigned = its.filter(i => i.servantId);
        return { items: its.length, assigned: assigned.length, servants: [...new Set(assigned.map(i => i.servantId))].length, toast: (document.querySelector('.toast.show') || {}).textContent || '' };
      });
      if (!evenPressed || afterEven.items < 2 || afterEven.assigned !== afterEven.items) {
        return { ok: false, detail: 'the even-split button left items unassigned: ' + JSON.stringify({ evenPressed, afterEven, seeded }) };
      }
      const opened = await p.evaluate(() => { const b = document.querySelector('.rd-tabs [data-rd-tab="report"]') || document.querySelector('[data-rd-open][data-rd-tab="report"]'); if (!b) return false; b.click(); return true; });
      await p.waitForTimeout(700);
      if (!opened) return { ok: false, detail: 'no report tab; seeded ' + JSON.stringify(seeded) };
      if (!(await p.evaluate(() => !!document.getElementById('rdPdf')))) return { ok: false, detail: 'no PDF button; seeded ' + JSON.stringify(seeded) };
      /* ننتظر حارس التطبيق نفسه (pdf-loader.js -> KTEnsurePDF) بدل ما نزرع الأصول بايدينا:
         لو الملف ما وصلش، الفحص يفشل زي ما المتصفح الحقيقي كان هيفشل. */
      const ready = await p.evaluate(() => window.KTEnsurePDF
        ? window.KTEnsurePDF().then(() => ({ ok: !!(window.PlanPDF && window.PlanPDF.kit && window.PlanPDF.kit.A) })).catch(e => ({ ok: false, err: String(e && e.message || e) }))
        : Promise.resolve({ ok: false, err: 'no KTEnsurePDF on the page' }));
      if (!ready.ok) return { ok: false, detail: 'pdf assets never loaded: ' + JSON.stringify(ready) + ' seeded ' + JSON.stringify(seeded) };
      /* 2.11.11: الزر بيفتح معاينة الأول (زي باقي التقارير)، والتنزيل من جوه المعاينة.
         الفحص بيمشي المسار اللي المستخدم بيمشيه: ضغط الزر -> المعاينة اترسمت -> تصدير PDF. */
      const [dl] = await Promise.all([p.waitForEvent('download', { timeout: 25000 }).catch(() => null), (async () => {
        await p.evaluate(() => document.getElementById('rdPdf').click());
        const drawn = await p.waitForFunction(() => {
          const d = document.getElementById('previewDialog');
          return !!(d && d.open && document.querySelectorAll('#previewPages canvas').length);
        }, { timeout: 20000 }).then(() => true).catch(() => false);
        if (!drawn) return false;
        await p.evaluate(() => document.getElementById('previewExport').click());
        return true;
      })()]);
      const preview = await p.evaluate(() => {
        const d = document.getElementById('previewDialog');
        return { open: !!(d && d.open), pages: document.querySelectorAll('#previewPages canvas').length, title: (document.getElementById('previewTitle') || {}).textContent || '' };
      });
      if (!preview.pages) return { ok: false, detail: 'the PDF button did not open a rendered preview; seeded ' + JSON.stringify({ preview, seeded }) };
      if (!dl) return { ok: false, detail: 'no download from the preview export button; seeded ' + JSON.stringify({ preview, seeded }) };
      const file = '/tmp/' + dl.suggestedFilename();
      await dl.saveAs(file);
      const bytes = readFileSync(file);
      const head = bytes.slice(0, 5).toString('latin1');
      return { ok: bytes.length > 1000 && head === '%PDF-', detail: JSON.stringify({ name: dl.suggestedFilename(), bytes: bytes.length, head, tab: tabbed.tabText, paneBody: shown.body, created: afterCreate.rounds, assigned: afterEven.assigned, seeded }) };
    });

    /* ---------- 2.11.3: الجولات كجزء من شغل الخادم ---------- */
    const freshRoundPage = async (p) => { await p.goto(base + '/', { waitUntil: 'domcontentloaded', timeout: 20000 }); await p.waitForSelector('#dashboardView', { timeout: 15000 }); };
    const seedRound = async (p, o) => p.evaluate((o) => {
      const items = o.items || 2, role = o.role || 'admin', me = o.me || 'V1';
      const st = window.KTData.state;
      st.servants = [{ id: 'V1', name: 'خادم أول', active: true }, { id: 'V2', name: 'خادم تاني', active: true }];
      /* شكل الصف من kt_students الحقيقي: contactSchema/contactNumber/phone/gender/education
         موجودين في السجلات الفعلية، والجلسة بتقرأ منهم. صف ناقصهم ما بيرسمش. */
      const mk = (id, name, grade, num) => ({
        id, name, grade, active: true, gender: 'ولد', education: '', notes: '', address: '',
        phone: num, contactNumber: num, whatsappNumber: num, noWhatsapp: false, sameWhatsappContact: false,
        contactSchema: 1, legacyPhone: num, birthDate: '', createdAt: '2026-10-01', additionalPhones: [],
      });
      st.students = [mk('S1', 'أحمد', 'أولى ثانوي', '01280520061'), mk('S2', 'مريم', 'أولى ثانوي', '01280520062'), mk('S3', 'كيرلس', 'تانية ثانوي', '01280520063')];
      st.rounds = [{ id: 'R-T1', name: 'جولة الفحص', from: '2026-12-01', to: '2026-12-31', status: 'open', createdAt: '2026-12-01T10:00:00Z' }];
      st.roundItems = [
        { id: 'RI-T1', roundId: 'R-T1', servantId: me, studentId: 'S1', studentName: 'أحمد', grade: 'أولى ثانوي', status: 'pending', method: '', reason: '', note: '' },
        { id: 'RI-T2', roundId: 'R-T1', servantId: me, studentId: 'S2', studentName: 'مريم', grade: 'أولى ثانوي', status: 'pending', method: '', reason: '', note: '' },
        { id: 'RI-T3', roundId: 'R-T1', servantId: 'V2', studentId: 'S3', studentName: 'كيرلس', grade: 'تانية ثانوي', status: 'pending', method: '', reason: '', note: '' },
      ].slice(0, items === 2 ? 2 : 3);
      st.outreach = [];
      window.KTRole.set({ role, servantId: me, name: role === 'servant' ? 'خادم أول' : 'أمين الخدمة', active: true });
      try { window.markAllDirty(); } catch (_) { }
      return { rounds: st.rounds.length, items: st.roundItems.length };
    }, o || {});

    await step('I250', 'a round notification takes the servant to the send page, and the message marks the item itself', async p => {
      await freshRoundPage(p);
      const seeded = await seedRound(p, { role: 'servant' });
      await p.evaluate(() => window.go('outreach'));
      await p.waitForTimeout(300);
      await p.evaluate(() => window.KTRoundsUI.focus('R-T1'));
      await p.waitForTimeout(700);
      const focused = await p.evaluate(() => ({ rows: [...document.querySelectorAll('#outList input[data-sid]')].map(x => x.dataset.sid), chip: !!document.getElementById('outClearRound') }));
      if (!focused.rows.length || focused.rows.indexOf('S3') >= 0 || !focused.chip) return { ok: false, detail: 'focus did not limit the list: ' + JSON.stringify({ focused, seeded }) };
      const sid = focused.rows[0];
      await p.evaluate((sid) => { const c = document.querySelector('#outList input[data-sid="' + sid + '"]'); if (c) c.click(); }, sid);
      await p.evaluate(() => { const t = document.getElementById('outTemplate'); t.value = 'مساء الخير يا {اسم المخدوم}، بنطمن عليك وبنفتقدك.'; t.dispatchEvent(new Event('input', { bubbles: true })); });
      await p.waitForTimeout(300);
      const startState = await p.evaluate(() => { const b = document.getElementById('outStart'); return { disabled: !b || b.disabled, exists: !!b }; });
      await p.evaluate(() => { const b = document.getElementById('outStart'); if (b && !b.disabled) b.click(); });
      /* «بدء الإرسال» بيسأل تأكيد أول — من غير الضغطة دي الجلسة ما بتتفتحش */
      await p.waitForSelector('#askDialog[open]', { timeout: 5000 }).catch(() => null);
      await p.evaluate(() => { const ok = document.getElementById('askOk'); if (ok) ok.click(); });
      await p.waitForSelector('#osSent', { timeout: 6000 }).catch(() => null);
      await p.waitForTimeout(300);
      const sentPressed = await p.evaluate(() => { const b = document.getElementById('osSent'); if (!b) return false; b.click(); return true; });
      const sessionDiag = await p.evaluate(() => ({ session: !!document.getElementById('outSession'), selected: document.querySelectorAll('#outList input[data-sid]:checked').length, txt: (document.getElementById('outSession') || {}).innerText ? document.getElementById('outSession').innerText.replace(/\s+/g, ' ').slice(0, 160) : '' }));
      await p.waitForTimeout(1200);
      const after = await p.evaluate((sid) => {
        const it = (window.KTData.state.roundItems || []).find(i => i.studentId === sid);
        const rec = (window.KTData.state.outreach || []).find(r => r.studentId === sid && r.status === 'sent_confirmed');
        return { status: it && it.status, method: it && it.method, linked: !!(it && it.outreachId && rec && it.outreachId === rec.id) };
      }, sid);
      const ok = sentPressed && after.status === 'visited' && after.method === 'whatsapp' && after.linked;
      return { ok, detail: JSON.stringify({ focused: focused.rows.length, startState, sentPressed, sessionDiag, after }) };
    });

    await step('I251', 'a visitation record shows which round it belongs to', async p => {
      await freshRoundPage(p);
      /* الشاشات بقت بتتحمّل وقت الحاجة: الفحص ده بيلمس موديول، فلازم يتأكد إنه موجود */
      await loadAllViews(p);
      await seedRound(p, { items: 2 });
      await p.evaluate(() => {
        const st = window.KTData.state;
        st.outreach = [{ id: 'O-T1', studentId: 'S1', kind: 'general', status: 'sent_confirmed', channel: 'whatsapp', message: 'رسالة', whatsappNumber: '01000000001', createdAt: '2026-12-10T09:00:00Z', roundId: 'R-T1' }];
        window.KTRole.set({ role: 'admin', servantId: 'V1', name: 'أمين الخدمة', active: true });
        window.go('outreach');
        const t = document.querySelector('#outTabs [data-otab="history"]'); if (t) t.click();
      });
      await p.waitForTimeout(900);
      const row = await p.evaluate(() => { const el = document.querySelector('#ohList .out-hist'); return el ? (el.textContent || '') : ''; });
      return { ok: row.indexOf('جولة الفحص') >= 0, detail: JSON.stringify({ row: row.slice(0, 120) }) };
    });

    await step('I252', 'choosing servants and saving the assignment is one save, with no refresh', async p => {
      await freshRoundPage(p);
      await seedRound(p, { items: 2 });
      await p.evaluate(() => { window.go('outreach'); const t = document.querySelector('#outTabs [data-otab="rounds"]'); if (t) t.click(); });
      await p.waitForTimeout(600);
      await p.evaluate(() => { const b = document.querySelector('[data-rd-open][data-rd-tab="assign"]'); if (b) b.click(); });
      await p.waitForTimeout(800);
      const hasBtn = await p.evaluate(() => !!document.getElementById('rdSaveAssign'));
      let applies = 0;
      const onResp = r => { if (r.url().indexOf('kt_apply') >= 0) applies++; };
      p.on('response', onResp);
      const chosen = await p.evaluate(() => {
        const sels = [...document.querySelectorAll('[data-rd-move]')];
        sels.forEach((el, i) => { el.value = i % 2 ? 'V2' : 'V1'; el.dispatchEvent(new Event('change', { bubbles: true })); });
        const b = document.getElementById('rdSaveAssign'); if (b) b.click();
        return sels.length;
      });
      await p.waitForTimeout(2500);
      p.off('response', onResp);
      const after = await p.evaluate(() => {
        const its = window.KTData.state.roundItems || [];
        return { assigned: its.filter(i => i.servantId).length, total: its.length, by: [...new Set(its.map(i => i.servantId))] };
      });
      const ok = hasBtn && chosen > 0 && after.assigned === after.total && applies <= 1;
      return { ok, detail: JSON.stringify({ hasBtn, chosen, applies, after }) };
    });

    await step('I253', 'an ameen can delete a whole round, and a servant cannot', async p => {
      await freshRoundPage(p);
      await seedRound(p, { items: 3, role: 'admin' });
      await p.evaluate(() => { window.go('outreach'); const t = document.querySelector('#outTabs [data-otab="rounds"]'); if (t) t.click(); });
      await p.waitForTimeout(800);
      const adminBtn = await p.evaluate(() => !!document.querySelector('[data-rd-delete]'));
      await p.evaluate(() => { const b = document.querySelector('[data-rd-delete]'); if (b) b.click(); });
      await p.waitForTimeout(600);
      const confirmShown = await p.evaluate(() => !!document.querySelector('#askDialog[open]'));
      await p.evaluate(() => { const ok = document.getElementById('askOk'); if (ok) ok.click(); });
      await p.waitForTimeout(1800);
      const after = await p.evaluate(() => ({ rounds: (window.KTData.state.rounds || []).length, items: (window.KTData.state.roundItems || []).length }));
      const servantSees = await p.evaluate(() => { window.KTRole.set({ role: 'servant', servantId: 'V1', name: 'خادم أول', active: true }); window.go('outreach'); const t = document.querySelector('#outTabs [data-otab="rounds"]'); if (t) t.click(); return !!document.querySelector('[data-rd-delete]'); });
      const ok = adminBtn && confirmShown && after.rounds === 0 && after.items === 0 && servantSees === false;
      return { ok, detail: JSON.stringify({ adminBtn, confirmShown, after, servantBtn: servantSees }) };
    });

    await step('I254', 'the rounds create form fits a 360 and a 390px phone: no control past the screen edge', async p => {
      await freshRoundPage(p);
      await seedRound(p, { items: 2, role: 'admin' });
      const out = {};
      for (const w of [360, 390]) {
        await p.setViewportSize({ width: w, height: 844 });
        await p.evaluate(() => { window.go('outreach'); const t = document.querySelector('#outTabs [data-otab="rounds"]'); if (t) t.click(); });
        await p.waitForTimeout(700);
        out['w' + w] = await p.evaluate(() => {
          const vw = window.innerWidth;
          const card = document.querySelector('.rd-new');
          const btn = document.getElementById('rdCreate');
          const over = [...document.querySelectorAll('#outRoundsPane *')]
            .filter(el => !el.closest('[aria-hidden="true"]') && !el.classList.contains('op-orb') && !el.classList.contains('op-plane'))
            .map(el => ({ el, r: el.getBoundingClientRect() }))
            .filter(x => x.r.width > 0 && (x.r.right > vw + 1 || x.r.left < -1))
            .map(x => x.el.tagName + '[' + Math.round(x.r.left) + ',' + Math.round(x.r.right) + ']');
          const inside = !!(card && btn && btn.getBoundingClientRect().right <= card.getBoundingClientRect().right + 1 && btn.getBoundingClientRect().bottom <= card.getBoundingClientRect().bottom + 1);
          return { vw, scrollW: document.documentElement.scrollWidth, over: over.slice(0, 4), inside, btnL: btn ? Math.round(btn.getBoundingClientRect().left) : null };
        });
      }
      await p.setViewportSize({ width: 390, height: 844 });
      const bad = Object.entries(out).filter(([, v]) => v.over.length || !v.inside || v.scrollW > v.vw + 1).map(([k]) => k);
      return { ok: bad.length === 0, detail: JSON.stringify(out) };
    });

    /* ---------- 2.11.3: نيّة الحذف بعد التأكيد بس ----------
       لو المستخدم داس حذف ورجع في التأكيد، ما يفضلش في الجلسة نيّة حذف معلّقة: الصف اللي غاب
       من الذاكرة بعد كده (قراءة قديمة، جهاز تاني) كان بيتمسح من السيرفر من غير ما حد يمسحه.
       الفحص بيقيس الحاجتين اللي بيبانوا من بره التطبيق:
       (١) الإلغاء ما بيسجّلش نيّة، والحفظ اللي بعده ما بيكتبش عملية حذف — وده بنشوفه من عمليات
           معاملة الحفظ نفسها (نفس الدفعة اللي بتروح kt_apply).
       (٢) التأكيد بيسجّل النيّة على الاجتماع وسجلات حضوره، والعمليات بتتحط في الطابور للرفع. */
    await step('I255', 'cancelling a delete leaves no intent behind: the next save writes no delete, while a confirmed delete marks and queues one', async p => {
      await freshRoundPage(p);
      const hooked = await p.evaluate(() => {
        window.__gateWire = [];
        window.__gateMark = [];
        if (!window.KTData || typeof window.KTData.markDelete !== 'function') return false;
        const md = window.KTData.markDelete;
        window.KTData.markDelete = function (n, ids) { window.__gateMark.push([n, [].concat(ids)]); return md.apply(window.KTData, arguments); };
        const K = window.KTDB;
        if (!K || typeof K.transaction !== 'function') return false;
        const orig = K.transaction.bind(K);
        K.transaction = function (names, mode, fn) {
          if (mode !== 'readwrite' || typeof fn !== 'function') return orig(names, mode, fn);
          const wrapped = stores => {
            const rec = {};
            Object.keys(stores || {}).forEach(n => {
              const s = stores[n];
              rec[n] = {
                put: v => { window.__gateWire.push({ s: n, o: 'put', id: v && v.id }); return s.put(v); },
                delete: id => { window.__gateWire.push({ s: n, o: 'del', id: String(id) }); return s.delete(id); },
                clear: () => { window.__gateWire.push({ s: n, o: 'clear' }); return s.clear(); },
                get: id => s.get(id),
                getAll: () => s.getAll(),
                count: () => s.count(),
                index: ix => s.index(ix),
              };
            });
            return fn(rec, null);
          };
          return orig(names, mode, wrapped);
        };
        return true;
      });
      const readWire = () => p.evaluate(() => (window.__gateWire || []).slice());
      const readMark = () => p.evaluate(() => (window.__gateMark || []).slice());
      const delsOf = (ops, store, id) => ops.filter(o => o && o.o === 'del' && o.s === store && String(o.id) === String(id)).length;
      const marksOf = (marks, store, id) => marks.filter(m => m[0] === store && (m[1] || []).map(String).indexOf(String(id)) >= 0).length;
      const seeded = await p.evaluate(() => {
        const st = window.KTData.state;
        st.students = [{ id: 'S1', name: 'أحمد', grade: 'أولى ثانوي', active: true }];
        st.servants = [{ id: 'V1', name: 'أمين الخدمة', active: true }];
        st.meetings = [
          { id: 'M-C', type: 'manual', name: 'اجتماع الإلغاء', date: '2026-12-10', grade: 'أولى ثانوي', status: 'open' },
          { id: 'M-K', type: 'manual', name: 'اجتماع التأكيد', date: '2026-12-11', grade: 'أولى ثانوي', status: 'open' },
        ];
        st.attendance = [
          { id: 'A-C', meetingId: 'M-C', studentId: 'S1', status: 'present' },
          { id: 'A-K', meetingId: 'M-K', studentId: 'S1', status: 'present' },
        ];
        st.auditLog = [];
        window.KTRole.set({ role: 'admin', servantId: 'V1', name: 'أمين الخدمة', active: true });
        ['reportFrom', 'reportTo', 'reportGrade'].forEach(id => { const el = document.getElementById(id); if (el) el.value = ''; });
        try { window.markAllDirty(); } catch (_) { }
        window.go('reports');
        window.refreshAll();
        return { meetings: (st.meetings || []).length, buttons: document.querySelectorAll('[data-meeting-delete]').length };
      });
      /* حفظ أولي: الصفوف تبقى في اللقطة، فالحذف بعد كده ليه معنى (فرق حقيقي مش صف عمره ما اتكتب) */
      await p.evaluate(() => window.KTData.commitQueued().then(() => null, () => null));
      await p.waitForTimeout(600);
      await p.waitForSelector('[data-meeting-delete="M-C"]', { timeout: 5000 }).catch(() => null);
      const pressed = await p.evaluate(() => { const b = document.querySelector('[data-meeting-delete="M-C"]'); if (!b) return false; b.click(); return true; });
      await p.waitForSelector('#askDialog[open]', { timeout: 5000 }).catch(() => null);
      const asked = await p.evaluate(() => !!document.querySelector('#askDialog[open]'));
      await p.evaluate(() => { const c = document.getElementById('askCancel'); if (c) c.click(); });
      await p.waitForTimeout(500);
      const afterCancel = await p.evaluate(() => ({
        inMemory: (window.KTData.state.meetings || []).some(m => m.id === 'M-C'),
        rowShown: !!document.querySelector('[data-meeting-delete="M-C"]'),
        attendance: (window.KTData.state.attendance || []).filter(a => a.meetingId === 'M-C').length,
      }));
      const marksAfterCancel = await readMark();
      /* نفس اللي بيحصل لما قراءة قديمة ما تشوفش الصف: الصف يغيب من الذاكرة، والنيّة لو فضلت
         هي اللي بتطلّع الحذف. */
      /* صف جديد كمان: يضمن إن الحفظ اللي بعده فيه عملية فعلية تتكتب، فالفحص مش بيمرّ على حفظ فاضي */
      await p.evaluate(() => {
        window.KTData.state.meetings = window.KTData.state.meetings.filter(m => m.id !== 'M-C');
        window.KTData.state.students.push({ id: 'S2', name: 'مريم', grade: 'أولى ثانوي', active: true });
      });
      /* نفس نداء الحفظ اللي التطبيق بيستخدمه (trySave): بيكتب الدفعة في المعاملة اللي بنقيسها */
      await p.evaluate(() => window.KTData.commitQueued().then(() => null, () => null));
      await p.waitForTimeout(800);
      const afterCancelWire = await readWire();
      const cancelDels = delsOf(afterCancelWire, 'meetings', 'M-C');
      const cancelAttDels = delsOf(afterCancelWire, 'attendance', 'A-C');
      /* الاتجاه التاني: التأكيد لسه بيسجّل النيّة وبيطلع عمليات الحذف. من غيره الفحص بيمرّ من
         غير ما يقيس حاجة. */
      await p.evaluate(() => { window.refreshAll(); const b = document.querySelector('[data-meeting-delete="M-K"]'); if (b) b.click(); });
      await p.waitForSelector('#askDialog[open]', { timeout: 5000 }).catch(() => null);
      const askedAgain = await p.evaluate(() => !!document.querySelector('#askDialog[open]'));
      const confirmed = await p.evaluate(() => { const ok = document.getElementById('askOk'); if (!ok) return false; ok.click(); return true; });
      await p.waitForTimeout(2000);
      const marksAfterConfirm = await readMark();
      const afterConfirm = await p.evaluate(() => ({
        gone: !(window.KTData.state.meetings || []).some(m => m.id === 'M-K'),
        attendance: (window.KTData.state.attendance || []).filter(a => a.meetingId === 'M-K').length,
        pending: (window.KTData.pendingInfo() || {}).count,
      }));
      const ok = hooked && seeded.buttons === 2 && pressed && asked
        && afterCancel.inMemory && afterCancel.rowShown && afterCancel.attendance === 1
        && marksAfterCancel.length === 0
        && afterCancelWire.length > 0 && cancelDels === 0 && cancelAttDels === 0
        && askedAgain && confirmed && afterConfirm.gone && afterConfirm.attendance === 0
        && marksOf(marksAfterConfirm, 'meetings', 'M-K') === 1 && marksOf(marksAfterConfirm, 'attendance', 'A-K') === 1
        && marksAfterConfirm.length === 2 && afterConfirm.pending > 0;
      return { ok, detail: JSON.stringify({ hooked, pressed, asked, afterCancel, marksAfterCancel, cancelDels, cancelAttDels, askedAgain, confirmed, marksAfterConfirm, afterConfirm, saveOps: afterCancelWire.length, seeded }) };
    });

    /* ---------- 2.11.6: حذف الجولة من جوه الجولة ----------
       الزرار كان في كارت الجولة في القايمة بس، والمستخدم بيدوّر عليه وهو فاتح الجولة نفسها.
       الفحص بيقيس وجوده في اللوحة، وغيابه عن الخادم، وإنه بيمسح بنفس التأكيد. */
    await step('I259', 'the round pane carries its own delete control: present for the ameen, absent for a servant, and it deletes with the confirm', async p => {
      await freshRoundPage(p);
      await seedRound(p, { items: 2, role: 'admin' });
      const adminPane = await p.evaluate(async () => {
        window.go('outreach');
        const t = document.querySelector('#outTabs [data-otab="rounds"]'); if (t) t.click();
        await new Promise(r => setTimeout(r, 600));
        if (window.KTRoundsUI && window.KTRoundsUI.open) window.KTRoundsUI.open('R-T1');
        await new Promise(r => setTimeout(r, 900));
        const tab = document.querySelector('[data-rd-tab="report"]'); if (tab) tab.click();
        await new Promise(r => setTimeout(r, 900));
        const pane = document.querySelector('#outRoundsPane');
        return { inPane: !!(pane && pane.querySelector('[data-rd-delete="R-T1"]')), cards: document.querySelectorAll('[data-rd-delete="R-T1"]').length };
      });
      const servantPane = await p.evaluate(async () => {
        window.KTRole.set({ role: 'servant', servantId: 'V1', name: 'خادم أول', active: true });
        window.go('outreach');
        const t = document.querySelector('#outTabs [data-otab="rounds"]'); if (t) t.click();
        await new Promise(r => setTimeout(r, 600));
        if (window.KTRoundsUI && window.KTRoundsUI.open) window.KTRoundsUI.open('R-T1');
        await new Promise(r => setTimeout(r, 900));
        const tab = document.querySelector('[data-rd-tab="report"]'); if (tab) tab.click();
        await new Promise(r => setTimeout(r, 900));
        const pane = document.querySelector('#outRoundsPane');
        return { inPane: !!(pane && pane.querySelector('[data-rd-delete]')) };
      });
      await p.evaluate(() => { window.KTRole.set({ role: 'admin', servantId: 'V1', name: 'أمين الخدمة', active: true }); window.refreshAll(); });
      await p.waitForTimeout(500);
      const clicked = await p.evaluate(async () => {
        window.go('outreach');
        const t = document.querySelector('#outTabs [data-otab="rounds"]'); if (t) t.click();
        await new Promise(r => setTimeout(r, 600));
        if (window.KTRoundsUI && window.KTRoundsUI.open) window.KTRoundsUI.open('R-T1');
        await new Promise(r => setTimeout(r, 900));
        const tab = document.querySelector('[data-rd-tab="report"]'); if (tab) tab.click();
        await new Promise(r => setTimeout(r, 900));
        const pane = document.querySelector('#outRoundsPane');
        const b = pane && pane.querySelector('[data-rd-delete="R-T1"]');
        if (!b) return false;
        b.click();
        return true;
      });
      await p.waitForSelector('#askDialog[open]', { timeout: 5000 }).catch(() => null);
      const asked = await p.evaluate(() => !!document.querySelector('#askDialog[open]'));
      await p.evaluate(() => { const ok = document.getElementById('askOk'); if (ok) ok.click(); });
      await p.waitForTimeout(2000);
      const after = await p.evaluate(() => ({ rounds: (window.KTData.state.rounds || []).length, items: (window.KTData.state.roundItems || []).length }));
      const ok = adminPane.inPane && servantPane.inPane === false && clicked && asked && after.rounds === 0 && after.items === 0;
      return { ok, detail: JSON.stringify({ adminPane, servantPane, clicked, asked, after }) };
    });

    /* I262: the boot path never clears. This boots the real db.js and data-service.js
       against tools/gate/fixtures/boot-probe/fake-server.js — the device states that used
       to make a boot wipe every table — and reads the kt_apply op list the app really sent.
       No Supabase project is involved: the fake answers in the page, and the context above
       aborts anything that is not this local server. */
    await step('I262', 'a boot never sends a clear: legacy-invalid and fresh-install both leave the round alone', async p => {
      const cases = [['legacy-invalid', 'legacy-invalid'], ['fresh-install', 'fresh-install']];
      const seen = [];
      for (const [name, wantStatus] of cases) {
        await p.goto(base + '/tools/gate/fixtures/boot-probe/page.html?case=' + name, { waitUntil: 'domcontentloaded', timeout: 20000 });
        await p.waitForFunction('window.__probeDone', null, { timeout: 30000 }).catch(() => null);
        const r = await p.evaluate(() => window.__probeDone || null);
        seen.push({
          name, wantStatus,
          migration: r && r.boot && r.boot.migration,
          clears: (r && r.clears) || ['<probe produced no result>'],
          rounds: r && r.after && r.after.roundsOnServer,
          items: r && r.after && r.after.itemsOnServer,
          error: r && r.error,
        });
      }
      const bad = seen.filter(x => x.error || x.migration !== x.wantStatus || x.clears.length || x.rounds !== 1 || x.items !== 1);
      return { ok: bad.length === 0, detail: JSON.stringify(seen) };
    });

    /* I176c: الشارة «بدون إنترنت» ما توسّعش الصفحة.
       المقيس على الموقع الحقيقي: على شاشة 412 كان عرض الصفحة 547، والشارة لوحدها 311 لأن
       white-space:nowrap من غير min-width:0 ولا overflow. النتيجة إن كل شاشة بتتبهدل أول ما
       النت يقطع، والشارة اللي المفروض تقول آخر مزامنة بتبقى سبب إن المستخدم ما يشوفش حاجة.
       المقارنة بعرض الشاشة نفسه — مش بـclientWidth — لأن المتصفح بيوسّع الـlayout viewport
       ويفضل scrollWidth = clientWidth وهو باين سليم، وده اللي خلّى العيب يعدي على طبقة
       متصفح شغالة أصلًا. */
    /* الفحوص دي بتشتغل في آخر الملف، وبعد فحوص تانية بتفتح صفحات fixtures — فمينفعش تفترض
       إن الصفحة الحالية هي التطبيق. كل واحد فيهم بيفتح التطبيق بنفسه الأول. */
    const gotoApp = async p => {
      await p.goto(base + '/', { waitUntil: 'domcontentloaded', timeout: 20000 });
      await p.waitForSelector('#dashboardView', { timeout: 15000 }).catch(() => null);
      await p.waitForTimeout(300);
    };
    const pillWidths = [360, 412, 768];
    const pillViews = ['dashboard', 'students', 'attendance'];
    const LONG_PILL = 'بدون إنترنت · آخر مزامنة ٢٥/١٢/٢٠٢٦، ١١:٥٩ م · ١٢ معلّق';
    const forcePill = async p => p.evaluate(LONG => {
      const b = document.getElementById('offlineBadge');
      if (b) { b.hidden = false; const s = b.querySelector('span'); if (s) s.textContent = LONG; }
      window.scrollTo(0, 0);
      return { sw: document.documentElement.scrollWidth, inner: window.innerWidth };
    }, LONG_PILL);

    await step('I176c', 'the offline pill cannot widen the page: every screen fits 360, 412 and 768 with the longest text', async p => {
      await gotoApp(p);
      const bad = [];
      try {
        for (const w of pillWidths) {
          await p.setViewportSize({ width: w, height: 900 });
          for (const v of pillViews) {
            try {
              await p.evaluate(vv => { try { window.go(vv); } catch (_) { } }, v);
              await p.waitForTimeout(80);
              const m = await forcePill(p);
              if (m.sw > w + 1) bad.push({ w, v, sw: m.sw, inner: m.inner });
            } catch (e) { bad.push({ w, v, threw: String(e && e.message || e).slice(0, 80) }); }
          }
        }
      } catch (e) { bad.push({ threw: String(e && e.message || e).slice(0, 120) }); }
      finally { try { await p.setViewportSize({ width: 390, height: 844 }); } catch (_) { } }
      return { ok: bad.length === 0, detail: JSON.stringify(bad.slice(0, 8)) };
    });

    /* I176f: البطاقة اللي بتسمّي اجتماع لازم تفتح نفس الاجتماع.
       «آخر اجتماع مسجل» كانت بتعرض «تجريبي · 25/12/2026» والزرار بتاعها يودّي لشاشة الحضور،
       والشاشة بتفتح افتراضي لوحدها (اجتماع اليوم/القادم) — فالمستخدم يشوف اجتماع ويفتح اجتماع
       تاني وياخد رسالة «لا يمكن تسجيل الحضور قبل موعد بداية الاجتماع». مُنتقيين مختلفين لنفس
       البطاقة. الفحص بيقارن المعرّف اللي البطاقة بتعد عليه بالمعرّف اللي الشاشة فتحته فعلًا. */
    await step('I176f', 'the last-recorded-meeting card opens the meeting it names', async p => {
      let card = {}, opened = {}, seedInfo = {}, clickMode = 'none', clickErr = '', onTop = '';
      try {
        /* البوابة ليها مساعد جاهز للحالة المسجّلة: linkPage + seedLinks بيعبّوا اجتماعات
           وحضور ودور. البطاقة محتاجة حضور مسجّل عشان تخرج من الحالة الفاضية، فبنستخدمه. */
        await linkPage(p);
        seedInfo = await seedLinks(p, 'admin');
        await p.evaluate(() => { try { window.go('dashboard'); } catch (_) { } });
        await p.waitForFunction(() => {
          const d = document.getElementById('lastMeetingDate');
          return !!d && !!d.textContent && d.textContent.indexOf('لا توجد اجتماعات') === -1;
        }, null, { timeout: 6000 }).catch(() => null);
        await p.waitForTimeout(150);
        card = await p.evaluate(() => {
          const btn = document.getElementById('lastMeetingBtn');
          const date = document.getElementById('lastMeetingDate');
          return {
            hasBtn: !!btn,
            id: btn ? (btn.dataset.meeting || '') : '',
            text: date ? (date.textContent || '').trim() : '',
          };
        });
        /* نفس علاج الشارة: الزرار ممكن يكون بره نافذة العرض أو مغطّى، فبنجيبه للنص
           ونسجّل سبب فشل الضغطة والشيء اللي فوقها بدل ما الفحص يفشل بلا سبب. */
        await p.evaluate(() => { try { document.getElementById('lastMeetingBtn').scrollIntoView({ block: 'center' }); } catch (_) { } });
        await p.waitForTimeout(150);
        try { await p.click('#lastMeetingBtn', { timeout: 8000 }); clickMode = 'pointer'; }
        catch (e) {
          clickErr = String(e && e.message || e).split('\n')[0].slice(0, 120);
          clickMode = (await p.evaluate(() => { const b = document.getElementById('lastMeetingBtn'); if (!b) return 'none'; b.click(); return 'synthetic'; }));
        }
        onTop = await p.evaluate(() => {
          const b = document.getElementById('lastMeetingBtn');
          if (!b) return 'no button';
          const r = b.getBoundingClientRect();
          const el = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          return el ? (el.id || (el.className && el.className.toString()) || el.tagName) : 'none';
        });
        await p.waitForTimeout(400);
        opened = await p.evaluate(() => {
          const sel = document.getElementById('meetingSelect');
          const id = sel ? sel.value : '';
          const m = (window.KTData && KTData.state && KTData.state.meetings || []).find(x => x.id === id);
          return { id, name: m ? m.name : '', view: document.querySelector('.view.active') ? document.querySelector('.view.active').id : '' };
        });
      } catch (e) { opened = { threw: String(e && e.message || e).slice(0, 90) }; }
      const sameId = !!card.id && card.id === opened.id;
      const names = !!card.text && !!opened.name && card.text.indexOf(opened.name) !== -1;
      return { ok: card.hasBtn && sameId && names, detail: JSON.stringify({ seedInfo, card, clickMode, clickErr, onTop, opened, sameId, names }) };
    });

    /* I176h: الحالة اللي مفيش فيها حضور مسجّل — الزرار لازم ينقل، وما ينفعش يرمي.
       إزالة data-go سابت الزرار من غير مستمع في الحالة دي (زرار حيّ مش بيعمل حاجة)، وأول
       محاولة لإصلاحها نادت دالة معرّفة بـconst بعد الفرع، فالحالة دي بقت ترمي TDZ جوه
       renderDashboard. الفحص بيعمل الحالة دي بالظبط: اجتماعات موجودة، مفيش حضور، ضغطة. */
    await step('I176h', 'with meetings but no recorded attendance the card still navigates, and nothing throws', async p => {
      let seen = {}, clickMode = 'none';
      try {
        await linkPage(p);
        await seedLinks(p, 'admin');
        await p.evaluate(() => {
          window.KTData.state.attendance = [];
          window.__errs = [];
          window.addEventListener('error', e => { try { window.__errs.push(String((e && e.message) || '')); } catch (_) { } });
          try { window.go('dashboard'); } catch (_) { }
        });
        await p.waitForFunction(() => {
          const d = document.getElementById('lastMeetingDate');
          return !!d && (d.textContent || '').indexOf('لا توجد اجتماعات') !== -1;
        }, null, { timeout: 6000 }).catch(() => null);
        const hadBtn = await p.evaluate(() => {
          const b = document.getElementById('lastMeetingBtn');
          if (b) delete b.dataset.meeting;
          return !!b;
        });
        await p.evaluate(() => { try { document.getElementById('lastMeetingBtn').scrollIntoView({ block: 'center' }); } catch (_) { } });
        await p.waitForTimeout(120);
        try { await p.click('#lastMeetingBtn', { timeout: 8000 }); clickMode = 'pointer'; }
        catch (_) { clickMode = await p.evaluate(() => { const b = document.getElementById('lastMeetingBtn'); if (!b) return 'none'; b.click(); return 'synthetic'; }); }
        await p.waitForTimeout(500);
        seen = await p.evaluate(() => ({
          view: document.querySelector('.view.active') ? document.querySelector('.view.active').id : '',
          errs: (window.__errs || []).slice(0, 3),
        }));
        seen.hadBtn = hadBtn;
      } catch (e) { seen = { threw: String(e && e.message || e).slice(0, 90) }; }
      const ok = seen.hadBtn && seen.view === 'attendanceView' && (seen.errs || []).length === 0;
      return { ok, detail: JSON.stringify({ clickMode, seen }) };
    });

    /* I176g: بطاقة بتسمّي اجتماع اتشال لازم ما تفتحش شاشة الحضور على اجتماع تاني.
       renderMeetingSelect بيبدّل أي معرّف مش معروف بالاجتماع الافتراضي، فالتنقّل بمعرّف ميت
       بيفتح اجتماع تاني وبيبان طبيعي — نفس عيب البطاقة الأصلي بس بصمت. الفحص بيحط معرّف
       مش موجود على الزرار، بيضغط، وبيتأكد إن الشاشة ما اتحركتش، والرسالة ظهرت، والشاشة ما فتحتش. */
    await step('I176g', 'a card naming a deleted meeting stays put and says so, instead of opening another meeting', async p => {
      let seen = {}, hadBtn = false, clickMode = 'none', clickErr = '';
      try {
        await linkPage(p);
        await seedLinks(p, 'admin');
        await p.evaluate(() => { try { window.go('dashboard'); } catch (_) { } });
        await p.waitForFunction(() => {
          const d = document.getElementById('lastMeetingDate');
          return !!d && !!d.textContent && d.textContent.indexOf('لا توجد اجتماعات') === -1;
        }, null, { timeout: 6000 }).catch(() => null);
        hadBtn = await p.evaluate(() => {
          const b = document.getElementById('lastMeetingBtn');
          const t = document.getElementById('toast');
          if (t) { t.classList.remove('show'); t.textContent = ''; }
          if (b) b.dataset.meeting = 'M-GONE-1';
          /* نسجّل كل نداء رسالة بنفسه: من غير ده ما نقدرش نفرّق بين «الحماية ردعت»
             و«الضغطة ما وصلتش أصلًا» — والفرق بينهم هو كل الفحص. */
          window.__toasts = [];
          if (!window.__toastWrapped) {
            window.__toastWrapped = true;
            const orig = window.toast;
            window.toast = function (m) { try { window.__toasts.push(String(m)); } catch (_) { } return orig.apply(this, arguments); };
          }
          return !!b;
        });
        await p.evaluate(() => { try { document.getElementById('lastMeetingBtn').scrollIntoView({ block: 'center' }); } catch (_) { } });
        await p.waitForTimeout(120);
        try { await p.click('#lastMeetingBtn', { timeout: 8000 }); clickMode = 'pointer'; }
        catch (e) {
          clickErr = String(e && e.message || e).split('\n')[0].slice(0, 100);
          clickMode = await p.evaluate(() => { const b = document.getElementById('lastMeetingBtn'); if (!b) return 'none'; b.click(); return 'synthetic'; });
        }
        await p.waitForTimeout(500);
        seen = await p.evaluate(() => {
          const t = document.getElementById('toast');
          const sel = document.getElementById('meetingSelect');
          return {
            view: document.querySelector('.view.active') ? document.querySelector('.view.active').id : '',
            toast: t ? (t.textContent || '') : '',
            toastShown: !!t && t.classList.contains('show'),
            calls: (window.__toasts || []).slice(-3),
            meetingSelect: sel ? sel.value : '',
          };
        });
      } catch (e) { seen = { threw: String(e && e.message || e).slice(0, 90) }; }
      const stayed = seen.view === 'dashboardView';
      const said = /ما بقاش موجود/.test((seen.toast || '') + ' ' + ((seen.calls || []).join(' ')));
      const noAttendance = !seen.meetingSelect;
      return { ok: hadBtn && stayed && said && noAttendance, detail: JSON.stringify({ hadBtn, clickMode, clickErr, seen, stayed, said, noAttendance }) };
    });

    await step('I176e', 'the full screen walk at 360, 412 and 768 stays inside the viewport, measured per screen', async p => {
      const views = ['dashboard', 'students', 'attendance', 'plans', 'outreach', 'rounds', 'contests', 'regularity', 'reports', 'settings', 'servants'];
      await gotoApp(p);
      const bad = [];
      let steps = 0;
      const mark = tag => {
        const rss = Math.round(process.memoryUsage().rss / 1048576);
        let pages = -1; try { pages = p.context().pages().length; } catch (_) { }
        console.log('[I176e] ' + tag + ' rss=' + rss + 'MB pages=' + pages);
        return { rss, pages };
      };
      try {
        mark('start');
        for (const w of pillWidths) {
          await p.setViewportSize({ width: w, height: 900 });
          for (const v of views) {
            steps++;
            try {
              await p.evaluate(vv => { try { window.go(vv); } catch (_) { } }, v);
              await p.waitForTimeout(80);
              const m = await forcePill(p);
              const mem = mark('w=' + w + ' v=' + v);
              if (m.sw > w + 1) bad.push({ w, v, sw: m.sw, inner: m.inner, rss: mem.rss });
            } catch (e) {
              bad.push({ w, v, threw: String(e && e.message || e).slice(0, 90) });
              mark('w=' + w + ' v=' + v + ' THREW');
            }
          }
        }
        mark('end');
      } catch (e) { bad.push({ threw: String(e && e.message || e).slice(0, 120) }); }
      finally { try { await p.setViewportSize({ width: 390, height: 844 }); } catch (_) { } }
      return { ok: bad.length === 0 && steps === pillWidths.length * views.length, detail: JSON.stringify({ steps, bad: bad.slice(0, 8) }) };
    });

    /* I176d: النص الكامل للشارة لازم يبقى متاح بلمسة فعلية، ومحسوب وقت اللمسة.
       القص بـellipsis حل مشكلة العرض، لكنه بيدفن وقت آخر مزامنة وعدد المعلّق ورا نص مقصوص.
       واللمسة لازم تكون فريشة: الرسم بيحصل على أحداث الاتصال بس، فاللي بيسجّل طول الاجتماع
       والنت قاطع كان هيشوف عدد متجمّد عند لحظة الانقطاع. الفحص بيغيّر العدد بعد الرسم،
       وبعدين يضغط، وبيتأكد إن الرسالة فيها العدد الجديد — مش إنها بس طويلة كفاية. */
    await step('I176d', 'tapping the truncated offline pill shows the full line, recomputed at tap time', async p => {
      await gotoApp(p);
      const c = p.context();
      let before = {}, after = {}, clicked = false, expectCount = '', clickErr = '', onTop = '', clickMode = 'none';
      try {
        await p.setViewportSize({ width: 360, height: 760 });
        /* الشارة في البوابة ملهاش عدد ولا وقت مزامنة، فبتطلع «بدون إنترنت» بس ومش بتتقصّ أصلًا.
           بنحقن مصدر العدد قبل الرسم: ثلاثة معلّق ووقت مزامنة، زي اللي بيحصل في اجتماع حقيقي. */
        await p.evaluate(() => {
          const D = window.KTData;
          if (!D || typeof D.pendingInfo !== 'function') return;
          if (!window.__ktOrigPending) window.__ktOrigPending = D.pendingInfo;
          const base = window.__ktOrigPending;
          window.__ktBasePending = base;
          D.pendingInfo = () => Object.assign({}, base(), { count: 3, records: 3, snapshot: { at: new Date().toISOString() } });
        });
        await c.setOffline(true);
        await p.evaluate(() => { try { window.dispatchEvent(new Event('offline')); } catch (_) { } });
        await p.waitForTimeout(400);
        before = await p.evaluate(() => {
          const b = document.getElementById('offlineBadge');
          const s = b && b.querySelector('span');
          return {
            visible: !!b && !b.hidden,
            text: b ? (b.innerText || '').replace(/\s+/g, ' ').trim() : '',
            title: b ? (b.title || '') : '',
            truncated: !!(s && s.scrollWidth > s.clientWidth + 1),
            countBeforeTime: !!b && (b.innerText || '').indexOf('معلّق') > -1 && (b.innerText || '').indexOf('معلّق') < (b.innerText || '').indexOf('آخر مزامنة'),
          };
        });
        /* عدد جديد بعد الرسم: ده اللي بيحصل فعليًا لما الخادم يسجّل والنت قاطع. */
        expectCount = await p.evaluate(() => {
          const D = window.KTData;
          if (!D || typeof D.pendingInfo !== 'function' || !window.__ktBasePending) return '';
          const base = window.__ktBasePending;
          D.pendingInfo = () => Object.assign({}, base(), { count: 7, records: 7, snapshot: { at: new Date().toISOString() } });
          return '7';
        });
        /* الشريط sticky وممكن يكون بره نافذة العرض، فبنجيبه للنص الأول. لو الضغطة الحقيقية
           لسه مش بتوصل، بنسجّل الطريقة اللي وصلت بيها بدل ما نخبّي الفرق. */
        await p.evaluate(() => { try { document.getElementById('offlineBadge').scrollIntoView({ block: 'center' }); } catch (_) { } });
        await p.waitForTimeout(150);
        try { await p.click('#offlineBadge', { timeout: 8000 }); clicked = true; clickMode = 'pointer'; }
        catch (e) {
          clickErr = String(e && e.message || e).split('\n')[0].slice(0, 120);
          clicked = await p.evaluate(() => { const b = document.getElementById('offlineBadge'); if (!b) return false; b.click(); return true; });
          clickMode = clicked ? 'synthetic' : 'none';
        }
        const onTop = await p.evaluate(() => {
          const b = document.getElementById('offlineBadge');
          if (!b) return 'no badge';
          const r = b.getBoundingClientRect();
          const el = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          return el ? (el.id || el.className || el.tagName) + '' : 'none';
        });
        await p.waitForTimeout(300);
        after = await p.evaluate(() => {
          const t = document.getElementById('toast');
          return { shown: !!t && t.classList.contains('show'), text: t ? (t.textContent || '') : '' };
        });
      } catch (e) { after = { shown: false, text: 'threw: ' + String(e && e.message || e).slice(0, 80) }; }
      finally {
        try { await p.evaluate(() => { if (window.__ktOrigPending && window.KTData) window.KTData.pendingInfo = window.__ktOrigPending; }); } catch (_) { }
        try { await c.setOffline(false); } catch (_) { }
        try { await p.setViewportSize({ width: 390, height: 844 }); } catch (_) { }
      }
      const fresh = !!expectCount && after.text.indexOf(expectCount + ' معلّق') !== -1;
      const ok = before.visible && before.truncated && before.countBeforeTime && clicked
        && after.shown && fresh && /بدون إنترنت/.test(after.text) && after.text.length >= (before.title || '').length;
      return { ok, detail: JSON.stringify({ before, clicked, clickMode, clickErr, onTop, after, expectCount, fresh }) };
    });

    /* I176f: البطاقة اللي بتسمّي اجتماع لازم تفتح نفس الاجتماع.
       «آخر اجتماع مسجل» كانت بتعرض «تجريبي · 25/12/2026» والزرار بتاعها يودّي لشاشة الحضور،
       والشاشة بتفتح افتراضي لوحدها (اجتماع اليوم/القادم) — فالمستخدم يشوف اجتماع ويفتح اجتماع
       تاني وياخد رسالة «لا يمكن تسجيل الحضور قبل موعد بداية الاجتماع». مُنتقيين مختلفين لنفس
       البطاقة. الفحص بيقارن المعرّف اللي البطاقة بتعد عليه بالمعرّف اللي الشاشة فتحته فعلًا. */
    await step('I11', 'no script error on any screen the gate visited', async () => {
      const bad = errors.filter(m => !/supabase|fetch|Failed to load resource|net::ERR/i.test(m));
      return { ok: bad.length === 0, detail: bad.slice(0, 3).join(' | ') };
    });

    /* I354: الحالة الفاضية في شاشة المخدومين على حسب الدور.
       الخادم كان بيقرا «أضف أول مخدوم أو استورد من الإعدادات» وهو مش قادر يعمل الاتنين. */
    await step('I354', 'a servant with no assigned members is told to ask the ameen instead of being told to import, and the filter-empty state still renders for both roles', async p => {
      await linkPage(p);
      await seedLinks(p, 'admin');
      const empty = async role => p.evaluate(r => {
        const st = window.KTData.state;
        st.students = [];
        window.KTRole.set({ role: r, servantId: 'V1', name: r === 'servant' ? 'خادم أول' : 'أمين الخدمة', active: true });
        window.KTStudentsUI.render([]);
        return { sub: (document.getElementById('sdSub') || {}).textContent || '', body: (document.getElementById('studentsList') || {}).textContent || '' };
      }, role);
      /* الحالة التانية: فيه مخدومين، لكن القايمة المفلترة فاضية — الحالة اللي الفحص
         القديم كان بيدّعي إنه بيقيسها وهو بيقارن نص ثابت بنفسه. */
      const filtered = async role => p.evaluate(r => {
        const st = window.KTData.state;
        st.students = [{ id: 'S1', name: 'أحمد', grade: 'أولى ثانوي', active: true }];
        window.KTRole.set({ role: r, servantId: 'V1', name: 'خ', active: true });
        window.KTStudentsUI.render([]);
        return (document.getElementById('studentsList') || {}).textContent || '';
      }, role);
      const sv = await empty('servant'), ad = await empty('admin');
      const f1 = await filtered('servant'), f2 = await filtered('admin');
      const okServant = /مسندوين ليك/.test(sv.sub) && /كلّم أمين الخدمة/.test(sv.body) && !/استورد/.test(sv.sub + sv.body) && !/إضافة مخدوم/.test(sv.body);
      const okAdmin = /استورد قائمة من Excel/.test(ad.sub) && /إضافة مخدوم/.test(ad.body);
      const okFilter = /لا توجد نتائج مطابقة/.test(f1) && /مسح الفلاتر/.test(f1) && /لا توجد نتائج مطابقة/.test(f2) && !/مسندوين ليك/.test(f1 + f2);
      return { ok: okServant && okAdmin && okFilter, detail: JSON.stringify({ servantSub: sv.sub.slice(0, 60), adminSub: ad.sub.slice(0, 50), filterServant: f1.slice(0, 40), filterAdmin: f2.slice(0, 40) }) };
    });

    /* I356: المسابقات للقراءة للخادم. الزرار ما بيتعرضش، والفعل نفسه بيترفض في الموزّع،
       وأمين الخدمة بيفضل عنده كل حاجة. */
    /* ---------- 2.11.67: الرجوع للمقدمة والتطبيق متفتح على نسخة محفوظة ---------- */
    await step('I463', 'coming back to the app on a saved copy, with the network back and no online event, reloads it so what another device changed is on screen', async () => {
      const res = await returnReloadCase(browser, base, {});
      const ok = res.booted && res.boot.fromSnapshot === true && res.boot.online === true
        && res.navigated === true
        && res.after && res.after.fromSnapshot === false && res.after.name === 'مينا من جهاز تاني'
        && res.errors.every(e => NET_SAID.test(e));
      return { ok, detail: JSON.stringify({ boot: res.boot, navigated: res.navigated, navs: res.navs, after: res.after, errs: res.errors }) };
    });

    await step('I464', 'the reload waits for work still on the device: with edits queued it does not reload, and with nothing queued it does', async () => {
      const blocked = await returnReloadCase(browser, base, { pending: true });
      const free = await returnReloadCase(browser, base, {});
      const ok = blocked.setup && blocked.setup.pending === 1 && blocked.navigated === false
        && blocked.after && blocked.after.pending === 0          /* اترفع بدل ما الصفحة تتحمّل */
        && blocked.after.name === 'مينا بعد التعديل'
        && free.navigated === true                               /* والفحص بيفرّق: من غير حارس بيتحمّل */
        && blocked.errors.every(e => NET_SAID.test(e)) && free.errors.every(e => NET_SAID.test(e));
      return { ok, detail: JSON.stringify({ blocked: { pending: blocked.setup && blocked.setup.pending, navigated: blocked.navigated, after: blocked.after }, free: { navigated: free.navigated } }) };
    });

    await step('I465', 'the reload waits for a half-written note and for an open dialog, and still happens when neither is there', async () => {
      const draft = await returnReloadCase(browser, base, { draft: true });
      const dlg = await returnReloadCase(browser, base, { dialog: true });
      const free = await returnReloadCase(browser, base, {});
      const ok = draft.setup && draft.setup.drafts >= 1 && draft.navigated === false
        && dlg.setup && dlg.setup.dialogOpen === true && dlg.navigated === false
        && free.navigated === true
        && draft.errors.every(e => NET_SAID.test(e)) && dlg.errors.every(e => NET_SAID.test(e)) && free.errors.every(e => NET_SAID.test(e));
      return { ok, detail: JSON.stringify({ draft: { drafts: draft.setup && draft.setup.drafts, navigated: draft.navigated }, dialog: { open: dlg.setup && dlg.setup.dialogOpen, navigated: dlg.navigated }, free: { navigated: free.navigated } }) };
    });

    await step('I466', 'the return reload happens once, not in a loop: a reload that lands back on a saved copy does not reload again', async () => {
      /* الشبكة «شغالة» (navigator.onLine) بس السحب مستحيل، فالتحميل بيرجع على نسخة محفوظة
         تاني — وده بالظبط اللي بيعمل حلقة لو مفيش علامة بتمنع التكرار. */
      const res = await returnReloadCase(browser, base, { keepBlocked: true, secondReturn: true, secondWaitMs: 5000 });
      const ok = res.booted && res.boot.fromSnapshot === true
        && res.navigated === true && res.navs === res.navsBefore + 1
        && res.secondNavigated === false && res.navs === res.navsBefore + 1
        && res.errors.every(e => NET_SAID.test(e));
      return { ok, detail: JSON.stringify({ boot: res.boot, navigated: res.navigated, secondNavigated: res.secondNavigated, navsBefore: res.navsBefore, navs: res.navs, errs: res.errors }) };
    });
    /* الصفحة اللي وقعت على نسخة محفوظة والشبكة «شغالة» وهي ميتة: العلامة بتحترق عند أول رجوع،
       ومفيش حدث online جاي لأن onLine كان true طول الوقت، فالتاب بيفضل قديم للأبد. أول رد ناجح
       من السيرفر بيشيل العلامة، فالرجوع اللي بعده بيجدّد — والصفحة اللي ما وصلتش لرد ما بتشيلش
       العلامة، فالحلقة لسه ممنوعة. */
    await step('I468', 'a tab that lands on a saved copy with the network up but dead does not loop, and reloads on the next return once the server has actually answered', async () => {
      const res = await returnReloadCase(browser, base, { keepBlocked: true, secondReturn: true, secondWaitMs: 5000, recover: true });
      const ok = res.booted && res.boot.fromSnapshot === true
        && res.navigated === true
        && res.secondNavigated === false
        && res.recovered === true && res.recoveredNavigated === true
        && res.errors.every(e => NET_SAID.test(e));
      /* الصفحة هنا بتقول إن مفيش اتصال، وده متوقع: السيناريو كله شبكة شغالة وميتة. الصمت مش
         المطلوب — المطلوب إن كل خطأ يكون جملة التطبيق نفسها، عشان TypeError شارد في الهاندلر
         ما يعدّيش. (I463–I466 لسه ما بتفحصش الأخطاء؛ الاتفاق ده بيتغيّر هنا الأول.) */
      return { ok, detail: JSON.stringify({ boot: res.boot, navigated: res.navigated, secondNavigated: res.secondNavigated, recovered: res.recovered, recoveredNavigated: res.recoveredNavigated, navsBefore: res.navsBefore, navs: res.navs, errs: res.errors }) };
    });

    /* نداء صغير بيرد على لينك متقطّع، والسحب بيفشل: ده مش دليل إن بيانات جديدة بتنزل. لو أي رد
       ناجح شال العلامة، تاب زي ده كان هيتجدّد في كل رجوع — وهي الشكوى اللي الشغل ده بدأ منها. */
    await step('I469', 'a call that answers while the pull fails does not clear the return flag: the tab renews only after a pull has actually succeeded', async () => {
      const res = await returnReloadCase(browser, base, { keepBlocked: true, secondReturn: true, secondWaitMs: 4000, recoverPull: true });
      const ok = res.booted && res.boot.fromSnapshot === true
        && res.navigated === true
        && res.secondNavigated === false
        && res.rpcWhilePullBlocked === true && res.navigatedAfterRpc === false
        && res.pullOk === true && res.navigatedAfterPull === true
        && res.errors.every(e => NET_SAID.test(e));
      return { ok, detail: JSON.stringify({ boot: res.boot, navigated: res.navigated, secondNavigated: res.secondNavigated, rpcOk: res.rpcWhilePullBlocked, navigatedAfterRpc: res.navigatedAfterRpc, pullOk: res.pullOk, navigatedAfterPull: res.navigatedAfterPull, navs: res.navs, errs: res.errors }) };
    });

    await step('I356', 'a servant can open a contest and read every tab, but every mutating action is refused and none of its buttons render in any mode, while the admin keeps them', async p => {
      await linkPage(p);
      await seedLinks(p, 'admin');
      await p.evaluate(() => {
        const st = window.KTData.state;
        st.settings = st.settings || {};
        st.settings.contests = [{ id: 'C-G', type: 'individual', name: 'مسابقة الفحص', from: '2026-12-01', to: '2026-12-31', rules: { present: 10, excused: 3, streakN: 4, streakBonus: 5 }, prizes: ['', '', ''], exams: [{ id: 'EX-G', name: 'اختبار', max: 20, points: 30 }], scores: {}, teams: [] }];
      });
      const MUT = ['new', 'del', 'edit-info', 'edit-rules', 'edit-prizes', 'add-exam', 'edit-exam', 'scores', 'save-scores', 'del-exam', 't-add', 't-edit', 't-new', 't-remove', 't-scan', 'sync-exam'];
      /* بيمشي على التلات مودات: القايمة، تفاصيل المسابقة، وتاب الاختبارات (اللي فيه edit-exam
         وsync-exam). الفحص القديم كان بيقيس القايمة بس، فغياب زرار مش موجود أصلًا كان بيتحسب
         «مخفي» — وقاعدة الدور ليه لو اتشالت كان هيفضل أخضر. */
      const sweep = async role => p.evaluate(async ({ r, mut }) => {
        const sleep = ms => new Promise(res => setTimeout(res, ms));
        window.KTRole.set({ role: r, servantId: 'V1', name: r === 'servant' ? 'خادم أول' : 'أمين الخدمة', active: true });
        location.hash = '#view=contests';
        const root = document.getElementById('contestsRoot');
        const seen = new Set(), shown = new Set(), probes = [];
        const isOpen = () => { const fd = document.getElementById('formDialog'); return !!(fd && (fd.open === true || fd.offsetParent !== null)); };
        /* في كل مود: بنسجّل اللي موجود ويظهر، وبعدها بندوس كل فعل تعديل موجود في المود ده.
           النداء لازم يحصل في نفس المود، لأن إعادة الرسم بتشيل أزرار المود التاني من الـDOM. */
        const step = async () => {
          mut.forEach(a => {
            const el = root.querySelector('[data-act="' + a + '"]');
            if (!el) return;
            seen.add(a);
            const cs = getComputedStyle(el);
            if (cs.display !== 'none' && cs.visibility !== 'hidden') shown.add(a);
          });
          for (const a of mut) {
            const el = root.querySelector('[data-act="' + a + '"]');
            if (!el) continue;
            const before = isOpen();
            el.click();
            await sleep(80);
            probes.push({ a, openedDialog: !before && isOpen() });
            if (isOpen()) { const c = document.querySelector('#formDialog button'); if (c) c.click(); await sleep(80); }
          }
        };
        /* نرجع للقايمة الأول: المود محفوظ في حالة الموديول من الفحص اللي قبله */
        for (let i = 0; i < 3; i++) { const b = root.querySelector('[data-act="back"]'); if (!b) break; b.click(); await sleep(120); }
        window.KTContestUI.render(); await step();                       /* القايمة */
        const openBtn = root.querySelector('[data-act="open"]');
        if (openBtn) { openBtn.click(); await sleep(150); await step(); }  /* تفاصيل */
        const examsTab = root.querySelector('[data-act="tab"][data-id="exams"]');
        if (examsTab) { examsTab.click(); await sleep(150); await step(); }
        const rulesTab = root.querySelector('[data-act="tab"][data-id="rules"]');
        if (rulesTab) { rulesTab.click(); await sleep(150); await step(); }
        return { seen: [...seen], shown: [...shown], probes };
      }, { r: role, mut: MUT });
      const sv = await sweep('servant');
      const ad = await sweep('admin');
      const keyActs = ['new', 'edit-exam', 'del', 'scores', 'add-exam'];
      const okServant = sv.shown.length === 0 && keyActs.every(a => sv.seen.indexOf(a) !== -1)
        && sv.probes.length === sv.seen.length && sv.probes.every(x => !x.openedDialog);
      const okAdmin = ad.shown.indexOf('new') !== -1 && ad.shown.indexOf('edit-exam') !== -1 && ad.shown.indexOf('del') !== -1 && ad.shown.length >= 8;
      return { ok: okServant && okAdmin, detail: JSON.stringify({ servantSeen: sv.seen.length, servantShown: sv.shown, adminShown: ad.shown, probes: sv.probes.map(x => x.a + ':' + (x.openedDialog ? 'OPENED' : 'refused')) }) };
    });

    /* I357: فتح مسابقة عند الخادم ما بيسألش السيرفر عن نتائج ولا بيحفظ.
       syncOnline بتحفظ settings.contests لما تلاقي تغيير، والسيرفر بيرفض ده للخادم — فكان
       فتح مسابقة عادية بيطلّع «السيرفر رفض» ويسيب الحالة المحلية متعدّلة. */
    await step('I357', 'a servant opening a contest with an online exam asks the server for nothing and saves nothing, while the admin still syncs', async p => {
      await linkPage(p);
      await seedLinks(p, 'admin');
      const run = async role => p.evaluate(async r => {
        const st = window.KTData.state;
        st.settings = st.settings || {};
        st.settings.contests = [{ id: 'C-S', type: 'individual', name: 'مسابقة متزامنة', from: '2026-12-01', to: '2026-12-31', rules: { present: 10, excused: 3, streakN: 4, streakBonus: 5 }, prizes: ['', '', ''], exams: [{ id: 'EX-S', examId: 'EX-ONLINE', online: true, name: 'اختبار', max: 20, points: 30 }], scores: {}, teams: [] }];
        let saves = 0, asks = 0;
        const realTry = window.trySave;
        window.trySave = function () { saves++; return realTry.apply(this, arguments); };
        const realExam = window.KTDB.examResults;
        window.KTDB.examResults = async function () { asks++; return { attempts: [{ studentId: 'S1', score: 18 }] }; };
        window.KTRole.set({ role: r, servantId: 'V1', name: r === 'servant' ? 'خادم أول' : 'أمين الخدمة', active: true });
        location.hash = '#view=contests';
        const root = document.getElementById('contestsRoot');
        for (let i = 0; i < 3; i++) { const b = root.querySelector('[data-act="back"]'); if (!b) break; b.click(); await new Promise(res => setTimeout(res, 100)); }
        window.KTContestUI.render();
        const openBtn = root.querySelector('[data-act="open"]');
        if (openBtn) openBtn.click();
        await new Promise(res => setTimeout(res, 500));
        window.trySave = realTry; window.KTDB.examResults = realExam;
        return { saves, asks };
      }, role);
      const sv = await run('servant');
      const ad = await run('admin');
      return { ok: sv.saves === 0 && sv.asks === 0 && ad.asks > 0, detail: JSON.stringify({ servant: sv, admin: ad }) };
    });

    /* الفحص ده بيزرع جلسة صورية عشان يشوف جسم الطلب، فبيتشغّل بعد فحص الأخطاء
       (I11) عشان ما يلوّثش سجل أخطاء الشاشات اللي قبله. */
    /* I346: نقط المسابقة لازم توصل للسيرفر في العملية اللي التطبيق بيبعتها فعلًا.
       الفحص الأول كان بيبني العملية بنفسه ويحفظها في بديل قاعدة البيانات، فكان بيثبت إن
       محرّك الحساب شغال — مش إن مسار الحفظ بيبعت النقط. عشان كده انحدار في مسار حفظ
       الإعدادات كان بيعدّي وهو أخضر. الفحص ده بيقرا جسم الطلب من الشبكة نفسها، وبيثبت
       كمان إن جهاز تاني بيحسب نفس النقط من نفس العملية. */
    await step('I346', 'a saved score reaches the server in the op the app actually sends, and a second device computes the same points from that op', async p => {
      /* الطبقة دي بتقطع كل طلبات supabase، فالتطبيق بيعتبر نفسه بلا جلسة ومش بيبعت خالص.
         بنزرع جلسة صورية في مخزن supabase نفسه قبل ما الصفحة تفتح، فمسار الإرسال الحقيقي
         بيشتغل والطلب نفسه بيتعترض تحت. */
      await p.addInitScript(() => {
        try {
          const now = Math.floor(Date.now() / 1000);
          localStorage.setItem('sb-ljucxyyfyuyybrlvhawm-auth-token', JSON.stringify({
            access_token: 'gate-token', token_type: 'bearer', expires_in: 3600, expires_at: now + 3600,
            refresh_token: 'gate-refresh',
            user: { id: 'u-gate', aud: 'authenticated', role: 'authenticated', email: 'gate@test' },
          }));
        } catch (_) { }
      });
      await linkPage(p);
      const hasSession = await p.evaluate(async () => { try { const s = await window.KTDB.session(); return !!(s && s.user && s.user.id); } catch (_) { return false; } });
      await seedLinks(p, 'admin');
      const contest = {
        id: 'C-GATE', type: 'individual', name: 'مسابقة الفحص', from: '2026-12-01', to: '2026-12-31',
        rules: { present: 10, excused: 3, streakN: 4, streakBonus: 5 }, prizes: ['', '', ''],
        exams: [{ id: 'EX-GATE', name: 'اختبار', max: 20, points: 30 }],
        scores: { 'EX-GATE': { S1: 20, S2: 10 } }, teams: [],
      };
      const bodies = [];
      await p.route('**/rest/v1/rpc/kt_apply', async route => {
        bodies.push(route.request().postData() || '');
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, applied: 1, revs: [], conflicts: [], ignored: [], unknownBase: [] }) });
      });
      const seeded = await p.evaluate(c => { const st = window.KTData.state; st.settings = st.settings || {}; st.settings.contests = [c]; return true; }, contest);
      const saved = await p.evaluate(async () => { const r = await window.KTData.commitQueued(); return { ok: !!(r && r.ok), kind: (r && r.kind) || '', pending: (r && r.pending) || 0 }; });
      try { await p.unroute('**/rest/v1/rpc/kt_apply'); } catch (_) { }
      let op = null;
      for (const b of bodies) {
        try {
          const j = JSON.parse(b);
          const hit = (j && Array.isArray(j.ops) ? j.ops : []).find(o => o && o.s === 'settings' && o.id === 'contests');
          if (hit) op = hit;
        } catch (_) { }
      }
      const carried = op && Array.isArray(op.v) && op.v[0] && op.v[0].scores && op.v[0].scores['EX-GATE'] ? op.v[0].scores['EX-GATE'] : null;
      const cmp = carried ? await p.evaluate(v => {
        const pick = rows => { const x = rows.find(y => y.student && y.student.id === 'S1'); return x ? { total: x.total, rank: x.rank } : null; };
        const st = window.KTData.state;
        const here = pick(window.KTContest.compute(st.settings.contests[0], st).rows);
        const there = pick(window.KTContest.compute(JSON.parse(JSON.stringify(v))[0], st).rows);
        return { here, there };
      }, [op.v[0]]) : { here: null, there: null };
      const same = !!(cmp.here && cmp.there && cmp.here.total === cmp.there.total && cmp.here.rank === cmp.there.rank);
      return {
        ok: hasSession && seeded && saved.ok && !!carried && carried.S1 === 20 && same,
        detail: JSON.stringify({ hasSession, saved, bodies: bodies.length, carried: carried ? { S1: carried.S1, S2: carried.S2 } : null, here: cmp.here, there: cmp.there }),
      };
    });

    /* ---------- 2.11.x: الامتحان الحقيقي، والرجوع للمقدمة ---------- */
    await step('I460', 'a student starts a real exam, answers it, and submits it from the page: the answers reach the server and the score comes back', async () => {
      const res = await studentExamCase(browser, base, { secondsLeft: 600, pick: [[0, 1], [1, 0]], auto: false });
      const a = res.submitAnswers || {}, s = res.saveAnswers || {};
      const ok = res.seen.home && res.seen.questions === 2 && res.seen.selected === 2
        && !!res.saveAnswers && s['0'] === 1 && s['1'] === 0            /* الحفظ التلقائي وصل بإجاباته */
        && res.dialogs.length === 1 && /تسلّم/.test(res.dialogs[0] || '')
        && res.submitAttempt === 'A-GATE-1' && a['0'] === 1 && a['1'] === 0
        && /2 \/ 2/.test(res.seen.result) && !res.pageErrors.length;
      return { ok, detail: JSON.stringify({ seen: res.seen, dialogs: res.dialogs, saved: res.saveAnswers, sent: res.submitAnswers, attempt: res.submitAttempt, errs: res.pageErrors.slice(0, 2) }) };
    });

    /* Cancelling the confirmation has to stop the submit. The step above pins that the dialog
       appears and accepts it, so a change that made the confirmation decorative would submit a
       student's paper against their will and every check would stay green. The button matters as
       much as the payload: without it this could pass on a page that hung instead of declining. */
    await step('I467', 'cancelling the confirmation stops the submit: nothing reaches the server, the questions stay, and the button comes back to its own label', async () => {
      const res = await studentExamCase(browser, base, { secondsLeft: 600, pick: [[0, 1], [1, 0]], auto: false, dismiss: true });
      const after = res.seen.after || {};
      const ok = res.dialogs.length === 1 && /تسلّم/.test(res.dialogs[0] || '')
        && res.submitAttempt === '' && res.submitAnswers === null
        && res.seen.questions === 2 && after.questions === 2
        && after.disabled === false && !!after.btn && after.btn === res.seen.btnBefore
        && !res.pageErrors.length;
      return { ok, detail: JSON.stringify({ dialogs: res.dialogs, attempt: res.submitAttempt, sent: res.submitAnswers, before: res.seen.btnBefore, after, errs: res.pageErrors.slice(0, 2) }) };
    });

    /* I514: خادم مش متوزّع في الاجتماع ما يتعرضش لكشف فارغ وأزرار ميتة.
       الشاشة كانت بتعرض دايرة 0% مكتوب عليها «تم التسجيل»، وخمس كروت صفر،
       وبحث، وفلاتر، وشريط حفظ معطّل — والجملة الوحيدة اللي بتقول السبب كانت
       آخر حاجة تحت. اللي مش مسموح له يسجّل ما يتعرضش له شغل يسجّله. */
    const unBoot = async p => {
      const ready = await p.evaluate(() => !!(window.KTData && window.KTData.state && window.KTAttendance && window.KTRole));
      if (ready) return;
      await p.goto(base + '/', { waitUntil: 'domcontentloaded', timeout: 20000 });
      await p.waitForFunction(() => !!(window.KTData && window.KTData.state && window.KTAttendance && window.KTRole), { timeout: 20000 });
    };
    const unSetup = async (p, assigned) => p.evaluate(asg => {
      const st = window.KTData.state, A = window.KTAttendance;
      A.discardPending();
      if (!st.students.some(s => s.id === 'S-UN-1')) st.students.push({ id: 'S-UN-1', name: 'مخدوم اختبار', grade: 'أولى ثانوي', active: true, education: '' });
      const id = asg ? 'M-UN-ASSIGNED' : 'M-UN-NONE';
      if (!st.meetings.some(m => m.id === id)) st.meetings.push({
        id, date: '2027-01-15', type: 'weekly', grade: '', status: 'upcoming', lifecycle: 'preparing',
        name: 'اجتماع ' + id,
        segments: [{ id: 'G-UN-1', title: 'الدرس', servantId: asg ? 'SV-UN' : 'SV-OTHER', servantName: '' }],
        classAssignments: [],
      });
      window.KTRole.set({ role: 'servant', name: 'خادم اختبار', servantId: 'SV-UN' });
      window.KTDiag.go('attendance');
      return id;
    }, assigned);
    const unState = async (p, id) => p.evaluate(async mid => {
      let sel = document.getElementById('meetingSelect');
      if (!sel) return { error: 'no select' };
      /* الصفحة ممكن تكون جاية من فحص تاني ومعاها اختيار قديم: نعيد رسم الشاشة
         قبل ما نختار، وإلا الاختيار الجديد ما بيلاقيش خياره وما بيتغيرش الاجتماع. */
      if (![...sel.options].some(o => o.value === mid)) { window.KTAttendance.render(); sel = document.getElementById('meetingSelect'); }
      sel.value = mid;
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      /* 400ms: مراقب meetings-pro بيرسم دايرة «تم التسجيل» بعد الرسم، والفحص لازم
         يستنى دورة المراقب دي وإلا بيقيس لحظة قبل ما العيب يظهر. */
      await new Promise(r => setTimeout(r, 400));
      if (window.KTAttendance.currentMeetingId && window.KTAttendance.currentMeetingId() !== mid) {
        window.KTAttendance.setMeeting(mid);
        window.KTAttendance.render();
        await new Promise(r => setTimeout(r, 150));
      }
      const vis = el => !!el && !el.hidden && el.getBoundingClientRect().height > 0;
      const q = s => document.querySelector(s);
      const note = document.getElementById('attUnassignedNote');
      const lock = document.getElementById('attLockBanner');
      return {
        noteVisible: vis(note), noteText: note ? (note.textContent || '').trim() : '',
        summaryVisible: vis(q('#attSummary')),
        searchVisible: vis(q('.att-search')),
        toolbarVisible: vis(q('.attendance-toolbar')),
        selectBarVisible: vis(q('.att-select-bar')),
        saveVisible: vis(q('.save-row')),
        rows: document.querySelectorAll('#attendanceRoster [data-sid]').length,
        noteBeforeLock: !!(note && lock && (note.compareDocumentPosition(lock) & Node.DOCUMENT_POSITION_FOLLOWING)),
        qrVisible: vis(document.getElementById('qrScanBtn')),
        dialVisible: vis(document.getElementById('attProg')),
        dialNotHidden: (function () { const el = document.getElementById('attProg'); return el ? el.hidden !== true : true; })(),
        dialText: (document.getElementById('attProg') || {}).innerText || '',
      };
    }, id);

    await step('I514', 'a servant who is not placed in the meeting sees the reason and nothing that invites a tap: no 0% dial, no stat cards, no search, no chips, no select-all, no save bar, and the reason sits above the not-started banner', async p => {
      await unBoot(p);
      const id = await unSetup(p, false);
      const r = await unState(p, id);
      return {
        ok: r.noteVisible && /مش متوزّع/.test(r.noteText) && !r.summaryVisible && !r.searchVisible
          && !r.toolbarVisible && !r.selectBarVisible && !r.saveVisible && !r.qrVisible && !r.dialVisible
          && r.rows === 0 && r.noteBeforeLock,
        detail: JSON.stringify(r),
      };
    });

    await step('I514', 'the same servant on a meeting he is placed in gets the full screen back, and an admin keeps it on both', async p => {
      const mine = await unState(p, await unSetup(p, true));
      const admin = await p.evaluate(async mid => {
        window.KTRole.set({ role: 'admin', name: 'أمين الخدمة', servantId: '' });
        let sel = document.getElementById('meetingSelect');
        if (![...sel.options].some(o => o.value === mid)) { window.KTAttendance.render(); sel = document.getElementById('meetingSelect'); }
        sel.value = mid; sel.dispatchEvent(new Event('change', { bubbles: true }));
        await new Promise(r => setTimeout(r, 150));
        if (window.KTAttendance.currentMeetingId && window.KTAttendance.currentMeetingId() !== mid) {
          window.KTAttendance.setMeeting(mid); window.KTAttendance.render();
          await new Promise(r => setTimeout(r, 150));
        }
        const vis = el => !!el && !el.hidden && el.getBoundingClientRect().height > 0;
        const q = s => document.querySelector(s);
        return {
          noteVisible: vis(document.getElementById('attUnassignedNote')),
          summaryVisible: vis(q('#attSummary')), searchVisible: vis(q('.att-search')),
          toolbarVisible: vis(q('.attendance-toolbar')), selectBarVisible: vis(q('.att-select-bar')),
          saveVisible: vis(q('.save-row')), qrVisible: vis(document.getElementById('qrScanBtn')),
          /* الدايرة بتتولد على rAF، فوجودها مش حتمي في صفحة مش بترسم؛ اللي يهم هنا
             إنها ما تكونش مخفية لحد عنده صفوف. */
          dialNotHidden: (function () { const el = document.getElementById('attProg'); return el ? el.hidden !== true : true; })(),
          rows: document.querySelectorAll('#attendanceRoster [data-sid]').length,
        };
      }, 'M-UN-NONE');
      /* الفحص بيسيب الصفحة زي ما لاقاها: المخدوم والاجتماعين اللي زرعهم بيخرجوا */
      const cleaned = await p.evaluate(() => {
        const st = window.KTData.state;
        st.students = st.students.filter(s => s.id !== 'S-UN-1');
        st.meetings = st.meetings.filter(m => m.id !== 'M-UN-NONE' && m.id !== 'M-UN-ASSIGNED');
        window.KTRole.set({ role: 'admin', name: 'أمين الخدمة', servantId: '' });
        window.KTAttendance.render();
        return { students: st.students.filter(s => s.id === 'S-UN-1').length, meetings: st.meetings.filter(m => /^M-UN-/.test(m.id)).length };
      });
      const full = r => r.summaryVisible && r.searchVisible && r.toolbarVisible && r.selectBarVisible && r.saveVisible && r.qrVisible && r.rows > 0;
      /* وجود الدايرة على rAF مش حتمي؛ اللي بنقيسه إنها ما تكونش مخفية لحد عنده صفوف */
      const dialOk = r => r.dialNotHidden === true;
      return {
        ok: !mine.noteVisible && full(mine) && dialOk(mine)
          && !admin.noteVisible && full(admin) && dialOk(admin)
          && cleaned.students === 0 && cleaned.meetings === 0,
        detail: JSON.stringify({ mine, admin, cleaned }),
      };
    });

    /* I515: الخادم ما يشوفش «توزيعة الفقرات» — لا تاب في الاجتماع ولا زرار على الرئيسية.
       التوزيعة بيعدّلها أمين الخدمة بس (kt__servant_check بيرفض أي تغيير في meetings غير
       lifecycle وattendanceCompletedAt)، فالشاشة كانت بتفتح له ويشتغل ويتبهدل عند الحفظ. */
    const distState = async (p, asAdmin) => p.evaluate(async adm => {
      const st = window.KTData.state;
      if (!st.meetings.some(m => m.id === 'M-DIST-1')) st.meetings.push({
        id: 'M-DIST-1', date: '2027-01-15', type: 'weekly', grade: '', status: 'upcoming', lifecycle: 'preparing',
        name: 'اجتماع التوزيعة', segments: [{ id: 'G-D-1', title: 'الدرس', servantId: 'SV-OTHER', servantName: '' }], classAssignments: [],
      });
      window.KTRole.set(adm ? { role: 'admin', name: 'أمين الخدمة', servantId: '' } : { role: 'servant', name: 'خادم اختبار', servantId: 'SV-OTHER' });
      /* الطريق الحقيقي: plan.js بيتحمّل وقت الحاجة زي openPlanLazy ما بيعمل */
      /* شريط التبويبات ممكن يكون متساب من فحص قبله: نمسحه عشان نقيس الشريط اللي إحنا فتحناه */
      document.querySelectorAll('.meeting-tabs').forEach(n => n.remove());
      if (window.KTLoad && window.KTLoad.need) { try { await window.KTLoad.need('plans'); } catch (e) { /* الشبكة في الهارنس */ } }
      if (typeof window.go === 'function') window.go('plans');
      if (typeof window.openPlan === 'function') window.openPlan('M-DIST-1');
      else if (window.KTMeetingsUI && window.KTMeetingsUI.openTab) await window.KTMeetingsUI.openTab('M-DIST-1', 'info');
      await new Promise(r => setTimeout(r, 600));
      const tabs = [...document.querySelectorAll('.meeting-tabs [data-mtab]')].map(b => b.dataset.mtab);
      if (window.KTDiag) window.KTDiag.go('dashboard');
      await new Promise(r => setTimeout(r, 400));
      const plan = document.getElementById('openNextPlan');
      return { tabs, planBtn: !!plan && !plan.hidden && plan.getBoundingClientRect().height > 0,
               planDbg: plan ? { hidden: plan.hidden, display: plan.style.display, h: Math.round(plan.getBoundingClientRect().height), cls: plan.className } : null };
    }, asAdmin);

    await step('I515', 'a servant never sees «توزيعة الفقرات»: no tab in the meeting and no button on the dashboard, because the server refuses that edit at save', async p => {
      await unBoot(p);
      const sv = await distState(p, false);
      const adm = await distState(p, true);
      const cleaned = await p.evaluate(() => {
        const st = window.KTData.state;
        st.meetings = st.meetings.filter(m => m.id !== 'M-DIST-1');
        window.KTRole.set({ role: 'admin', name: 'أمين الخدمة', servantId: '' });
        return st.meetings.filter(m => m.id === 'M-DIST-1').length;
      });
      return {
        ok: !sv.tabs.includes('distribution') && !sv.planBtn
          && adm.tabs.includes('distribution') && adm.planBtn === true && cleaned === 0,
        detail: JSON.stringify({ sv, adm, cleaned }),
      };
    });

    /* I517: «فقرات الاجتماع الجديد» بيعدّلها أمين الخدمة بس — settings.segmentTemplate
       مش في settings_write، فالسيرفر بيرفض حفظ الخادم. الزرار كان ظاهر له. */
    const segTplState = async (p, asAdmin) => p.evaluate(async adm => {
      window.KTRole.set(adm ? { role: 'admin', name: 'أمين الخدمة', servantId: '' } : { role: 'servant', name: 'خادم اختبار', servantId: 'SV-UN' });
      if (typeof window.go === 'function') window.go('settings');
      await new Promise(r => setTimeout(r, 500));
      const b = document.getElementById('tplSegmentsBtn');
      const shown = !!b && b.getBoundingClientRect().height > 0 && getComputedStyle(b).display !== 'none';
      return { shown, cls: b ? b.className : null };
    }, asAdmin);

    await step('I517', 'a servant cannot reach the segment-template editor from settings, and an admin still can', async p => {
      await unBoot(p);
      const sv = await segTplState(p, false);
      const adm = await segTplState(p, true);
      const back = await p.evaluate(() => { window.KTRole.set({ role: 'admin', name: 'أمين الخدمة', servantId: '' }); return true; });
      return { ok: !sv.shown && adm.shown && back, detail: JSON.stringify({ sv, adm }) };
    });

    /* I522: الاستثناء المشتق في الاتجاهين — تعديل الاجتماع اللي مصدره lifecycle أو
       attendanceCompletedAt مش شغل المستخدم (ما بيكبّرش «n معلّق»)، وتعديل زي الاسم شغل
       المستخدم (بيكبّره). الفحص بيقيس الفرق من بره، من pendingInfo. */
    await step('I522', 'the derived-operation predicate answers both ways: a meeting change that is only lifecycle or attendanceCompletedAt is derived, a name change is not', async p => {
      await linkPage(p);
      const r = await p.evaluate(() => {
        const f = window.KTData.__onlyLifecycleChanged;
        if (typeof f !== 'function') return { missing: true };
        const base = { id: 'M-X', name: 'اجتماع', lifecycle: 'in_progress', attendanceCompletedAt: null, grade: 'أولى ثانوي' };
        const j = o => JSON.stringify(o);
        const cases = {
          lifecycleOnly: f(j(base), j(Object.assign({}, base, { lifecycle: 'completed' }))),
          completedAtOnly: f(j(base), j(Object.assign({}, base, { attendanceCompletedAt: '2027-01-02T10:00:00Z' }))),
          nameChanged: f(j(base), j(Object.assign({}, base, { name: 'اسم تاني' }))),
          both: f(j(base), j(Object.assign({}, base, { lifecycle: 'completed', name: 'اسم تاني' }))),
          identical: f(j(base), j(base)),
        };
        return cases;
      });
      const ok = !r.missing && r.lifecycleOnly === true && r.completedAtOnly === true
        && r.nameChanged === false && r.both === false && r.identical === true;
      return { ok, detail: JSON.stringify(r) };
    });

await step('I521', 'three marks read as three pending things, not four operations, and the badge says the same number', async p => {
      await linkPage(p);
      await seedLinks(p, 'admin');
      const r = await p.evaluate(async () => {
        const st = window.KTData.state;
        st.attendance = [];
        const m = st.meetings.find(x => x.id === 'M-T1');
        m.lifecycle = 'preparing'; delete m.attendanceCompletedAt;
        try { window.markAllDirty(); } catch (_) { }
        await window.KTData.commitQueued();
        window.go('attendance'); window.KTAttendance.setMeeting('M-T1'); window.KTAttendance.render();
        await new Promise(r2 => setTimeout(r2, 300));
        const A = window.KTAttendance;
        const infoBefore = window.KTData.pendingInfo();
        const baseKeys = new Set(window.KTData.__pendingOps().map(o => o.s + '|' + String(o.id) + '|' + String(o.o)));
        const saved = A.__savedMap();
        A.__setStatus('S1', 'present', saved);
        A.__setStatus('S2', 'absent', saved);
        A.__setStatus('S3', 'excused', saved);
        await A.__save();
        await new Promise(r2 => setTimeout(r2, 500));
        const info = window.KTData.pendingInfo();
        /* الطابور مشترك بين الفحوص (IndexedDB واحدة): اللي بيتقاس هو اللي الفحص ده عمله */
        const fresh = window.KTData.__pendingOps().filter(o => !baseKeys.has(o.s + '|' + String(o.id) + '|' + String(o.o)));
        const freshMarks = new Set(fresh.filter(o => o.s === 'attendance').map(o => String(o.id))).size;
        const badge = document.getElementById('offlineBadge');
        const text = badge ? (badge.textContent || '') : '';
        return { countBefore: infoBefore.count, recordsBefore: infoBefore.records, count: info.count, records: info.records, marks: info.marks, freshMarks, text };
      });
      const dCount = r.count - r.countBefore;
      const dRecords = r.records - r.recordsBefore;
      const said = new RegExp(String(r.records) + '\\s*معلّق').test(r.text || '');
      const ok = r.freshMarks === 3 && dRecords === 3 && dCount === 4 && said;
      return { ok, detail: JSON.stringify(r) };
    });

    /* I519: اجتماع ملغي (أو منتهي) السيرفر بيرفض أي تعديل حضور عليه. الشاشة كانت بتقول
       «تم الحفظ» والرفض ييجي بعدين كإشعار منفصل. دلوقتي بتقول لفظ السيرفر نفسه قبل أي كتابة. */
    await step('I519', 'a cancelled or finished meeting refuses the mark at save time, with the server wording, and queues nothing', async p => {
      await linkPage(p);
      await seedLinks(p, 'admin');
      const r = await p.evaluate(async () => {
        const toasts = [];
        const realToast = window.toast;
        window.toast = function (t) { toasts.push(String(t)); return realToast.apply(this, arguments); };
        window.KTData.state.meetings.find(m => m.id === 'M-T1').status = 'cancelled';
        window.go('attendance'); window.KTAttendance.setMeeting('M-T1'); window.KTAttendance.render();
        await new Promise(r2 => setTimeout(r2, 300));
        const A = window.KTAttendance;
        const baseline = new Set(window.KTData.__pendingOps().map(o => o.s + '|' + String(o.id) + '|' + String(o.o)));
        const rowsBefore = (window.KTData.state.attendance || []).filter(a => a.meetingId === 'M-T1' && a.studentId === 'S1').length;
        A.__setStatus('S1', 'present', A.__savedMap());
        await A.__save();
        await new Promise(r2 => setTimeout(r2, 300));
        const ops = window.KTData.__pendingOps().filter(o => !baseline.has(o.s + '|' + String(o.id) + '|' + String(o.o)) && o.s === 'attendance' && o.rec && o.rec.studentId === 'S1');
        const rows = (window.KTData.state.attendance || []).filter(a => a.meetingId === 'M-T1' && a.studentId === 'S1').length;
        window.toast = realToast;
        return { toasts, ops: ops.length, rowsBefore, rows, pending: A.pendingCount() };
      });
      const said = (r.toasts || []).some(t => t.indexOf('الاجتماع مُنهى أو ملغي ولا يقبل تعديل الحضور') >= 0);
      const ok = said && r.ops === 0 && r.rows === r.rowsBefore;
      return { ok, detail: JSON.stringify(r) };
    });

    /* I518: مسح العلامة = حذف صف على السيرفر. الصف اللي بيتشال من الذاكرة بلا «نية حذف»
       الفرق مش بيشوفه، فمفيش عملية del بتتبعت، والعلامة بترجع بعد الريفريش. */
    await step('I518', 'clearing a mark sends a delete for the attendance row, so the member is clear on the server and not only on screen', async p => {
      await linkPage(p);
      await seedLinks(p, 'admin');
      const sent = [];
      /* السياق بيلغي كل نداءات supabase (الفحص بيشتغل من غير نت). عشان نقيس الحفظة اللي
         بتروح للسيرفر فعلًا، بنفك الإلغاء وبنرد على kt_apply بس. */
      try { await p.context().unroute('**/*.supabase.co/**'); } catch (_) { }
      try { await p.context().unroute('**/supabase.co/**'); } catch (_) { }
      await p.context().route('**/*.supabase.co/**', r => r.abort());
      await p.route('**/rest/v1/rpc/kt_apply', async route => {
        let ops = [];
        try { const j = JSON.parse(route.request().postData() || '{}'); ops = Array.isArray(j.ops) ? j.ops : []; } catch (_) { }
        /* جسم العملية بيحمل الصف في d، والطابور المحلي بيحمله في rec — بنوحّد الاتنين
           عشان الفحص يقرا نفس الشكل من المسارين. */
        ops.forEach(o => sent.push({ s: o.s, o: o.o || 'put', id: o.id, rec: o.d || o.rec || null }));
        const revs = ops.map(o => ({ store: o.s, id: o.id, rev: 1 }));
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, applied: ops.length, revs, conflicts: [], ignored: [], unknownBase: [] }) });
      });
      const seq = await p.evaluate(async () => {
        window.go('attendance'); window.KTAttendance.setMeeting('M-T1'); window.KTAttendance.render();
        await new Promise(r => setTimeout(r, 400));
        const A = window.KTAttendance;
        const baseline = window.KTData.__pendingOps();
        A.__setStatus('S1', 'present', A.__savedMap());
        await A.__save();
        await new Promise(r => setTimeout(r, 400));
        const afterMark = (window.KTData.state.attendance || []).filter(a => a.meetingId === 'M-T1' && a.studentId === 'S1').map(a => ({ id: a.id, status: a.status }));
        A.__setStatus('S1', '', A.__savedMap());
        await A.__save();
        await new Promise(r => setTimeout(r, 400));
        const afterClear = (window.KTData.state.attendance || []).filter(a => a.meetingId === 'M-T1' && a.studentId === 'S1').length;
        const pending = A.pendingCount();
        const ops = window.KTData.__pendingOps().filter(o => o.s === 'attendance');
        return { afterMark, afterClear, pending, ops, baseline };
      });
      /* الدليل مقبول من الطابور أو من النداء المسجّل: على جهاز من غير جلسة الحفظة بتفضل في
         الطابور، وعلى جهاز بيبعت فعلًا العملية بتظهر في الجسم. المهم واحد: العملية موجودة. */
      /* الطابور مشترك بين الفحوص، فالدليل لازم يكون من عمليات الفحص ده: بنستثني الأساس */
      const k2 = o => o.s + '|' + String(o.id) + '|' + String(o.o || 'put');
      const base = new Set((seq.baseline || []).map(k2));
      const all = [...(seq.ops || []), ...sent].filter(o => o && !base.has(k2(o)));
      const put = all.find(o => o && o.s === 'attendance' && String(o.o || 'put') === 'put' && o.rec && o.rec.studentId === 'S1');
      const del = all.find(o => o && o.s === 'attendance' && o.o === 'del' && put && String(o.id) === String(put.id));
      const ok = !!put && !!del && seq.afterMark.length === 1 && seq.afterMark[0].status === 'present'
        && seq.afterClear === 0 && seq.pending === 0;
      return { ok, detail: JSON.stringify({ put: put && { id: put.id, st: put.rec && put.rec.status }, del: del && del.id, queued: (seq.ops || []).length, sent: sent.length }) };
    });

    await step('I461', 'when the exam time runs out the page submits by itself, with no confirmation and the answers it already has', async () => {
      const res = await studentExamCase(browser, base, { secondsLeft: 2, pick: [[0, 1]], auto: true });
      const a = res.submitAnswers || {};
      const ok = res.seen.home && res.seen.questions === 2 && res.seen.selected === 1
        && res.dialogs.length === 0                                     /* الوقت خلص: مفيش سؤال للمخدوم */
        && res.submitAttempt === 'A-GATE-1' && a['0'] === 1 && !('1' in a)
        && /2 \/ 2/.test(res.seen.result) && /^00:0[0-3]$/.test(res.seen.timer) && !res.pageErrors.length;
      return { ok, detail: JSON.stringify({ seen: res.seen, dialogs: res.dialogs, sent: res.submitAnswers, attempt: res.submitAttempt, errs: res.pageErrors.slice(0, 2) }) };
    });

    /* I462: العلاقة اللي بتخلّي الفحص بيفرّق — نافذة الرصد لازم تكون أقصر من الـbackoff
       اللي الحالة مستنياها فعلًا، وإلا الإرسال جوّه النافذة ممكن يكون من التيمر والفحص
       يبقى أخضر وهو بيقيس حاجة تانية. الرقمين (nextTimerMs وwindowMs) بيطلعوا في تفصيل
       الفحص، والخطوة بتقرا BACKOFF_MS من data-service.js بدل ما تفترضه.
       الطفرة اللي بتثبت ده: BACKOFF_MS[2] من 15000 لـ3000 ← الفحص بيسقط على
       timerOutsideWindow. والطفرة الأصلية (شيل retry(true) من onReturn) لسه بتسقطه —
       والتانية هي اللي بتخلّي الأولى معناها حقيقي. */
    /* I502: الشارة بتتقري من الطابور، فلازم تتجدد لما الطابور يتغيّر. ثلاث حفظات والنت قاطع:
       العدد على الشارة بعد كل حفظة لازم يساوي عدد اللي مستني فعلًا. */
    await step('I502', 'the badge follows the queue after every save, and once the connection is back it says it is connected instead of claiming to be offline', async () => {
      const r = await offlineBusyCase(browser, base, { onlineAfter: true });
      const bad = (r.steps || []).filter(s => !new RegExp(String(s.badge.queued) + '\\s*معلّق').test(s.badge.text || '')).map(s => ({ text: s.badge.text, queued: s.badge.queued }));
      const ob = r.onlineBadge || {};
      const okOnline = !!ob.text && !/بدون إنترنت/.test(ob.text) && /معلّق/.test(ob.text) && ob.hidden === false;
      const ok = !r.error && !r.errs.length && (r.steps || []).length === 3 && bad.length === 0 && r.after.queued >= 2 && okOnline;
      return { ok, detail: JSON.stringify({ before: r.before, steps: r.steps, after: r.after, online: r.onlineBadge, bad, err: r.error, errs: r.errs.slice(0, 2) }) };
    });

    /* I503: الضغطة التانية والحفظ شغال: الزر بيقول «جارٍ الحفظ — n» والضغطة بتقول إن فيه حفظ
       شغال، بدل ما تختفي في صمت أو تتقال كفشل. */
    await step('I503', 'while a save is in flight the button shows the batch count, and a mark made during the save stays queued and is announced', async () => {
      const r = await offlineBusyCase(browser, base, { holdMs: 1200 });
      const first = (r.steps || [])[0] || {};
      const ok = !r.error && !r.errs.length && /جارٍ الحفظ — \d+/.test(r.busyBtn || '')
        && /أثناء الحفظ/.test(r.lateToast || '') && (r.latePending || 0) >= 1;
      return { ok, detail: JSON.stringify({ busyBtn: r.busyBtn, lateToast: r.lateToast, latePending: r.latePending, first: first.badge, err: r.error, errs: r.errs.slice(0, 2) }) };
    });

    /* I504: التوزيع أثناء حفظ شغال: الخادم لازم يعرف إن فيه حفظ شغال، مش «تعذر» ومش صمت */
    await step('I504', 'filling a unit while a save is already running tells the servant a save is in progress instead of a failure or silence', async () => {
      const r = await roundsBusyCase(browser, base);
      const second = (r.toasts || []).join(' | ');
      const ok = !r.error && !r.errs.length && r.opened === true && r.hasFill === true
        && r.unitCount >= 2 && r.saves === 1 && /جارٍ الحفظ/.test(second) && !/تعذر/.test(second);
      return { ok, detail: JSON.stringify({ toasts: r.toasts, saves: r.saves, first: r.firstToast, second, items: r.items, units: r.unitCount, opened: r.opened, hasFill: r.hasFill, err: r.error, errs: r.errs.slice(0, 2) }) };
    });

    await step('I500', 'the monthly challenge counts the month\'s meetings from monthMeetings, leaves cancelled meetings out of both the rows and the denominator, and falls back to the member records when the server does not send it', async () => {
      const withMM = await challengeCase(browser, base, true, false, '2026-12-15T12:00:00+02:00');
      const without = await challengeCase(browser, base, false, false, '2026-12-15T12:00:00+02:00');
      const ok = !withMM.error && !withMM.errs.length && withMM.den === 4 && withMM.rows === 4
        && !without.error && !without.errs.length && without.den === 3 && without.rows === 3;
      return { ok, detail: JSON.stringify({ withMonthMeetings: { den: withMM.den, rows: withMM.rows, note: withMM.note, err: withMM.error },
        fallback: { den: without.den, rows: without.rows, note: without.note, err: without.error } }) };
    });

    /* شهر كل اجتماعاته ملغية ≠ شهر مفيهوش اجتماعات متسجلة: الجملة الأولى حقيقة،
       والتانية بتقول للمخدوم إن مفيش حاجة اتسجلت وهو عنده اجتماعات اتلغت. */
    await step('I501', 'a month whose meetings were all cancelled says so, and does not tell the member nothing has been recorded', async () => {
      const all = await challengeCase(browser, base, true, true, '2026-12-15T12:00:00+02:00');
      const ok = !all.error && !all.errs.length && all.rows === 0 && all.den === null
        && /كلها اتلغت/.test(all.emptyText || '') && !/مفيش اجتماعات متسجلة/.test(all.emptyText || '');
      return { ok, detail: JSON.stringify({ empty: all.emptyText, den: all.den, rows: all.rows, err: all.error, errs: (all.errs || []).slice(0, 2) }) };
    });

    /* I506: اجتماع عدّى ومفيش له سجل ≠ اجتماع لسه جاي. الاتنين كانوا «جاي». */
    await step('I506', 'a past meeting with no record says so, and only a future meeting is labelled as coming', async () => {
      const r = await challengeCase(browser, base, true, false, '2026-12-15T12:00:00+02:00',
        [{ id: 'W-P', date: '2026-12-08', cancelled: false }, { id: 'W-F', date: '2026-12-22', cancelled: false }]);
      const tags = (r.tags || []).map(t => t.tag);
      const ok = !r.error && !r.errs.length && tags.includes('لم يُسجّل') && tags.includes('جاي')
        && tags.filter(t => t === 'لم يُسجّل').length === 1 && tags.filter(t => t === 'جاي').length >= 2;
      return { ok, detail: JSON.stringify({ tags: r.tags, err: r.error, errs: (r.errs || []).slice(0, 2) }) };
    });

    await step('I507', 'a member with more records in a month than the server sends does not get the older meetings labelled as unrecorded, and the counter says it is partial', async () => {
      const r = await capCase(browser, base);
      const tags = (r.tags || []).map(t => t.tag);
      /* صفين أقدم من آخر 8 سجلات = «—»، وصف واحد عدّى ومفيش له سجل = «لم يُسجّل»،
         والمقام 9 مش 11 لأن الاتنين المجهولين مش داخلين الحساب. */
      const ok = !r.error && !r.errs.length && tags.length === 11
        && tags.filter(t => t === '—').length === 2 && tags.filter(t => t === 'لم يُسجّل').length === 1
        && /من 9/.test(r.note || '') && /مش معروفة/.test(r.note || '');
      return { ok, detail: JSON.stringify({ tags, note: r.note, err: r.error, errs: (r.errs || []).slice(0, 2) }) };
    });

    /* I508: السطر ما يظهرش لما مفيش حاجة مجهولة في الشهر المعروض */
    await step('I508', 'the unknown-state line is absent when every meeting in the displayed month has a record, even for a member with eight records', async () => {
      const r = await capCase(browser, base, { mode: 'allrecorded' });
      const tags = (r.tags || []).map(t => t.tag);
      const ok = !r.error && !r.errs.length && tags.length === 8 && !tags.includes('—') && !/مش معروفة/.test(r.note || '');
      return { ok, detail: JSON.stringify({ tags, note: r.note, err: r.error, errs: (r.errs || []).slice(0, 2) }) };
    });

    /* I509: الشهر من يوم القاهرة، مش من ساعة الجهاز — جهاز في UTC+14 وساعة القاهرة لسه ديسمبر */
    await step('I509', 'the month comes from the Cairo day: a device whose own date has already rolled over still shows the month Cairo is in', async () => {
      const r = await capCase(browser, base, { mode: 'allrecorded', clock: '2026-12-31T10:00:00Z', tz: 'Pacific/Kiritimati' });
      const tags = (r.tags || []).map(t => t.tag);
      const ok = !r.error && !r.errs.length && tags.length === 8 && /من 8/.test(r.note || '');
      return { ok, detail: JSON.stringify({ tags: tags.slice(0, 3), note: r.note, err: r.error, errs: (r.errs || []).slice(0, 2) }) };
    });

    await step('I499', 'the last thing on the member page is never behind the fixed bottom nav: at the bottom of the scroll the footer ends above the bar', async () => {
      const res = await navClearanceCase(browser, base);
      const bad = res.rows.filter(r => r.gap < 1).map(r => r.w + ':' + r.gap);
      const ok = !res.error && !res.errs.length && res.rows.length === 3 && bad.length === 0;
      return { ok, detail: JSON.stringify({ bad, rows: res.rows, error: res.error, errs: res.errs.slice(0, 2) }) };
    });

    await step('I498', 'double-pressing the start button inside the confirmation starts one attempt only: one kt_exam_start call, questions on screen, no already-finished message over a running attempt', async () => {
      const res = await studentExamCase(browser, base, { secondsLeft: 600, pick: [[0, 1], [1, 0]], auto: false, doubleStart: true });
      const ok = res.starts === 1 && res.seen.questions === 2 && res.seen.selected === 2
        && !/خلّصت الامتحان ده قبل كده/.test(res.seen.result)
        && /2 \/ 2/.test(res.seen.result) && !res.pageErrors.length;
      return { ok, detail: JSON.stringify({ starts: res.starts, seen: res.seen, errs: res.pageErrors.slice(0, 2) }) };
    });

    /* I462: العلاقة اللي بتخلّي الفحص بيفرّق — نافذة الرصد لازم تكون أقصر من الـbackoff
       اللي الحالة مستنياها فعلًا، وإلا الإرسال جوّه النافذة ممكن يكون من التيمر والفحص
       يبقى أخضر وهو بيقيس حاجة تانية. الرقمين (nextTimerMs وwindowMs) بيطلعوا في تفصيل
       الفحص، والخطوة بتقرا BACKOFF_MS من data-service.js بدل ما تفترضه.
       الطفرة اللي بتثبت ده: BACKOFF_MS[2] من 15000 لـ3000 ← الفحص بيسقط على
       timerOutsideWindow. والطفرة الأصلية (شيل retry(true) من onReturn) لسه بتسقطه —
       والتانية هي اللي بتخلّي الأولى معناها حقيقي. */
    /* I507: عضو عنده أكتر من 8 سجلات في الشهر: الأقدم من آخر 8 مش معروفة، مش «لم يُسجّل» */
    /* I510: سباق جهازين — الخاسر بياخد attempt_used والمحاولة شغالة. لازم يدخل المحاولة
       الشغالة، و«خلّصت الامتحان ده قبل كده» مكانها المحاولة المتسلّمة بس. */
    await step('I510', 'a member whose start loses a race with another device lands in the running attempt instead of being told the exam was already finished', async () => {
      const r = await studentExamCase(browser, base, { secondsLeft: 600, pick: [], auto: false, firstStart: 'attempt_used' });
      const ok = r.starts === 2 && r.seen.questions === 2 && !/خلّصت الامتحان ده قبل كده/.test(r.seen.result || '') && !r.pageErrors.length;
      return { ok, detail: JSON.stringify({ starts: r.starts, seen: r.seen, errs: r.pageErrors.slice(0, 2) }) };
    });

    /* I511: نفس السباق لكن الصف بيتكتب متأخر (900ms) — على نت الموبايل البطيء.
       الفاصل الثابت 400ms كان بيستسلم قبل ما المحاولة تبان، فالفحص ده بيمسك التخمين. */
    await step('I511', 'the retry after a lost start keeps asking while the winner is slow, so a member on a slow network still lands in the running attempt', async () => {
      const r = await studentExamCase(browser, base, { secondsLeft: 600, pick: [], auto: false, raceMs: 900 });
      const ok = r.seen.questions === 2 && !/خلّصت الامتحان ده قبل كده/.test(r.seen.result || '') && !r.pageErrors.length;
      return { ok, detail: JSON.stringify({ starts: r.starts, seen: r.seen, errs: r.pageErrors.slice(0, 2) }) };
    });

    await step('I462', 'a servant coming back to the app sends the edits waiting on the device, without pressing retry', async () => {
      const res = await foregroundResyncCase(browser, base);
      const carried = res.return.sent.join(' ').indexOf('مينا بعد التعديل') >= 0;
      /* العلاقة اللي بتخلّي الفحص بيفرّق: الإرسال اللي جوّه نافذة الرصد ما ينفعش يكون من
         التيمر. ده كان مفترضًا من غير ما يتأكد منه، فأي تغيير في الـbackoff كان بيخلّي
         الفحص أخضر وهو بيقيس التيمر. بنقرا BACKOFF_MS الحقيقي من data-service.js وبنطلب
         إن المحاولة التلقائية الجاية أبعد من نافذة الرصد. */
      const backoff = (() => { const m = /const BACKOFF_MS = \[([^\]]+)\]/.exec(read('data-service.js')); return m ? m[1].split(',').map(x => Number(String(x).trim())).filter(n => n > 0) : []; })();
      const tries = (res.beforeReturn.retry && res.beforeReturn.retry.tries) || 0;
      const nextTimerMs = backoff.length ? backoff[Math.min(tries, backoff.length - 1)] : 0;
      const timerOutsideWindow = nextTimerMs > res.windowMs;
      const ok = res.boot.admin === false && res.boot.saveState && res.boot.students === 1
        && res.edit.ok === false && res.edit.count === 1 && /تعديل محفوظ على الجهاز/.test(res.edit.bar)
        && res.beforeReturn.count === 1 && res.beforeReturn.retry && res.beforeReturn.retry.tries >= 2
        && res.sentWhileOffline === 0 && timerOutsideWindow
        && res.return.flushedMs >= 0 && carried && res.return.pending === 0 && res.return.bar === '';
      return { ok, detail: JSON.stringify({ boot: res.boot, edit: res.edit, beforeReturn: res.beforeReturn, offline: res.sentWhileOffline, flushedMs: res.return.flushedMs, nextTimerMs, windowMs: res.windowMs, pending: res.return.pending, bar: res.return.bar, carried }) };
    });

    /* شريط وضع الاختبار (test-lab / staging) هو أول عنصر في body، وbody عند 900px
       بقى display:flex صف واحد. flex:0 0 100% عليه معناه إنه واخد سطر كامل لوحده،
       ولو الصف مش بيلف (flex-wrap:nowrap) السايدبار والعمود الرئيسي بيتزقوا برّه
       الشاشة: 2.11.73 كانت بتطلع الصفحة أوسع من الشاشة بـ308px على كل عرض.
       الفحص بيقيس العرض نفسه، مش قاعدة CSS: scrollWidth لازم يساوي clientWidth. */
    await step('I351', 'the test-lab banner never widens the page: scrollWidth equals clientWidth at 1280, 1440, 1585 and 1920', async p => {
      const rows = [];
      for (const w of [1280, 1440, 1585, 1920]) {
        await p.setViewportSize({ width: w, height: 900 });
        await p.goto(base + '/', { waitUntil: 'domcontentloaded', timeout: 20000 });
        await p.waitForSelector('#dashboardView', { timeout: 15000 });
        const m = await p.evaluate(async () => {
          try { window.KTRole.set({ role: 'test_admin', name: 'gate' }); } catch (_) { }
          await new Promise(r => setTimeout(r, 250));
          const de = document.documentElement;
          const b = document.getElementById('ktStagingBanner');
          const br = b ? b.getBoundingClientRect() : null;
          return { vw: de.clientWidth, sw: de.scrollWidth, bannerLeft: br ? Math.round(br.left) : null, bannerW: br ? Math.round(br.width) : 0, bannerH: br ? Math.round(br.height) : 0 };
        });
        rows.push({ w, ...m });
      }
      /* الشريط لازم يكون موجود فعلًا، وإلا الفحص بيمر على صفحة مفيهاش الشريط */
      const bannerPresent = rows.every(x => x.bannerW > 0 && x.bannerH > 0);
      const overflow = rows.filter(x => x.sw !== x.vw).map(x => ({ w: x.w, over: x.sw - x.vw }));
      const bannerAtEdge = rows.every(x => x.bannerLeft === 0 && x.bannerW === x.vw);
      return { ok: bannerPresent && overflow.length === 0 && bannerAtEdge, detail: JSON.stringify({ rows, overflow, bannerPresent, bannerAtEdge }) };
    });
    await step('I478', 'a member photo opens on a tap only for a member who has one, and closes on Escape with focus back', async p => {
      const res = await photoPreviewCase(browser, base);
      const askedOne = res.asked.length === 1 && /S-1/.test(res.asked[0]);
      return { ok: res.hasHandler && !res.noHandler && res.bOpensNothing && res.opened && res.srcOk && res.closed && res.focusBack && askedOne && !res.errors.length, detail: JSON.stringify(res) };
    });

    await step('I495', 'the next-meeting counter actually ticks when the meeting carries a real time', async p => {
      const res = await countdownCase(browser, base, '18:00');
      const four = res.ids.join(',') === 'cdD,cdH,cdM,cdS';
      const noDash = res.cells.every(c => c.t !== '—' && c.t !== '');
      const ok = !res.error && !res.errs.length && four && noDash && res.ticked === true && !res.hasSeparator;
      return { ok, detail: JSON.stringify(res) };
    });

    await step('I496', 'with no time on the meeting the counter states the date alone: no cells, no zeroes, no stray separator', async p => {
      const res = await countdownCase(browser, base, '');
      const noCells = res.ids.length === 1 && res.ids[0] === '';
      const hasDate = /يناير|فبراير|مارس|أبريل|مايو|يونيو|يوليو|أغسطس|سبتمبر|أكتوبر|نوفمبر|ديسمبر/.test(res.text);
      const noZeroClock = !/\d{2}:\d{2}/.test(res.text);
      const ok = !res.error && !res.errs.length && noCells && hasDate && noZeroClock && !res.hasSeparator;
      return { ok, detail: JSON.stringify(res) };
    });

    await step('I497', 'الصفحة مبتطلعش لبره الشاشة على أي عرض، والكارنيه بحجم كارنيه، والشرائط بعرض الشاشة والشريط السفلي ثابت', async p => {
      const res = await responsiveCase(browser, base);
      const overflow = res.rows.filter(r => r.over !== 0).map(r => r.w + ':' + r.over);
      const phone = res.rows.filter(r => r.w < 600);
      /* تنسيق Muse: الكارت بياخد عرض المحتوى على الموبايل (مش w-80 من إطار المعاينة)،
         وعلى الواسع بيقف عند حجم كارنيه بدل بانر ممتد بعرض الصفحة. */
      const cardOk = phone.length > 0 && phone.every(r => r.cardW >= r.w - 32 && r.cardW <= 560);
      const wide = res.rows.filter(r => r.w >= 600);
      const barsOk = res.rows.length > 0 && res.rows.every(r => r.topLeft === 0 && r.topRight === r.vw && r.navLeft === 0 && r.navRight === r.vw);
      /* الشريط السفلي في student.css بيفضل fixed لحد 900px وبعدها بيتحوّل sticky (media min-width:900px)،
         فالتوقّع لازم يتبع نفس الـbreakpoint — مش 600 اللي بيقسّم باقي الفحوصات. */
      const navOk = res.rows.length > 0 && res.rows.every(r => r.w >= 900 ? r.navPos === 'sticky' : r.navPos === 'fixed');
      const bannerOk = wide.every(r => r.cardW <= 560);
      const rowsOk = wide.every(r => r.rowsFull);
      return { ok: !res.error && !res.errs.length && overflow.length === 0 && cardOk && barsOk && navOk && bannerOk && rowsOk,
        detail: JSON.stringify({ overflow, cardOk, barsOk, navOk, bannerOk, rowsOk, error: res.error, rows: res.rows }) };
    });
  } finally {
    try { if (ctx) await ctx.close(); } catch { /* ignore */ }
    try { await browser.close(); } catch { /* ignore */ }
    server.close();
  }
  return r;
}

/* ---------- I462–I465: الرجوع للمقدمة والتطبيق متفتح على نسخة محفوظة ----------
   الحالة اللي الفحص بيعملها هي اللي التطبيق بيعيشها: المخدوم فتح التطبيق من غير نت
   (النسخة المحفوظة)، وقفل الشاشة، والنت رجع وهو في الخلفية — فحدث online ما وصلش
   للصفحة، وهي لسه شايفة إنها على النسخة القديمة. الرجوع للمقدمة لازم يعمل اللي الحدث
   كان هيعمله: تحميل جديد. والحرّاس جزء من السلوك: تحميل صفحة فيها شغل لسه ما اترفعش أو
   نص مكتوب أو نافذة مفتوحة أسوأ من قائمة قديمة.

   الفحص بيشتغل على صفحة حقيقية، والسيرفر مقفول/شغّال على حدود الشبكة (نفس حدود
   الطبقة دي)، والدخول حقيقي في مخزن العميل نفسه — لا getSession مزيّف: العميل اللي
   حالته بتقول «خارج» وgetSession بتقول «داخل» بيروح في حلقة تحميل (37 تنقّل في 14
   ثانية، من غير أي خطأ). الطريقة الصح في FAKE-CLOUD-BOOT.md. */
function returnReloadCase(browser, base, o) {
  o = o || {};
  return (async () => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'ar-EG', timezoneId: 'Africa/Cairo' });
    let online = !!o.startOnline;
    let failPull = false;   /* الشبكة بترد على النداءات الصغيرة وبس: السحب بيفشل */
    const rpc = [];
    await ctx.route('**/*.supabase.co/**', async route => {
      const req = route.request();
      const u = new URL(req.url());
      if (!online) { rpc.push('blocked'); return route.abort(); }
      const isRpc = u.pathname.indexOf('/rest/v1/rpc/') >= 0;
      const name = isRpc ? (u.pathname.split('/rpc/')[1] || '').trim() : 'table';
      rpc.push(name);
      if (failPull && name === 'kt_pull') return route.abort();
      let data = [];
      if (isRpc) {
        if (name === 'kt_pull') data = { students: [{ id: 'S-1', name: 'مينا من جهاز تاني', grade: 'أولى ثانوي', active: true, rev: 2 }], servants: [{ id: 'V1', name: 'خادم أول', active: true, rev: 1 }], meetings: [], attendance: [], outreach: [], rounds: [], roundItems: [], auditLog: [], settings: {} };
        else if (name === 'kt_me') data = { role: 'servant', servantId: 'V1', name: 'خادم أول', email: 'v1@thanawy.local' };
        else if (name === 'kt_apply') data = { ok: true, ops: 1, revs: [] };
        else data = {};
      }
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(data) });
    });
    const uid = 'u-return-check';
    await ctx.addInitScript(({ uid }) => {
      try {
        const ref = 'ljucxyyfyuyybrlvhawm';
        const sess = { access_token: 't', token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: 'r', user: { id: uid, email: 'v1@thanawy.local', aud: 'authenticated', role: 'authenticated' } };
        localStorage.setItem('sb-' + ref + '-auth-token', JSON.stringify(sess));
      } catch (_) { }
      window.__HIDDEN = false;
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => window.__HIDDEN });
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (window.__HIDDEN ? 'hidden' : 'visible') });
    }, { uid });
    const page = await ctx.newPage();
    let navs = 0;
    page.on('framenavigated', f => { if (f === page.mainFrame()) navs++; });
    const errors = [];
    page.on('pageerror', e => errors.push(String(e.message || '').slice(0, 120)));
    const out = { navs: 0 };
    const ready = () => page.waitForFunction(() => window.__ktAppReady === true, null, { timeout: 20000 }).then(() => true).catch(() => false);
    const fireReturn = () => page.evaluate(() => { window.__HIDDEN = true; document.dispatchEvent(new Event('visibilitychange')); window.__HIDDEN = false; document.dispatchEvent(new Event('visibilitychange')); });
    try {
      await page.goto(base + '/', { waitUntil: 'domcontentloaded', timeout: 20000 });
      await page.waitForSelector('#dashboardView', { timeout: 15000 });
      await page.evaluate(async ({ uid }) => {
        const me = { userId: uid, role: 'servant', servantId: 'V1', name: 'خادم أول', canManageAccounts: false };
        localStorage.setItem('kt-session-uid-v1', uid);
        localStorage.setItem('kt-account-scope-v1', uid);
        localStorage.setItem('kt-me-cache-v1', JSON.stringify(me));
        await window.KTDB.snapshotSave({ uid, role: 'servant', me, at: new Date().toISOString(), appVersion: 'gate', dataVersion: 8, counts: { students: 1 },
          data: { version: 8, students: [{ id: 'S-1', name: 'مينا', grade: 'أولى ثانوي', active: true }], meetings: [], servants: [{ id: 'V1', name: 'خادم أول', active: true }], attendance: [], outreach: [], settings: {}, auditLog: [] } });
      }, { uid });
      await page.reload({ waitUntil: 'domcontentloaded', timeout: 20000 });
      out.booted = await ready();
      out.boot = await page.evaluate(() => ({ fromSnapshot: document.body.classList.contains('from-snapshot'), name: (window.KTData.state.students[0] || {}).name, online: navigator.onLine !== false }));

      /* الحالة اللي قبل الرجوع: شغل لسه على الجهاز، أو نص مكتوب، أو نافذة مفتوحة */
      if (o.pending) {
        out.setup = await page.evaluate(async () => {
          window.KTData.state.students[0].name = 'مينا بعد التعديل';
          try { window.markAllDirty(); } catch (_) { }
          const r = await window.KTData.commitQueued();
          return { ok: !!(r && r.ok), pending: window.KTData.pendingInfo().count };
        });
      }
      if (o.draft) out.setup = await page.evaluate(() => {
        window.KTDrafts.setNow('attendance', 'M-GATE', { marks: { 'S-1': 'present' } });
        return { drafts: window.KTDrafts.list().length };
      });
      if (o.dialog) out.setup = await page.evaluate(() => {
        const d = document.createElement('dialog');
        d.id = 'gateReturnDlg';
        document.body.appendChild(d);
        d.showModal();
        return { dialogOpen: !!document.querySelector('dialog[open]') };
      });
      out.before = await page.evaluate(() => ({ pending: window.KTData.pendingInfo().count, drafts: window.KTDrafts.list().length, dialog: !!document.querySelector('dialog[open]') }));
      out.navsBefore = navs;

      /* النت رجع والتطبيق في الخلفية: مفيش حدث online */
      if (!o.keepBlocked) online = true;
      await fireReturn();
      const t0 = Date.now();
      while (Date.now() - t0 < (o.waitMs || 6000)) { if (navs > out.navsBefore) break; await page.waitForTimeout(100); }
      out.navigated = navs > out.navsBefore;
      if (out.navigated) {
        await ready();
        await page.waitForTimeout(900);
        out.after = await page.evaluate(() => ({ fromSnapshot: document.body.classList.contains('from-snapshot'), name: (window.KTData.state.students[0] || {}).name }));
      } else {
        await page.waitForTimeout(1200);
        out.after = await page.evaluate(() => ({ pending: window.KTData.pendingInfo().count, name: (window.KTData.state.students[0] || {}).name }));
      }
      /* رجوع تاني: بيتحسب بس لما نكون بنختبر منع الحلقة */
      if (o.secondReturn) {
        const n1 = navs;
        await fireReturn();
        await page.waitForTimeout(o.secondWaitMs || 4000);
        out.secondNavigated = navs > n1;
      }
      /* الشبكة بقت شغالة فعلًا: أول رد ناجح من السيرفر لازم يشيل علامة الحلقة، والرجوع اللي بعده
         لازم يجدّد. الصفحة اللي ما وصلتش لرد ما بتشيلش العلامة، فما بتدخلش حلقة. */
      if (o.recover) {
        online = true;
        /* السحب هو اللي بيشيل العلامة، فالسحب هو اللي بنسميه هنا */
        out.recovered = await page.evaluate(() => window.KTDB.rpc('kt_pull').then(() => true).catch(() => false));
        const n2 = navs;
        await fireReturn();
        const t2 = Date.now();
        while (Date.now() - t2 < (o.recoverWaitMs || 6000)) { if (navs > n2) break; await page.waitForTimeout(100); }
        out.recoveredNavigated = navs > n2;
        if (out.recoveredNavigated) { await ready(); await page.waitForTimeout(600); }
      }
      /* نداء صغير بينجح والسحب بيفشل: ده مش دليل إن بيانات جديدة بتنزل، فما ينفعش يشيل العلامة.
         السحب لما ينجح، الرجوع اللي بعده لازم يجدّد. */
      if (o.recoverPull) {
        online = true;
        failPull = true;
        out.rpcWhilePullBlocked = await page.evaluate(() => window.KTDB.rpc('kt_me').then(() => true).catch(() => false));
        const n3 = navs;
        await fireReturn();
        await page.waitForTimeout(3000);
        out.navigatedAfterRpc = navs > n3;
        failPull = false;
        out.pullOk = await page.evaluate(() => window.KTDB.rpc('kt_pull').then(() => true).catch(() => false));
        const n4 = navs;
        await fireReturn();
        const t4 = Date.now();
        while (Date.now() - t4 < (o.recoverWaitMs || 6000)) { if (navs > n4) break; await page.waitForTimeout(100); }
        out.navigatedAfterPull = navs > n4;
        if (out.navigatedAfterPull) { await ready(); await page.waitForTimeout(600); }
      }
      out.navs = navs;
    } finally {
      /* القايمة كلها بترجع زي ما هي، ومفيش قص في أي مكان: الفحوصات بتقارنها كلها بجملة التطبيق،
         فلو رجّعنا أول تلاتة بس، خطأ رابع مش من جملة التطبيق بيعدّي. */
      out.errors = errors;
      try { await ctx.close(); } catch (_) { }
    }
    return out;
  })();
}

/* ---------- I478: صورة المخدوم بتفتح بالضغط وبس، واللي ملوش صورة ما بيتفتحش ----------
   الخادم مالوش صورة في السجل: kt_pull بيبعت أسماء اللي ليهم صورة (photoIds)، والصورة نفسها
   بتتجاب من kt_student_photo عند الضغط. الفحص بيمشي على المسار ده بالحرف: مخدوم ليه صورة،
   ومخدوم ملوش، ومحاولة ضغط على التاني لازم ما تفتحش حاجة. */
function photoPreviewCase(browser, base) {
  return (async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'ar-EG', timezoneId: 'Africa/Cairo' });
    const asked = [];
    await ctx.route('**/*.supabase.co/**', async route => {
      const u = new URL(route.request().url());
      const isRpc = u.pathname.indexOf('/rest/v1/rpc/') >= 0;
      const name = isRpc ? (u.pathname.split('/rpc/')[1] || '').trim() : 'table';
      let data = [];
      if (isRpc) {
        if (name === 'kt_pull') data = {
          students: [
            { id: 'S-1', name: 'مينا', grade: 'أولى ثانوي', active: true, rev: 1 },
            { id: 'S-2', name: 'مارك', grade: 'أولى ثانوي', active: true, rev: 1 },
          ],
          servants: [{ id: 'V1', name: 'خادم', active: true, rev: 1 }],
          meetings: [], attendance: [], outreach: [], rounds: [], roundItems: [], auditLog: [], settings: {},
          photoIds: ['S-1'],
        };
        else if (name === 'kt_me') data = { role: 'servant', servantId: 'V1', name: 'خادم', email: 'v1@thanawy.local' };
        else if (name === 'kt_student_photo') {
          asked.push(route.request().postData() || '');
          data = { ok: true, photo: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==' };
        } else data = {};
      }
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(data) });
    });
    const uid = 'u-photo-check';
    await ctx.addInitScript(({ uid }) => {
      try {
        const ref = 'ljucxyyfyuyybrlvhawm';
        const sess = { access_token: 't', token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: 'r', user: { id: uid, email: 'v1@thanawy.local', aud: 'authenticated', role: 'authenticated' } };
        localStorage.setItem('sb-' + ref + '-auth-token', JSON.stringify(sess));
      } catch (_) { }
    }, { uid });
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', e => errs.push(String((e && e.message) || e)));
    try {
      await page.goto(base + '/', { waitUntil: 'domcontentloaded', timeout: 20000 });
      await page.waitForSelector('#dashboardView', { timeout: 15000 });
      const out = await page.evaluate(async () => {
        const wait = ms => new Promise(r => setTimeout(r, ms));
        await wait(500);
        /* الشاشة نفسها، زي ما المخدوم بيشوفها: التطبيق بينقل على تبويب المخدومين، وساعتها
           الملفات بتتحمّل والكروت بتترسم. التركيز ما بيتحطش على عنصر مخفي. */
        const nav = document.querySelector('[data-view="students"]');
        if (nav) nav.click();
        await wait(600);
        if (window.KTLoad && typeof window.KTLoad.need === 'function') { try { await window.KTLoad.need('students'); } catch (_) { } }
        const st = window.KTData && window.KTData.state;
        const list = (st && st.students) || [];
        if (!document.querySelector('[data-photo-open]')) { window.KTStudentsUI.render(list); await wait(400); }
        const a = document.querySelector('[data-photo-open="S-1"]');
        const b = document.querySelector('[data-photo-open="S-2"]');
        const res = {
          students: list.length, hasHandler: !!a, noHandler: !!b,
          aLabel: a ? a.getAttribute('aria-label') : '', aRole: a ? a.getAttribute('role') : '',
          aCursor: a ? getComputedStyle(a).cursor : '', bCursor: b ? getComputedStyle(b).cursor : '',
          opened: false, srcOk: false, closed: false, focusBack: false, bOpensNothing: false,
        };
        if (b) { b.click(); await wait(300); }
        const ov0 = document.getElementById('ktPhotoView');
        res.bOpensNothing = !ov0 || ov0.hidden;
        if (a) {
          a.click();
          await wait(800);
          const ov = document.getElementById('ktPhotoView');
          res.opened = !!ov && !ov.hidden;
          const img = ov && ov.querySelector('.pv-img');
          res.srcOk = !!(img && /^data:image\//.test(img.getAttribute('src') || ''));
          res.caption = ov ? (ov.querySelector('.pv-nm') || {}).textContent || '' : '';
          if (ov && !ov.hidden) {
            ov.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
            await wait(200);
            res.closed = ov.hidden;
            res.focusBack = document.activeElement === a;
            const ae = document.activeElement;
            res.active = ae ? (ae.tagName + '.' + (ae.className || '') + '#' + (ae.id || '')) : 'none';
            res.aInDoc = document.contains(a);
            try { a.focus(); } catch (_) { }
            res.canFocus = document.activeElement === a;
            res.aTab = a.getAttribute('tabindex');
            res.aHidden = a.offsetParent === null;
          }
        }
        return res;
      });
      out.asked = asked.slice();
      out.errors = errs.slice(0, 3);
      return out;
    } finally {
      try { await ctx.close(); } catch { /* ignore */ }
    }
  })();
}

/* ---------- I495/I496: عدّاد الاجتماع الجاي لازم يمشي، ولازم يسكت لما مفيش وقت ----------
   الفحص بيحط اجتماع في الـpayload بوقت وبلا وقت، وبيقيس على صفحة حقيقية: العدّاد اللي
   مش بيدق مش عدّاد، والتاريخ لوحده لما مفيش وقت هو الحل الصح مش صفر متظاهر بالشغل. */
function countdownCase(browser, base, startTime) {
  return (async () => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'ar-EG', timezoneId: 'Africa/Cairo' });
    const errs = [];
    await ctx.route('**/*.supabase.co/**', async route => {
      const u = new URL(route.request().url());
      const name = (u.pathname.split('/rpc/')[1] || '').trim();
      let data = {};
      if (name === 'kt_exam_active') data = { active: [] };
      else if (name === 'kt_student_home') data = {
        name: 'أحمد مينا', gender: 'ولد', grade: 'أولى ثانوي', education: 'عام', photo: null,
        attendance: { present: 3, absent: 1, excused: 0, recent: [{ date: '2026-12-19', meeting: 'اجتماع الجمعة', status: 'present' }] },
        exams: [], results: [],
        next: { id: 'M-1', date: '2027-01-02', name: 'اجتماع الجمعة', startTime: startTime }
      };
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(data) });
    });
    const page = await ctx.newPage();
    page.on('pageerror', e => errs.push(e.message));
    const out = { errs, startTime };
    try {
      await page.goto(base + '/student.html#t=AbCdEfGhIjKlMnOpQrStUvWx', { waitUntil: 'domcontentloaded', timeout: 20000 });
      await page.waitForSelector('.count-card, .stu-count', { timeout: 10000 });
      out.cells = await page.$$eval('.count-card .count-box b, .stu-count .cell b', els => els.map(e => ({ id: e.id, t: (e.textContent || '').trim() })));
      out.ids = out.cells.map(c => c.id);
      out.text = (await page.$eval('.count-card, .stu-count', e => (e.textContent || '').replace(/\s+/g, ' ').trim()));
      out.hasSeparator = /(^|\s):|:\s*$/.test(out.text.replace(/\d{2}:\d{2}(:\d{2})?/g, ''));
      if (startTime) {
        const before = await page.$$eval('.count-card .count-box b, .stu-count .cell b', els => els.map(e => (e.textContent || '').trim()).join('|'));
        await page.waitForTimeout(1400);
        const after = await page.$$eval('.count-card .count-box b, .stu-count .cell b', els => els.map(e => (e.textContent || '').trim()).join('|'));
        out.before = before; out.after = after; out.ticked = before !== after;
      }
    } catch (e) { out.error = String(e && e.message || e); }
    try { await ctx.close(); } catch { /* ignore */ }
    return out;
  })();
}

/* ---------- I497: الصفحة على أي عرض ----------
   بيقيس على صفحة حقيقية عند العروض اللي بتتكسر عادةً (مش المستديرة بس): مفيش خروج
   أفقي، الكارت محتفظ بعرض ملفه على الموبايل (العرض ناقص 80: 14 + 10 + 16 على كل ناحية)،
   والشرائط بعرض الشاشة فوق 600، والشريط السفلي بيرجع لآخر الصفحة على الديسكتوب. */
function responsiveCase(browser, base) {
  return (async () => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 900 }, locale: 'ar-EG', timezoneId: 'Africa/Cairo' });
    const errs = [];
    await ctx.route('**/*.supabase.co/**', async route => {
      const u = new URL(route.request().url());
      const name = (u.pathname.split('/rpc/')[1] || '').trim();
      let data = {};
      if (name === 'kt_exam_active') data = { active: [] };
      else if (name === 'kt_student_home') data = {
        name: 'أحمد مينا', gender: 'ولد', grade: 'أولى ثانوي', education: 'لغات', photo: null,
        attendance: { present: 3, absent: 1, excused: 0, recent: [{ date: '2026-12-19', meeting: 'اجتماع الجمعة', status: 'present' }] },
        exams: [], results: [],
        next: { id: 'M-1', date: '2027-01-02', name: 'اجتماع الجمعة', startTime: '18:00' }
      };
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(data) });
    });
    const page = await ctx.newPage();
    page.on('pageerror', e => errs.push(e.message));
    const out = { errs, rows: [] };
    try {
      await page.goto(base + '/student.html#t=AbCdEfGhIjKlMnOpQrStUvWx', { waitUntil: 'domcontentloaded', timeout: 20000 });
      await page.waitForSelector('.stu-v2 .flip', { timeout: 10000 });
      for (const w of [320, 390, 430, 600, 768, 834, 1024, 1280, 1440]) {
        await page.setViewportSize({ width: w, height: 900 });
        await page.waitForTimeout(150);
        out.rows.push(await page.evaluate(() => {
          const de = document.documentElement;
          const box = s => { const e = document.querySelector(s); if (!e) return null; return e.getBoundingClientRect(); };
          const flip = box('.stu-v2 .flip'), top = box('.stu-v2 .topbar'), nav = box('.stu-v2 .bottom-nav');
          return { w: de.clientWidth, vw: de.clientWidth, over: de.scrollWidth - de.clientWidth,
            cardW: flip ? Math.round(flip.width) : -1,
            topLeft: top ? Math.round(top.left) : -1, topRight: top ? Math.round(top.right) : -1,
            navLeft: nav ? Math.round(nav.left) : -1, navRight: nav ? Math.round(nav.right) : -1,
            navPos: (function () { const e = document.querySelector('.stu-v2 .bottom-nav'); return e ? getComputedStyle(e).position : 'none'; })() ,
            inner: Math.round(document.querySelector('.stu-v2 .content').getBoundingClientRect().width - parseFloat(getComputedStyle(document.querySelector('.stu-v2 .content')).paddingLeft) - parseFloat(getComputedStyle(document.querySelector('.stu-v2 .content')).paddingRight)),
            rowsFull: (function () {
          const cont = document.querySelector('.stu-v2 .content');
          const ccs = getComputedStyle(cont), ccr = cont.getBoundingClientRect();
          const innerL = ccr.left + parseFloat(ccs.paddingLeft), innerR = ccr.right - parseFloat(ccs.paddingRight);
          const items = [...cont.children].filter(e => /(^|\s)(card|flip-wrap|msg-strip)(\s|$)/.test(e.className || ''));
          /* شبكة Muse على الواسع فيها كارنيه ممتد صفين، فتجميع الصفوف بالـtop
             بيكسر. الثابت الحقيقي: كل كارت جوه حدود المحتوى ومفيش كارتين
             بيتقاطعوا. */
          const rs = items.map(e => e.getBoundingClientRect());
          const inside = rs.every(r => r.left >= innerL - 1 && r.right <= innerR + 1);
          let overlap = false;
          for (let i = 0; i < rs.length; i++) for (let k = i + 1; k < rs.length; k++) {
            const a = rs[i], c = rs[k];
            if (a.left < c.right - 1 && c.left < a.right - 1 && a.top < c.bottom - 1 && c.top < a.bottom - 1) overlap = true;
          }
          const rowsFull = inside && !overlap;
              return rowsFull;
            })() };
        }));
      }
    } catch (e) { out.error = String(e && e.message || e); }
    try { await ctx.close(); } catch { /* ignore */ }
    return out;
  })();
}
