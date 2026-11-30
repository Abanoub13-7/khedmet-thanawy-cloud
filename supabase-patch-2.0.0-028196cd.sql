-- باتش 2.0.0: كارنيه المخدوم بالرمز السري + صفحة الطالب + الامتحانات أونلاين بتصحيح تلقائي
-- ======================================================================================================
-- شغّل الملف ده مرة واحدة في SQL Editor. آمن لو اتكرر تشغيله. مفيش أمر DELETE/UPDATE من غير WHERE.
-- قبله لازم يكون متشغّل supabase-setup.sql وباتش 1.1.0 (الأدوار) — ده بيكمّلهم، مش بيغيّرهم.
--
-- الباتش بيعمل:
--   1) جدول kt_student_tokens: رمز سري طويل (128 بت) لكل طالب، هو اللي بيتطبع على الكارنيه جوه لينك
--      student.html#t=<الرمز>. الرمز منفصل عن الرقم الداخلي ومستحيل عمليًا يتخمّن.
--   2) صفحة الطالب العامة بتكلم دالة kt_student_home بس (للدور anon): بترجع بيانات صاحب الرمز بس
--      (اسمه وحضوره ونتايجه والامتحانات المفتوحة لصفه). مفيش أي وصول مباشر للجداول لـ anon.
--   3) الامتحانات: التعريف (أسئلة + إجابات) بيتخزن في settings.exams — والخدام مش بيقروا الإعدادات أصلًا
--      (kt_pull بترجعها فاضية لغير أمين الخدمة)، فالإجابات الصح مش بتوصل لأي جهاز غير جهاز أمين الخدمة.
--   4) المحاولات في kt_exam_attempts: محاولة واحدة بس لكل طالب في كل امتحان (قيد فريد). البداية والتسليم
--      والتصحيح كلهم على السيرفر وبساعة السيرفر، فالطالب ميقدرش يمدد الوقت ولا يعيد ولا يشوف الإجابات.
--   5) حماية من التخمين: عدّاد محاولات فاشلة عام، وبعد 40 محاولة غلط في الدقيقة الدالة بتوقف مؤقتًا.
--      مع رموز 128 بت، التخمين أصلًا محتاج مليارات السنين — العدّاد زيادة أمان بس.
--      ملحوظة تقنية: عند الرمز الغلط الدالة بتسجّل المحاولة وترجّع NULL (والدوال اللي بتناديها بترجّع
--      {"error":"bad_token"}) من غير ما ترمي exception — لأن أي exception بيعمل rollback للـ INSERT
--      والعداد كان هيفضل فاضي. الاستثناء الوحيد الباقي هو busy (مفيش كتابة قبله).
--   6) أمين الخدمة: دوال kt_exam_results / kt_exam_answers / kt_exam_reset (admin بس).
-- ======================================================================================================

-- ============ 1) الجداول ============
create table if not exists public.kt_student_tokens (
  student_id   text primary key,
  token        text not null unique,
  disabled     boolean not null default false,
  created_at   timestamptz not null default now(),
  last_used_at timestamptz
);

-- عدّاد محاولات التخمين الفاشلة (عام، مش مرتبط بشخص)
create table if not exists public.kt_token_failures (
  at timestamptz not null default now()
);

-- محاولات الامتحانات: محاولة واحدة لكل طالب في كل امتحان
create table if not exists public.kt_exam_attempts (
  id          uuid primary key default gen_random_uuid(),
  student_id  text not null,
  exam_id     text not null,
  started_at  timestamptz not null default now(),
  submitted_at timestamptz,
  answers     jsonb,
  score       numeric,
  max_score   numeric
);
create unique index if not exists kt_exam_attempts_student_exam on public.kt_exam_attempts (student_id, exam_id);
create index if not exists kt_exam_attempts_exam_idx on public.kt_exam_attempts (exam_id);

alter table public.kt_student_tokens enable row level security;
alter table public.kt_token_failures enable row level security;
alter table public.kt_exam_attempts enable row level security;
-- قصدًا مفيش أي policies: مفيش قراءة ولا كتابة مباشرة لأي دور (ولا authenticated). كل الوصول من الدوال اللي تحت.

-- ============ 2) تسجيل الرموز (أي حساب له profile؛ الرموز أصلًا ظاهرة للخدام في سجل الطالب للطباعة) ============
create or replace function public.kt_register_tokens(p_items jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare
  it jsonb; n int := 0;
begin
  if auth.uid() is null or public.kt__role() is null then raise exception 'مش مسموح'; end if;
  for it in select * from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) loop
    if (it->>'id') is null or (it->>'t') is null or (it->>'t') !~ '^[A-Za-z0-9_\-]{16,80}$' then continue; end if;
    if not exists (select 1 from public.kt_students s where s.id = it->>'id') then continue; end if;
    insert into public.kt_student_tokens (student_id, token) values (it->>'id', it->>'t')
      on conflict (student_id) do update set token = excluded.token, disabled = false;
    n := n + 1;
  end loop;
  return n;
end $$;

-- ============ 3) دوال صفحة الطالب (anon) ============

-- فحص الرمز + خنق التخمين. بترجع student_id، أو NULL لو الرمز غلط (والدوال اللي بتناديها بترجّع
-- {"error":"bad_token"})، أو ترمي busy لو في ضغط تخمين. ممنوع ترمي exception عند الرمز الغلط:
-- الـ exception بيعمل rollback فيمسح تسجيل المحاولة الفاشلة من العدّاد.
create or replace function public.kt__student_by_token(p_token text) returns text
language plpgsql security definer set search_path = public as $$
declare
  sid text; fails int;
begin
  if p_token is null or p_token !~ '^[A-Za-z0-9_\-]{16,80}$' then
    insert into public.kt_token_failures (at) values (now());
    return null;
  end if;
  select count(*) into fails from public.kt_token_failures f where f.at > now() - interval '1 minute';
  if fails > 40 then raise exception 'busy'; end if;
  select t.student_id into sid from public.kt_student_tokens t where t.token = p_token and not t.disabled;
  if sid is null then
    insert into public.kt_token_failures (at) values (now());
    delete from public.kt_token_failures where at < now() - interval '1 day';
    perform pg_sleep(0.4);
    return null;
  end if;
  update public.kt_student_tokens t set last_used_at = now() where t.student_id = sid;
  return sid;
end $$;

-- الصفحة الرئيسية: الاسم + الحضور + النتايج + الامتحانات المفتوحة لصفّه (بياناته هو بس)
create or replace function public.kt_student_home(p_token text) returns jsonb
language plpgsql security definer set search_path = public as $$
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
            order by m.data->>'date' desc, m.data->>'name' desc
            limit 8
          ) r
        ), '[]'::jsonb)
      )
      from public.kt_attendance a where a.data->>'studentId' = sid
    ),
    'exams', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', e->>'id', 'title', e->>'title',
        'count', jsonb_array_length(coalesce(e->'questions', '[]'::jsonb)),
        'durationMin', coalesce((e->>'durationMin')::int, 10),
        'status', 'open') order by e->>'opensOn')
      from jsonb_array_elements(exams) e
      where coalesce(e->>'grade', '') in ('', s->>'grade')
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
    ), '[]'::jsonb)
  );
end $$;

-- بدء امتحان: بينشئ المحاولة على السيرفر ويرجع الأسئلة من غير الإجابات
create or replace function public.kt_exam_start(p_token text, p_exam_id text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  sid text; s jsonb; exams jsonb; e jsonb; att_id uuid; dur int; today text;
begin
  sid := public.kt__student_by_token(p_token);
  if sid is null then return jsonb_build_object('error', 'bad_token'); end if;
  select data into s from public.kt_students where id = sid;
  select coalesce(value, '[]'::jsonb) into exams from public.kt_settings where key = 'exams';
  select x into e from jsonb_array_elements(exams) x where x->>'id' = p_exam_id;
  if e is null then raise exception 'not_found'; end if;
  today := to_char(now() at time zone 'Africa/Cairo', 'YYYY-MM-DD');
  if coalesce(e->>'grade','') not in ('', coalesce(s->>'grade',''))
     or coalesce(e->>'opensOn','') = '' or e->>'opensOn' > today
     or coalesce(e->>'closesOn','') = '' or e->>'closesOn' < today then
    raise exception 'exam_closed';
  end if;
  dur := greatest(1, coalesce((e->>'durationMin')::int, 10));
  insert into public.kt_exam_attempts (student_id, exam_id) values (sid, p_exam_id)
    on conflict (student_id, exam_id) do nothing
    returning id into att_id;
  if att_id is null then raise exception 'attempt_used'; end if;
  return jsonb_build_object(
    'attemptId', att_id,
    'title', e->>'title',
    'durationMin', dur,
    'secondsLeft', dur * 60,
    'questions', (
      select jsonb_agg(jsonb_build_object('text', q->>'text', 'type', coalesce(q->>'type','mcq'), 'options', coalesce(q->'options','[]'::jsonb)))
      from jsonb_array_elements(coalesce(e->'questions','[]'::jsonb)) q
    )
  );
end $$;

-- تسليم وتصحيح على السيرفر (بساعة السيرفر، سماحية 90 ثانية)
create or replace function public.kt_exam_submit(p_token text, p_attempt_id uuid, p_answers jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  sid text; att record; exams jsonb; e jsonb; dur int;
  i int; q jsonb; qs jsonb; score int := 0; mx int;
begin
  sid := public.kt__student_by_token(p_token);
  if sid is null then return jsonb_build_object('error', 'bad_token'); end if;
  select * into att from public.kt_exam_attempts a where a.id = p_attempt_id and a.student_id = sid;
  if att is null then raise exception 'not_found'; end if;
  if att.submitted_at is not null then raise exception 'attempt_used'; end if;
  select coalesce(value, '[]'::jsonb) into exams from public.kt_settings where key = 'exams';
  select x into e from jsonb_array_elements(exams) x where x->>'id' = att.exam_id;
  if e is null then raise exception 'not_found'; end if;
  dur := greatest(1, coalesce((e->>'durationMin')::int, 10));
  if now() > att.started_at + make_interval(mins => dur) + interval '90 seconds' then
    raise exception 'late';
  end if;
  qs := coalesce(e->'questions', '[]'::jsonb);
  mx := jsonb_array_length(qs);
  for i in 0 .. greatest(mx - 1, 0) loop
    q := qs -> i;
    if q is null then continue; end if;
    if (p_answers ->> i::text) is not null and (p_answers ->> i::text) ~ '^[0-9]+$'
       and (p_answers ->> i::text)::int = coalesce((q->>'correct')::int, -1) then
      score := score + 1;
    end if;
  end loop;
  update public.kt_exam_attempts a
     set submitted_at = now(), answers = coalesce(p_answers, '{}'::jsonb), score = score, max_score = mx
   where a.id = att.id;
  return jsonb_build_object('score', score, 'max', mx);
end $$;

-- ============ 4) دوال أمين الخدمة ============

-- نتايج امتحان واحد: كل المحاولات مع أسماء الطلبة
create or replace function public.kt_exam_results(p_exam_id text) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or public.kt__role() is distinct from 'admin' then raise exception 'أمين الخدمة بس'; end if;
  return jsonb_build_object(
    'attempts', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', a.id, 'studentId', a.student_id,
        'name', coalesce(s.data->>'name', 'محذوف'),
        'grade', coalesce(s.data->>'grade', ''),
        'startedAt', a.started_at, 'submittedAt', a.submitted_at,
        'score', a.score, 'max', a.max_score
      ) order by a.submitted_at desc nulls last, a.started_at desc)
      from public.kt_exam_attempts a
      left join public.kt_students s on s.id = a.student_id
      where a.exam_id = p_exam_id
    ), '[]'::jsonb)
  );
end $$;

-- إجابات طالب واحد في امتحان (مراجعة سؤال بسؤال، مع الإجابات الصح)
create or replace function public.kt_exam_answers(p_attempt_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  att record; exams jsonb; e jsonb;
begin
  if auth.uid() is null or public.kt__role() is distinct from 'admin' then raise exception 'أمين الخدمة بس'; end if;
  select * into att from public.kt_exam_attempts a where a.id = p_attempt_id;
  if att is null then raise exception 'not_found'; end if;
  select coalesce(value, '[]'::jsonb) into exams from public.kt_settings where key = 'exams';
  select x into e from jsonb_array_elements(exams) x where x->>'id' = att.exam_id;
  return jsonb_build_object(
    'studentName', coalesce((select s.data->>'name' from public.kt_students s where s.id = att.student_id), 'محذوف'),
    'examTitle', coalesce(e->>'title', 'امتحان'),
    'score', att.score, 'max', att.max_score,
    'startedAt', att.started_at, 'submittedAt', att.submitted_at,
    'answers', coalesce(att.answers, '{}'::jsonb),
    'questions', coalesce(e->'questions', '[]'::jsonb)
  );
end $$;

-- حذف محاولة (إتاحة إعادة الامتحان لطالب معيّن)
create or replace function public.kt_exam_reset(p_attempt_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or public.kt__role() is distinct from 'admin' then raise exception 'أمين الخدمة بس'; end if;
  delete from public.kt_exam_attempts a where a.id = p_attempt_id;
end $$;

-- ============ 5) الصلاحيات ============
revoke all on function public.kt_register_tokens(jsonb) from public, anon;
revoke all on function public.kt__student_by_token(text) from public, anon;
revoke all on function public.kt_exam_results(text) from public, anon;
revoke all on function public.kt_exam_answers(uuid) from public, anon;
revoke all on function public.kt_exam_reset(uuid) from public, anon;
revoke all on function public.kt_student_home(text) from public;
revoke all on function public.kt_exam_start(text, text) from public;
revoke all on function public.kt_exam_submit(text, uuid, jsonb) from public;

grant execute on function public.kt_register_tokens(jsonb) to authenticated;
grant execute on function public.kt_student_home(text) to anon, authenticated;
grant execute on function public.kt_exam_start(text, text) to anon, authenticated;
grant execute on function public.kt_exam_submit(text, uuid, jsonb) to anon, authenticated;
grant execute on function public.kt_exam_results(text) to authenticated;
grant execute on function public.kt_exam_answers(uuid) to authenticated;
grant execute on function public.kt_exam_reset(uuid) to authenticated;
-- kt__student_by_token دالة داخلية: تتنادى من الدوال فوق بصلاحية المالك، ومش محتاجة أي grant.

-- تم. ارفع ملفات التطبيق الجديدة (student.html وstudent.js وstudent.css وباقي ملفات الباتش) على الاستضافة،
-- واطبع الكارنيهات من صفحة المخدومين. أمين الخدمة أول ما يفتح التطبيق هيتولّد الرمز لكل طالب تلقائيًا.
