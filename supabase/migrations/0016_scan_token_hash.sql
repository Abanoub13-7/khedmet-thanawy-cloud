/* 0016 — a scanned card is proved to the server without the card's key ever reaching a servant's device.
 *
 * -- Date: 21 Dec 2026
 * -- Statement: adds public.kt__token_hash(text); replaces the body of public.kt_apply(jsonb).
 *    No column, row, policy or grant change; public.kt__apply untouched.
 * -- Why: a servant's session never receives examToken, so a card whose QR carries only the token
 *    cannot resolve on a servant's device at all, and the scan path has no way to prove to the
 *    server that the card was actually scanned. Sending the raw token to fix that would put a
 *    student's login key on a servant's device and in the queue.
 * -- Fix: the card carries the student id and the token; the client hashes the token and sends only
 *    the hash with the attendance op. kt_apply resolves the hash against the stored token, refuses an
 *    unknown card, refuses a card that does not belong to the student in the record, and rewrites the
 *    student id from the resolution so the scope check runs on the real student. The token never
 *    returns in any response and is never stored on the device.
 * -- Verification: in one rollback on production, red first — today an attendance op carrying a made-up
 *    hash applies; after 0016 the same op is refused, the right hash applies, another student's hash is
 *    refused, an unknown hash is refused, and an admin with the right hash applies. NOT APPLIED.
 * -- Revert: restore the 0015 body of kt_apply and drop kt__token_hash.
 */
begin;

create or replace function public.kt__token_hash(p_token text) returns text
language sql immutable set search_path to 'public' as $fn$
  select case when p_token is null or p_token = '' then null
              else encode(sha256(convert_to(p_token, 'UTF8')), 'hex') end
$fn$;
revoke execute on function public.kt__token_hash(text) from public;
grant execute on function public.kt__token_hash(text) to service_role;

create or replace function public.kt_apply(ops jsonb)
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
commit;
