#!/usr/bin/env node
/* tools/gate/sw-cache-view.test.mjs — behavioural test for the worker's cache-request handler.
 *
 * Loads service-worker.js with a fake `self`, posts the messages a hostile or buggy page could
 * post, and looks at what actually reached the cache. This exists because a source-text check
 * cannot tell a guard from a guard someone put `false &&` in front of.
 *
 * Exit 0 = every assertion passed. Exit 1 = at least one failed, printed with its detail.
 */
import fs from 'node:fs';
import vm from 'node:vm';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SRC = fs.readFileSync(join(ROOT, 'service-worker.js'), 'utf8');
const ORIGIN = 'https://app.test';

async function run(registration, urls, flipAfterFirstPut) {
  const puts = [];
  const store = new Map();
  const key = u => String((u && u.url) || u);
  const cache = {
    match: async u => store.get(key(u)),
    put: async (u, res) => { store.set(key(u), res); puts.push(key(u)); },
    keys: async () => [...store.keys()],
    addAll: async () => { },
  };
  const handlers = {};
  const self = {
    addEventListener: (t, f) => { (handlers[t] = handlers[t] || []).push(f); },
    location: { origin: ORIGIN },
    skipWaiting: async () => { },
    clients: { claim: async () => { }, matchAll: async () => [] },
    registration,
  };
  const sandbox = {
    self,
    caches: { open: async () => cache, keys: async () => ['c1'], delete: async () => true, match: async () => null },
    fetch: async () => ({ ok: true, status: 200, type: 'basic', clone() { return this; } }),
    Response, Request, URL, TextEncoder, console, setTimeout, clearTimeout, AbortController, AbortSignal,
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(SRC, sandbox, { filename: 'service-worker.js' });
  if (flipAfterFirstPut) {
    let n = 0;
    Object.defineProperty(registration, 'installing', { configurable: true, get: () => (n > 0 ? {} : null) });
    const realPut = cache.put;
    cache.put = async (u, res) => { n++; return realPut(u, res); };
  }
  const waits = [];
  const ev = { data: { type: 'kt-cache-view', urls }, waitUntil: p => waits.push(p), source: null };
  for (const h of handlers['message'] || []) h(ev);
  await Promise.all(waits);
  return puts.map(u => u.replace(ORIGIN, ''));
}

const results = [];
const check = (name, ok, detail) => results.push({ name, ok, detail });

const hostile = await run({ installing: null, waiting: null }, [
  ORIGIN + '/data/students.json',
  ORIGIN + '/evil.js',
  ORIGIN + '/students-ui.js',
  'https://other.test/students-ui.js',
]);
check('only a declared same-origin view file is cached', JSON.stringify(hostile) === JSON.stringify(['/students-ui.js']), JSON.stringify(hostile));

const clean = await run({ installing: null, waiting: null }, [ORIGIN + '/students-ui.js', ORIGIN + '/xlsx-export.js']);
check('declared view files are cached', JSON.stringify(clean) === JSON.stringify(['/students-ui.js', '/xlsx-export.js']), JSON.stringify(clean));

const superseded = await run({ installing: {}, waiting: null }, [ORIGIN + '/students-ui.js']);
check('a superseded worker writes nothing', superseded.length === 0, 'puts=' + superseded.length);

const midLoop = await run({ installing: null, waiting: null },
  [ORIGIN + '/students-ui.js', ORIGIN + '/xlsx-export.js', ORIGIN + '/cards-render.js'], true);
check('the superseded check runs per write, not once before the loop', midLoop.length === 1,
  'puts=' + midLoop.length + ' (a single pre-loop check would write all three)');

let failed = 0;
for (const r of results) {
  if (!r.ok) failed++;
  console.log((r.ok ? 'ok   ' : 'FAIL ') + r.name + ' — ' + r.detail);
}
console.log(failed === 0 ? 'ALL PASS' : failed + ' FAILED');
process.exit(failed === 0 ? 0 : 1);
