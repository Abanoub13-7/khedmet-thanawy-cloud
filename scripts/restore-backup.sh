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
python3 - "$WORK/dump" <<'PY'
import os, re, sys
dump = sys.argv[1]
existing = set(filter(None, os.environ.get('EXISTING_ROLES', '').split(',')))
has_http = os.environ.get('HAS_HTTP_REQUEST', '0').strip() not in ('', '0')
# Roles Supabase manages in every project; altering them as the
# non-superuser postgres role is refused, and their target-side
# definitions are already correct.
MANAGED = {'postgres', 'anon', 'authenticated', 'service_role',
           'authenticator', 'supabase_admin', 'supabase_auth_admin',
           'supabase_storage_admin', 'supabase_privileged_role',
           'dashboard_user', 'pgbouncer', 'supabase_replication_admin',
           'supabase_read_only_user', 'supabase_etl_admin'}

def statements(sql):
    # Split on top-level semicolons, keeping $$...$$ bodies intact.
    out, buf, i = [], '', 0
    while i < len(sql):
        if sql.startswith('$$', i):
            j = sql.find('$$', i + 2)
            j = len(sql) if j < 0 else j + 2
            buf += sql[i:j]; i = j; continue
        buf += sql[i]
        if sql[i] == ';':
            out.append(buf); buf = ''
        i += 1
    if buf.strip():
        out.append(buf)
    return out

def head(stmt):
    # Statement text with leading comments/blank lines removed.
    lines = [l for l in stmt.splitlines()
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
    kept.append(stmt)
open(path, 'w').write(''.join(kept))
print(f'roles.sql: dropped {dropped} managed/existing-role statements')

# --- schema.sql: skip the webhook trigger if its function is absent ---
# Everything after it (policies, RLS, grants) must still apply; the
# webhook itself is recreated from the Dashboard (docs/BACKUP.md).
path = os.path.join(dump, 'schema.sql')
kept, dropped = [], 0
for stmt in statements(open(path).read()):
    if (not has_http and re.search(r'(?i)CREATE TRIGGER', head(stmt))
            and 'supabase_functions.http_request' in stmt):
        dropped += 1; continue
    kept.append(stmt)
open(path, 'w').write(''.join(kept))
print(f'schema.sql: dropped {dropped} webhook-trigger statements '
      f'(http_request {"present" if has_http else "absent"})')

# --- data.sql: drop storage/auth data (permission denied, and those
# rows belong to the old project; accounts are rebuilt explicitly) ---
path = os.path.join(dump, 'data.sql')
lines = open(path).read().splitlines(keepends=True)
kept, dropped, i = [], 0, 0
while i < len(lines):
    if re.match(r'(?i)COPY\s+"?(storage|auth)"?\.', lines[i]):
        dropped += 1
        i += 1
        while i < len(lines) and lines[i].rstrip('\n') != '\\.':
            i += 1
        i += 1  # the \. terminator
        continue
    if re.match(r'(?i)INSERT INTO\s+"?(storage|auth)"?\.', lines[i]):
        # Line-based, not statement-based: a preceding COPY block's
        # data lines contain semicolons that would swallow this
        # statement into the COPY's statement when splitting on ';'.
        dropped += 1
        while i < len(lines) and ';' not in lines[i]:
            i += 1
        i += 1
        continue
    kept.append(lines[i]); i += 1
open(path, 'w').write(''.join(kept))
print(f'data.sql: dropped {dropped} storage/auth data blocks')
PY

echo "Restoring roles, schema, data (in that order)..."
for f in roles.sql schema.sql data.sql; do
  psql "$RESTORE_TARGET_URL" --set ON_ERROR_STOP=1 --quiet -f "$WORK/dump/$f"
done

# Structural verification: row counts alone proved nothing in the
# REQ-003 drill (59 students, 0 policies). Fail loudly below the
# expected structure; thresholds are overridable for older backups.
echo "Verifying restored structure (triggers/policies/RLS/grants)..."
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
 (select count(*) from information_schema.role_table_grants
   where table_schema='public' and table_name like 'kt\_%'),
 (select count(*) from information_schema.tables
   where table_schema='public' and table_name like 'kt\_%'),
 (select count(*) from public.kt_students),
 (select count(*) from pg_trigger where tgname='kt-push-hook');")"
IFS='|' read -r TRIGGERS POLICIES RLS GRANTS TABLES STUDENTS HOOK <<<"$COUNTS"
echo "tables=$TABLES students=$STUDENTS triggers=$TRIGGERS policies=$POLICIES rls_tables=$RLS grants=$GRANTS kt-push-hook=$HOOK"
FAIL=0
[ "$TRIGGERS" -ge "${EXPECT_MIN_TRIGGERS:-7}" ] || { echo "FAIL: triggers=$TRIGGERS < ${EXPECT_MIN_TRIGGERS:-7}" >&2; FAIL=1; }
[ "$POLICIES" -ge "${EXPECT_MIN_POLICIES:-11}" ] || { echo "FAIL: policies=$POLICIES < ${EXPECT_MIN_POLICIES:-11}" >&2; FAIL=1; }
[ "$RLS" -ge "${EXPECT_MIN_RLS_TABLES:-17}" ] || { echo "FAIL: rls_tables=$RLS < ${EXPECT_MIN_RLS_TABLES:-17}" >&2; FAIL=1; }
[ "$GRANTS" -ge "${EXPECT_MIN_GRANTS:-100}" ] || { echo "FAIL: grants=$GRANTS < ${EXPECT_MIN_GRANTS:-100}" >&2; FAIL=1; }
[ "$FAIL" = "0" ] || { echo "Restore INCOMPLETE: structure below expectation — do not use this target." >&2; exit 1; }
if [ "$HOOK" = "0" ]; then
  echo "WARNING: kt-push-hook webhook trigger is absent (supabase_functions.http_request was missing)."
  echo "Recreate the Database Webhook on kt_notifications from the Dashboard before relying on push (docs/BACKUP.md)."
fi
echo "Restore verified."
