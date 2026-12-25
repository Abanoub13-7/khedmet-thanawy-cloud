-- ============================================================================
-- Migration 0026 — سحب الصلاحيات الزايدة من anon و authenticated على كل public
-- Date: 2026-12-25 (recorded in INVARIANTS §5 BEFORE applying)
-- Statement: grants only. No schema change, no data change, no function replaced.
--   1) revoke truncate, references, trigger, maintain on all tables in schema public
--      from anon and from authenticated — the default Supabase ACL hands all four to
--      both roles on every table a migration creates; 0025 cleaned kt_students only.
--      (Corrected after the bridge review's catalogue read: of the 16 tables that still
--      carried them, 15 had all four and kt_auditlog had three, never TRUNCATE.)
--   2) revoke execute on kt__round_has(text,text) from public, anon and authenticated
--      — it is SECURITY DEFINER and answers a yes/no question about a member.
-- Depends on: 0025 (which cleaned kt_students).
-- Verification: catalogue read after applying — has_table_privilege false for all four
--   on every public table for anon and authenticated; service_role unchanged; DML grant
--   counts unchanged (DELETE/INSERT/UPDATE 32, SELECT 34); kt__round_has executable by
--   postgres and service_role only; row counts unchanged (62 members, 66 token rows).
-- Revert: grant the four back on all tables in schema public to anon and authenticated,
--   and grant execute on kt__round_has to public. Not recommended.
-- ============================================================================
-- Enumeration done BEFORE writing this — what the app actually uses of the four:
--   - TRUNCATE: no path at all. PostgREST cannot send it, no function body contains it,
--     and no client file mentions it (checked the repo, not assumed).
--   - REFERENCES: needed only to create a foreign key. public has exactly one
--     (kt_profiles.user_id -> auth.users), created by migration as postgres.
--   - TRIGGER: needed only to attach a trigger. All 17 triggers on public tables run
--     functions owned by postgres or supabase_functions_admin, created by migrations.
--   - MAINTAIN: PG17 maintenance rights. No function body contains VACUUM, ANALYZE,
--     REINDEX, CLUSTER or LOCK TABLE; maintenance runs as postgres.
--   - kt__round_has: four call sites in two functions (kt_pull twice, kt__servant_check
--     twice), all inside SECURITY DEFINER functions owned by postgres. No policy
--     expression references it, public holds no views, and the client never calls it.
-- Deliberately NOT touched: SELECT/INSERT/UPDATE/DELETE for the two roles (the app's
--   DML surface), the same four for service_role, and kt__student_by_token's grant to
--   authenticated (rate-limited, 128-bit tokens — recorded in the audit as looked at).
-- Note for future migrations: a new table gets the default ACL again, so any migration
--   that creates one must carry its own revoke of these four.

revoke truncate, references, trigger, maintain on all tables in schema public from anon;
revoke truncate, references, trigger, maintain on all tables in schema public from authenticated;

revoke execute on function public.kt__round_has(text, text) from public;
revoke execute on function public.kt__round_has(text, text) from anon;
revoke execute on function public.kt__round_has(text, text) from authenticated;
