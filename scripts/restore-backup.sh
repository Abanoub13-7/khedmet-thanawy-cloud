#!/usr/bin/env bash
# Restore an encrypted backup into a THROWAWAY target (test-lab / local),
# never production. Usage:
#   AGE_IDENTITY_FILE=~/kt-backup-key.txt \
#   RESTORE_TARGET_URL=postgres://.../test_lab \
#   scripts/restore-backup.sh kt-backup-2026-12-20.tar.gz.age
#
# The private age key lives with the owner offline. This script refuses a
# target URL that looks like the production project unless the operator
# explicitly sets ALLOW_PRODUCTION_RESTORE=1 (disaster recovery only,
# recorded in docs/INVARIANTS.md §5 before running).
set -euo pipefail

FILE="${1:?usage: restore-backup.sh <backup.tar.gz.age>}"
: "${AGE_IDENTITY_FILE:?AGE_IDENTITY_FILE (private age key path) is required}"
: "${RESTORE_TARGET_URL:?RESTORE_TARGET_URL is required}"

if echo "$RESTORE_TARGET_URL" | grep -q 'ljucxyyfyuyybrlvhawm' \
   && [ "${ALLOW_PRODUCTION_RESTORE:-0}" != "1" ]; then
  echo "Refusing: target looks like production. Restore drills go to test-lab/local." >&2
  exit 1
fi

command -v age >/dev/null && command -v psql >/dev/null || {
  echo "age and psql are required" >&2; exit 1; }

# Verify the encrypted file itself against its .sha256 sidecar BEFORE
# decrypting or untarring anything (in addition to the inner SHA256SUMS
# checked after extraction). The sidecar is uploaded next to every backup;
# a missing or mismatching sidecar means the file is not trusted.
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
echo "Restoring roles, schema, data (in that order)..."
for f in roles.sql schema.sql data.sql; do
  psql "$RESTORE_TARGET_URL" --set ON_ERROR_STOP=1 --quiet -f "$WORK/dump/$f"
done

echo "Verifying restored tables..."
psql "$RESTORE_TARGET_URL" --tuples-only --no-align -c "
select 'tables=' || count(*) from information_schema.tables
 where table_schema='public' and table_name like 'kt_%';"
psql "$RESTORE_TARGET_URL" --tuples-only --no-align -c "
select 'students=' || count(*) from public.kt_students;"
echo "Restore verified."
