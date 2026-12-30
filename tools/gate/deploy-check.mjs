#!/usr/bin/env node
/* tools/gate/deploy-check.mjs — L5: is the live site the commit we just pushed?
 *
 *   node tools/gate/deploy-check.mjs
 *
 * 1. Fetches the live files and compares their sha256 with the working tree.
 * 2. Checks the live service-worker VERSION equals the local one.
 * 3. Opens the live site in Chrome: the app reaches a screen, and a student.html
 *    navigation lands on the student page, not on the app.
 *
 * Exit 0 only if everything matches. Nothing is written to the site.
 */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from './lib/harness.mjs';

const SITE = process.env.KTGATE_SITE || 'https://khedmet-thanawy-cloud.vercel.app';

/* The version/bytes rule runs here, in the deploy layer, so it is wired to something instead of
   being a script someone has to remember. It is a child process because it exits on its own. */
function versionBytesRule() {
  try {
    const out = execFileSync(process.execPath, [path.join(ROOT, 'tools/gate/check-deployed.mjs'), '--url', SITE, '--strict'], { encoding: 'utf8', timeout: 120000 });
    return { ok: true, detail: out.trim().split('\n').slice(-1)[0] };
  } catch (e) {
    return { ok: false, detail: String((e && (e.stdout || e.message)) || e).slice(0, 300) };
  }
}
const FILES = ['service-worker.js', 'index.html', 'cloud-config.js', 'roles.js', 'attendance.js', 'manifest.webmanifest'];

const sha = buf => createHash('sha256').update(buf).digest('hex');
let bad = 0;
const say = (ok, label, detail = '') => {
  if (!ok) bad++;
  console.log(`${ok ? 'ok   ' : 'FAIL '} ${label}${detail ? '  — ' + detail : ''}`);
};

/* ---------------------------------------------------------------- files */
const liveSW = await (await fetch(`${SITE}/service-worker.js`, { cache: 'no-store' })).text();
const localSW = readFileSync(path.join(ROOT, 'service-worker.js'), 'utf8');
const liveVersion = (/const VERSION = '([^']+)'/.exec(liveSW) || [])[1];
const localVersion = (/const VERSION = '([^']+)'/.exec(localSW) || [])[1];
say(liveVersion === localVersion, `live cache version is ${localVersion}`, `live: ${liveVersion}`);

for (const f of FILES) {
  const res = await fetch(`${SITE}/${f}`, { cache: 'no-store' });
  if (!res.ok) { say(false, `${f} is served`, `HTTP ${res.status}`); continue; }
  const live = Buffer.from(await res.arrayBuffer());
  const local = readFileSync(path.join(ROOT, f));
  say(sha(live) === sha(local), `${f} matches the commit`, sha(live) === sha(local) ? '' : `${live.length} live vs ${local.length} local bytes`);
}

const home = await (await fetch(`${SITE}/`, { cache: 'no-store' })).text();
say(home.includes('kt-app-end'), 'the root document is complete (kt-app-end present)');

/* --------------------------------------------------------------- browser */
async function loadChromium() {
  const candidates = [
    process.env.KTGATE_DEPS ? path.join(process.env.KTGATE_DEPS, 'node_modules/playwright-core/index.js') : null,
    '/workspace/gate-deps/node_modules/playwright-core/index.js',
  ].filter(Boolean);
  const pick = m => m.chromium || (m.default && m.default.chromium) || null;
  try { const m = await import('playwright-core'); if (pick(m)) return pick(m); } catch { /* fall through */ }
  for (const c of candidates) {
    try { const m = await import('file://' + c); if (pick(m)) return pick(m); } catch { /* next */ }
  }
  return null;
}

const chromium = await loadChromium();
if (!chromium) {
  say(false, 'browser check', 'playwright-core not found');
} else {
  const browser = await chromium.launch({ executablePath: process.env.KTGATE_CHROME || '/usr/bin/google-chrome', args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'ar-EG', timezoneId: 'Africa/Cairo' });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  try {
    await page.goto(SITE + '/', { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForSelector('#dashboardView', { timeout: 20000 });
    const state = await page.evaluate(() => ({
      gate: !!document.getElementById('ktCloudGate'),
      booting: (() => { const o = document.getElementById('bootOverlay'); return !!(o && !o.hidden); })(),
    }));
    say(state.gate || !state.booting, 'the live app reaches a usable screen', JSON.stringify(state));

    await page.goto(SITE + '/student.html#t=AbCdEfGhIjKlMnOpQrStUv', { waitUntil: 'domcontentloaded', timeout: 30000 });
    const stu = await page.evaluate(() => ({
      stuRoot: !!document.getElementById('stuRoot'),
      appShell: !!document.getElementById('dashboardView'),
      title: document.title,
    }));
    say(stu.stuRoot && !stu.appShell, 'a student.html navigation lands on the student page', JSON.stringify(stu));
    say(errors.length === 0, 'no script error on the live site', errors.slice(0, 2).join(' | '));
  } catch (e) {
    say(false, 'browser check', e.message.split('\n')[0]);
  } finally {
    await ctx.close().catch(() => {});
    await browser.close().catch(() => {});
  }
}

/* the version/bytes rule, wired into the deploy layer rather than left as a script to remember */
{
  const r = versionBytesRule();
  say(r.ok, 'the live bundle is the tree under its own version (version/bytes rule)', r.detail);
}

console.log(bad ? '\nDEPLOY CHECK RED' : '\nDEPLOY CHECK GREEN');
process.exit(bad ? 1 : 0);
