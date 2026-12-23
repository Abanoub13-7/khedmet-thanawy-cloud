-- ============================================================================
-- Migration 0019 — جولات الافتقاد: جولة، توزيع نهائي لكل خادم، بند لكل مخدوم، تقرير، إشعارات
-- Date: 2026-12-23 (recorded in INVARIANTS §5 BEFORE applying)
-- Statement: new JSONB stores kt_rounds and kt_round_items (rev column, RLS
--   admin-read only, test-marker guard); kt_notifications.round_id and split
--   unread-unique indexes so a round notification never parks a round id in
--   meeting_id; kt__apply / kt_apply learn the two stores and roundId joins the
--   test-lab cross-reference check; kt_pull returns a servant only their own
--   items and the rounds that hold them, and widens their students/outreach read
--   to members assigned to them in an open round; kt__servant_check lets a
--   servant write only their own item inside an open round and accepts a round
--   assignment as the outreach scope; new kt__round_has and kt_round_notify.
-- Verification: (1) the tables exist with rev + the marker trigger and a servant
--   cannot select them directly; (2) kt_pull as a servant returns only their
--   items and their rounds; (3) a servant write to someone else's item, or in a
--   closed round, is refused; (4) a servant write to their own item inside an
--   open round succeeds and bumps rev; (5) kt_round_notify('start') inserts one
--   row per servant with items and inserts none the second time, and ('remind')
--   skips a servant with nothing pending; (6) the gate's L1-L4 layers stay green
--   apart from I118, which needs the drill re-run once this is applied.
-- Revert: forward migration 0020: drop kt_round_notify, kt__round_has; restore
--   kt_pull, kt__servant_check, kt__apply, kt_apply from 0018 (unchanged there);
--   drop kt_notifications.round_id and recreate kt_notif_unread_uni without the
--   round_id predicate; drop table kt_round_items, kt_rounds. No data migration:
--   the round tables hold only what this feature wrote.
-- ============================================================================

-- ============================== Tables ==============================

create table if not exists public.kt_rounds (
  id text not null,
  data jsonb not null,
  updated_at timestamp with time zone default now() not null,
  rev bigint default 0 not null
);

create table if not exists public.kt_round_items (
  id text not null,
  data jsonb not null,
  updated_at timestamp with time zone default now() not null,
  rev bigint default 0 not null
);

alter table public.kt_rounds add constraint kt_rounds_pkey PRIMARY KEY (id);
alter table public.kt_round_items add constraint kt_round_items_pkey PRIMARY KEY (id);

-- ============================ Indexes ==============================

/* إشعار واحد غير مقروء لكل (مستخدم، نوع، هدف): للجولة هدفها الخاص (round_id)،
   فالفهرين بيتقسمون على الخانة اللي كل واحد بيستخدمها. */
drop index if exists public.kt_notif_unread_uni;
CREATE UNIQUE INDEX kt_notif_unread_uni ON public.kt_notifications USING btree (user_id, kind, meeting_id) WHERE ((read_at IS NULL) AND (round_id = ''::text));
CREATE UNIQUE INDEX kt_notif_unread_round ON public.kt_notifications USING btree (user_id, kind, round_id) WHERE ((read_at IS NULL) AND (round_id <> ''::text));
CREATE INDEX kt_round_items_round ON public.kt_round_items USING btree (((data ->> 'roundId'::text)));
CREATE INDEX kt_round_items_servant ON public.kt_round_items USING btree (((data ->> 'servantId'::text)));

-- ===================== Notifications: round target =====================

alter table public.kt_notifications add column if not exists round_id text default ''::text not null;

-- ========================= Row Level Security =========================

alter table public.kt_rounds enable row level security;
alter table public.kt_round_items enable row level security;

drop policy if exists "kt_read_admin" on public.kt_rounds;
create policy "kt_read_admin" on public.kt_rounds for select to authenticated
  using ((kt__role() = 'admin'::text) AND (NOT kt__is_test(id, data)));
drop policy if exists "kt_read_admin" on public.kt_round_items;
create policy "kt_read_admin" on public.kt_round_items for select to authenticated
  using ((kt__role() = 'admin'::text) AND (NOT kt__is_test(id, data)));

-- ============================ Table grants ============================

grant insert, select, update, delete, truncate, references, trigger, maintain on public.kt_rounds to anon;
grant insert, select, update, delete, truncate, references, trigger, maintain on public.kt_rounds to authenticated;
grant insert, select, update, delete, truncate, references, trigger, maintain on public.kt_rounds to service_role;
grant insert, select, update, delete, truncate, references, trigger, maintain on public.kt_round_items to anon;
grant insert, select, update, delete, truncate, references, trigger, maintain on public.kt_round_items to authenticated;
grant insert, select, update, delete, truncate, references, trigger, maintain on public.kt_round_items to service_role;

-- ============================== Triggers ==============================

drop trigger if exists kt_test_marker_guard on public.kt_rounds;
CREATE TRIGGER kt_test_marker_guard BEFORE INSERT OR DELETE OR UPDATE ON public.kt_rounds FOR EACH ROW EXECUTE FUNCTION kt__test_marker_guard();
drop trigger if exists kt_test_marker_guard on public.kt_round_items;
CREATE TRIGGER kt_test_marker_guard BEFORE INSERT OR DELETE OR UPDATE ON public.kt_round_items FOR EACH ROW EXECUTE FUNCTION kt__test_marker_guard();
drop trigger if exists kt_rounds_rev on public.kt_rounds;
CREATE TRIGGER kt_rounds_rev BEFORE UPDATE ON public.kt_rounds FOR EACH ROW EXECUTE FUNCTION kt__bump_rev();
drop trigger if exists kt_round_items_rev on public.kt_round_items;
CREATE TRIGGER kt_round_items_rev BEFORE UPDATE ON public.kt_round_items FOR EACH ROW EXECUTE FUNCTION kt__bump_rev();

-- ============================== Functions ==============================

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
      if tbl in ('kt_settings', 'kt_metadata') then
        execute format('delete from public.%I where starts_with(key, ''test:'') = $1', tbl) using is_test_role;
      else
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
        execute format('delete from public.%I where id = $1', tbl) using (op->>'id');
      end if;
      touched := true;

    elsif op->>'o' = 'put' then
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
                  on conflict (user_id, kind, meeting_id) where read_at is null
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

CREATE OR REPLACE FUNCTION public.kt_pull()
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

CREATE OR REPLACE FUNCTION public.kt_round_notify(p_round_id text, p_mode text DEFAULT 'start'::text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  r jsonb; me text; rec record; n integer := 0; kind text; ttl text; bdy text;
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
  select data into r from public.kt_rounds where id = p_round_id;
  if r is null then raise exception 'الجولة غير موجودة'; end if;
  if public.kt__is_test(p_round_id, r) then raise exception 'بيانات الاختبار مش متاحة'; end if;
  if coalesce(r->>'status', '') <> 'open' then return 0; end if;
  kind := 'round_' || p_mode;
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
                where n2.user_id = rec.uid and n2.kind = kind and n2.round_id = p_round_id) then
      continue;
    end if;
    bdy := case when p_mode = 'remind'
             then 'فاضل من جولتك ' || rec.pending || ' من ' || rec.total || ' مخدوم'
             else 'المخدومين بتوعك ' || rec.total || ' مخدوم' end
           || E'\n' || coalesce(nullif(r->>'name', ''), 'جولة افتقاد')
           || coalesce(' · تنتهي ' || nullif(r->>'to', ''), '');
    insert into public.kt_notifications (user_id, kind, title, body, round_id)
      values (rec.uid, kind, ttl, bdy, p_round_id);
    n := n + 1;
  end loop;
  return n;
end $function$;
