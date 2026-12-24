-- ============================================================================
-- Migration 0021 — ترقية السنة: تنفيذ واحد على السيرفر (kt_promote)
-- Date: 2026-12-24 (recorded in INVARIANTS §5 BEFORE applying)
-- Statement: one new SECURITY DEFINER function public.kt_promote(p_year, p_moves,
--   p_excluded, p_reason) returning the run record. It checks kt__role() = 'admin'
--   on the server, refuses a second run for the same year through
--   kt_settings.'promotionRun:<year>', refuses the whole batch if any listed
--   student's rev differs from the rev captured at review (a stale queued edit),
--   if the student's current grade differs from the reviewed 'from', if the student
--   is already inactive or already graduated, or if it is a test student. Graduation
--   writes status=graduated, graduatedAt, graduatedFrom, promotionYear and
--   active=false. The run record (year, at, actor, reason, counts, moved names,
--   graduated names, excluded list) is written to kt_settings and kt_pulse is
--   bumped, all inside the function's single transaction. rev is bumped by the
--   existing kt_students_rev trigger, not by this function. No table, column or
--   policy changes; no data written by the migration itself. 0021 also carries
--   public.kt_student_revs() — the admin-only read of every student's rev, which the
--   preview captures so the stale-queue guard works from a fresh device (kt_pull
--   does not return rev).
-- Verification: run inside a rolled-back transaction against the live schema —
--   servant refused, year guard, stale rev, grade mismatch, inactive, already
--   graduated, all-or-nothing on a mixed batch, a successful run (grade changed,
--   rev 1→2, status graduated, promotionYear set, actor recorded) and the audit
--   row — all passed; after the rollback pg_proc has no kt_promote and the test
--   students are gone.
-- Revert: drop function public.kt_promote(text, jsonb, jsonb, text);
--   drop function public.kt_student_revs(); the run
--   records already written stay in kt_settings unless deleted deliberately.
-- ============================================================================
--
-- سبب وجود الدالة: الترقية بتغيّر صفوف عشرات المخدومين مرة واحدة. تنفيذها من المتصفح
-- حلقة تحديثات معناها إن انقطاع النت في النص بيسيب نص الخدمة مترقّي والنص لأ. الدالة دي
-- بتنفّذ كل حاجة جوه ترانزاكشن واحدة، وبتتحقق من الصلاحية على السيرفر مش في الواجهة.
--
-- قواعد مقفولة هنا:
--   1. أمين الخدمة بس (kt__role() = 'admin') — النداء من الواجهة مش دليل.
--   2. ترقية واحدة في السنة: وجود سجل للسنة بيرفض الترقية التانية.
--   3. حارس الطابور القديم إلزامي: كل بند لازم يجي معاه rev وقت المراجعة — بند من غيره بيترفض. لو صف المخدوم
--      اتغيّر بعد كده (خادم سجّل من جهاز أوفلاين، أو حد عدّل من تاب)، الترقية كلها بتترفض
--      برسالة فيها اسم المخدوم — مش بتتنفذ نصها.
--   4. الصف الحالي لازم يطابق اللي المستخدم شافه في المعاينة (from)، وإلا رفض.
--   5. غير النشط أو المتخرج: بيتخطى برفض صريح — مش بيتنقل ومش بيتفعّل تلقائيًا.
--   6. طالب الاختبار مرفوض (زي kt__protect_student_fields).
--   7. سجل واحد فيه السنة والوقت والمنفّذ والسبب والأعداد وأسماء المتخرجين والمستثنيين،
--      ولقطة «قبل» وأرقام الإصدارات بعد التنفيذ اللي التراجع بيتحقق منها.
--   9. الانتقال مقفول على السيرفر: أولى←تانية، تانية←تالتة، تالتة←تخرّج، وغيره مرفوض بالاسم.
--  10. الأقفال بتتاخد بترتيب كود المخدوم، فمفيش deadlock من ترتيب قايمة العميل.
--   8. kt_pulse بيتحرك في الآخر، فباقي الأجهزة بتعرف إن في تغيير.

create or replace function public.kt_promote(
  p_year text,
  p_moves jsonb,
  p_excluded jsonb default '[]'::jsonb,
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
  m jsonb;
  cur_rev bigint;
  cur_data jsonb;
  cur_grade text;
  cur_status text;
  nm text;
  n_moved int := 0;
  n_grad int := 0;
  moved_names jsonb := '[]'::jsonb;
  grad_names jsonb := '[]'::jsonb;
  run_key text;
  already jsonb;
  run jsonb;
  before jsonb := '[]'::jsonb;      /* قيم كل مخدوم قبل الترقية — دي اللي التراجع بيرجّعها */
  after_revs jsonb := '[]'::jsonb;  /* رقم إصدار كل صف بعد الترقية — دي اللي التراجع بیتحقق بيها */
begin
  if me is distinct from 'admin' then
    raise exception 'ترقية السنة لأمين الخدمة بس';
  end if;
  if coalesce(p_year, '') !~ '^[0-9]{4}$' then
    raise exception 'سنة الترقية لازم تكون سنة زي 2027';
  end if;
  if p_moves is null or jsonb_typeof(p_moves) <> 'array' or jsonb_array_length(p_moves) = 0 then
    raise exception 'مفيش أسماء في قايمة الترقية';
  end if;
  if p_excluded is not null and jsonb_typeof(p_excluded) <> 'array' then
    raise exception 'قايمة المستثنيين لازم تكون قايمة';
  end if;

  /* قفل على السنة: ترقيتين في نفس اللحظة ما يعدّوش حارس السنة سوا. القفل بيطلع لوحده
     آخر الترانزاكشن — نجاح أو رفض. */
  perform pg_advisory_xact_lock(hashtext('kt_promotion:' || p_year));

  run_key := 'promotionRun:' || p_year;
  select s.value into already from public.kt_settings s where s.key = run_key;
  /* الترقية مرة واحدة في السنة، إلا لو اللي مسجّل اترجع — ساعتها السنة مفتوحة تاني */
  if already is not null and coalesce(already->>'undoneAt', '') = '' then
    raise exception 'ترقية % اتعملت قبل كده — مش هتتنفذ مرتين', p_year;
  end if;

  /* الأقفال بتتاخد بترتيب ثابت (كود المخدوم) قبل أي شغل على الصفوف: قايمة العميل بترتيبها
     هي، واثنين بينفّذوا في نفس الوقت بأتربة مختلفة كانوا يقدروا يعملوا deadlock ويطلع
     خطأ Postgres خام بدل رفض مسمّى. */
  perform s.id from public.kt_students s
   where s.id in (select e.value->>'id' from jsonb_array_elements(p_moves) e)
   order by s.id
   for update;

  for m in select e.value from jsonb_array_elements(p_moves) e order by e.value->>'id' loop
    if coalesce(m->>'id', '') = '' then
      raise exception 'بند في قايمة الترقية من غير كود مخدوم';
    end if;
    select s.rev, s.data into cur_rev, cur_data
      from public.kt_students s where s.id = m->>'id' for update;
    if cur_rev is null then
      raise exception 'المخدوم % مش موجود', m->>'id';
    end if;
    nm := coalesce(cur_data->>'name', m->>'id');
    if public.kt__is_test(cur_data->>'id', cur_data) then
      raise exception '«%» طالب اختبار — مش بيدخل الترقية', nm;
    end if;
    /* حارس الطابور القديم — إلزامي: بند من غير رقم إصدار بيترفض، مش بيعدّي بهدوء.
       (كان اختياري، ونداء واحد فاشل لـkt_student_revs كان بيعطّل الحماية كلها من غير ما حد يعرف.) */
    if m->'rev' is null or jsonb_typeof(m->'rev') = 'null' or coalesce(m->>'rev', '') !~ '^[0-9]+$' then
      raise exception '«%» وصل من غير رقم إصدار — الترقية محتاجة مراجعة كاملة قبل التنفيذ', nm;
    end if;
    if (m->>'rev')::bigint <> cur_rev then
      raise exception '«%» اتعدّل بعد المعاينة — راجع الأسماء تاني قبل التنفيذ', nm;
    end if;
    cur_grade := cur_data->>'grade';
    cur_status := coalesce(cur_data->>'status', '');

    /* نسخة «قبل» بتتكتب قبل أي تغيير — هي المرجع اللي التراجع بيرجّع منه */
    before := before || jsonb_build_array(jsonb_build_object(
      'id', m->>'id',
      'grade', coalesce(cur_data->>'grade', ''),
      'status', coalesce(cur_data->>'status', ''),
      'active', coalesce((cur_data->>'active')::boolean, true),
      'graduatedAt', coalesce(cur_data->>'graduatedAt', ''),
      'graduatedFrom', coalesce(cur_data->>'graduatedFrom', ''),
      'promotionYear', coalesce(cur_data->>'promotionYear', '')
    ));
    if cur_grade is distinct from (m->>'from') then
      raise exception 'صف «%» اتغيّر بعد المعاينة (كان % وبقى %) — راجع الأسماء تاني', nm, coalesce(m->>'from', '—'), coalesce(cur_grade, '—');
    end if;
    if cur_status = 'graduated' then
      raise exception '«%» متخرج بالفعل — مش هيتنقل ولا هيتفعّل تلقائيًا', nm;
    end if;
    if coalesce((cur_data->>'active')::boolean, true) is false then
      raise exception '«%» غير نشط — مش هيتنقل ولا هيتفعّل تلقائيًا', nm;
    end if;

    /* خريطة الانتقال مقفولة على السيرفر، مش على ثقة العميل:
       أولى ← تانية، تانية ← تالتة، تالتة ← تخرّج. أي انتقال تاني بيترفض بالاسم. */
    if (m->>'to') = 'graduated' then
      if cur_grade is distinct from 'تالتة ثانوي' then
        raise exception '«%» في % — التخرّج من تالتة ثانوي بس', nm, coalesce(cur_grade, '—');
      end if;
    elsif not ((cur_grade = 'أولى ثانوي' and (m->>'to') = 'تانية ثانوي')
            or (cur_grade = 'تانية ثانوي' and (m->>'to') = 'تالتة ثانوي')) then
      raise exception '«%» انتقال غير مسموح: % ← % — المسموح أولى←تانية، تانية←تالتة، تالتة←تخرّج',
        nm, coalesce(cur_grade, '—'), coalesce(m->>'to', '—');
    end if;

    if (m->>'to') = 'graduated' then
      cur_data := jsonb_set(cur_data, '{status}', '"graduated"'::jsonb, true);
      cur_data := jsonb_set(cur_data, '{graduatedAt}', to_jsonb(now()), true);
      cur_data := jsonb_set(cur_data, '{graduatedFrom}', to_jsonb(cur_grade), true);
      cur_data := jsonb_set(cur_data, '{promotionYear}', to_jsonb(p_year), true);
      cur_data := jsonb_set(cur_data, '{active}', 'false'::jsonb, true);
      grad_names := grad_names || jsonb_build_array(nm);
      n_grad := n_grad + 1;
    else
      if coalesce(m->>'to', '') = '' then
        raise exception '«%» من غير صف جديد', nm;
      end if;
      cur_data := jsonb_set(cur_data, '{grade}', to_jsonb(m->>'to'), true);
      moved_names := moved_names || jsonb_build_array(nm);
      n_moved := n_moved + 1;
    end if;

    /* rev بيتحرك من trigger kt_students_rev، فمش بنكتبه هنا */
    update public.kt_students set data = cur_data, updated_at = now() where id = m->>'id';

    select s.rev into cur_rev from public.kt_students s where s.id = m->>'id';
    after_revs := after_revs || jsonb_build_array(jsonb_build_object('id', m->>'id', 'rev', cur_rev));
  end loop;

  actor := public.kt__actor_name();
  run := jsonb_build_object(
    'year', p_year,
    'at', now(),
    'actor', coalesce(actor, ''),
    'reason', coalesce(p_reason, ''),
    'moved', n_moved,
    'graduated', n_grad,
    'movedNames', moved_names,
    'graduatedNames', grad_names,
    'excluded', coalesce(p_excluded, '[]'::jsonb),
    'before', before,
    'afterRevs', after_revs
  );
  insert into public.kt_settings(key, value, updated_at) values (run_key, run, now())
    on conflict (key) do update set value = excluded.value, updated_at = now();

  insert into public.kt_pulse(id, at) values (1, now())
    on conflict (id) do update set at = now();

  return run;
end $function$;

-- ----------------------------------------------------------------------------
-- kt_student_revs(): الأرقام اللي المعاينة بتلتقطها وقت المراجعة.
-- السبب: kt_pull مابيرجّعش rev، والعميل بيعرف rev بس من ردود kt_apply اللي شافها
-- على الجهاز ده. جهاز جديد أو تاب تاني معناها rev = 0، وحارس الطابور القديم يبقى
-- بلا معنى. الدالة دي بترجّع rev الحقيقي لكل مخدوم لأمين الخدمة بس، فالمعاينة
-- بتلتقط الرقم الصح من أي جهاز.
-- ----------------------------------------------------------------------------
create or replace function public.kt_student_revs()
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  me text := public.kt__role();
begin
  if me is distinct from 'admin' then
    raise exception 'أرقام الإصدارات لأمين الخدمة بس';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', s.id, 'rev', s.rev) order by s.id)
    from public.kt_students s
  ), '[]'::jsonb);
end $function$;

revoke all on function public.kt_student_revs() from public;
/* Supabase بيدّي anon صلاحية على أي دالة جديدة في public بشكل صريح، وrevoke من public
   مابيشيلهاش. الترقية لأمين الخدمة بس، فanon بتتشال صراحةً — زي kt_pull. */
revoke execute on function public.kt_student_revs() from anon;
grant execute on function public.kt_student_revs() to authenticated;

revoke all on function public.kt_promote(text, jsonb, jsonb, text) from public;
revoke execute on function public.kt_promote(text, jsonb, jsonb, text) from anon;
grant execute on function public.kt_promote(text, jsonb, jsonb, text) to authenticated;
