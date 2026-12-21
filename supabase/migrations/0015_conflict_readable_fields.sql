/* 0015 — a conflict report returns only what the caller's role may read.
 *
 * -- Date: 21 Dec 2026
 * -- Statement: adds public.kt__hidden_fields(tbl, role); replaces public.kt_apply(jsonb) and
 *    public.kt_pull(); narrows the grant on public.kt__conflict_guard. No column, row or policy change.
 * -- Why: 0014 limited the server payload to the fields the op touched, but the caller chooses the
 *    fields. A servant in his own grade could send a student put with a stale base and made-up
 *    values for examToken, address, notes or photo, and the report answered with the server's real
 *    values for exactly those fields — the ones kt_pull strips from him and the trigger refuses to
 *    let him write. A write check was standing in for a read grant. Reproduced on production.
 * -- Fix: one definition of the hidden list, kt__hidden_fields, used by kt_pull and by kt_apply, so
 *    the two cannot drift. The conflict comparison, the missing-key test and the server payload all
 *    skip hidden fields: they cannot force a conflict, cannot be probed for their value, and are
 *    never returned. The older-mark path runs the same guard before it reports the stored mark, and
 *    kt__conflict_guard is no longer executable by a client — it was a permission oracle.
 * -- Verification: in one rollback on production, red first — the servant field-probe returns real
 *    hidden values against 0014; after 0015 the same call returns no hidden field, an admin still
 *    gets a usable conflict row, an out-of-scope older mark is refused instead of reported, and the
 *    guard is not executable by authenticated. NOT APPLIED: awaiting review.
 * -- Revert: restore the 0014 bodies of kt_apply and the pre-0015 kt_pull, drop kt__hidden_fields,
 *    and re-grant execute on kt__conflict_guard to authenticated.
 */
begin;

create or replace function public.kt__hidden_fields(p_tbl text, p_role text) returns text[]
language sql immutable set search_path to 'public' as $fn$
  /* الحقول اللي الدور ده مش من حقه يقراها في الجدول ده. التعريف الوحيد: kt_pull بيشيلها
     عند التحميل، وkt_apply بيستثنيها من تقرير التعارض. */
  select case
    when p_role in ('admin', 'test_admin') then array[]::text[]
    when p_tbl = 'kt_students' then array['examToken','photo','address','notes','additionalPhones','legacyPhone','legacyPhoneOwner','birthDateLegacy']
    when p_tbl = 'kt_servants' then array['phone','notes','photo']
    else array[]::text[]
  end
$fn$;
revoke execute on function public.kt__hidden_fields(text, text) from public;
grant execute on function public.kt__hidden_fields(text, text) to service_role;

/* kt__conflict_guard: تنفيذ للعميل ممنوع — كان أوراكل صلاحيات (يرمي أو يعدي على أي id) */
revoke execute on function public.kt__conflict_guard(jsonb, text, jsonb) from authenticated;
revoke execute on function public.kt__conflict_guard(jsonb, text, jsonb) from public;
grant execute on function public.kt__conflict_guard(jsonb, text, jsonb) to service_role;

create or replace function public.kt_apply(ops jsonb) returns jsonb
language plpgsql security definer set search_path to 'public' as $fn$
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
begin
  me_role := public.kt__role();
  for op in select * from jsonb_array_elements(ops) loop
    tbl := case op->>'s'
      when 'servants' then 'kt_servants' when 'students' then 'kt_students'
      when 'meetings' then 'kt_meetings' when 'attendance' then 'kt_attendance'
      when 'outreach' then 'kt_outreach'
      else null end;

    if tbl is null then
      keep := keep || jsonb_build_array(op);
      continue;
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
end $fn$;

revoke execute on function public.kt_apply(ops jsonb) from public;
grant execute on function public.kt_apply(ops jsonb) to authenticated;
grant execute on function public.kt_apply(ops jsonb) to service_role;

/* نفس تعريف الحقول المحجوبة بيستخدمه التحميل، فما ينفعش الاتنين يختلفوا */
create or replace function public.kt_pull()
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
                    where (x.data->>'grade') = any(grades)
                      and not public.kt__is_test(x.id, x.data)),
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
                                     and (s.data->>'grade') = any(grades))),
    'settings',   (select coalesce(jsonb_object_agg(x.key, x.value), '{}'::jsonb)
                     from public.kt_settings x
                    where x.key = any(settings_read) and not starts_with(x.key, 'test:')),
    'metadata',   (select coalesce(jsonb_object_agg(x.key, x.value), '{}'::jsonb)
                     from public.kt_metadata x
                    where x.key in ('dataVersion','migration'))
  );
end $function$;
revoke execute on function public.kt_pull() from public;
grant execute on function public.kt_pull() to authenticated;
grant execute on function public.kt_pull() to service_role;

commit;
