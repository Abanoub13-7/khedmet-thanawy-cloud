-- ============================================================================
-- Migration 0027 — حدّ محاولات الرموز لكل مصدر، وتذكير الجولة لصاحبها، وفلتر
--   علامة الاختبار في kt_unpromote وkt_student_revs
-- Date: 2026-12-25 (recorded in INVARIANTS §5 BEFORE applying)
-- Statement: one column plus one index, and four functions replaced. No data change.
--   1) kt_token_failures gains `src` (a 12-hex fingerprint of the LAST x-forwarded-for
--      hop) and an index on (src, at). F1: the counter was global, so a stranger with 41
--      bad tokens in a minute closed the student page and exam start for all 62 members
--      for that minute. The count is now per source and is checked before any insert, so
--      one source cannot spend another's budget. A second, much higher ceiling (300
--      failures a minute across every source) keeps a rotating attacker from turning the
--      per-source limit into no limit at all.
--   2) kt_round_notify: 'remind' now requires the admin, or a servant who has items in
--      that round. F3: before, any active account could fire the service-wide reminder
--      for a round that was not his.
--   3) kt_unpromote: the meeting and round scans that decide whether a promotion can be
--      undone now skip test rows. F10: a test-lab meeting could block a real undo.
--   4) kt_student_revs: skips test rows, matching what kt_pull already hides from the
--      admin. F10.
-- Depends on: 0025, 0026.
-- Verification: a rolled-back block proving the per-source limit, the global ceiling,
--   the reminder ownership, the marker filters, and unchanged counts; then a live export
--   diffed against the regenerated mirror. Zero drift proves the mirror is consistent
--   with the database, not that it is correct — correctness rests on this file and on
--   I323-I325.
-- Revert: drop the column and index, and re-create the four functions from the 0026
--   definitions in supabase/schema.sql at main 389c7f6.
-- ============================================================================
-- Which x-forwarded-for hop is trusted is a property of the gateway, and it was NOT
-- measured: the edge is Supabase's own, and a probe needs a function that echoes the
-- header, which is a schema change I would not make outside a migration. The LAST hop
-- is used because it holds either way: if the edge overwrites the header, the last value
-- is the client it saw; if the edge appends, the value it adds is last and anything the
-- client sent stays to the left without splitting the bucket.

alter table public.kt_token_failures add column if not exists src text not null default '';
create index if not exists kt_token_failures_src_at on public.kt_token_failures (src, at);

CREATE OR REPLACE FUNCTION public.kt__student_by_token(p_token text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  sid text; fails int; total int; hdr text; src text;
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
  src := left(md5(coalesce(nullif(trim(regexp_replace(hdr, '^.*,', '')), ''), 'unknown')), 12);
  /* العدّ لكل مصدر، وقبل أي إدخال: مصدر واحد ما يصرفش رصيد غيره. */
  select count(*) filter (where f.src = src), count(*) into fails, total
    from public.kt_token_failures f
   where f.at > now() - interval '1 minute';
  /* وسقف عام أعلى بكتير: لو حد بيلفّ المصادر عشان يعدّي الحد الفردي، الخدمة كلها بتقفل
     دقيقة بدل ما تفضل مفتوحة بلا أي حد. الصفوف القديمة (src = '') بتتحسب في السقف
     العام بس، ومش بتقع في bucket حد. */
  if total > 300 then raise exception 'busy'; end if;
  if fails > 40 then raise exception 'busy'; end if;
  if p_token is null or p_token !~ '^[A-Za-z0-9_\-]{16,80}$' then
    insert into public.kt_token_failures (at, src) values (now(), src);
    return null;
  end if;
  select t.student_id into sid from public.kt_student_tokens t where t.token = p_token and not t.disabled;
  -- طالب الاختبار مالوش صفحة مخدوم ولا امتحان: التوكن يتعامل كأنه غلط
  if sid is not null and (public.kt__is_test(sid, null)
       or exists (select 1 from public.kt_students s where s.id = sid
                   and public.kt__is_test(s.id, s.data))) then
    sid := null;
  end if;
  if sid is null then
    insert into public.kt_token_failures (at, src) values (now(), src);
    delete from public.kt_token_failures where at < now() - interval '1 day';
    perform pg_sleep(0.4);
    return null;
  end if;
  update public.kt_student_tokens t set last_used_at = now() where t.student_id = sid;
  return sid;
end $function$;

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

