-- ============================================================================
-- Migration 0022 — تراجع عن ترقية السنة (kt_unpromote)
-- Date: 2026-12-24 (recorded in INVARIANTS §5 BEFORE applying)
-- Statement: one SECURITY DEFINER function public.kt_unpromote(p_year, p_reason)
--   that reverses exactly one recorded promotion run. It is admin-only on the
--   server, refuses a year with no run record, a run already undone, a run older
--   than 14 days, a meeting that started after the run, a visit round that started
--   after the run, and any student whose row changed since the run (its rev no
--   longer matches the rev the run recorded) — every refusal names who or what.
--   It restores the before-snapshot the run itself recorded (grade, status,
--   active, graduatedAt, graduatedFrom, promotionYear) and marks the run undone
--   with the actor, time and reason; kt_pulse is bumped. No table, column or
--   policy changes; no data written by the migration itself.
-- Depends on: 0021 (kt_promote must record `before` and `afterRevs`).
-- Verification: run inside a rolled-back transaction against the live schema —
--   servant refused, no-run refused, a real promotion then an undo restoring the
--   exact grade/status/active, a second undo refused, a row edited after the run
--   refused by name, a meeting started after the run refused by name, a round
--   started after the run refused by name, and the 14-day window — then rolled
--   back: pg_proc has no kt_unpromote and no test rows remain.
-- Revert: drop function public.kt_unpromote(text, text); run records that were
--   already undone stay in kt_settings unless deleted deliberately.
-- ============================================================================
--
-- ليه الدالة دي موجودة: التراجع لازم يكون بنفس صرامة الترقية. المتصفح مايصلحش
-- يرجّع صفوف واحد واحد — انقطاع النص بيسيب نص الخدمة مرجّع والنص لأ. وكل رفض
-- بيسمّي السبب: مين اتعدّل، أو أنهي اجتماع/جولة بدأت، مش «مقدرش».
--
-- المرجع اللي التراجع بيتحقق منه هو نفس اللي الترقية سجّلته وقت التنفيذ:
--   before   = قيم كل مخدوم قبل الترقية بالظبط
--   afterRevs = رقم إصدار كل صف بعد الترقية
-- النسخة الاحتياطية اللي التطبيق بياخدها قبل التشغيل هي نفس البيانات دي على
-- القرص، فالتراجع بيتحقق من الصفوف نفسها مش من وعد.

create or replace function public.kt_unpromote(
  p_year text,
  p_reason text default ''
)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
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
   where (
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
   where coalesce(nullif(r.data->>'startedAt', ''), nullif(r.data->>'createdAt', ''))::timestamptz > at
   limit 1;
  if blk is not null then
    raise exception 'بدأت جولة بعد الترقية: % — التراجع مابعدش متاح', blk;
  end if;

  /* كل صف اتغيّر بعد الترقية بيتسمّى، والتراجع كله بيترفض */
  for b in select * from jsonb_array_elements(coalesce(run->'before', '[]'::jsonb)) loop
    select s.rev, s.data into cur_rev, cur_data from public.kt_students s where s.id = b->>'id' for update;
    if cur_rev is null then
      bad := bad || jsonb_build_array(coalesce(cur_data->>'name', b->>'id', 'صف مش موجود'));
      continue;
    end if;
    nm := coalesce(cur_data->>'name', b->>'id');
    if exists (
      select 1 from jsonb_array_elements(coalesce(run->'afterRevs', '[]'::jsonb)) a
       where a->>'id' = b->>'id' and (a->>'rev')::bigint <> cur_rev
    ) then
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

revoke all on function public.kt_unpromote(text, text) from public;
revoke execute on function public.kt_unpromote(text, text) from anon;
grant execute on function public.kt_unpromote(text, text) to authenticated;
