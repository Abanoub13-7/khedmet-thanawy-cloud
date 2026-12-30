#!/usr/bin/env node
/* tools/gate/i9-acceptance.mjs — the five scenarios I9 has to get right.
 *
 * Each one runs in a throwaway clone: the check compares HEAD against the merge-base with main,
 * so it needs real history and it needs to be run against a real commit, not a patched tree.
 *
 *   node tools/gate/i9-acceptance.mjs
 *
 * Exit 0 = every scenario produced the expected verdict.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const SRC = path.resolve(process.argv[2] || '.');
const WORK = fs.mkdtempSync(path.join(os.tmpdir(), 'i9acc-'));

const sh = (args, cwd = WORK, allowFail = false) => {
  try { return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim(); }
  catch (e) { if (allowFail) return null; throw e; }
};

console.log('scratch clone in ' + WORK);
execFileSync('git', ['clone', '--quiet', SRC, WORK], { stdio: 'inherit' });
sh(['config', 'user.email', 'acc@test']);
sh(['config', 'user.name', 'acc']);
sh(['fetch', '--quiet', 'origin', '+refs/heads/*:refs/remotes/origin/*']);
const BASE = execFileSync('git', ['-C', SRC, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
/* origin/main inside the scratch clone is the branch tip, not the real main. Each scenario commits
   one change and asks the version rule for a verdict on that change; pointing origin/main at the
   real main put the branch's own diff into every scenario. The first version-bumping pull request
   after this suite landed in the gate is where that showed: "add a covered file at the same
   version" expected red and got green, because the branch had already moved 2.11.66 to 2.11.67 and
   the rule was answering about that instead of about the scenario's commit. */
sh(['update-ref', 'refs/remotes/origin/main', BASE]);
console.log('scenarios start from ' + BASE.slice(0, 8) + ', merge-base is origin/main (the branch tip)');

function runI9() {
  const runner = path.join(WORK, '_i9run.mjs');
  fs.writeFileSync(runner, `
import { runStatic } from './tools/gate/checks/static.mjs';
const r = runStatic({});
const i9 = r.results.filter(x => x.id === 'I9');
console.log(JSON.stringify(i9.map(x => ({ ok: x.ok, label: x.label, detail: String(x.detail || '').slice(0, 300) }))));
`);
  const out = execFileSync(process.execPath, [runner], { cwd: WORK, encoding: 'utf8' });
  const rows = JSON.parse(out.trim().split('\n').pop());
  return rows.find(x => /merge-base/.test(x.label)) || { ok: null, label: 'not found', detail: JSON.stringify(rows).slice(0, 300) };
}

function bump(version) {
  const read = (f) => fs.readFileSync(path.join(WORK, f), 'utf8');
  const write = (f, t) => fs.writeFileSync(path.join(WORK, f), t);
  write('service-worker.js', read('service-worker.js').replace(/const VERSION = '[^']*'/, "const VERSION = '" + version + "'"));
  const plain = version.replace(/^v1-/, '').replace(/-cloud$/, '');
  write('index.html', read('index.html').replace(/content="v1-[^"]*"/, 'content="v1-' + version + '"').replace(/النسخة السحابية [0-9.]+/, 'النسخة السحابية ' + plain));
  write('backup-service.js', read('backup-service.js').replace(/APP_VERSION = '[^']*'/, "APP_VERSION = '" + plain + "'"));
  const m = JSON.parse(read('tools/gate/shell-manifest.json'));
  m.version = version;
  write('tools/gate/shell-manifest.json', JSON.stringify(m, null, 2) + '\n');
}

function commit(msg) {
  sh(['add', '-A']);
  sh(['commit', '-q', '-m', msg]);
}

const results = [];
const scenario = (name, expect, fn) => {
  sh(['checkout', '-q', '-B', 'scen', BASE]);
  sh(['reset', '-q', '--hard', BASE]);
  fn();
  const r = runI9();
  const pass = r.ok === expect;
  results.push({ name, expect, got: r.ok, pass, detail: r.detail });
  console.log((pass ? 'ok   ' : 'FAIL ') + name + ' — expected ' + (expect ? 'green' : 'red') + ', got ' + (r.ok ? 'green' : 'red'));
  if (!pass) console.log('      ' + r.detail);
};

const append = (f, text) => fs.appendFileSync(path.join(WORK, f), text);

scenario('change + regenerate at the same version', false, () => {
  append('app.js', '\n/* acceptance */\n');
  commit('change app.js, no bump');
});
scenario('bump + regenerate', true, () => {
  append('app.js', '\n/* acceptance */\n');
  bump('v1-9.9.1-cloud');
  commit('bump with the change');
});
scenario('bump, then further change in the same PR', true, () => {
  append('app.js', '\n/* acceptance one */\n');
  bump('v1-9.9.2-cloud');
  commit('bump with the first change');
  append('app.js', '\n/* acceptance two */\n');
  commit('a further change after the bump');
});
scenario('add a covered file at the same version', false, () => {
  fs.writeFileSync(path.join(WORK, 'extra-view.js'), '/* new lazy file */\n');
  const lazy = fs.readFileSync(path.join(WORK, 'lazy.js'), 'utf8');
  fs.writeFileSync(path.join(WORK, 'lazy.js'), lazy.replace(/(var MAP = \{)/, "$1\n    students: ['students-ui.js', 'xlsx-export.js', 'xlsx-import.js', 'students-print.js', 'extra-view.js'],"));
  commit('new covered file, no bump');
});
scenario('change a covered file and set the version DOWN', false, () => {
  append('app.js', '\n/* acceptance downgrade */\n');
  bump('v1-2.11.64-cloud');
  commit('downgrade with a change');
});
scenario('change an uncovered file at the same version', true, () => {
  append('docs/INVARIANTS.md', '\n- acceptance note\n');
  commit('docs only');
});

const failed = results.filter(r => !r.pass).length;
console.log(failed === 0 ? 'ALL ' + results.length + ' SCENARIOS PASS' : failed + ' SCENARIO(S) FAILED');
process.exit(failed === 0 ? 0 : 1);
