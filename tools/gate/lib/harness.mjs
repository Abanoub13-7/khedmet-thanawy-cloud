/* tools/gate/lib/harness.mjs — shared plumbing for the quality gate.
 *
 * No dependencies. Loads the app's classic scripts into a VM sandbox so the
 * pure logic can be tested in Node exactly as the browser runs it.
 */
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import path from 'node:path';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

export const read = rel => readFileSync(path.join(ROOT, rel), 'utf8');
export const exists = rel => existsSync(path.join(ROOT, rel));
export const sha256 = rel => createHash('sha256').update(readFileSync(path.join(ROOT, rel))).digest('hex');

/* ---------------------------------------------------------------- results */

export function createRun(name) {
  const results = [];
  const api = {
    name,
    check(id, label, fn) {
      let ok = false, detail = '';
      try {
        const r = fn();
        if (r && typeof r === 'object') { ok = !!r.ok; detail = r.detail || ''; }
        else ok = r !== false;
      } catch (e) {
        ok = false; detail = 'threw: ' + (e && e.message ? e.message : String(e));
      }
      results.push({ id, label, ok, detail });
      return ok;
    },
    get failed() { return results.filter(r => !r.ok); },
    get passed() { return results.filter(r => r.ok).length; },
    get total() { return results.length; },
    results,
    print() {
      for (const r of results) {
        const tag = r.ok ? 'ok   ' : 'FAIL ';
        console.log(`${tag} [${r.id}] ${r.label}${r.detail ? '  — ' + r.detail : ''}`);
      }
    },
  };
  return api;
}

export const eq = (a, b, label) => ({ ok: a === b, detail: a === b ? '' : `${label || 'value'}: expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}` });
export const truthy = (v, label) => ({ ok: !!v, detail: v ? '' : (label || 'expected truthy') });
export const falsy = (v, label) => ({ ok: !v, detail: !v ? '' : (label || 'expected falsy') });
export const contains = (hay, needle, label) => ({ ok: String(hay).includes(needle), detail: String(hay).includes(needle) ? '' : `${label || 'text'} missing ${JSON.stringify(needle)}` });
export const near = (a, b, tol, label) => ({ ok: Math.abs(a - b) <= tol, detail: Math.abs(a - b) <= tol ? '' : `${label || 'number'}: ${a} vs ${b} (tol ${tol})` });

/* ------------------------------------------------------- browser sandbox */

export function makeLocalStorage(seed = {}) {
  const m = new Map(Object.entries(seed));
  return {
    getItem: k => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)); },
    removeItem: k => { m.delete(k); },
    clear: () => m.clear(),
    key: i => [...m.keys()][i] ?? null,
    get length() { return m.size; },
    _dump: () => Object.fromEntries(m),
    _set: (k, v) => m.set(k, v),
  };
}

export function makeDocument() {
  const noop = () => {};
  const el = () => ({
    addEventListener: noop, removeEventListener: noop, appendChild: noop, remove: noop,
    setAttribute: noop, getAttribute: () => null, querySelector: () => null,
    querySelectorAll: () => [], classList: { add: noop, remove: noop, toggle: noop, contains: () => false },
    style: {}, dataset: {}, innerHTML: '', textContent: '', hidden: false,
    insertBefore: noop, focus: noop, closest: () => null, dispatchEvent: noop,
  });
  return {
    readyState: 'loading',
    addEventListener: noop, removeEventListener: noop,
    getElementById: () => null,
    createElement: el, createTextNode: el,
    querySelector: () => null, querySelectorAll: () => [],
    body: el(), head: el(), documentElement: el(),
    hidden: false,
  };
}

/* Build a sandbox that looks enough like a browser for the app's IIFEs. */
export function makeSandbox(over = {}) {
  const sandbox = {
    console,
    setTimeout, clearTimeout, setInterval, clearInterval, queueMicrotask,
    structuredClone,
    crypto: globalThis.crypto,
    btoa: globalThis.btoa, atob: globalThis.atob,
    TextEncoder, TextDecoder,
    URL, URLSearchParams,
    Blob: globalThis.Blob,
    performance: globalThis.performance,
    localStorage: makeLocalStorage(),
    sessionStorage: makeLocalStorage(),
    document: makeDocument(),
    navigator: { userAgent: 'gate', onLine: true, language: 'ar-EG' },
    location: { href: 'https://app.test/index.html', origin: 'https://app.test', hash: '', pathname: '/index.html' },
    matchMedia: () => ({ matches: false, addEventListener() {}, addListener() {} }),
    addEventListener() {}, removeEventListener() {}, dispatchEvent: () => true,
    CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o && o.detail; } },
    BroadcastChannel: class { constructor() {} postMessage() {} close() {} },
    requestAnimationFrame: fn => setTimeout(fn, 0),
    indexedDB: undefined,
    ...over,
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;
  return sandbox;
}

/* Load one app script into the sandbox and return it. */
export function load(sandbox, rel) {
  const code = read(rel);
  vm.runInContext(code, sandbox.__ctx || (sandbox.__ctx = vm.createContext(sandbox)), { filename: rel });
  return sandbox;
}

export function loadAll(sandbox, files) { for (const f of files) load(sandbox, f); return sandbox; }

/* A fake KTDB that behaves like db.js: one buffered write per transaction,
 * applied on success, and a switch to make writes fail like a dead network. */
export function makeFakeDB(seed = {}) {
  const tables = {
    servants: [], students: [], meetings: [], attendance: [], auditLog: [], outreach: [],
    settings: [], metadata: [],
  };
  for (const [k, rows] of Object.entries(seed)) tables[k] = rows.map(r => structuredClone(r));
  const state = { writes: 0, failWrites: false, failAfterApply: false, failReads: false, transactions: [], rpcCalls: [], rejectWhen: null, rejectError: null, applied: [], sentBatches: [] };
  const keyOf = (store, rec) => (store === 'settings' || store === 'metadata') ? rec.key : rec.id;

  const fakeReq = promise => {
    const r = {};
    Promise.resolve(promise).then(v => { r.result = v; if (r.onsuccess) r.onsuccess({ target: r }); },
      e => { r.error = e; if (r.onerror) r.onerror({ target: r }); });
    return r;
  };

  function makeStore(store, mode, buffer) {
    const rows = () => tables[store];
    const ro = mode !== 'readwrite';
    return {
      getAll: () => fakeReq(Promise.resolve(rows().map(r => structuredClone(r)))),
      get: k => fakeReq(Promise.resolve(rows().find(r => keyOf(store, r) === k))),
      count: () => fakeReq(Promise.resolve(rows().length)),
      put: rec => { if (ro) return fakeReq(Promise.reject(new Error('write in readonly'))); buffer.push({ store, o: 'put', rec: structuredClone(rec) }); return fakeReq(Promise.resolve(keyOf(store, rec))); },
      delete: k => { if (ro) return fakeReq(Promise.reject(new Error('write in readonly'))); buffer.push({ store, o: 'del', key: k }); return fakeReq(Promise.resolve()); },
      clear: () => { if (ro) return fakeReq(Promise.reject(new Error('write in readonly'))); buffer.push({ store, o: 'clear' }); return fakeReq(Promise.resolve()); },
      index: () => ({ getAll: () => fakeReq(Promise.resolve(rows().map(r => structuredClone(r)))) }),
    };
  }

  const DB = {
    DB_NAME: 'fake', DB_VERSION: 3, cloud: true,
    open: async () => { if (state.failReads) throw new Error('Failed to fetch'); return true; },
    isOpen: () => true,
    transaction: async (names, mode, fn) => {
      const list = Array.isArray(names) ? names : [names];
      state.transactions.push({ names: list, mode });
      if (mode !== 'readwrite' && state.failReads) throw new Error('Failed to fetch');
      const buffer = [];
      const stores = {};
      list.forEach(n => { if (!tables[n]) tables[n] = []; stores[n] = makeStore(n, mode, buffer); });
      const result = await fn(stores);
      if (mode === 'readwrite' && buffer.length) {
        if (state.failWrites) throw new Error('Failed to fetch');
        const asOps = buffer.map(op => op.o === 'put'
          ? { s: op.store, o: 'put', id: String(op.rec.id != null ? op.rec.id : op.rec.key), d: op.rec }
          : { s: op.store, o: op.o, id: String(op.key) });
        state.sentBatches.push(asOps);
        /* الرد الضايع: السيرفر خد الدفعة وطبّقها، والعميل ما وصلوش الرد — الشكل الحقيقي للـ timeout الغامض */
        if (state.failAfterApply) {
          for (const op of buffer) {
            const arr = tables[op.store];
            if (op.o === 'clear') arr.length = 0;
            else if (op.o === 'del') { const i = arr.findIndex(r => (r.id ?? r.key) === op.key); if (i >= 0) arr.splice(i, 1); }
            else { const i = arr.findIndex(r => (r.id ?? r.key) === (op.rec.id ?? op.rec.key)); if (i >= 0) arr[i] = op.rec; else arr.push(op.rec); }
          }
          state.writes++;
          throw new Error('Failed to fetch');
        }
        if (state.rejectWhen && state.rejectWhen(asOps)) throw state.rejectError || new Error('rejected');
        for (const op of buffer) {
          const arr = tables[op.store];
          // buffer entries are not tagged by store in this fake; single-store writes only
          if (op.o === 'clear') arr.length = 0;
          else if (op.o === 'del') { const i = arr.findIndex(r => (r.id ?? r.key) === op.key); if (i >= 0) arr.splice(i, 1); }
          else { const i = arr.findIndex(r => (r.id ?? r.key) === (op.rec.id ?? op.rec.key)); if (i >= 0) arr[i] = op.rec; else arr.push(op.rec); }
        }
        state.writes++;
      }
      return result;
    },
    /* دفعة عمليات جاهزة (تُستخدم لعزل عملية مرفوضة). rejectWhen بتحاكي رفض السيرفر
       لدفعة معينة، فتقدر تختبر العزل والترتيب بنفس سلوك الخادم: الدفعة كلها تفشل أو تنجح. */
    applyOps: async (ops) => {
      state.rpcCalls.push({ rpc: 'kt_apply', ops });
      if (state.rejectWhen && state.rejectWhen(ops)) throw state.rejectError || new Error('rejected');
      if (state.failWrites) throw new Error('Failed to fetch');
      for (const op of ops) {
        const arr = tables[op.s] || (tables[op.s] = []);
        const kv = (op.s === 'settings' || op.s === 'metadata');
        if (op.o === 'clear') { arr.length = 0; continue; }
        if (op.o === 'del') { const i = arr.findIndex(r => (kv ? r.key : r.id) === op.id); if (i >= 0) arr.splice(i, 1); continue; }
        const rec = kv ? { key: op.id, value: op.v } : op.d;
        const i = arr.findIndex(r => (kv ? r.key : r.id) === op.id);
        if (i >= 0) arr[i] = structuredClone(rec); else arr.push(structuredClone(rec));
      }
      state.applied.push(...ops);
      state.writes++;
    },
    reqP: req => new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); }),
    getMeta: async k => (tables.metadata.find(r => r.key === k) || {}).value,
    setMeta: async (k, v) => { const i = tables.metadata.findIndex(r => r.key === k); if (i >= 0) tables.metadata[i].value = v; else tables.metadata.push({ key: k, value: v }); },
    countsAll: async () => Object.fromEntries(Object.keys(tables).map(k => [k, tables[k].length])),
    setRole: () => {}, getRole: () => 'admin',
    onAuthState: () => {}, startRealtime: async () => {}, notifyChanged: () => {},
    session: async () => ({ user: { id: 'u-test' } }),
  };
  return { DB, tables, state };
}
