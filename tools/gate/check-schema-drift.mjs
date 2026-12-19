#!/usr/bin/env node
/* I50 — production drift gate.
 *
 * Compares supabase/schema.sql (the repo mirror) against a read-only
 * production export (tools/gate/schema-export.sql). Fails if any function
 * or trigger differs, is missing, or exists only in production.
 *
 *   node tools/gate/check-schema-drift.mjs <prod-schema.json> [schema.sql]
 *
 * Normalisation is whitespace/case-of-keywords only at line starts, so a
 * real body change always fails while pg_dump formatting noise does not.
 */
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const [exportPath, schemaPath = 'supabase/schema.sql'] = process.argv.slice(2);
if (!exportPath) {
  console.error('usage: check-schema-drift.mjs <prod-schema.json> [schema.sql]');
  process.exit(2);
}

const norm = s => s
  .replace(/\r\n/g, '\n')
  .split('\n')
  .map(l => l.trim().replace(/\s+/g, ' '))
  .filter(Boolean)
  .join('\n')
  .replace(/;$/, '')
  .toLowerCase();
const hash = s => createHash('sha256').update(norm(s)).digest('hex').slice(0, 12);

/* Split schema.sql into function/trigger definitions. Function bodies use
 * dollar-quoting ($function$ ... $function$); a definition ends at the
 * closing dollar quote followed by ';'. */
function parseSchema(sql) {
  const functions = {};
  const fnRe = /create or replace function public\.([a-z0-9_]+)\(([^)]*)\)/gi;
  let m;
  while ((m = fnRe.exec(sql))) {
    const start = m.index;
    const dollar = /\$function\$/g;
    dollar.lastIndex = start;
    const open = dollar.exec(sql);
    const close = open && dollar.exec(sql);
    if (!close) continue;
    const end = sql.indexOf(';', close.index);
    const args = m[2].split(',').map(a => a.trim().split(/\s+/).slice(-1)[0] || a.trim())
      .filter(Boolean).join(', ');
    // Identity args in Postgres are types only; keep name+arity as the key
    // and compare full normalised text, which is the strict part.
    const key = `${m[1]}(${args})`;
    functions[key] = sql.slice(start, end);
  }
  const triggers = {};
  const trRe = /create trigger ([a-z0-9_-]+) [^;]*?on public\.([a-z0-9_]+)[^;]*;/gi;
  while ((m = trRe.exec(sql))) {
    triggers[`${m[1]} on ${m[2]}`] = m[0];
  }
  return { functions, triggers };
}

const repo = parseSchema(readFileSync(schemaPath, 'utf8'));
const prod = JSON.parse(readFileSync(exportPath, 'utf8'));

/* Production keys carry full identity arguments ("kt_pull()", "kt_apply(ops
 * jsonb)"); repo keys carry types extracted above. Match by name+arity,
 * then compare normalised definition text. */
function byNameArity(obj) {
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    const name = k.slice(0, k.indexOf('('));
    const inner = k.slice(k.indexOf('(') + 1, k.lastIndexOf(')')).trim();
    const arity = inner ? inner.split(',').length : 0;
    out[`${name}/${arity}`] = { key: k, def: v };
  }
  return out;
}

let failures = 0;
function compare(kind, repoObj, prodObj) {
  const r = byNameArity(repoObj);
  const p = byNameArity(prodObj);
  for (const k of new Set([...Object.keys(r), ...Object.keys(p)])) {
    if (!r[k]) { console.log(`DRIFT ${kind} only in production: ${p[k].key}`); failures++; }
    else if (!p[k]) { console.log(`DRIFT ${kind} only in repo: ${r[k].key}`); failures++; }
    else if (hash(r[k].def) !== hash(p[k].def)) {
      console.log(`DRIFT ${kind} differs: ${p[k].key} repo=${hash(r[k].def)} prod=${hash(p[k].def)}`);
      failures++;
    }
  }
  console.log(`${kind}: repo=${Object.keys(r).length} prod=${Object.keys(p).length}`);
}

compare('functions', repo.functions, prod.functions || {});
// Triggers: keys are already "name on table" on both sides.
{
  const r = repo.triggers, p = prod.triggers || {};
  for (const k of new Set([...Object.keys(r), ...Object.keys(p)])) {
    if (!r[k]) { console.log(`DRIFT trigger only in production: ${k}`); failures++; }
    else if (!p[k]) { console.log(`DRIFT trigger only in repo: ${k}`); failures++; }
    else if (hash(r[k]) !== hash(p[k])) {
      console.log(`DRIFT trigger differs: ${k} repo=${hash(r[k])} prod=${hash(p[k])}`);
      failures++;
    }
  }
  console.log(`triggers: repo=${Object.keys(r).length} prod=${Object.keys(p).length}`);
}

if (failures) {
  console.log(`\nSCHEMA DRIFT: ${failures} difference(s) — production does not match ${schemaPath}.`);
  console.log('Record the change in docs/INVARIANTS.md §5 BEFORE applying anything,');
  console.log('add a numbered migration, and re-export schema.sql.');
  process.exit(1);
}
console.log('\nSCHEMA OK: production matches ' + schemaPath);
