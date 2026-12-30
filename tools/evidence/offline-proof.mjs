#!/usr/bin/env node
/* خدمة ثانوي — دليل العمل بدون نت، شاشة شاشة (offline-proof.mjs)
 *
 * بيفتح التطبيق والنت شغال، بيدخل الشاشة مرة (عشان ملفاتها تتخزّن)، وبعدين بيقطع النت
 * خالص ويفتح الشاشة تاني من الكاش. النتيجة: لكل شاشة، اشتغلت ولا لأ، وبأي محتوى.
 *
 * وكمان الحالة اللي بتوجع: شاشة ما اتفتحتش قبل كده والنت مقطوع — لازم تقول كلام واضح
 * بدل شاشة فاضية. الاختبار ده بيتأكد إن الكلام ده بيظهر فعلًا.
 *
 * Usage:
 *   PLAYWRIGHT_PATH=/path/to/playwright-core node tools/evidence/offline-proof.mjs \
 *     --base-url http://localhost:8899/ --session-file /tmp/b1/session.json --out /tmp/offline.json
 */
import fs from 'fs';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH || 'playwright-core');

const args = {};
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i];
  if (a.startsWith('--')) { const n = process.argv[i + 1]; if (n && !n.startsWith('--')) { args[a.slice(2)] = n; i++; } else args[a.slice(2)] = true; }
}
const BASE = args['base-url'] || 'http://localhost:8899/';
const OUT = args.out || '/tmp/offline-proof.json';
const SESSION = fs.readFileSync(args['session-file'] || '/tmp/b1/session.json', 'utf8').trim();
const KEY = 'sb-ljucxyyfyuyybrlvhawm-auth-token';
const VIEWS = (args.views || 'dashboard,students,attendance,plans,servants,regularity,outreach,contests,reports,settings,promotion').split(',');
const CHROME = process.env.CHROME_PATH || '/usr/bin/google-chrome';

async function newCtx(browser) {
  const ctx = await browser.newContext({
    viewport: { width: 360, height: 640 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
    locale: 'ar-EG', timezoneId: 'Africa/Cairo',
  });
  await ctx.addInitScript(([k, v]) => { try { localStorage.setItem(k, v); } catch (_) {} }, [KEY, SESSION]);
  return ctx;
}

const boot = async (page) => {
  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 120000 });
  await page.waitForFunction(() => window.__ktAppReady === true, null, { timeout: 120000 });
  await page.evaluate(async () => { try { await navigator.serviceWorker.ready; } catch (_) {} });
};

/* بيدخل الشاشة ويستنى محتواها يستقر، وبيرجّع اللي المستخدم شايفه */
async function visit(page, view, { timeout = 30000 } = {}) {
  const before = Date.now();
  await page.evaluate(v => window.go(v), view);
  const state = await page.waitForFunction((v) => {
    const el = document.getElementById(v + 'View');
    if (!el) return null;
    const note = el.querySelector('.kt-lazy-note');
    if (note) return null;                       /* لسه بتحمّل أو قالت إنها مش موجودة */
    const t = (el.innerText || '').trim();
    return t.length > 10 ? { len: t.length, text: t.slice(0, 120) } : null;
  }, view, { timeout }).catch(() => null);
  const res = state ? await state.jsonValue() : null;
  const note = await page.evaluate(v => {
    const el = document.querySelector('#' + v + 'View .kt-lazy-note');
    return el ? (el.innerText || '').replace(/\s+/g, ' ').trim() : null;
  }, view);
  return { ok: !!res, ms: Date.now() - before, textLen: res ? res.len : 0, sample: res ? res.text : '', note };
}

const run = async () => {
  const browser = await chromium.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const report = { generatedAt: new Date().toISOString(), baseUrl: BASE, views: [], neverVisited: null, failures: [] };

  for (const view of VIEWS) {
    const ctx = await newCtx(browser);
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', e => errs.push(String(e).slice(0, 120)));
    try {
      await boot(page);
      /* أونلاين: افتح الشاشة مرة، فملفاتها تتخزّن في كاش الـ service worker */
      const online = await visit(page, view);
      /* النت بيتقطع خالص: أي طلب شبكة بيفشل، والكاش هو اللي بيخدم */
      await ctx.setOffline(true);
      await page.reload({ waitUntil: 'domcontentloaded', timeout: 120000 });
      await page.waitForFunction(() => window.__ktAppReady === true, null, { timeout: 120000 });
      const offline = await visit(page, view);
      report.views.push({ view, online, offline, ok: offline.ok, pageErrors: errs.slice(0, 3) });
      console.log(view, '| online', online.textLen, '| offline', offline.ok ? 'OK ' + offline.textLen : 'FAILED', offline.note ? '| note: ' + offline.note.slice(0, 60) : '');
    } catch (e) {
      report.failures.push({ view, error: String(e).slice(0, 200) });
      console.log(view, '| ERROR', String(e).slice(0, 120));
    }
    await ctx.close();
  }

  /* الشاشة اللي ما اتفتحتش قبل كده والنت مقطوع: لازم تقول كلام واضح */
  try {
    const ctx = await newCtx(browser);
    const page = await ctx.newPage();
    await boot(page);
    const never = args.never || 'contests';
    await ctx.setOffline(true);
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 120000 });
    await page.waitForFunction(() => window.__ktAppReady === true, null, { timeout: 120000 });
    const res = await visit(page, never, { timeout: 15000 });
    report.neverVisited = { view: never, ...res, honest: !!res.note && !res.ok };
    console.log('never-visited', never, '| note shown:', !!res.note, '| content:', res.ok);
    await ctx.close();
  } catch (e) {
    report.failures.push({ stage: 'never-visited', error: String(e).slice(0, 200) });
    console.log('never-visited ERROR', String(e).slice(0, 120));
  }

  await browser.close();
  fs.writeFileSync(OUT, JSON.stringify(report, null, 1));
  const okCount = report.views.filter(v => v.ok).length;
  console.log('\n' + okCount + '/' + report.views.length + ' views opened offline with content');
  console.log('never-visited honest message:', report.neverVisited && report.neverVisited.honest);
  process.exitCode = okCount === report.views.length && (report.neverVisited ? report.neverVisited.honest : false) ? 0 : 1;
};

run().catch(e => { console.error('OFFLINE PROOF FAILED', e); process.exit(1); });
