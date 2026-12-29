#!/usr/bin/env node
/* The measurement that sees a cascade move: computed style of EVERY element in EVERY view,
 * before and after the split. A rule that starts winning an argument shows up here even when
 * every rule still exists and every screenshot matches.
 *
 *   node style-sweep.mjs <treeA> <treeB>
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { chromium } = require('/workspace/gate-deps/node_modules/playwright-core');
const SESSION = fs.readFileSync('/tmp/b1/session.json', 'utf8').trim();
const KEY = 'sb-ljucxyyfyuyybrlvhawm-auth-token';
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' };
/* KT_VIEWS=students narrows the sweep to the views a change can reach. The full list is the
 * default; a page-scoped change should still be swept against every view once, because a cascade
 * move does not stay inside the page that was edited. */
const VIEWS = process.env.KT_VIEWS ? process.env.KT_VIEWS.split(',') : ['dashboard', 'students', 'attendance', 'plans', 'servants', 'regularity', 'outreach', 'contests', 'reports', 'settings', 'promotion'];
const WIDTHS = process.env.KT_WIDTHS ? process.env.KT_WIDTHS.split(",").map(Number) : [360, 768, 1280];
/* KT_SEED_STUDENTS=62 seeds synthetic members into the students view before sampling.
 *
 * Why this exists: the students page is empty for the account the sweep can sign in as, and an
 * empty page measures nothing. A signed-in session is also not something a second person can
 * reproduce — the token expires, and then every view loads behind a login gate that never
 * finishes booting. Seeding through KTStudentsUI.render needs no data and no live session: the
 * markup and the cascade are the real ones, the members are not.
 *
 * What this does NOT give you: a screenshot of the app as a person sees it. That still needs a
 * session. The comparison of one tree against another does not.
 */
const SEED_STUDENTS = Number(process.env.KT_SEED_STUDENTS || 0);
const SEED_SRC = (n) => `(() => {
  const mk = (i) => ({ id: 'S-' + i, code: 'C' + i, name: 'مخدوم رقم ' + i,
    grade: ['أولى ثانوي', 'تانية ثانوي', 'تالتة ثانوي'][i % 3],
    gender: i % 2 ? 'ولد' : 'بنت', education: 'عام', active: true,
    phone: '0100000' + String(1000 + i),
    birthDate: '200' + (5 + (i % 5)) + '-0' + (1 + (i % 9)) + '-1' + (i % 9),
    joinedAt: '2026-09-0' + (1 + (i % 9)) });
  window.KTData.state.students = Array.from({ length: ${n} }, (_, i) => mk(i + 1));
  try { window.KTStudentsUI.render(window.KTData.state.students); } catch (e) { window.__seedErr = String(e); }
  return (window.KTData.state.students || []).length;
})()`
/* The property list is the coverage of the measurement. It was 22 properties and did not include
 * `bottom`, so a rule that moved in the cascade and changed the attendance save bar's offset from
 * 14px to 66px at 1280 was invisible to a sweep that reported zero. Box, position and paint
 * properties are the ones a cascade move shows up in. */
const PROPS = ['font-size', 'font-weight', 'line-height', 'color', 'background-color', 'background-image', 'display',
  'grid-template-columns', 'grid-template-rows', 'flex-direction', 'flex-wrap', 'flex-grow', 'flex-shrink', 'flex-basis',
  'align-items', 'justify-content', 'gap', 'row-gap', 'column-gap', 'order',
  'margin-top', 'margin-right', 'margin-bottom', 'margin-left',
  'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
  'border-top-width', 'border-right-width', 'border-bottom-width', 'border-left-width',
  'border-top-color', 'border-color', 'border-radius', 'box-shadow', 'outline-width',
  'width', 'height', 'min-width', 'min-height', 'max-width', 'max-height',
  'top', 'right', 'bottom', 'left', 'inset', 'position', 'z-index', 'transform', 'overflow-x', 'overflow-y',
  'opacity', 'visibility', 'text-align', 'text-overflow', 'white-space', 'letter-spacing', 'direction',
  'animation-name', 'transition-property'];

async function serve(root, port) {
  const server = http.createServer((req, res) => {
    const p = decodeURIComponent(req.url.split('?')[0]);
    const f = path.join(root, p === '/' ? 'index.html' : p);
    fs.readFile(f, (e, b) => {
      if (e) { res.writeHead(404); return res.end('nf'); }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
      res.end(b);
    });
  });
  await new Promise(r => server.listen(port, r));
  return server;
}

const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });

async function sweep(root, port) {
  const srv = await serve(root, port);
  const out = {};
  for (const width of WIDTHS) {
    const ctx = await browser.newContext({ viewport: { width, height: 1000 }, locale: 'ar-EG', timezoneId: 'Africa/Cairo' });
    await ctx.addInitScript(([k, v]) => { try { localStorage.setItem(k, v); } catch (_) { } }, [KEY, SESSION]);
    const p = await ctx.newPage();
    await p.goto('http://localhost:' + port + '/', { waitUntil: 'domcontentloaded', timeout: 30000 });
    await p.waitForFunction(() => window.__ktAppReady === true, null, { timeout: 30000 }).catch(() => { });
    for (const view of VIEWS) {
      await p.evaluate(async (v) => { try { await window.go(v); } catch (_) { } }, view);
      await p.waitForTimeout(700);
      if (SEED_STUDENTS && view === 'students') {
        await p.evaluate(SEED_SRC(SEED_STUDENTS));
        await p.waitForTimeout(900);          /* the cards animate in; sample the settled frame */
      }
      /* animations settle before sampling: a card caught mid-fade reports a different opacity for
         reasons that have nothing to do with the cascade */
      /* A finite animation finishes; an infinite one cannot, so it was sampled at whatever frame it
         happened to be on (a floating orb at matrix(...,3.3908,...) against 3.39083). Parking every
         animation at time 0 is also wrong: it rewinds a reveal that had already finished, which read
         as opacity 1 -> 0 on a students KPI card. So: finite animations finish, infinite ones are
         paused and parked at 0. Both states are then the same on both trees. */
      await p.evaluate(() => { try { document.getAnimations().forEach(a => { try { const t = a.effect && a.effect.getComputedTiming ? a.effect.getComputedTiming() : {}; if (t.iterations === Infinity) { a.pause(); a.currentTime = 0; } else { a.finish(); } } catch (_) { try { a.finish(); } catch (_) { } } }); } catch (_) { } });
      await p.waitForTimeout(250);
      /* the text has to stop changing before the styles are sampled: a card that repaints when a
         slow answer lands would otherwise report a height difference that is not the cascade */
      /* the text and the geometry both have to stop changing before the styles are sampled.
         Text alone was not enough: on one run the promotion view had its final text while it was
         still laying out, and reported 62.5px against 81.92px on the same rules. A view that is
         still laying out is not a cascade difference, so the fingerprint covers the subtree's
         shape too: the view's own height, how many elements are in it, and the sum of their
         heights. */
      let last = null, still = 0;
      for (let i = 0; i < 30; i++) {
        const t = await p.evaluate((v) => {
          const el = document.getElementById(v + 'View');
          if (!el) return '';
          const els = el.querySelectorAll('*');
          let sum = 0;
          for (const e of els) sum += e.getBoundingClientRect().height;
          return (el.innerText || '') + '|' + el.getBoundingClientRect().height.toFixed(1) + '|' + els.length + '|' + sum.toFixed(1);
        }, view);
        if (t === last) { still++; if (still >= 3) break; } else { still = 0; last = t; }
        await p.waitForTimeout(200);
      }
      const styles = await p.evaluate((props) => {
        const rows = [];
        const els = document.querySelectorAll('body *');
        let i = 0;
        for (const el of els) {
          if (['SCRIPT', 'LINK', 'STYLE', 'META'].includes(el.tagName)) { i++; continue; }
          /* the boot overlay is a transient status line: its width follows the text it shows at
             that instant, not the cascade. Excluded by name, with this reason. */
          if (el.id === 'bootMsg' || el.closest('#bootOverlay')) { i++; continue; }
          const cs = getComputedStyle(el);
          const key = el.tagName + '#' + (el.id || '') + '.' + (el.className && el.className.toString ? el.className.toString().split(' ').filter(Boolean).join('.') : '') + ':' + i;
          const row = {};
          for (const pr of props) row[pr] = cs.getPropertyValue(pr);
          rows.push([key, row]);
          i++;
        }
        return rows;
      }, PROPS);
      out[width + ':' + view] = styles;
    }
    await ctx.close();
  }
  srv.close();
  return out;
}

const A = await sweep(process.argv[2], 8971);
const B = await sweep(process.argv[3], 8972);
let diffs = 0;
const byProp = {};
for (const k of Object.keys(A)) {
  const a = A[k], b = B[k] || [];
  const mapB = new Map(b.map(([key, row]) => [key, row]));
  for (const [key, row] of a) {
    const other = mapB.get(key);
    if (!other) continue;
    for (const pr of Object.keys(row)) {
      if (row[pr] !== other[pr]) {
        diffs++;
        byProp[pr] = (byProp[pr] || 0) + 1;
        if (diffs <= 15) console.log('DIFF ' + k + ' ' + key + ' ' + pr + ': ' + row[pr] + ' → ' + other[pr]);
      }
    }
  }
}
const uniq = new Set();
for (const k of Object.keys(A)) {
  const a = A[k], b = B[k] || [];
  const mapB = new Map(b.map(([key, row]) => [key, row]));
  for (const [key, row] of a) {
    const other = mapB.get(key);
    if (!other) continue;
    if (Object.keys(row).some(pr => row[pr] !== other[pr])) uniq.add(key);
  }
}
console.log('distinct elements that changed:', uniq.size, JSON.stringify([...uniq].slice(0, 8)));
console.log('total computed-style differences:', diffs);
console.log('by property:', JSON.stringify(byProp));
await browser.close();
