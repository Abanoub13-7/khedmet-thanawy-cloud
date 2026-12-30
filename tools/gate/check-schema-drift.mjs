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
  /* RLS, policies and who may touch each table. The repo mirror used to carry
     functions and triggers only, so a restore could come back without RLS on a
     table and still report a match. */
  const rls = {};
  const rlsRe = /alter table (?:if exists )?public\.([a-z0-9_]+) (enable|disable) row level security/gi;
  while ((m = rlsRe.exec(sql))) rls[m[1]] = m[2].toLowerCase() === 'enable';
  const policies = {};
  const polRe = /create policy "?([a-z0-9_ -]+)"? on public\.([a-z0-9_]+)/gi;
  while ((m = polRe.exec(sql))) policies[`${m[1]} on ${m[2]}`] = true;
  const grants = {};
  const grantPrivs = {};
  const gAdd = (tbl, role) => { (grants[tbl] = grants[tbl] || new Set()).add(role); };
  const gDel = (tbl, role) => { (grants[tbl] = grants[tbl] || new Set()).delete(role); };
  const gRe = /(grant|revoke)\s+([a-z0-9_,\s]+?)\s+on\s+(?:table\s+)?public\.([a-z0-9_]+)\s+(?:to|from)\s+([^;]+);/gi;
  while ((m = gRe.exec(sql))) {
    const verb = m[1].toLowerCase(), tbl = m[3];
    const privs = m[2].split(',').map(x => x.trim().toLowerCase()).filter(Boolean);
    m[4].split(',').map(x => x.trim().toLowerCase().replace(/^group\s+/, '')).filter(Boolean)
      .forEach(role => {
        (verb === 'grant' ? gAdd : gDel)(tbl, role);
        /* Per privilege, so a table that keeps SELECT but gains TRUNCATE back is drift. */
        const key = tbl + '|' + role;
        const set = (grantPrivs[key] = grantPrivs[key] || new Set());
        privs.forEach(pr => (verb === 'grant' ? set.add(pr) : set.delete(pr)));
      });
  }
  const grantMap = {};
  for (const [tbl, set] of Object.entries(grants)) grantMap[tbl] = [...set].sort();
  const privMap = {};
  for (const [key, set] of Object.entries(grantPrivs)) if (set.size) privMap[key] = [...set].sort();
  const tables = new Set();
  const tblRe = /create\s+table\s+(?:if\s+not\s+exists\s+)?public\.([a-z0-9_]+)/gi;
  while ((m = tblRe.exec(sql))) tables.add(m[1].toLowerCase());
  return { functions, triggers, rls, policies, grants: grantMap, grantPrivs: privMap, tables: [...tables].sort() };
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

/* RLS flags and policies for every table the repo mentions, and grantees for
   every table the repo grants or revokes on. Scoped to the repo's own tables so
   an untouched table with default privileges cannot produce a false failure. */
function compareRls(repo, prod) {
  let failures = 0;
  const prodRls = prod.rls || {}, prodPol = prod.policies || {}, prodGrants = prod.grants || {};
  for (const [tbl, want] of Object.entries(repo.rls)) {
    if (!(tbl in prodRls)) { console.log('DRIFT rls: ' + tbl + ' is in the repo but not in production'); failures++; }
    else if (!!prodRls[tbl] !== !!want) {
      console.log('DRIFT rls: ' + tbl + ' repo=' + (want ? 'enabled' : 'disabled') + ' prod=' + (prodRls[tbl] ? 'enabled' : 'disabled'));
      failures++;
    }
  }
  const prodPolKeys = Object.keys(prodPol).map(k => k.toLowerCase());
  for (const key of Object.keys(repo.policies)) {
    if (!prodPolKeys.includes(key.toLowerCase())) { console.log('DRIFT policy only in repo: ' + key); failures++; }
  }
  /* الاتجاهين: صلاحية في الريبو ومش في الإنتاج، وصلاحية في الإنتاج ومش في الريبو.
     من غير الاتجاه التاني، منح زايد في الإنتاج (زي anon على جدول) بيعدّي بصمت. */
  /* MAINTAIN: production must hand it to nobody in the app roles, on any public table.
     Read separately because information_schema never reports it. */
  const maintain = prod.maintain || [];
  if (maintain.length) {
    console.log('DRIFT maintain: production grants MAINTAIN to an app role on ' + maintain.join(', '));
    failures++;
  }
  /* Privilege by privilege: the role list above says "anon has something here",
     which stays true after a revoke of four privileges. This says which. */
  const prodGD = prod.grants_detail || {};
  /* MAINTAIN is compared by the dedicated section above: information_schema never
     reports it, so leaving it in this set would compare a recorded privilege against
     an absent one and report drift that is not there. */
  const noMaintain = xs => xs.filter(x => String(x).toUpperCase() !== 'MAINTAIN');
  for (const [key, privs] of Object.entries(repo.grantPrivs || {})) {
    const want = noMaintain(privs).map(x => String(x).toUpperCase()).sort().join(',');
    const got = noMaintain(prodGD[key] || []).map(x => String(x).toUpperCase()).sort().join(',');
    if (want !== got) {
      console.log('DRIFT grant privileges: ' + key + ' repo=' + want + ' prod=' + got);
      failures++;
    }
  }
  /* PUBLIC هو أوسع منح ممكن: كل دور، بما فيهم anon. من غير ما يكون في المجموعة،
     منح PUBLIC في الإنتاج وبس بيعدّي المقارنة وهو أخطر منح على الجدول. */
  const repoOnly = new Set(['anon', 'authenticated', 'service_role', 'public']);
  for (const [tbl, roles] of Object.entries(repo.grants)) {
    const prodRoles = (prodGrants[tbl] || []).map(r => String(r).toLowerCase());
    for (const r of roles) {
      if (!prodRoles.includes(r)) { console.log('DRIFT grant: ' + tbl + ' repo grants ' + r + ', production does not'); failures++; }
    }
    for (const r of prodRoles) {
      if (!repoOnly.has(r)) continue;                       /* دور مش من مجموعة المقارنة: خارج النطاق */
      if (!roles.includes(r)) { console.log('DRIFT grant: ' + tbl + ' production grants ' + r + ', the repo does not'); failures++; }
    }
  }
  return failures;
}

/* مجموعة الجداول في الاتجاهين: جدول في المرآة ومش في الإنتاج (خلاص اتمسح) وجدول
   في الإنتاج ومش في المرآة (زي kt_tombstones لما المرآة سقطت منه). المقارنة
   السابقة كانت بتلف على جداول الريبو بس، فالناقص ما كانش بيتشاف. */
function compareTables(repo, prod) {
  let failures = 0;
  const repoSet = new Set(repo.tables || []);
  const prodSet = new Set((prod.tables || []).map(t => String(t).toLowerCase()));
  for (const t of repoSet) if (!prodSet.has(t)) { console.log('DRIFT table: ' + t + ' is in the repo but not in production'); failures++; }
  for (const t of prodSet) if (!repoSet.has(t)) { console.log('DRIFT table: ' + t + ' is in production but not in the repo'); failures++; }
  console.log(`tables: repo=${repoSet.size} prod=${prodSet.size}`);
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
  /* A stale export must never pass: without these sections the gate cannot say
     a restore would bring RLS, policies and grants back. */
  const stale = ['tables', 'rls', 'policies', 'grants', 'grants_detail', 'maintain'].filter(k => !(k in prod));
  if (stale.length) {
    console.log('DRIFT export is stale: no ' + stale.join('/') + ' section — re-run tools/gate/schema-export.sql');
    failures++;
  } else {
    failures += compareRls(repo, prod);
    failures += compareTables(repo, prod);
  }
  if (failures) {
    console.log(`\nSCHEMA DRIFT: ${failures} difference(s) — production does not match ${schemaPath}.`);
    console.log('Record the change in docs/INVARIANTS.md §5 BEFORE applying anything,');
    console.log('add a numbered migration, and re-export schema.sql.');
    process.exit(1);
  }
  console.log('\nSCHEMA OK: production matches ' + schemaPath);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
