-- ============================================================================
-- Migration 0029 — حدّ المحاولات على مسار الفشل بس، وتعليق سبب القراءتين من غير فلتر
-- Date: 2026-12-25 (recorded in INVARIANTS §5 BEFORE applying)
-- Statement: two functions replaced. No schema change, no data change.
--   1) kt__student_by_token: البحث عن الرمز بقى الأول، والعدّ بقى على مسار الفشل بس.
--      قبل كده العدّ كان قبل البحث، فمخدوم معاه رمز صحيح كان بياخد «busy» لو الإجمالي
--      عدّى السقف. الحدّ لكل مصدر 40 في الدقيقة زي ما هو، والسقف العام بقى 600 في
--      الدقيقة — وبيتحسب على الفشل بس، فمخدوم صح ما بيتقفلش أبدًا.
--   2) kt_unpromote: تعليق فوق القراءتين من غير فلتر علامة الاختبار، بيقول إنه بقصد:
--      بيلفّوا على أكواد من لقطة الترقية، وkt_promote بيرفض طالب الاختبار قبل التسجيل.
-- Depends on: 0027, 0028.
-- Verification: نداء برمز غلط بيرجّع bad_token؛ 41 فشل من مصدر واحد بيقفل المصدر ده بس؛
--   رمز صحيح بيدخل والصفحة بتفتح حتى لو مصدر تاني عدّى حدّه؛ والأعداد زي ما هي.
-- Revert: re-create the two functions from the 0028 / 0027 text.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.kt__student_by_token(p_token text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  sid text; fails int; total int; hdr text; v_src text;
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
  v_src := left(md5(coalesce(nullif(trim(regexp_replace(hdr, '^.*,', '')), ''), 'unknown')), 12);
  /* البحث الأول، والعدّ على مسار الفشل بس: الحدّ بيمنع التخمين، وما بيمنعش مخدوم
     معاه رمز صحيح إنه يفتح صفحته. قبل كده كان العدّ قبل البحث، فلمّا يعدّي الإجمالي
     السقف كان المخدوم الصح بياخد «busy» برضه. */
  if p_token is not null and p_token ~ '^[A-Za-z0-9_\-]{16,80}$' then
    select t.student_id into sid from public.kt_student_tokens t where t.token = p_token and not t.disabled;
  end if;
  -- طالب الاختبار مالوش صفحة مخدوم ولا امتحان: التوكن يتعامل كأنه غلط
  if sid is not null and (public.kt__is_test(sid, null)
       or exists (select 1 from public.kt_students s where s.id = sid
                   and public.kt__is_test(s.id, s.data))) then
    sid := null;
  end if;
  if sid is null then
    /* هنا بس بيتحسب الفشل: لكل مصدر، وسقف عام أعلى بكتير (600 في الدقيقة) بيمسك اللي
       بيلفّ المصادر. السقف ده كمان على الفشل بس، فمخدوم معاه رمز صحيح بيدخل في أي وقت. */
    select count(*) filter (where f.src = v_src), count(*) into fails, total
      from public.kt_token_failures f
     where f.at > now() - interval '1 minute';
    if total > 600 then raise exception 'busy'; end if;
    if fails > 40 then raise exception 'busy'; end if;
    insert into public.kt_token_failures (at, src) values (now(), v_src);
    delete from public.kt_token_failures where at < now() - interval '1 day';
    perform pg_sleep(0.4);
    return null;
  end if;
  update public.kt_student_tokens t set last_used_at = now() where t.student_id = sid;
  return sid;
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
    /* القراءة دي من غير فلتر علامة الاختبار بقصد: بتلف على أكواد مسجّلة في لقطة الترقية
       نفسها، وkt_promote بيرفض أي طالب اختبار قبل ما يسجّل أي حاجة، فمفيش لقطة ممكن
       تحتوي كود اختبار. الفلتر هنا مش ناقص — لو حد «صلّحه» بعدين، هيكسر التراجع لصف
       حقيقي بدل ما يحمي حاجة. */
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
    /* القراءة دي من غير فلتر علامة الاختبار بقصد: بتلف على أكواد مسجّلة في لقطة الترقية
       نفسها، وkt_promote بيرفض أي طالب اختبار قبل ما يسجّل أي حاجة، فمفيش لقطة ممكن
       تحتوي كود اختبار. الفلتر هنا مش ناقص — لو حد «صلّحه» بعدين، هيكسر التراجع لصف
       حقيقي بدل ما يحمي حاجة. */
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
