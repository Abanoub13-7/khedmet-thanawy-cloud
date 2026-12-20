-- ============================================================================
-- Migration 0006 — حد معدل الإنشاء بيتحسب من مصدر الأمين ما يقدرش يمسحه
-- Date: 2026-12-20 (recorded in INVARIANTS §5 BEFORE applying)
-- Statement: new table kt_admin_rate + function kt_admin_rate_take(uid, limit).
--   The create limit counted rows in kt_auditlog, and an admin can clear that
--   table through kt__apply, which reset the counter; the count was also a
--   read followed by a write, so parallel requests could all pass. The counter
--   now lives in its own table that kt__apply never touches, and one atomic
--   upsert per request returns the count inside the current hour window.
--   New table + 1 new function; no change to existing data.
-- Verification: BEGIN...ROLLBACK simulation — limit 2: three calls in a row
--   return 1, 2, -1; a stale window_start older than an hour resets to 1;
--   parallel calls never exceed the limit; kt__apply clear on kt_auditlog does
--   not change the returned count; authenticated/anon cannot read the table or
--   execute the function. Then re-export schema.sql, drift SCHEMA OK.
-- Revert: drop the function and the table; no app data lives in either.
-- ============================================================================

create table if not exists public.kt_admin_rate (
  admin_uid uuid primary key,
  window_start timestamptz not null default now(),
  n int not null default 0
);
alter table public.kt_admin_rate enable row level security;
revoke all on public.kt_admin_rate from public, anon, authenticated;
grant all on public.kt_admin_rate to service_role;

CREATE OR REPLACE FUNCTION public.kt_admin_rate_take(p_uid uuid, p_limit int)
 RETURNS int
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare cur int;
begin
  if p_uid is null then raise exception 'not authenticated'; end if;
  insert into public.kt_admin_rate as r (admin_uid, window_start, n)
    values (p_uid, now(), 1)
  on conflict (admin_uid) do update
    set n = case when r.window_start > now() - interval '1 hour' then r.n + 1 else 1 end,
        window_start = case when r.window_start > now() - interval '1 hour' then r.window_start else now() end
  returning r.n into cur;
  if cur > p_limit then return -1; end if;
  return cur;
end $function$;

revoke all on function public.kt_admin_rate_take(uuid, int) from public, anon, authenticated;
grant execute on function public.kt_admin_rate_take(uuid, int) to service_role;
