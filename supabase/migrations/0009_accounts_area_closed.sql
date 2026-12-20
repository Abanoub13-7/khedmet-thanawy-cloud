-- 0009: the accounts area is closed on every path — kt_admin_list is capability-gated, and
--       linking or unlinking an account leaves an audit row
-- Date: 2026-12-20
-- Defect (found by the agent's deliberate sweep after Muse REV-029, both confirmed in production):
--   1. public.kt_admin_list checked only kt__role() = 'admin'. An admin without
--      can_manage_accounts could not see the accounts card and could not act, but could call
--      /rest/v1/rpc/kt_admin_list directly and read every account email, role and servant link.
--   2. public.kt_admin_link and public.kt_admin_unlink wrote no kt_auditlog row. The app's
--      «ربط الحساب» and «فصل الحساب» call those two RPCs straight from the client, so the two
--      account actions performed most often were the only ones with no record, while every
--      Edge Function action is audited.
-- Owner go-ahead, relayed by main verbatim (20 Dec 2026, 16:31 EET):
--   «أكد ونزلها»
--   Sent in answer to main's description: «دالتين + سطر سجل، من غير أي تغيير في البيانات نفسها».
--   The owner's own words were relayed through main, not seen by the agent.
--   §5 record: docs/INVARIANTS.md, «Recorded BEFORE applying (20 Dec 2026) — migration 0009».
-- Revert: re-run the three function bodies from the pre-0009 schema export; audit rows already
--   written stay (they are records, not state).
-- Statement: replace three function bodies. kt_admin_list gains the same capability check and
--   refusal text as 0008; kt_admin_link and kt_admin_unlink each insert one kt_auditlog row
--   naming the actor (byUid + by email) and the target (userId, email, servantId), with the row
--   id inside data as kt_pull requires. No table, no policy, no data change.
-- Verification: as an admin whose can_manage_accounts is false, POST /rest/v1/rpc/kt_admin_list
--   and expect «إدارة الحسابات مش متاحة لحسابك.»; as a capability-true admin the list still
--   returns; link then unlink a throwaway servant account and confirm two kt_auditlog rows
--   (account-link, account-unlink) naming actor and target. Then re-export supabase/schema.sql;
--   drift gate must report SCHEMA OK.

-- kt_admin_list()
CREATE OR REPLACE FUNCTION public.kt_admin_list()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if auth.uid() is null or public.kt__role() is distinct from 'admin' then raise exception 'أمين الخدمة بس'; end if;
  /* قائمة الحسابات جزء من منطقة الحسابات: أمين من غير الصلاحية ما يقراهاش من الـRPC. */
  if not coalesce((select p.can_manage_accounts from public.kt_profiles p where p.user_id = auth.uid() and p.active), false) then
    raise exception 'إدارة الحسابات مش متاحة لحسابك.';
  end if;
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

-- kt_admin_link(p_email text, p_servant_id text)
CREATE OR REPLACE FUNCTION public.kt_admin_link(p_email text, p_servant_id text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare uid uuid; sname text; other uuid; aid text; aemail text;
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
  /* سطر سجل: ربط حساب كان بيحصل من غير أي أثر. المعرّف جوه data كمان لأن kt_pull
     بيرجّع data بس، والعميل بيرفض صف من غير id. */
  aid := 'acct-' || replace(gen_random_uuid()::text, '-', '');
  select u.email into aemail from auth.users u where u.id = auth.uid();
  insert into public.kt_auditlog (id, data) values (aid, jsonb_build_object(
    'id', aid, 'kind', 'account', 'action', 'account-link',
    'byUid', auth.uid(), 'by', coalesce(aemail, ''), 'at', to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'userId', uid, 'email', (select u.email from auth.users u where u.id = uid), 'servantId', p_servant_id, 'servantName', sname));
  update public.kt_pulse set at = now() where id = 1;
end $function$;
revoke execute on function public.kt_admin_link(p_email text, p_servant_id text) from public;
grant execute on function public.kt_admin_link(p_email text, p_servant_id text) to authenticated;
grant execute on function public.kt_admin_link(p_email text, p_servant_id text) to service_role;

-- kt_admin_unlink(p_user_id uuid)
CREATE OR REPLACE FUNCTION public.kt_admin_unlink(p_user_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare aid text; aemail text; temail text; tservant text;
begin
  if auth.uid() is null or public.kt__role() is distinct from 'admin' then raise exception 'أمين الخدمة بس'; end if;
  /* إدارة الحسابات صلاحية فوق دور الأمين: أمين من غير can_manage_accounts ما يقدرش
     يربط أو يفصل من الـRPC مباشرة (كان بيعملها من المتصفح من غير أي فحص). */
  if not coalesce((select p.can_manage_accounts from public.kt_profiles p where p.user_id = auth.uid() and p.active), false) then
    raise exception 'إدارة الحسابات مش متاحة لحسابك.';
  end if;
  if p_user_id = auth.uid() then raise exception 'مينفعش تفصل حسابك إنت.'; end if;
  select u.email into temail from auth.users u where u.id = p_user_id;
  select p.servant_id into tservant from public.kt_profiles p where p.user_id = p_user_id;
  delete from public.kt_profiles where user_id = p_user_id and role <> 'admin';
  if found then
    /* فصل حساب كان بيحصل من غير أي أثر: سطر سجل باسم الفاعل والهدف */
    aid := 'acct-' || replace(gen_random_uuid()::text, '-', '');
    select u.email into aemail from auth.users u where u.id = auth.uid();
    insert into public.kt_auditlog (id, data) values (aid, jsonb_build_object(
      'id', aid, 'kind', 'account', 'action', 'account-unlink',
      'byUid', auth.uid(), 'by', coalesce(aemail, ''), 'at', to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'userId', p_user_id, 'email', coalesce(temail, ''), 'servantId', tservant));
  end if;
  update public.kt_pulse set at = now() where id = 1;
end $function$;
revoke execute on function public.kt_admin_unlink(p_user_id uuid) from public;
grant execute on function public.kt_admin_unlink(p_user_id uuid) to authenticated;
grant execute on function public.kt_admin_unlink(p_user_id uuid) to service_role;
