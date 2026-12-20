#!/usr/bin/env node
/* tools/gate/gate.mjs — the quality gate.
 *
 *   node tools/gate.mjs                  full run (L1 + L2 + L3 + L4 if a browser is available)
 *   node tools/gate.mjs --fast           L1 only (static, no unit/contract/browser)
 *   node tools/gate.mjs --update-manifest  regenerate the precache manifest (after a VERSION bump)
 *   node tools/gate.mjs --json           machine-readable summary
 *
 * Exit code 0 only when every check passed. A skipped layer is reported as SKIP and
 * counts as a failure under --strict (used by CI).
 */
import { runStatic } from './checks/static.mjs';

const args = new Set(process.argv.slice(2));
const fast = args.has('--fast');
const strict = args.has('--strict');
const json = args.has('--json');
const updateManifest = args.has('--update-manifest');

const started = Date.now();
const layers = [];

function record(layer) { layers.push(layer); }

record(runStatic({ updateManifest }));

if (!fast) {
  const { runUnit } = await import('./checks/unit.mjs');
  record(await runUnit());

  const { runContract } = await import('./checks/contract.mjs');
  record(await runContract());

  const { runBrowser } = await import('./checks/browser.mjs');
  record(await runBrowser());
}

/* ------------------------------------------------------------- reporting */
const summary = layers.map(l => ({
  layer: l.name,
  passed: l.passed,
  total: l.total,
  skipped: l.skipped || null,
  failed: l.results ? l.results.filter(x => !x.ok).map(x => `[${x.id}] ${x.label}${x.detail ? ' — ' + x.detail : ''}`) : [],
}));

if (json) {
  console.log(JSON.stringify({ ok: summary.every(s => !s.failed.length && (!s.skipped || !strict)), layers: summary, ms: Date.now() - started }, null, 2));
} else {
  for (const l of layers) {
    console.log(`\n${l.name}`);
    if (l.print) l.print();
    else console.log('  SKIP  ' + (l.skipped || 'not run'));
  }
  console.log('\n' + summary.map(s => `${s.layer}: ${s.skipped ? 'SKIP' : `${s.passed}/${s.total}`}`).join('   '));
}

const failed = summary.some(s => s.failed.length) || (strict && summary.some(s => s.skipped));
console.log(failed ? '\nGATE RED' : '\nGATE GREEN');
process.exit(failed ? 1 : 0);
