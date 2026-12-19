-- ============================================================================
-- Migration 0003 — test-lab marker enforced by trigger + read-function audit
-- Date: 2026-12-19 (recorded in INVARIANTS §5 BEFORE applying)
-- Statement: kt__test_marker_guard() BEFORE INSERT/UPDATE/DELETE trigger on
--   the six data tables (servants/students/meetings/attendance/auditlog/
--   outreach; KV excluded) keyed on session role: test_admin only fully
--   marked rows (test- id AND data._test=true), admin/servant only
--   unmarked, unknown role fail-closed, auth.uid() null (internal/server)
--   unrestricted. Plus read-audit fixes: exam results/answers/reset,
--   exam review/active, student home, actor name, admin list exclude or
--   refuse marked rows (table in docs/STAGING.md). 8 functions replaced,
--   1 new, 6 triggers; no data change.
-- Verification: BEGIN...ROLLBACK simulation (migration inside the txn,
--   synthetic rows + role profiles) before and after applying: direct
--   cross-side writes refused on every data table, same-side/internal/
--   srv-audit/finalize/stage-commit pass, clear restricted both ways,
--   marked exclusions; re-export schema.sql, drift SCHEMA OK.
-- Revert: forward migration dropping the 6 triggers + guard and restoring
--   the 8 functions from schema.sql at main 6268652. Not recommended.
-- ============================================================================

-- kt__test_marker_guard(): session-role marker enforcement on data tables.
-- kt__apply already binds its ops to the caller's side; this trigger is the
-- floor under EVERY write path (direct table writes, other SECURITY
-- DEFINER functions, future RPCs) so the marker cannot be skipped by
-- going around kt__apply. KV tables are deliberately not guarded here:
-- their isolation is the test: key prefix, enforced in kt__apply/kt_pull.
CREATE OR REPLACE FUNCTION public.kt__test_marker_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  r text;
begin
  -- internal/server writes (service_role, postgres, dashboard SQL):
  -- no session, no restriction — same bypass as kt__protect_student_fields.
  -- Server audit rows (srv-*/test-srv-*) are written inside kt__apply under
  -- the caller's session and already carry the caller's side marker.
  if auth.uid() is null then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  r := public.kt__role();
  if r = 'test_admin' then
    if tg_op in ('UPDATE', 'DELETE')
       and not (starts_with(old.id, 'test-')
                and coalesce(old.data -> '_test' = 'true'::jsonb, false)) then
      raise exception 'حساب الاختبار ما يقدرش يلمس سجل حقيقي';
    end if;
    if tg_op in ('INSERT', 'UPDATE')
       and not (starts_with(new.id, 'test-')
                and coalesce(new.data -> '_test' = 'true'::jsonb, false)) then
      raise exception 'سجلات الاختبار لازم id يبدأ بـ test- وdata._test=true';
    end if;
  elsif r in ('admin', 'servant') then
    if tg_op in ('UPDATE', 'DELETE') and public.kt__is_test(old.id, old.data) then
      raise exception 'سجلات الاختبار مش متاحة للحساب ده';
    end if;
    if tg_op in ('INSERT', 'UPDATE') and public.kt__is_test(new.id, new.data) then
      raise exception 'سجلات الاختبار مش متاحة للحساب ده';
    end if;
  else
    raise exception 'دور غير معروف';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $function$;
revoke execute on function public.kt__test_marker_guard() from public;
grant execute on function public.kt__test_marker_guard() to service_role;

drop trigger if exists kt_test_marker_guard on public.kt_servants;
CREATE TRIGGER kt_test_marker_guard BEFORE INSERT OR DELETE OR UPDATE ON public.kt_servants FOR EACH ROW EXECUTE FUNCTION kt__test_marker_guard();
drop trigger if exists kt_test_marker_guard on public.kt_students;
CREATE TRIGGER kt_test_marker_guard BEFORE INSERT OR DELETE OR UPDATE ON public.kt_students FOR EACH ROW EXECUTE FUNCTION kt__test_marker_guard();
drop trigger if exists kt_test_marker_guard on public.kt_meetings;
CREATE TRIGGER kt_test_marker_guard BEFORE INSERT OR DELETE OR UPDATE ON public.kt_meetings FOR EACH ROW EXECUTE FUNCTION kt__test_marker_guard();
drop trigger if exists kt_test_marker_guard on public.kt_attendance;
CREATE TRIGGER kt_test_marker_guard BEFORE INSERT OR DELETE OR UPDATE ON public.kt_attendance FOR EACH ROW EXECUTE FUNCTION kt__test_marker_guard();
drop trigger if exists kt_test_marker_guard on public.kt_auditlog;
CREATE TRIGGER kt_test_marker_guard BEFORE INSERT OR DELETE OR UPDATE ON public.kt_auditlog FOR EACH ROW EXECUTE FUNCTION kt__test_marker_guard();
drop trigger if exists kt_test_marker_guard on public.kt_outreach;
CREATE TRIGGER kt_test_marker_guard BEFORE INSERT OR DELETE OR UPDATE ON public.kt_outreach FOR EACH ROW EXECUTE FUNCTION kt__test_marker_guard();

-- kt__actor_name()
CREATE OR REPLACE FUNCTION public.kt__actor_name()
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(nullif((select s.data->>'name' from public.kt_servants s
                            where s.id = p.servant_id
                              and public.kt__is_test(s.id, s.data) = (p.role = 'test_admin')), ''),
                  nullif(p.display_name,''), p.email)
  from public.kt_profiles p where p.user_id = auth.uid() and p.active
$function$;
revoke execute on function public.kt__actor_name() from public;
grant execute on function public.kt__actor_name() to service_role;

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

-- kt_exam_active(p_token text)
CREATE OR REPLACE FUNCTION public.kt_exam_active(p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_sid text; v_exams jsonb;
begin
  v_sid := public.kt__student_by_token(p_token);
  if v_sid is null then return jsonb_build_object('error', 'bad_token'); end if;
  perform public.kt__finalize_expired(null, v_sid);
  select coalesce(value, '[]'::jsonb) into v_exams from public.kt_settings where key = 'exams';
  return jsonb_build_object('active', coalesce((
    select jsonb_agg(jsonb_build_object(
      'examId', a.exam_id, 'title', coalesce(x->>'title', 'امتحان'),
      'secondsLeft', greatest(0, floor(extract(epoch from (a.started_at + make_interval(mins => greatest(1, coalesce((x->>'durationMin')::int, 10))) - now())))::int)))
    from public.kt_exam_attempts a
    join lateral (select e as x from jsonb_array_elements(v_exams) e where e->>'id' = a.exam_id limit 1) j on true
    where a.student_id = v_sid and a.submitted_at is null
      and not public.kt__is_test(a.exam_id, null)
      and now() <= a.started_at + make_interval(mins => greatest(1, coalesce((x->>'durationMin')::int, 10)))
  ), '[]'::jsonb));
end $function$;
revoke execute on function public.kt_exam_active(p_token text) from public;
grant execute on function public.kt_exam_active(p_token text) to anon;
grant execute on function public.kt_exam_active(p_token text) to authenticated;
grant execute on function public.kt_exam_active(p_token text) to service_role;

-- kt_exam_answers(p_attempt_id uuid)
CREATE OR REPLACE FUNCTION public.kt_exam_answers(p_attempt_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_att record; v_exams jsonb; v_e jsonb;
begin
  if auth.uid() is null or public.kt__role() is distinct from 'admin' then raise exception 'أمين الخدمة بس'; end if;
  select * into v_att from public.kt_exam_attempts a where a.id = p_attempt_id;
  if v_att is null or public.kt__is_test(v_att.student_id, null)
     or public.kt__is_test(v_att.exam_id, null)
     or exists (select 1 from public.kt_students s where s.id = v_att.student_id
                 and public.kt__is_test(s.id, s.data)) then
    raise exception 'not_found';
  end if;
  perform public.kt__finalize_expired(v_att.exam_id, v_att.student_id);
  select * into v_att from public.kt_exam_attempts a where a.id = p_attempt_id;
  select coalesce(value, '[]'::jsonb) into v_exams from public.kt_settings where key = 'exams';
  select x into v_e from jsonb_array_elements(v_exams) x where x->>'id' = v_att.exam_id;
  return jsonb_build_object(
    'studentName', coalesce((select s.data->>'name' from public.kt_students s where s.id = v_att.student_id), 'محذوف'),
    'examTitle', coalesce(v_e->>'title', 'امتحان'),
    'score', v_att.score, 'max', v_att.max_score, 'auto', v_att.auto_submitted,
    'startedAt', v_att.started_at, 'submittedAt', v_att.submitted_at,
    'answers', coalesce(v_att.answers, '{}'::jsonb),
    'questions', coalesce(v_e->'questions', '[]'::jsonb)
  );
end $function$;
revoke execute on function public.kt_exam_answers(p_attempt_id uuid) from public;
grant execute on function public.kt_exam_answers(p_attempt_id uuid) to authenticated;
grant execute on function public.kt_exam_answers(p_attempt_id uuid) to service_role;

-- kt_exam_reset(p_attempt_id uuid)
CREATE OR REPLACE FUNCTION public.kt_exam_reset(p_attempt_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if auth.uid() is null or public.kt__role() is distinct from 'admin' then raise exception 'أمين الخدمة بس'; end if;
  delete from public.kt_exam_attempts a where a.id = p_attempt_id
    and not public.kt__is_test(a.student_id, null)
    and not public.kt__is_test(a.exam_id, null)
    and not exists (select 1 from public.kt_students s where s.id = a.student_id
                     and public.kt__is_test(s.id, s.data));
end $function$;
revoke execute on function public.kt_exam_reset(p_attempt_id uuid) from public;
grant execute on function public.kt_exam_reset(p_attempt_id uuid) to authenticated;
grant execute on function public.kt_exam_reset(p_attempt_id uuid) to service_role;

-- kt_exam_results(p_exam_id text)
CREATE OR REPLACE FUNCTION public.kt_exam_results(p_exam_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_dur int;
begin
  if auth.uid() is null or public.kt__role() is distinct from 'admin' then raise exception 'أمين الخدمة بس'; end if;
  select greatest(1, coalesce((x->>'durationMin')::int, 10)) into v_dur
    from public.kt_settings s, jsonb_array_elements(coalesce(s.value, '[]'::jsonb)) x
   where s.key = 'exams' and x->>'id' = p_exam_id;
  v_dur := coalesce(v_dur, 10);
  perform public.kt__finalize_expired(p_exam_id, null);
  return jsonb_build_object(
    'attempts', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', a.id, 'studentId', a.student_id,
        'name', coalesce(s.data->>'name', 'محذوف'),
        'grade', coalesce(s.data->>'grade', ''),
        'startedAt', a.started_at, 'submittedAt', a.submitted_at,
        'score', a.score, 'max', a.max_score, 'auto', a.auto_submitted,
        'legacy', (a.submitted_at is null and not a.tracked and now() > a.started_at + make_interval(mins => v_dur) + interval '90 seconds'),
        'leaves', case when jsonb_typeof(a.answers->'_meta'->'leaves') = 'array' then jsonb_array_length(a.answers->'_meta'->'leaves') else null end
      ) order by a.submitted_at desc nulls last, a.started_at desc)
      from public.kt_exam_attempts a
      left join public.kt_students s on s.id = a.student_id
      where a.exam_id = p_exam_id
        and not public.kt__is_test(a.student_id, null)
        and not public.kt__is_test(a.exam_id, null)
        and (s.id is null or not public.kt__is_test(s.id, s.data))
    ), '[]'::jsonb)
  );
end $function$;
revoke execute on function public.kt_exam_results(p_exam_id text) from public;
grant execute on function public.kt_exam_results(p_exam_id text) to authenticated;
grant execute on function public.kt_exam_results(p_exam_id text) to service_role;

-- kt_exam_review(p_token text, p_exam_id text)
CREATE OR REPLACE FUNCTION public.kt_exam_review(p_token text, p_exam_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_sid text; v_att record; v_exams jsonb; v_e jsonb; v_today text; v_released boolean; v_close text; v_dur int; v_pending boolean := false;
begin
  v_sid := public.kt__student_by_token(p_token);
  if v_sid is null then return jsonb_build_object('error', 'bad_token'); end if;
  perform public.kt__finalize_expired(p_exam_id, v_sid);
  select * into v_att from public.kt_exam_attempts a where a.student_id = v_sid and a.exam_id = p_exam_id and a.submitted_at is not null;
  if not found then raise exception 'not_found'; end if;
  select coalesce(value, '[]'::jsonb) into v_exams from public.kt_settings where key = 'exams';
  select x into v_e from jsonb_array_elements(v_exams) x where x->>'id' = p_exam_id;
  if v_e is null then raise exception 'not_found'; end if;
  v_today := to_char(now() at time zone 'Africa/Cairo', 'YYYY-MM-DD');
  v_close := coalesce(v_e->>'closesOn', '');
  v_released := v_close <> '' and v_close < v_today;
  -- مفتاح الإجابات ما يتفتحش طول ما أي طالب لسه ممكن يحل: محاولة شغّالة (ما اتسلّمتش) ووقتها + 90 ثانية السماحية لسه ما خلصش،
  -- حتى لو اليوم عدّى يوم القفل (اللي بدأ آخر يوم وبيكمل بعد منتصف الليل).
  if v_released then
    v_dur := greatest(1, coalesce((v_e->>'durationMin')::int, 10));
    if exists (select 1 from public.kt_exam_attempts a2 where a2.exam_id = p_exam_id and a2.submitted_at is null
                 and not public.kt__is_test(a2.student_id, null)
                 and now() <= a2.started_at + make_interval(mins => v_dur) + interval '90 seconds') then
      v_released := false; v_pending := true;
    end if;
  end if;
  if not v_released then
    return jsonb_build_object('released', false, 'releaseOn', v_close, 'stillRunning', coalesce(v_pending, false), 'title', v_e->>'title',
      'score', v_att.score, 'max', v_att.max_score, 'auto', v_att.auto_submitted);
  end if;
  return jsonb_build_object('released', true, 'title', v_e->>'title',
    'score', v_att.score, 'max', v_att.max_score, 'auto', v_att.auto_submitted,
    'answers', coalesce((select jsonb_object_agg(k, v) from jsonb_each(coalesce(v_att.answers, '{}'::jsonb)) t(k, v) where k ~ '^[0-9]{1,3}$'), '{}'::jsonb),
    'questions', (
      select coalesce(jsonb_agg(jsonb_build_object('text', q->>'text', 'type', coalesce(q->>'type','mcq'),
               'options', coalesce(q->'options','[]'::jsonb), 'correct', (q->>'correct')::int)), '[]'::jsonb)
      from jsonb_array_elements(coalesce(v_e->'questions','[]'::jsonb)) q));
end $function$;
revoke execute on function public.kt_exam_review(p_token text, p_exam_id text) from public;
grant execute on function public.kt_exam_review(p_token text, p_exam_id text) to anon;
grant execute on function public.kt_exam_review(p_token text, p_exam_id text) to authenticated;
grant execute on function public.kt_exam_review(p_token text, p_exam_id text) to service_role;

-- kt_student_home(p_token text)
CREATE OR REPLACE FUNCTION public.kt_student_home(p_token text)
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
              and not public.kt__is_test(a2.id, a2.data)
              and not public.kt__is_test(m.id, m.data)
            order by m.data->>'date' desc, m.data->>'name' desc
            limit 8
          ) r
        ), '[]'::jsonb)
      )
      from public.kt_attendance a where a.data->>'studentId' = sid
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
revoke execute on function public.kt_student_home(p_token text) from public;
grant execute on function public.kt_student_home(p_token text) to anon;
grant execute on function public.kt_student_home(p_token text) to authenticated;
grant execute on function public.kt_student_home(p_token text) to service_role;
