#!/usr/bin/env bash
# Restore an encrypted backup into a THROWAWAY Supabase project
# (Postgres 17 — see docs/BACKUP.md), never production. Usage:
#   AGE_IDENTITY_FILE=~/kt-backup-key.txt \
#   RESTORE_TARGET_URL=postgres://... \
#   scripts/restore-backup.sh kt-backup-2026-12-20.tar.gz.age
#
# The private age key lives with the owner offline. This script refuses a
# target URL that looks like the production project unless the operator
# explicitly sets ALLOW_PRODUCTION_RESTORE=1 (disaster recovery only,
# recorded in docs/INVARIANTS.md §5 before running).
#
# Restore hardening (REQ-003, from a real drill on a fresh project):
# the raw dump does NOT load cleanly into a new Supabase project —
# roles.sql alters supabase_privileged_role (refused: postgres is not
# superuser), schema.sql creates the kt-push-hook trigger against
# supabase_functions.http_request (absent until Database Webhooks are
# enabled), and data.sql touches storage tables (permission denied).
# With ON_ERROR_STOP each failure silently truncated everything after
# it: correct row counts but 0 triggers/policies/RLS/grants. So the
# dump is preprocessed (managed-role statements dropped, webhook
# trigger skipped when its function is absent, storage/auth data
# dropped) and a structural check at the end FAILS the restore if
# triggers/policies/RLS/grants are below expectation — an incomplete
# restore must never look successful.
#
# REQ-005/FIX-008 (real restore drill on a fresh project): also drop
# GRANT SET ON PARAMETER (needs superuser), match the quoted
# "supabase_functions"."http_request" and CREATE OR REPLACE TRIGGER
# forms pg_dump actually emits, drop supabase_functions.hooks data,
# REVOKE the default-privilege extras pg_dump cannot carry (notably
# TRUNCATE on kt_push_cfg/kt_push_subs, which RLS does not filter),
# and derive the structural expectation from the dump itself —
# object-by-object table/function grants, exact trigger/policy/RLS
# counts — instead of fixed floors. EXPECT_MIN_* remain manual
# overrides. The statement splitter is comment-aware and supports
# generic $tag$ dollar quoting.
#
# REQ-006 (next real drill): data.sql also carries setval() calls
# for sequences in excluded schemas (supabase_functions.hooks_id_seq)
# — dropped by schema, not by name. The default-privilege cleanup
# now runs right after schema.sql, before data.sql, so a data
# failure cannot leave the target wider than production; and it is
# derived from the dump (revoke all from anon/authenticated on every
# kt_* table, then re-grant exactly what the dump grants them)
# instead of naming three privileges on two tables — a fresh
# project's defaults may add DML too, and any future table with the
# same production state is covered automatically.
#
# REQ-007 (fourth real drill): the restore itself matched production
# exactly; only the check failed. Four functions carry the implicit
# PUBLIC EXECUTE (=X/postgres) in production AND in the restored
# target, but pg_dump never writes it because it is the default, so
# the dump-derived expectation lacked a public entry and counted the
# default as drift. Expectations now seed PUBLIC EXECUTE at CREATE
# FUNCTION; an explicit REVOKE ... FROM PUBLIC later in the dump
# removes it, so a function whose PUBLIC was revoked in production
# is still expected without it, and any real extra grant still fails.
#
# REQ-008: the seeded key took CREATE FUNCTION's signature verbatim,
# DEFAULT clauses included, while REVOKE uses identity arguments —
# the keys never matched, so three revoked functions kept a phantom
# public expectation and a sound restore failed. Both sides now
# normalize arguments to identity form (cut at first DEFAULT).
set -euo pipefail

FILE="${1:?usage: restore-backup.sh <backup.tar.gz.age>}"
: "${AGE_IDENTITY_FILE:?AGE_IDENTITY_FILE (private age key path) is required}"
: "${RESTORE_TARGET_URL:?RESTORE_TARGET_URL is required}"

if echo "$RESTORE_TARGET_URL" | grep -q 'ljucxyyfyuyybrlvhawm' \
   && [ "${ALLOW_PRODUCTION_RESTORE:-0}" != "1" ]; then
  echo "Refusing: target looks like production. Restore drills go to a throwaway Supabase project." >&2
  exit 1
fi

command -v age >/dev/null && command -v psql >/dev/null && command -v python3 >/dev/null || {
  echo "age, psql and python3 are required" >&2; exit 1; }

# Verify the encrypted file itself against its .sha256 sidecar BEFORE
# decrypting or untarring anything (in addition to the inner SHA256SUMS
# checked after extraction). The sidecar is uploaded next to every backup;
# a missing or mismatching sidecar means the file is not trusted.
# Sidecars are "<hash>  <filename>" (sha256sum -c works); the first
# field is taken so older bare-hash sidecars still verify.
SIDECAR="$FILE.sha256"
[ -f "$SIDECAR" ] || { echo "Refusing: checksum sidecar $SIDECAR not found — download it next to the backup." >&2; exit 1; }
EXPECTED="$(awk '{print $1}' "$SIDECAR")"
ACTUAL="$(sha256sum "$FILE" | awk '{print $1}')"
[ "$EXPECTED" = "$ACTUAL" ] || { echo "Refusing: sha256 mismatch for $FILE (sidecar $EXPECTED, actual $ACTUAL)." >&2; exit 1; }
echo "Checksum OK: $FILE"

WORK="$(mktemp -d)"; trap 'rm -rf "$WORK"' EXIT
echo "Decrypting $FILE ..."
age --decrypt --identity "$AGE_IDENTITY_FILE" --output "$WORK/backup.tar.gz" "$FILE"
tar -xzf "$WORK/backup.tar.gz" -C "$WORK"
(cd "$WORK/dump" && sha256sum -c SHA256SUMS)

# What already exists in the target decides what must be skipped.
EXISTING_ROLES="$(psql "$RESTORE_TARGET_URL" --tuples-only --no-align -c \
  "select string_agg(rolname, ',') from pg_roles;")"
HAS_HTTP_REQUEST="$(psql "$RESTORE_TARGET_URL" --tuples-only --no-align -c \
  "select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='supabase_functions' and p.proname='http_request';")"
export EXISTING_ROLES HAS_HTTP_REQUEST

echo "Preprocessing dump for a fresh Supabase project..."
python3 - "$WORK/dump" "$WORK/expected.txt" "$WORK/normalize-grants.sql" <<'PY'
import os, re, sys
dump, expected_path, normalize_path = sys.argv[1], sys.argv[2], sys.argv[3]
existing = set(filter(None, os.environ.get('EXISTING_ROLES', '').split(',')))
has_http = os.environ.get('HAS_HTTP_REQUEST', '0').strip() not in ('', '0')
MANAGED = {'postgres', 'anon', 'authenticated', 'service_role',
           'authenticator', 'supabase_admin', 'supabase_auth_admin',
           'supabase_storage_admin', 'supabase_privileged_role',
           'dashboard_user', 'pgbouncer', 'supabase_replication_admin',
           'supabase_read_only_user', 'supabase_etl_admin'}

def statements(sql):
    # Split on top-level semicolons. Aware of -- line comments,
    # /* */ block comments, '...' strings, "..." identifiers and
    # generic $tag$...$tag$ dollar-quoted bodies, so a ';' inside
    # any of those never splits a statement.
    out, buf, i, n = [], '', 0, len(sql)
    while i < n:
        if sql.startswith('--', i):
            j = sql.find('\n', i)
            j = n if j < 0 else j
            buf += sql[i:j]; i = j; continue
        if sql.startswith('/*', i):
            j = sql.find('*/', i + 2)
            j = n if j < 0 else j + 2
            buf += sql[i:j]; i = j; continue
        m = re.match(r'\$[A-Za-z_][A-Za-z0-9_]*\$|\$\$', sql[i:])
        if m:
            tag = m.group(0)
            j = sql.find(tag, i + len(tag))
            j = n if j < 0 else j + len(tag)
            buf += sql[i:j]; i = j; continue
        c = sql[i]
        if c in "'\"":
            j = i + 1
            while j < n:
                if sql[j] == c:
                    if j + 1 < n and sql[j + 1] == c:
                        j += 2; continue
                    j += 1; break
                j += 1
            buf += sql[i:j]; i = j; continue
        buf += c; i += 1
        if c == ';':
            out.append(buf); buf = ''
    if buf.strip():
        out.append(buf)
    return out

def head(stmt):
    # Statement text with comments removed (for matching only).
    s = re.sub(r'/\*.*?\*/', ' ', stmt, flags=re.S)
    lines = [l for l in s.splitlines()
             if l.strip() and not l.strip().startswith('--')]
    return ' '.join(lines).strip()

# --- roles.sql: tolerate roles that already exist in the target ---
path = os.path.join(dump, 'roles.sql')
kept, dropped = [], 0
for stmt in statements(open(path).read()):
    h = head(stmt)
    m = re.match(r'(?i)CREATE ROLE\s+"?([\w]+)"?', h)
    if m and m.group(1) in existing:
        dropped += 1; continue
    m = re.match(r'(?i)ALTER ROLE\s+"?([\w]+)"?', h)
    if m and m.group(1) in MANAGED:
        dropped += 1; continue
    # GRANT SET ON PARAMETER needs superuser; postgres is not one.
    if re.match(r'(?i)GRANT\s+SET\s+ON\s+PARAMETER\b', h):
        dropped += 1; continue
    kept.append(stmt)
open(path, 'w').write(''.join(kept))
print(f'roles.sql: dropped {dropped} managed/existing-role statements')

# --- schema.sql: derive the structural expectation from the dump
# itself, then skip the webhook trigger if its function is absent ---
# Everything after it (policies, RLS, grants) must still apply; the
# webhook itself is recreated from the Dashboard (docs/BACKUP.md).
TABLE_PRIVS = ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE',
               'REFERENCES', 'TRIGGER', 'MAINTAIN']
SKIP_GRANTEES = {'postgres', 'supabase_admin'}
def roles_of(text):
    return [r.strip().strip('"').lower() for r in text.split(',')
            if r.strip() and r.strip().strip('"').lower() not in SKIP_GRANTEES]
def identity_args(text):
    # REQ-008: CREATE FUNCTION carries DEFAULT clauses, while the
    # dump's GRANT/REVOKE use identity arguments without them.
    # Normalize both sides to identity form before keying grants:
    # cut each argument at its first DEFAULT (any case), compress
    # whitespace. Split only on top-level commas so defaults with
    # commas inside calls/casts do not split an argument early.
    args, buf, depth, quote = [], '', 0, False
    for c in text:
        if quote:
            buf += c
            if c == "'":
                quote = False
            continue
        if c == "'":
            quote = True
        elif c in '([':
            depth += 1
        elif c in ')]':
            depth -= 1
        elif c == ',' and depth == 0:
            args.append(buf); buf = ''; continue
        buf += c
    if buf.strip():
        args.append(buf)
    out = []
    for a in args:
        a = re.split(r'(?i)\bdefault\b', a, maxsplit=1)[0]
        out.append(re.sub(r'\s+', ' ', a.replace('"', '')).strip().lower())
    return ', '.join(out)

path = os.path.join(dump, 'schema.sql')
schema_sql = open(path).read()
exp = {'triggers': 0, 'policies': 0, 'rls': 0}
table_grants, function_grants = set(), set()
kt_tables = set()
kept, dropped = [], 0
for stmt in statements(schema_sql):
    h = head(stmt)
    is_webhook = bool(
        re.search(r'(?i)CREATE\s+(OR\s+REPLACE\s+)?TRIGGER\b', h)
        and re.search(r'"?supabase_functions"?\s*\.\s*"?http_request"?', stmt))
    if is_webhook and not has_http:
        dropped += 1; continue  # not expected in the target either
    kept.append(stmt)
    m = re.match(r'(?i)CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?"?public"?\s*\.\s*"?(kt_\w+)"?', h)
    if m:
        kt_tables.add(m.group(1))
    # REQ-007/REQ-008: a new function carries implicit PUBLIC EXECUTE
    # (=X/owner). pg_dump omits it, so seed the expectation here;
    # an explicit REVOKE ... FROM PUBLIC below removes it again,
    # and GRANT ... TO PUBLIC re-adds it — statement order decides,
    # exactly as in the target.
    m = re.match(r'(?i)CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+"?public"?\s*\.\s*"?(kt_?\w+)"?\s*\((.*)\)\s+RETURNS\b', h)
    if m:
        args = identity_args(m.group(2))
        function_grants.add((m.group(1), args, 'public'))
    if re.search(r'(?i)CREATE\s+(OR\s+REPLACE\s+)?TRIGGER\b', h) and \
            re.search(r'(?i)\bON\s+"?public"?\s*\.\s*"?kt_\w+"?', h):
        exp['triggers'] += 1
    if re.match(r'(?i)CREATE\s+POLICY\b', h) and \
            re.search(r'(?i)\bON\s+"?public"?\s*\.\s*"?kt_\w+"?', h):
        exp['policies'] += 1
    if re.match(r'(?i)ALTER\s+TABLE\s+(ONLY\s+)?"?public"?\s*\.\s*"?kt_\w+"?\s+ENABLE\s+ROW\s+LEVEL\s+SECURITY', h):
        exp['rls'] += 1
    m = re.match(r'(?i)(GRANT|REVOKE)\s+(.+?)\s+ON\s+(?:TABLE\s+)?"?public"?\s*\.\s*"?(kt_\w+)"?\s+(?:TO|FROM)\s+(.+?);?\s*$', h)
    if m:
        privs = [x.strip().upper() for x in m.group(2).split(',')]
        if any(x.startswith('ALL') for x in privs):
            privs = TABLE_PRIVS
        for role in roles_of(m.group(4)):
            for priv in privs:
                key = (m.group(3), role, priv)
                (table_grants.add if m.group(1).upper() == 'GRANT'
                 else table_grants.discard)(key)
        continue
    m = re.match(r'(?i)(GRANT|REVOKE)\s+(?:ALL(?:\s+PRIVILEGES)?|EXECUTE)\s+ON\s+FUNCTION\s+"?public"?\s*\.\s*"?(kt_?\w+)"?\s*\((.*)\)\s+(?:TO|FROM)\s+(.+?);?\s*$', h)
    if m:
        args = identity_args(m.group(3))
        for role in roles_of(m.group(4)):
            key = (m.group(2), args, role)
            (function_grants.add if m.group(1).upper() == 'GRANT'
             else function_grants.discard)(key)
open(path, 'w').write(''.join(kept))
print(f'schema.sql: dropped {dropped} webhook-trigger statements '
      f'(http_request {"present" if has_http else "absent"})')
with open(expected_path, 'w') as f:
    f.write(f"triggers={exp['triggers']}\npolicies={exp['policies']}\n"
            f"rls={exp['rls']}\n")
    for t, r, p in sorted(table_grants):
        f.write(f'T|{t}|{r}|{p}\n')
    for fn, args, r in sorted(function_grants):
        f.write(f'F|{fn}|{args}|{r}\n')
# Default privileges in a fresh project auto-grant anon/authenticated
# on CREATE TABLE; pg_dump does not carry production's revocation of
# those defaults, so the restored ACL can be wider than production
# (TRUNCATE is not filtered by RLS). Normalize from the dump itself:
# revoke all, then re-grant exactly the dump's grants for those two
# roles. Runs after schema.sql and before data.sql (REQ-006).
with open(normalize_path, 'w') as f:
    for t in sorted(kt_tables):
        f.write(f'revoke all on public.{t} from anon, authenticated;\n')
        for role in ('anon', 'authenticated'):
            privs = sorted(p for (tt, r, p) in table_grants
                           if tt == t and r == role)
            if privs:
                f.write(f"grant {', '.join(x.lower() for x in privs)} "
                        f'on public.{t} to {role};\n')
print(f'normalize-grants.sql: {len(kt_tables)} kt_* tables')
print(f"expected from dump: triggers={exp['triggers']} "
      f"policies={exp['policies']} rls={exp['rls']} "
      f"table_grants={len(table_grants)} "
      f"function_grants={len(function_grants)}")

# --- data.sql: drop storage/auth/supabase_functions data ---
path = os.path.join(dump, 'data.sql')
lines = open(path).read().splitlines(keepends=True)
kept, dropped, i = [], 0, 0
DROP_SCHEMA = r'(storage|auth|supabase_functions)'
EXCLUDED_SCHEMAS = {'storage', 'auth', 'supabase_functions'}
while i < len(lines):
    # setval() for a sequence in an excluded schema (REQ-006): the
    # sequence was never restored, so the call stops the data load.
    # Match by schema, any sequence name, quoted or not.
    m = re.search(r"(?i)setval\(\s*'([^']+)'", lines[i])
    if m:
        seq = m.group(1).replace('"', '')
        if '.' in seq and seq.split('.')[0].lower() in EXCLUDED_SCHEMAS:
            dropped += 1
            while i < len(lines) and ';' not in lines[i]:
                i += 1
            i += 1
            continue
    if re.match(r'(?i)COPY\s+"?' + DROP_SCHEMA + r'"?\.', lines[i]):
        dropped += 1
        i += 1
        while i < len(lines) and lines[i].rstrip('\n') != '\\.':
            i += 1
        i += 1
        continue
    if re.match(r'(?i)INSERT INTO\s+"?' + DROP_SCHEMA + r'"?\.', lines[i]):
        dropped += 1
        while i < len(lines) and ';' not in lines[i]:
            i += 1
        i += 1
        continue
    kept.append(lines[i]); i += 1
open(path, 'w').write(''.join(kept))
print(f'data.sql: dropped {dropped} storage/auth/supabase_functions data blocks and setvals')
PY

echo "Restoring roles, schema, data (in that order)..."
psql "$RESTORE_TARGET_URL" --set ON_ERROR_STOP=1 --quiet -f "$WORK/dump/roles.sql"
psql "$RESTORE_TARGET_URL" --set ON_ERROR_STOP=1 --quiet -f "$WORK/dump/schema.sql"

# Normalize anon/authenticated table grants to the dump BEFORE the
# data load (REQ-006): if data.sql then fails, the target is never
# left wider than production. See normalize-grants.sql generation
# in the preprocessing above.
echo "Normalizing anon/authenticated grants to the dump..."
psql "$RESTORE_TARGET_URL" --set ON_ERROR_STOP=1 --quiet -f "$WORK/normalize-grants.sql"

psql "$RESTORE_TARGET_URL" --set ON_ERROR_STOP=1 --quiet -f "$WORK/dump/data.sql"

# Structural verification: row counts alone proved nothing in the
# REQ-003 drill (59 students, 0 policies). Expectations are derived
# from the dump itself (FIX-008): exact trigger/policy/RLS counts
# and object-by-object table/function grants. A restore that is
# missing structure OR wider than production fails. EXPECT_MIN_*
# remain manual floor overrides for older backups.
echo "Verifying restored structure against the dump..."
COUNTS="$(psql "$RESTORE_TARGET_URL" --tuples-only --no-align -F'|' -c "
select
 (select count(*) from pg_trigger t
   join pg_class c on c.oid=t.tgrelid
   join pg_namespace n on n.oid=c.relnamespace
   where n.nspname='public' and c.relname like 'kt\_%' and not t.tgisinternal),
 (select count(*) from pg_policies
   where schemaname='public' and tablename like 'kt\_%'),
 (select count(*) from pg_class c
   join pg_namespace n on n.oid=c.relnamespace
   where n.nspname='public' and c.relname like 'kt\_%'
     and c.relkind='r' and c.relrowsecurity),
 (select count(*) from information_schema.tables
   where table_schema='public' and table_name like 'kt\_%'),
 (select count(*) from public.kt_students),
 (select count(*) from pg_trigger where tgname='kt-push-hook');")"
IFS='|' read -r TRIGGERS POLICIES RLS TABLES STUDENTS HOOK <<<"$COUNTS"
psql "$RESTORE_TARGET_URL" --tuples-only --no-align -F'|' -c "
select 'T', c.relname, coalesce(r.rolname, 'public'), a.privilege_type
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  cross join lateral aclexplode(c.relacl) a
  left join pg_roles r on r.oid = a.grantee
 where n.nspname = 'public' and c.relname like 'kt\_%'
   and c.relkind in ('r', 'v')
   and coalesce(r.rolname, 'public') not in ('postgres', 'supabase_admin')
union all
select 'F', p.proname,
       lower(regexp_replace(pg_get_function_identity_arguments(p.oid),
                            '\s+', ' ', 'g')),
       coalesce(r.rolname, 'public')
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  cross join lateral aclexplode(
        coalesce(p.proacl, acldefault('f', p.proowner))) a
  left join pg_roles r on r.oid = a.grantee
 where n.nspname = 'public' and p.proname like 'kt%'
   and a.privilege_type = 'EXECUTE'
   and coalesce(r.rolname, 'public') not in ('postgres', 'supabase_admin');" \
  > "$WORK/actual-grants.txt"
export TRIGGERS POLICIES RLS
set +e
python3 - "$WORK/expected.txt" "$WORK/actual-grants.txt" <<'PY'
import os, sys
exp_counts, expected = {}, set()
for line in open(sys.argv[1]):
    line = line.rstrip('\n')
    if '|' in line:
        expected.add(line)
    elif '=' in line:
        k, v = line.split('=', 1)
        exp_counts[k] = int(v)
actual = {l.rstrip('\n') for l in open(sys.argv[2]) if l.strip()}
# Function identity arguments may differ in formatting between the
# dump text and pg_get_function_identity_arguments; compare function
# grants by (name, grantee) counts per name as well as exact lines.
def norm(line):
    parts = line.split('|')
    if parts[0] == 'F':
        args = parts[2].replace('public.', '')
        return '|'.join([parts[0], parts[1], args, parts[3]])
    return line
expected = {norm(l) for l in expected}
actual = {norm(l) for l in actual}
fail = []
for key, env, actual_n in [
        ('triggers', 'EXPECT_MIN_TRIGGERS', int(os.environ['TRIGGERS'])),
        ('policies', 'EXPECT_MIN_POLICIES', int(os.environ['POLICIES'])),
        ('rls', 'EXPECT_MIN_RLS_TABLES', int(os.environ['RLS']))]:
    want = exp_counts.get(key, 0)
    floor = os.environ.get(env)
    if floor:
        if actual_n < int(floor):
            fail.append(f'{key}={actual_n} < {env}={floor}')
    elif actual_n != want:
        fail.append(f'{key}={actual_n} != dump expectation {want}')
exp_t = {l for l in expected if l.startswith('T|')}
act_t = {l for l in actual if l.startswith('T|')}
# Argument spelling differs between dump text and the catalog, so
# function grants compare as (name, grantee) multisets — overloads
# still count individually.
from collections import Counter
def fkey(l):
    parts = l.split('|')
    return f'F|{parts[1]}|{parts[3]}'
exp_f = Counter(fkey(l) for l in expected if l.startswith('F|'))
act_f = Counter(fkey(l) for l in actual if l.startswith('F|'))
floor = os.environ.get('EXPECT_MIN_GRANTS')
if floor and len(act_t) < int(floor):
    fail.append(f'table grants={len(act_t)} < EXPECT_MIN_GRANTS={floor}')
floor = os.environ.get('EXPECT_MIN_FUNCTION_GRANTS')
if floor and sum(act_f.values()) < int(floor):
    fail.append(f'function grants={sum(act_f.values())} < '
                f'EXPECT_MIN_FUNCTION_GRANTS={floor}')
for label, missing, extra in [
        ('table grant', exp_t - act_t, act_t - exp_t),
        ('function grant', set((exp_f - act_f).elements()),
         set((act_f - exp_f).elements()))]:
    for l in sorted(missing)[:20]:
        fail.append(f'missing {label}: {l}')
    if len(missing) > 20:
        fail.append(f'... and {len(missing) - 20} more missing {label}s')
    for l in sorted(extra)[:20]:
        fail.append(f'extra {label} (wider than production): {l}')
    if len(extra) > 20:
        fail.append(f'... and {len(extra) - 20} more extra {label}s')
print(f"grants: table expected={len(exp_t)} actual={len(act_t)}; "
      f"function expected={sum(exp_f.values())} actual={sum(act_f.values())}")
if fail:
    for f in fail:
        print('FAIL:', f, file=sys.stderr)
    sys.exit(1)
PY
COMPARE_RC=$?
set -e
if [ "$COMPARE_RC" -ne 0 ]; then echo "Restore INCOMPLETE: structure does not match the dump — do not use this target." >&2; exit 1; fi

echo "tables=$TABLES students=$STUDENTS triggers=$TRIGGERS policies=$POLICIES rls_tables=$RLS kt-push-hook=$HOOK"
if [ "$HOOK" = "0" ]; then
  echo "WARNING: kt-push-hook webhook trigger is absent (supabase_functions.http_request was missing)."
  echo "Recreate the Database Webhook on kt_notifications from the Dashboard before relying on push (docs/BACKUP.md)."
fi
echo "Restore verified."
