#!/usr/bin/env node
/* tools/gate/sw-install.test.mjs — behavioural test for the worker's install step.
 *
 * Loads service-worker.js with a fake `self` and a fake cache, fires install, and looks at what
 * was actually requested. I446 compares two lists in the source; this asks the worker itself.
 * A batching bug, a dropped file or a stray lazy file all show up here and none of them show up
 * in a list comparison.
 *
 * Exit 0 = pass. Exit 1 = a failed assertion, printed with its detail.
 */
import fs from 'node:fs';
import vm from 'node:vm';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SRC = fs.readFileSync(join(ROOT, 'service-worker.js'), 'utf8');
const ORIGIN = 'https://app.test';
const DOC_MARK = (/const DOC_MARK = '([^']+)'/.exec(SRC) || [])[1] || '';
const HTML = '<html><body>' + DOC_MARK + '</body></html>';

const attempts = [];
/* Caches are keyed by name, the way the browser keys them. A fake whose open() ignores the name
   lets install write into a cache that activate deletes and still pass, which is the class of
   assertion this file exists to avoid. */
const cachesByName = new Map();
const key = u => { const s = String((u && u.url) || u); try { return new URL(s, ORIGIN + '/').href; } catch (_) { return s; } };
const fakeRes = () => ({ ok: true, status: 200, type: 'basic', clone() { return this; }, text: async () => HTML });
const makeCache = (name) => {
  const store = new Map();
  return {
    name,
    store,
    match: async u => store.get(key(u)),
    put: async (u, res) => { store.set(key(u), res); },
    add: async u => {
      const k = key(u);
      attempts.push(k.replace(ORIGIN, ''));
      store.set(k, fakeRes());
    },
    keys: async () => [...store.keys()],
    addAll: async list => { for (const u of list || []) await cache.add(u); },
  };
};
const cache = makeCache('khedmet-thanawy-cloud-shell-test');
cachesByName.set(cache.name, cache);

const handlers = {};
const self = {
  addEventListener: (t, f) => { (handlers[t] = handlers[t] || []).push(f); },
  location: { origin: ORIGIN },
  skipWaiting: async () => { },
  clients: { claim: async () => { }, matchAll: async () => [] },
  registration: { installing: null, waiting: null },
};
const sandbox = {
  self,
  caches: {
    open: async (name) => { if (!cachesByName.has(name)) cachesByName.set(name, makeCache(name)); return cachesByName.get(name); },
    keys: async () => [...cachesByName.keys()],
    delete: async (name) => { cachesByName.delete(name); return true; },
    match: async () => null,
  },
  fetch: async () => fakeRes(),
  Response, URL, TextEncoder, console, setTimeout, clearTimeout, AbortController, AbortSignal,
  /* the worker builds Request('./file'); a browser resolves that against the worker's own URL,
     node's undici refuses a relative one, so the fake resolves it the way the browser does */
  Request: class { constructor(u, opts) { this.url = new URL(String(u), ORIGIN + '/').href; Object.assign(this, opts || {}); } },
};
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(SRC, sandbox, { filename: 'service-worker.js' });

const waits = [];
for (const h of handlers['install'] || []) h({ waitUntil: p => waits.push(p) });
let threw = null;
try { await Promise.all(waits); } catch (e) { threw = String(e && e.message || e); }

const shellBlock = /const SHELL = \[([\s\S]*?)\n\];/.exec(SRC);
const shell = shellBlock ? [...shellBlock[1].matchAll(/'([^']+)'/g)].map(m => m[1]) : [];
const lazyBlock = /var MAP = \{([\s\S]*?)\n  \};/.exec(fs.readFileSync(join(ROOT, 'lazy.js'), 'utf8'));
const lazyFiles = lazyBlock ? [...new Set([...lazyBlock[1].matchAll(/'([^']+\.(?:js|css))'/g)].map(m => m[1]))] : [];

/* Both sides normalised the same way, and compared as SETS. The first version compared an
   absolute '/students-ui.js' against a bare 'students-ui.js', and a count against a count: a lazy
   file could be precached and a shell file dropped in the same run and it still read 61 of 61,
   ALL PASS. A comparison between two things that are never equal in the same format is
   decoration, not an assertion. */
const norm = u => String(u).replace(/^\.\//, '').replace(/^\//, '');
const requested = attempts.map(norm);
const shellSet = new Set(shell.map(norm));
const lazySet = new Set(lazyFiles.map(norm));
const missing = [...shellSet].filter(u => !requested.includes(u));
const extra = requested.filter(u => !shellSet.has(u));
const leaked = [...new Set(requested.filter(u => lazySet.has(u)))];

const results = [];
const check = (name, ok, detail) => results.push({ name, ok, detail });

check('install completed without throwing', threw === null, threw || 'no error');
check('the requested set equals SHELL exactly (nothing dropped, nothing extra)',
  missing.length === 0 && extra.length === 0,
  JSON.stringify({ missing, extra, requested: requested.length, shell: shellSet.size }));
check('no lazy view file was requested at install', leaked.length === 0, leaked.join(',') || 'none');
check('the page itself was requested', requested.includes('index.html'), requested.slice(0, 3).join(','));
/* The files must land in the CACHE the worker names, not in some other cache that activate would
   delete. The fake keys caches by name, so writing to the wrong one now shows up as an empty CACHE. */
const cacheName = ((/const CACHE = '([^']+)'/.exec(SRC) || [])[1] || '') + ((/const VERSION = '([^']+)'/.exec(SRC) || [])[1] || '');
const landed = cachesByName.get(cacheName);
const landedKeys = landed ? [...landed.store.keys()].map(k => k.replace(ORIGIN, '').replace(/^\//, '')) : [];
const landedShell = [...shellSet].filter(u => landedKeys.includes(u));
check('every shell file landed in the CACHE cache, not a temporary one',
  landedShell.length === shellSet.size && landedKeys.length === shellSet.size,
  JSON.stringify({ cache: cacheName, landed: landedKeys.length, shell: shellSet.size, missing: [...shellSet].filter(u => !landedKeys.includes(u)) }));

let failed = 0;
for (const r of results) { if (!r.ok) failed++; console.log((r.ok ? 'ok   ' : 'FAIL ') + r.name + ' — ' + r.detail); }
console.log(failed === 0 ? 'ALL PASS' : failed + ' FAILED');
process.exit(failed === 0 ? 0 : 1);
