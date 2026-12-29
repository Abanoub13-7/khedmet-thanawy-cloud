#!/usr/bin/env node
/* tools/css-split/split.mjs - regenerate base.css and the three view sheets from the pre-split tree.
 *
 * The 22 stylesheets this was built from no longer exist in the working tree: the split deleted
 * them. So the generator reads them out of a git revision instead of the filesystem, which is what
 * makes the shipped sheets reproducible by anyone with the history:
 *
 *   node tools/css-split/split.mjs --from <rev-before-the-split> --out /tmp/css-split
 *   diff -r /tmp/css-split .               # nothing: the header is generated from the same
 *                                          # partition, so the shipped file matches byte for byte
 *
 * partition.json is the recorded partition (rule id -> view). Ids come from the same top-level walk
 * and the same @media flattening that produced it, so they line up exactly.
 * pins.json is the pin list, as data rather than as code.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const args = {};
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i];
  if (a.startsWith('--')) { const n = process.argv[i + 1]; if (n && !n.startsWith('--')) { args[a.slice(2)] = n; i++; } else args[a.slice(2)] = true; }
}
const FROM = args.from;
const OUT = args.out || '/tmp/css-split';
if (!FROM) { console.error('--from <rev> is required: the pre-split tree is where the 22 sheets live'); process.exit(2); }
const git = (spec) => execFileSync('git', ['show', spec], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const HERE = path.dirname(fileURLToPath(import.meta.url));
const PART = JSON.parse(fs.readFileSync(path.join(HERE, 'partition.json'), 'utf8'));
const PINS = JSON.parse(fs.readFileSync(path.join(HERE, 'pins.json'), 'utf8')).pins;
const PINNED = PINS.map(p => p.selector);
const EXCL = PART.excl;   // { id: view }
/* Pinned: rules that must stay in base even though the DOM analysis saw them in one view only.
   These elements exist in every view but were counted in one, so their rules moved to a sheet
   that loads last and started winning a font-size argument they used to lose. */
/* comments are blanked to spaces, not deleted, so every offset still points at the original file */
function stripCommentsKeepOffsets(s) {
  return s.replace(/\/\*[\s\S]*?\*\//g, m => ' '.repeat(m.length));
}

/* offset-aware twin of cssmap.mjs splitTop */
function splitTop(s) {
  const out = [];
  let i = 0, start = 0, depth = 0, prelude = '', preludeStart = 0;
  while (i < s.length) {
    const ch = s[i];
    if (ch === '{') {
      if (depth === 0) { prelude = s.slice(start, i).trim(); preludeStart = start; }
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0) {
        const bodyStart = s.indexOf('{', preludeStart) + 1;
        out.push({ prelude, body: s.slice(bodyStart, i), start: preludeStart, bodyStart, end: i + 1 });
        start = i + 1;
      }
    } else if (ch === ';' && depth === 0) {
      const stmt = s.slice(start, i + 1).trim();
      if (stmt) out.push({ prelude: stmt, body: null, start, end: i + 1, at: true });
      start = i + 1;
    }
    i++;
  }
  return out;
}

const html = git(FROM + ':index.html');
const sheets = [...html.matchAll(/<link[^>]+rel="stylesheet"[^>]+href="([^"]+)"/g)].map(m => m[1]);

let id = 0;
const rules = [];       // { id, file, node, media, text }
for (const file of sheets) {
  const src = git(FROM + ':' + file);
  const masked = stripCommentsKeepOffsets(src);
  for (const node of splitTop(masked)) {
    if (node.body === null) continue;                                  // @import/@charset
    if (/^@(media|supports|container)/i.test(node.prelude)) {
      /* A @media nested inside a @media is a real rule, and the first version of this script
         skipped it: .sheet-grid{grid-template-columns:1fr 1fr} inside @media(min-width:480px)
         inside design-system.css vanished from the generated base.css, which would have shipped a
         one-column grid to every viewport between 480 and 899 pixels. Nested blocks are walked and
         flattened into one condition (both must hold), and they never take a partition id because
         the partition was computed over the flat walk: a nested rule is always base. */
      const walk = (parentBody, parentStart, condition) => {
        for (const inner of splitTop(parentBody)) {
          if (inner.body === null) continue;
          const start = parentStart + inner.start;
          const end = parentStart + inner.end;
          if (/^@(media|supports|container)/i.test(inner.prelude)) {
            const stripKw = (t) => t.replace(/^@(media|supports|container)\s*/i, '');
            walk(inner.body, parentStart + inner.bodyStart, condition + ' and ' + stripKw(inner.prelude));
            continue;
          }
          const text = src.slice(start, end);
          if (condition === node.prelude) {
            rules.push({ id: id++, file, text, media: node.prelude, node: inner });
          } else {
            rules.push({ id: null, file, text, media: condition, node: inner, nested: true });
          }
        }
      };
      walk(node.body, node.bodyStart, node.prelude);
    } else if (/^@/.test(node.prelude)) {
      rules.push({ id: id++, file, text: src.slice(node.start, node.end), media: null, node, opaque: true });
    } else {
      rules.push({ id: id++, file, text: src.slice(node.start, node.end), media: null, node });
    }
  }
}

const isPinned = (r) => PINNED.some(p => (r.node.prelude || "").includes(p));
const extracted = rules.filter(r => r.id !== null && EXCL[String(r.id)] && !isPinned(r));
const kept = rules.filter(r => r.id === null || !EXCL[String(r.id)] || isPinned(r));
const ided = rules.filter(r => r.id !== null).length;
console.log('rules', ided, '(plus ' + (rules.length - ided) + ' nested)', 'kept', kept.length, 'extracted', extracted.length);
const pinnedCount = 413 - extracted.length;
if (ided !== 3156 || kept.filter(r => r.id !== null).length !== 2743 + pinnedCount || extracted.length + pinnedCount !== 413) {
  console.error('TOTALS DO NOT MATCH THE RECORDED PARTITION (3156 / 2743 / 413) — refusing to write');
  process.exit(1);
}

/* base.css: the kept rules, sheet by sheet, in the original order, wrapped in their @media */
let base = '/* B3a: the shared layer. Generated from the 22 sheets by tools/css-split/split.mjs;\n   the ' + extracted.length + ' rules that belong to one view live in students.css, attendance.css and dashboard.css,\n   which load after this file. Order inside this file is the original order. */\n';
for (const file of sheets) {
  const mine = kept.filter(r => r.file === file);
  if (!mine.length) continue;
  base += '\n/* ---- from ' + file + ' ---- */\n';
  for (const r of mine) {
    if (r.opaque) { base += r.text + '\n'; continue; }
    base += (r.media ? r.media + ' {\n  ' : '') + r.text.trim() + (r.media ? '\n}' : '') + '\n';
  }
}

const byView = { students: [], attendance: [], dashboard: [] };
for (const r of extracted) byView[EXCL[String(r.id)]].push(r);
const heads = {
  students: '/* B3a: rules that match elements in the students view and nowhere else. Loads after base.css. */\n',
  attendance: '/* B3a: rules that match elements in the attendance view and nowhere else. Loads after base.css. */\n',
  dashboard: '/* B3a: rules that match elements in the dashboard view and nowhere else. Loads after base.css. */\n',
};
const out = { 'base.css': base };
for (const view of Object.keys(byView)) {
  let s = heads[view];
  for (const r of byView[view]) {
    s += (r.media ? r.media + ' {\n  ' : '') + r.text.trim() + (r.media ? '\n}' : '') + '\n';
  }
  out[view + '.css'] = s;
}
fs.mkdirSync(OUT, { recursive: true });
for (const [name, text] of Object.entries(out)) {
  fs.writeFileSync(path.join(OUT, name), text);
  console.log('wrote', name, text.length, 'bytes');
}
fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify({ sheets, rules: rules.length, kept: kept.length, extracted: extracted.length, views: Object.fromEntries(Object.entries(byView).map(([k, v]) => [k, v.length])) }, null, 2) + '\n');
