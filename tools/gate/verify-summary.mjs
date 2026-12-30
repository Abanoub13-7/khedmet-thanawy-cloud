#!/usr/bin/env node
/* tools/gate/verify-summary.mjs — the gate's evidence has to be readable after the fact.
 *
 *   node tools/gate/verify-summary.mjs
 *
 * The gate writes gate-summary.txt (KTGATE_SUMMARY overrides the path). The workflow
 * echoes that file in its own step and uploads it as an artifact, and this script is
 * what fails the run when the file is missing, empty, has no verdict line, or claims a
 * green verdict while the gate itself did not succeed.
 *
 * GATE_OUTCOME, when set, is the gate step's outcome (success/failure/cancelled). It is
 * compared with the verdict line so a truncated or stale file cannot pass as green.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const file = process.env.KTGATE_SUMMARY || join(root, 'gate-summary.txt');

const problems = [];
let text = '';
try {
  text = readFileSync(file, 'utf8');
} catch (e) {
  problems.push('the summary file is missing: ' + file);
}

if (text) {
  const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
  const verdict = lines.filter(l => l.startsWith('verdict:')).map(l => l.slice('verdict:'.length).trim());
  if (!verdict.length) problems.push('no verdict line');
  else if (!['GATE GREEN', 'GATE RED'].includes(verdict[0])) problems.push('unrecognised verdict: ' + verdict[0]);
  if (!lines.some(l => l === 'layers:')) problems.push('no layers block');
  const layerLines = lines.filter(l => /^L\d [a-z0-9 ]+: (\d+\/\d+|SKIP — .+)$/i.test(l));
  if (!layerLines.length) problems.push('no per-layer counts');
  if (!lines.some(l => l.startsWith('commit:'))) problems.push('no commit line');

  const outcome = (process.env.GATE_OUTCOME || '').trim();
  if (outcome && verdict.length) {
    const green = verdict[0] === 'GATE GREEN';
    if (outcome === 'success' && !green) problems.push('the gate step succeeded but the summary says ' + verdict[0]);
    if (outcome === 'failure' && green) problems.push('the gate step failed but the summary says GATE GREEN');
  }
}

if (problems.length) {
  console.error('GATE SUMMARY NOT USABLE: ' + problems.join(' | '));
  process.exitCode = 1;
}

console.log('gate summary verified: ' + file);
