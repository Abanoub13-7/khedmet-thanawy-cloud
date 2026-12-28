#!/usr/bin/env node
/* tools/gate/verify-blobs.mjs — read the committed (or staged) blob back and refuse it if the
 * bytes did not land.
 *
 * On this machine a file's length can be visible before its bytes are: a commit then records a
 * blob that is entirely NUL, or a text file with NUL bytes in it. Reading the working file proves
 * nothing — the blob is what ships. So the hook path reads the object itself.
 *
 * Usage: node tools/gate/verify-blobs.mjs [head|index]   (default: head)
 * Exit 0 clean, 1 if any blob is corrupt. A commit is not finished until this has passed.
 */
import { execFileSync } from 'node:child_process';

const mode = (process.argv[2] || 'head').toLowerCase();
const TEXTY = /\.(js|mjs|css|html|json|md|sql|txt|yml|yaml|sh|svg|webmanifest)$/i;

function git(args, input) {
  return execFileSync('git', args, { input, maxBuffer: 512 * 1024 * 1024 });
}

/* A damaged object makes git itself throw. That is the failure this step exists to catch, so it
   has to read as a verdict, not as a stack trace. */
function die(what, e) {
  const msg = String((e && (e.stderr || e.message)) || e).split('\n').filter(Boolean).slice(0, 8);
  console.error('verify-blobs: ' + what + ' failed — the repository objects are damaged:');
  for (const l of msg) console.error('  ' + l);
  console.error('Clone fresh and re-apply the delta; do not keep committing into this clone.');
  process.exit(1);
}

const entries = [];
if (mode === 'index') {
  let ls;
  try { ls = git(['ls-files', '-s', '-z']).toString('utf8'); } catch (e) { die('git ls-files', e); }
  for (const line of ls.split('\0')) {
    if (!line) continue;
    const m = line.match(/^\d+ ([0-9a-f]{40,64}) \d\t(.*)$/s);
    if (m) entries.push({ sha: m[1], path: m[2] });
  }
} else {
  let ls;
  try { ls = git(['ls-tree', '-r', '-z', 'HEAD']).toString('utf8'); } catch (e) { die('git ls-tree HEAD', e); }
  for (const line of ls.split('\0')) {
    if (!line) continue;
    const tab = line.indexOf('\t');
    if (tab < 0) continue;
    const meta = line.slice(0, tab).split(' ');
    if (meta[1] === 'blob') entries.push({ sha: meta[2], path: line.slice(tab + 1) });
  }
}

if (!entries.length) { console.log('verify-blobs: nothing to check (' + mode + ')'); process.exit(0); }

let raw;
try { raw = git(['cat-file', '--batch'], entries.map(e => e.sha).join('\n') + '\n'); } catch (e) { die('git cat-file --batch', e); }
const blobs = new Map();
let off = 0;
while (off < raw.length) {
  const nl = raw.indexOf(10, off);
  if (nl < 0) break;
  const parts = raw.slice(off, nl).toString('utf8').split(' ');
  if (parts.length < 3) break;
  const size = Number(parts[2]);
  blobs.set(parts[0], raw.subarray(nl + 1, nl + 1 + size));
  off = nl + 1 + size + 1;
}

const decoder = new TextDecoder('utf-8', { fatal: true });
const bad = [];
for (const e of entries) {
  const buf = blobs.get(e.sha);
  if (!buf) { bad.push(e.path + ': blob missing from cat-file output'); continue; }
  if (buf.length && buf.every(b => b === 0)) { bad.push(e.path + ': blob is entirely NUL (' + buf.length + ' bytes)'); continue; }
  if (TEXTY.test(e.path)) {
    const nul = buf.indexOf(0);
    if (nul !== -1) { bad.push(e.path + ': NUL byte at offset ' + nul); continue; }
    try { decoder.decode(buf); } catch (_) { bad.push(e.path + ': invalid UTF-8'); }
  }
}

if (bad.length) {
  console.error('verify-blobs: the ' + mode + ' blob is not what the file says it is:');
  for (const b of bad.slice(0, 20)) console.error('  ' + b);
  console.error('Read the blob, never the working file. Re-commit until this passes.');
  process.exit(1);
}
/* Content damage and object damage are different failures: a bad blob is a wrong commit, a
   damaged object is a clone you can no longer trust. cat-file sees the first, fsck the second. */
if (mode !== 'index') {
  let fsckOut = '';
  let fsckBad = false;
  try { fsckOut = execFileSync('git', ['fsck', '--no-progress'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }); }
  catch (e) { fsckBad = true; fsckOut = String((e.stderr || '') + (e.stdout || '') + (e.message || '')); }
  const lines = fsckOut.split('\n').filter(l => /error|fatal|missing|corrupt|not a GIT packfile/.test(l));
  if (fsckBad || lines.length) {
    console.error('verify-blobs: git fsck is not clean — the repository objects, not just the content:');
    for (const l of lines.slice(0, 20)) console.error('  ' + l);
    console.error('Do not keep committing into this clone: clone fresh and re-apply the delta.');
    process.exit(1);
  }
}
console.log('verify-blobs: ' + entries.length + ' ' + mode + ' blobs read back clean' + (mode === 'index' ? '' : ', git fsck clean'));
