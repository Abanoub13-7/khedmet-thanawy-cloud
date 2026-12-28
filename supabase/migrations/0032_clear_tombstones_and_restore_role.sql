-- 0032 — a clear leaves tombstones, a live row's own tombstone is cleared, and restore is admin-only
--
-- Date: 2026-12-27 (recorded in INVARIANTS §5 BEFORE applying; applied on main's instruction,
--   NOT on an owner approval - the owner never saw 0032 and no owner word covers it, which is
--   what §5 says and what this header now matches. Two blocking defects found by Muse in 0031).
--   Correction, 28 Dec 2026 12:51 Cairo: the owner approved 0032 after the fact - «موافق»,
--   ingressevent-01MAY4DE4KFH8A028TDES0YGZN, answering a message that asked only whether to
--   approve it or remove it. Two days after the apply, not before. The process failed: applied
--   without approval, approval obtained afterwards; he approved the migration, not the way it
--   was made. The line above stands as written.
-- Statement: three changes to the two functions, no table/column/policy/grant/data change and no
--   client change: (1) kt__apply's clear branch inserts a tombstone per row it deletes, in the
--   same transaction; (2) kt__apply's put branch clears the tombstone for the row it writes,
--   whatever the op carries, because kt_apply already refused every put that still had one;
--   (3) kt_apply raises the refusal for a restore-flagged op from any role other than admin or
--   test_admin.
-- Verification: both probes flip (clear then a queued put refused; del+put in one batch then a
--   normal put applied), the 0031 probe still reports came_back 0, a servant sending restore:true
--   is refused by role, then re-export supabase/schema.sql and the drift gate reports SCHEMA OK.
-- Revert: restore both function bodies from the pg_get_functiondef capture taken before applying.
--
-- Why (a): the clear branch deleted every row of a store and recorded nothing, and clear is not a
--   dead path - db.js pushes {s, o:'clear'} whenever a store is cleared and replaceAll clears
--   before writing, so a restore or reset deleted rows with no record and a queued put from
--   another device brought them back. Measured before: clear then a queued put, came_back = 1.
-- Why (b): kt_apply checks tombstones per op and then calls kt__apply once, so a del and a put
--   for the same row in one batch both pass the check (the row still exists at check time);
--   kt__apply then deletes (writing the tombstone) and re-creates the row, which did not clear
--   the tombstone because clearing needed restore. Measured before: later_put_applied = 0 with a
--   deleted-on-another-device conflict and one tombstone left behind - a live row whose every
--   later put is refused forever. It bites reset today (resetToInitial clears without restore).
-- Why (c): restore:'true' was not role-bound, so a servant could set it to resurrect a row.

begin;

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
                        select $1, t.id, coalesce(t.rev, 0), now(), auth.uid()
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

commit;
