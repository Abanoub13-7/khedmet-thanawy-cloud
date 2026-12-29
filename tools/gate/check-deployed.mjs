#!/usr/bin/env node
/* tools/gate/check-deployed.mjs — the external net for the version rule.
 *
 * I9 compares the tree against history. History cannot see what the live site is actually
 * serving, so this asks it: if the deployed bundle claims the same VERSION as this tree, its
 * content must be the same content. Same version with different bytes means a change shipped
 * under a version people already hold in their cache.
 *
 * This is a deploy-time check, not a CI check: a fetch error must never fail a pull request, so
 * every network problem here is a warning and exit 0.
 *
 *   node tools/gate/check-deployed.mjs [--url https://…] [--strict]
 *
 * Exit 0 = consistent, or nothing to compare (offline / different version / not deployed yet).
 * Exit 1 = the live bundle serves this VERSION with different content (only with --strict or a
 *          successful fetch that disagrees).
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..'));
const args = {};
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i];
  if (a.startsWith('--')) { const n = process.argv[i + 1]; if (n && !n.startsWith('--')) { args[a.slice(2)] = n; i++; } else args[a.slice(2)] = true; }
}
const BASE = (args.url || 'https://khedmet-thanawy-cloud.vercel.app').replace(/\/$/, '');

/* A preview build (staging, a branch) is not competing with production's version, and failing it
   because the two happen to share a version would block every preview deploy. The rule is about
   what people receive, so it runs for production builds and for explicit --url runs. */
if (!args.url && process.env.VERCEL_ENV && process.env.VERCEL_ENV !== 'production') {
  console.log('check-deployed: preview build (' + process.env.VERCEL_ENV + ') — nothing compared; the rule runs on production');
  process.exit(0);
}
/* every file the version-tied cache holds, from the manifest: comparing two files while the
   document promised "the bytes" let a stale settings-ui.js pass as matching */
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'tools/gate/shell-manifest.json'), 'utf8'));
const FILES = [...new Set(['service-worker.js', 'index.html', ...Object.keys(manifest.files || {})])];

const local = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const localVersion = (/const VERSION = '([^']+)'/.exec(local('service-worker.js')) || [])[1];
const sha = (buf) => createHash('sha256').update(buf).digest('hex');

/* This runs in the production build path, so it must never be the reason a release fails or a
   build times out. Every fetch is bounded, the whole check has a budget, and exceeding it is the
   same fail-open as a fetch error: "could not verify in time, nothing compared". */
const BUDGET_MS = Number(process.env.KT_DEPLOY_BUDGET_MS || 60000);
const PER_FETCH_MS = Number(process.env.KT_DEPLOY_FETCH_MS || 8000);
const CONCURRENCY = Number(process.env.KT_DEPLOY_CONCURRENCY || 6);
const started = Date.now();
const remaining = () => BUDGET_MS - (Date.now() - started);

async function get(url) {
  const budget = remaining();
  if (budget <= 0) return { error: 'budget exceeded' };
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), Math.max(1, Math.min(PER_FETCH_MS, budget)));
  try {
    const r = await fetch(url, { signal: ctrl.signal, cache: 'no-store' });
    if (!r.ok) return { error: 'HTTP ' + r.status };
    return { text: await r.text() };
  } catch (e) {
    return { error: String((e && e.message) || e) };
  } finally { clearTimeout(t); }
}

async function getAll(urls, concurrency = CONCURRENCY) {
  const out = new Map();
  let i = 0;
  const worker = async () => {
    while (i < urls.length) {
      const url = urls[i++];
      out.set(url, await get(url));
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, urls.length) }, worker));
  return out;
}

if (!localVersion) {
  console.error('check-deployed: no local VERSION — nothing to compare');
  process.exit(1);
}

const served = {};
const probe = await get(BASE + '/service-worker.js');
if (probe.error) { console.log('check-deployed: could not read service-worker.js (' + probe.error + ') — not a failure, nothing compared'); process.exit(0); }
served['service-worker.js'] = probe.text;

const liveVersion = (/const VERSION = '([^']+)'/.exec(served['service-worker.js']) || [])[1];
if (!liveVersion) { console.log('check-deployed: the live worker has no VERSION — nothing compared'); process.exit(0); }

if (liveVersion !== localVersion) {
  /* --strict is for a deploy step: there, a live site that is not this tree is the answer the
     caller asked for, so it fails. Plain runs treat it as "this tree has not shipped yet". */
  const msg = 'check-deployed: live ' + liveVersion + ', tree ' + localVersion + ' — ' +
    (args.strict ? 'the deployment is not serving this tree' : 'different version, nothing to compare (this tree has not shipped yet)');
  if (args.strict) { console.error(msg); process.exit(1); }
  console.log(msg);
  process.exit(0);
}

const fetched = await getAll(FILES.map(f => BASE + '/' + f));
const mismatched = [];
for (const f of FILES) {
  const r = fetched.get(BASE + '/' + f) || { error: 'not fetched' };
  if (r.error) {
    const why = /budget|abort/i.test(r.error) ? 'could not verify in time' : 'could not read ' + f + ' (' + r.error + ')';
    console.log('check-deployed: ' + why + ' — not a failure, nothing compared');
    process.exit(0);
  }
  if (sha(r.text) !== sha(local(f))) mismatched.push(f);
}
if (mismatched.length) {
  console.error('check-deployed: live and tree both say ' + liveVersion + ' but the bytes differ: ' + mismatched.join(', '));
  console.error('That is a change shipped under a version devices already hold. Bump VERSION.');
  process.exit(1);
}
console.log('check-deployed: live and tree both say ' + liveVersion + ' and the served bytes match');
process.exit(0);
