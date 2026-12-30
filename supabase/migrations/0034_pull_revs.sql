/* 0034 — the pull carries row revisions, so the client's base is a version it actually saw
 *
 * -- Date: 2026-12-29. Owner's approval, relayed by main: the four items approved for this
 *    branch, item one being "real revisions at load".
 * -- Statement: the current kt_pull body becomes public.kt__pull_base() unchanged; a new
 *    public.kt__pull_revs() returns {"<store>|<id>": rev} for the rows the caller can see in the
 *    five stores that carry rev (students, servants, meetings, rounds, round_items); and
 *    public.kt_pull() becomes a two-line wrapper returning kt__pull_base() plus one top-level
 *    key, revs. No table, column, policy or data change; every other key of the payload is
 *    byte-identical to before.
 * -- Why: the client only learned a row's revision from its own writes (kt_apply's revs),
 *    because kt_pull returned data only. A row changed by another client left this client's
 *    base stale, and the next edit of that row was refused as a conflict with «حد تاني عدّل
 *    نفس الحقل» even when nobody else had touched it. Measured: 121 entries for
 *    students+servants+meetings, 877 with 12 rounds of items, 3,397 with a year of weekly
 *    rounds — 2.3 KB / 8.5 KB gzipped against a pull that already carries up to ~2.8 MB of
 *    photos. Visibility: the same predicates as the pull it accompanies (kt__is_test on both
 *    sides; for a servant, kt__my_grades and kt__round_has). An omitted row is no worse than
 *    today: the client falls back to base 0.
 * -- Verification: (in one rollback, before applying) for an admin, a servant and test_admin,
 *    the revs keys are exactly the ids the same caller's kt_pull returns for those five stores;
 *    the payload minus revs is unchanged; authenticated cannot execute kt__pull_base or
 *    kt__pull_revs.
 * -- Revert: drop public.kt__pull_revs and public.kt__pull_base, and restore the kt_pull body
 *    from the pg_get_functiondef capture taken before applying.
 */

begin;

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

create or replace function public.kt__pull_revs() returns jsonb
language plpgsql security definer set search_path to 'public' as $fn$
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
end $fn$;
revoke execute on function public.kt__pull_revs() from public, anon, authenticated;
grant execute on function public.kt__pull_revs() to service_role;

/* الواجهة اللي العميل بينده عليها: نفس الرد بالحرف + مفتاح revs واحد.
   الدالة القديمة اتنقلت لـ kt__pull_base من غير أي تغيير، عشان الجراحة تبقى في مكان واحد. */
create or replace function public.kt_pull() returns jsonb
language plpgsql security definer set search_path to 'public' as $fn$
declare v jsonb;
begin
  v := public.kt__pull_base();
  if v is null then return null; end if;
  return v || jsonb_build_object('revs', public.kt__pull_revs());
end $fn$;
revoke execute on function public.kt_pull() from public;
grant execute on function public.kt_pull() to authenticated;
grant execute on function public.kt_pull() to service_role;

commit;
