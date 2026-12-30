#!/usr/bin/env node
/* tools/gate/gate.mjs — the quality gate.
 *
 *   node tools/gate.mjs                  full run (L0 version, L1 static, L2 unit, L3 contract,
 *                                        L5 flows, L6 dialogs, L4 browser - the browser layer
 *                                        runs last and reports SKIP when no Chrome is available)
 *   node tools/gate.mjs --fast           L0 version + L1 static only (no unit/contract/flows/dialogs/browser)
 *   node tools/gate.mjs --update-manifest  regenerate the precache manifest (after a VERSION bump)
 *   node tools/gate.mjs --json           machine-readable summary
 *
 * Exit code 0 only when every check passed. A skipped layer is reported as SKIP and
 * counts as a failure under --strict (used by CI).
 */
import { runStatic } from './checks/static.mjs';
import { versionsOf as versionVersionsOf, compare as versionCompare } from './check-version-unified.mjs';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const args = new Set(process.argv.slice(2));
const fast = args.has('--fast');
const strict = args.has('--strict');
const json = args.has('--json');
const dumpIds = args.has('--ids');
const updateManifest = args.has('--update-manifest');

const started = Date.now();
const layers = [];

/* --fast بيشيل الطبقات و--strict بيرفض الطبقات المشيلة: الطلبين بيتناقضوا، والنتيجة
   كانت GATE RED على شجرة سليمة — أحمر بيتقرا كعطل في الشجرة فيخلي الناس ما تثقش
   في البوابة. بنرفض التركيبة نفسها هنا، بكود خروج مختلف عن فشل البوابة (2 مش 1)،
   وبمسار لوحده ما بيكتبش حكم ولا ملخص. */
if (fast && strict) {
  console.log('--fast and --strict contradict each other: --fast skips layers and --strict refuses skipped layers. Run plain --fast, or the full gate with --strict. Nothing was checked.');
  process.exit(2);
}

function record(layer) { layers.push(layer); }

record(runStatic({ updateManifest }));

/* ---------------------------------------------------- I9 acceptance (L1b)
   The five scenarios the version rule has to get right, run every time rather than when someone
   remembers. Each one is a real commit in a scratch clone; the whole layer takes a few seconds. */
function acceptanceLayer() {
  const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
  const results = [];
  try {
    const out = execFileSync(process.execPath, [join(ROOT, 'tools/gate/i9-acceptance.mjs'), ROOT], { encoding: 'utf8', cwd: ROOT, timeout: 180000 });
    const pass = /ALL \d+ SCENARIOS PASS/.test(out);
    results.push({ id: 'I9A', label: 'the five I9 acceptance scenarios hold (behavioural)', ok: pass, detail: out.trim().split('\n').slice(-1)[0] });
  } catch (e) {
    results.push({ id: 'I9A', label: 'the five I9 acceptance scenarios hold (behavioural)', ok: false, detail: String((e && (e.stdout || e.message)) || e).slice(0, 300) });
  }
  return { name: 'L1b acceptance', passed: results.filter(r => r.ok).length, total: results.length, results };
}
record(acceptanceLayer());

/* ---------------------------------------------------- version unification (L0)
   بوابة الإصدار بتتنفّذ هنا كخطوة في البوابة نفسها، مش بس كـhook محلي اختياري:
   أي شجرة إصدارها غير موحّد تفشل في CI على الدفع نفسه، حتى لو الدفع حصل بـ--no-verify
   أو من نسخة ما شغّلتش install-hooks.sh. الفحص بيقرا الملفات (شغّالة وHEAD)، مش git status. */
function versionLayer() {
  const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
  const fromTree = rel => { try { return readFileSync(join(ROOT, rel), 'utf8'); } catch (_) { return null; } };
  const fromHead = rel => { try { return execFileSync('git', ['-C', ROOT, 'show', 'HEAD:' + rel], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); } catch (_) { return null; } };
  const results = [];
  const tree = versionVersionsOf(fromTree);
  const treeProblems = tree.APP_VERSION ? versionCompare(tree) : ['APP_VERSION: not found'];
  results.push({ id: 'V1', label: 'the working tree names one version in all four sources', ok: treeProblems.length === 0, detail: treeProblems.join(' | ') });
  const head = versionVersionsOf(fromHead);
  if (head.APP_VERSION) {
    const headProblems = versionCompare(head);
    results.push({ id: 'V2', label: 'HEAD names one version in all four sources', ok: headProblems.length === 0, detail: headProblems.join(' | ') });
    /* الشغّال وHEAD لازم يتفقوا — بس لما ملفات الإصدار تكون مكومتة. وقت bump قبل الكوميت
       الشجرة أحدث بطبيعتها، والحالة اللي بنحمي منها (كوميت ناقص ملفات الإصدار) بيمسكها V2:
       مانيفست جديد مع VERSION قديم جوه نفس الكوميت. */
    const norm = v => String(v || '').replace(/^v\d+-/, '').replace(/-cloud$/, '');
    const t = norm(tree.APP_VERSION), h = norm(head.APP_VERSION);
    let dirty = '';
    try { dirty = execFileSync('git', ['-C', ROOT, 'status', '--porcelain', '--', 'backup-service.js', 'service-worker.js', 'index.html', 'tools/gate/shell-manifest.json'], { encoding: 'utf8' }).trim(); } catch (_) { dirty = ''; }
    if (dirty) results.push({ id: 'V3', label: 'the commit and the working tree name the same version', ok: true, detail: 'version files not committed yet (a bump in progress); V2 covers the commit itself' });
    else results.push({ id: 'V3', label: 'the commit and the working tree name the same version', ok: !!t && t === h, detail: t === h ? '' : ('HEAD ' + (h || '?') + ' ≠ tree ' + (t || '?')) });
  }
  const passed = results.filter(r => r.ok).length;
  return {
    name: 'L0 version',
    passed, total: results.length,
    print: () => results.forEach(r => console.log((r.ok ? 'ok    ' : 'FAIL  ') + '[' + r.id + '] ' + r.label + (r.detail ? '  — ' + r.detail : ''))),
    results,
  };
}
record(versionLayer());

if (!fast) {
  const { runUnit } = await import('./checks/unit.mjs');
  record(await runUnit());

  const { runContract } = await import('./checks/contract.mjs');
  record(await runContract());

  /* L5: whole flows through the screens' own entry points (rounds, exams, export preview). */
  const { runFlows } = await import('./checks/flows.mjs');
  record(await runFlows());

  /* L6: the dialog and panel states people are shown (backup, storage panel, notifications, offline). */
  const { runFlows2 } = await import('./checks/flows2.mjs');
  record(await runFlows2());

  const { runBrowser } = await import('./checks/browser.mjs');
  record(await runBrowser());
}

/* --------------------------------------------------- check ids are unique
   سؤال «أنهي I45 وقع؟» ضيّع وقت كتير: الـid الواحد بيتكرر في الفحص الواحد أكتر من
   مرة، والـFAIL كان بيقول [I45] من غير ما تعرف أنهي تأكيد. الـFAIL بقى بيطبع
   العنوان كمان، والفحص ده بيمنع إن يتولد id جديد متكرر من غير ما حد ياخد باله.
   التكرارات اللي موجودة أصلًا متسجلة في الملف الجانبي، وأي تكرار جديد فوق
   العدد المسجل بيفشل. */
const idIssues = [];
try {
  const known = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'known-duplicate-ids.json'), 'utf8'));
  /* known-duplicate-ids.json خريطة id → أقصى عدد مسجّل. المقارنة بالعدد مش بالوجود:
     id متكرر ست مرات مسجّل 6، فالسابعة تفشل؛ والجديد على الإطلاق حده 1. القائمة
     تقدر تقصر بس، وأي تكرار جديد فوق المسجّل بيفشل.
     ملاحظة: في --fast مفيش غير static في layers، فالفحص ده ما بيشوفش تكرارات
     unit/browser هناك — الأحمر الكامل بيجي من البوابة الكاملة في CI. */
  const counts = new Map();
  for (const l of layers) for (const x of (l.results || [])) counts.set(x.id, (counts.get(x.id) || 0) + 1);
  for (const [id, n] of counts) {
    const ceiling = known[id] || 1;
    if (n > ceiling) idIssues.push('[' + id + '] appears ' + n + ' times, ' + ceiling + ' recorded');
  }
} catch (e) {
  idIssues.push('known-duplicate-ids.json could not be read: ' + (e && e.message ? e.message : String(e)));
}
/* --fast runs only the static layer, so its counts are a subset of the full run's and can
   never exceed a ceiling. Reporting 1/1 there is a green for a check that examined nothing:
   the same defect as a check that cannot fail. The layer says SKIP instead, and --strict
   already turns a skip into a failure, so CI's verdict is unchanged. */
const idLayersSkipped = fast
  ? '--fast: only the static layer ran, so ids in unit/contract/flows/dialogs/browser were not counted'
  : null;
/* ولو حد شال التخطي، الفحص نفسه بيسقط بدل ما الطبقة تدّعي حكم على فحص ما اتعملش. */
const idFastUnskipped = fast && !idLayersSkipped;
const idResults = [{
  id: 'I438',
  label: 'no check id appears more often than the count recorded for it, so a FAIL names one assertion',
  ok: idIssues.length === 0 && !idFastUnskipped,
  detail: idFastUnskipped
    ? '--fast ran only the static layer, so this layer must report SKIP instead of a verdict'
    : idIssues.slice(0, 8).join(' | '),
}];
layers.push({
  name: 'L9 check ids',
  passed: (idIssues.length || idFastUnskipped) ? 0 : 1,
  total: 1,
  skipped: idLayersSkipped,
  results: idResults,
  /* من غير print الطبقة كانت بتطلع «SKIP not run» وأحمرها ما كانش بيقول سببه. */
  print: () => idLayersSkipped
    ? console.log('SKIP  [I438] ' + idLayersSkipped)
    : idResults.forEach(x => console.log((x.ok ? 'ok    ' : 'FAIL  ') + '[' + x.id + '] ' + x.label + (x.detail ? '  — ' + x.detail : ''))),
});

/* ------------------------------------------------------------- reporting */
const summary = layers.map(l => ({
  layer: l.name,
  passed: l.passed,
  total: l.total,
  skipped: l.skipped || null,
  failed: l.results ? l.results.filter(x => !x.ok).map(x => `[${x.id}] ${x.label}${x.detail ? ' — ' + x.detail : ''}`) : [],
}));

if (dumpIds) {
  /* --ids: كل id وعدده زي ما البوابة شافته. الأرقام دي هي اللي المفروض تتسجل في
     known-duplicate-ids.json بدل ما تتقدّر من نص الملفات. */
  const c = {};
  for (const l of layers) for (const x of (l.results || [])) c[x.id] = (c[x.id] || 0) + 1;
  console.log(JSON.stringify(c, null, 1));
}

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

/* الملخص بيتكتب في ملف كمان، مش في الستريم بس: السجل اللي بيتقطع بيضيّع الأرقام،
   والملف هو الإثبات. المسار من KTGATE_SUMMARY وإلا gate-summary.txt في جذر الريبو. */
function summaryText(verdict) {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
  let sha = 'unknown', version = 'unknown';
  try { sha = execFileSync('git', ['-C', root, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(); } catch (_) { /* مش ريبو */ }
  try { version = versionVersionsOf(rel => { try { return readFileSync(join(root, rel), 'utf8'); } catch (_) { return null; } }).APP_VERSION || 'unknown'; } catch (_) { /* تجاهل */ }
  const lines = [];
  lines.push('GATE SUMMARY');
  lines.push('commit: ' + sha);
  lines.push('version: ' + version);
  lines.push('time: ' + new Date().toISOString());
  lines.push('mode: ' + (fast ? '--fast' : 'full') + (strict ? ' --strict' : '') + (json ? ' --json' : ''));
  lines.push('layers:');
  for (const s2 of summary) {
    if (s2.skipped) lines.push('  ' + s2.layer + ': SKIP — ' + s2.skipped);
    else lines.push('  ' + s2.layer + ': ' + s2.passed + '/' + s2.total);
    for (const f of s2.failed) lines.push('    FAIL ' + f);
  }
  const total = summary.reduce((n, s2) => n + (s2.skipped ? 0 : s2.total), 0);
  const passed = summary.reduce((n, s2) => n + (s2.skipped ? 0 : s2.passed), 0);
  lines.push('checks: ' + passed + '/' + total);
  lines.push('skips: ' + (summary.filter(s2 => s2.skipped).length || 'none'));
  lines.push('verdict: ' + verdict);
  return lines.join('\n') + '\n';
}

const verdict = failed ? 'GATE RED' : 'GATE GREEN';
try {
  const out = process.env.KTGATE_SUMMARY || join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'gate-summary.txt');
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, summaryText(verdict), 'utf8');
  if (!json) console.log('summary file: ' + out);
} catch (e) {
  console.log('summary file could not be written: ' + (e && e.message ? e.message : String(e)));
}

/* اطبع الحكم، استنى الكتابة تتصرف، وبعد كده اخرج بالكود: process.exit لوحده بيرمي آخر
   جزء من الستريم، وprocess.exitCode لوحده بيسيب العملية عايشة لو فيه handle مفتوح. */
const verdictLine = failed ? '\nGATE RED\n' : '\nGATE GREEN\n';
process.stdout.write(verdictLine, () => process.exit(failed ? 1 : 0));
