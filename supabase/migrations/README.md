# Numbered migrations (forward-only)

From 2026-12-19 every production database change ships as a numbered
migration here. The old root `supabase-patch-*.sql` files are history;
do not add new ones.

## Rules (binding, see docs/INVARIANTS.md §4.3 and §5)

1. **Record before applying.** Before any production database change is
   executed, its entry is written in `docs/INVARIANTS.md` §5: date, the
   exact statement, the verification plan/result, and the revert path.
   The migration file carries the same four fields in its header
   (`-- Date:`, `-- Statement:`, `-- Verification:`, `-- Revert:`);
   gate check I50 fails if a header field is missing or numbering breaks.
2. **Forward-only.** Never edit an applied migration. A mistake gets a
   new corrective migration with the next number.
3. **Night deploys allowed.** The owner cancelled the no-night-deploys
   rule on 19 Dec 2026; production database changes and merges to
   `main` may happen at night after the gate (see INVARIANTS §4.3.4).
   Rule 1 (record in §5 before applying) still binds.
4. **Re-export after applying.** After a migration is applied, re-export
   `supabase/schema.sql` so the repo mirror matches production, then run
   the drift gate (below) and record the result in §5.
5. **Test on staging first** (docs/STAGING.md): apply to `test_lab`
   before production whenever the change is testable there.

## Numbering

`NNNN_short-slug.sql`, sequential from `0001` (baseline, already applied —
never re-apply it to production). The next change is `0002_...`.

## Drift gate (I50)

Production must match `supabase/schema.sql` in every function and trigger:

```bash
# read-only connection (dedicated read-only role / CI secret)
psql "$SUPABASE_DB_URL_READONLY" -At -f tools/gate/schema-export.sql > /tmp/prod-schema.json
node tools/gate/check-schema-drift.mjs /tmp/prod-schema.json
# exit 0 = SCHEMA OK; exit 1 = drift, with each differing function/trigger named
```

`docs/workflows/schema-drift.yml` runs this daily and on demand once
the `SUPABASE_DB_URL_READONLY` secret exists, and opens an issue on drift.
The `kt-push-hook` webhook trigger is excluded from the export because its
definition contains an Authorization secret; it is documented in
`schema.sql` without the secret.

## Template

```sql
-- ============================================================================
-- Migration NNNN — <title>
-- Date: YYYY-MM-DD (recorded in INVARIANTS §5 BEFORE applying)
-- Statement: <exact change, one paragraph>
-- Verification: <queries/simulations that prove it, with expected result>
-- Revert: <forward corrective step, or the exact restore statement>
-- ============================================================================

<SQL>
```
