#!/usr/bin/env bash
# Daily encrypted full backup of the Supabase database to Google Drive.
#
# Design (roadmap steps 1+4 combined, deliberately): encryption happens
# BEFORE upload and there is no code path that uploads plaintext. The dump
# contains personal data and student tokens, so an unencrypted copy must
# never reach Drive, GitHub artifacts, or logs.
#
# Required environment (GitHub Actions secrets/vars, never in the repo):
#   SUPABASE_DB_URL        Postgres connection string (session pooler).
#                          Use a dedicated backup role if possible.
#   BACKUP_AGE_RECIPIENT   age public key (age1...). The private key stays
#                          with the owner, offline; it is never in CI.
#   RCLONE_CONFIG          rclone config content with a Drive remote named
#                          "gdrive" (OAuth token for the owner's Drive).
# Optional:
#   BACKUP_REMOTE_DIR      default gdrive:khedmet-thanawy-backups
#   BACKUP_KEEP            default 30 (retention: newest N backups)
#   BACKUP_DATE            override date stamp (tests)
#   DRY_RUN=1              build+encrypt locally, skip upload/retention
set -euo pipefail

: "${SUPABASE_DB_URL:?SUPABASE_DB_URL is required}"
: "${BACKUP_AGE_RECIPIENT:?BACKUP_AGE_RECIPIENT (age public key) is required — refusing to back up unencrypted}"
REMOTE_DIR="${BACKUP_REMOTE_DIR:-gdrive:khedmet-thanawy-backups}"
KEEP="${BACKUP_KEEP:-30}"
STAMP="${BACKUP_DATE:-$(date -u +%Y-%m-%d)}"
NAME="kt-backup-${STAMP}.tar.gz.age"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

command -v supabase >/dev/null || { echo "supabase CLI not found" >&2; exit 1; }
command -v age >/dev/null || { echo "age not found" >&2; exit 1; }

echo "Dumping database (supabase db dump x3 -> tar.gz -> age)..."
# Supabase's documented restore format: roles + schema + data, excluding
# Supabase-managed schemas that a fresh project recreates itself. A raw
# pg_dump drags those in and fails restore on privileges.
mkdir -p "$WORK/dump"
supabase db dump --db-url "$SUPABASE_DB_URL" --role-only -f "$WORK/dump/roles.sql"
supabase db dump --db-url "$SUPABASE_DB_URL" -f "$WORK/dump/schema.sql"
supabase db dump --db-url "$SUPABASE_DB_URL" --data-only --use-copy -f "$WORK/dump/data.sql"
(cd "$WORK/dump" && sha256sum roles.sql schema.sql data.sql > SHA256SUMS)
tar -czf - -C "$WORK" dump \
  | age --recipient "$BACKUP_AGE_RECIPIENT" --output "$WORK/$NAME"

# Sanity: encrypted file must exist, be non-trivial, and not look like SQL.
SIZE="$(stat -c%s "$WORK/$NAME")"
[ "$SIZE" -gt 1024 ] || { echo "Backup suspiciously small: $SIZE bytes" >&2; exit 1; }
if head -c 200 "$WORK/$NAME" | grep -qi 'create table\|insert into'; then
  echo "Refusing: output looks like plaintext SQL" >&2; exit 1
fi
# Sidecar in standard sha256sum format ("<hash>  <filename>") so that
# `sha256sum -c <name>.sha256` works next to the downloaded backup.
(cd "$WORK" && sha256sum "$NAME" > "$NAME.sha256")
echo "Encrypted backup ready: $NAME ($SIZE bytes)"

if [ "${DRY_RUN:-0}" = "1" ]; then
  cp "$WORK/$NAME" "${BACKUP_OUT:-./$NAME}"
  cp "$WORK/$NAME.sha256" "${BACKUP_OUT:-./$NAME}.sha256"
  echo "DRY_RUN: upload skipped"
  exit 0
fi

command -v rclone >/dev/null || { echo "rclone not found" >&2; exit 1; }
rclone copyto "$WORK/$NAME" "$REMOTE_DIR/$NAME"
rclone copyto "$WORK/$NAME.sha256" "$REMOTE_DIR/$NAME.sha256"
echo "Uploaded to $REMOTE_DIR/$NAME"

# Retention: keep newest $KEEP backups, delete older ones (and checksums).
mapfile -t ALL < <(rclone lsf "$REMOTE_DIR" --files-only | grep -E '^kt-backup-.*\.tar\.gz\.age$' | sort)
COUNT="${#ALL[@]}"
if [ "$COUNT" -gt "$KEEP" ]; then
  DELETE=$((COUNT - KEEP))
  for i in $(seq 0 $((DELETE - 1))); do
    echo "Retention: deleting ${ALL[$i]}"
    rclone deletefile --drive-use-trash=false "$REMOTE_DIR/${ALL[$i]}"
    rclone deletefile --drive-use-trash=false "$REMOTE_DIR/${ALL[$i]}.sha256" || true
  done
fi
echo "Backup complete. Retained: $(( COUNT > KEEP ? KEEP : COUNT )) of $KEEP max."
