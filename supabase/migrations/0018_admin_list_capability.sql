/* 0018 — kt_admin_list describes each row by itself: role and the account-management capability.
 *
 * -- Date: 22 Dec 2026
 * -- Statement: CREATE OR REPLACE public.kt_admin_list() so each row in `profiles` also carries
 *    'canManageAccounts' (coalesce(p.can_manage_accounts, false)). Same rows, same filters, same
 *    grants; one added key per row.
 * -- Why: the chip in the servants-accounts card was derived from the signed-in account, so a row
 *    read «مدير النظام» in one session and «أمين خدمة» in another — the label said "is this me?"
 *    rather than "what is this account". The catalogue never returned the capability, so the UI
 *    inferred it from the session. Measured on production at 08:07 with a probe admin: the probe's
 *    own row read «مدير النظام» while the owner's row read «أمين خدمة», the reverse of what the
 *    owner sees.
 * -- Verification: in one rollback on production, read the new key for each row and compare it with
 *    kt_profiles.can_manage_accounts; then call the RPC as two different admins and check the payload
 *    is identical for the same row.
 * -- Revert: redefine kt_admin_list without the 'canManageAccounts' key (the previous definition is
 *    in supabase/schema.sql at the commit before this one). The chip then disappears rather than
 *    guessing.
 */
-- 0018: kt_admin_list يعرّف كل صف بنفسه — الدور وصلاحية إدارة الحسابات
--
-- المشكلة: الشيب في كارت «حسابات الخدام» كان بيقول «مدير النظام» للحساب اللي بيدير الجلسة
-- واللي معاه الصلاحية، و«أمين خدمة» لغيره. يعني الشيب كان بيوصف «هل ده أنا؟» مش «إيه ده؟»:
-- نفس الصف بيقرا «مدير النظام» في جلسة و«أمين خدمة» في جلسة تانية. الكتالوج ما كانش بيرجّع
-- can_manage_accounts أصلًا، فالكود استنتجها من الحساب اللي داخل.
--
-- الإصلاح: الدالة ترجّع لكل صف دوره وصلاحيته، والشيب يقرا من الصف.
-- التطبيق: لا يغيّر أي قراءة أو كتابة تانية؛ نفس الشكل القديم + حقل واحد لكل صف.
-- التراجع: إعادة تعريف الدالة بالنسخة السابقة (بدون canManageAccounts) — الشيب بيرجع يختفي.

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
                   'canManageAccounts', coalesce(p.can_manage_accounts, false),
                   'servantId', p.servant_id, 'name', coalesce(nullif((select s.data->>'name' from kt_servants s where s.id = p.servant_id and not public.kt__is_test(s.id, s.data)),''), p.display_name),
                   'active', p.active) order by p.role, p.email), '[]'::jsonb) from kt_profiles p),
    'unlinked', (select coalesce(jsonb_agg(jsonb_build_object('userId', u.id, 'email', u.email) order by u.email), '[]'::jsonb)
                   from auth.users u where not exists (select 1 from kt_profiles p where p.user_id = u.id))
  );
end $function$;
revoke execute on function public.kt_admin_list() from public;
grant execute on function public.kt_admin_list() to authenticated;
grant execute on function public.kt_admin_list() to service_role;
