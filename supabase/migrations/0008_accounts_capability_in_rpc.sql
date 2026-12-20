-- 0008: the accounts capability is enforced in the database, not only in the Edge Function
-- Date: 2026-12-20
-- Defect (found by the independent reviewer, Muse, REV-029): public.kt_admin_link and
-- public.kt_admin_unlink were granted to `authenticated` and checked only
-- `kt__role() = 'admin'`. A second أمين خدمة without can_manage_accounts could therefore
-- create or unlink servant accounts straight from the browser at /rest/v1/rpc/kt_admin_link
-- with no capability check, no rate limit and no audit row — the Edge Function's capability
-- gate was bypassable by not using the Edge Function.
-- Statement: replace both functions so each refuses unless the caller's own active profile
-- has can_manage_accounts = true, with the same refusal text the Edge Function returns.
--   Two function bodies replaced, no table or policy change, no data change.
-- Owner go-ahead, relayed by main verbatim (20 Dec 2026, 16:24 EET):
--   «تمام أكد ونزلها»
--   Sent in answer to main's description of this change: «قفل البابين اللي في قاعدة البيانات
--   (ربط الحساب وفصله). التغيير دالتين بس، من غير أي تغيير في البيانات ولا في الجداول».
--   The owner's own words were relayed through main, not seen by the agent.
--   §5 record: docs/INVARIANTS.md, «Recorded BEFORE applying (20 Dec 2026) — migration 0008».
-- Verification: sign in as an admin whose
--   can_manage_accounts is false and POST /rest/v1/rpc/kt_admin_link and
--   /rest/v1/rpc/kt_admin_unlink with that token — both must return 403 with
--   «إدارة الحسابات مش متاحة لحسابك.». As the owner (capability true) both must still work.
-- Revert: re-run the two function bodies as they stand in the pre-0008 schema export.

-- kt_admin_link(p_email text, p_servant_id text)
CREATE OR REPLACE FUNCTION public.kt_admin_link(p_email text, p_servant_id text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare uid uuid; sname text; other uuid;
begin
  if auth.uid() is null or public.kt__role() is distinct from 'admin' then raise exception 'أمين الخدمة بس'; end if;
  /* إدارة الحسابات صلاحية فوق دور الأمين: أمين من غير can_manage_accounts ما يقدرش
     يربط أو يفصل من الـRPC مباشرة (كان بيعملها من المتصفح من غير أي فحص). */
  if not coalesce((select p.can_manage_accounts from public.kt_profiles p where p.user_id = auth.uid() and p.active), false) then
    raise exception 'إدارة الحسابات مش متاحة لحسابك.';
  end if;
  if starts_with(coalesce(p_servant_id, ''), 'test-')
     or exists (select 1 from public.kt_servants s where s.id = p_servant_id
                 and public.kt__is_test(s.id, s.data)) then
    raise exception 'خادم الاختبار ما يتربطش بحساب حقيقي';
  end if;
  select u.id into uid from auth.users u where lower(u.email) = lower(trim(p_email)) limit 1;
  if uid is null then raise exception 'مفيش حساب بالإيميل ده في Supabase. اعمله من Authentication > Users الأول.'; end if;
  select s.data->>'name' into sname from public.kt_servants s where s.id = p_servant_id;
  if sname is null then raise exception 'الخادم ده مش موجود في قائمة الخدام.'; end if;
  select p.user_id into other from public.kt_profiles p where p.servant_id = p_servant_id and p.user_id <> uid limit 1;
  if other is not null then raise exception 'الخادم ده مربوط بحساب تاني. افصله الأول.'; end if;
  insert into public.kt_profiles (user_id, email, role, servant_id, display_name, active)
    values (uid, (select u.email from auth.users u where u.id = uid), 'servant', p_servant_id, sname, true)
    on conflict (user_id) do update set servant_id = excluded.servant_id, display_name = excluded.display_name, active = true;
  update public.kt_pulse set at = now() where id = 1;
end $function$;
revoke execute on function public.kt_admin_link(p_email text, p_servant_id text) from public;
grant execute on function public.kt_admin_link(p_email text, p_servant_id text) to authenticated;
grant execute on function public.kt_admin_link(p_email text, p_servant_id text) to service_role;

-- kt_admin_list()
CREATE OR REPLACE FUNCTION public.kt_admin_list()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if auth.uid() is null or public.kt__role() is distinct from 'admin' then raise exception 'أمين الخدمة بس'; end if;
  return jsonb_build_object(
    'profiles', (select coalesce(jsonb_agg(jsonb_build_object('userId', p.user_id, 'email', p.email, 'role', p.role,
                   'servantId', p.servant_id, 'name', coalesce(nullif((select s.data->>'name' from kt_servants s where s.id = p.servant_id and not public.kt__is_test(s.id, s.data)),''), p.display_name),
                   'active', p.active) order by p.role, p.email), '[]'::jsonb) from kt_profiles p),
    'unlinked', (select coalesce(jsonb_agg(jsonb_build_object('userId', u.id, 'email', u.email) order by u.email), '[]'::jsonb)
                   from auth.users u where not exists (select 1 from kt_profiles p where p.user_id = u.id))
  );
end $function$;
revoke execute on function public.kt_admin_list() from public;
grant execute on function public.kt_admin_list() to authenticated;
grant execute on function public.kt_admin_list() to service_role;

-- kt_admin_rate_take(p_uid uuid, p_limit integer)
CREATE OR REPLACE FUNCTION public.kt_admin_rate_take(p_uid uuid, p_limit integer)
 RETURNS integer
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
revoke execute on function public.kt_admin_rate_take(p_uid uuid, p_limit integer) from public;
grant execute on function public.kt_admin_rate_take(p_uid uuid, p_limit integer) to service_role;

-- kt_admin_unlink(p_user_id uuid)
CREATE OR REPLACE FUNCTION public.kt_admin_unlink(p_user_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if auth.uid() is null or public.kt__role() is distinct from 'admin' then raise exception 'أمين الخدمة بس'; end if;
  /* إدارة الحسابات صلاحية فوق دور الأمين: أمين من غير can_manage_accounts ما يقدرش
     يربط أو يفصل من الـRPC مباشرة (كان بيعملها من المتصفح من غير أي فحص). */
  if not coalesce((select p.can_manage_accounts from public.kt_profiles p where p.user_id = auth.uid() and p.active), false) then
    raise exception 'إدارة الحسابات مش متاحة لحسابك.';
  end if;
  if p_user_id = auth.uid() then raise exception 'مينفعش تفصل حسابك إنت.'; end if;
  delete from public.kt_profiles where user_id = p_user_id and role <> 'admin';
  update public.kt_pulse set at = now() where id = 1;
end $function$;
revoke execute on function public.kt_admin_unlink(p_user_id uuid) from public;
grant execute on function public.kt_admin_unlink(p_user_id uuid) to authenticated;
grant execute on function public.kt_admin_unlink(p_user_id uuid) to service_role;
