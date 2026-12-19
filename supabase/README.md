# Supabase — production schema snapshot

Reference snapshot of the production database schema, first exported on
**2026-12-19** and re-exported the same day after the servant-scope and
outreach fix (`supabase-patch-2.5.7-servant-scope.sql` in the repo root) and
the silent-partial-write fix
(`supabase-patch-2.5.7-protect-student-reject.sql`), so
the database can be rebuilt and reviewed from the repo instead of living only
in the Supabase dashboard.

## Contents

- `schema.sql` — full `public` schema: 17 tables, 19 constraints,
  indexes, row level security (11 policies), table grants, 39 functions with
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
