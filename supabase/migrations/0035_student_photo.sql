/* 0035 — the member's photo on demand, not in the payload
 *
 * -- Date: 2026-12-29
 * -- Statement: two statements. (1) public.kt_student_photo(p_id text), new: one member's photo
 *    for a signed-in session allowed to see that member, by the same predicate kt_pull uses for a
 *    servant (not a test row, and grade = any(kt__my_grades(sid)) or kt__round_has(id, sid));
 *    admin sees any real member, test_admin test members only. Returns {ok:true,photo} or
 *    {ok:false,reason}. (2) public.kt_pull() gains a photoIds key for a servant: the ids, in his
 *    scope, of members that have a photo. Ids only, no bytes. kt__pull_base is untouched and stays
 *    byte-identical to the 0034 deploy, so its revert stays a single statement.
 * -- Verification: as a signed-in servant, kt_student_photo returns ok:true with a photo for a
 *    member in his grades that has one, ok:false reason:'none' for one without, reason:'scope'
 *    for a member outside his grades and for a test row; kt_pull as that servant still carries no
 *    photo in students and lists that member in photoIds; row counts unchanged.
 * -- Revert: restore the kt_pull body from the pg_get_functiondef capture taken before applying,
 *    and drop function public.kt_student_photo(text).
 *
 * Why not the field list: 0015's kt__hidden_fields('kt_students','servant') keeps hiding photo and
 * db.js SERVANT_STRIP_FIELDS keeps stripping it, so I100 stays green and the snapshot never
 * carries a photo. The owner asked for it this way himself: «ممكن نضغط الصور شويه عشان الاوفلاين
 * وكمان ميحملش الصور طالما الخادم مدسش علي الصورة». Compression was offered as a way to pay for
 * offline weight; this removes the weight instead, so the photos stay uncompressed. Nothing here
 * is about print: the member's photo is not on the ID card at all.
 */

begin;

create or replace function public.kt_student_photo(p_id text) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $fn$
declare r text; sid text; g text[]; d jsonb; p text;
begin
  if auth.uid() is null then return jsonb_build_object('ok', false, 'reason', 'anon'); end if;
  r := public.kt__role();
  if r is null then return jsonb_build_object('ok', false, 'reason', 'no_profile'); end if;
  select x.data into d from public.kt_students x where x.id = p_id;
  if d is null then return jsonb_build_object('ok', false, 'reason', 'missing'); end if;
  /* عزل المعمل: أمين الاختبار على صفوف الاختبار، وأي دور تاني على الصفوف الحقيقية */
  if public.kt__is_test(p_id, d) then
    if r <> 'test_admin' then return jsonb_build_object('ok', false, 'reason', 'scope'); end if;
  else
    if r = 'test_admin' then return jsonb_build_object('ok', false, 'reason', 'scope'); end if;
    if r <> 'admin' then
      sid := public.kt__sid();
      if sid is null then return jsonb_build_object('ok', false, 'reason', 'scope'); end if;
      g := public.kt__my_grades(sid);
      /* coalesce مقصود: صف بلا صف دراسي، أو مصفوفة صفوف فيها null، بتخلّي = any(g) بـNULL
         مش false، و«not NULL» بـNULL، وIF بتعتبر NULL مش متحققة — فالبوابة كانت بتتفتح
         لخادم بره فصوله. التحقق لازم يبقى true صريح، مش «مش false». */
      if not (coalesce((d->>'grade') = any(g), false) or coalesce(public.kt__round_has(p_id, sid), false)) then
        return jsonb_build_object('ok', false, 'reason', 'scope');
      end if;
    end if;
  end if;
  p := d->>'photo';
  if coalesce(p, '') = '' then return jsonb_build_object('ok', false, 'reason', 'none'); end if;
  return jsonb_build_object('ok', true, 'photo', p);
end $fn$;
revoke execute on function public.kt_student_photo(text) from public;
revoke execute on function public.kt_student_photo(text) from anon;
grant execute on function public.kt_student_photo(text) to authenticated;
grant execute on function public.kt_student_photo(text) to service_role;

create or replace function public.kt_pull() returns jsonb
language plpgsql security definer set search_path to 'public' as $fn$
declare v jsonb; r text; sid text; g text[]; pids jsonb;
begin
  v := public.kt__pull_base();
  if v is null then return null; end if;
  /* 0035: أسماء المخدومين اللي ليهم صورة في نطاق الخادم — أسماء بس، مفيش بايت صورة هنا */
  r := public.kt__role();
  if r = 'servant' then
    sid := public.kt__sid();
    g := public.kt__my_grades(sid);
    select coalesce(jsonb_agg(x.id order by x.id), '[]'::jsonb) into pids
      from public.kt_students x
     where not public.kt__is_test(x.id, x.data)
       and coalesce(x.data->>'photo', '') <> ''
       and ((x.data->>'grade') = any(g) or public.kt__round_has(x.id, sid));
    v := v || jsonb_build_object('photoIds', pids);
  end if;
  return v || jsonb_build_object('revs', public.kt__pull_revs());
end $fn$;

commit;
