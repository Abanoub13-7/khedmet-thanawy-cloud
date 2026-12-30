/* 0037 — the member page knows the month's meetings
 *
 * -- Date: 2026-12-30
 * -- Statement: one statement, no table, column, policy, index or row touched.
 *    public.kt_student_home(text) is replaced with an additive body: same payload as before
 *    plus one key, 'monthMeetings', the meetings of the current month and the next one as
 *    {id, date, cancelled} only. No member data, no attendance, no names, no tokens, no
 *    test- rows. Every existing key keeps its exact shape, so a client that does not know
 *    the new key behaves identically.
 * -- Verification: in the same transaction, before the replace, the payload for a valid
 *    token and the six data-table row counts are captured; after the replace nine
 *    assertions run (see below). Any failure raises and rolls everything back.
 * -- Revert: the pg_get_functiondef capture of public.kt_student_home(text) taken before
 *    applying, restored with CREATE OR REPLACE. No data to restore.
 */

begin;

-- capture before the replace: the payload for one token of every distinct grade, and the counts.
-- The tokens are read inside the transaction from kt_student_tokens, one per distinct grade; no
-- member token, id or name is written into this file.
-- The data has three grades (أولى/تانية/تالتة ثانوي); no member has an empty grade and no
-- member has zero attendance records (measured: 0 rows for both), so those two cases cannot be
-- captured. Every meeting carries an empty grade, so all three tokens resolve through the
-- empty-grade path in the next-meeting filter.
create temp table _pre on commit drop as
select g.token, public.kt_student_home(g.token) as p
  from (select distinct on (s.data->>'grade') tk.token, s.data->>'grade' as grade
          from public.kt_student_tokens tk
          join public.kt_students s on s.id = tk.student_id
         where tk.disabled is not true
         order by s.data->>'grade', tk.token) g;

create temp table _pre_counts on commit drop as
select (select count(*) from public.kt_students)   as n_students,
       (select count(*) from public.kt_meetings)   as n_meetings,
       (select count(*) from public.kt_attendance) as n_attendance,
       (select count(*) from public.kt_servants)   as n_servants,
       (select count(*) from public.kt_outreach)   as n_outreach,
       (select count(*) from public.kt_auditlog)   as n_auditlog;

CREATE OR REPLACE FUNCTION public.kt_student_home(p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v jsonb; sid text; g text; nx jsonb; mm jsonb;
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
  /* الجديد: اجتماعات الشهر الحالي والشهر اللي بعده — المعرّف والتاريخ وهل ملغي بس.
     مفيش أي بيانات مخدومين ولا حضور ولا أسماء ولا رموز، ومفيش سجلات اختبار. */
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', x.data->>'id',
           'date', x.data->>'date',
           'cancelled', (coalesce(x.data->>'status', '') = 'cancelled')) order by x.data->>'date', x.id), '[]'::jsonb)
    into mm
    from public.kt_meetings x
   where not public.kt__is_test(x.id, x.data)
     and coalesce(x.data->>'date', '') >= to_char(date_trunc('month', (now() at time zone 'Africa/Cairo')), 'YYYY-MM-DD')
     and coalesce(x.data->>'date', '') <  to_char(date_trunc('month', (now() at time zone 'Africa/Cairo')) + interval '2 month', 'YYYY-MM-DD')
     and (length(coalesce(x.data->>'grade', '')) = 0 or x.data->>'grade' = g);
  return v || jsonb_build_object('next', coalesce(nx, 'null'::jsonb), 'monthMeetings', mm);
end $function$;


-- ---------------------------------------------------------------- assertions
do $as$
declare
  pre jsonb; post jsonb; mm jsonb; bad jsonb; n int; ntok text; ord bigint;
  pre_n_students int; pre_n_meetings int; pre_n_attendance int; pre_n_servants int; pre_n_outreach int; pre_n_auditlog int;
begin
  select n_students, n_meetings, n_attendance, n_servants, n_outreach, n_auditlog
    into pre_n_students, pre_n_meetings, pre_n_attendance, pre_n_servants, pre_n_outreach, pre_n_auditlog
    from _pre_counts;
  select public.kt_student_home(token) into post from _pre limit 1;
  mm := post -> 'monthMeetings';

  -- A1 additive, across the grade space: every captured token must come back byte-identical
  -- once monthMeetings is dropped. This is what proves `next` was not quietly rewritten.
  -- The key is dropped from BOTH sides on purpose: on a database where 0037 already ran, the
  -- captured payload carries monthMeetings itself, and subtracting it from one side only makes
  -- the comparison fail on a file that changed nothing. Do not "simplify" the left side back.
  for ord, pre, ntok in select row_number() over (order by token), p, token from _pre loop
    if (public.kt_student_home(ntok) - 'monthMeetings') is distinct from (pre - 'monthMeetings') then
      raise exception 'A1 additive: the payload for the captured token of one grade changed outside the new key (ordinal %)', ord;
    end if;
  end loop;
  if (select count(*) from _pre) < 3 then
    raise exception 'A1 coverage: fewer than three grade tokens were captured';
  end if;

  -- A2 the new key is an array
  if jsonb_typeof(mm) is distinct from 'array' then
    raise exception 'A2 shape: monthMeetings is not an array';
  end if;

  -- A3 every element carries exactly id, date, cancelled and nothing else
  if exists (select 1 from jsonb_array_elements(mm) e where (select count(*) from jsonb_object_keys(e)) <> 3) then
    raise exception 'A3 keys: an element does not carry exactly id, date, cancelled';
  end if;
  if exists (select 1 from jsonb_array_elements(mm) e where e ?| array['name','token','studentId','status','attendance']) then
    raise exception 'A3 keys: an element carries a field that must not leave the server';
  end if;

  -- A4 every date is inside the current month or the next one
  if exists (select 1 from jsonb_array_elements(mm) e
              where (e->>'date') < to_char(date_trunc('month',(now() at time zone 'Africa/Cairo')),'YYYY-MM-DD')
                 or (e->>'date') >= to_char(date_trunc('month',(now() at time zone 'Africa/Cairo'))+interval '2 month','YYYY-MM-DD')) then
    raise exception 'A4 window: a date is outside the two-month window';
  end if;

  -- A5 no test rows
  if exists (select 1 from jsonb_array_elements(mm) e where (e->>'id') like 'test-%') then
    raise exception 'A5 test rows: a test- meeting reached the member payload';
  end if;

  -- A6 the cancelled flag matches the table
  if exists (select 1 from jsonb_array_elements(mm) e
              join public.kt_meetings x on x.id = e->>'id'
              where (e->>'cancelled')::boolean is distinct from (coalesce(x.data->>'status','') = 'cancelled')) then
    raise exception 'A6 cancelled: a flag disagrees with kt_meetings';
  end if;

  -- A7 an invalid token is still refused
  bad := public.kt_student_home('not-a-real-token-000000000');
  if bad is distinct from '{"error":"bad_token"}'::jsonb then
    raise exception 'A7 token: an invalid token no longer returns bad_token';
  end if;

  -- A8 the three grants are unchanged
  if not (has_function_privilege('anon','public.kt_student_home(text)','execute')
      and has_function_privilege('authenticated','public.kt_student_home(text)','execute')
      and has_function_privilege('service_role','public.kt_student_home(text)','execute')) then
    raise exception 'A8 grants: a grant was lost';
  end if;

  -- A9 no row counts moved
  select count(*) into n from public.kt_students;
  if n <> pre_n_students then raise exception 'A9 rows: kt_students moved'; end if;
  select count(*) into n from public.kt_meetings;
  if n <> pre_n_meetings then raise exception 'A9 rows: kt_meetings moved'; end if;
  select count(*) into n from public.kt_attendance;
  if n <> pre_n_attendance then raise exception 'A9 rows: kt_attendance moved'; end if;
  select count(*) into n from public.kt_servants;
  if n <> pre_n_servants then raise exception 'A9 rows: kt_servants moved'; end if;
  select count(*) into n from public.kt_outreach;
  if n <> pre_n_outreach then raise exception 'A9 rows: kt_outreach moved'; end if;
  select count(*) into n from public.kt_auditlog;
  if n <> pre_n_auditlog then raise exception 'A9 rows: kt_auditlog moved'; end if;

  raise notice 'ALL NINE ASSERTIONS PASS: monthMeetings = %', jsonb_array_length(mm);
end $as$;

commit;
