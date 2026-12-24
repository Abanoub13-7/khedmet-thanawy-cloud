-- ============================================================================
-- Migration 0023 — حراس الترقية (kt_promote + kt_unpromote + kt__protect_student_fields)
-- Date: 2026-12-24 (recorded in INVARIANTS §5 BEFORE applying)
-- Statement: three functions re-created; no table, column, policy, grant or data change.
--   1) kt_promote records an `after` snapshot beside `before`: for every member it
--      wrote, the values it left behind (grade, status, active, graduatedAt,
--      graduatedFrom, promotionYear).
--   2) kt_unpromote refuses the undo when a member's current data differs from that
--      `after` snapshot in any of those six fields, naming the members. It no longer
--      compares row revisions: the app bumps `rev` on every write, including a write
--      that carries the same values back. A live run refused a legitimate undo naming
--      40 of 62 members with not one field changed.
--   3) kt__protect_student_fields gains a guard before the role branches: setting
--      promotionYear on a row that lacks it is refused unless the session flag
--      kt.promotion_write is '1' (only the two functions set it, transaction-local).
--      Internal writes with no session (auth.uid() null) stay unrestricted.
-- Depends on: 0021 (kt_promote), 0022 (kt_unpromote).
-- Verification: the 7-case DO block in §5, run against these committed bytes inside a
--   rolled-back transaction (0022 reproduces the defect; 0023 lets the undo through;
--   a real edit still blocks it by name; a stale write of promotionYear is refused; an
--   ordinary admin edit passes), then catalog evidence and unchanged row counts.
-- Revert: re-create the three functions from 0021/0022 and the pre-0023
--   kt__protect_student_fields body from supabase/schema.sql at main 43f9143.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.kt__protect_student_fields()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  editable text[] := array[
    'whatsappNumber','contactNumber','sameWhatsappContact','noWhatsapp',
    'phone','phoneOwner','contactSchema','phoneNeedsReview'
  ];
  -- حقول يحجبها kt_pull عن الخادم ويعيد تطبيع العميل بناءها عند التحميل
  -- (legacyPhone/legacyPhoneOwner من الرقم القديم، وadditionalPhones منه
  -- إن كان صاحبه قريبًا): الوارد منها ليس نية تعديل فلا يُرفض، ولا يُحفظ
  -- أبدًا لأن الدمج يأخذ حقول التواصل المسموحة فقط فوق المخزّن.
  rebuilt text[] := array['additionalPhones','legacyPhone','legacyPhoneOwner'];
  -- أسماء عربية للحقول المحمية المعروفة لرسالة الرفض؛ أي حقل آخر غير
  -- مسموح يُرفض باسمه كما هو (allowlist تغطي المستقبل تلقائيًا)
  labels jsonb := jsonb_build_object(
    'name','الاسم','grade','الصف الدراسي','gender','النوع',
    'education','نوع التعليم','birthDate','تاريخ الميلاد',
    'birthDateLegacy','تاريخ الميلاد القديم','address','العنوان',
    'notes','الملاحظات','active','حالة النشاط','photo','الصورة',
    'examToken','رمز المخدوم','additionalPhones','الأرقام الإضافية',
    'legacyPhone','الرقم القديم','legacyPhoneOwner','صاحب الرقم القديم',
    'createdAt','تاريخ الإضافة','id','كود المخدوم'
  );
  k text; v jsonb; changed text[] := array[]::text[];
begin
  -- العمليات الداخلية بلا جلسة بلا قيود
  if auth.uid() is null then return new; end if;
  /* حارس الترقية — في الاتجاهين. علامة الترقية (promotionYear) هي اللي بتفرّق بين
     حالة «قبل» وحالة «بعد»: جهاز شايل الحالة بعد الترقية بيحط العلامة على صف مفيهوش
     (اتجاه ١)، وجهاز شايل الحالة قبل الترقية بيشيل العلامة من صف فيها (اتجاه ٢) —
     والاتنين إعادة كتابة لحالة قديمة فوق الحالة الحالية، فالاتنين بيترفضوا. الدالتين
     بس هما اللي بيحطّوا العلم، فبيحطوا العلامة أو بيشيلوها في نفس المعاملة.
     الحد الباقي (مذكور في §5): أمين بيعدّل صف بيسيب العلامة زي ما هي — ده تعديل
     مقصود من الشاشة، مش إعادة كتابة حالة قديمة. */
  if tg_op = 'UPDATE'
     and coalesce(current_setting('kt.promotion_write', true), '') <> '1' then
    if (new.data ? 'promotionYear') and not (old.data ? 'promotionYear') then
      raise exception '«%»: بيانات الترقية بتتكتب من زرار الترقية بس — حدّث الصفحة وجرّب تاني',
        coalesce(new.data->>'name', new.id);
    end if;
    if (old.data ? 'promotionYear') and not (new.data ? 'promotionYear') then
      raise exception '«%»: بيانات الترقية بتتشال من زرار التراجع بس — حدّث الصفحة وجرّب تاني',
        coalesce(new.data->>'name', new.id);
    end if;
  end if;
  -- أمين الخدمة: غير المعلّم بس، ممنوع يلمس طالب اختبار
  if public.kt__role() = 'admin' then
    if public.kt__is_test(new.id, new.data)
       or (tg_op = 'UPDATE' and public.kt__is_test(old.id, old.data)) then
      raise exception 'طالب الاختبار مش متاح لحساب أمين الخدمة';
    end if;
    return new;
  end if;
  -- أمين الاختبار: المعلّم بس، إعفاء كامل عليه ومنع كامل عن غيره
  if public.kt__role() = 'test_admin' then
    if tg_op = 'INSERT' then
      if not public.kt__is_test(new.id, new.data) then
        raise exception 'حساب الاختبار يقدر يضيف مخدومي اختبار بس (id يبدأ بـ test-)';
      end if;
      return new;
    end if;
    if public.kt__is_test(old.id, old.data) and public.kt__is_test(new.id, new.data) then
      return new;
    end if;
    raise exception 'حساب الاختبار يقدر يعدّل مخدومي الاختبار بس';
  end if;
  if public.kt__role() is distinct from 'servant' then
    raise exception 'دور غير معروف';
  end if;
  if tg_op = 'UPDATE' and public.kt__is_test(old.id, old.data) then
    raise exception 'طالب الاختبار مش متاح لحساب الخادم';
  end if;
  -- upsert: فحص الإنشاء على kt__servant_check وRLS، والدمج في UPDATE
  if tg_op = 'INSERT' then return new; end if;

  -- كشف محاولة تغيير حقل محمي: قيمة غير فارغة مختلفة عن المحفوظة،
  -- مع استثناء ما يصنعه تطبيع العميل حتمًا على سجل قديم ناقص الحقول
  for k, v in select e.k, e.v from jsonb_each(new.data) as e(k, v) loop
    if k = any(editable) then continue; end if;
    if k = any(rebuilt) then continue; end if;
    if v is null or v = 'null'::jsonb or v = '""'::jsonb
       or v = '[]'::jsonb or v = '{}'::jsonb then
      continue;  -- غائب فعليًا من رؤية الخادم: لا تغيير ولا مسح
    end if;
    -- gender الغائب/غير الصالح يطبّعه العميل إلى «غير محدد» عند التحميل؛
    -- الحماية على القيمة الصالحة المخزّنة فعلًا فقط
    if k = 'gender' and coalesce(old.data ->> 'gender', '')
         not in ('ولد','بنت','غير محدد') then
      continue;
    end if;
    -- active الغائب يطبّعه العميل إلى true عند التحميل؛ قلب قيمة boolean
    -- مخزّنة فعلًا (false إلى true مثلًا) يبقى محاولة تغيير مرفوضة
    if k = 'active' and jsonb_typeof(old.data -> 'active')
         is distinct from 'boolean' then
      continue;
    end if;
    -- id الغائب من المخزّن يولّده العميل عند التحميل، وnew.id يُفرض من
    -- old.id أدناه؛ تغيير id مخزّن فعلًا يبقى مرفوضًا
    if k = 'id' and not (old.data ? 'id') then
      continue;
    end if;
    if (old.data -> k) is distinct from v then
      changed := changed || coalesce(labels ->> k, k);
    end if;
  end loop;

  if array_length(changed, 1) is not null then
    raise exception 'مش مسموح لك تعدّل % — دي بيانات بيعدّلها أمين الخدمة بس. تقدر تصحح أرقام التواصل بس.',
      array_to_string(changed, ' و');
  end if;

  -- الدمج كما كان: المحفوظ أساس، وحقول التواصل المسموحة من العميل
  new.data := old.data || coalesce(
    (select jsonb_object_agg(e.k, e.v) from jsonb_each(new.data) as e(k, v) where e.k = any(editable)),
    '{}'::jsonb);
  new.id := old.id;
  return new;
end $function$;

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
  before jsonb := '[]'::jsonb;
  after_snap jsonb := '[]'::jsonb;      /* قيم كل مخدوم قبل الترقية — دي اللي التراجع بيرجّعها */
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
  /* العلم ده بيسمح لحارس kt__protect_student_fields بكتابة بيانات الترقية من الدالة بس */
  perform set_config('kt.promotion_write', '1', true);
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

    after_snap := after_snap || jsonb_build_array(jsonb_build_object(
      'id', m->>'id',
      'grade', coalesce(cur_data->>'grade', ''),
      'status', coalesce(cur_data->>'status', ''),
      'active', coalesce((cur_data->>'active')::boolean, true),
      'graduatedAt', coalesce(cur_data->>'graduatedAt', ''),
      'graduatedFrom', coalesce(cur_data->>'graduatedFrom', ''),
      'promotionYear', coalesce(cur_data->>'promotionYear', '')
    ));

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
    'after', after_snap,
    'afterRevs', after_revs
  );
  insert into public.kt_settings(key, value, updated_at) values (run_key, run, now())
    on conflict (key) do update set value = excluded.value, updated_at = now();

  insert into public.kt_pulse(id, at) values (1, now())
    on conflict (id) do update set at = now();

  return run;
end $function$;;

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
end $function$;;
