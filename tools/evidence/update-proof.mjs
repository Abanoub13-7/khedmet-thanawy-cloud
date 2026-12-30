#!/usr/bin/env node
/* خدمة ثانوي — دليل مسار التحديث (update-proof.mjs)
 *
 * السؤال: بعد رفع نسخة جديدة، الجهاز اللي عنده كاش قديم بيشغّل إيه بالظبط؟
 * وهل ممكن صفحة جديدة تاخد ملفات قديمة من الكاش القديم (أو العكس)؟
 *
 * الطريقة: بنجهّز نسختين من نفس الشجرة (٦٢ و٦٣) كل واحدة فيها علامة في lazy.js
 * (root.KT_BUILD). بنخدم النسخة القديمة على بورت، بنفتح التطبيق لحد ما الـ service worker
 * يبقى شغال والكاش يتملا، وبعدين بنبدّل اللي البورت بيخدمه للنسخة الجديدة وبنعمل reload
 * مرتين. كل تحميل بنسجّل: نسخة الصفحة (meta) وعلامة الملفات (KT_BUILD) والكاشات الموجودة.
 *
 * الشرط اللي لازم يتحقق: في كل تحميل، نسخة الصفحة وعلامة الملفات متطابقتين — مفيش خلط.
 *
 * Usage: PLAYWRIGHT_PATH=... node tools/evidence/update-proof.mjs [--out /tmp/update.json]
 */
import fs from 'fs';
import path from 'path';
import http from 'http';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH || 'playwright-core');

const args = {};
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i];
  if (a.startsWith('--')) { const n = process.argv[i + 1]; if (n && !n.startsWith('--')) { args[a.slice(2)] = n; i++; } else args[a.slice(2)] = true; }
}
const ROOT = args.root || process.cwd();
const OUT = args.out || '/tmp/update-proof.json';
const PORT = Number(args.port || 8897);
const SESSION = fs.readFileSync(args['session-file'] || '/tmp/b1/session.json', 'utf8').trim();
const KEY = 'sb-ljucxyyfyuyybrlvhawm-auth-token';
const CHROME = process.env.CHROME_PATH || '/usr/bin/google-chrome';

const SKIP = new Set(['.git', 'node_modules', 'docs', 'tools', 'test', 'supabase', 'api', 'scripts', 'backups', 'audit']);

/* بنعمل نسخة من الشجرة بعلامة ونسخة معيّنة */
function stage(dir, version, marker) {
  fs.rmSync(dir, { recursive: true, force: true });
  const copy = (from, to) => {
    fs.mkdirSync(to, { recursive: true });
    for (const e of fs.readdirSync(from, { withFileTypes: true })) {
      if (SKIP.has(e.name)) continue;
      const s = path.join(from, e.name), d = path.join(to, e.name);
      if (e.isDirectory()) copy(s, d);
      else fs.copyFileSync(s, d);
    }
  };
  copy(ROOT, dir);
  const sw = path.join(dir, 'service-worker.js');
  fs.writeFileSync(sw, fs.readFileSync(sw, 'utf8').replace(/const VERSION = '[^']+';/, "const VERSION = 'v1-" + version + "-cloud';"));
  const html = path.join(dir, 'index.html');
  let h = fs.readFileSync(html, 'utf8')
    .replace(/content="v1-[^"]+-cloud"/, 'content="v1-' + version + '-cloud"')
    .replace(/النسخة السحابية [0-9.]+ ·/, 'النسخة السحابية ' + version + ' ·');
  fs.writeFileSync(html, h);
  const bk = path.join(dir, 'backup-service.js');
  fs.writeFileSync(bk, fs.readFileSync(bk, 'utf8').replace(/const APP_VERSION = '[^']+';/, "const APP_VERSION = '" + version + "';"));
  const lz = path.join(dir, 'lazy.js');
  fs.writeFileSync(lz, fs.readFileSync(lz, 'utf8').replace("  root.KTLoad = {", "  root.KT_BUILD = '" + marker + "';\n  root.KTLoad = {"));
  return dir;
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.bin': 'application/octet-stream' };
let current = null;
function serve(dir) {
  current = dir;
  return new Promise(resolve => {
    const srv = http.createServer((req, res) => {
      const p = decodeURIComponent(req.url.split('?')[0]);
      let f = path.join(current, p === '/' ? 'index.html' : p);
      if (!f.startsWith(current)) { res.writeHead(403); return res.end(); }
      fs.readFile(f, (err, buf) => {
        if (err) { res.writeHead(404); return res.end('not found'); }
        res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
        res.end(buf);
      });
    });
    srv.listen(PORT, () => resolve(srv));
  });
}

const read = page => page.evaluate(async () => ({
  docVersion: (document.querySelector('meta[name="kt-version"]') || {}).content || null,
  build: window.KT_BUILD || null,
  caches: await caches.keys(),
  swController: !!navigator.serviceWorker.controller,
}));

const run = async () => {
  const oldDir = stage('/tmp/kt-v62', '2.11.62', 'build-62');
  const newDir = stage('/tmp/kt-v63', '2.11.63', 'build-63');
  const srv = await serve(oldDir);
  const browser = await chromium.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const ctx = await browser.newContext({ viewport: { width: 360, height: 640 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await ctx.addInitScript(([k, v]) => { try { localStorage.setItem(k, v); } catch (_) {} }, [KEY, SESSION]);
  const page = await ctx.newPage();
  const steps = [];
  const load = async (label) => {
    await page.goto('http://localhost:' + PORT + '/', { waitUntil: 'domcontentloaded', timeout: 120000 });
    await page.waitForFunction(() => window.__ktAppReady === true, null, { timeout: 120000 }).catch(() => {});
    await page.waitForTimeout(2500);
    const st = await read(page);
    steps.push({ step: label, ...st });
    console.log(label, '| doc', st.docVersion, '| modules', st.build, '| caches', st.caches.length, '| sw', st.swController);
    return st;
  };

  await load('1. old version, first open');
  await load('2. old version, second open (service worker installed)');

  current = newDir;                         /* نفس البورت، نسخة جديدة */
  await load('3. new version, first reload');
  await load('4. new version, second reload');
  await load('5. new version, third reload');

  await browser.close();
  srv.close();

  /* الشرط: الصفحة والملفات من نفس النسخة في كل تحميل */
  const mixed = steps.filter(s => s.docVersion && s.build && !(
    (s.docVersion.includes('2.11.62') && s.build === 'build-62') ||
    (s.docVersion.includes('2.11.63') && s.build === 'build-63')));
  const settled = steps[steps.length - 1];
  const report = { generatedAt: new Date().toISOString(), steps, mixed: mixed.map(s => s.step), finalRuns: settled };
  fs.writeFileSync(OUT, JSON.stringify(report, null, 1));
  console.log('\nmixed page/module versions:', mixed.length ? mixed.map(s => s.step).join(', ') : 'none');
  console.log('what the device ends up running:', settled.docVersion, '/', settled.build);
  process.exitCode = mixed.length === 0 && settled.build === 'build-63' ? 0 : 1;
};

run().catch(e => { console.error('UPDATE PROOF FAILED', e); process.exit(1); });
