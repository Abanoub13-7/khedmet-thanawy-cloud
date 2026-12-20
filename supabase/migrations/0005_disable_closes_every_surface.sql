-- ============================================================================
-- Migration 0005 — تعطيل حساب خادم بيقفل كل سطح
-- Date: 2026-12-20 (recorded in INVARIANTS §5 BEFORE applying)
-- Intent: disabling sets kt_profiles.active = false, and every path that
--   resolves through kt__role() closes. But three surfaces compared auth.uid()
--   alone and never looked at active: policy kt_notif_read_own
--   (using user_id = auth.uid()), the self branch of kt_profiles_read, and the
--   functions kt_notif_read and kt_push_remove. A disabled user holding a live
--   access token could still read their own notifications and profile row, mark
--   notifications read and drop their own push subscription.
-- Statement: both policies gain `public.kt__role() is not null` (the same
--   active check every other policy uses), and both functions refuse with
--   'حسابك مش مفعّل.' when kt__role() is null. 2 policies recreated, 2
--   functions replaced; no data change.
-- Verification: BEGIN...ROLLBACK simulation before and after applying —
--   synthetic profiles (inactive servant, active servant, admin) via
--   set local role authenticated + request.jwt.claims: the inactive user sees
--   0 notifications and 0 profile rows and both functions raise; the active
--   servant sees only their own rows and both functions work; the admin still
--   reads profiles. Then re-export supabase/schema.sql, drift SCHEMA OK.
-- Revert: forward migration restoring both policies and both functions from
--   the pre-0005 export; no data change.
-- ============================================================================

drop policy if exists kt_notif_read_own on public.kt_notifications;
create policy kt_notif_read_own on public.kt_notifications
  for select to authenticated
  using (user_id = auth.uid() and public.kt__role() is not null);

drop policy if exists kt_profiles_read on public.kt_profiles;
create policy kt_profiles_read on public.kt_profiles
  for select to authenticated
  using ((user_id = auth.uid() and public.kt__role() is not null) or public.kt__role() = 'admin');

CREATE OR REPLACE FUNCTION public.kt_notif_read(p_ids uuid[] DEFAULT NULL::uuid[])
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  if public.kt__role() is null then raise exception 'حسابك مش مفعّل.'; end if;
  update public.kt_notifications set read_at = now()
    where user_id = auth.uid() and read_at is null and (p_ids is null or id = any(p_ids));
end $function$;

CREATE OR REPLACE FUNCTION public.kt_push_remove(p_endpoint text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = 'public'
AS $function$
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  if public.kt__role() is null then raise exception 'حسابك مش مفعّل.'; end if;
  delete from public.kt_push_subs where endpoint = p_endpoint and user_id = auth.uid();
end $function$;
