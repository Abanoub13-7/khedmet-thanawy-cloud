-- ============================================================================
-- Migration 0020 — kt_round_notify: the local variable stops shadowing the column
-- Date: 2026-12-23
-- Statement: re-create public.kt_round_notify exactly as 0019 defined it, with the
--   local variable kind renamed to v_kind. 0019 declared `kind text` and also
--   queried kt_notifications.kind in the same statement, so the dedupe check
--   (n2.kind = kind) failed at runtime with 42702 column reference kind is
--   ambiguous, on the first servant row. Nothing else changes: same signature,
--   same body, same SECURITY DEFINER and search_path. The insert column list still
--   names the column kind; only the value it is fed comes from v_kind.
-- Why the rename and not n2.kind: a local named kind next to a column named kind
--   is a trap for the next person who edits this function. Remove the collision.
-- Verification: (1) kt_round_notify(open round, start) as the admin inserts one
--   row per servant with items and returns that count; (2) a second start for the
--   same round returns 0; (3) remind skips a servant whose items are all visited
--   and returns 0; (4) a servant with no items gets no row.
-- Revert: forward migration 0021 re-creating kt_round_notify from 0019 verbatim.
--   The rename is the whole change, so the revert is the same text with v_kind
--   back to kind, and it would reintroduce the 42702.
-- ============================================================================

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
