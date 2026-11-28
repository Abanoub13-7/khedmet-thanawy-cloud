-- خدمة ثانوي — النسخة السحابية: إعداد قاعدة بيانات Supabase
-- شغّل الملف ده مرة واحدة في SQL Editor بتاع مشروعك (كل الأوامر آمنة لو اتكررت).
-- اللي بيعمله: الجداول + صلاحيات القراءة للخدام المسجلين بس + دوال الكتابة الذرية + المزامنة اللحظية.

-- ============ 1) الجداول ============
-- كل سجل بيتخزن كما هو (jsonb) بنفس شكله في التطبيق، فمفيش أي تغيير في بنية البيانات.
create table if not exists public.kt_servants  (id text primary key, data jsonb not null, updated_at timestamptz not null default now());
create table if not exists public.kt_students  (id text primary key, data jsonb not null, updated_at timestamptz not null default now());
create table if not exists public.kt_meetings  (id text primary key, data jsonb not null, updated_at timestamptz not null default now());
create table if not exists public.kt_attendance(id text primary key, data jsonb not null, updated_at timestamptz not null default now());
create table if not exists public.kt_auditlog  (id text primary key, data jsonb not null, updated_at timestamptz not null default now());
create table if not exists public.kt_outreach  (id text primary key, data jsonb not null, updated_at timestamptz not null default now());
create table if not exists public.kt_settings  (key text primary key, value jsonb, updated_at timestamptz not null default now());
create table if not exists public.kt_metadata  (key text primary key, value jsonb, updated_at timestamptz not null default now());

-- جدول مؤقت لنقل الدفعات الكبيرة (أول استيراد/استعادة نسخة) بشكل ذري
create table if not exists public.kt_staging (batch uuid not null, seq int not null, ops jsonb not null, created_at timestamptz not null default now(), primary key (batch, seq));

-- نفس قيد عدم التكرار بتاع التطبيق: ممنوع سجلان حضور لنفس (الاجتماع، المخدوم)
create unique index if not exists kt_attendance_meeting_student on public.kt_attendance ((data->>'meetingId'), (data->>'studentId'));

-- ============ 2) الأمان (RLS) ============
-- القراءة المباشرة للخدام المسجلين بس. الكتابة المباشرة مقفولة: كل تعديل يعدّي من الدوال اللي تحت.
alter table public.kt_servants  enable row level security;
alter table public.kt_students  enable row level security;
alter table public.kt_meetings  enable row level security;
alter table public.kt_attendance enable row level security;
alter table public.kt_auditlog  enable row level security;
alter table public.kt_outreach  enable row level security;
alter table public.kt_settings  enable row level security;
alter table public.kt_metadata  enable row level security;
alter table public.kt_staging   enable row level security;

do $$
declare t text;
begin
  foreach t in array array['kt_servants','kt_students','kt_meetings','kt_attendance','kt_auditlog','kt_outreach','kt_settings','kt_metadata'] loop
    execute format('drop policy if exists "kt_read_auth" on public.%I', t);
    execute format('create policy "kt_read_auth" on public.%I for select to authenticated using (true)', t);
  end loop;
end $$;

-- ============ 3) دوال الوصول (بتشتغل بصلاحية المالك لكن بتتأكد إن الطالب مسجل دخول) ============

-- سحب كل البيانات مرة واحدة (تُستخدم عند فتح التطبيق وعند المزامنة)
create or replace function public.kt_pull()
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  return jsonb_build_object(
    'servants',   (select coalesce(jsonb_agg(r.data order by r.id), '[]'::jsonb) from kt_servants r),
    'students',   (select coalesce(jsonb_agg(r.data order by r.id), '[]'::jsonb) from kt_students r),
    'meetings',   (select coalesce(jsonb_agg(r.data order by r.id), '[]'::jsonb) from kt_meetings r),
    'attendance', (select coalesce(jsonb_agg(r.data order by r.id), '[]'::jsonb) from kt_attendance r),
    'auditLog',   (select coalesce(jsonb_agg(r.data order by r.id), '[]'::jsonb) from kt_auditlog r),
    'outreach',   (select coalesce(jsonb_agg(r.data order by r.id), '[]'::jsonb) from kt_outreach r),
    'settings',   (select coalesce(jsonb_object_agg(r.key, r.value), '{}'::jsonb) from kt_settings r),
    'metadata',   (select coalesce(jsonb_object_agg(r.key, r.value), '{}'::jsonb) from kt_metadata r)
  );
end $$;

-- تطبيق مجموعة عمليات كوحدة واحدة (كلها أو لا شيء)
-- شكل العملية: {"s":"students","o":"put"|"del"|"clear","id":"...","d":{...}} — للكيانات
--              {"s":"settings","o":"put"|"del"|"clear","id":"المفتاح","v":...} — للإعدادات/الميتا
create or replace function public.kt_apply(ops jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare
  op jsonb; tbl text;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  for op in select * from jsonb_array_elements(ops) loop
    tbl := case op->>'s'
      when 'servants' then 'kt_servants' when 'students' then 'kt_students'
      when 'meetings' then 'kt_meetings' when 'attendance' then 'kt_attendance'
      when 'auditLog' then 'kt_auditlog' when 'outreach' then 'kt_outreach'
      when 'settings' then 'kt_settings' when 'metadata' then 'kt_metadata'
      else null end;
    if tbl is null then raise exception 'unknown store: %', op->>'s'; end if;

    if op->>'o' = 'clear' then
      execute format('delete from public.%I where true', tbl);
    elsif op->>'o' = 'del' then
      if tbl in ('kt_settings','kt_metadata') then
        execute format('delete from public.%I where key = $1', tbl) using (op->>'id');
      else
        execute format('delete from public.%I where id = $1', tbl) using (op->>'id');
      end if;
    elsif op->>'o' = 'put' then
      if tbl in ('kt_settings','kt_metadata') then
        execute format('insert into public.%I (key, value, updated_at) values ($1, $2, now())
                        on conflict (key) do update set value = excluded.value, updated_at = now()', tbl)
          using (op->>'id'), (op->'v');
      else
        execute format('insert into public.%I (id, data, updated_at) values ($1, $2, now())
                        on conflict (id) do update set data = excluded.data, updated_at = now()', tbl)
          using (op->>'id'), (op->'d');
      end if;
    else
      raise exception 'unknown op: %', op->>'o';
    end if;
  end loop;
end $$;

-- نقل دفعة كبيرة على مراحل ثم تنفيذها ذريًا
create or replace function public.kt_stage_begin()
returns uuid language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  return gen_random_uuid();
end $$;

create or replace function public.kt_stage_chunk(batch uuid, seq int, ops jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  insert into public.kt_staging (batch, seq, ops) values (batch, seq, ops);
end $$;

create or replace function public.kt_stage_commit(batch uuid)
returns void language plpgsql security definer set search_path = public as $$
declare chunk record;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  for chunk in select s.ops from public.kt_staging s where s.batch = kt_stage_commit.batch order by s.seq loop
    perform public.kt_apply(chunk.ops);
  end loop;
  delete from public.kt_staging s where s.batch = kt_stage_commit.batch;
end $$;

create or replace function public.kt_stage_abort(batch uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  delete from public.kt_staging s where s.batch = kt_stage_abort.batch;
end $$;

-- ============ 4) الصلاحيات على الدوال ============
revoke all on function public.kt_pull() from public, anon;
revoke all on function public.kt_apply(jsonb) from public, anon;
revoke all on function public.kt_stage_begin() from public, anon;
revoke all on function public.kt_stage_chunk(uuid, int, jsonb) from public, anon;
revoke all on function public.kt_stage_commit(uuid) from public, anon;
revoke all on function public.kt_stage_abort(uuid) from public, anon;
grant execute on function public.kt_pull() to authenticated;
grant execute on function public.kt_apply(jsonb) to authenticated;
grant execute on function public.kt_stage_begin() to authenticated;
grant execute on function public.kt_stage_chunk(uuid, int, jsonb) to authenticated;
grant execute on function public.kt_stage_commit(uuid) to authenticated;
grant execute on function public.kt_stage_abort(uuid) to authenticated;

-- ============ 5) المزامنة اللحظية (Realtime) ============
do $$
declare t text;
begin
  foreach t in array array['kt_servants','kt_students','kt_meetings','kt_attendance','kt_auditlog','kt_outreach','kt_settings','kt_metadata'] loop
    begin
      execute format('alter publication supabase_realtime add table public.%I', t);
    exception when duplicate_object then null;
    end;
  end loop;
end $$;

-- تم. الخطوة الجاية من لوحة التحكم: Authentication ← Users ← Add user لكل خادم (إيميل + باسورد).
