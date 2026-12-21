/* 0014 — a conflict report never hands back a row the caller could not read, plus three 0013 fixes.
 *
 * -- Date: 21 Dec 2026
 * -- Statement: adds public.kt__conflict_guard(op, tbl, srv_row) and replaces the body of
 *    public.kt_apply(jsonb). No column, row, policy or grant changes; kt__apply untouched.
 * -- Why: 0013 built the conflict entry, including the whole server row, before kt__apply ran, and
 *    kt__apply is where the role, scope and test-lab checks live. Reproduced on production against
 *    0013: an unlinked account, a test_admin on a real row and a servant outside its scope each got
 *    the full row; a delete on a stale base applied silently.
 * -- Fix: the guard runs the same checks the write would and raises, so an unauthorized op gets its
 *    refusal and no row. The entry carries only the fields the op wrote (partial, fields, why).
 *    Attendance is matched by (meetingId, studentId); a stale base missing server keys is a
 *    conflict instead of a silent key loss; a delete on a stale base is refused and reported.
 * -- Verification: in one rollback on production, red first, then the same cases after 0014; then
 *    the three refusals and one authorized conflict row through the real HTTP path with tokens.
 * -- Revert: restore the 0013 body of kt_apply and drop public.kt__conflict_guard.
 */
begin;

create or replace function public.kt__conflict_guard(op jsonb, tbl text, srv_row jsonb) returns void
language plpgsql security definer set search_path to 'public' as $fn$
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
end $fn$;

revoke execute on function public.kt__conflict_guard(jsonb, text, jsonb) from public;
grant execute on function public.kt__conflict_guard(jsonb, text, jsonb) to authenticated;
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
begin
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
            'partial', true, 'fields', '[]'::jsonb, 'server', jsonb_build_object(),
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
        their_mark := coalesce((cur_data->>'markedAt')::timestamptz, (select marked_at from public.kt_attendance where id = op->>'id'));
      exception when others then
        their_mark := null;
      end;
      if my_mark is not null and their_mark is not null and my_mark < their_mark then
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

    /* أساس أقدم: لو الحقول اللي بيكتبها ما اتغيّرتش على السيرفر، ده دمج حقل بحقل ويمرّ */
    touched := coalesce(op->'d', '{}'::jsonb);
    differs := false;
    for k in select jsonb_object_keys(touched) loop
      if coalesce(cur_data->k, 'null'::jsonb) is distinct from touched->k then differs := true; exit; end if;
    end loop;
    /* الاستبدال الكامل بيمسح أي مفتاح مش موجود في العملية: لو الصف على السيرفر فيه مفاتيح
       العملية مش شايلها، ده مش دمج — ده فقد مفتاح، ولازم يبقى تعارض. */
    missing_keys := exists (select 1 from jsonb_object_keys(cur_data) k2 where not (touched ? k2));

    if differs or missing_keys then
      /* الصلاحية قبل أي بيانات: من غير كده العميل يقرا صفًا ما يقدرش يقراه */
      perform public.kt__conflict_guard(op, tbl, cur_data);
      select coalesce(jsonb_object_agg(k3, cur_data->k3), '{}'::jsonb) into touched_server
        from jsonb_object_keys(touched) k3;
      conflicts := conflicts || jsonb_build_array(jsonb_build_object(
        'store', op->>'s', 'id', op->>'id', 'rev', cur_rev,
        'why', case when differs then 'field' else 'missing-keys' end,
        'partial', true,
        'fields', (select coalesce(jsonb_agg(k4), '[]'::jsonb) from jsonb_object_keys(touched) k4),
        'server', touched_server,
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

commit;
