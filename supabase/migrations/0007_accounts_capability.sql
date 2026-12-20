-- 0007: the accounts area is a capability, not a role
-- Date: 2026-12-20
-- Verification: select column_name, column_default from information_schema.columns
--   where table_name='kt_profiles' and column_name='can_manage_accounts';
--   select email, can_manage_accounts from kt_profiles order by email;
-- Revert: alter table public.kt_profiles drop column if exists can_manage_accounts;
--   (and restore kt_me without the canManageAccounts key)
--
-- Owner go-ahead, relayed by main verbatim (20 Dec 2026):
--   «خلي الأمين التاني صلاحيات في الإنشاء والدعوات محدودة»
--   The owner's own words were relayed through main, not seen by the agent. §5 record:
--   docs/INVARIANTS.md, «Recorded AFTER applying (20 Dec 2026, corrected the same day)».
--
-- Statement: add public.kt_profiles.can_manage_accounts boolean not null default false,
-- set it true for the owner's own admin profile, and return it from kt_me so the client
-- can decide whether the accounts card exists at all.
--
-- Why: a second أمين خدمة gets full powers over students, meetings, exams, results, cards
-- and reports, but the account area stays his alone. A capability keeps every other
-- surface untouched (no second role, no policy changes), defaults to false for every
-- profile including ones created before this migration, and is never writable from the
-- app: kt_profiles has no client write policy, and no function action accepts it.

alter table public.kt_profiles add column if not exists can_manage_accounts boolean not null default false;

update public.kt_profiles
   set can_manage_accounts = true
 where role = 'admin' and email = 'abanoub@thanawy.local';

CREATE OR REPLACE FUNCTION public.kt_me()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  return (select jsonb_build_object('userId', p.user_id, 'role', p.role, 'servantId', p.servant_id,
                                    'name', public.kt__actor_name(), 'email', p.email,
                                    'canManageAccounts', coalesce(p.can_manage_accounts, false))
          from public.kt_profiles p where p.user_id = auth.uid() and p.active);
end $function$;
revoke execute on function public.kt_me() from public;
grant execute on function public.kt_me() to authenticated;
grant execute on function public.kt_me() to service_role;
