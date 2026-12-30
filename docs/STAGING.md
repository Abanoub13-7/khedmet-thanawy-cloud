# Staging — separate Vercel project, test-lab in the same database

Owner decision (19 Dec 2026): **no second Supabase project.** Staging is a
separate Vercel project on branch `staging`, and the test area
(`test_lab`) lives in the same database with logical isolation.

## Facts checked 19 Dec 2026

- Vercel team is Hobby: no Custom Environments inside the production
  project, so staging must be a **separate project** from the same repo
  (precedent in the same account: `juice-menu` + `juice-menu-staging`).
- Production previews are SSO-protected (`all_except_custom_domains`);
  the staging project uses SSO protection `all` so even its
  `*.vercel.app` domain requires team login.
- ✅ Done and verified 20 Dec 2026 (FIX-009): project
  `khedmet-thanawy-staging` is Git-connected to this repo
  (Settings → Git shows the connected repository, and its deployments
  carry GitHub commit metadata), Production Branch = `staging` is
  saved and verified (Settings → Environments → Production), and
  Deployment Protection is Vercel Authentication on **All
  Deployments** (`ssoProtection.deploymentType = all`, password
  protection off). No connector tool could set this
  (`update_project` has no `link`/`productionBranch` field), so it
  was configured once in the Vercel Dashboard. A push to the
  `staging` branch now produces the staging project's production
  deployment, behind SSO.
- The client is static with the Supabase URL/anon key hardcoded in
  `cloud-config.js` and CSP pinned in `vercel.json`, so Vercel env vars
  cannot switch backends. Staging detection is by hostname in code, on
  the `staging` branch only.
- There is no test-lab today. `kt_staging` is an internal chunked-write
  table, unrelated to staging. A separate `test_lab` Postgres schema or
  `kt_test_*` tables would duplicate 17 tables + 39 SECURITY DEFINER
  functions pinned to `public` and drift with every patch — rejected.

## The `test_admin` account that exists today

One account carries the `test_admin` role, created 27 Dec 2026 so the
role-gated paths can be exercised against a real session instead of an
expression in a probe:

- email `test-admin@khedmet.test`, auth user `9f809640-975e-40b9-b027-875e9dd60039`
- one row in `kt_profiles`: `role='test_admin'`, `active=true`,
  `display_name='test-admin'`, and no other grant
- its password lives in the owner's vault under the entry name
  `test-admin khedmet-thanawy (test_admin role)`; it is never written here
- **it bypasses the audit-log guard by design** — the 0010 guard refuses
  `kt_auditlog` clears for `admin`, so a `test_admin` session is the only
  way to reach the clear branch that inserts a tombstone on that table
- sign-in lands in test-lab mode: the app shows
  «وضع الاختبار (test-lab)» and `kt_pull` returns only marked rows, so the
  account cannot see or touch real data
- it is kept deliberately, not left behind: it exists for migration
  verification, and any future change that widens its grants must say so
  here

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
  writes entirely. Since app 2.6.28 (FIX-007, on `main` too) the staging
  hostname refuses to **load at all** for any role but `test_admin`
  (refusal screen in `cloud-auth.js` before any data pull; no warm pull
  on staging until the role is proven), and marked writes no longer
  raise `kt_pulse` (migration 0004), so test activity does not wake
  production clients. `staging.txt` exists only on the `staging` branch;
  a gate check fails if it appears on `main`.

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
3. ✅ Vercel staging project created, Git-connected to this repo,
   Production Branch = `staging`, Deployment Protection = Vercel
   Authentication on All Deployments — configured in the Dashboard
   and verified 20 Dec 2026 (FIX-009).
4. ✅ Test Auth user + `test_admin` profile created (19–20 Dec 2026;
   `test_admin` sees zero real rows). Remaining acceptance step:
   push an update to `staging` and verify the live deployment comes
   from the `staging` branch behind SSO — a change is tried on
   staging before main.

## Acceptance

- A change pushed to `staging` is visible/testable on the staging URL
  before any merge to `main`.
- Real admin sees zero test rows; `test_admin` sees zero real rows
  (simulated pulls recorded in §5).

## Read-function audit (FIX-006/5, migration 0003)

Every function in `supabase/schema.sql` (41 after 0003), and how the
test marker is excluded/confined in each. "Proven" = asserted in the
BEGIN...ROLLBACK simulation recorded in INVARIANTS §5 (0002 and/or 0003);
the rest is by construction from the definition. Write paths are bound
twice: `kt__apply` side checks **and** the `kt_test_marker_guard`
BEFORE INSERT/UPDATE/DELETE trigger on the six data tables
(servants/students/meetings/attendance/auditlog/outreach; KV excluded,
`test:` keys are `kt__apply`/`kt_pull`'s job), keyed on the session
role, with the internal `auth.uid() IS NULL` bypass (service_role /
postgres / dashboard SQL) shared with `kt__protect_student_fields`.

| Function | Callable by | Marker handling |
|---|---|---|
| `kt_pull` | authenticated | admin/servant: unmarked only + no `test:` keys; `test_admin`: marked only + `test:` keys unprefixed; unknown role raises. Proven (0002). |
| `kt_student_home` | anon (token) | token refuses marked student; attendance/meetings/exams/results exclude marked rows and `test-` exam ids (0003). Proven (0003). |
| `kt_exam_active` | anon (token) | token gate + attempts exclude `test-` exam ids (0003); exams from unprefixed `exams` key only. |
| `kt_exam_start` / `kt_exam_save` / `kt_exam_submit` | anon (token) | token gate (marked student = bad token); attempt bound to that student; exams unprefixed key only. |
| `kt_exam_review` | anon (token) | token gate; own attempt; "still running" check excludes marked attempts (0003). |
| `kt_exam_rank` | anon (token) | token gate; returns only the caller's own entry from unprefixed `contests` publication. |
| `kt_exam_results` | admin | attempts exclude marked student/exam (0003). Proven (0003). |
| `kt_exam_answers` | admin | marked attempt = `not_found` (0003). Proven (0003). |
| `kt_exam_reset` | admin | delete excludes marked attempts (0003). |
| `kt_register_tokens` | admin/servant | refuses `test_admin`; marked students skipped. Proven (0002). |
| `kt_notif_read` | authenticated | own `user_id` rows only; test meetings create no notifications, `test_admin` is never a placement target. Proven (0002/0003). |
| `kt_push_save` | admin/servant | refuses `test_admin`. Proven (0002). |
| `kt_push_remove` | authenticated | deletes only own endpoint row. |
| `kt_me` | authenticated | own profile only; name via `kt__actor_name` (below). |
| `kt_admin_list` | admin | account management only — profile emails/roles incl. the `test_admin` account itself (deliberate: the owner manages accounts here), servant-name lookup unmarked only (0003); no test data rows. |
| `kt_admin_link` | admin | refuses linking a marked servant. Proven (0002). |
| `kt_admin_unlink` | admin | deletes a non-admin profile by id; no data rows. |
| `kt_apply` / `kt__apply` | authenticated / internal | side-bound clear/del/put, cross refs rejected, `test:` KV translation, marked `srv-*` audit, no test notifications. Proven (0002/0003). |
| `kt_stage_begin/chunk/abort/commit` | admin/`test_admin` | staging rows carry no marker; commit replays through `kt__apply` under the committer's role, so a cross-side batch is refused at commit. Proven (0002/0003). |
| `kt__student_by_token` | authenticated (internal use) | marked student = null token. Proven (0002). |
| `kt__finalize_expired` | internal | excludes marked student/exam attempts. Proven (0002/0003). |
| `kt__my_grades` | internal | marked meetings excluded. Proven (0002). |
| `kt__actor_name` | internal | servant name only when the servant row is on the caller's side (0003). Proven (0003). |
| `kt__role` / `kt__sid` | authenticated | own profile fields only. |
| `kt__is_test` | authenticated | pure predicate, no table read. |
| `kt__servant_check` / `kt__protect_student_fields` / `kt__test_marker_guard` | internal / triggers | write guards, both directions (see above). Proven (0002/0003). |
| `kt__dist_norm` / `kt__locked` / `kt__placed` / `kt__placement_text` / `kt__scope` / `kt__score` | various | pure functions of their jsonb arguments; no table read, nothing to leak. |

Direct table reads (RLS): `kt_read_admin` excludes marked rows /
`test:` keys; `test_admin` has no direct select policy on data tables
(reads return nothing — `kt_pull` is its only read path);
`kt_profiles_read` is own-or-admin; `kt_notifications` own rows;
`kt_pulse` any profile (a timestamp only). Direct writes by
`authenticated` have no RLS policy at all; the marker trigger is the
floor under the SECURITY DEFINER write paths.

## Flow: branch -> PR -> CI -> merge

`main` is protected: the `gate` status check must pass, a pull request is required (zero approvals, so a
solo maintainer can merge their own), force pushes and branch deletion are blocked. Nothing lands on
`main` by a direct push any more. The version gate reads the files, not `git status`, so a commit that
misses the version files fails `L0` in CI instead of reaching a deploy.
