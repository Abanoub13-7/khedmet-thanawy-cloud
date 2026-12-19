# Daily encrypted backup to Google Drive

Roadmap steps 1 and 4 are one system by design: the dump contains
personal data and student tokens, so it is **encrypted before upload**
and there is no unencrypted upload path (gate I51). Building step 1
unencrypted and adding encryption later would have put plaintext copies
in Drive first — that order was deliberately not followed.

## How it works

Workflow files live in `docs/workflows/` as source copies: the Muse
GitHub App has no `workflows` permission, so it cannot push
`.github/workflows/*`. Installing them is a one-time owner step (copy
the file into `.github/workflows/` in the private backup repo, and
`gate.yml`/`schema-drift.yml` into this repo) — or grant the app the
workflows permission and Muse will push them.

- The workflow lives in a **private** repo (`khedmet-thanawy-backup`),
  not this public one: scheduled workflows in public repos are disabled
  after 60 days without activity, and run logs/issues would be public.
  Secrets are safe either way; privacy and schedule reliability are not.
- `docs/workflows/backup.yml` runs daily (01:17 UTC) and on demand.
- `scripts/backup-db.sh`: `supabase db dump` (roles + schema + data, the
  documented restore format) → tar.gz → `age` encrypt to the owner's
  public key → `rclone` upload to `gdrive:khedmet-thanawy-backups/` with
  a `.sha256` sidecar → retention keeps the newest **30** (count-based,
  trash bypassed so quota is actually freed).
- On any failure the workflow opens a GitHub issue (⚠️ فشل النسخة
  الاحتياطية) — test it any time with *Run workflow → simulate_failure*.
- `scripts/restore-backup.sh` decrypts with the owner's private key and
  restores into a throwaway target; it refuses the production project
  unless `ALLOW_PRODUCTION_RESTORE=1` (disaster recovery, daytime,
  recorded in INVARIANTS §5 first).

## One-time owner setup (the only manual steps)

1. **Encryption key (once, offline):** install `age`, run
   `age-keygen -o kt-backup-key.txt`. Keep `kt-backup-key.txt` somewhere
   safe **outside** the repo and chat (password manager / printed copy).
   Losing it means backups cannot be restored. Put only the public key
   (`age1...`) in GitHub: repo Settings → Secrets and variables →
   Actions → Variables → `BACKUP_AGE_RECIPIENT`.
2. **Database connection:** Supabase Dashboard → Connect → **Session
   pooler** (port 5432 on the pooler host, user `postgres.<ref>`) —
   not the transaction pooler (6543, no stable session for a consistent
   dump) and not the direct host (IPv6-only). Add as secret
   `SUPABASE_DB_URL` in the **private backup repo**. Percent-encode
   special characters in the password. This is full database access;
   the private repo is its protection.
3. **Drive access:** create your own Google Cloud OAuth client
   (Desktop app, Drive API enabled), publish the consent screen to
   **In production before generating the token** (Testing mode kills
   refresh tokens after 7 days — the backup would die silently), then
   `rclone config` locally: remote named exactly `gdrive`, scope
   **`drive.file`** (rclone sees only files it created; let it create
   the backup folder itself). Paste `rclone.conf` as secret
   `RCLONE_CONFIG` in the private backup repo. A service account does
   not work for a personal Gmail Drive (no storage quota).
4. **Read-only drift secret (step 2):** same session-pooler string for a
   read-only role as secret `SUPABASE_DB_URL_READONLY` in this repo.
5. **Plan check:** Supabase Dashboard → Database → Backups shows whether
   built-in daily backups exist (Free: none; Pro: 7 days). Either way
   the Drive copy is the independent 30-day off-site backup.

No secret is ever pasted in chat or committed; GitHub Actions secrets
are write-only from the UI.

## Acceptance checklist

- [ ] First run produces `kt-backup-<today>.tar.gz.age` in Drive.
- [ ] Restore drill: restore that file into test-lab/local with
      `scripts/restore-backup.sh`, table/student counts verified.
- [ ] Failure drill: `simulate_failure` run opens the ⚠️ issue.
- [ ] After 31 days, only the newest 30 remain (retention in script).

Until the secrets exist the workflow fails loudly and opens the issue —
by design, so "no backup" is never silent.
