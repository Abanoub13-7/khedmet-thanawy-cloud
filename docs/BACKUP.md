# Daily encrypted backup to Google Drive

Roadmap steps 1 and 4 are one system by design: the dump contains
personal data and student tokens, so it is **encrypted before upload**
and there is no unencrypted upload path (gate I51). Building step 1
unencrypted and adding encryption later would have put plaintext copies
in Drive first — that order was deliberately not followed.

## How it works

Workflow files live in `docs/workflows/` as source copies: the Muse
GitHub App has no `workflows` permission, so it cannot push
`.github/workflows/*`. Installing them is a one-time owner step — or
grant the app the workflows permission and Muse will push them.
Installing the backup in the private repo means copying **all three**
files, because the workflow checks out the private repo and runs
`bash scripts/backup-db.sh` from it:

- `docs/workflows/backup.yml` → `.github/workflows/backup.yml`
  (this copy carries the daily `schedule: cron "17 1 * * *"` —
  01:17 UTC — for the private repo only; never install the scheduled
  copy in this public repo)
- `scripts/backup-db.sh` → `scripts/backup-db.sh`
- `scripts/restore-backup.sh` → `scripts/restore-backup.sh`

(`gate.yml`/`schema-drift.yml` go into this repo's `.github/workflows/`
the same way.)

- The workflow lives in a **private** repo (`khedmet-thanawy-backup`),
  not this public one: scheduled workflows in public repos are disabled
  after 60 days without activity, and run logs/issues would be public.
  Secrets are safe either way; privacy and schedule reliability are not.
- `docs/workflows/backup.yml` runs daily (01:17 UTC,
  `schedule: cron "17 1 * * *"`) and on demand, in the private repo.
- `scripts/backup-db.sh`: `supabase db dump` (roles + schema + data, the
  documented restore format) → tar.gz → `age` encrypt to the owner's
  public key → `rclone` upload to `gdrive:khedmet-thanawy-backups/` with
  a `.sha256` sidecar in standard `sha256sum` format
  (`<hash>  <filename>`, so `sha256sum -c <name>.tar.gz.age.sha256`
  works next to the downloaded backup) → retention keeps the newest **30** (count-based,
  trash bypassed so quota is actually freed).
- On any failure the workflow opens a GitHub issue (⚠️ فشل النسخة
  الاحتياطية) — test it any time with *Run workflow → simulate_failure*.
- `scripts/restore-backup.sh` preprocesses the dump for a fresh
  project (managed roles, `GRANT SET ON PARAMETER`, the quoted
  webhook trigger, storage/auth/`supabase_functions` data and
  `setval` calls for sequences in those excluded schemas), then —
  right after `schema.sql`, before the data load, so a data failure
  cannot leave the target wider than production — normalizes
  `anon`/`authenticated` table grants to the dump itself
  (`revoke all` on every `kt_*` table, then re-grant exactly what
  the dump grants; pg_dump cannot carry production's revocation of
  default privileges, and TRUNCATE is not filtered by RLS), and
  verifies structure against expectations derived
  from the dump itself — exact trigger/policy/RLS counts and
  object-by-object table/function grants, failing on anything
  missing or wider than production. Details (REQ-003/REQ-005
  drills): managed/existing-role statements in
  `roles.sql` are dropped (`supabase_privileged_role` cannot be
  altered by the non-superuser `postgres`), the `kt-push-hook`
  trigger is skipped when `supabase_functions.http_request` is absent
  (recreate the Database Webhook from the Dashboard afterwards —
  step 4 below), and `storage`/`auth` data blocks are dropped
  (permission denied; accounts are rebuilt explicitly). After
  restoring it runs a **structural check** — triggers, policies,
  RLS-enabled tables, table/function grants — against expectations
  derived from the dump itself, exiting non-zero on any mismatch
  (`EXPECT_MIN_*` remain manual floor overrides). Row counts alone are not success: the
  drill produced 59 students with 0 policies before this check.
- `scripts/restore-backup.sh` first verifies the encrypted file against
  its `<name>.tar.gz.age.sha256` sidecar (download it next to the
  backup; a missing or mismatching sidecar is refused before any
  decryption), then decrypts with the owner's private key, verifies the
  inner `SHA256SUMS`, and restores into a throwaway target; it refuses
  the production project unless `ALLOW_PRODUCTION_RESTORE=1` (disaster
  recovery, recorded in INVARIANTS §5 first).
- **Losing the age private key means no restore, ever.** There is no
  recovery path, no escrow, and no way to re-derive it from the public
  key or the backups. Keep at least two offline copies (e.g. password
  manager + printed copy in a safe place).
- **Plaintext exists only on the runner, only during the run.** The
  unencrypted dump is written to a `mktemp -d` directory on the GitHub
  Actions runner, encrypted there, and wiped by the script's
  `trap 'rm -rf "$WORK"' EXIT` on success and failure alike; the runner
  itself is ephemeral. Nothing unencrypted is uploaded, cached, or
  attached as an artifact. The same trap wipes the decrypted copy in
  `restore-backup.sh`.

## One-time owner setup (the only manual steps)

1. **Encryption key (once, offline):** install `age`, run
   `age-keygen -o kt-backup-key.txt`. Keep `kt-backup-key.txt` somewhere
   safe **outside** the repo and chat (password manager / printed copy;
   keep two offline copies). Losing it means backups can never be
   restored — there is no recovery. Put only the public key
   (`age1...`) in GitHub: repo Settings → Secrets and variables →
   Actions → Variables → `BACKUP_AGE_RECIPIENT`.
2. **Database connection:** Supabase Dashboard → Connect → **Session
   pooler** (port 5432 on the pooler host, user `postgres.<ref>`) —
   not the transaction pooler (6543, no stable session for a consistent
   dump) and not the direct host (IPv6-only). Copy the pooler host
   exactly as the Dashboard shows it — it is **not** derivable from
   the region name (`aws-0-…` and `aws-1-…` both exist). Add as secret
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

## Restore target: a Supabase project on Postgres 17

The dump is a **Supabase** restore, not a vanilla-Postgres one. Restore
it into a Supabase project running **Postgres 17** (the production
project's major version) — a fresh Supabase project for a real
disaster, or a throwaway Supabase project for a drill. Do **not**
expect it to load into a bare/empty Postgres: the roles, extensions,
`auth` schema objects and grants the dump references are provided by
Supabase, and a plain Postgres will fail on them (or, worse, appear to
load while missing pieces). Match the major version too: restoring a
Postgres 17 dump into an older major is unsupported.

## Restoring for real: `auth.users` is NOT in the dump

`supabase db dump` covers roles + the `public` schema + its data. It does
**not** include `auth.users` (Supabase-managed), so a restore into a
fresh project brings back every `kt_*` table — students, attendance,
tokens, settings — but **no login accounts**, and `kt_profiles.user_id`
still points at the old project's user UUIDs (its foreign key references
`auth.users(id)`). Rebuilding the accounts is an explicit step:

1. Restore roles/schema/data into the new project
   (`scripts/restore-backup.sh`, or by hand in that order). If the data
   step fails on the `kt_profiles` foreign key, restore `kt_profiles`
   last, after step 2.
2. Recreate each login in the new project: Supabase Dashboard →
   Authentication → Users → Add user, with the **same email** as before
   (the emails are in the restored `kt_profiles.email`). New accounts get
   new UUIDs and new passwords — everyone sets a fresh password
   (invite/reset email); old passwords are not in the backup.
3. Relink profiles to the new accounts by email, preserving each
   profile's role and `servant_id`:

   ```sql
   update public.kt_profiles p
      set user_id = u.id
     from auth.users u
    where lower(u.email) = lower(p.email)
      and p.user_id <> u.id;
   -- then verify none is left pointing at a missing account:
   select p.email, p.role from public.kt_profiles p
    where not exists (select 1 from auth.users u where u.id = p.user_id);
   ```

   (If step 1 skipped `kt_profiles`, insert the rows from the dump with
   the new `user_id` values instead of updating.)
4. Recreate what the dump never carried: the `kt-push-hook` database
   webhook on `kt_notifications`, the `kt-push` Edge Function and its
   secrets, and check `kt_push_cfg`; push subscriptions in
   `kt_push_subs` belong to the old origin/devices and will simply
   re-register. Student QR cards keep working: tokens are in
   `kt_student_tokens` (public data, restored).
5. Log in as admin and as one servant, pull, and confirm counts before
   pointing the app at the new project; record the restore in
   INVARIANTS §5.

## Acceptance checklist

- [x] First run produces `kt-backup-<today>.tar.gz.age` in Drive.
      Done 19 Dec 2026: private repo `khedmet-thanawy-backup`, first
      encrypted backup dated 2026-12-19 in Drive, daily schedule
      03:17 Africa/Cairo (01:17 UTC), failure opens a GitHub issue.
- [x] Restore drill: restore that file into a throwaway Supabase
      project (Postgres 17, see above) with
      `scripts/restore-backup.sh`, table/student counts verified.
      Done 19 Dec 2026: real restore verified, 17 tables, 59 students.
- [ ] Failure drill: `simulate_failure` run opens the ⚠️ issue.
- [ ] Restore acceptance on a fresh Supabase project with the
      hardened script: structural check passes (8 triggers incl.
      recreated `kt-push-hook`, 11 policies, RLS on 17 tables,
      ~139 grants). Script fixes are in; the real-data re-drill
      waits for the owner's decision on the target project.
- [ ] After 31 days, only the newest 30 remain (retention in script).

Until the secrets exist the workflow fails loudly and opens the issue —
by design, so "no backup" is never silent.
