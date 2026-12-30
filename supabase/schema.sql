-- ============================================================================
-- khedmet-thanawy-cloud — production schema snapshot (reference only)
-- Re-exported from Supabase production on 2026-12-20 (after migration 0006
-- admin rate counter and migration 0005 disabled-account surfaces), and
-- 2026-12-19 (after migration 0004
-- pulse skip for test writes, migration 0003
-- test-marker trigger + read-function audit, migration 0002 test-lab
-- isolation, and the servant-scope
-- and outreach fix, supabase-patch-2.5.7-servant-scope.sql, the
-- silent-partial-write fix, supabase-patch-2.5.7-protect-student-reject.sql,
-- the reopened-attendance / visitor-QR fix,
-- supabase-patch-2.6.22-reopen-attendance-visitor-qr.sql, and the
-- protect-trigger / client-normalization fix,
-- supabase-patch-2.6.24-protect-student-normalize.sql).
-- Schema only: no row data, no secrets. See supabase/README.md.
-- This is NOT a migration history. Do not apply it blindly to production;
-- the next step is converting it into numbered Supabase CLI migrations.
-- ============================================================================

-- Extensions present in production (Supabase-managed ones included for reference)
create extension if not exists "pg_net" with schema extensions; -- version 0.20.4
create extension if not exists "pg_stat_statements" with schema extensions; -- version 1.11
create extension if not exists "pgcrypto" with schema extensions; -- version 1.3
create extension if not exists "supabase_vault" with schema vault; -- version 0.3.2
create extension if not exists "uuid-ossp" with schema extensions; -- version 1.1

-- ============================== Tables ==============================

create table public.kt_admin_rate (
  admin_uid uuid not null,
  window_start timestamp with time zone default now() not null,
  n integer default 0 not null
);

create table public.kt_attendance (
  id text not null,
  data jsonb not null,
  updated_at timestamp with time zone default now() not null
);

create table public.kt_auditlog (
  id text not null,
  data jsonb not null,
  updated_at timestamp with time zone default now() not null
);

create table public.kt_exam_attempts (
  id uuid default gen_random_uuid() not null,
  student_id text not null,
  exam_id text not null,
  started_at timestamp with time zone default now() not null,
  submitted_at timestamp with time zone,
  answers jsonb,
  score numeric,
  max_score numeric,
  auto_submitted boolean default false not null,
  tracked boolean default false not null
);

create table public.kt_meetings (
  id text not null,
  data jsonb not null,
  updated_at timestamp with time zone default now() not null
);

create table public.kt_metadata (
  key text not null,
  value jsonb,
  updated_at timestamp with time zone default now() not null
);

create table public.kt_notifications (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  kind text not null,
  title text not null,
  body text default ''::text not null,
  meeting_id text default ''::text not null,
  round_id text default ''::text not null,
  created_at timestamp with time zone default now() not null,
  read_at timestamp with time zone
);

create table public.kt_outreach (
  id text not null,
  data jsonb not null,
  updated_at timestamp with time zone default now() not null
);

create table public.kt_profiles (
  user_id uuid not null,
  email text not null,
  role text not null,
  servant_id text,
  display_name text default ''::text not null,
  active boolean default true not null,
  created_at timestamp with time zone default now() not null
,
    can_manage_accounts boolean default false not null);

create table public.kt_pulse (
  id integer not null,
  at timestamp with time zone default now() not null
);

create table public.kt_push_cfg (
  key text not null,
  value text not null
);

create table public.kt_push_subs (
  endpoint text not null,
  user_id uuid not null,
  p256dh text not null,
  auth text not null,
  ua text,
  created_at timestamp with time zone default now() not null
);

create table public.kt_round_items (
  id text not null,
  data jsonb not null,
  updated_at timestamp with time zone default now() not null,
  rev bigint default 0 not null
);

create table public.kt_rounds (
  id text not null,
  data jsonb not null,
  updated_at timestamp with time zone default now() not null,
  rev bigint default 0 not null
);

create table public.kt_servants (
  id text not null,
  data jsonb not null,
  updated_at timestamp with time zone default now() not null
);

create table public.kt_settings (
  key text not null,
  value jsonb,
  updated_at timestamp with time zone default now() not null
);

create table public.kt_staging (
  batch uuid not null,
  seq integer not null,
  ops jsonb not null,
  created_at timestamp with time zone default now() not null
);

create table public.kt_student_tokens (
  student_id text not null,
  token text not null,
  disabled boolean default false not null,
  created_at timestamp with time zone default now() not null,
  last_used_at timestamp with time zone
);

create table public.kt_students (
  id text not null,
  data jsonb not null,
  updated_at timestamp with time zone default now() not null
);

create table public.kt_token_failures (
  at timestamp with time zone default now() not null,
  src text default ''::text not null
);

create table public.kt_tombstones (
  store text not null,
  id text not null,
  rev bigint default 0 not null,
  deleted_at timestamp with time zone default now() not null,
  deleted_by uuid
);

-- ============================ Constraints ============================
alter table public.kt_admin_rate add constraint kt_admin_rate_pkey PRIMARY KEY (admin_uid);
alter table public.kt_attendance add constraint kt_attendance_pkey PRIMARY KEY (id);
alter table public.kt_auditlog add constraint kt_auditlog_pkey PRIMARY KEY (id);
alter table public.kt_exam_attempts add constraint kt_exam_attempts_pkey PRIMARY KEY (id);
alter table public.kt_meetings add constraint kt_meetings_pkey PRIMARY KEY (id);
alter table public.kt_metadata add constraint kt_metadata_pkey PRIMARY KEY (key);
alter table public.kt_notifications add constraint kt_notifications_pkey PRIMARY KEY (id);
alter table public.kt_outreach add constraint kt_outreach_pkey PRIMARY KEY (id);
alter table public.kt_profiles add constraint kt_profiles_pkey PRIMARY KEY (user_id);
alter table public.kt_profiles add constraint kt_profiles_role_check CHECK ((role = ANY (ARRAY['admin'::text, 'servant'::text, 'test_admin'::text])));
alter table public.kt_profiles add constraint kt_profiles_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public.kt_pulse add constraint kt_pulse_pkey PRIMARY KEY (id);
alter table public.kt_round_items add constraint kt_round_items_pkey PRIMARY KEY (id);
alter table public.kt_rounds add constraint kt_rounds_pkey PRIMARY KEY (id);
alter table public.kt_push_cfg add constraint kt_push_cfg_pkey PRIMARY KEY (key);
alter table public.kt_push_subs add constraint kt_push_subs_pkey PRIMARY KEY (endpoint);
alter table public.kt_servants add constraint kt_servants_pkey PRIMARY KEY (id);
alter table public.kt_settings add constraint kt_settings_pkey PRIMARY KEY (key);
alter table public.kt_staging add constraint kt_staging_pkey PRIMARY KEY (batch, seq);
alter table public.kt_student_tokens add constraint kt_student_tokens_pkey PRIMARY KEY (student_id);
alter table public.kt_student_tokens add constraint kt_student_tokens_token_key UNIQUE (token);
alter table public.kt_students add constraint kt_students_pkey PRIMARY KEY (id);
alter table public.kt_tombstones add constraint kt_tombstones_pkey PRIMARY KEY (store, id);

-- ============================== Indexes ==============================
-- (indexes backing PK/UNIQUE constraints are created by the constraints above)
CREATE UNIQUE INDEX kt_attendance_meeting_student ON public.kt_attendance USING btree (((data ->> 'meetingId'::text)), ((data ->> 'studentId'::text)));
CREATE INDEX kt_exam_attempts_exam_idx ON public.kt_exam_attempts USING btree (exam_id);
CREATE UNIQUE INDEX kt_exam_attempts_student_exam ON public.kt_exam_attempts USING btree (student_id, exam_id);
CREATE UNIQUE INDEX kt_notif_unread_uni ON public.kt_notifications USING btree (user_id, kind, meeting_id) WHERE ((read_at IS NULL) AND (round_id = ''::text));
CREATE UNIQUE INDEX kt_notif_unread_round ON public.kt_notifications USING btree (user_id, kind, round_id) WHERE ((read_at IS NULL) AND (round_id <> ''::text));
CREATE INDEX kt_round_items_round ON public.kt_round_items USING btree (((data ->> 'roundId'::text)));
CREATE INDEX kt_round_items_servant ON public.kt_round_items USING btree (((data ->> 'servantId'::text)));
CREATE INDEX kt_notif_user_idx ON public.kt_notifications USING btree (user_id, created_at DESC);
CREATE UNIQUE INDEX kt_profiles_servant_uni ON public.kt_profiles USING btree (servant_id) WHERE (servant_id IS NOT NULL);
CREATE INDEX kt_push_subs_user ON public.kt_push_subs USING btree (user_id);
CREATE INDEX kt_token_failures_src_at ON public.kt_token_failures USING btree (src, at);

-- ========================= Row Level Security =========================
alter table public.kt_attendance enable row level security;
alter table public.kt_auditlog enable row level security;
alter table public.kt_exam_attempts enable row level security;
alter table public.kt_meetings enable row level security;
alter table public.kt_metadata enable row level security;
alter table public.kt_notifications enable row level security;
alter table public.kt_outreach enable row level security;
alter table public.kt_profiles enable row level security;
alter table public.kt_pulse enable row level security;
alter table public.kt_push_cfg enable row level security;
alter table public.kt_push_subs enable row level security;
alter table public.kt_round_items enable row level security;
alter table public.kt_rounds enable row level security;
alter table public.kt_servants enable row level security;
alter table public.kt_settings enable row level security;
alter table public.kt_staging enable row level security;
alter table public.kt_student_tokens enable row level security;
alter table public.kt_students enable row level security;
alter table public.kt_token_failures enable row level security;
alter table public.kt_tombstones enable row level security;

create policy "kt_read_admin" on public.kt_attendance for select to authenticated
  using ((kt__role() = 'admin'::text) AND (NOT kt__is_test(id, data)));
create policy "kt_read_admin" on public.kt_auditlog for select to authenticated
  using ((kt__role() = 'admin'::text) AND (NOT kt__is_test(id, data)));
create policy "kt_read_admin" on public.kt_meetings for select to authenticated
  using ((kt__role() = 'admin'::text) AND (NOT kt__is_test(id, data)));
create policy "kt_read_admin" on public.kt_metadata for select to authenticated
  using ((kt__role() = 'admin'::text) AND (NOT starts_with(key, 'test:')));
create policy "kt_notif_read_own" on public.kt_notifications for select to authenticated
  using (((user_id = auth.uid()) AND (kt__role() IS NOT NULL)));
create policy "kt_read_admin" on public.kt_outreach for select to authenticated
  using ((kt__role() = 'admin'::text) AND (NOT kt__is_test(id, data)));
create policy "kt_profiles_read" on public.kt_profiles for select to authenticated
  using ((((user_id = auth.uid()) AND (kt__role() IS NOT NULL)) OR (kt__role() = 'admin'::text)));
create policy "kt_pulse_read" on public.kt_pulse for select to authenticated
  using ((kt__role() IS NOT NULL));
create policy "kt_read_admin" on public.kt_round_items for select to authenticated
  using ((kt__role() = 'admin'::text) AND (NOT kt__is_test(id, data)));
create policy "kt_read_admin" on public.kt_rounds for select to authenticated
  using ((kt__role() = 'admin'::text) AND (NOT kt__is_test(id, data)));
create policy "kt_read_admin" on public.kt_servants for select to authenticated
  using ((kt__role() = 'admin'::text) AND (NOT kt__is_test(id, data)));
create policy "kt_read_admin" on public.kt_settings for select to authenticated
  using ((kt__role() = 'admin'::text) AND (NOT starts_with(key, 'test:')));
create policy "kt_read_admin" on public.kt_students for select to authenticated
  using ((kt__role() = 'admin'::text) AND (NOT kt__is_test(id, data)));

-- RLS enabled with no policies (direct access denied; security-definer RPCs only): kt_admin_rate, kt_exam_attempts, kt_push_cfg, kt_push_subs, kt_staging, kt_student_tokens, kt_token_failures, kt_tombstones

-- ============================ Table grants ============================
-- kt_admin_rate: RLS on and no policies (counter only through the security-definer RPC),
-- and no direct access for public/anon/authenticated (migration 0006).
alter table public.kt_admin_rate enable row level security;
revoke all on public.kt_admin_rate from public, anon, authenticated;
grant delete, insert, references, select, trigger, truncate, update on public.kt_admin_rate to service_role;
grant insert, select, update, delete on public.kt_attendance to anon;
grant insert, select, update, delete on public.kt_attendance to authenticated;
grant insert, select, update, delete, truncate, references, trigger, maintain on public.kt_attendance to service_role;
/* السجل يتقرأ بس من أدوار التطبيق: الإضافة بتحصل جوّه kt_apply (SECURITY DEFINER) اللي
   بيختم السطر بالفاعل من الجلسة. مفيش كتابة مباشرة ولا تعديل ولا مسح ولا truncate. */
/* مفيش إدخال ولا تعديل ولا حذف للأدوار دي: سحب الصلاحيات مكتوب في migration 0011
   ومطبَّق في الإنتاج، والقراءة بس هي المسموحة هنا. */
grant select on public.kt_auditlog to anon, authenticated;
grant insert, select, update, delete, truncate, references, trigger, maintain on public.kt_auditlog to service_role;
grant insert, select, update, delete on public.kt_exam_attempts to anon;
grant insert, select, update, delete on public.kt_exam_attempts to authenticated;
grant insert, select, update, delete, truncate, references, trigger, maintain on public.kt_exam_attempts to service_role;
grant insert, select, update, delete on public.kt_meetings to anon;
grant insert, select, update, delete on public.kt_meetings to authenticated;
grant insert, select, update, delete, truncate, references, trigger, maintain on public.kt_meetings to service_role;
grant insert, select, update, delete on public.kt_metadata to anon;
grant insert, select, update, delete on public.kt_metadata to authenticated;
grant insert, select, update, delete, truncate, references, trigger, maintain on public.kt_metadata to service_role;
grant insert, select, update, delete on public.kt_notifications to anon;
grant insert, select, update, delete on public.kt_notifications to authenticated;
grant insert, select, update, delete, truncate, references, trigger, maintain on public.kt_notifications to service_role;
grant insert, select, update, delete on public.kt_outreach to anon;
grant insert, select, update, delete on public.kt_outreach to authenticated;
grant insert, select, update, delete, truncate, references, trigger, maintain on public.kt_outreach to service_role;
grant insert, select, update, delete on public.kt_profiles to anon;
grant insert, select, update, delete on public.kt_profiles to authenticated;
grant insert, select, update, delete, truncate, references, trigger, maintain on public.kt_profiles to service_role;
grant insert, select, update, delete on public.kt_pulse to anon;
grant insert, select, update, delete on public.kt_pulse to authenticated;
grant insert, select, update, delete, truncate, references, trigger, maintain on public.kt_pulse to service_role;
grant insert, select, update, delete, truncate, references, trigger, maintain on public.kt_push_cfg to service_role;
-- kt_tombstones: RLS on and no policies — the only writer is kt_apply (security-definer),
-- so no direct access for public/anon/authenticated (migration 0031).
revoke all on public.kt_tombstones from public, anon, authenticated;
grant delete, insert, references, select, trigger, truncate, update on public.kt_tombstones to service_role;
grant insert, select, update, delete, truncate, references, trigger, maintain on public.kt_push_subs to service_role;
grant insert, select, update, delete on public.kt_round_items to anon;
grant insert, select, update, delete on public.kt_round_items to authenticated;
grant insert, select, update, delete, truncate, references, trigger, maintain on public.kt_round_items to service_role;
grant insert, select, update, delete on public.kt_rounds to anon;
grant insert, select, update, delete on public.kt_rounds to authenticated;
grant insert, select, update, delete, truncate, references, trigger, maintain on public.kt_rounds to service_role;
grant insert, select, update, delete on public.kt_servants to anon;
grant insert, select, update, delete on public.kt_servants to authenticated;
grant insert, select, update, delete, truncate, references, trigger, maintain on public.kt_servants to service_role;
grant insert, select, update, delete on public.kt_settings to anon;
grant insert, select, update, delete on public.kt_settings to authenticated;
grant insert, select, update, delete, truncate, references, trigger, maintain on public.kt_settings to service_role;
grant insert, select, update, delete on public.kt_staging to anon;
grant insert, select, update, delete on public.kt_staging to authenticated;
grant insert, select, update, delete, truncate, references, trigger, maintain on public.kt_staging to service_role;
grant insert, select, update, delete on public.kt_student_tokens to anon;
grant insert, select, update, delete on public.kt_student_tokens to authenticated;
grant insert, select, update, delete, truncate, references, trigger, maintain on public.kt_student_tokens to service_role;
grant insert, select, update, delete on public.kt_students to anon;
grant insert, select, update, delete on public.kt_students to authenticated;
grant insert, select, update, delete, truncate, references, trigger, maintain on public.kt_students to service_role;
grant insert, select, update, delete on public.kt_token_failures to anon;
grant insert, select, update, delete on public.kt_token_failures to authenticated;
grant insert, select, update, delete, truncate, references, trigger, maintain on public.kt_token_failures to service_role;

-- ============================== Functions ==============================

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

-- kt__apply(ops jsonb, p_stamp boolean)
CREATE OR REPLACE FUNCTION public.kt__apply(ops jsonb, p_stamp boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  op jsonb; tbl text; me_role text; me_sid text; me_name text;
  d jsonb; old jsonb; conflict_row record; stamp jsonb; ts text;
  oldp text[]; newp text[]; psid text; target uuid; mname text; touched boolean := false;
  reopen_now boolean := false; client_audited boolean := false;
  -- FIX-001: تغييرات حضور اجتماع معاد فتحه، تُجمع من العمليات الفعلية
  -- ليكتب السيرفر سطر change_attendance بنفسه (meetingId -> {name,date,changes})
  reopen_changes jsonb := '{}'::jsonb; am jsonb; chg jsonb; mk text; mv jsonb;
  is_test_role boolean; kv_key text; ref text;
  del_rev bigint;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  me_role := public.kt__role();
  if me_role is null then raise exception 'حسابك مش متربط بخادم. كلّم أمين الخدمة.'; end if;
  if me_role not in ('admin', 'servant', 'test_admin') then raise exception 'دور غير معروف'; end if;
  is_test_role := me_role = 'test_admin';
  me_sid := public.kt__sid();
  me_name := public.kt__actor_name();
  ts := to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"');

  for op in select * from jsonb_array_elements(ops) loop
    tbl := case op->>'s'
      when 'servants' then 'kt_servants' when 'students' then 'kt_students'
      when 'meetings' then 'kt_meetings' when 'attendance' then 'kt_attendance'
      when 'auditLog' then 'kt_auditlog' when 'outreach' then 'kt_outreach'
      when 'settings' then 'kt_settings' when 'metadata' then 'kt_metadata'
      when 'rounds' then 'kt_rounds' when 'roundItems' then 'kt_round_items'
      else null end;
    if tbl is null then raise exception 'unknown store: %', op->>'s'; end if;

    /* سجل العمليات: أمين الخدمة بيقراه عادي، لكن ما يقدرش يمسحه ولا يمسح منه.
       الإضافة (put) شغالة زي ما هي — كل عملية بتكتب سطرها. */
    if tbl = 'kt_auditlog' and me_role = 'admin' and coalesce(op->>'o', '') in ('del', 'clear') then
      raise exception 'سجل العمليات ما يتمسحش — تقدر تقراه بس.';
    end if;

    /* FIX-001: العميل يكتب سطر change_attendance عند حفظ حضور اجتماع معاد
       فتحه، وكتابة auditLog ممنوعة على الخادم فكان الطلب كله يُرفض. لا نفتح
       auditLog للخادم: نتجاهل سطر العميل بشروط صارمة (حدث change_attendance
       لاجتماع موجود معاد فتحه وغير مقفل والخادم موزع عليه) والسيرفر يكتب
       سطرًا مكافئًا من تغييرات الحضور الفعلية في نفس الطلب (آخر الدالة).
       أي سطر تدقيق آخر من خادم يمر على kt__servant_check فيُرفض كالمعتاد. */
    if me_role = 'servant' and op->>'s' = 'auditLog' and op->>'o' = 'put'
       and coalesce(op->'d'->>'eventType','') = 'change_attendance' then
      select data into am from public.kt_meetings where id = op->'d'->>'meetingId';
      if am is not null and coalesce((am->>'reopenActive')::boolean, false)
         and not public.kt__locked(am) and me_sid = any(public.kt__placed(am)) then
        continue;
      end if;
    end if;

    if me_role = 'servant' then
      perform public.kt__servant_check(op, me_sid);
      if op->>'s' = 'metadata' then continue; end if;   -- lastSave/dataVersion: نتجاهلها للخادم
    end if;

    /* عزل test-lab (migration 0002): كل طرف يكتب صفوفه بس. test_admin
       صفوفه id يبدأ test- وdata._test=true (السيرفر يفرض الاثنين، ويرفض
       id غير مبدوء بدل إعادة تسميته) وإعداداته بمفتاح test:<key>؛ الأمين
       والخادم ممنوعان من أي صف/مرجع/مفتاح معلّم، وممنوع تحويل صف بين
       الطرفين أو مرجع متقاطع (meetingId/studentId/servantId/توزيعة). */
    if tbl in ('kt_settings', 'kt_metadata') then
      if op->>'o' in ('put', 'del') and starts_with(coalesce(op->>'id', ''), 'test:') then
        raise exception 'مفتاح إعدادات الاختبار بيتبعت من غير بادئة test: والسيرفر بيضيفها';
      end if;
    elsif op->>'o' in ('put', 'del') then
      execute format('select data from public.%I where id = $1', tbl) into old using (op->>'id');
      if is_test_role then
        if not starts_with(coalesce(op->>'id', ''), 'test-') then
          raise exception 'سجلات الاختبار لازم الـ id بتاعها يبدأ بـ test-';
        end if;
        if old is not null and not public.kt__is_test(op->>'id', old) then
          raise exception 'حساب الاختبار ما يقدرش يلمس سجل حقيقي';
        end if;
      else
        if starts_with(coalesce(op->>'id', ''), 'test-')
           or (old is not null and public.kt__is_test(op->>'id', old))
           or coalesce(op->'d'->'_test' = 'true'::jsonb, false) then
          raise exception 'سجلات الاختبار مش متاحة للحساب ده';
        end if;
      end if;
      if op->>'o' = 'put' and op->'d' is not null then
        foreach ref in array array['id', 'meetingId', 'studentId', 'servantId', 'roundId'] loop
          if coalesce(op->'d'->>ref, '') <> ''
             and starts_with(op->'d'->>ref, 'test-') <> is_test_role then
            raise exception 'مرجع % بره نطاق الحساب ده', ref;
          end if;
        end loop;
        if exists (select 1 from jsonb_array_elements(coalesce(op->'d'->'segments', '[]'::jsonb)) g
                    where coalesce(g->>'servantId', '') <> ''
                      and starts_with(g->>'servantId', 'test-') <> is_test_role)
           or exists (select 1 from jsonb_array_elements(coalesce(op->'d'->'classAssignments', '[]'::jsonb)) c
                       where coalesce(c->>'servantId', '') <> ''
                         and starts_with(c->>'servantId', 'test-') <> is_test_role) then
          raise exception 'التوزيعة فيها خادم من الطرف التاني';
        end if;
      end if;
    end if;

    if op->>'o' = 'clear' then
      /* FIX-058 (b): المسح الكامل بيسيب أثر لكل صف بيمسحه. من غيره الاستعادة أو
         التصفير بيمسح صفوف من غير أي سجل، وطابور جهاز تاني بيرجّعها. */
      if tbl in ('kt_settings', 'kt_metadata') then
        execute format('delete from public.%I where starts_with(key, ''test:'') = $1', tbl) using is_test_role;
      else
        execute format('insert into public.kt_tombstones(store, id, rev, deleted_at, deleted_by)
                        select $1, t.id, coalesce((to_jsonb(t)->>''rev'')::bigint, 0), now(), auth.uid()
                        from public.%I t where public.kt__is_test(t.id, t.data) = $2
                        on conflict (store, id) do update
                          set rev = excluded.rev, deleted_at = now(), deleted_by = excluded.deleted_by', tbl)
          using (op->>'s'), is_test_role;
        execute format('delete from public.%I where public.kt__is_test(id, data) = $1', tbl) using is_test_role;
      end if;
      touched := true;

    elsif op->>'o' = 'del' then
      if tbl = 'kt_attendance' and p_stamp then
        select a2.data into old from public.kt_attendance a2 where a2.id = op->>'id';
        if old is not null then
          select data into am from public.kt_meetings where id = old->>'meetingId';
          if am is not null and coalesce((am->>'reopenActive')::boolean, false) then
            mk := old->>'meetingId';
            chg := jsonb_build_object('studentId', old->>'studentId',
                                      'from', old->'status', 'to', null);
            reopen_changes := reopen_changes || jsonb_build_object(mk, jsonb_build_object(
              'name', coalesce(am->>'name',''), 'date', coalesce(am->>'date',''),
              'changes', coalesce(reopen_changes->mk->'changes','[]'::jsonb) || chg));
          end if;
        end if;
      end if;
      if tbl in ('kt_settings','kt_metadata') then
        kv_key := case when is_test_role then 'test:' || (op->>'id') else op->>'id' end;
        execute format('delete from public.%I where key = $1', tbl) using kv_key;
      else
        /* FIX-058: الحذف بيسيب أثر — رقم النسخة اللي الصف كان عليها وقت المسح.
           من غيره الكتابة اللي جاية من جهاز تاني بترجّع الصف من غير ما حد يعرف. */
        del_rev := null;
        execute format('select rev from public.%I where id = $1', tbl) into del_rev using (op->>'id');
        execute format('delete from public.%I where id = $1', tbl) using (op->>'id');
        if del_rev is not null then
          insert into public.kt_tombstones(store, id, rev, deleted_at, deleted_by)
            values (op->>'s', op->>'id', del_rev, now(), auth.uid())
            on conflict (store, id) do update
              set rev = excluded.rev, deleted_at = now(), deleted_by = excluded.deleted_by;
        end if;
      end if;
      touched := true;

    elsif op->>'o' = 'put' then
      /* أي كتابة بتوصل هنا عدّت فحص kt_apply، فالأثر القديم لها بيتمسح — وإلا صف
         حي (del + put في نفس الدفعة) تفضل كل كتابة عليه مرفوضة للأبد. */
      delete from public.kt_tombstones where store = op->>'s' and id = op->>'id';
      if tbl in ('kt_settings','kt_metadata') then
        kv_key := case when is_test_role then 'test:' || (op->>'id') else op->>'id' end;
        execute format('insert into public.%I (key, value, updated_at) values ($1, $2, now())
                        on conflict (key) do update set value = excluded.value, updated_at = now()', tbl)
          using kv_key, (op->'v');

      elsif tbl = 'kt_attendance' then
        d := op->'d';
        if is_test_role then d := d || jsonb_build_object('_test', true, 'id', op->>'id'); end if;
        -- السجل الموجود حاليًا لنفس (الاجتماع، المخدوم) سواء بنفس الـid أو بـid تاني
        select a.id, a.data into conflict_row from public.kt_attendance a
          where a.data->>'meetingId' = d->>'meetingId' and a.data->>'studentId' = d->>'studentId' limit 1;
        old := conflict_row.data;
        if conflict_row.id is not null
           and public.kt__is_test(conflict_row.id, conflict_row.data) <> is_test_role then
          raise exception 'سجل الحضور الموجود من الطرف التاني';
        end if;
        if p_stamp and coalesce(old->>'status','') <> coalesce(d->>'status','') then
          select data into am from public.kt_meetings where id = d->>'meetingId';
          if am is not null and coalesce((am->>'reopenActive')::boolean, false) then
            mk := d->>'meetingId';
            chg := jsonb_build_object('studentId', d->>'studentId',
                                      'from', old->'status', 'to', d->'status');
            reopen_changes := reopen_changes || jsonb_build_object(mk, jsonb_build_object(
              'name', coalesce(am->>'name',''), 'date', coalesce(am->>'date',''),
              'changes', coalesce(reopen_changes->mk->'changes','[]'::jsonb) || chg));
          end if;
        end if;
        if p_stamp then
          if old is null or coalesce(old->>'status','') <> coalesce(d->>'status','') then
            d := d || jsonb_build_object('recordedBy', me_name, 'recordedByUid', auth.uid()::text, 'recordedAt', ts);
          else
            d := d || jsonb_strip_nulls(jsonb_build_object('recordedBy', old->'recordedBy', 'recordedByUid', old->'recordedByUid', 'recordedAt', old->'recordedAt'));
          end if;
        end if;
        if conflict_row.id is not null then
          -- نحافظ على id الصف الموجود (التطبيق بيقرأ id من جوه data)
          update public.kt_attendance set data = d || jsonb_build_object('id', conflict_row.id), updated_at = now() where id = conflict_row.id;
          if conflict_row.id <> op->>'id' then
            delete from public.kt_attendance where id = op->>'id';
          end if;
        else
          insert into public.kt_attendance (id, data, updated_at) values (op->>'id', d, now())
            on conflict (id) do update set data = excluded.data, updated_at = now();
        end if;

      elsif tbl = 'kt_meetings' then
        d := op->'d';
        if is_test_role then d := d || jsonb_build_object('_test', true, 'id', op->>'id'); end if;
        select m.data into old from public.kt_meetings m where m.id = op->>'id';
        /* إعادة فتح اجتماع مُنهى: صلاحية أمين الخدمة (الخادم بيمنع غير كده فوق)،
           وسبب مكتوب إجباري، وسجل تدقيق من السيرفر نفسه مش من العميل. */
        reopen_now := old is not null
          and coalesce(old->>'lifecycle','') in ('completed','legacy_approved')
          and coalesce(d->>'lifecycle','') = 'in_progress';
        if reopen_now then
          if length(btrim(coalesce(d->>'reopeningReason',''))) < 3 then
            raise exception 'إعادة فتح اجتماع مُنهى لازم يكون معاها سبب مكتوب (3 أحرف على الأقل)';
          end if;
          select exists (
            select 1 from jsonb_array_elements(ops) x
            where coalesce(x->>'s','') = 'auditLog' and coalesce(x->>'o','') = 'put'
              and coalesce(x->'d'->>'eventType','') = 'reopened'
              and coalesce(x->'d'->>'meetingId','') = (op->>'id')
          ) into client_audited;
        end if;
        insert into public.kt_meetings (id, data, updated_at) values (op->>'id', d, now())
          on conflict (id) do update set data = excluded.data, updated_at = now();
        if reopen_now and not client_audited then
          insert into public.kt_auditlog (id, data, updated_at)
            values ((case when is_test_role then 'test-srv-reopen-' else 'srv-reopen-' end) || (op->>'id') || '-' || extract(epoch from clock_timestamp())::bigint,
                    jsonb_build_object(
                      'eventType','reopened',
                      'meetingId', op->>'id',
                      'meetingName', coalesce(d->>'name',''),
                      'meetingDate', coalesce(d->>'date',''),
                      'previousValues', old,
                      'newValues', d,
                      'reason', btrim(coalesce(d->>'reopeningReason','')),
                      'timestamp', ts,
                      'actor', coalesce(me_name, 'أمين الخدمة'),
                      'source', 'server'
                    ) || case when is_test_role then '{"_test": true}'::jsonb else '{}'::jsonb end, now());
        end if;
        -- إشعار لكل خادم اتحط في التوزيعة لأول مرة (أمين الخدمة بس هو اللي يعدّل التوزيعة)
        if me_role = 'admin' and not public.kt__locked(d) and not public.kt__is_test(op->>'id', d) then
          oldp := public.kt__placed(coalesce(old, '{}'::jsonb));
          newp := public.kt__placed(d);
          mname := coalesce(nullif(d->>'name',''), 'اجتماع') || coalesce(' · ' || nullif(d->>'date',''), '');
          foreach psid in array newp loop
            if not (psid = any(oldp)) then
              select p.user_id into target from public.kt_profiles p where p.servant_id = psid and p.active and p.role <> 'test_admin' limit 1;
              if target is not null and target <> auth.uid() then
                insert into public.kt_notifications (user_id, kind, title, body, meeting_id)
                  values (target, 'placed', 'اتحطيت في توزيعة اجتماع', mname || coalesce(E'\n' || nullif(public.kt__placement_text(d, psid),''), ''), op->>'id')
                  on conflict (user_id, kind, meeting_id) where read_at is null and round_id = ''
                  do update set body = excluded.body, created_at = now();
              end if;
              target := null;
            end if;
          end loop;
        end if;

      else
        d := op->'d';
        if is_test_role then d := d || jsonb_build_object('_test', true, 'id', op->>'id'); end if;
        if p_stamp and tbl in ('kt_outreach','kt_auditlog') then
          -- نختم السجل باسم اللي سجّله (ونحافظ على الختم القديم لو موجود)
          execute format('select data from public.%I where id = $1', tbl) into old using (op->>'id');
          if old is not null and old->>'recordedBy' is not null then
            d := d || jsonb_build_object('recordedBy', old->'recordedBy', 'recordedByUid', old->'recordedByUid', 'recordedAt', old->'recordedAt');
          else
            d := d || jsonb_build_object('recordedBy', me_name, 'recordedByUid', auth.uid()::text, 'recordedAt', ts);
          end if;
        end if;
        if tbl = 'kt_auditlog' then
          /* سجل العمليات إضافة فقط: السطر الموجود ما يتكتبش فوقه ولا يتغيّر نوعه ولا فاعله
             ولا هدفه ولا وقته. الاختيار المتعمَّد للاستعادة: الاستعادة بترجّع الصفوف الغايبة
             وتترك الموجود زي ما هو — دمج، مش استبدال. السبب إن السجل مش حالة بترجع،
             هو شهادة بما حصل؛ واستعادة بتكتب فوقه تبقى إعادة كتابة للتاريخ. */
          execute format('insert into public.%I (id, data, updated_at) values ($1, $2, now())
                          on conflict (id) do nothing', tbl)
            using (op->>'id'), d;
        else
          execute format('insert into public.%I (id, data, updated_at) values ($1, $2, now())
                          on conflict (id) do update set data = excluded.data, updated_at = now()', tbl)
            using (op->>'id'), d;
        end if;
      end if;
      touched := true;
    else
      raise exception 'unknown op: %', op->>'o';
    end if;
  end loop;

  /* FIX-001: سطر change_attendance من السيرفر لكل اجتماع معاد فتحه تغيّر
     حضوره فعلًا في هذا الطلب، بالفاعل من الجلسة والوقت من السيرفر. لو
     الطلب نفسه حمل سطر عميل مكافئًا (مسار أمين الخدمة) لا نكرر. الحارس
     p_stamp يستثني الاستعادة/الاستيراد المرحلي (أمين خدمة فقط أصلًا). */
  for mk, mv in select key, value from jsonb_each(reopen_changes) loop
    select exists (
      select 1 from jsonb_array_elements(ops) x
      where coalesce(x->>'s','') = 'auditLog' and coalesce(x->>'o','') = 'put'
        and coalesce(x->'d'->>'eventType','') = 'change_attendance'
        and coalesce(x->'d'->>'meetingId','') = mk
    ) into client_audited;
    if me_role in ('admin', 'test_admin') and client_audited then continue; end if;
    insert into public.kt_auditlog (id, data, updated_at)
      values ((case when starts_with(mk, 'test-') then 'test-srv-change-' else 'srv-change-' end) || substr(md5(random()::text || clock_timestamp()::text), 1, 16),
              jsonb_build_object(
                'eventType', 'change_attendance',
                'meetingId', mk,
                'meetingName', mv->>'name',
                'meetingDate', mv->>'date',
                'previousValues', null,
                'newValues', jsonb_build_object('changes', mv->'changes'),
                'reason', '',
                'timestamp', ts,
                'actor', coalesce(me_name, 'أمين الخدمة'),
                'source', 'server',
                'recordedBy', me_name,
                'recordedByUid', auth.uid()::text,
                'recordedAt', ts
              ) || case when starts_with(mk, 'test-') then '{"_test": true}'::jsonb else '{}'::jsonb end, now());
    touched := true;
  end loop;

  -- FIX-007: كتابات test-lab المعلّمة ما ترفعش kt_pulse، عشان ما توقّظش
  -- عملاء الإنتاج يسحبوا على الفاضي (العزل بيخلي السحب بلا تغيير عندهم).
  if touched and not is_test_role then update public.kt_pulse set at = now() where id = 1; end if;
end $function$;
revoke execute on function public.kt__apply(ops jsonb, p_stamp boolean) from public;
grant execute on function public.kt__apply(ops jsonb, p_stamp boolean) to service_role;

-- kt__conflict_guard(op jsonb, tbl text, srv_row jsonb)
CREATE OR REPLACE FUNCTION public.kt__conflict_guard(op jsonb, tbl text, srv_row jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  me_role text;
  is_test_role boolean;
begin
  /* نفس الفحوص اللي kt__apply بيعملها قبل أي كتابة. الغرض: ما نرجّعش صفًا لطرف ما يقدرش يقراه. */
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  me_role := public.kt__role();
  if me_role is null then raise exception 'حسابك مش متربط بخادم. كلّم أمين الخدمة.'; end if;
  if me_role not in ('admin', 'servant', 'test_admin') then raise exception 'دور غير معروف'; end if;
  is_test_role := me_role = 'test_admin';

  if me_role = 'servant' then
    perform public.kt__servant_check(op, public.kt__sid());
    return;
  end if;

  /* عزل المعمل، بنفس ترتيب kt__apply: أمين الاختبار ما يلمسش صفًا حقيقيًا، وغيره ما يلمسش صف اختبار */
  if is_test_role then
    if not starts_with(coalesce(op->>'id', ''), 'test-') then
      raise exception 'سجلات الاختبار لازم الـ id بتاعها يبدأ بـ test-';
    end if;
    if srv_row is not null and not public.kt__is_test(op->>'id', srv_row) then
      raise exception 'حساب الاختبار ما يقدرش يلمس سجل حقيقي';
    end if;
  else
    if starts_with(coalesce(op->>'id', ''), 'test-')
       or (srv_row is not null and public.kt__is_test(op->>'id', srv_row))
       or coalesce(op->'d'->'_test' = 'true'::jsonb, false) then
      raise exception 'سجلات الاختبار مش متاحة للحساب ده';
    end if;
  end if;
end $function$;
revoke execute on function public.kt__conflict_guard(jsonb, text, jsonb) from public;
grant execute on function public.kt__conflict_guard(jsonb, text, jsonb) to service_role;

-- kt__dist_norm(m jsonb)
CREATE OR REPLACE FUNCTION public.kt__dist_norm(m jsonb)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
AS $function$
  select jsonb_build_object(
    'segments', coalesce((select jsonb_agg(e - 'servantName' order by o) from jsonb_array_elements(coalesce(m->'segments','[]'::jsonb)) with ordinality t(e,o)), '[]'::jsonb),
    'classAssignments', coalesce((select jsonb_agg(e - 'servantName' order by o) from jsonb_array_elements(coalesce(m->'classAssignments','[]'::jsonb)) with ordinality t(e,o)), '[]'::jsonb),
    'ap', coalesce(m->'distributionApprovedAt','null'::jsonb),
    'apBy', coalesce(m->'distributionApprovedBy','null'::jsonb),
    'apHash', coalesce(m->'distributionApprovedHash','null'::jsonb))
$function$;
revoke execute on function public.kt__dist_norm(m jsonb) from public;
grant execute on function public.kt__dist_norm(m jsonb) to service_role;

-- kt__finalize_expired(p_exam_id text, p_student_id text)
CREATE OR REPLACE FUNCTION public.kt__finalize_expired(p_exam_id text DEFAULT NULL::text, p_student_id text DEFAULT NULL::text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_att record; v_exams jsonb; v_e jsonb; v_dur int; v_qs jsonb; v_n int := 0; v_ans jsonb;
begin
  select coalesce(value, '[]'::jsonb) into v_exams from public.kt_settings where key = 'exams';
  for v_att in
    select * from public.kt_exam_attempts a
     where a.submitted_at is null and a.tracked
       and (p_exam_id is null or a.exam_id = p_exam_id)
       and (p_student_id is null or a.student_id = p_student_id)
       and not public.kt__is_test(a.student_id, null)
       and not public.kt__is_test(a.exam_id, null)
       and not exists (select 1 from public.kt_students s where s.id = a.student_id
                        and public.kt__is_test(s.id, s.data))
     for update
  loop
    select x into v_e from jsonb_array_elements(v_exams) x where x->>'id' = v_att.exam_id;
    if v_e is null then continue; end if;
    v_dur := greatest(1, coalesce((v_e->>'durationMin')::int, 10));
    if now() <= v_att.started_at + make_interval(mins => v_dur) + interval '90 seconds' then continue; end if;
    v_qs := coalesce(v_e->'questions', '[]'::jsonb);
    v_ans := coalesce(v_att.answers, '{}'::jsonb);
    update public.kt_exam_attempts a
       set submitted_at = v_att.started_at + make_interval(mins => v_dur),
           score = public.kt__score(v_qs, v_ans), max_score = jsonb_array_length(v_qs),
           answers = v_ans, auto_submitted = true
     where a.id = v_att.id;
    v_n := v_n + 1;
  end loop;
  return v_n;
end $function$;
revoke execute on function public.kt__finalize_expired(p_exam_id text, p_student_id text) from public;
grant execute on function public.kt__finalize_expired(p_exam_id text, p_student_id text) to service_role;

-- kt__hidden_fields(p_tbl text, p_role text)
CREATE OR REPLACE FUNCTION public.kt__hidden_fields(p_tbl text, p_role text)
 RETURNS text[]
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
  /* الحقول اللي الدور ده مش من حقه يقراها في الجدول ده. التعريف الوحيد: kt_pull بيشيلها
     عند التحميل، وkt_apply بيستثنيها من تقرير التعارض. */
  select case
    when p_role in ('admin', 'test_admin') then array[]::text[]
    when p_tbl = 'kt_students' then array['examToken','photo','address','notes','additionalPhones','legacyPhone','legacyPhoneOwner','birthDateLegacy']
    when p_tbl = 'kt_servants' then array['phone','notes','photo']
    else array[]::text[]
  end
$function$;
revoke execute on function public.kt__hidden_fields(text, text) from public;
grant execute on function public.kt__hidden_fields(text, text) to service_role;

-- kt__token_hash(p_token text)
CREATE OR REPLACE FUNCTION public.kt__token_hash(p_token text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
  select case when p_token is null or p_token = '' then null
              else encode(sha256(convert_to(p_token, 'UTF8')), 'hex') end
$function$;
revoke execute on function public.kt__token_hash(text) from public;
grant execute on function public.kt__token_hash(text) to service_role;

-- kt__is_test(p_id text, p_data jsonb)
CREATE OR REPLACE FUNCTION public.kt__is_test(p_id text, p_data jsonb)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
  select coalesce(starts_with(p_id, 'test-'), false)
      or coalesce(p_data -> '_test' = 'true'::jsonb, false)
$function$;
revoke execute on function public.kt__is_test(p_id text, p_data jsonb) from public;
grant execute on function public.kt__is_test(p_id text, p_data jsonb) to authenticated;
grant execute on function public.kt__is_test(p_id text, p_data jsonb) to service_role;

-- kt__locked(m jsonb)
CREATE OR REPLACE FUNCTION public.kt__locked(m jsonb)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
AS $function$
  select coalesce(m->>'lifecycle','') in ('completed','legacy_approved') or coalesce(m->>'status','') = 'cancelled'
$function$;
revoke execute on function public.kt__locked(m jsonb) from public;
grant execute on function public.kt__locked(m jsonb) to anon;
grant execute on function public.kt__locked(m jsonb) to authenticated;
grant execute on function public.kt__locked(m jsonb) to service_role;

-- kt__my_grades(p_sid text)
CREATE OR REPLACE FUNCTION public.kt__my_grades(p_sid text)
 RETURNS text[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(array_agg(distinct g), array[]::text[])
    from (select unnest(public.kt__scope(m.data, p_sid)) as g from public.kt_meetings m where not public.kt__is_test(m.id, m.data)) t
$function$;
revoke execute on function public.kt__my_grades(p_sid text) from public;
grant execute on function public.kt__my_grades(p_sid text) to service_role;

-- kt__placed(m jsonb)
CREATE OR REPLACE FUNCTION public.kt__placed(m jsonb)
 RETURNS text[]
 LANGUAGE sql
 IMMUTABLE
AS $function$
  select coalesce(array_agg(distinct x), array[]::text[]) from (
    select g->>'servantId' as x from jsonb_array_elements(coalesce(m->'segments','[]'::jsonb)) g
    union all
    select c->>'servantId' from jsonb_array_elements(coalesce(m->'classAssignments','[]'::jsonb)) c
  ) t where x is not null and x <> ''
$function$;
revoke execute on function public.kt__placed(m jsonb) from public;
grant execute on function public.kt__placed(m jsonb) to anon;
grant execute on function public.kt__placed(m jsonb) to authenticated;
grant execute on function public.kt__placed(m jsonb) to service_role;

-- kt__placement_text(m jsonb, sid text)
CREATE OR REPLACE FUNCTION public.kt__placement_text(m jsonb, sid text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
AS $function$
  select trim(both ' ' from concat_ws(' · ',
    (select 'فقرة: ' || string_agg(coalesce(nullif(g->>'title',''),'بدون اسم'), '، ')
       from jsonb_array_elements(coalesce(m->'segments','[]'::jsonb)) g where g->>'servantId' = sid),
    (select 'فصل: ' || string_agg(distinct c->>'grade', '، ')
       from jsonb_array_elements(coalesce(m->'classAssignments','[]'::jsonb)) c where c->>'servantId' = sid)
  ))
$function$;
revoke execute on function public.kt__placement_text(m jsonb, sid text) from public;
grant execute on function public.kt__placement_text(m jsonb, sid text) to anon;
grant execute on function public.kt__placement_text(m jsonb, sid text) to authenticated;
grant execute on function public.kt__placement_text(m jsonb, sid text) to service_role;

-- kt__protect_student_fields()
CREATE OR REPLACE FUNCTION public.kt__protect_student_fields()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  editable text[] := array[
    'whatsappNumber','contactNumber','sameWhatsappContact','noWhatsapp',
    'phone','phoneOwner','contactSchema','phoneNeedsReview'
  ];
  -- حقول يحجبها kt_pull عن الخادم ويعيد تطبيع العميل بناءها عند التحميل
  -- (legacyPhone/legacyPhoneOwner من الرقم القديم، وadditionalPhones منه
  -- إن كان صاحبه قريبًا): الوارد منها ليس نية تعديل فلا يُرفض، ولا يُحفظ
  -- أبدًا لأن الدمج يأخذ حقول التواصل المسموحة فقط فوق المخزّن.
  rebuilt text[] := array['additionalPhones','legacyPhone','legacyPhoneOwner'];
  -- أسماء عربية للحقول المحمية المعروفة لرسالة الرفض؛ أي حقل آخر غير
  -- مسموح يُرفض باسمه كما هو (allowlist تغطي المستقبل تلقائيًا)
  labels jsonb := jsonb_build_object(
    'name','الاسم','grade','الصف الدراسي','gender','النوع',
    'education','نوع التعليم','birthDate','تاريخ الميلاد',
    'birthDateLegacy','تاريخ الميلاد القديم','address','العنوان',
    'notes','الملاحظات','active','حالة النشاط','photo','الصورة',
    'examToken','رمز المخدوم','additionalPhones','الأرقام الإضافية',
    'legacyPhone','الرقم القديم','legacyPhoneOwner','صاحب الرقم القديم',
    'createdAt','تاريخ الإضافة','id','كود المخدوم'
  );
  k text; v jsonb; changed text[] := array[]::text[];
begin
  -- العمليات الداخلية بلا جلسة بلا قيود
  if auth.uid() is null then return new; end if;
  /* حارس الصف: الصفوف المعروفة بس (أولى/تانية/تالتة ثانوي). أي قيمة تانية بترفض
     بالاسم والقيمة — كانت بتدخل من ملف Excel وتظهر بعدها كصف غير معروف، والمخدوم
     يختفي من الترقية من غير ما حد يعرف. الصف الفاضي مرفوض كمان: مخدوم بلا صف
     ما ينفعش يتحرك ولا يتخرّج.
     الحارس بيشتغل على الكتابة اللي بتغيّر الصف (أو بتضيف صف جديد) بس، وبيستثني
     كتابة الترقية والتراجع بالعلم: استرجاع مخدوم كان صفه فاضي أصلًا (التراجع
     بيشيل المفتاح) كان هيترفض من غير الاستثناء ده، وده كان هيقفل التراجع نفسه. */
  if coalesce(current_setting('kt.promotion_write', true), '') <> '1'
     and (tg_op = 'INSERT' or coalesce(new.data->>'grade', '') is distinct from coalesce(old.data->>'grade', ''))
     and coalesce(new.data->>'grade', '') not in ('أولى ثانوي', 'تانية ثانوي', 'تالتة ثانوي') then
    raise exception '«%»: الصف «%» مش من صفوف الخدمة (أولى ثانوي، تانية ثانوي، تالتة ثانوي) — صحّحه قبل الحفظ',
      coalesce(new.data->>'name', new.id),
      coalesce(nullif(new.data->>'grade', ''), '(فاضي)');
  end if;
  /* حارس الترقية — في الاتجاهين. علامة الترقية (promotionYear) هي اللي بتفرّق بين
     حالة «قبل» وحالة «بعد»: جهاز شايل الحالة بعد الترقية بيحط العلامة على صف مفيهوش
     (اتجاه ١)، وجهاز شايل الحالة قبل الترقية بيشيل العلامة من صف فيها (اتجاه ٢) —
     والاتنين إعادة كتابة لحالة قديمة فوق الحالة الحالية، فالاتنين بيترفضوا. الدالتين
     بس هما اللي بيحطّوا العلم، فبيحطوا العلامة أو بيشيلوها في نفس المعاملة.
     الحد الباقي (مذكور في §5): أمين بيعدّل صف بيسيب العلامة زي ما هي — ده تعديل
     مقصود من الشاشة، مش إعادة كتابة حالة قديمة. */
  if tg_op = 'UPDATE'
     and coalesce(current_setting('kt.promotion_write', true), '') <> '1' then
    if (new.data ? 'promotionYear') and not (old.data ? 'promotionYear') then
      raise exception '«%»: بيانات الترقية بتتكتب من زرار الترقية بس — حدّث الصفحة وجرّب تاني',
        coalesce(new.data->>'name', new.id);
    end if;
    if (old.data ? 'promotionYear') and not (new.data ? 'promotionYear') then
      raise exception '«%»: بيانات الترقية بتتشال من زرار التراجع بس — حدّث الصفحة وجرّب تاني',
        coalesce(new.data->>'name', new.id);
    end if;
  end if;
  -- أمين الخدمة: غير المعلّم بس، ممنوع يلمس طالب اختبار
  if public.kt__role() = 'admin' then
    if public.kt__is_test(new.id, new.data)
       or (tg_op = 'UPDATE' and public.kt__is_test(old.id, old.data)) then
      raise exception 'طالب الاختبار مش متاح لحساب أمين الخدمة';
    end if;
    return new;
  end if;
  -- أمين الاختبار: المعلّم بس، إعفاء كامل عليه ومنع كامل عن غيره
  if public.kt__role() = 'test_admin' then
    if tg_op = 'INSERT' then
      if not public.kt__is_test(new.id, new.data) then
        raise exception 'حساب الاختبار يقدر يضيف مخدومي اختبار بس (id يبدأ بـ test-)';
      end if;
      return new;
    end if;
    if public.kt__is_test(old.id, old.data) and public.kt__is_test(new.id, new.data) then
      return new;
    end if;
    raise exception 'حساب الاختبار يقدر يعدّل مخدومي الاختبار بس';
  end if;
  if public.kt__role() is distinct from 'servant' then
    raise exception 'دور غير معروف';
  end if;
  if tg_op = 'UPDATE' and public.kt__is_test(old.id, old.data) then
    raise exception 'طالب الاختبار مش متاح لحساب الخادم';
  end if;
  -- upsert: فحص الإنشاء على kt__servant_check وRLS، والدمج في UPDATE
  if tg_op = 'INSERT' then return new; end if;

  -- كشف محاولة تغيير حقل محمي: قيمة غير فارغة مختلفة عن المحفوظة،
  -- مع استثناء ما يصنعه تطبيع العميل حتمًا على سجل قديم ناقص الحقول
  for k, v in select e.k, e.v from jsonb_each(new.data) as e(k, v) loop
    if k = any(editable) then continue; end if;
    if k = any(rebuilt) then continue; end if;
    if v is null or v = 'null'::jsonb or v = '""'::jsonb
       or v = '[]'::jsonb or v = '{}'::jsonb then
      continue;  -- غائب فعليًا من رؤية الخادم: لا تغيير ولا مسح
    end if;
    -- gender الغائب/غير الصالح يطبّعه العميل إلى «غير محدد» عند التحميل؛
    -- الحماية على القيمة الصالحة المخزّنة فعلًا فقط
    if k = 'gender' and coalesce(old.data ->> 'gender', '')
         not in ('ولد','بنت','غير محدد') then
      continue;
    end if;
    -- active الغائب يطبّعه العميل إلى true عند التحميل؛ قلب قيمة boolean
    -- مخزّنة فعلًا (false إلى true مثلًا) يبقى محاولة تغيير مرفوضة
    if k = 'active' and jsonb_typeof(old.data -> 'active')
         is distinct from 'boolean' then
      continue;
    end if;
    -- id الغائب من المخزّن يولّده العميل عند التحميل، وnew.id يُفرض من
    -- old.id أدناه؛ تغيير id مخزّن فعلًا يبقى مرفوضًا
    if k = 'id' and not (old.data ? 'id') then
      continue;
    end if;
    if (old.data -> k) is distinct from v then
      changed := changed || coalesce(labels ->> k, k);
    end if;
  end loop;

  if array_length(changed, 1) is not null then
    raise exception 'مش مسموح لك تعدّل % — دي بيانات بيعدّلها أمين الخدمة بس. تقدر تصحح أرقام التواصل بس.',
      array_to_string(changed, ' و');
  end if;

  -- الدمج كما كان: المحفوظ أساس، وحقول التواصل المسموحة من العميل
  new.data := old.data || coalesce(
    (select jsonb_object_agg(e.k, e.v) from jsonb_each(new.data) as e(k, v) where e.k = any(editable)),
    '{}'::jsonb);
  new.id := old.id;
  return new;
end $function$;
revoke execute on function public.kt__protect_student_fields() from public;
grant execute on function public.kt__protect_student_fields() to service_role;

-- kt__role()
CREATE OR REPLACE FUNCTION public.kt__role()
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select p.role from public.kt_profiles p where p.user_id = auth.uid() and p.active
$function$;
revoke execute on function public.kt__role() from public;
grant execute on function public.kt__role() to authenticated;
grant execute on function public.kt__role() to service_role;

-- kt__round_has(p_student_id text, p_sid text)
CREATE OR REPLACE FUNCTION public.kt__round_has(p_student_id text, p_sid text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  /* هل المخدوم ده متوزّع على الخادم ده في جولة افتقاد مفتوحة؟ ده أساس صلاحية الخادم
     في الجولة: التوزيع نفسه هو الإذن، مش صفوفه في توزيعات الاجتماعات. */
  select exists (
    select 1
      from public.kt_round_items i
      join public.kt_rounds r on r.id = i.data->>'roundId'
     where coalesce(p_sid, '') <> ''
       and i.data->>'studentId' = p_student_id
       and i.data->>'servantId' = p_sid
       and coalesce(r.data->>'status', '') = 'open'
       and not public.kt__is_test(i.id, i.data)
       and not public.kt__is_test(r.id, r.data))
$function$;
revoke execute on function public.kt__round_has(text, text) from public;
revoke execute on function public.kt__round_has(text, text) from anon;
revoke execute on function public.kt__round_has(text, text) from authenticated;
grant execute on function public.kt__round_has(text, text) to service_role;

-- kt__scope(m jsonb, sid text)
CREATE OR REPLACE FUNCTION public.kt__scope(m jsonb, sid text)
 RETURNS text[]
 LANGUAGE sql
 IMMUTABLE
AS $function$
  select case
    when sid is null or sid = '' then array[]::text[]
    when exists (select 1 from jsonb_array_elements(coalesce(m->'classAssignments','[]'::jsonb)) c where c->>'servantId' = sid)
      then array(select distinct c->>'grade' from jsonb_array_elements(coalesce(m->'classAssignments','[]'::jsonb)) c where c->>'servantId' = sid)
    when jsonb_array_length(coalesce(m->'classAssignments','[]'::jsonb)) = 0
         and exists (select 1 from jsonb_array_elements(coalesce(m->'segments','[]'::jsonb)) g where g->>'servantId' = sid)
      then array['أولى ثانوي','تانية ثانوي','تالتة ثانوي']
    else array[]::text[] end
$function$;
revoke execute on function public.kt__scope(m jsonb, sid text) from public;
grant execute on function public.kt__scope(m jsonb, sid text) to anon;
grant execute on function public.kt__scope(m jsonb, sid text) to authenticated;
grant execute on function public.kt__scope(m jsonb, sid text) to service_role;

-- kt__score(p_qs jsonb, p_ans jsonb)
CREATE OR REPLACE FUNCTION public.kt__score(p_qs jsonb, p_ans jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
declare
  v_i int; v_q jsonb; v_score int := 0; v_n int;
begin
  v_n := jsonb_array_length(coalesce(p_qs, '[]'::jsonb));
  for v_i in 0 .. greatest(v_n - 1, 0) loop
    v_q := p_qs -> v_i;
    if v_q is null then continue; end if;
    if (p_ans ->> v_i::text) is not null and (p_ans ->> v_i::text) ~ '^[0-9]+$'
       and (p_ans ->> v_i::text)::int = coalesce((v_q->>'correct')::int, -1) then
      v_score := v_score + 1;
    end if;
  end loop;
  return v_score;
end $function$;
revoke execute on function public.kt__score(p_qs jsonb, p_ans jsonb) from public;
grant execute on function public.kt__score(p_qs jsonb, p_ans jsonb) to authenticated;
grant execute on function public.kt__score(p_qs jsonb, p_ans jsonb) to service_role;

-- kt__servant_check(op jsonb, sid text)
CREATE OR REPLACE FUNCTION public.kt__servant_check(op jsonb, sid text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  s text := op->>'s'; o text := op->>'o';
  m jsonb; d jsonb; old jsonb; grade text; grades text[]; stu jsonb;
  -- إعدادات تشغيلية يسمح للخادم بكتابتها (قوالب وطابور ورسائل جروب)
  settings_write text[] := array[
    'followupTemplate','outreachQueue','outreachLastTemplate','outreachServantId',
    'birthdayTemplates','birthdayDefaultTemplateId',
    'groupMsgs','groupSent','customOccasions','showSaints'
  ];
begin
  if o not in ('put','del') then raise exception 'الاستعادة والمسح لأمين الخدمة بس'; end if;
  if sid is null or sid = '' then raise exception 'حسابك مش متربط بخادم. كلّم أمين الخدمة.'; end if;
  grades := public.kt__my_grades(sid);

  -- عزل test-lab: الخادم لا يلمس سجل اختبار ولا مرجع اختبار أبدًا
  if starts_with(coalesce(op->>'id', ''), 'test-')
     or starts_with(coalesce(op->>'id', ''), 'test:')
     or coalesce(op->'d'->'_test' = 'true'::jsonb, false)
     or starts_with(coalesce(op->'d'->>'meetingId', ''), 'test-')
     or starts_with(coalesce(op->'d'->>'studentId', ''), 'test-')
     or starts_with(coalesce(op->'d'->>'servantId', ''), 'test-') then
    raise exception 'بيانات الاختبار مش متاحة لحساب الخادم';
  end if;

  if s = 'metadata' then
    if o = 'put' and (op->>'id') in ('lastSave','dataVersion') then return; end if;
    raise exception 'مفيش صلاحية للعملية دي (أمين الخدمة بس)';
  end if;

  if s = 'settings' then
    -- قبل كده كان مسموحًا بأي إعداد عدا managerPin، بما فيه exams وcontests
    if (op->>'id') = any(settings_write) then return; end if;
    raise exception 'الإعداد ده لأمين الخدمة بس';
  end if;

  if s = 'attendance' then
    if o = 'put' then
      d := op->'d';
      if d is null or (d->>'meetingId') is null or (d->>'studentId') is null then raise exception 'سجل حضور ناقص'; end if;
      if coalesce(d->>'status','') not in ('present','absent','excused') then raise exception 'حالة حضور غير صالحة'; end if;
      select data into m from public.kt_meetings where id = d->>'meetingId';
      select data into stu from public.kt_students where id = d->>'studentId';
      if public.kt__is_test(d->>'meetingId', m) or public.kt__is_test(d->>'studentId', stu) then
        raise exception 'بيانات الاختبار مش متاحة لحساب الخادم';
      end if;
      grade := stu->>'grade';
    else
      select data into old from public.kt_attendance where id = op->>'id';
      if old is null then return; end if;
      if public.kt__is_test(op->>'id', old) then raise exception 'بيانات الاختبار مش متاحة لحساب الخادم'; end if;
      select data into m from public.kt_meetings where id = old->>'meetingId';
      select data->>'grade' into grade from public.kt_students where id = old->>'studentId';
    end if;
    if m is null then raise exception 'الاجتماع غير موجود'; end if;
    if public.kt__locked(m) then raise exception 'الاجتماع مُنهى أو ملغي ولا يقبل تعديل الحضور'; end if;
    -- الحضور لطالب من صفوف الخادم في هذا الاجتماع تحديدًا
    if grade is not null and grade = any(public.kt__scope(m, sid)) then return; end if;
    /* FIX-002 (حضور زائر بالـ QR): سجل الحضور لا يحمل علامة مصدر، فالمسح
       والحفظ اليدوي متماثلان على السيرفر. أضيق قبول ممكن: «حاضر» فقط،
       لطالب موجود ونشط، صفّه من فصول هذا الاجتماع (أو صف الاجتماع نفسه،
       أو الاجتماع غير مقسم بفصول)، والخادم موزع على الاجتماع والاجتماع
       مفتوح (القفل مفحوص فوق). الغياب/الاعتذار/الحذف خارج النطاق يبقى
       مرفوضًا، وواجهة الحفظ اليدوي أصلًا لا تعرض إلا طلاب النطاق. */
    if o = 'put' and coalesce(d->>'status','') = 'present'
       and stu is not null and coalesce((stu->>'active')::boolean, true)
       and sid = any(public.kt__placed(m))
       and (jsonb_array_length(coalesce(m->'classAssignments','[]'::jsonb)) = 0
            or grade = any(array(select distinct ca->>'grade'
                                  from jsonb_array_elements(coalesce(m->'classAssignments','[]'::jsonb)) ca))
            or (coalesce(m->>'grade','') <> '' and grade = m->>'grade')) then
      return;
    end if;
    raise exception 'مش مسموح لك تسجل حضور المخدوم ده (مش من فصلك في الاجتماع ده)';
  end if;

  if s = 'meetings' then
    if o <> 'put' then raise exception 'حذف الاجتماعات لأمين الخدمة بس'; end if;
    d := op->'d';
    select data into old from public.kt_meetings where id = op->>'id';
    if old is null or d is null then raise exception 'إنشاء الاجتماعات لأمين الخدمة بس'; end if;
    if public.kt__is_test(op->>'id', old) then raise exception 'بيانات الاختبار مش متاحة لحساب الخادم'; end if;
    if not (sid = any(public.kt__placed(old))) then raise exception 'مش مسموح لك تعدّل الاجتماع ده'; end if;
    if public.kt__locked(old) then raise exception 'الاجتماع مُنهى ولا يقبل تعديل'; end if;
    -- الجديد: لا يتغير إلا lifecycle وattendanceCompletedAt (نتيجة تسجيل الحضور)
    if (old - 'lifecycle' - 'attendanceCompletedAt') <> (d - 'lifecycle' - 'attendanceCompletedAt') then
      raise exception 'بيانات الاجتماع والتوزيعة بيعدّلها أمين الخدمة بس';
    end if;
    if coalesce(d->>'lifecycle','') not in ('preparing','distribution_ready','in_progress') then
      raise exception 'إنهاء الاجتماع واعتماده لأمين الخدمة بس';
    end if;
    return;
  end if;

  if s = 'students' then
    -- لا إنشاء ولا حذف؛ تعديل سجل موجود داخل النطاق فقط.
    -- الحقول المسموح تغييرها فعليًا يفرضها trigger الحماية في القسم 2.
    if o <> 'put' then raise exception 'حذف المخدومين لأمين الخدمة بس'; end if;
    select data into old from public.kt_students where id = op->>'id';
    if old is null then raise exception 'إضافة المخدومين لأمين الخدمة بس'; end if;
    if public.kt__is_test(op->>'id', old) then raise exception 'بيانات الاختبار مش متاحة لحساب الخادم'; end if;
    if not (coalesce(old->>'grade','') = any(grades)) then
      raise exception 'المخدوم ده مش من نطاقك';
    end if;
    return;
  end if;

  if s = 'outreach' then
    if o = 'put' then
      d := op->'d';
      if d is null or (d->>'studentId') is null then raise exception 'سجل افتقاد ناقص'; end if;
      if exists (select 1 from public.kt_students s where s.id = d->>'studentId'
                  and public.kt__is_test(s.id, s.data)) then
        raise exception 'بيانات الاختبار مش متاحة لحساب الخادم';
      end if;
      select data->>'grade' into grade from public.kt_students where id = d->>'studentId';
      /* نطاق الخادم: صفوفه من توزيعات الاجتماعات، أو مخدوم متوزّع عليه في جولة افتقاد
         مفتوحة (kt__round_has). الجولة نفسها هي الإذن، مش صفوفه في الاجتماعات. */
      if grade is null then raise exception 'المخدوم ده مش من نطاقك'; end if;
      if not (grade = any(grades)) and not public.kt__round_has(d->>'studentId', sid) then
        raise exception 'المخدوم ده مش من نطاقك';
      end if;
      -- تحديث سجل موجود: لازم يكون لنفس المخدوم (لا نقل سجل لمخدوم آخر)
      select data into old from public.kt_outreach where id = op->>'id';
      if old is not null and coalesce(old->>'studentId','') <> (d->>'studentId') then
        raise exception 'مش مسموح تنقل سجل افتقاد لمخدوم تاني';
      end if;
      return;
    else
      -- الحذف لسجلات الخادم نفسه فقط (تراجع عن تسجيله)، لا مسح تاريخ غيره
      select data into old from public.kt_outreach where id = op->>'id';
      if old is null then return; end if;
      if public.kt__is_test(op->>'id', old) then raise exception 'بيانات الاختبار مش متاحة لحساب الخادم'; end if;
      if coalesce(old->>'recordedByUid','') = auth.uid()::text
         or coalesce(old->>'by','') = sid then return; end if;
      raise exception 'مش مسموح تحذف سجل افتقاد سجّله غيرك';
    end if;
  end if;

  if s = 'rounds' then
    raise exception 'جولات الافتقاد لأمين الخدمة بس';
  end if;

  if s = 'roundItems' then
    /* الخادم بيكتب بند جولته هو بس، وجولة مفتوحة، وحقول الحالة والملاحظة بس.
       مين مكلّف بمين، ومين شايل البند، ما يتغيّرش من الخادم: التوزيع نهائي. */
    if o <> 'put' then raise exception 'حذف بنود الجولة لأمين الخدمة بس'; end if;
    d := op->'d';
    if d is null then raise exception 'بند جولة ناقص'; end if;
    select data into old from public.kt_round_items where id = op->>'id';
    if old is null then raise exception 'بنود الجولة بتتضاف من أمين الخدمة'; end if;
    if public.kt__is_test(op->>'id', old) then raise exception 'بيانات الاختبار مش متاحة لحساب الخادم'; end if;
    if coalesce(old->>'servantId','') <> sid then raise exception 'البند ده مش عليك'; end if;
    if coalesce(d->>'servantId','') <> sid
       or coalesce(d->>'studentId','') <> coalesce(old->>'studentId','')
       or coalesce(d->>'roundId','') <> coalesce(old->>'roundId','') then
      raise exception 'توزيع الجولة بيعدّله أمين الخدمة بس';
    end if;
    select data into m from public.kt_rounds where id = old->>'roundId';
    if m is null then raise exception 'الجولة غير موجودة'; end if;
    if public.kt__is_test(old->>'roundId', m) then raise exception 'بيانات الاختبار مش متاحة لحساب الخادم'; end if;
    if coalesce(m->>'status','') <> 'open' then raise exception 'الجولة دي اتقفلت، مش ينفع تعدّل فيها'; end if;
    if coalesce(d->>'status','') not in ('pending','visited','unreachable') then
      raise exception 'حالة افتقاد غير صالحة';
    end if;
    if coalesce(d->>'method','') not in ('','whatsapp','call','visit') then
      raise exception 'طريقة افتقاد غير صالحة';
    end if;
    if coalesce(d->>'status','') = 'unreachable' and btrim(coalesce(d->>'reason','')) = '' then
      raise exception 'سبب تعذّر الوصول مطلوب';
    end if;
    if length(coalesce(d->>'note','')) > 300 then raise exception 'الملاحظة أطول من ٣٠٠ حرف'; end if;
    return;
  end if;

  -- servants وauditLog وأي مخزن آخر: ممنوع تمامًا على الخادم
  raise exception 'مفيش صلاحية للعملية دي (أمين الخدمة بس)';
end $function$;
revoke execute on function public.kt__servant_check(op jsonb, sid text) from public;
grant execute on function public.kt__servant_check(op jsonb, sid text) to service_role;

-- kt__sid()
CREATE OR REPLACE FUNCTION public.kt__sid()
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select p.servant_id from public.kt_profiles p where p.user_id = auth.uid() and p.active
$function$;
revoke execute on function public.kt__sid() from public;
grant execute on function public.kt__sid() to authenticated;
grant execute on function public.kt__sid() to service_role;

-- kt__student_by_token(p_token text)
CREATE OR REPLACE FUNCTION public.kt__student_by_token(p_token text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  sid text; fails int; total int; hdr text; v_src text;
begin
  /* المصدر: آخر عنوان في سلسلة x-forwarded-for، متخزّن كبصمة (12 hex) مش كنص خام.
     آخر عنوان مش أوله بقصد: لو الـgateway بيستبدل القيمة دي هي اللي شافها هو، ولو
     بيضيف عليها فالقيمة اللي بيحطها هو بتبقى في الآخر وأي قيمة يبعتها العميل بتفضل
     على الشمال فمش بتأثر على التقسيم. لو الهيدر مش موجود كله بيتحسب تحت 'unknown'. */
  begin
    hdr := coalesce(nullif(current_setting('request.headers', true), '')::jsonb->>'x-forwarded-for', '');
  exception when others then
    hdr := '';
  end;
  v_src := left(md5(coalesce(nullif(trim(regexp_replace(hdr, '^.*,', '')), ''), 'unknown')), 12);
  /* البحث الأول، والعدّ على مسار الفشل بس: الحدّ بيمنع التخمين، وما بيمنعش مخدوم
     معاه رمز صحيح إنه يفتح صفحته. قبل كده كان العدّ قبل البحث، فلمّا يعدّي الإجمالي
     السقف كان المخدوم الصح بياخد «busy» برضه. */
  if p_token is not null and p_token ~ '^[A-Za-z0-9_\-]{16,80}$' then
    select t.student_id into sid from public.kt_student_tokens t where t.token = p_token and not t.disabled;
  end if;
  -- طالب الاختبار مالوش صفحة مخدوم ولا امتحان: التوكن يتعامل كأنه غلط
  if sid is not null and (public.kt__is_test(sid, null)
       or exists (select 1 from public.kt_students s where s.id = sid
                   and public.kt__is_test(s.id, s.data))) then
    sid := null;
  end if;
  if sid is null then
    /* هنا بس بيتحسب الفشل: لكل مصدر، وسقف عام أعلى بكتير (600 في الدقيقة) بيمسك اللي
       بيلفّ المصادر. السقف ده كمان على الفشل بس، فمخدوم معاه رمز صحيح بيدخل في أي وقت. */
    select count(*) filter (where f.src = v_src), count(*) into fails, total
      from public.kt_token_failures f
     where f.at > now() - interval '1 minute';
    if total > 600 then raise exception 'busy'; end if;
    if fails > 40 then raise exception 'busy'; end if;
    insert into public.kt_token_failures (at, src) values (now(), v_src);
    delete from public.kt_token_failures where at < now() - interval '1 day';
    perform pg_sleep(0.4);
    return null;
  end if;
  update public.kt_student_tokens t set last_used_at = now() where t.student_id = sid;
  return sid;
end $function$;
revoke execute on function public.kt__student_by_token(p_token text) from public;
grant execute on function public.kt__student_by_token(p_token text) to authenticated;
grant execute on function public.kt__student_by_token(p_token text) to service_role;

-- kt__test_marker_guard()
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

-- kt_apply(ops jsonb)
CREATE OR REPLACE FUNCTION public.kt_apply(ops jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  op jsonb;
  tbl text;
  keep jsonb := '[]'::jsonb;
  revs jsonb := '[]'::jsonb;
  conflicts jsonb := '[]'::jsonb;
  ignored jsonb := '[]'::jsonb;
  blind jsonb := '[]'::jsonb;
  cur_rev bigint;
  cur_data jsonb;
  base bigint;
  touched jsonb;
  touched_server jsonb;
  k text;
  differs boolean;
  missing_keys boolean;
  my_mark timestamptz;
  their_mark timestamptz;
  me_role text;
  hidden text[];
  n_read integer;
  scan_sid text;
begin
  me_role := public.kt__role();
  for op in select * from jsonb_array_elements(ops) loop
    tbl := case op->>'s'
      when 'servants' then 'kt_servants' when 'students' then 'kt_students'
      when 'meetings' then 'kt_meetings' when 'attendance' then 'kt_attendance'
      when 'outreach' then 'kt_outreach'
      when 'rounds' then 'kt_rounds' when 'roundItems' then 'kt_round_items'
      else null end;

    if tbl is null then
      keep := keep || jsonb_build_array(op);
      continue;
    end if;

    /* FIX-058: الصف ده اتمسح على جهاز تاني. الكتابة اللي جاية من طابور جهاز
       لسه شايف الصف القديم ما تعملوش من جديد — تترفض بالسبب، والعميل يعزلها
       ويوري السبب. الاستعادة الصريحة (restore) هي الوحيدة اللي بتعدّي. */
    /* الاستعادة الصريحة صلاحية أمين الخدمة وحساب الاختبار بس — الخادم ما يقدرش
       يمسح أثر حذف ويعيد إنشاء صف بنفسه. */
    if coalesce(op->>'restore','false') = 'true'
       and coalesce(public.kt__role(), '') not in ('admin', 'test_admin') then
      raise exception 'الاستعادة لأمين الخدمة بس';
    end if;

    if coalesce(op->>'o','') = 'put'
       and coalesce(op->>'restore','false') <> 'true'
       and tbl not in ('kt_settings', 'kt_metadata') then
      select t.rev into cur_rev from public.kt_tombstones t
        where t.store = op->>'s' and t.id = op->>'id';
      if found then
        /* نفس فحص الصلاحية اللي أي كتابة بتعدّي عليه — قبل بناء صف التعارض */
        perform public.kt__conflict_guard(op, tbl, null);
        conflicts := conflicts || jsonb_build_array(jsonb_build_object(
          'store', op->>'s', 'id', op->>'id', 'rev', coalesce(cur_rev, 0),
          'why', 'deleted-on-another-device',
          'partial', true, 'fields', '[]'::jsonb, 'server', jsonb_build_object(),
          'at', to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')));
        continue;
      end if;
    end if;

    /* كارت اتقرأ بالـ QR: العميل بيبعت بصمة الرمز (مش الرمز نفسه)، والسيرفر بيتأكد إن الكارت
       بتاع نفس المخدوم قبل أي كتابة. الرمز نفسه عمره ما بيرجع في أي رد، ولا بيتخزن على جهاز
       الخادم — ده اللي بيخلّي كارنيه مخدوم ما يبقاش مفتاح دخول على جهاز حد تاني. */
    if coalesce(op->>'th', '') <> '' then
      if tbl is distinct from 'kt_attendance' then
        raise exception 'بصمة الكارنيه بتتقبل في الحضور بس';
      end if;
      select s.id into scan_sid from public.kt_students s
        where public.kt__token_hash(s.data->>'examToken') = op->>'th'
          and not public.kt__is_test(s.id, s.data)
        limit 1;
      if scan_sid is null then
        raise exception 'الكارنيه ده مش معروف — امسحه تاني، أو اختار الاسم من الكشف';
      end if;
      if coalesce(op->'d'->>'studentId', '') <> '' and (op->'d'->>'studentId') <> scan_sid then
        raise exception 'الكارنيه مش بتاع المخدوم اللي في السجل';
      end if;
      op := jsonb_set(op, '{d,studentId}', to_jsonb(scan_sid));
    end if;

    /* حذف: أساس قديم معناه الصف اتغيّر بعد ما المستخدم شافه — ما يتمسحش بصمت */
    if coalesce(op->>'o','') = 'del' then
      execute format('select rev, data from public.%I where id = $1', tbl) into cur_rev, cur_data using (op->>'id');
      if cur_rev is not null and op->'baseRev' is not null and jsonb_typeof(op->'baseRev') <> 'null' then
        begin base := (op->>'baseRev')::bigint; exception when others then base := null; end;
        if base is not null and base < cur_rev then
          perform public.kt__conflict_guard(op, tbl, cur_data);
          conflicts := conflicts || jsonb_build_array(jsonb_build_object(
            'store', op->>'s', 'id', op->>'id', 'rev', cur_rev, 'why', 'edited-after-delete',
            'partial', true, 'readable', 0, 'fields', '[]'::jsonb, 'server', jsonb_build_object(),
            'at', to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')));
          continue;
        end if;
      end if;
      keep := keep || jsonb_build_array(op);
      continue;
    end if;

    if coalesce(op->>'o','') <> 'put' then
      keep := keep || jsonb_build_array(op);
      continue;
    end if;

    /* الحضور بيتدمج بـ(الاجتماع، المخدوم) في kt__apply، فالمقارنة لازم تكون بنفس المفتاح */
    if tbl = 'kt_attendance' then
      execute format('select rev, data from public.%I where id = $1 or (data->>''meetingId'' = $2 and data->>''studentId'' = $3) order by rev desc limit 1', tbl)
        into cur_rev, cur_data using (op->>'id'), (op->'d'->>'meetingId'), (op->'d'->>'studentId');
      begin
        my_mark := (op->>'markedAt')::timestamptz;
      exception when others then
        my_mark := null;
      end;
      begin
        /* الصف المطابق ممكن يكون بـid تاني (الدمج بالزوج)، فالرجوع للعمود لازم يبقى على الصف المطابق نفسه */
        their_mark := coalesce((cur_data->>'markedAt')::timestamptz, (select marked_at from public.kt_attendance where id = coalesce(cur_data->>'id', op->>'id')));
      exception when others then
        their_mark := null;
      end;
      if my_mark is not null and their_mark is not null and my_mark < their_mark then
        /* نفس الفحص قبل أي بيانات: وقت العلامة المحفوظة على السيرفر معلومة عن الصف */
        perform public.kt__conflict_guard(op, tbl, cur_data);
        ignored := ignored || jsonb_build_array(jsonb_build_object(
          'store', op->>'s', 'id', op->>'id', 'mine', op->>'markedAt', 'theirs', their_mark, 'why', 'older-mark'));
        continue;
      end if;
    else
      execute format('select rev, data from public.%I where id = $1', tbl) into cur_rev, cur_data using (op->>'id');
    end if;

    if op->'baseRev' is null or jsonb_typeof(op->'baseRev') = 'null' then
      blind := blind || jsonb_build_array(jsonb_build_object('store', op->>'s', 'id', op->>'id'));
      keep := keep || jsonb_build_array(op);
      continue;
    end if;

    begin
      base := (op->>'baseRev')::bigint;
    exception when others then
      base := null;
    end;
    if base is null then
      blind := blind || jsonb_build_array(jsonb_build_object('store', op->>'s', 'id', op->>'id', 'why', 'bad-base'));
      keep := keep || jsonb_build_array(op);
      continue;
    end if;
    if cur_rev is null or base >= cur_rev then
      keep := keep || jsonb_build_array(op);
      continue;
    end if;

    /* السؤال مش «العملية بتكتب إيه» لكن «الدور ده يقرا إيه». الحقول المحجوبة عن الدور
       (kt__hidden_fields، نفس اللي kt_pull بيشيلها) ما بتدخلش المقارنة أصلًا: مش بتعمل
       تعارض، ومش بترجع بقيمتها، وما ينفعش تتسأل عنها لتخمين قيمتها. */
    hidden := public.kt__hidden_fields(tbl, coalesce(me_role, ''));
    touched := coalesce(op->'d', '{}'::jsonb);
    differs := false;
    for k in select jsonb_object_keys(touched) loop
      if k = any(hidden) then continue; end if;
      if coalesce(cur_data->k, 'null'::jsonb) is distinct from touched->k then differs := true; exit; end if;
    end loop;
    /* الاستبدال الكامل بيمسح أي مفتاح مش موجود في العملية: لو الصف على السيرفر فيه مفاتيح
       العملية مش شايلها، ده مش دمج — ده فقد مفتاح، ولازم يبقى تعارض. الحقول المحجوبة مستثناة:
       مش من حق الدور يشوفها، والـtrigger بيرجّعها من المخزّن في أي حال. */
    missing_keys := exists (select 1 from jsonb_object_keys(cur_data) k2
                             where not (k2 = any(hidden)) and not (touched ? k2));

    if differs or missing_keys then
      /* الصلاحية قبل أي بيانات: من غير كده العميل يقرا صفًا ما يقدرش يقراه */
      perform public.kt__conflict_guard(op, tbl, cur_data);
      select coalesce(jsonb_object_agg(k3, cur_data->k3), '{}'::jsonb) into touched_server
        from jsonb_object_keys(touched) k3
       where not (k3 = any(hidden));
      select count(*) into n_read from jsonb_object_keys(touched) k4 where not (k4 = any(hidden));
      conflicts := conflicts || jsonb_build_array(jsonb_build_object(
        'store', op->>'s', 'id', op->>'id', 'rev', cur_rev,
        'why', case when differs then 'field' else 'missing-keys' end,
        'partial', true,
        'fields', (select coalesce(jsonb_agg(k4), '[]'::jsonb) from jsonb_object_keys(touched) k4
                    where not (k4 = any(hidden))),
        'server', touched_server,
        'readable', n_read,
        'at', to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')));
      continue;
    end if;
    keep := keep || jsonb_build_array(op);
  end loop;

  if jsonb_array_length(keep) > 0 then
    perform public.kt__apply(keep, true);
    for op in select * from jsonb_array_elements(keep) loop
      tbl := case op->>'s'
        when 'servants' then 'kt_servants' when 'students' then 'kt_students'
        when 'meetings' then 'kt_meetings' when 'attendance' then 'kt_attendance'
        when 'outreach' then 'kt_outreach'
        when 'rounds' then 'kt_rounds' when 'roundItems' then 'kt_round_items'
        else null end;
      if tbl is null or coalesce(op->>'o','') <> 'put' then continue; end if;
      cur_rev := null;
      execute format('select rev from public.%I where id = $1', tbl) into cur_rev using (op->>'id');
      revs := revs || jsonb_build_array(jsonb_build_object('store', op->>'s', 'id', op->>'id', 'rev', coalesce(cur_rev, 0)));
    end loop;
  end if;

  return jsonb_build_object(
    'ok', true,
    'ops', jsonb_array_length(ops),
    'applied', jsonb_array_length(keep),
    'revs', revs,
    'conflicts', conflicts,
    'ignored', ignored,
    'unknownBase', blind);
end $function$;
revoke execute on function public.kt_apply(ops jsonb) from public;
grant execute on function public.kt_apply(ops jsonb) to authenticated;
grant execute on function public.kt_apply(ops jsonb) to service_role;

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

-- kt_exam_rank(p_token text, p_exam_id text)
CREATE OR REPLACE FUNCTION public.kt_exam_rank(p_token text, p_exam_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_sid text; v_cs jsonb; v_c jsonb; v_pub jsonb; v_me jsonb; v_t jsonb;
begin
  v_sid := public.kt__student_by_token(p_token);
  if v_sid is null then return jsonb_build_object('error', 'bad_token'); end if;
  if not exists (select 1 from public.kt_exam_attempts a where a.student_id = v_sid and a.exam_id = p_exam_id and a.submitted_at is not null) then
    return jsonb_build_object('ranked', false);
  end if;
  select coalesce(value, '[]'::jsonb) into v_cs from public.kt_settings where key = 'contests';
  if jsonb_typeof(v_cs) <> 'array' then return jsonb_build_object('ranked', false); end if;
  select c into v_c from jsonb_array_elements(v_cs) c
   where exists (select 1 from jsonb_array_elements(coalesce(c->'exams', '[]'::jsonb)) e
                  where coalesce((e->>'online')::boolean, false) and e->>'examId' = p_exam_id)
   limit 1;
  if v_c is null then return jsonb_build_object('ranked', false); end if;
  v_pub := v_c->'pub';
  if v_pub is null or jsonb_typeof(v_pub->'r') <> 'object' then
    return jsonb_build_object('ranked', false, 'contest', v_c->>'name');
  end if;
  v_me := v_pub->'r'->v_sid;
  if v_me is null then return jsonb_build_object('ranked', false, 'contest', v_c->>'name', 'at', v_pub->>'at'); end if;
  v_t := v_pub->'t'->v_sid;
  return jsonb_build_object('ranked', true, 'contest', v_c->>'name', 'at', v_pub->>'at',
    'rank', (v_me->>0)::int, 'points', (v_me->>1)::numeric, 'ahead', (v_me->>2)::int, 'of', (v_pub->>'n')::int,
    'team', case when v_t is null then null else jsonb_build_object('rank', (v_t->>0)::int, 'of', (v_t->>1)::int, 'name', v_t->>2) end);
end $function$;
revoke execute on function public.kt_exam_rank(p_token text, p_exam_id text) from public;
grant execute on function public.kt_exam_rank(p_token text, p_exam_id text) to anon;
grant execute on function public.kt_exam_rank(p_token text, p_exam_id text) to authenticated;
grant execute on function public.kt_exam_rank(p_token text, p_exam_id text) to service_role;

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

-- kt_exam_save(p_token text, p_attempt_id uuid, p_answers jsonb)
CREATE OR REPLACE FUNCTION public.kt_exam_save(p_token text, p_attempt_id uuid, p_answers jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_sid text; v_att record; v_exams jsonb; v_e jsonb; v_dur int; v_clean jsonb; v_merged jsonb; v_left int;
begin
  v_sid := public.kt__student_by_token(p_token);
  if v_sid is null then return jsonb_build_object('error', 'bad_token'); end if;
  select * into v_att from public.kt_exam_attempts a where a.id = p_attempt_id and a.student_id = v_sid;
  if v_att is null then raise exception 'not_found'; end if;
  if v_att.submitted_at is not null then raise exception 'attempt_used'; end if;
  select coalesce(value, '[]'::jsonb) into v_exams from public.kt_settings where key = 'exams';
  select x into v_e from jsonb_array_elements(v_exams) x where x->>'id' = v_att.exam_id;
  if v_e is null then raise exception 'not_found'; end if;
  v_dur := greatest(1, coalesce((v_e->>'durationMin')::int, 10));
  if now() > v_att.started_at + make_interval(mins => v_dur) + interval '90 seconds' then raise exception 'late'; end if;
  if p_answers is null or jsonb_typeof(p_answers) <> 'object' or length(p_answers::text) > 20000 then raise exception 'bad_input'; end if;
  -- نخلّي بس المفاتيح الرقمية (إجابات) و_meta
  select coalesce(jsonb_object_agg(k, v), '{}'::jsonb) into v_clean
    from jsonb_each(p_answers) as t(k, v)
   where (k ~ '^[0-9]{1,3}$' and jsonb_typeof(v) = 'number') or k = '_meta';
  v_merged := coalesce(v_att.answers, '{}'::jsonb) || v_clean;
  update public.kt_exam_attempts a set answers = v_merged, tracked = true where a.id = v_att.id;
  v_left := greatest(0, floor(extract(epoch from (v_att.started_at + make_interval(mins => v_dur) - now())))::int);
  return jsonb_build_object('ok', true, 'secondsLeft', v_left);
end $function$;
revoke execute on function public.kt_exam_save(p_token text, p_attempt_id uuid, p_answers jsonb) from public;
grant execute on function public.kt_exam_save(p_token text, p_attempt_id uuid, p_answers jsonb) to anon;
grant execute on function public.kt_exam_save(p_token text, p_attempt_id uuid, p_answers jsonb) to authenticated;
grant execute on function public.kt_exam_save(p_token text, p_attempt_id uuid, p_answers jsonb) to service_role;

-- kt_exam_start(p_token text, p_exam_id text)
CREATE OR REPLACE FUNCTION public.kt_exam_start(p_token text, p_exam_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_sid text; v_s jsonb; v_exams jsonb; v_e jsonb; v_att_id uuid; v_dur int; v_today text;
  v_att record; v_left int; v_resumed boolean := false; v_answers jsonb := '{}'::jsonb;
begin
  v_sid := public.kt__student_by_token(p_token);
  if v_sid is null then return jsonb_build_object('error', 'bad_token'); end if;
  select data into v_s from public.kt_students where id = v_sid;
  select coalesce(value, '[]'::jsonb) into v_exams from public.kt_settings where key = 'exams';
  select x into v_e from jsonb_array_elements(v_exams) x where x->>'id' = p_exam_id;
  if v_e is null then raise exception 'not_found'; end if;
  v_dur := greatest(1, coalesce((v_e->>'durationMin')::int, 10));
  perform public.kt__finalize_expired(p_exam_id, v_sid);
  select * into v_att from public.kt_exam_attempts a where a.student_id = v_sid and a.exam_id = p_exam_id;
  if found then
    -- محاولة موجودة: لو اتسلّمت ممنوع، لو لسه شغّالة (والوقت ما خلصش) نكمّلها
    if v_att.submitted_at is not null then raise exception 'attempt_used'; end if;
    v_left := floor(extract(epoch from (v_att.started_at + make_interval(mins => v_dur) - now())))::int;
    if v_left <= 0 then raise exception 'attempt_used'; end if;
    v_att_id := v_att.id; v_resumed := true; v_answers := coalesce(v_att.answers, '{}'::jsonb);
  else
    v_today := to_char(now() at time zone 'Africa/Cairo', 'YYYY-MM-DD');
    if coalesce(v_e->>'grade','') not in ('', coalesce(v_s->>'grade',''))
       or coalesce(v_e->>'opensOn','') = '' or v_e->>'opensOn' > v_today
       or coalesce(v_e->>'closesOn','') = '' or v_e->>'closesOn' < v_today then
      raise exception 'exam_closed';
    end if;
    insert into public.kt_exam_attempts (student_id, exam_id, tracked) values (v_sid, p_exam_id, true)
      on conflict (student_id, exam_id) do nothing
      returning id into v_att_id;
    if v_att_id is null then raise exception 'attempt_used'; end if;
    v_left := v_dur * 60;
  end if;
  return jsonb_build_object(
    'attemptId', v_att_id,
    'title', v_e->>'title',
    'durationMin', v_dur,
    'secondsLeft', v_left,
    'resumed', v_resumed,
    'answers', v_answers,
    'questions', (
      select jsonb_agg(jsonb_build_object('text', q->>'text', 'type', coalesce(q->>'type','mcq'), 'options', coalesce(q->'options','[]'::jsonb)))
      from jsonb_array_elements(coalesce(v_e->'questions','[]'::jsonb)) q
    )
  );
end $function$;
revoke execute on function public.kt_exam_start(p_token text, p_exam_id text) from public;
grant execute on function public.kt_exam_start(p_token text, p_exam_id text) to anon;
grant execute on function public.kt_exam_start(p_token text, p_exam_id text) to authenticated;
grant execute on function public.kt_exam_start(p_token text, p_exam_id text) to service_role;

-- kt_exam_submit(p_token text, p_attempt_id uuid, p_answers jsonb)
CREATE OR REPLACE FUNCTION public.kt_exam_submit(p_token text, p_attempt_id uuid, p_answers jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_sid text; v_att record; v_exams jsonb; v_e jsonb; v_dur int; v_qs jsonb; v_score int; v_mx int; v_final jsonb;
begin
  v_sid := public.kt__student_by_token(p_token);
  if v_sid is null then return jsonb_build_object('error', 'bad_token'); end if;
  select * into v_att from public.kt_exam_attempts a where a.id = p_attempt_id and a.student_id = v_sid;
  if v_att is null then raise exception 'not_found'; end if;
  if v_att.submitted_at is not null then raise exception 'attempt_used'; end if;
  select coalesce(value, '[]'::jsonb) into v_exams from public.kt_settings where key = 'exams';
  select x into v_e from jsonb_array_elements(v_exams) x where x->>'id' = v_att.exam_id;
  if v_e is null then raise exception 'not_found'; end if;
  v_dur := greatest(1, coalesce((v_e->>'durationMin')::int, 10));
  if now() > v_att.started_at + make_interval(mins => v_dur) + interval '90 seconds' then
    raise exception 'late';
  end if;
  v_qs := coalesce(v_e->'questions', '[]'::jsonb);
  v_mx := jsonb_array_length(v_qs);
  v_final := coalesce(v_att.answers, '{}'::jsonb) || coalesce(p_answers, '{}'::jsonb);
  v_score := public.kt__score(v_qs, v_final);
  update public.kt_exam_attempts a
     set submitted_at = now(), answers = v_final, score = v_score, max_score = v_mx, auto_submitted = false
   where a.id = v_att.id;
  return jsonb_build_object('score', v_score, 'max', v_mx);
end $function$;
revoke execute on function public.kt_exam_submit(p_token text, p_attempt_id uuid, p_answers jsonb) from public;
grant execute on function public.kt_exam_submit(p_token text, p_attempt_id uuid, p_answers jsonb) to anon;
grant execute on function public.kt_exam_submit(p_token text, p_attempt_id uuid, p_answers jsonb) to authenticated;
grant execute on function public.kt_exam_submit(p_token text, p_attempt_id uuid, p_answers jsonb) to service_role;

-- kt_me()
CREATE OR REPLACE FUNCTION public.kt_me()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  return (select jsonb_build_object('userId', p.user_id, 'role', p.role, 'servantId', p.servant_id,
                                    'name', public.kt__actor_name(), 'email', p.email,
                                    'canManageAccounts', coalesce(p.can_manage_accounts, false))
          from public.kt_profiles p where p.user_id = auth.uid() and p.active);
end $function$;
revoke execute on function public.kt_me() from public;
grant execute on function public.kt_me() to authenticated;
grant execute on function public.kt_me() to service_role;

-- kt_notif_read(p_ids uuid[])
CREATE OR REPLACE FUNCTION public.kt_notif_read(p_ids uuid[] DEFAULT NULL::uuid[])
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  if public.kt__role() is null then raise exception 'حسابك مش مفعّل.'; end if;
  update public.kt_notifications set read_at = now()
    where user_id = auth.uid() and read_at is null and (p_ids is null or id = any(p_ids));
end $function$;
revoke execute on function public.kt_notif_read(p_ids uuid[]) from public;
grant execute on function public.kt_notif_read(p_ids uuid[]) to authenticated;
grant execute on function public.kt_notif_read(p_ids uuid[]) to service_role;

-- kt__pull_base()
CREATE OR REPLACE FUNCTION public.kt__pull_base()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  r text; sid text; grades text[];
  strip_student text[] := public.kt__hidden_fields('kt_students', 'servant');
  settings_read text[] := array[
    'followupTemplate','outreachQueue','outreachLastTemplate','outreachServantId',
    'birthdayTemplates','birthdayDefaultTemplateId',
    'groupMsgs','groupSent','customOccasions','showSaints',
    'weeklyStart','regularitySettings','segmentTemplate'
  ];
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  r := public.kt__role();
  if r is null then raise exception 'no_profile'; end if;
  if r not in ('admin', 'servant', 'test_admin') then raise exception 'unknown_role'; end if;

  if r = 'admin' then
    return jsonb_build_object(
      'servants',   (select coalesce(jsonb_agg(x.data order by x.id), '[]'::jsonb) from public.kt_servants x where not public.kt__is_test(x.id, x.data)),
      'students',   (select coalesce(jsonb_agg(x.data order by x.id), '[]'::jsonb) from public.kt_students x where not public.kt__is_test(x.id, x.data)),
      'meetings',   (select coalesce(jsonb_agg(x.data order by x.id), '[]'::jsonb) from public.kt_meetings x where not public.kt__is_test(x.id, x.data)),
      'attendance', (select coalesce(jsonb_agg(x.data order by x.id), '[]'::jsonb) from public.kt_attendance x where not public.kt__is_test(x.id, x.data)),
      'auditLog',   (select coalesce(jsonb_agg(x.data order by x.id), '[]'::jsonb) from public.kt_auditlog x where not public.kt__is_test(x.id, x.data)),
      'outreach',   (select coalesce(jsonb_agg(x.data order by x.id), '[]'::jsonb) from public.kt_outreach x where not public.kt__is_test(x.id, x.data)),
      'rounds',     (select coalesce(jsonb_agg(x.data order by x.id), '[]'::jsonb) from public.kt_rounds x where not public.kt__is_test(x.id, x.data)),
      'roundItems', (select coalesce(jsonb_agg(x.data order by x.id), '[]'::jsonb) from public.kt_round_items x where not public.kt__is_test(x.id, x.data)),
      'settings',   (select coalesce(jsonb_object_agg(x.key, x.value), '{}'::jsonb) from public.kt_settings x where not starts_with(x.key, 'test:')),
      'metadata',   (select coalesce(jsonb_object_agg(x.key, x.value), '{}'::jsonb) from public.kt_metadata x where not starts_with(x.key, 'test:'))
    );
  end if;

  if r = 'test_admin' then
    return jsonb_build_object(
      'servants',   (select coalesce(jsonb_agg(x.data order by x.id), '[]'::jsonb) from public.kt_servants x where public.kt__is_test(x.id, x.data)),
      'students',   (select coalesce(jsonb_agg(x.data order by x.id), '[]'::jsonb) from public.kt_students x where public.kt__is_test(x.id, x.data)),
      'meetings',   (select coalesce(jsonb_agg(x.data order by x.id), '[]'::jsonb) from public.kt_meetings x where public.kt__is_test(x.id, x.data)),
      'attendance', (select coalesce(jsonb_agg(x.data order by x.id), '[]'::jsonb) from public.kt_attendance x where public.kt__is_test(x.id, x.data)),
      'auditLog',   (select coalesce(jsonb_agg(x.data order by x.id), '[]'::jsonb) from public.kt_auditlog x where public.kt__is_test(x.id, x.data)),
      'outreach',   (select coalesce(jsonb_agg(x.data order by x.id), '[]'::jsonb) from public.kt_outreach x where public.kt__is_test(x.id, x.data)),
      'rounds',     (select coalesce(jsonb_agg(x.data order by x.id), '[]'::jsonb) from public.kt_rounds x where public.kt__is_test(x.id, x.data)),
      'roundItems', (select coalesce(jsonb_agg(x.data order by x.id), '[]'::jsonb) from public.kt_round_items x where public.kt__is_test(x.id, x.data)),
      'settings',   (select coalesce(jsonb_object_agg(substr(x.key, 6), x.value), '{}'::jsonb) from public.kt_settings x where starts_with(x.key, 'test:')),
      'metadata',   (select coalesce(jsonb_object_agg(substr(x.key, 6), x.value), '{}'::jsonb) from public.kt_metadata x where starts_with(x.key, 'test:'))
    );
  end if;

  sid := public.kt__sid();
  grades := public.kt__my_grades(sid);

  return jsonb_build_object(
    'servants',   (select coalesce(jsonb_agg((x.data - public.kt__hidden_fields('kt_servants', 'servant')) order by x.id), '[]'::jsonb) from public.kt_servants x where not public.kt__is_test(x.id, x.data)),
    'students',   (select coalesce(jsonb_agg((x.data - strip_student) order by x.id), '[]'::jsonb)
                     from public.kt_students x
                    where not public.kt__is_test(x.id, x.data)
                      and ((x.data->>'grade') = any(grades) or public.kt__round_has(x.id, sid))),
    'meetings',   (select coalesce(jsonb_agg(x.data order by x.id), '[]'::jsonb) from public.kt_meetings x where not public.kt__is_test(x.id, x.data)),
    'attendance', (select coalesce(jsonb_agg(a.data order by a.id), '[]'::jsonb)
                     from public.kt_attendance a
                    where not public.kt__is_test(a.id, a.data)
                      and exists (select 1 from public.kt_students s
                                   where s.id = a.data->>'studentId'
                                     and not public.kt__is_test(s.id, s.data)
                                     and (s.data->>'grade') = any(grades))),
    'auditLog',   '[]'::jsonb,
    'outreach',   (select coalesce(jsonb_agg(o.data order by o.id), '[]'::jsonb)
                     from public.kt_outreach o
                    where not public.kt__is_test(o.id, o.data)
                      and exists (select 1 from public.kt_students s
                                   where s.id = o.data->>'studentId'
                                     and not public.kt__is_test(s.id, s.data)
                                     and ((s.data->>'grade') = any(grades)
                                          or (public.kt__round_has(s.id, sid)
                                              and (o.data->>'by' = sid or o.data->>'recordedByUid' = auth.uid()::text))))),
    'rounds',     (select coalesce(jsonb_agg(r.data order by r.id), '[]'::jsonb)
                     from public.kt_rounds r
                    where not public.kt__is_test(r.id, r.data)
                      and exists (select 1 from public.kt_round_items i
                                   where i.data->>'roundId' = r.id
                                     and i.data->>'servantId' = sid
                                     and not public.kt__is_test(i.id, i.data))),
    'roundItems', (select coalesce(jsonb_agg(i.data order by i.id), '[]'::jsonb)
                     from public.kt_round_items i
                    where not public.kt__is_test(i.id, i.data)
                      and i.data->>'servantId' = sid),
    'settings',   (select coalesce(jsonb_object_agg(x.key, x.value), '{}'::jsonb)
                     from public.kt_settings x
                    where x.key = any(settings_read) and not starts_with(x.key, 'test:')),
    'metadata',   (select coalesce(jsonb_object_agg(x.key, x.value), '{}'::jsonb)
                     from public.kt_metadata x
                    where x.key in ('dataVersion','migration'))
  );
end $function$;
revoke execute on function public.kt__pull_base() from public, anon, authenticated;
grant execute on function public.kt__pull_base() to service_role;

-- kt__pull_revs()
CREATE OR REPLACE FUNCTION public.kt__pull_revs() RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  r text; sid text; grades text[]; is_test boolean; out jsonb := '{}'::jsonb;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  r := public.kt__role();
  if r is null then raise exception 'no_profile'; end if;
  if r not in ('admin', 'servant', 'test_admin') then raise exception 'unknown_role'; end if;
  is_test := r = 'test_admin';

  if r = 'servant' then
    sid := public.kt__sid();
    grades := public.kt__my_grades(sid);
    out := out || coalesce((select jsonb_object_agg('students|' || s.id, s.rev)
              from public.kt_students s
             where not public.kt__is_test(s.id, s.data)
               and ((s.data->>'grade') = any(grades) or public.kt__round_has(s.id, sid))), '{}'::jsonb);
    out := out || coalesce((select jsonb_object_agg('servants|' || v.id, v.rev)
              from public.kt_servants v
             where not public.kt__is_test(v.id, v.data)), '{}'::jsonb);
    out := out || coalesce((select jsonb_object_agg('meetings|' || m.id, m.rev)
              from public.kt_meetings m
             where not public.kt__is_test(m.id, m.data)), '{}'::jsonb);
    out := out || coalesce((select jsonb_object_agg('rounds|' || rr.id, rr.rev)
              from public.kt_rounds rr
             where not public.kt__is_test(rr.id, rr.data)
               and exists (select 1 from public.kt_round_items i
                            where i.data->>'roundId' = rr.id
                              and i.data->>'servantId' = sid
                              and not public.kt__is_test(i.id, i.data))), '{}'::jsonb);
    out := out || coalesce((select jsonb_object_agg('roundItems|' || i.id, i.rev)
              from public.kt_round_items i
             where not public.kt__is_test(i.id, i.data)
               and i.data->>'servantId' = sid), '{}'::jsonb);
    return out;
  end if;

  out := out || coalesce((select jsonb_object_agg('students|' || s.id, s.rev)
            from public.kt_students s where public.kt__is_test(s.id, s.data) = is_test), '{}'::jsonb);
  out := out || coalesce((select jsonb_object_agg('servants|' || v.id, v.rev)
            from public.kt_servants v where public.kt__is_test(v.id, v.data) = is_test), '{}'::jsonb);
  out := out || coalesce((select jsonb_object_agg('meetings|' || m.id, m.rev)
            from public.kt_meetings m where public.kt__is_test(m.id, m.data) = is_test), '{}'::jsonb);
  out := out || coalesce((select jsonb_object_agg('rounds|' || rr.id, rr.rev)
            from public.kt_rounds rr where public.kt__is_test(rr.id, rr.data) = is_test), '{}'::jsonb);
  out := out || coalesce((select jsonb_object_agg('roundItems|' || i.id, i.rev)
            from public.kt_round_items i where public.kt__is_test(i.id, i.data) = is_test), '{}'::jsonb);
  return out;
end $function$;
revoke execute on function public.kt__pull_revs() from public, anon, authenticated;
grant execute on function public.kt__pull_revs() to service_role;

-- kt_student_photo(p_id text)
CREATE OR REPLACE FUNCTION public.kt_student_photo(p_id text) RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
end $function$;
revoke execute on function public.kt_student_photo(text) from public;
revoke execute on function public.kt_student_photo(text) from anon;
grant execute on function public.kt_student_photo(text) to authenticated;
grant execute on function public.kt_student_photo(text) to service_role;

-- kt_pull()
CREATE OR REPLACE FUNCTION public.kt_pull() RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
end $function$;
revoke execute on function public.kt_pull() from public;
grant execute on function public.kt_pull() to authenticated;
grant execute on function public.kt_pull() to service_role;

-- kt_push_remove(p_endpoint text)
CREATE OR REPLACE FUNCTION public.kt_push_remove(p_endpoint text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  if public.kt__role() is null then raise exception 'حسابك مش مفعّل.'; end if;
  delete from public.kt_push_subs where endpoint = p_endpoint and user_id = auth.uid();
end $function$;
revoke execute on function public.kt_push_remove(p_endpoint text) from public;
grant execute on function public.kt_push_remove(p_endpoint text) to authenticated;
grant execute on function public.kt_push_remove(p_endpoint text) to service_role;

-- kt_push_save(p_endpoint text, p_p256dh text, p_auth text, p_ua text)
CREATE OR REPLACE FUNCTION public.kt_push_save(p_endpoint text, p_p256dh text, p_auth text, p_ua text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if auth.uid() is null or public.kt__role() is null or public.kt__role() not in ('admin', 'servant') then raise exception 'not authenticated'; end if;
  if coalesce(p_endpoint,'') = '' or coalesce(p_p256dh,'') = '' or coalesce(p_auth,'') = '' then raise exception 'اشتراك ناقص'; end if;
  insert into public.kt_push_subs (endpoint, user_id, p256dh, auth, ua)
    values (p_endpoint, auth.uid(), p_p256dh, p_auth, left(p_ua, 300))
    on conflict (endpoint) do update set user_id = auth.uid(), p256dh = excluded.p256dh, auth = excluded.auth, ua = excluded.ua;
end $function$;
revoke execute on function public.kt_push_save(p_endpoint text, p_p256dh text, p_auth text, p_ua text) from public;
grant execute on function public.kt_push_save(p_endpoint text, p_p256dh text, p_auth text, p_ua text) to authenticated;
grant execute on function public.kt_push_save(p_endpoint text, p_p256dh text, p_auth text, p_ua text) to service_role;

-- kt_register_tokens(p_items jsonb)
CREATE OR REPLACE FUNCTION public.kt_register_tokens(p_items jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  it jsonb; n int := 0;
begin
  if auth.uid() is null or public.kt__role() is null or public.kt__role() <> 'admin' then raise exception 'تسجيل رموز المخدومين لأمين الخدمة بس'; end if;
  for it in select * from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) loop
    if (it->>'id') is null or (it->>'t') is null or (it->>'t') !~ '^[A-Za-z0-9_\-]{16,80}$' then continue; end if;
    if not exists (select 1 from public.kt_students s where s.id = it->>'id' and not public.kt__is_test(s.id, s.data)) then continue; end if;
    /* إدخال بس: الصف الموجود ما بيتغيّرش أبدًا. الطبع بيسجّل اللي مالهوش صف، ومستحيل
       يكتب فوق رمز شغّال أو يفكّ تعطيله. */
    insert into public.kt_student_tokens (student_id, token) values (it->>'id', it->>'t')
      on conflict (student_id) do nothing;
    n := n + 1;
  end loop;
  return n;
end $function$;
revoke execute on function public.kt_register_tokens(p_items jsonb) from public;
grant execute on function public.kt_register_tokens(p_items jsonb) to authenticated;
grant execute on function public.kt_register_tokens(p_items jsonb) to service_role;

-- kt_round_notify(p_round_id text, p_mode text)
CREATE OR REPLACE FUNCTION public.kt_round_notify(p_round_id text, p_mode text DEFAULT 'start'::text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  r jsonb; me text; rec record; n integer := 0; v_kind text; ttl text; bdy text;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  me := public.kt__role();
  if me is null then raise exception 'no_profile'; end if;
  if p_mode not in ('start', 'remind') then raise exception 'نوع إشعار غير معروف'; end if;
  /* البدء يبعته أمين الخدمة بعد التوزيع؛ التذكير بيبعته أي حساب شغّال (الخادم نفسه لما
     يفتح التطبيق) لأنه إشعار للخدمة كلها، والفاعل الحقيقي هو السيرفر. */
  if p_mode = 'start' and me not in ('admin', 'test_admin') then
    raise exception 'إشعار بدء الجولة لأمين الخدمة بس';
  end if;
  /* التذكير: أمين الخدمة، أو خادم له بنود في الجولة دي. قبل كده كان أي حساب شغّال
     يقدر يبعت تذكير جولة مش بتاعته لكل الخدامين. */
  if p_mode = 'remind' and me not in ('admin', 'test_admin') then
    if not exists (select 1 from public.kt_round_items i
                    where i.data->>'roundId' = p_round_id
                      and i.data->>'servantId' = public.kt__sid()
                      and not public.kt__is_test(i.id, i.data)) then
      raise exception 'التذكير ده لجولة مش بتاعتك';
    end if;
  end if;
  select data into r from public.kt_rounds where id = p_round_id;
  if r is null then raise exception 'الجولة غير موجودة'; end if;
  if public.kt__is_test(p_round_id, r) then raise exception 'بيانات الاختبار مش متاحة'; end if;
  if coalesce(r->>'status', '') <> 'open' then return 0; end if;
  v_kind := 'round_' || p_mode;
  ttl := case when p_mode = 'remind' then 'جولة الافتقاد بتخلص قريب' else 'اتوزّعت عليك جولة افتقاد' end;
  for rec in
    select p.user_id as uid,
           count(*) as total,
           count(*) filter (where coalesce(i.data->>'status', 'pending') = 'pending') as pending
      from public.kt_round_items i
      join public.kt_profiles p on p.servant_id = i.data->>'servantId'
     where i.data->>'roundId' = p_round_id
       and not public.kt__is_test(i.id, i.data)
       and p.active and p.role <> 'test_admin'
     group by p.user_id
  loop
    if p_mode = 'remind' and rec.pending = 0 then continue; end if;
    /* إشعار واحد لكل جولة لكل خادم: لو اتبعت قبل كده (مقروء أو لأ) ما نكررش */
    if exists (select 1 from public.kt_notifications n2
                where n2.user_id = rec.uid and n2.kind = v_kind and n2.round_id = p_round_id) then
      continue;
    end if;
    bdy := case when p_mode = 'remind'
             then 'فاضل من جولتك ' || rec.pending || ' من ' || rec.total || ' مخدوم'
             else 'المخدومين بتوعك ' || rec.total || ' مخدوم' end
           || E'\n' || coalesce(nullif(r->>'name', ''), 'جولة افتقاد')
           || coalesce(' · تنتهي ' || nullif(r->>'to', ''), '');
    insert into public.kt_notifications (user_id, kind, title, body, round_id)
      values (rec.uid, v_kind, ttl, bdy, p_round_id);
    n := n + 1;
  end loop;
  return n;
end $function$;
revoke execute on function public.kt_round_notify(text, text) from public;
grant execute on function public.kt_round_notify(text, text) to authenticated;
grant execute on function public.kt_round_notify(text, text) to service_role;

-- kt_stage_abort(batch uuid)
CREATE OR REPLACE FUNCTION public.kt_stage_abort(batch uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  if public.kt__role() is null or public.kt__role() not in ('admin', 'test_admin') then raise exception 'الاستيراد والاستعادة لأمين الخدمة بس'; end if;
  delete from public.kt_staging s where s.batch = kt_stage_abort.batch;
end $function$;
revoke execute on function public.kt_stage_abort(batch uuid) from public;
grant execute on function public.kt_stage_abort(batch uuid) to authenticated;
grant execute on function public.kt_stage_abort(batch uuid) to service_role;

-- kt_stage_begin()
CREATE OR REPLACE FUNCTION public.kt_stage_begin()
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  if public.kt__role() is null or public.kt__role() not in ('admin', 'test_admin') then raise exception 'الاستيراد والاستعادة لأمين الخدمة بس'; end if;
  return gen_random_uuid();
end $function$;
revoke execute on function public.kt_stage_begin() from public;
grant execute on function public.kt_stage_begin() to authenticated;
grant execute on function public.kt_stage_begin() to service_role;

-- kt_stage_chunk(batch uuid, seq integer, ops jsonb)
CREATE OR REPLACE FUNCTION public.kt_stage_chunk(batch uuid, seq integer, ops jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  if public.kt__role() is null or public.kt__role() not in ('admin', 'test_admin') then raise exception 'الاستيراد والاستعادة لأمين الخدمة بس'; end if;
  insert into public.kt_staging (batch, seq, ops) values (batch, seq, ops);
end $function$;
revoke execute on function public.kt_stage_chunk(batch uuid, seq integer, ops jsonb) from public;
grant execute on function public.kt_stage_chunk(batch uuid, seq integer, ops jsonb) to authenticated;
grant execute on function public.kt_stage_chunk(batch uuid, seq integer, ops jsonb) to service_role;

-- kt_stage_commit(batch uuid)
CREATE OR REPLACE FUNCTION public.kt_stage_commit(batch uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare chunk record;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  if public.kt__role() is null or public.kt__role() not in ('admin', 'test_admin') then raise exception 'الاستيراد والاستعادة لأمين الخدمة بس'; end if;
  for chunk in select s.ops from public.kt_staging s where s.batch = kt_stage_commit.batch order by s.seq loop
    perform public.kt__apply(chunk.ops, false);
  end loop;
  delete from public.kt_staging s where s.batch = kt_stage_commit.batch;
end $function$;
revoke execute on function public.kt_stage_commit(batch uuid) from public;
grant execute on function public.kt_stage_commit(batch uuid) to authenticated;
grant execute on function public.kt_stage_commit(batch uuid) to service_role;

-- kt__student_home_base(p_token text)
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
revoke execute on function public.kt__student_home_base(text) from public;
revoke execute on function public.kt__student_home_base(text) from anon;
revoke execute on function public.kt__student_home_base(text) from authenticated;
grant execute on function public.kt__student_home_base(text) to service_role;

-- kt_student_home(p_token text)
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
  /* الجديد (0037): اجتماعات الشهر الحالي والشهر اللي بعده — المعرّف والتاريخ وهل ملغي بس. */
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
revoke execute on function public.kt_student_home(text) from public;
grant execute on function public.kt_student_home(text) to anon;
grant execute on function public.kt_student_home(text) to authenticated;
grant execute on function public.kt_student_home(text) to service_role;


-- ---- الدوال دي كانت في الإنتاج ومش في المرآة — اتضافت في 0027 مع إعادة
-- ---- توليد المرآة من تصدير حي (F9)، عشان فحص الانحراف يبقى دقيق. ----

CREATE OR REPLACE FUNCTION public.kt_promote(p_year text, p_moves jsonb, p_excluded jsonb DEFAULT '[]'::jsonb, p_reason text DEFAULT ''::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  me text := public.kt__role();
  actor text;
  m jsonb;
  cur_rev bigint;
  cur_data jsonb;
  cur_grade text;
  cur_status text;
  nm text;
  n_moved int := 0;
  n_grad int := 0;
  moved_names jsonb := '[]'::jsonb;
  grad_names jsonb := '[]'::jsonb;
  run_key text;
  already jsonb;
  run jsonb;
  before jsonb := '[]'::jsonb;
  after_snap jsonb := '[]'::jsonb;      /* قيم كل مخدوم قبل الترقية — دي اللي التراجع بيرجّعها */
  after_revs jsonb := '[]'::jsonb;  /* رقم إصدار كل صف بعد الترقية — دي اللي التراجع بیتحقق بيها */
begin
  if me is distinct from 'admin' then
    raise exception 'ترقية السنة لأمين الخدمة بس';
  end if;
  if coalesce(p_year, '') !~ '^[0-9]{4}$' then
    raise exception 'سنة الترقية لازم تكون سنة زي 2027';
  end if;
  if p_moves is null or jsonb_typeof(p_moves) <> 'array' or jsonb_array_length(p_moves) = 0 then
    raise exception 'مفيش أسماء في قايمة الترقية';
  end if;
  if p_excluded is not null and jsonb_typeof(p_excluded) <> 'array' then
    raise exception 'قايمة المستثنيين لازم تكون قايمة';
  end if;

  /* قفل على السنة: ترقيتين في نفس اللحظة ما يعدّوش حارس السنة سوا. القفل بيطلع لوحده
     آخر الترانزاكشن — نجاح أو رفض. */
  /* العلم ده بيسمح لحارس kt__protect_student_fields بكتابة بيانات الترقية من الدالة بس */
  perform set_config('kt.promotion_write', '1', true);
  perform pg_advisory_xact_lock(hashtext('kt_promotion:' || p_year));

  run_key := 'promotionRun:' || p_year;
  select s.value into already from public.kt_settings s where s.key = run_key;
  /* الترقية مرة واحدة في السنة، إلا لو اللي مسجّل اترجع — ساعتها السنة مفتوحة تاني */
  if already is not null and coalesce(already->>'undoneAt', '') = '' then
    raise exception 'ترقية % اتعملت قبل كده — مش هتتنفذ مرتين', p_year;
  end if;

  /* الأقفال بتتاخد بترتيب ثابت (كود المخدوم) قبل أي شغل على الصفوف: قايمة العميل بترتيبها
     هي، واثنين بينفّذوا في نفس الوقت بأتربة مختلفة كانوا يقدروا يعملوا deadlock ويطلع
     خطأ Postgres خام بدل رفض مسمّى. */
  perform s.id from public.kt_students s
   where s.id in (select e.value->>'id' from jsonb_array_elements(p_moves) e)
   order by s.id
   for update;

  for m in select e.value from jsonb_array_elements(p_moves) e order by e.value->>'id' loop
    if coalesce(m->>'id', '') = '' then
      raise exception 'بند في قايمة الترقية من غير كود مخدوم';
    end if;
    select s.rev, s.data into cur_rev, cur_data
      from public.kt_students s where s.id = m->>'id' for update;
    if cur_rev is null then
      raise exception 'المخدوم % مش موجود', m->>'id';
    end if;
    nm := coalesce(cur_data->>'name', m->>'id');
    if public.kt__is_test(cur_data->>'id', cur_data) then
      raise exception '«%» طالب اختبار — مش بيدخل الترقية', nm;
    end if;
    /* حارس الطابور القديم — إلزامي: بند من غير رقم إصدار بيترفض، مش بيعدّي بهدوء.
       (كان اختياري، ونداء واحد فاشل لـkt_student_revs كان بيعطّل الحماية كلها من غير ما حد يعرف.) */
    if m->'rev' is null or jsonb_typeof(m->'rev') = 'null' or coalesce(m->>'rev', '') !~ '^[0-9]+$' then
      raise exception '«%» وصل من غير رقم إصدار — الترقية محتاجة مراجعة كاملة قبل التنفيذ', nm;
    end if;
    if (m->>'rev')::bigint <> cur_rev then
      raise exception '«%» اتعدّل بعد المعاينة — راجع الأسماء تاني قبل التنفيذ', nm;
    end if;
    cur_grade := cur_data->>'grade';
    cur_status := coalesce(cur_data->>'status', '');

    /* نسخة «قبل» بتتكتب قبل أي تغيير — هي المرجع اللي التراجع بيرجّع منه */
    before := before || jsonb_build_array(jsonb_build_object(
      'id', m->>'id',
      'grade', coalesce(cur_data->>'grade', ''),
      'status', coalesce(cur_data->>'status', ''),
      'active', coalesce((cur_data->>'active')::boolean, true),
      'graduatedAt', coalesce(cur_data->>'graduatedAt', ''),
      'graduatedFrom', coalesce(cur_data->>'graduatedFrom', ''),
      'promotionYear', coalesce(cur_data->>'promotionYear', '')
    ));
    if cur_grade is distinct from (m->>'from') then
      raise exception 'صف «%» اتغيّر بعد المعاينة (كان % وبقى %) — راجع الأسماء تاني', nm, coalesce(m->>'from', '—'), coalesce(cur_grade, '—');
    end if;
    if cur_status = 'graduated' then
      raise exception '«%» متخرج بالفعل — مش هيتنقل ولا هيتفعّل تلقائيًا', nm;
    end if;
    if coalesce((cur_data->>'active')::boolean, true) is false then
      raise exception '«%» غير نشط — مش هيتنقل ولا هيتفعّل تلقائيًا', nm;
    end if;

    /* خريطة الانتقال مقفولة على السيرفر، مش على ثقة العميل:
       أولى ← تانية، تانية ← تالتة، تالتة ← تخرّج. أي انتقال تاني بيترفض بالاسم. */
    if (m->>'to') = 'graduated' then
      if cur_grade is distinct from 'تالتة ثانوي' then
        raise exception '«%» في % — التخرّج من تالتة ثانوي بس', nm, coalesce(cur_grade, '—');
      end if;
    elsif not ((cur_grade = 'أولى ثانوي' and (m->>'to') = 'تانية ثانوي')
            or (cur_grade = 'تانية ثانوي' and (m->>'to') = 'تالتة ثانوي')) then
      raise exception '«%» انتقال غير مسموح: % ← % — المسموح أولى←تانية، تانية←تالتة، تالتة←تخرّج',
        nm, coalesce(cur_grade, '—'), coalesce(m->>'to', '—');
    end if;

    if (m->>'to') = 'graduated' then
      cur_data := jsonb_set(cur_data, '{status}', '"graduated"'::jsonb, true);
      cur_data := jsonb_set(cur_data, '{graduatedAt}', to_jsonb(now()), true);
      cur_data := jsonb_set(cur_data, '{graduatedFrom}', to_jsonb(cur_grade), true);
      cur_data := jsonb_set(cur_data, '{promotionYear}', to_jsonb(p_year), true);
      cur_data := jsonb_set(cur_data, '{active}', 'false'::jsonb, true);
      grad_names := grad_names || jsonb_build_array(nm);
      n_grad := n_grad + 1;
    else
      if coalesce(m->>'to', '') = '' then
        raise exception '«%» من غير صف جديد', nm;
      end if;
      cur_data := jsonb_set(cur_data, '{grade}', to_jsonb(m->>'to'), true);
      moved_names := moved_names || jsonb_build_array(nm);
      n_moved := n_moved + 1;
    end if;

    /* rev بيتحرك من trigger kt_students_rev، فمش بنكتبه هنا */
    update public.kt_students set data = cur_data, updated_at = now() where id = m->>'id';

    after_snap := after_snap || jsonb_build_array(jsonb_build_object(
      'id', m->>'id',
      'grade', coalesce(cur_data->>'grade', ''),
      'status', coalesce(cur_data->>'status', ''),
      'active', coalesce((cur_data->>'active')::boolean, true),
      'graduatedAt', coalesce(cur_data->>'graduatedAt', ''),
      'graduatedFrom', coalesce(cur_data->>'graduatedFrom', ''),
      'promotionYear', coalesce(cur_data->>'promotionYear', '')
    ));

    select s.rev into cur_rev from public.kt_students s where s.id = m->>'id';
    after_revs := after_revs || jsonb_build_array(jsonb_build_object('id', m->>'id', 'rev', cur_rev));
  end loop;

  actor := public.kt__actor_name();
  run := jsonb_build_object(
    'year', p_year,
    'at', now(),
    'actor', coalesce(actor, ''),
    'reason', coalesce(p_reason, ''),
    'moved', n_moved,
    'graduated', n_grad,
    'movedNames', moved_names,
    'graduatedNames', grad_names,
    'excluded', coalesce(p_excluded, '[]'::jsonb),
    'before', before,
    'after', after_snap,
    'afterRevs', after_revs
  );
  insert into public.kt_settings(key, value, updated_at) values (run_key, run, now())
    on conflict (key) do update set value = excluded.value, updated_at = now();

  insert into public.kt_pulse(id, at) values (1, now())
    on conflict (id) do update set at = now();

  return run;
end $function$;

grant execute on function public.kt_promote(p_year text, p_moves jsonb, p_excluded jsonb, p_reason text) to authenticated;
grant execute on function public.kt_promote(p_year text, p_moves jsonb, p_excluded jsonb, p_reason text) to service_role;

CREATE OR REPLACE FUNCTION public.kt_student_revs()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  me text := public.kt__role();
begin
  if me is distinct from 'admin' then
    raise exception 'أرقام الإصدارات لأمين الخدمة بس';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', s.id, 'rev', s.rev) order by s.id)
    from public.kt_students s
   where not public.kt__is_test(s.id, s.data)
  ), '[]'::jsonb);
end $function$;

grant execute on function public.kt_student_revs() to authenticated;
grant execute on function public.kt_student_revs() to service_role;

CREATE OR REPLACE FUNCTION public.kt_unpromote(p_year text, p_reason text DEFAULT ''::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  me text := public.kt__role();
  actor text;
  run_key text;
  run jsonb;
  at timestamptz;
  b jsonb;
  cur_rev bigint;
  cur_data jsonb;
  nm text;
  names jsonb := '[]'::jsonb;
  bad jsonb := '[]'::jsonb;
  n int := 0;
  blk text;
begin
  if me is distinct from 'admin' then
    raise exception 'ترقية السنة لأمين الخدمة بس';
  end if;
  if coalesce(p_year, '') !~ '^[0-9]{4}$' then
    raise exception 'سنة الترقية لازم تكون سنة زي 2027';
  end if;

  /* قفل على السنة نفسها: ترقية وتراجع (أو اتنين منهم) في نفس اللحظة ما يعدّوش
     الفحص سوا. القفل بيطلع لوحده آخر الترانزاكشن. */
  perform set_config('kt.promotion_write', '1', true);
  perform pg_advisory_xact_lock(hashtext('kt_promotion:' || p_year));

  run_key := 'promotionRun:' || p_year;
  select s.value into run from public.kt_settings s where s.key = run_key;
  if run is null then
    raise exception 'مفيش ترقية مسجّلة لسنة % — مفيش حاجة تترجع', p_year;
  end if;
  if coalesce(run->>'undoneAt', '') <> '' then
    raise exception 'ترقية % اترجعت قبل كده (% )', p_year, coalesce(run->>'undoneAt', '');
  end if;
  at := (run->>'at')::timestamptz;
  if at is null then
    raise exception 'سجل ترقية % من غير وقت — مش هينفع التراجع', p_year;
  end if;
  if now() > at + interval '14 days' then
    raise exception 'عدّت 14 يوم على ترقية % (%) — التراجع مابعدش متاح', p_year, to_char(at, 'YYYY-MM-DD');
  end if;

  /* اجتماع بدأ بعد الترقية */
  select m.data->>'name' into blk
    from public.kt_meetings m
   where not public.kt__is_test(m.id, m.data)
     and (
     coalesce(nullif(m.data->>'startedAt', ''), nullif(m.data->>'attendanceStartedAt', ''))::timestamptz > at
     or (coalesce(m.data->>'lifecycle', '') in ('in_progress', 'completed', 'legacy_approved')
         and nullif(m.data->>'date', '')::date > (at at time zone 'Africa/Cairo')::date)
   )
   limit 1;
  if blk is not null then
    raise exception 'بدأ اجتماع بعد الترقية: % — التراجع مابعدش متاح', blk;
  end if;

  /* جولة افتقاد بدأت بعد الترقية */
  select r.data->>'name' into blk
    from public.kt_rounds r
   /* بالوقت اللي بدأت فيه، مش بحالتها دلوقتي: جولة بدأت بعد الترقية واتقفلت بعدها
      لسه بتعرقل التراجع، لأن بنودها اشتغلت على الصفوف الجديدة. */
   where not public.kt__is_test(r.id, r.data)
     and coalesce(nullif(r.data->>'startedAt', ''), nullif(r.data->>'createdAt', ''))::timestamptz > at
   limit 1;
  if blk is not null then
    raise exception 'بدأت جولة بعد الترقية: % — التراجع مابعدش متاح', blk;
  end if;

  /* سجل قديم (مكتوب قبل 0023) مفيهوش لقطة «بعد»: مفيش مقارنة ممكنة، ومفيش استرجاع
     آمن — تاريخ التخرج (graduatedAt) ما ينفعش يُستنتج من السجل القديم، فالرفض بيقول
     السبب صريح بدل ما يعدّي من غير أي فحص. */
  if not (run ? 'after') then
    raise exception 'ترقية % اتسجلت قبل حارس المقارنة — مفيش لقطة «بعد» تتقارن بيها، فالتراجع من التطبيق مش آمن. رجّع بيانات المخدومين من نسخة احتياطية بدل كده',
      coalesce(run->>'year', p_year);
  end if;

  /* اللي اتغيّر بعد الترقية بيتسمّى، والتراجع كله بيترفض. المقارنة على بيانات المخدوم
     نفسها (الصف والحالة والنشاط وتواريخ التخرج) مش على رقم الإصدار: الرقم بيتحرك مع
     أي كتابة من التطبيق نفسه، فما بيفرقش بين تعديل حقيقي ومزامنة عادية. */
  for b in select * from jsonb_array_elements(coalesce(run->'after', '[]'::jsonb)) loop
    /* القراءة دي من غير فلتر علامة الاختبار بقصد: بتلف على أكواد مسجّلة في لقطة الترقية
       نفسها، وkt_promote بيرفض أي طالب اختبار قبل ما يسجّل أي حاجة، فمفيش لقطة ممكن
       تحتوي كود اختبار. الفلتر هنا مش ناقص — لو حد «صلّحه» بعدين، هيكسر التراجع لصف
       حقيقي بدل ما يحمي حاجة. */
    select s.data into cur_data from public.kt_students s where s.id = b->>'id' for update;
    if cur_data is null then
      bad := bad || jsonb_build_array(b->>'id');
      continue;
    end if;
    nm := coalesce(cur_data->>'name', b->>'id');
    if coalesce(cur_data->>'grade', '') is distinct from coalesce(b->>'grade', '')
       or coalesce(cur_data->>'status', '') is distinct from coalesce(b->>'status', '')
       or coalesce((cur_data->>'active')::boolean, true) is distinct from coalesce((b->>'active')::boolean, true)
       or coalesce(cur_data->>'graduatedAt', '') is distinct from coalesce(b->>'graduatedAt', '')
       or coalesce(cur_data->>'graduatedFrom', '') is distinct from coalesce(b->>'graduatedFrom', '')
       or coalesce(cur_data->>'promotionYear', '') is distinct from coalesce(b->>'promotionYear', '') then
      bad := bad || jsonb_build_array(nm);
    end if;
  end loop;
  if jsonb_array_length(bad) > 0 then
    raise exception 'حد عدّل بعد الترقية: % — راجع الأسماء قبل التراجع',
      (select string_agg(x, '، ') from jsonb_array_elements_text(bad) x);
  end if;

  /* الاسترجاع: القيم اللي الترقية سجّلتها قبل ما تغيّر */
  for b in select * from jsonb_array_elements(coalesce(run->'before', '[]'::jsonb)) loop
    /* القراءة دي من غير فلتر علامة الاختبار بقصد: بتلف على أكواد مسجّلة في لقطة الترقية
       نفسها، وkt_promote بيرفض أي طالب اختبار قبل ما يسجّل أي حاجة، فمفيش لقطة ممكن
       تحتوي كود اختبار. الفلتر هنا مش ناقص — لو حد «صلّحه» بعدين، هيكسر التراجع لصف
       حقيقي بدل ما يحمي حاجة. */
    select s.data into cur_data from public.kt_students s where s.id = b->>'id' for update;
    if cur_data is null then continue; end if;
    if coalesce(b->>'grade', '') = '' then cur_data := cur_data - 'grade';
    else cur_data := jsonb_set(cur_data, '{grade}', to_jsonb(b->>'grade'), true); end if;
    cur_data := jsonb_set(cur_data, '{active}', to_jsonb(coalesce((b->>'active')::boolean, true)), true);
    if coalesce(b->>'status', '') = '' then cur_data := cur_data - 'status';
    else cur_data := jsonb_set(cur_data, '{status}', to_jsonb(b->>'status'), true); end if;
    if coalesce(b->>'graduatedAt', '') = '' then cur_data := cur_data - 'graduatedAt';
    else cur_data := jsonb_set(cur_data, '{graduatedAt}', to_jsonb(b->>'graduatedAt'), true); end if;
    if coalesce(b->>'graduatedFrom', '') = '' then cur_data := cur_data - 'graduatedFrom';
    else cur_data := jsonb_set(cur_data, '{graduatedFrom}', to_jsonb(b->>'graduatedFrom'), true); end if;
    if coalesce(b->>'promotionYear', '') = '' then cur_data := cur_data - 'promotionYear';
    else cur_data := jsonb_set(cur_data, '{promotionYear}', to_jsonb(b->>'promotionYear'), true); end if;
    update public.kt_students set data = cur_data, updated_at = now() where id = b->>'id';
    names := names || jsonb_build_array(coalesce(cur_data->>'name', b->>'id'));
    n := n + 1;
  end loop;

  actor := public.kt__actor_name();
  run := jsonb_set(run, '{undoneAt}', to_jsonb(now()), true);
  run := jsonb_set(run, '{undoneBy}', to_jsonb(coalesce(actor, '')), true);
  run := jsonb_set(run, '{undoReason}', to_jsonb(coalesce(p_reason, '')), true);
  run := jsonb_set(run, '{restored}', to_jsonb(n), true);
  run := jsonb_set(run, '{restoredNames}', names, true);
  update public.kt_settings set value = run, updated_at = now() where key = run_key;

  insert into public.kt_pulse(id, at) values (1, now()) on conflict (id) do update set at = now();

  return run;
end $function$;

grant execute on function public.kt_unpromote(p_year text, p_reason text) to authenticated;
grant execute on function public.kt_unpromote(p_year text, p_reason text) to service_role;

-- ============================== Triggers ==============================

-- kt_students_protect: servant writes to a student record are merged onto the
-- stored record (contact fields only), so fields a servant cannot see
-- (examToken, address, photo, ...) can never be wiped by a servant save.
drop trigger if exists kt_students_protect on public.kt_students;
CREATE TRIGGER kt_students_protect BEFORE INSERT OR UPDATE ON public.kt_students FOR EACH ROW EXECUTE FUNCTION kt__protect_student_fields();

-- kt_test_marker_guard (migration 0003): session-role _test marker
-- enforcement on the six data tables (KV excluded).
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
drop trigger if exists kt_test_marker_guard on public.kt_rounds;
CREATE TRIGGER kt_test_marker_guard BEFORE INSERT OR DELETE OR UPDATE ON public.kt_rounds FOR EACH ROW EXECUTE FUNCTION kt__test_marker_guard();
drop trigger if exists kt_test_marker_guard on public.kt_round_items;
CREATE TRIGGER kt_test_marker_guard BEFORE INSERT OR DELETE OR UPDATE ON public.kt_round_items FOR EACH ROW EXECUTE FUNCTION kt__test_marker_guard();

-- kt-push-hook: AFTER INSERT trigger on public.kt_notifications calling the
-- kt-push Edge Function via supabase_functions.http_request (Database Webhook,
-- configured in the dashboard). Its Authorization header is a secret and is
-- deliberately NOT reproduced here; recreate it from the dashboard if needed.

-- ============================================================================
-- 0012 (21 Dec 2026): per-row revisions, the attendance mark time, kt_apply's report
-- ============================================================================
alter table public.kt_students   add column if not exists rev bigint not null default 0;
alter table public.kt_servants   add column if not exists rev bigint not null default 0;
alter table public.kt_meetings   add column if not exists rev bigint not null default 0;
alter table public.kt_attendance add column if not exists rev bigint not null default 0;
alter table public.kt_outreach   add column if not exists rev bigint not null default 0;
alter table public.kt_attendance add column if not exists marked_at timestamptz;
alter table public.kt_attendance add column if not exists marked_at_source text;

CREATE OR REPLACE FUNCTION public.kt__bump_rev()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
begin
  new.rev := coalesce(old.rev, 0) + 1;
  return new;
end $function$;

CREATE TRIGGER kt_students_rev BEFORE UPDATE ON public.kt_students FOR EACH ROW EXECUTE FUNCTION kt__bump_rev();
CREATE TRIGGER kt_servants_rev BEFORE UPDATE ON public.kt_servants FOR EACH ROW EXECUTE FUNCTION kt__bump_rev();
CREATE TRIGGER kt_meetings_rev BEFORE UPDATE ON public.kt_meetings FOR EACH ROW EXECUTE FUNCTION kt__bump_rev();
CREATE TRIGGER kt_attendance_rev BEFORE UPDATE ON public.kt_attendance FOR EACH ROW EXECUTE FUNCTION kt__bump_rev();
CREATE TRIGGER kt_outreach_rev BEFORE UPDATE ON public.kt_outreach FOR EACH ROW EXECUTE FUNCTION kt__bump_rev();
CREATE TRIGGER kt_rounds_rev BEFORE UPDATE ON public.kt_rounds FOR EACH ROW EXECUTE FUNCTION kt__bump_rev();
CREATE TRIGGER kt_round_items_rev BEFORE UPDATE ON public.kt_round_items FOR EACH ROW EXECUTE FUNCTION kt__bump_rev();
