#!/usr/bin/env node
/* خدمة ثانوي — B1 evidence harness
 *
 * What it does: signs in as test_admin (injected session, never a real servant
 * or the admin account), loads the deployed app in a local Chrome at three
 * viewports, measures boot and per-view render times under a stated network and
 * CPU profile, and screenshots every one of the eleven views.
 *
 * Read-only: it navigates and renders. It never submits a form, never calls a
 * write endpoint, and never touches production data.
 *
 * Usage:
 *   PLAYWRIGHT_PATH=/path/to/playwright-core \
 *   node tools/evidence/harness.mjs --out docs/evidence/<date> \
 *        [--session-file /tmp/b1/session.json] [--base-url https://...] \
 *        [--viewports phone,tablet,desktop] [--cold-runs 3] [--warm-runs 3] \
 *        [--skip-cold] [--skip-warm] [--skip-shots]
 *
 * The session file is the JSON value of the app's localStorage key
 * `sb-<project-ref>-auth-token` for the test account. It is a credential: keep
 * it outside the repo and never commit it.
 */
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const PW = process.env.PLAYWRIGHT_PATH || 'playwright-core';
const { chromium } = require(PW);

const CHROME = process.env.CHROME_PATH || '/usr/bin/google-chrome';
const STORAGE_KEY = 'sb-ljucxyyfyuyybrlvhawm-auth-token';

/* The eleven views, in the order the app declares them (app.js VALID_VIEWS). */
const VIEWS = ['dashboard', 'students', 'attendance', 'plans', 'servants',
  'regularity', 'outreach', 'contests', 'reports', 'settings', 'promotion'];

const VIEWPORTS = {
  phone: { width: 360, height: 640, dpr: 2, isMobile: true, hasTouch: true,
    ua: 'Mozilla/5.0 (Linux; Android 13; Pixel 6) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36' },
  tablet: { width: 768, height: 1024, dpr: 1, isMobile: false, hasTouch: true,
    ua: 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15' },
  desktop: { width: 1280, height: 800, dpr: 1, isMobile: false, hasTouch: false,
    ua: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36' },
};

/* Stated profiles. Bytes per second, not bits. */
const PROFILES = {
  cold: { label: 'cold: first open, nothing cached, no service worker',
    down: Math.round(400 * 1024 / 8), up: Math.round(400 * 1024 / 8),
    latency: 150, cpu: 4, cacheDisabled: true },
  warm: { label: 'warm: service worker + IndexedDB already populated',
    down: Math.round(1.6 * 1024 * 1024 / 8), up: Math.round(800 * 1024 / 8),
    latency: 100, cpu: 4, cacheDisabled: false },
};

const QUIET_MS = 400;       /* DOM must be still this long before "settled" */
const args = parseArgs(process.argv.slice(2));
const OUT = path.resolve(args.out || 'docs/evidence/run');
const BASE_URL = args['base-url'] || 'https://khedmet-thanawy-cloud.vercel.app/';
const SESSION_FILE = args['session-file'] || '/tmp/b1/session.json';
const COLD_RUNS = Number(args['cold-runs'] || 3);
const WARM_RUNS = Number(args['warm-runs'] || 3);
const SHOT_VIEWPORTS = (args.viewports || 'phone,tablet,desktop').split(',').map(s => s.trim()).filter(Boolean);

function parseArgs(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const k = a.slice(2);
    const next = argv[i + 1];
    if (next && !next.startsWith('--')) { o[k] = next; i++; } else { o[k] = true; }
  }
  return o;
}

const session = fs.readFileSync(SESSION_FILE, 'utf8').trim();
const sessionEmail = JSON.parse(session).user.email;
const sessionUid = JSON.parse(session).user.id;
if (!/^test-/.test(sessionEmail)) {
  throw new Error('refusing to run: session is not a test account (' + sessionEmail + ')');
}

fs.mkdirSync(OUT, { recursive: true });
const SHOTS = path.join(OUT, 'shots');
fs.mkdirSync(SHOTS, { recursive: true });

const log = (...a) => { console.log(new Date().toISOString().slice(11, 19), ...a); };

async function newContext(browser, vp) {
  const ctx = await browser.newContext({
    viewport: { width: vp.width, height: vp.height },
    deviceScaleFactor: vp.dpr,
    isMobile: vp.isMobile,
    hasTouch: vp.hasTouch,
    userAgent: vp.ua,
    locale: 'ar-EG',
    timezoneId: 'Africa/Cairo',
    colorScheme: 'light',
  });
  await ctx.addInitScript(([key, value]) => {
    try {
      localStorage.setItem(key, value);
      window.__kt = { marks: {}, longtasks: [] };
      window.addEventListener('kt:ready', () => { window.__kt.marks.ktReady = performance.now(); });
      try {
        new PerformanceObserver(list => {
          for (const e of list.getEntries()) window.__kt.longtasks.push(Math.round(e.duration));
        }).observe({ entryTypes: ['longtask'] });
      } catch (_) {}
    } catch (_) {}
  }, [STORAGE_KEY, session]);
  return ctx;
}

async function throttle(ctx, page, profile) {
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: profile.cacheDisabled });
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: profile.latency,
    downloadThroughput: profile.down,
    uploadThroughput: profile.up,
    connectionType: 'cellular3g',
  });
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: profile.cpu });
  return cdp;
}

/* Load once and report the numbers the user would feel. */
async function measureLoad(page) {
  const t0 = Date.now();
  await page.goto(BASE_URL, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction(() => window.__ktAppReady === true, null, { timeout: 180000 });
  const wallMs = Date.now() - t0;
  const m = await page.evaluate(async (quiet) => {
    const now = () => performance.now();
    const active = document.querySelector('.view.active');
    const root = active || document.body;
    let last = now();
    const mo = new MutationObserver(() => { last = now(); });
    mo.observe(root, { subtree: true, childList: true, characterData: true, attributes: true });
    const moBody = new MutationObserver(() => { last = now(); });
    moBody.observe(document.body, { subtree: true, childList: true });
    const deadline = now() + 20000;
    while (now() - last < quiet && now() < deadline) {
      await new Promise(r => setTimeout(r, 50));
    }
    mo.disconnect(); moBody.disconnect();
    const nav = performance.getEntriesByType('navigation')[0] || {};
    const res = performance.getEntriesByType('resource');
    const byType = {};
    for (const r of res) {
      const k = r.initiatorType || 'other';
      byType[k] = byType[k] || { n: 0, kb: 0 };
      byType[k].n++;
      byType[k].kb += (r.transferSize || 0) / 1024;
    }
    const round = o => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, { n: v.n, kb: Math.round(v.kb) }]));
    return {
      marks: window.__kt.marks,
      lastMutation: Math.round(last),
      settledAt: Math.round(now()),
      dcl: Math.round(nav.domContentLoadedEventEnd || 0),
      loadEvent: Math.round(nav.loadEventEnd || 0),
      resources: res.length,
      transferKB: Math.round(res.reduce((a, r) => a + (r.transferSize || 0), 0) / 1024),
      byType: round(byType),
      longTasks: (window.__kt.longtasks || []).slice(0, 12),
      longTaskCount: (window.__kt.longtasks || []).length,
      swControlled: !!navigator.serviceWorker.controller,
      gate: !!document.getElementById('ktCloudGate'),
      watchdogError: /مفيش رد من السيرفر/.test(document.body.innerText || ''),
      activeView: (document.querySelector('.view.active') || {}).id || null,
      version: (document.documentElement.innerHTML.match(/v1-\d+\.\d+\.\d+-cloud/) || [''])[0],
    };
  }, QUIET_MS);
  return { wallMs, ...m };
}

/* Open a view through the app's own go() and time the render to first paint. */
async function timeView(page, view) {
  return await page.evaluate(async (v) => {
    const t0 = performance.now();
    window.go(v);
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    return {
      ms: Math.round((performance.now() - t0) * 10) / 10,
      active: (document.querySelector('.view.active') || {}).id || null,
    };
  }, view);
}

async function settleView(page, view) {
  await page.evaluate(async ([v, quiet]) => {
    const now = () => performance.now();
    const root = document.getElementById(v + 'View') || document.body;
    let last = now();
    const mo = new MutationObserver(() => { last = now(); });
    mo.observe(root, { subtree: true, childList: true, characterData: true, attributes: true });
    const deadline = now() + 8000;
    while (now() - last < quiet && now() < deadline) await new Promise(r => setTimeout(r, 40));
    mo.disconnect();
    try { await document.fonts.ready; } catch (_) {}
    window.scrollTo(0, 0);
  }, [view, 250]);
}

async function shoot(page, view, file) {
  await page.screenshot({ path: file, animations: 'disabled', caret: 'hide', timeout: 60000 });
}

/* What the view actually shows, counted from the DOM rather than described by hand. */
async function contentSignals(page, view) {
  return await page.evaluate((v) => {
    const root = document.getElementById(v + 'View');
    if (!root) return { missing: true };
    const text = (root.innerText || '').replace(/\s+/g, ' ').trim();
    const emptyWords = /لا يوجد|مفيش|لسه|ابدأ|من غير|فاض|مفيش بيانات/;
    return {
      heading: text.split(' ').slice(0, 8).join(' '),
      textLen: text.length,
      rows: root.querySelectorAll('tr').length,
      cards: root.querySelectorAll('.grade-card, .student-card, .card, .stat, .mini-card').length,
      buttons: root.querySelectorAll('button').length,
      emptyState: emptyWords.test(text),
      visible: root.getBoundingClientRect().height > 0,
    };
  }, view);
}

async function run() {
  const browser = await chromium.launch({
    executablePath: CHROME,
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--font-render-hinting=none'],
  });

  const result = {
    generatedAt: new Date().toISOString(),
    baseUrl: BASE_URL,
    account: { email: sessionEmail, uid: sessionUid, role: 'test_admin' },
    chrome: (await browser.version()),
    quietWindowMs: QUIET_MS,
    profiles: PROFILES,
    viewports: {},
    loads: [],
    views: [],
    shots: [],
    failures: [],
  };

  for (const name of SHOT_VIEWPORTS) {
    const vp = VIEWPORTS[name];
    if (!vp) { result.failures.push('unknown viewport ' + name); continue; }
    result.viewports[name] = vp;
    log('viewport', name, vp.width + 'x' + vp.height, 'dpr', vp.dpr);

    /* ---- cold runs: fresh context every time ---- */
    if (!args['skip-cold']) {
      for (let i = 1; i <= COLD_RUNS; i++) {
        const ctx = await newContext(browser, vp);
        const page = await ctx.newPage();
        const errs = [];
        page.on('pageerror', e => errs.push(String(e).slice(0, 160)));
        await throttle(ctx, page, PROFILES.cold);
        try {
          const m = await measureLoad(page);
          result.loads.push({ viewport: name, profile: 'cold', run: i, ...m, pageErrors: errs.slice(0, 4) });
          log('  cold', i, 'ready', m.marks.ktReady && Math.round(m.marks.ktReady), 'settled', m.settledAt, 'transfer', m.transferKB + 'KB');
        } catch (e) {
          result.failures.push({ viewport: name, profile: 'cold', run: i, error: String(e).slice(0, 300) });
          log('  cold', i, 'FAILED', String(e).slice(0, 200));
        }
        await ctx.close();
      }
    }

    /* ---- warm runs + screenshots: one context, installed first ---- */
    if (!args['skip-warm'] || !args['skip-shots']) {
      const ctx = await newContext(browser, vp);
      const page = await ctx.newPage();
      const errs = [];
      page.on('pageerror', e => errs.push(String(e).slice(0, 160)));
      /* install pass: unthrottled, gives the service worker and IndexedDB a chance */
      try {
        await page.goto(BASE_URL, { waitUntil: 'domcontentloaded', timeout: 180000 });
        await page.waitForFunction(() => window.__ktAppReady === true, null, { timeout: 180000 });
        await page.evaluate(async () => {
          try { await navigator.serviceWorker.ready; } catch (_) {}
          await new Promise(r => setTimeout(r, 4000));
        });
        log('  install pass done (sw=' + await page.evaluate(() => !!navigator.serviceWorker.controller) + ')');
      } catch (e) {
        result.failures.push({ viewport: name, stage: 'install', error: String(e).slice(0, 300) });
        log('  install FAILED', String(e).slice(0, 200));
      }

      if (!args['skip-warm']) {
        for (let i = 1; i <= WARM_RUNS; i++) {
          const cdp = await throttle(ctx, page, PROFILES.warm);
          try {
            const m = await measureLoad(page);
            result.loads.push({ viewport: name, profile: 'warm', run: i, ...m, pageErrors: errs.slice(0, 4) });
            log('  warm', i, 'ready', m.marks.ktReady && Math.round(m.marks.ktReady), 'settled', m.settledAt, 'transfer', m.transferKB + 'KB');
          } catch (e) {
            result.failures.push({ viewport: name, profile: 'warm', run: i, error: String(e).slice(0, 300) });
            log('  warm', i, 'FAILED', String(e).slice(0, 200));
          }
          await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 }).catch(() => {});
        }
      }

      /* screenshots: unthrottled so the shot is of the layout, not of a spinner */
      if (args['hide-banner']) {
        /* The test-account banner only exists because this account is a test
         * account: the owner never sees it. Hiding it for the shot is a
         * deliberate, labelled deviation, written to a separate folder. */
        await page.addStyleTag({ content: '#ktStagingBanner{display:none !important}' });
      }
      await page.evaluate(() => { try { window.go('dashboard'); } catch (_) {} });
      const dir = path.join(SHOTS, name + (args['hide-banner'] ? '-nobanner' : ''));
      fs.mkdirSync(dir, { recursive: true });
      for (const view of VIEWS) {
        const t = await timeView(page, view);
        await settleView(page, view);
        const file = path.join(dir, view + '.png');
        try {
          const signals = await contentSignals(page, view);
          await shoot(page, view, file);
          const bytes = fs.statSync(file).size;
          result.shots.push({ viewport: name, view, file: path.relative(OUT, file), bytes, active: t.active, signals });
          result.views.push({ viewport: name, view, renderMs: t.ms, active: t.active });
          log('  shot', name, view, t.ms + 'ms', Math.round(bytes / 1024) + 'KB');
        } catch (e) {
          result.failures.push({ viewport: name, view, stage: 'shot', error: String(e).slice(0, 300) });
          log('  shot FAILED', name, view, String(e).slice(0, 160));
        }
      }
      /* re-open cost: the same view again, already rendered */
      for (const view of VIEWS) {
        const t = await timeView(page, view);
        result.views.push({ viewport: name, view, renderMs: t.ms, active: t.active, reopen: true });
      }
      await ctx.close();
    }
  }

  await browser.close();

  /* --resume: merge into the timings already on disk so one run can be split
   * across short calls. Same key replaces, so re-running one phase is safe. */
  const prevFile = path.join(OUT, 'timings.json');
  if (args.resume && fs.existsSync(prevFile)) {
    try {
      const prev = JSON.parse(fs.readFileSync(prevFile, 'utf8'));
      const merge = (key, a, b) => {
        const out = new Map();
        for (const x of a || []) out.set(key(x), x);
        for (const x of b || []) out.set(key(x), x);
        return [...out.values()];
      };
      result.loads = merge(x => x.viewport + '|' + x.profile + '|' + x.run, prev.loads, result.loads);
      result.views = merge(x => x.viewport + '|' + x.view + '|' + (x.reopen ? 're' : 'first'), prev.views, result.views);
      result.shots = merge(x => x.viewport + '|' + x.view, prev.shots, result.shots);
      result.failures = [...(prev.failures || []), ...result.failures];
      result.viewports = { ...(prev.viewports || {}), ...result.viewports };
      if (prev.account) result.account = prev.account;
      if (prev.baseUrl) result.baseUrl = prev.baseUrl;
    } catch (e) {
      log('resume failed, writing fresh:', String(e).slice(0, 160));
    }
  }

  fs.writeFileSync(path.join(OUT, 'timings.json'), JSON.stringify(result, null, 1));
  fs.writeFileSync(path.join(OUT, 'SUMMARY.md'), summarize(result));
  log('wrote', path.join(OUT, 'timings.json'));
  log('wrote', path.join(OUT, 'SUMMARY.md'));
  if (result.failures.length) log('failures:', JSON.stringify(result.failures));
}

const median = xs => {
  const a = [...xs].sort((x, y) => x - y);
  if (!a.length) return null;
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : Math.round((a[m - 1] + a[m]) / 2);
};
const ms = v => v == null ? '—' : (v >= 1000 ? (v / 1000).toFixed(2) + ' s' : Math.round(v) + ' ms');

function summarize(r) {
  const L = [];
  L.push('# B1 evidence — measured numbers');
  L.push('');
  L.push('Generated ' + r.generatedAt + ' against ' + r.baseUrl + ' with ' + r.chrome + '.');
  L.push('Account: `' + r.account.email + '` (role test_admin). Read-only: the harness navigates and renders, it never submits.');
  L.push('App version served: `' + ((r.loads[0] && r.loads[0].version) || 'unknown') + '`.');
  L.push('');
  L.push('## How the numbers were produced');
  L.push('');
  L.push('- Network and CPU are set through the browser devtools protocol, not estimated.');
  for (const [k, p] of Object.entries(r.profiles)) {
    L.push('- **' + k + '** — ' + p.label + ': ' + Math.round(p.down * 8 / 1024) + ' kbps down, ' +
      Math.round(p.up * 8 / 1024) + ' kbps up, ' + p.latency + ' ms RTT, CPU throttled ' + p.cpu + 'x, browser cache ' +
      (p.cacheDisabled ? 'disabled' : 'enabled') + '.');
  }
  L.push('- "ready" = the moment the app sets `__ktAppReady` (data loaded, first view rendered).');
  L.push('- "settled" = the last DOM mutation in the active view, plus a ' + r.quietWindowMs + ' ms quiet window.');
  L.push('- "transfer" is bytes over the network as the browser reports them. **0 KB means every file came from the');
  L.push('  service-worker cache**: the bytes are not sent again, but they are still parsed and run.');
  L.push('- Per-view numbers are the in-app render of that view after boot (`go(view)` to first paint).');
  L.push('  All eleven views ship in one document, so there is no separate network load per view.');
  L.push('');
  L.push('## Boot');
  L.push('');
  L.push('| viewport | profile | runs | ready (median) | settled (median) | transfer | requests | long tasks |');
  L.push('|---|---|---|---|---|---|---|---|');
  for (const vpName of Object.keys(r.viewports)) {
    for (const profile of ['cold', 'warm']) {
      const rows = r.loads.filter(x => x.viewport === vpName && x.profile === profile);
      if (!rows.length) continue;
      const vp = r.viewports[vpName];
      L.push('| ' + vpName + ' ' + vp.width + '×' + vp.height + ' | ' + profile + ' | ' + rows.length + ' | ' +
        ms(median(rows.map(x => x.marks.ktReady))) + ' | ' + ms(median(rows.map(x => x.settledAt))) + ' | ' +
        median(rows.map(x => x.transferKB)) + ' KB | ' + median(rows.map(x => x.resources)) + ' | ' +
        median(rows.map(x => x.longTaskCount)) + ' |');
    }
  }
  L.push('');
  L.push('### Every boot run, as measured');
  L.push('');
  L.push('| viewport | profile | run | DCL | load | ready | settled | transfer KB | requests | SW | watchdog banner |');
  L.push('|---|---|---|---|---|---|---|---|---|---|---|');
  for (const x of r.loads) {
    L.push('| ' + x.viewport + ' | ' + x.profile + ' | ' + x.run + ' | ' + ms(x.dcl) + ' | ' + ms(x.loadEvent) + ' | ' +
      ms(x.marks.ktReady) + ' | ' + ms(x.settledAt) + ' | ' + x.transferKB + ' | ' + x.resources + ' | ' +
      (x.swControlled ? 'yes' : 'no') + ' | ' + (x.watchdogError ? 'shown' : 'no') + ' |');
  }
  L.push('');
  L.push('## Per-view render (after boot)');
  L.push('');
  L.push('| view | ' + Object.keys(r.viewports).join(' first open | ') + ' first open | ' + Object.keys(r.viewports).join(' re-open | ') + ' re-open |');
  L.push('|---|' + Object.keys(r.viewports).map(() => '---|---').join(''));
  const views = [...new Set(r.views.map(v => v.view))];
  for (const v of views) {
    const cells = [];
    for (const vpName of Object.keys(r.viewports)) {
      const first = r.views.filter(x => x.view === v && x.viewport === vpName && !x.reopen).map(x => x.renderMs);
      cells.push(ms(median(first)));
    }
    for (const vpName of Object.keys(r.viewports)) {
      const again = r.views.filter(x => x.view === v && x.viewport === vpName && x.reopen).map(x => x.renderMs);
      cells.push(ms(median(again)));
    }
    L.push('| ' + v + ' | ' + cells.join(' | ') + ' |');
  }
  L.push('');
  L.push('## Screenshots, and what each one shows');
  L.push('');
  L.push('Folders ending in `-nobanner` were taken with the test-account banner hidden by CSS.');
  L.push('That banner belongs to the test account, not to the owner, and at 1280 px wide it');
  L.push('sits on top of the sidebar, so the honest desktop picture needs it out of the way.');
  L.push('Everything else in those shots is untouched.');
  L.push('');
  L.push('Counted from the DOM at the moment of the shot, not written from memory.');
  L.push('');
  L.push('| viewport | view | starts with | text chars | table rows | cards | buttons | empty state | file |');
  L.push('|---|---|---|---|---|---|---|---|---|');
  for (const s of r.shots) {
    const g = s.signals || {};
    L.push('| ' + s.viewport + ' | ' + s.view + ' | ' + (g.heading || '—') + ' | ' + (g.textLen == null ? '—' : g.textLen) +
      ' | ' + (g.rows == null ? '—' : g.rows) + ' | ' + (g.cards == null ? '—' : g.cards) + ' | ' +
      (g.buttons == null ? '—' : g.buttons) + ' | ' + (g.emptyState ? 'yes' : 'no') + ' | `' + s.file + '` |');
  }
  if (r.failures.length) {
    L.push('');
    L.push('## Failures and gaps');
    L.push('');
    for (const f of r.failures) L.push('- ' + JSON.stringify(f));
  }
  L.push('');
  return L.join('\n');
}

run().catch(e => { console.error('HARNESS FAILED', e); process.exit(1); });
