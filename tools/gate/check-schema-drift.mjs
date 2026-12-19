#!/usr/bin/env node
/* I50 — production drift gate.
 *
 * Compares supabase/schema.sql (the repo mirror) against a read-only
 * production export (tools/gate/schema-export.sql). Fails if any function
 * or trigger differs, is missing, or exists only in production.
 *
 *   node tools/gate/check-schema-drift.mjs <prod-schema.json> [schema.sql]
 *
 * Function identity is the FULL pg_get_function_identity_arguments form
 * ("kt__apply(ops jsonb, p_stamp boolean)") on both sides: overloads with
 * the same name/arity but different argument types are different keys,
 * and multi-word types (timestamp with time zone, double precision, ...)
 * survive parsing intact.
 *
 * Normalisation is a tokenizer, not a blanket lowercase: SQL code outside
 * literals is lowercased and whitespace-collapsed, but the contents of
 * string literals ('...'), quoted identifiers ("...") and comments are
 * preserved byte-for-byte, and a dollar-quoted body is tokenised
 * recursively the same way. A case change inside a literal
 * ('admin' -> 'Admin') is therefore drift, while keyword-case and
 * formatting noise from pg_get_functiondef is not. (FIX-006: the previous
 * whole-text lowercase hid exactly that literal change.)
 */
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';

/* ------------------------------------------------------------ tokenizer
 * Emits the normalised form directly: code lowercased, whitespace runs
 * collapsed to one space, literals/identifiers/comments verbatim. */
export function norm(sql) {
  let out = '';
  let pendingSpace = false;
  const push = (text, { code = false } = {}) => {
    if (pendingSpace && out) out += ' ';
    pendingSpace = false;
    out += code ? text.toLowerCase() : text;
  };
  const scan = (s) => {
    let i = 0;
    while (i < s.length) {
      const c = s[i];
      const rest = s.slice(i);
      if (/\s/.test(c)) { pendingSpace = true; i++; continue; }
      // line comment / block comment: verbatim (case is content)
      let m = /^--[^\n]*/.exec(rest) || /^\/\*[\s\S]*?\*\//.exec(rest);
      if (m) { push(m[0].trimEnd()); i += m[0].length; continue; }
      // string literal, incl. E'...' (backslash escapes) and B/X'...'
      m = /^([eEbBxX])?'/.exec(rest);
      if (m && (m[1] || c === "'")) {
        const esc = m[1] && m[1].toLowerCase() === 'e';
        let j = i + m[0].length;
        while (j < s.length) {
          if (esc && s[j] === '\\') { j += 2; continue; }
          if (s[j] === "'") {
            if (s[j + 1] === "'") { j += 2; continue; }
            j++; break;
          }
          j++;
        }
        push(s.slice(i, j));
        i = j; continue;
      }
      // quoted identifier: verbatim
      if (c === '"') {
        let j = i + 1;
        while (j < s.length) {
          if (s[j] === '"') {
            if (s[j + 1] === '"') { j += 2; continue; }
            j++; break;
          }
          j++;
        }
        push(s.slice(i, j));
        i = j; continue;
      }
      // dollar-quoted string/body: delimiters verbatim (tag is
      // case-sensitive), content tokenised recursively as SQL so string
      // literals inside a function body keep their case too.
      m = /^\$([A-Za-z_\x80-\xff][A-Za-z0-9_\x80-\xff]*)?\$/.exec(rest);
      if (m) {
        const tag = m[0];
        const close = s.indexOf(tag, i + tag.length);
        if (close !== -1) {
          push(tag);
          pendingSpace = true;
          scan(s.slice(i + tag.length, close));
          pendingSpace = true;
          push(tag);
          i = close + tag.length;
          continue;
        }
      }
      // ordinary code character
      push(c, { code: true });
      i++;
    }
  };
  scan(String(sql).replace(/\r\n/g, '\n'));
  return out.trim().replace(/;$/, '').trim();
}

const hash = s => createHash('sha256').update(norm(s)).digest('hex').slice(0, 12);

/* ------------------------------------------- identity-argument parsing
 * Rebuilds pg_get_function_identity_arguments from a repo signature:
 * mode (IN omitted; INOUT/OUT/VARIADIC kept — verified against
 * pg_get_function_identity_arguments on production, rolled back),
 * argument name when present, full type (multi-word types intact),
 * defaults stripped. */
const MULTIWORD_TYPE = [
  /^timestamp(\s*\(\s*\d+\s*\))?(\s+(with|without)\s+time\s+zone)?$/,
  /^time(\s*\(\s*\d+\s*\))?(\s+(with|without)\s+time\s+zone)?$/,
  /^double\s+precision$/,
  /^(character|char|bit)(\s+varying)?(\s*\(\s*\d+\s*\))?$/,
  /^national\s+(character|char)(\s+varying)?(\s*\(\s*\d+\s*\))?$/,
  /^interval(\s+(year|month|day|hour|minute|second)(\s+to\s+(month|day|hour|minute|second))?)?(\s*\(\s*\d+\s*\))?$/,
];

function splitTopLevel(s) {
  const parts = [];
  let depth = 0, cur = '', i = 0;
  while (i < s.length) {
    const c = s[i];
    if (c === "'" || c === '"') {
      const q = c; cur += c; i++;
      while (i < s.length) {
        cur += s[i];
        if (s[i] === q && s[i + 1] === q) { cur += s[i + 1]; i += 2; continue; }
        if (s[i] === q) { i++; break; }
        i++;
      }
      continue;
    }
    if (c === '(' || c === '[') depth++;
    if (c === ')' || c === ']') depth--;
    if (c === ',' && depth === 0) { parts.push(cur); cur = ''; i++; continue; }
    cur += c; i++;
  }
  if (cur.trim()) parts.push(cur);
  return parts;
}

function stripDefault(arg) {
  // cut a top-level DEFAULT ... or = ... (defaults are not identity)
  let depth = 0;
  for (let i = 0; i < arg.length; i++) {
    const c = arg[i];
    if (c === '(' || c === '[') depth++;
    if (c === ')' || c === ']') depth--;
    if (depth === 0 && c === '=') return arg.slice(0, i);
    if (depth === 0 && /^default\b/i.test(arg.slice(i)) &&
        (i === 0 || /\s/.test(arg[i - 1]))) return arg.slice(0, i);
  }
  return arg;
}

export function identityArg(rawArg) {
  let arg = stripDefault(rawArg).trim().replace(/\s+/g, ' ');
  if (!arg) return null;
  let mode = '';
  const modeM = /^(inout|variadic|in|out)\s+/i.exec(arg);
  if (modeM) {
    const m = modeM[1].toLowerCase();
    if (m !== 'in') mode = m + ' '; // INOUT/OUT/VARIADIC are identity
    arg = arg.slice(modeM[0].length);
  }
  const lower = arg.toLowerCase();
  // whole argument is a (possibly multi-word) type, no name
  const bareType = lower.replace(/(\[\])+$/, '').trim();
  if (!/\s/.test(bareType) || MULTIWORD_TYPE.some(re => re.test(bareType))) {
    return mode + normaliseType(arg);
  }
  // name + type: the type may itself be multi-word
  const sp = arg.indexOf(' ');
  const name = arg.slice(0, sp);
  const type = arg.slice(sp + 1);
  return mode + name + ' ' + normaliseType(type);
}

const TYPE_ALIAS = {
  varchar: 'character varying', char: 'character', timestamptz: 'timestamp with time zone',
  timetz: 'time with time zone', int: 'integer', int4: 'integer', int8: 'bigint',
  int2: 'smallint', bool: 'boolean', float8: 'double precision', float4: 'real',
};
function normaliseType(type) {
  // pg_get_function_identity_arguments strips typmods (numeric(10,2) ->
  // numeric) and expands aliases; mirror that so a repo signature written
  // either way keys the same as production.
  let t = type.trim().replace(/\s+/g, ' ')
    .replace(/\bpg_catalog\./gi, '')
    .replace(/\s*\[\s*\]/g, '[]')
    .replace(/\s+array\b/gi, '[]')
    .replace(/\(\s*\d+(\s*,\s*\d+)?\s*\)/g, '')
    .toLowerCase();
  const arr = (t.match(/(\[\])+$/) || [''])[0];
  const base = t.slice(0, t.length - arr.length).trim();
  return (TYPE_ALIAS[base] || base) + arr;
}

export function identityKey(name, argsText) {
  const args = splitTopLevel(argsText).map(identityArg).filter(Boolean);
  return `${name.toLowerCase()}(${args.join(', ')})`;
}

/* Normalise a production key (already identity form) the same way, so
 * whitespace/type-case formatting cannot split one function in two. */
export function normaliseKey(key) {
  const open = key.indexOf('(');
  if (open === -1) return key.trim().toLowerCase();
  return identityKey(key.slice(0, open).trim(),
    key.slice(open + 1, key.lastIndexOf(')')));
}

/* Split schema.sql into function/trigger definitions. Function bodies use
 * dollar-quoting ($function$ ... $function$); a definition ends at the
 * closing dollar quote followed by ';'. The argument list is matched with
 * balanced parentheses so defaults/types containing parens survive. */
export function parseSchema(sql) {
  const functions = {};
  const fnRe = /create or replace function public\.([a-z0-9_]+)\(/gi;
  let m;
  while ((m = fnRe.exec(sql))) {
    const start = m.index;
    let depth = 0, i = fnRe.lastIndex - 1;
    for (; i < sql.length; i++) {
      if (sql[i] === '(') depth++;
      if (sql[i] === ')' && --depth === 0) break;
    }
    const argsText = sql.slice(fnRe.lastIndex, i);
    const dollar = /\$function\$/g;
    dollar.lastIndex = i;
    const open = dollar.exec(sql);
    const close = open && dollar.exec(sql);
    if (!close) continue;
    const end = sql.indexOf(';', close.index);
    functions[identityKey(m[1], argsText)] = sql.slice(start, end);
  }
  const triggers = {};
  const trRe = /create trigger ([a-z0-9_-]+) [^;]*?on public\.([a-z0-9_]+)[^;]*;/gi;
  while ((m = trRe.exec(sql))) {
    triggers[`${m[1]} on ${m[2]}`] = m[0];
  }
  return { functions, triggers };
}

function compare(kind, repoObj, prodObj, keyFn = k => k) {
  const r = {}, p = {};
  for (const [k, v] of Object.entries(repoObj)) r[keyFn(k)] = { key: k, def: v };
  for (const [k, v] of Object.entries(prodObj)) p[keyFn(k)] = { key: k, def: v };
  let failures = 0;
  for (const k of new Set([...Object.keys(r), ...Object.keys(p)])) {
    if (!r[k]) { console.log(`DRIFT ${kind} only in production: ${p[k].key}`); failures++; }
    else if (!p[k]) { console.log(`DRIFT ${kind} only in repo: ${r[k].key}`); failures++; }
    else if (hash(r[k].def) !== hash(p[k].def)) {
      console.log(`DRIFT ${kind} differs: ${p[k].key} repo=${hash(r[k].def)} prod=${hash(p[k].def)}`);
      failures++;
    }
  }
  console.log(`${kind}: repo=${Object.keys(r).length} prod=${Object.keys(p).length}`);
  return failures;
}

function main() {
  const [exportPath, schemaPath = 'supabase/schema.sql'] = process.argv.slice(2);
  if (!exportPath) {
    console.error('usage: check-schema-drift.mjs <prod-schema.json> [schema.sql]');
    process.exit(2);
  }
  const repo = parseSchema(readFileSync(schemaPath, 'utf8'));
  const prod = JSON.parse(readFileSync(exportPath, 'utf8'));
  let failures = 0;
  failures += compare('functions', repo.functions, prod.functions || {}, normaliseKey);
  failures += compare('triggers', repo.triggers, prod.triggers || {});
  if (failures) {
    console.log(`\nSCHEMA DRIFT: ${failures} difference(s) — production does not match ${schemaPath}.`);
    console.log('Record the change in docs/INVARIANTS.md §5 BEFORE applying anything,');
    console.log('add a numbered migration, and re-export schema.sql.');
    process.exit(1);
  }
  console.log('\nSCHEMA OK: production matches ' + schemaPath);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
