/* 0013 — a write built on a stale base is refused and reported, and a write with no base is not.
 *
 * -- Date: 21 Dec 2026
 * -- Statement: replaces the body of public.kt_apply(jsonb) only. No column added or dropped, no
 *    row rewritten, no grant changed, public.kt__apply untouched. The new body filters the batch
 *    before it calls kt__apply: an op whose baseRev is older than the row's rev and whose fields
 *    overlap what changed on the server is held back and reported with the server's own row, and
 *    an attendance mark older than the stored mark is ignored and reported. Everything else is
 *    passed through exactly as before.
 * -- Verification: inside one rollback on production — an op with no baseRev (the shape the live
 *    2.6.99 client sends) applies and the row count is unchanged; an op with a stale base on a
 *    changed field is refused with a conflict entry carrying the server's value; a save through
 *    the old client path still succeeds. Then the same through the real write path.
 * -- Revert: restore the 0012 body of kt_apply (kept in supabase/migrations/0012_*.sql).
 *
 * Owner's go-ahead, relayed by main verbatim: «تمام موافق كمل» (21 Dec 2026), and the explicit
 * instruction of 21 Dec: a missing base is "no claim" and behaves exactly as today, because
 * production is serving a client that sends none.
 *
 * Deliberately NOT here: writing kt_attendance.marked_at. The column exists from 0012, but setting
 * it after the apply would be a second UPDATE on the same row, which the rev trigger would count
 * as another revision and confuse every client's base. The comparison uses the mark time that is
 * already inside the row's data; filling the column is a later, explicit step.
 */
begin;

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
  k text;
  differs boolean;
  my_mark timestamptz;
  their_mark timestamptz;
begin
  for op in select * from jsonb_array_elements(ops) loop
    tbl := case op->>'s'
      when 'servants' then 'kt_servants' when 'students' then 'kt_students'
      when 'meetings' then 'kt_meetings' when 'attendance' then 'kt_attendance'
      when 'outreach' then 'kt_outreach'
      else null end;

    /* غير الجداول ذات النسخ (إعدادات/تدقيق/ميتاداتا): تمر زي ما هي */
    if tbl is null or coalesce(op->>'o','') <> 'put' then
      keep := keep || jsonb_build_array(op);
      continue;
    end if;

    execute format('select rev, data from public.%I where id = $1', tbl)
      into cur_rev, cur_data using (op->>'id');

    /* وقت الضغطة: العلامة الأقدم بتتجاهل، لأن الحضور حالة بتفوز بأحدث وقت حدث مش بأحدث رفع.
       القيمة غير المقروءة = مفيش علامة: ما ينفعش حقل بايظ يوقّع الحفظ كله. */
    if tbl = 'kt_attendance' then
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
    end if;

    /* مفيش أساس: العميل ده ما بيدّعيش حاجة، فبيتصرّف زي النهارده بالحرف */
    if op->'baseRev' is null or jsonb_typeof(op->'baseRev') = 'null' then
      blind := blind || jsonb_build_array(jsonb_build_object('store', op->>'s', 'id', op->>'id'));
      keep := keep || jsonb_build_array(op);
      continue;
    end if;

    /* أساس مش رقم = مفيش أساس: عميل بايظ أو نسخة قديمة، والحفظ بيمشي زي النهارده */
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
    differs := false;
    touched := coalesce(op->'d', '{}'::jsonb);
    for k in select jsonb_object_keys(touched) loop
      if coalesce(cur_data->k, 'null'::jsonb) is distinct from touched->k then differs := true; exit; end if;
    end loop;

    if differs then
      /* ما بنكتبش: بنرجّع نسخة السيرفر كاملة عشان الشاشة تعرضها جنب نسخة المستخدم */
      conflicts := conflicts || jsonb_build_array(jsonb_build_object(
        'store', op->>'s', 'id', op->>'id', 'rev', cur_rev,
        'server', cur_data, 'at', to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')));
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
