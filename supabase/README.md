# Supabase — production schema snapshot

Reference snapshot of the production database schema, first exported on
**2026-12-19** and re-exported the same day after the servant-scope and
outreach fix (`supabase-patch-2.5.7-servant-scope.sql` in the repo root), the
silent-partial-write fix
(`supabase-patch-2.5.7-protect-student-reject.sql`), the
reopened-attendance / visitor-QR fix
(`supabase-patch-2.6.22-reopen-attendance-visitor-qr.sql`), and the
protect-trigger / client-normalization fix
(`supabase-patch-2.6.24-protect-student-normalize.sql`), so
the database can be rebuilt and reviewed from the repo instead of living only
in the Supabase dashboard.

## Contents

- `schema.sql` — full `public` schema: 17 tables, 19 constraints,
  indexes, row level security (11 policies), table grants, 40 functions with
  their execute grants, and the `kt_students_protect` trigger. The
  `kt-push-hook` database webhook trigger is documented in the file without
  its Authorization secret.
- `functions/kt-push/index.ts` — the deployed `kt-push` Edge Function source
  (v1, `verify_jwt=true`), previously missing from the repo.

## What this is / is not

- This is a **reference snapshot, not a migration history**. Do not apply it
  blindly to production — production already matches it.
- **Schema only**: no row data was exported. No secrets are included; the
  function reads `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, and
  `VAPID_SUBJECT` from environment variables, and the VAPID key pair lives in
  the protected `kt_push_cfg` table (RLS on, no policies, no anon/authenticated grants).
- Not exported: `auth`/`storage` schemas (Supabase-managed), the
  `kt-push-hook` webhook's Authorization header (a secret, configured in the
  dashboard), cron jobs, and project settings.

## Next step

Convert this snapshot into numbered Supabase CLI migrations
(`supabase/migrations/`) with a staging project, so future schema changes ship
as reviewed migrations instead of manual SQL patches.

## Patch numbering

Patch files in the repo root are named
`supabase-patch-<version>[-<slug>].sql`, where `<version>` is the deployed
app version at apply time — the `kt-version` meta in `index.html` (mirrored
by `VERSION` in `service-worker.js`), without the `v1-`/`-cloud` wrapper —
and the slug distinguishes multiple server-only patches under one app
version. A server-only patch does not bump the app version.

Two patches are a documented exception:
`supabase-patch-2.5.7-servant-scope.sql` and
`supabase-patch-2.5.7-protect-student-reject.sql` (both applied 2026-12-19,
when the app was `v1-2.6.22-cloud`; the second is documented in PR #6).
Their `2.5.7` came from two stale version strings that had not been bumped
(`APP_VERSION` in `backup-service.js` and the about line in `index.html`),
not from the deployed app. The names are kept deliberately — renaming would
break references in merged PR #4, `docs/INVARIANTS.md` §5, this README and
the `schema.sql` header — so read `2.5.7` there as a patch-series number,
not an app version (FIX-004).
