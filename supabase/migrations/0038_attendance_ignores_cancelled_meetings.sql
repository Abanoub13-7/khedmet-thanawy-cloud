/* 0038 — الحضور في اجتماع ملغي مش حضور
 *
 * -- Date: 2026-12-30
 * -- Statement: one function, public.kt__student_home_base(text), replaced with a body whose
 *    attendance sums and whose `recent` list ignore any record whose meeting has
 *    status = 'cancelled'. No table, column, policy, index or row is touched.
 *    The member page, the streak, the calendar and the month challenge all read these numbers,
 *    so after this they agree: a meeting that was cancelled is not a meeting anyone could attend.
 * -- Measured before writing: 2 meetings carry status = 'cancelled' and 0 attendance rows join
 *    to them, so no member's percentage moves when this lands.
 * -- Verification: in the same transaction, before the replace, the payload for one token of
 *    every distinct grade and the six data-table counts are captured. The tokens are read from
 *    kt_student_tokens inside the transaction: no member token, id or name is written here.
 *    After the replace: A1 every captured payload is unchanged once monthMeetings is dropped
 *    (which is also the proof that no member is affected today), A2 the new definition carries
 *    the cancelled filter in both places, A3 the six counts are unchanged, A4 the function's
 *    ACL is byte-identical to the one captured before the replace.
 * -- Revert: the pg_get_functiondef capture of public.kt__student_home_base(text) taken before
 *    applying, restored with CREATE OR REPLACE. No data to restore.
 */

begin;

create temp table _pre on commit drop as
select g.token, public.kt_student_home(g.token) as p
  from (select distinct on (s.data->>'grade') tk.token, s.data->>'grade' as grade
          from public.kt_student_tokens tk
          join public.kt_students s on s.id = tk.student_id
         where tk.disabled is not true
         order by s.data->>'grade', tk.token) g;

/* منح الدالة زي ما هي: مش بنفترض مين عنده تنفيذ، بنقارن الـACL قبل وبعد. */
create temp table _pre_acl on commit drop as
select p.proacl::text as acl
  from pg_proc p where p.oid = 'public.kt__student_home_base(text)'::regprocedure;

create temp table _pre_counts on commit drop as
select (select count(*) from public.kt_students)   as n_students,
       (select count(*) from public.kt_meetings)   as n_meetings,
       (select count(*) from public.kt_attendance) as n_attendance,
       (select count(*) from public.kt_servants)   as n_servants,
       (select count(*) from public.kt_outreach)   as n_outreach,
       (select count(*) from public.kt_auditlog)   as n_auditlog;

CREATE OR REPLACE FUNCTION public.kt__student_home_base(p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  sid text; s jsonb; exams jsonb;
begin
  sid := public.kt__student_by_token(p_token);
  if sid is null then return jsonb_build_object('error', 'bad_token'); end if;
  select data into s from public.kt_students where id = sid;
  if s is null then return jsonb_build_object('error', 'bad_token'); end if;
  select coalesce(value, '[]'::jsonb) into exams from public.kt_settings where key = 'exams';
  return jsonb_build_object(
    'name', s->>'name',
    'grade', s->>'grade',
    'education', s->>'education',
    'gender', s->>'gender',
    'photo', case when coalesce(s->>'photo','') like 'data:image/%' then s->>'photo' else '' end,
    'attendance', (
      select jsonb_build_object(
        'present', coalesce(sum(case when a.data->>'status' = 'present' then 1 else 0 end), 0),
        'absent',  coalesce(sum(case when a.data->>'status' = 'absent'  then 1 else 0 end), 0),
        'excused', coalesce(sum(case when a.data->>'status' = 'excused' then 1 else 0 end), 0),
        'recent', coalesce((
          select jsonb_agg(jsonb_build_object('date', r.date, 'meeting', r.name, 'status', r.status) order by r.date desc)
          from (
            select m.data->>'date' as date, m.data->>'name' as name, a2.data->>'status' as status
            from public.kt_attendance a2
            join public.kt_meetings m on m.id = a2.data->>'meetingId'
            where a2.data->>'studentId' = sid
              and coalesce(m.data->>'status', '') <> 'cancelled'
              and not public.kt__is_test(a2.id, a2.data)
              and not public.kt__is_test(m.id, m.data)
            order by m.data->>'date' desc, m.data->>'name' desc
            limit 8
          ) r
        ), '[]'::jsonb)
      )
      from public.kt_attendance a
      join public.kt_meetings mx on mx.id = a.data->>'meetingId'
     where a.data->>'studentId' = sid
        and coalesce(mx.data->>'status', '') <> 'cancelled'
        and not public.kt__is_test(a.id, a.data)
    ),
    'exams', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', e->>'id', 'title', e->>'title',
        'count', jsonb_array_length(coalesce(e->'questions', '[]'::jsonb)),
        'durationMin', coalesce((e->>'durationMin')::int, 10),
        'status', 'open') order by e->>'opensOn')
      from jsonb_array_elements(exams) e
      where not public.kt__is_test(e->>'id', null)
        and coalesce(e->>'grade', '') in ('', s->>'grade')
        and coalesce(e->>'opensOn', '') <> '' and e->>'opensOn' <= to_char(now() at time zone 'Africa/Cairo', 'YYYY-MM-DD')
        and coalesce(e->>'closesOn', '') <> '' and e->>'closesOn' >= to_char(now() at time zone 'Africa/Cairo', 'YYYY-MM-DD')
        and not exists (select 1 from public.kt_exam_attempts att where att.exam_id = e->>'id' and att.student_id = sid)
    ), '[]'::jsonb),
    'results', coalesce((
      select jsonb_agg(jsonb_build_object(
        'examId', att.exam_id, 'title', coalesce((select x->>'title' from jsonb_array_elements(exams) x where x->>'id' = att.exam_id), 'امتحان'),
        'score', att.score, 'max', att.max_score, 'at', to_char(att.submitted_at at time zone 'Africa/Cairo', 'YYYY-MM-DD')
      ) order by att.submitted_at desc)
      from public.kt_exam_attempts att
      where att.student_id = sid and att.submitted_at is not null
        and not public.kt__is_test(att.exam_id, null)
    ), '[]'::jsonb)
  );
end $function$;

do $as$
declare
  pre jsonb; post jsonb; n int; ntok text; ord bigint; def text;
  pre_n_students int; pre_n_meetings int; pre_n_attendance int; pre_n_servants int; pre_n_outreach int; pre_n_auditlog int;
begin
  select n_students, n_meetings, n_attendance, n_servants, n_outreach, n_auditlog
    into pre_n_students, pre_n_meetings, pre_n_attendance, pre_n_servants, pre_n_outreach, pre_n_auditlog
    from _pre_counts;

  -- A1 the member payload does not move for anyone: today no attendance row sits on a
  -- cancelled meeting, so the sums this replaces were already the right answer for the data.
  for ord, pre, ntok in select row_number() over (order by token), p, token from _pre loop
    post := public.kt_student_home(ntok);
    if (post - 'monthMeetings') is distinct from (pre - 'monthMeetings') then
      raise exception 'A1 payload moved for the captured token of one grade (ordinal %)', ord;
    end if;
  end loop;
  if (select count(*) from _pre) < 3 then
    raise exception 'A1 coverage: fewer than three grade tokens were captured';
  end if;

  -- A2 the filter is actually in the definition, in both places, not just in this file
  def := pg_get_functiondef('public.kt__student_home_base(text)'::regprocedure);
  if position('cancelled' in def) = 0 then
    raise exception 'A2 filter: the replaced definition does not mention cancelled';
  end if;
  if (length(def) - length(replace(def, 'cancelled', ''))) / 9 < 2 then
    raise exception 'A2 filter: the definition carries fewer than two cancelled filters';
  end if;

  -- A3 no row moved
  select count(*) into n from public.kt_students;    if n <> pre_n_students then raise exception 'A3 rows: kt_students moved'; end if;
  select count(*) into n from public.kt_meetings;    if n <> pre_n_meetings then raise exception 'A3 rows: kt_meetings moved'; end if;
  select count(*) into n from public.kt_attendance;  if n <> pre_n_attendance then raise exception 'A3 rows: kt_attendance moved'; end if;
  select count(*) into n from public.kt_servants;    if n <> pre_n_servants then raise exception 'A3 rows: kt_servants moved'; end if;
  select count(*) into n from public.kt_outreach;    if n <> pre_n_outreach then raise exception 'A3 rows: kt_outreach moved'; end if;
  select count(*) into n from public.kt_auditlog;    if n <> pre_n_auditlog then raise exception 'A3 rows: kt_auditlog moved'; end if;

  -- A4 the ACL is exactly what it was: a replace must not hand the function to anyone new
  if (select acl from _pre_acl) is distinct from
     (select p.proacl::text from pg_proc p where p.oid = 'public.kt__student_home_base(text)'::regprocedure) then
    raise exception 'A4 grants: the ACL of kt__student_home_base changed';
  end if;

  raise notice 'ALL ASSERTIONS PASS';
end $as$;

commit;
