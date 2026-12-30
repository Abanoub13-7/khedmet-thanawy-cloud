#!/usr/bin/env node
/* tools/gate/lazy-durable.test.mjs — behavioural test for the "make it durable" request.
 *
 * Loads lazy.js against a fake window and a fake service-worker controller, opens a view, then
 * fires controllerchange twice. Every one of those must produce a kt-cache-view post for that
 * view: the worker skips what it already has, so the page must never decide on its own that a
 * view is done. A flag set after the send and read before the next one — the mutation that walks
 * past a source-text check — fails here, because the second post does not happen.
 *
 * Exit 0 = pass. Exit 1 = at least one assertion failed.
 */
import fs from 'node:fs';
import vm from 'node:vm';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SRC = fs.readFileSync(join(ROOT, 'lazy.js'), 'utf8');

function makeEnv() {
  const posts = [];
  const listeners = {};
  const sw = {
    controller: { postMessage: m => posts.push(m) },
    addEventListener: (t, f) => { (listeners[t] = listeners[t] || []).push(f); },
  };
  const el = tag => ({
    tagName: tag, setAttribute() { }, remove() { },
    get firstChild() { return null; }, insertBefore() { },
  });
  const document = {
    currentScript: null,
    head: { appendChild: node => { setTimeout(() => { if (node.onload) node.onload(); }, 0); } },
    createElement: tag => el(tag),
    getElementById: () => null,
    querySelector: () => null,
  };
  const window = {
    navigator: { serviceWorker: sw, onLine: true },
    document,
    requestIdleCallback: null,
    setTimeout,
  };
  window.window = window;
  const sandbox = {
    window, document, navigator: window.navigator, console, setTimeout, clearTimeout,
    Promise, Object, Array, String, Number, Error, JSON, Math,
  };
  sandbox.globalThis = sandbox;
  sandbox.self = window;
  vm.createContext(sandbox);
  vm.runInContext(SRC, sandbox, { filename: 'lazy.js' });
  const fire = t => { for (const f of listeners[t] || []) f(); };
  return { posts, fire, KTLoad: window.KTLoad };
}

const results = [];
const check = (name, ok, detail) => results.push({ name, ok, detail });

const env = makeEnv();
if (!env.KTLoad) {
  check('lazy.js exposes KTLoad', false, 'no KTLoad');
} else {
  await env.KTLoad.need('students');
  const count = () => env.posts.filter(p => p && p.type === 'kt-cache-view').length;
  check('opening a view posts kt-cache-view', count() === 1, 'posts=' + count());

  env.fire('controllerchange');
  check('controllerchange re-sends for a view already sent', count() === 2, 'posts=' + count());

  env.fire('controllerchange');
  check('a second controllerchange re-sends too', count() === 3, 'posts=' + count());

  const urls = (env.posts[0] || {}).urls || [];
  /* العدد بيتقرا من خريطة lazy.js نفسها، مش رقم مكتوب هنا: الرقم الثابت كان بيقع كل مرة
     شاشة تكبر، والفشل بيقول «القايمة غلط» وهو في الحقيقة الرقم اللي قدم. */
  const mapStudents = (/students:\s*\[([^\]]*)\]/.exec(SRC) || [null, ''])[1]
    .split(',').map(x => x.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean);
  check('the post carries the view\'s own file list',
    urls.length === mapStudents.length && urls.every(u => /\.js$/.test(u)) && mapStudents.every(f => urls.includes(f)),
    JSON.stringify(urls.slice(0, 3)) + ' … n=' + urls.length + ' expected=' + mapStudents.length);
}

let failed = 0;
for (const r of results) {
  if (!r.ok) failed++;
  console.log((r.ok ? 'ok   ' : 'FAIL ') + r.name + ' — ' + r.detail);
}
console.log(failed === 0 ? 'ALL PASS' : failed + ' FAILED');
process.exit(failed === 0 ? 0 : 1);
