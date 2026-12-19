# Staging — separate Vercel project, test-lab in the same database

Owner decision (19 Dec 2026): **no second Supabase project.** Staging is a
separate Vercel project on branch `staging`, and the test area
(`test_lab`) lives in the same database with logical isolation.

## Facts checked 19 Dec 2026

- Vercel team is Hobby: no Custom Environments inside the production
  project, so staging must be a **separate project** from the same repo
  (precedent in the same account: `juice-menu` + `juice-menu-staging`).
- Production previews are SSO-protected (`all_except_custom_domains`);
  the staging project must use SSO protection `all` so even its
  `*.vercel.app` domain requires team login.
- No tool sets a project's Production Branch. A new project defaults to
  `main`; the owner sets Production Branch = `staging` once in the
  Vercel Dashboard (Project → Settings → Git), or we accept preview URLs
  for the `staging` branch with SSO `all`.
- The client is static with the Supabase URL/anon key hardcoded in
  `cloud-config.js` and CSP pinned in `vercel.json`, so Vercel env vars
  cannot switch backends. Staging detection is by hostname in code, on
  the `staging` branch only.
- There is no test-lab today. `kt_staging` is an internal chunked-write
  table, unrelated to staging. A separate `test_lab` Postgres schema or
  `kt_test_*` tables would duplicate 17 tables + 39 SECURITY DEFINER
  functions pinned to `public` and drift with every patch — rejected.

## Design: logical isolation in the same tables

- Test rows carry an explicit marker (`data._test = true`, ids prefixed
  `test-`) in the existing `kt_*` JSONB tables.
- A `test_admin` role in `kt_profiles`:
  - `kt_pull` for `test_admin` returns **only** marked rows;
    `kt_pull` for real admin/servant roles **excludes** marked rows, so
    production never sees test data and test never sees real data.
  - `kt__apply` forces the marker for `test_admin` writes and refuses
    touching unmarked rows; real roles cannot write marked rows.
  - Marked rows are excluded from notifications/push, student tokens
    and exam flows.
- The `staging` branch client additionally: shows a clear staging banner
  by hostname, disables push registration, Drive backup and token
  registration, and (until server isolation is live) blocks `kt_apply`
  writes entirely.

## Sequence

Prepared in PR #13: this design, branch `staging`, gate checks.
Then, in order (night deploys allowed since the owner cancelled that rule on 19 Dec 2026 — INVARIANTS §4.3.4):

1. ✅ Recorded in INVARIANTS §5 **before** applying (19 Dec 2026) as
   migration `0002_test_lab_isolation.sql` (I52): `test-` id + `_test`
   marker enforced both ways, `test:` settings/metadata keys, fail-closed
   unknown roles, no notifications/tokens/push for the test side.
2. ✅ Migration `0002` applied to production 19 Dec 2026 after the
   BEGIN...ROLLBACK isolation simulation passed (and again post-apply);
   `supabase/schema.sql` mirrored, drift gate SCHEMA OK (40 functions).
   Client 2.6.27: `test_admin` admin UI + staging banner, staging
   hostname blocks non-`test_admin` writes, generated ids `test-`-prefixed.
3. Create the Vercel staging project (SSO `all`), owner sets Production
   Branch = `staging` in the Dashboard once.
4. Owner creates the test Auth user in the Supabase dashboard (agent
   creates no user/password) and its `kt_profiles` row with role
   `test_admin`; then marked seed data via the staging client; push a trivial change to
   `staging`, verify it on the staging URL, then merge to `main` —
   that is the acceptance test: a change is tried on staging before main.

## Acceptance

- A change pushed to `staging` is visible/testable on the staging URL
  before any merge to `main`.
- Real admin sees zero test rows; `test_admin` sees zero real rows
  (simulated pulls recorded in §5).
