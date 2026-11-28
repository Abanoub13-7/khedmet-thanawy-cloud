-- باتش 1.1.0: الأدوار (أمين الخدمة / خادم) + إشعارات التوزيعة + نسبة كل تسجيل لصاحبه + حماية بيانات المخدومين
-- ======================================================================================================
-- قبل ما تضغط Run: غيّر السطر اللي تحته (admin_email) وحط إيميل حسابك إنت (أمين الخدمة) بالظبط زي ما هو
-- في Authentication > Users. لو سبته زي ما هو أو الإيميل مش موجود، الباتش بيقف ومبيغيّرش أي حاجة.
--
-- الباتش بيعمل:
--   1) جدول kt_profiles: كل حساب له دور (admin أو servant) ومربوط بخادم من قائمة الخدام.
--   2) أي حساب مالوش ملف (profile) مبيقدرش يقرأ ولا يكتب أي حاجة (قفل افتراضي).
--   3) الخادم (servant) مبيشوفش غير مخدومي الفصل/الفصول اللي أمين الخدمة حطه فيها في التوزيعة، من غير
--      أرقام تليفونات ولا عناوين ولا تواريخ ميلاد، ومبيشوفش رمز المدير ولا سجل التدقيق ولا الافتقاد.
--   4) الخادم يقدر يسجّل حضور بس في الاجتماعات اللي هو متوزع فيها، ولفصله هو، وطالما الاجتماع مش مُنهى.
--   5) كل سجل حضور بيتختم من السيرفر باسم اللي سجّله ووقته (recordedBy / recordedAt)، والخادم مقدرش يزوّرها.
--   6) لما أمين الخدمة يحط خادم في توزيعة، بتتسجل له إشعار (جدول kt_notifications) بيظهر عنده في التطبيق.
--   7) أخطاء قديمة: لو خادمين سجّلوا نفس المخدوم في نفس اللحظة، آخر تسجيل بيفضل (من غير خطأ).
-- مفيش أي أمر DELETE/UPDATE من غير WHERE (عشان قاعدة Supabase اللي طلعت قبل كده).
-- آمن لو اتكرر تشغيله.
-- ======================================================================================================

-- (بدون BEGIN/COMMIT: السكريبت كله بيتنفّذ كمعاملة واحدة تلقائيًا، لو أي سطر فشل كل حاجة بترجع زي ما كانت)

-- ============ 1) الجداول ============
create table if not exists public.kt_profiles (
  user_id      uuid primary key references auth.users(id) on delete cascade,
  email        text not null,
  role         text not null check (role in ('admin','servant')),
  servant_id   text,
  display_name text not null default '',
  active       boolean not null default true,
  created_at   timestamptz not null default now()
);
create unique index if not exists kt_profiles_servant_uni on public.kt_profiles (servant_id) where servant_id is not null;

create table if not exists public.kt_notifications (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null,
  kind       text not null,
  title      text not null,
  body       text not null default '',
  meeting_id text not null default '',
  created_at timestamptz not null default now(),
  read_at    timestamptz
);
create unique index if not exists kt_notif_unread_uni on public.kt_notifications (user_id, kind, meeting_id) where read_at is null;
create index if not exists kt_notif_user_idx on public.kt_notifications (user_id, created_at desc);

-- نبضة المزامنة: صف واحد بيتحدّث مع كل حفظ، عشان الخدام (اللي مبيقروش الجداول مباشرة) يعرفوا إن في جديد
create table if not exists public.kt_pulse (id int primary key, at timestamptz not null default now());
insert into public.kt_pulse (id) values (1) on conflict (id) do nothing;

alter table public.kt_profiles      enable row level security;
alter table public.kt_notifications enable row level security;
alter table public.kt_pulse         enable row level security;

-- ============ 2) دوال مساعدة داخلية ============
create or replace function public.kt__role() returns text
language sql stable security definer set search_path = public as $$
  select p.role from public.kt_profiles p where p.user_id = auth.uid() and p.active
$$;

create or replace function public.kt__sid() returns text
language sql stable security definer set search_path = public as $$
  select p.servant_id from public.kt_profiles p where p.user_id = auth.uid() and p.active
$$;

-- الفصول (الصفوف) اللي الخادم مسؤول عنها في اجتماع معيّن:
--  • لو متحدد له فصل في classAssignments: الفصول دي بس.
--  • لو الاجتماع مفيهوش classAssignments خالص وهو متوزع على فقرة: كل الصفوف (مفيش تقسيم فصول أصلًا).
--  • غير كده: ولا صف.
create or replace function public.kt__scope(m jsonb, sid text) returns text[]
language sql immutable as $$
  select case
    when sid is null or sid = '' then array[]::text[]
    when exists (select 1 from jsonb_array_elements(coalesce(m->'classAssignments','[]'::jsonb)) c where c->>'servantId' = sid)
      then array(select distinct c->>'grade' from jsonb_array_elements(coalesce(m->'classAssignments','[]'::jsonb)) c where c->>'servantId' = sid)
    when jsonb_array_length(coalesce(m->'classAssignments','[]'::jsonb)) = 0
         and exists (select 1 from jsonb_array_elements(coalesce(m->'segments','[]'::jsonb)) g where g->>'servantId' = sid)
      then array['أولى ثانوي','تانية ثانوي','تالتة ثانوي']
    else array[]::text[] end
$$;

-- كل الخدام المتوزعين في اجتماع (فقرات + فصول)
create or replace function public.kt__placed(m jsonb) returns text[]
language sql immutable as $$
  select coalesce(array_agg(distinct x), array[]::text[]) from (
    select g->>'servantId' as x from jsonb_array_elements(coalesce(m->'segments','[]'::jsonb)) g
    union all
    select c->>'servantId' from jsonb_array_elements(coalesce(m->'classAssignments','[]'::jsonb)) c
  ) t where x is not null and x <> ''
$$;

-- وصف توزيعة الخادم في الاجتماع (للإشعار)
create or replace function public.kt__placement_text(m jsonb, sid text) returns text
language sql immutable as $$
  select trim(both ' ' from concat_ws(' · ',
    (select 'فقرة: ' || string_agg(coalesce(nullif(g->>'title',''),'بدون اسم'), '، ')
       from jsonb_array_elements(coalesce(m->'segments','[]'::jsonb)) g where g->>'servantId' = sid),
    (select 'فصل: ' || string_agg(distinct c->>'grade', '، ')
       from jsonb_array_elements(coalesce(m->'classAssignments','[]'::jsonb)) c where c->>'servantId' = sid)
  ))
$$;

create or replace function public.kt__locked(m jsonb) returns boolean
language sql immutable as $$
  select coalesce(m->>'lifecycle','') in ('completed','legacy_approved') or coalesce(m->>'status','') = 'cancelled'
$$;

-- اسم اللي بيسجّل (للختم)
create or replace function public.kt__actor_name() returns text
language sql stable security definer set search_path = public as $$
  select coalesce(nullif((select s.data->>'name' from public.kt_servants s where s.id = p.servant_id), ''), nullif(p.display_name,''), p.email)
  from public.kt_profiles p where p.user_id = auth.uid() and p.active
$$;

-- ============ 3) فحص صلاحية عملية واحدة للخادم (بترمي خطأ لو مش مسموح) ============
create or replace function public.kt__servant_check(op jsonb, sid text) returns void
language plpgsql security definer set search_path = public as $$
declare
  s text := op->>'s'; o text := op->>'o';
  m jsonb; d jsonb; old jsonb; grade text; stid text;
begin
  if s = 'metadata' and o = 'put' and (op->>'id') in ('lastSave','dataVersion') then return; end if;   -- بيتجاهلوا في kt__apply

  if s = 'attendance' and o = 'put' then
    d := op->'d';
    if d is null or (d->>'meetingId') is null or (d->>'studentId') is null then raise exception 'سجل حضور ناقص'; end if;
    if coalesce(d->>'status','') not in ('present','absent','excused') then raise exception 'حالة حضور غير صالحة'; end if;
    select data into m from public.kt_meetings where id = d->>'meetingId';
    if m is null then raise exception 'الاجتماع غير موجود'; end if;
    if public.kt__locked(m) then raise exception 'الاجتماع مُنهى أو ملغي ولا يقبل تعديل الحضور'; end if;
    select data->>'grade' into grade from public.kt_students where id = d->>'studentId';
    if grade is null or not (grade = any(public.kt__scope(m, sid))) then
      raise exception 'مش مسموح لك تسجل حضور المخدوم ده (مش من فصلك في الاجتماع ده)';
    end if;
    return;
  end if;

  if s = 'attendance' and o = 'del' then
    select data into old from public.kt_attendance where id = op->>'id';
    if old is null then return; end if;
    select data into m from public.kt_meetings where id = old->>'meetingId';
    if m is null then raise exception 'الاجتماع غير موجود'; end if;
    if public.kt__locked(m) then raise exception 'الاجتماع مُنهى أو ملغي ولا يقبل تعديل الحضور'; end if;
    stid := old->>'studentId';
    select data->>'grade' into grade from public.kt_students where id = stid;
    if grade is null or not (grade = any(public.kt__scope(m, sid))) then
      raise exception 'مش مسموح لك تعدّل حضور المخدوم ده';
    end if;
    return;
  end if;

  if s = 'meetings' and o = 'put' then
    -- مسموح بس تحديث حالة الاجتماع التلقائية (lifecycle / attendanceCompletedAt) نتيجة تسجيل الحضور
    d := op->'d';
    select data into old from public.kt_meetings where id = op->>'id';
    if old is null or d is null then raise exception 'مش مسموح لك تعدّل الاجتماعات'; end if;
    if not (sid = any(public.kt__placed(old))) then raise exception 'مش مسموح لك تعدّل الاجتماع ده'; end if;
    if public.kt__locked(old) then raise exception 'الاجتماع مُنهى ولا يقبل تعديل'; end if;
    if (old - 'lifecycle' - 'attendanceCompletedAt') <> (d - 'lifecycle' - 'attendanceCompletedAt') then
      raise exception 'التوزيعة وبيانات الاجتماع بيعدّلها أمين الخدمة بس';
    end if;
    if coalesce(d->>'lifecycle','') not in ('preparing','distribution_ready','in_progress') then
      raise exception 'مش مسموح لك تغيّر حالة الاجتماع';
    end if;
    return;
  end if;

  raise exception 'مفيش صلاحية للعملية دي (أمين الخدمة بس)';
end $$;

-- ============ 4) تطبيق العمليات (مع الصلاحيات والختم والإشعارات) ============
create or replace function public.kt__apply(ops jsonb, p_stamp boolean) returns void
language plpgsql security definer set search_path = public as $$
declare
  op jsonb; tbl text; me_role text; me_sid text; me_name text;
  d jsonb; old jsonb; conflict_row record; stamp jsonb; ts text;
  oldp text[]; newp text[]; psid text; target uuid; mname text; touched boolean := false;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  me_role := public.kt__role();
  if me_role is null then raise exception 'حسابك مش متربط بخادم. كلّم أمين الخدمة.'; end if;
  me_sid := public.kt__sid();
  me_name := public.kt__actor_name();
  ts := to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"');

  for op in select * from jsonb_array_elements(ops) loop
    tbl := case op->>'s'
      when 'servants' then 'kt_servants' when 'students' then 'kt_students'
      when 'meetings' then 'kt_meetings' when 'attendance' then 'kt_attendance'
      when 'auditLog' then 'kt_auditlog' when 'outreach' then 'kt_outreach'
      when 'settings' then 'kt_settings' when 'metadata' then 'kt_metadata'
      else null end;
    if tbl is null then raise exception 'unknown store: %', op->>'s'; end if;

    if me_role <> 'admin' then
      perform public.kt__servant_check(op, me_sid);
      if op->>'s' = 'metadata' then continue; end if;   -- lastSave/dataVersion: نتجاهلها للخادم
    end if;

    if op->>'o' = 'clear' then
      execute format('delete from public.%I where true', tbl);
      touched := true;

    elsif op->>'o' = 'del' then
      if tbl in ('kt_settings','kt_metadata') then
        execute format('delete from public.%I where key = $1', tbl) using (op->>'id');
      else
        execute format('delete from public.%I where id = $1', tbl) using (op->>'id');
      end if;
      touched := true;

    elsif op->>'o' = 'put' then
      if tbl in ('kt_settings','kt_metadata') then
        execute format('insert into public.%I (key, value, updated_at) values ($1, $2, now())
                        on conflict (key) do update set value = excluded.value, updated_at = now()', tbl)
          using (op->>'id'), (op->'v');

      elsif tbl = 'kt_attendance' then
        d := op->'d';
        -- السجل الموجود حاليًا لنفس (الاجتماع، المخدوم) سواء بنفس الـid أو بـid تاني
        select a.id, a.data into conflict_row from public.kt_attendance a
          where a.data->>'meetingId' = d->>'meetingId' and a.data->>'studentId' = d->>'studentId' limit 1;
        old := conflict_row.data;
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
        select m.data into old from public.kt_meetings m where m.id = op->>'id';
        insert into public.kt_meetings (id, data, updated_at) values (op->>'id', d, now())
          on conflict (id) do update set data = excluded.data, updated_at = now();
        -- إشعار لكل خادم اتحط في التوزيعة لأول مرة (أمين الخدمة بس هو اللي يعدّل التوزيعة)
        if me_role = 'admin' and not public.kt__locked(d) then
          oldp := public.kt__placed(coalesce(old, '{}'::jsonb));
          newp := public.kt__placed(d);
          mname := coalesce(nullif(d->>'name',''), 'اجتماع') || coalesce(' · ' || nullif(d->>'date',''), '');
          foreach psid in array newp loop
            if not (psid = any(oldp)) then
              select p.user_id into target from public.kt_profiles p where p.servant_id = psid and p.active limit 1;
              if target is not null and target <> auth.uid() then
                insert into public.kt_notifications (user_id, kind, title, body, meeting_id)
                  values (target, 'placed', 'اتحطيت في توزيعة اجتماع', mname || coalesce(E'\n' || nullif(public.kt__placement_text(d, psid),''), ''), op->>'id')
                  on conflict (user_id, kind, meeting_id) where read_at is null
                  do update set body = excluded.body, created_at = now();
              end if;
              target := null;
            end if;
          end loop;
        end if;

      else
        execute format('insert into public.%I (id, data, updated_at) values ($1, $2, now())
                        on conflict (id) do update set data = excluded.data, updated_at = now()', tbl)
          using (op->>'id'), (op->'d');
      end if;
      touched := true;
    else
      raise exception 'unknown op: %', op->>'o';
    end if;
  end loop;

  if touched then update public.kt_pulse set at = now() where id = 1; end if;
end $$;

create or replace function public.kt_apply(ops jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.kt__apply(ops, true);
end $$;

-- الدفعات الكبيرة (استيراد/استعادة): أمين الخدمة بس، ومن غير ختم (بتحافظ على الأسماء اللي في النسخة)
create or replace function public.kt_stage_begin() returns uuid
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  if public.kt__role() is distinct from 'admin' then raise exception 'الاستيراد والاستعادة لأمين الخدمة بس'; end if;
  return gen_random_uuid();
end $$;

create or replace function public.kt_stage_chunk(batch uuid, seq int, ops jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  if public.kt__role() is distinct from 'admin' then raise exception 'الاستيراد والاستعادة لأمين الخدمة بس'; end if;
  insert into public.kt_staging (batch, seq, ops) values (batch, seq, ops);
end $$;

create or replace function public.kt_stage_commit(batch uuid) returns void
language plpgsql security definer set search_path = public as $$
declare chunk record;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  if public.kt__role() is distinct from 'admin' then raise exception 'الاستيراد والاستعادة لأمين الخدمة بس'; end if;
  for chunk in select s.ops from public.kt_staging s where s.batch = kt_stage_commit.batch order by s.seq loop
    perform public.kt__apply(chunk.ops, false);
  end loop;
  delete from public.kt_staging s where s.batch = kt_stage_commit.batch;
end $$;

create or replace function public.kt_stage_abort(batch uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  if public.kt__role() is distinct from 'admin' then raise exception 'الاستيراد والاستعادة لأمين الخدمة بس'; end if;
  delete from public.kt_staging s where s.batch = kt_stage_abort.batch;
end $$;

-- ============ 5) القراءة (مفلترة حسب الدور) ============
create or replace function public.kt_pull() returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  r text; sid text; grades text[];
  strip_student text[] := array['phone','phoneOwner','whatsappNumber','contactNumber','sameWhatsappContact','noWhatsapp','additionalPhones','legacyPhone','legacyPhoneOwner','phoneNeedsReview','contactSchema','birthDate','birthDateLegacy','address','notes'];
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  r := public.kt__role();
  if r is null then raise exception 'no_profile'; end if;

  if r = 'admin' then
    return jsonb_build_object(
      'servants',   (select coalesce(jsonb_agg(x.data order by x.id), '[]'::jsonb) from kt_servants x),
      'students',   (select coalesce(jsonb_agg(x.data order by x.id), '[]'::jsonb) from kt_students x),
      'meetings',   (select coalesce(jsonb_agg(x.data order by x.id), '[]'::jsonb) from kt_meetings x),
      'attendance', (select coalesce(jsonb_agg(x.data order by x.id), '[]'::jsonb) from kt_attendance x),
      'auditLog',   (select coalesce(jsonb_agg(x.data order by x.id), '[]'::jsonb) from kt_auditlog x),
      'outreach',   (select coalesce(jsonb_agg(x.data order by x.id), '[]'::jsonb) from kt_outreach x),
      'settings',   (select coalesce(jsonb_object_agg(x.key, x.value), '{}'::jsonb) from kt_settings x),
      'metadata',   (select coalesce(jsonb_object_agg(x.key, x.value), '{}'::jsonb) from kt_metadata x)
    );
  end if;

  sid := public.kt__sid();
  select coalesce(array_agg(distinct g), array[]::text[]) into grades
    from (select unnest(public.kt__scope(m.data, sid)) as g from kt_meetings m) t;

  return jsonb_build_object(
    'servants',   (select coalesce(jsonb_agg((x.data - 'phone' - 'notes') order by x.id), '[]'::jsonb) from kt_servants x),
    'students',   (select coalesce(jsonb_agg((x.data - strip_student) order by x.id), '[]'::jsonb) from kt_students x where (x.data->>'grade') = any(grades)),
    'meetings',   (select coalesce(jsonb_agg(x.data order by x.id), '[]'::jsonb) from kt_meetings x),
    'attendance', (select coalesce(jsonb_agg(a.data order by a.id), '[]'::jsonb) from kt_attendance a
                    where exists (select 1 from kt_students s where s.id = a.data->>'studentId' and (s.data->>'grade') = any(grades))),
    'auditLog',   '[]'::jsonb,
    'outreach',   '[]'::jsonb,
    'settings',   '{}'::jsonb,
    'metadata',   (select coalesce(jsonb_object_agg(x.key, x.value), '{}'::jsonb) from kt_metadata x where x.key in ('dataVersion','migration'))
  );
end $$;

-- بيانات حسابي (الدور + الخادم المربوط)
create or replace function public.kt_me() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  return (select jsonb_build_object('userId', p.user_id, 'role', p.role, 'servantId', p.servant_id,
                                    'name', public.kt__actor_name(), 'email', p.email)
          from public.kt_profiles p where p.user_id = auth.uid() and p.active);
end $$;

-- ============ 6) إدارة الحسابات (أمين الخدمة بس) ============
create or replace function public.kt_admin_list() returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or public.kt__role() is distinct from 'admin' then raise exception 'أمين الخدمة بس'; end if;
  return jsonb_build_object(
    'profiles', (select coalesce(jsonb_agg(jsonb_build_object('userId', p.user_id, 'email', p.email, 'role', p.role,
                   'servantId', p.servant_id, 'name', coalesce(nullif((select s.data->>'name' from kt_servants s where s.id = p.servant_id),''), p.display_name),
                   'active', p.active) order by p.role, p.email), '[]'::jsonb) from kt_profiles p),
    'unlinked', (select coalesce(jsonb_agg(jsonb_build_object('userId', u.id, 'email', u.email) order by u.email), '[]'::jsonb)
                   from auth.users u where not exists (select 1 from kt_profiles p where p.user_id = u.id))
  );
end $$;

create or replace function public.kt_admin_link(p_email text, p_servant_id text) returns void
language plpgsql security definer set search_path = public as $$
declare uid uuid; sname text; other uuid;
begin
  if auth.uid() is null or public.kt__role() is distinct from 'admin' then raise exception 'أمين الخدمة بس'; end if;
  select u.id into uid from auth.users u where lower(u.email) = lower(trim(p_email)) limit 1;
  if uid is null then raise exception 'مفيش حساب بالإيميل ده في Supabase. اعمله من Authentication > Users الأول.'; end if;
  select s.data->>'name' into sname from public.kt_servants s where s.id = p_servant_id;
  if sname is null then raise exception 'الخادم ده مش موجود في قائمة الخدام.'; end if;
  select p.user_id into other from public.kt_profiles p where p.servant_id = p_servant_id and p.user_id <> uid limit 1;
  if other is not null then raise exception 'الخادم ده مربوط بحساب تاني. افصله الأول.'; end if;
  insert into public.kt_profiles (user_id, email, role, servant_id, display_name, active)
    values (uid, (select u.email from auth.users u where u.id = uid), 'servant', p_servant_id, sname, true)
    on conflict (user_id) do update set servant_id = excluded.servant_id, display_name = excluded.display_name, active = true;
  update public.kt_pulse set at = now() where id = 1;
end $$;

create or replace function public.kt_admin_unlink(p_user_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or public.kt__role() is distinct from 'admin' then raise exception 'أمين الخدمة بس'; end if;
  if p_user_id = auth.uid() then raise exception 'مينفعش تفصل حسابك إنت.'; end if;
  delete from public.kt_profiles where user_id = p_user_id and role <> 'admin';
  update public.kt_pulse set at = now() where id = 1;
end $$;

-- ============ 7) الإشعارات ============
create or replace function public.kt_notif_read(p_ids uuid[] default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  update public.kt_notifications set read_at = now()
    where user_id = auth.uid() and read_at is null and (p_ids is null or id = any(p_ids));
end $$;

-- ============ 8) سياسات القراءة المباشرة (RLS) ============
-- القراءة المباشرة من الجداول: أمين الخدمة بس. الخدام بيقروا من kt_pull المفلترة.
do $$
declare t text;
begin
  foreach t in array array['kt_servants','kt_students','kt_meetings','kt_attendance','kt_auditlog','kt_outreach','kt_settings','kt_metadata'] loop
    execute format('drop policy if exists "kt_read_auth" on public.%I', t);
    execute format('drop policy if exists "kt_read_admin" on public.%I', t);
    execute format('create policy "kt_read_admin" on public.%I for select to authenticated using (public.kt__role() = ''admin'')', t);
  end loop;
end $$;

drop policy if exists "kt_profiles_read" on public.kt_profiles;
create policy "kt_profiles_read" on public.kt_profiles for select to authenticated
  using (user_id = auth.uid() or public.kt__role() = 'admin');

drop policy if exists "kt_notif_read_own" on public.kt_notifications;
create policy "kt_notif_read_own" on public.kt_notifications for select to authenticated using (user_id = auth.uid());

drop policy if exists "kt_pulse_read" on public.kt_pulse;
create policy "kt_pulse_read" on public.kt_pulse for select to authenticated using (public.kt__role() is not null);

-- ============ 9) صلاحيات تنفيذ الدوال ============
revoke all on function public.kt__role() from public, anon;
revoke all on function public.kt__sid() from public, anon;
revoke all on function public.kt__actor_name() from public, anon, authenticated;
revoke all on function public.kt__servant_check(jsonb, text) from public, anon, authenticated;
revoke all on function public.kt__apply(jsonb, boolean) from public, anon, authenticated;
grant execute on function public.kt__role() to authenticated;
grant execute on function public.kt__sid() to authenticated;
do $$
declare f text;
begin
  foreach f in array array[
    'kt_apply(jsonb)','kt_pull()','kt_me()','kt_stage_begin()','kt_stage_chunk(uuid,int,jsonb)','kt_stage_commit(uuid)','kt_stage_abort(uuid)',
    'kt_admin_list()','kt_admin_link(text,text)','kt_admin_unlink(uuid)','kt_notif_read(uuid[])'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

-- ============ 10) المزامنة اللحظية ============
do $$
declare t text;
begin
  foreach t in array array['kt_pulse','kt_notifications'] loop
    begin
      execute format('alter publication supabase_realtime add table public.%I', t);
    exception when duplicate_object then null;
    end;
  end loop;
end $$;

-- ============ 11) أول أمين خدمة (آخر خطوة، لو فشلت كل حاجة بترجع زي ما كانت) ============
do $$
declare
  admin_email text := 'ضع_ايميلك_هنا';   -- <<< غيّر السطر ده: إيميلك إنت (أمين الخدمة) زي ما هو في Authentication > Users
  uid uuid;
begin
  select u.id into uid from auth.users u where lower(u.email) = lower(trim(admin_email)) limit 1;
  if uid is null then
    raise exception 'مفيش مستخدم بالإيميل "%" في Authentication > Users. عدّل سطر admin_email في الباتش (القسم 11) وشغّله تاني. مفيش أي حاجة اتغيّرت.', admin_email;
  end if;
  insert into public.kt_profiles (user_id, email, role, display_name, active)
    values (uid, (select u.email from auth.users u where u.id = uid), 'admin', 'أمين الخدمة', true)
    on conflict (user_id) do update set role = 'admin', active = true;
end $$;


-- بعد ما يخلص: كل حساب تاني في Authentication محتاج يتربط بخادم من التطبيق (الإعدادات ← حسابات الخدام)
-- وإلا هيشوف رسالة "حسابك مش متربط" ومش هيقدر يقرأ حاجة.
