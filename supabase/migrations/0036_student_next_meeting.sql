/* 0036 — the member page knows when the next meeting is
 *
 * -- Date: 2026-12-29
 * -- Statement: three statements, no table, column, policy, index or row touched. (1)
 *    public.kt_student_home(text) is renamed to public.kt__student_home_base(text), body
 *    untouched, so the surgery stays in one place (0034's shape). (2) public.kt_student_home()
 *    becomes a wrapper: base || {'next': the earliest meeting at or after today, not cancelled
 *    and not completed, that this member's grade can attend (an empty grade means everyone),
 *    as {id, date, name, startTime}, or null}. Every existing key stays byte-identical. (3)
 *    grants: the wrapper keeps anon, authenticated and service_role; the base is revoked from
 *    public, anon and authenticated and granted to service_role only, because it takes a token
 *    and must not become a second door.
 * -- Verification: for a valid token the payload is the pre-apply capture plus 'next'; 'next' is
 *    the earliest qualifying meeting for that member's grade; null when there is none; an
 *    invalid token still returns {'error':'bad_token'}; the base is not executable by anon or
 *    authenticated and is by service_role; row counts unchanged; drift gate SCHEMA OK after
 *    re-exporting supabase/schema.sql. Any failed assertion stops the apply.
 * -- Revert: drop function public.kt_student_home(text); alter function
 *    public.kt__student_home_base(text) rename to kt_student_home; restore the three grants from
 *    the pg_get_functiondef capture taken before applying.
 */

begin;

alter function public.kt_student_home(text) rename to kt__student_home_base;
revoke execute on function public.kt__student_home_base(text) from public;
revoke execute on function public.kt__student_home_base(text) from anon;
revoke execute on function public.kt__student_home_base(text) from authenticated;
grant execute on function public.kt__student_home_base(text) to service_role;

create or replace function public.kt_student_home(p_token text) returns jsonb
language plpgsql security definer set search_path to 'public' as $fn$
declare
  v jsonb; sid text; g text; nx jsonb;
begin
  v := public.kt__student_home_base(p_token);
  if v is null or v ? 'error' then return v; end if;
  /* الاجتماع الجاي للمخدوم ده: أقرب اجتماع لسه جاي، مش ملغي، ومش سجل قديم (legacy_review أو
     legacy_approved دي سجلات ماضية بتتحسب للانتظام ومش اجتماعات جاية)، وفصله إما فصله هو أو
     اجتماع لكل الفصول (grade فاضي). واجتماع النهارده اللي وقته عدى مش «جاي» — إلا لو مفيش وقت
     مسجل ليه، فمفيش حاجة نقيس عليها ومنستبعدوش. التاريخ نص YYYY-MM-DD فالمقارنة النصية هي
     المقارنة، والوقت نص HH:MM فالمقارنة النصية برضه هي المقارنة. */
  sid := public.kt__student_by_token(p_token);
  select s.data->>'grade' into g from public.kt_students s where s.id = sid;
  select to_jsonb(m) into nx from (
    select x.data->>'id' as id, x.data->>'date' as date, x.data->>'name' as name,
           coalesce(x.data->>'startTime', '') as "startTime"
      from public.kt_meetings x
     where not public.kt__is_test(x.id, x.data)
       and coalesce(x.data->>'status', '') <> 'cancelled'
       and coalesce(x.data->>'lifecycle', '') not in ('completed', 'legacy_review', 'legacy_approved')
       and (
         coalesce(x.data->>'date', '') > to_char(now() at time zone 'Africa/Cairo', 'YYYY-MM-DD')
         or (coalesce(x.data->>'date', '') = to_char(now() at time zone 'Africa/Cairo', 'YYYY-MM-DD')
             and (coalesce(x.data->>'startTime', '') = ''
                  or coalesce(x.data->>'startTime', '') >= to_char(now() at time zone 'Africa/Cairo', 'HH24:MI')))
       )
       and (coalesce(x.data->>'grade', '') = '' or x.data->>'grade' = g)
     order by x.data->>'date', coalesce(x.data->>'startTime', ''), x.id
     limit 1
  ) m;
  return v || jsonb_build_object('next', coalesce(nx, 'null'::jsonb));
end $fn$;
revoke execute on function public.kt_student_home(text) from public;
grant execute on function public.kt_student_home(text) to anon;
grant execute on function public.kt_student_home(text) to authenticated;
grant execute on function public.kt_student_home(text) to service_role;

commit;
