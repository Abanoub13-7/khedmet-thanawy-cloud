-- ============================================================================
-- Migration 0024 — حارس الصف الدراسي (kt__protect_student_fields)
-- Date: 2026-12-24 (recorded in INVARIANTS §5 BEFORE applying)
-- Statement: one function re-created, no table, column, policy, grant or data change.
--   The student write trigger refuses any grade outside أولى/تانية/تالتة ثانوي —
--   empty included — naming the member and the value, on a write that changes the
--   grade (or inserts a row), and never on a promotion/undo write (the session flag). The Excel import was the path
--   that let a fourth value in: it took the column verbatim, and the member then
--   showed up under «المستثنيين» in the promotion as «صف غير معروف», silently out of
--   the run. The import now refuses the whole file and names every bad row, and this
--   guard closes the write path itself, for the app and for any client.
-- Depends on: 0023 (the same function carries the promotion guards).
-- Verification: the §5 rehearsal — an invalid grade and an empty grade refused by
--   name and value, the three valid values pass, and a session-less internal write
--   keeps its path, all inside a rolled-back transaction; then catalog evidence and
--   unchanged row counts (62 members, 17/18/27, none outside the three).
-- Revert: re-create kt__protect_student_fields from 0023's body.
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
  /* حارس الصف: الصفوف المعروفة بس (أولى/تانية/تالتة ثانوي). أي قيمة تانية بترفض
     بالاسم والقيمة — كانت بتدخل من ملف Excel وتظهر بعدها كصف غير معروف، والمخدوم
     يختفي من الترقية من غير ما حد يعرف. الصف الفاضي مرفوض كمان: مخدوم بلا صف
     ما ينفعش يتحرك ولا يتخرّج.
     الحارس بيشتغل على الكتابة اللي بتغيّر الصف (أو بتضيف صف جديد) بس، وبيستثني
     كتابة الترقية والتراجع بالعلم: استرجاع مخدوم كان صفه فاضي أصلًا (التراجع
     بيشيل المفتاح) كان هيترفض من غير الاستثناء ده، وده كان هيقفل التراجع نفسه. */
  if coalesce(current_setting('kt.promotion_write', true), '') <> '1'
     and (tg_op = 'INSERT' or coalesce(new.data->>'grade', '') is distinct from coalesce(old.data->>'grade', ''))
     and coalesce(new.data->>'grade', '') not in ('أولى ثانوي', 'تانية ثانوي', 'تالتة ثانوي') then
    raise exception '«%»: الصف «%» مش من صفوف الخدمة (أولى ثانوي، تانية ثانوي، تالتة ثانوي) — صحّحه قبل الحفظ',
      coalesce(new.data->>'name', new.id),
      coalesce(nullif(new.data->>'grade', ''), '(فاضي)');
  end if;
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
