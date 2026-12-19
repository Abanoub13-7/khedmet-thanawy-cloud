-- ============================================================================
-- supabase-patch-2.6.24-protect-student-normalize.sql
-- khedmet-thanawy-cloud — توثيق تنفيذ إصلاح trigger الحماية والتطبيع
-- (kt__protect_student_fields) في 2026-12-19
--
-- الترقيم: 2.6.24 هو إصدار التطبيق المنشور وقت التطبيق
-- (v1-2.6.24-cloud في meta kt-version بـ index.html وVERSION
-- بـ service-worker.js على main) بلا غلاف v1-/-cloud، واللاحقة
-- protect-student-normalize تميّزه؛ الاصطلاح الموثق في
-- supabase/README.md (Patch numbering). التغيير سيرفر فقط ولم يرفع
-- إصدار التطبيق.
--
-- الحالة: طُبِّق على الإنتاج في 2026-12-19 بموافقة كاملة مسبقة من
-- المستخدم على إصلاحات المشروع وتغييرات SQL الإنتاجية ضمن خطة
-- الضبط، وهذا الملف يوثّقه بالتعريف الفعلي المسحوب من الإنتاج
-- بـ pg_get_functiondef في نفس اليوم (مطابق حرفيًا لما في الإنتاج).
-- تطبيقه على قاعدة فيها تعريف ما بعد
-- patch 2.5.7-protect-student-reject يوصلها لحالة الإنتاج الحالية؛
-- إعادة تطبيقه آمنة (create or replace). لا يمس أي بيانات ولا
-- جداول ولا سياسات ولا منحًا (المنح أدناه كما هي في الإنتاج:
-- postgres وservice_role فقط).
--
-- العيب: الـtrigger كان يقارن كل حقل وارد غير مسموح بالمخزّن ويرفض
-- عند أي اختلاف غير فارغ. لكن العميل يطبّع عند التحميل
-- (app.js: migrate + contacts.js: migrateStudent) قبل أن يصحح
-- الخادم رقمًا:
--   - gender الغائب/غير الصالح يصير «غير محدد»، وactive الغائب
--     يصير true.
--   - legacyPhone/legacyPhoneOwner يُملآن من phone/phoneOwner
--     إن غابا.
--   - additionalPhones تُكتب دائمًا، وقد تُبنى من الرقم القديم إن
--     كان صاحبه قريبًا (مع id مولّد جديد).
--   - contactSchema تُكتب دائمًا (مسموحة أصلًا في editable).
-- وفوق ذلك kt_pull يحجب عن الخادم additionalPhones وlegacyPhone
-- وlegacyPhoneOwner (ضمن strip_student)، فالوارد منها إعادة بناء
-- من التطبيع لا نية تعديل، وقد يختلف عن المخزّن الحقيقي الذي لا
-- يراه الخادم أصلًا. النتيجة: تصحيح رقم على سجل قديم ناقص الحقول
-- كان يُرفض لفرق لم يصنعه الخادم.
--
-- التصميم المختار (الأضيق الذي يحقق معيار القبول ويبقي الحماية):
-- 1) الحقول المعاد بناؤها بعد الحجب (additionalPhones,
--    legacyPhone, legacyPhoneOwner) تُعفى من الرفض، لكنها لا
--    تُحفظ أبدًا: الدمج كما هو (المخزّن أساس + حقول التواصل
--    المسموحة فقط)، فالمخزّن محفوظ حرفيًا مهما أرسل الخادم فيها.
--    الرفض هنا كان عقابًا على قيمة صنعها التطبيع، وحماية البيانات
--    نفسها قائمة بالدمج لا بالرفض.
-- 2) gender يُرفض تغييره فقط إن كانت القيمة المخزّنة صالحة فعلًا
--    (ولد/بنت/غير محدد)؛ الغائب/الفارغ/غير الصالح يطبّعه العميل
--    حتمًا، وقيمة التطبيع لا تُحفظ فوق المخزّن (ليست في editable).
-- 3) active يُرفض تغييره فقط إن كانت القيمة المخزّنة boolean
--    فعلًا؛ الغائب يطبّعه العميل إلى true حتمًا. قلب false إلى
--    true يبقى مرفوضًا.
-- 4) id يُرفض تغييره إن وُجد في المخزّن؛ غيابه يولّد العميل
--    معرّفًا عند التحميل، وnew.id يُفرض من old.id في الدمج على
--    أي حال.
-- 5) كل حقل آخر غير مسموح (الاسم، الصف، examToken, photo,
--    address, notes, education, birthDate, birthDateLegacy,
--    createdAt، وأي حقل مستقبلي) يبقى محميًا بالكامل: أي قيمة
--    واردة غير فارغة مختلفة عن المخزّن تُرفض برسالة عربية تسمّي
--    الحقل، حتى لو كان الحقل غائبًا من المخزّن (فالتطبيع لا يملأ
--    أيًّا منها، فلا رفض كاذب، ولا حقن صامت لقيمة جديدة).
-- 6) القيم الواردة الفارغة تُتجاهل كما كانت (لا مسح لما لا يراه
--    الخادم)، والدمج وأمين الخدمة والعمليات الداخلية وINSERT كما
--    هي بلا تغيير.
--
-- التحقق بعد التطبيق (محاكاة خادم داخل transaction/rollback،
-- بحمولة بناها منطق العميل الفعلي على سجل قديم ناقص الحقول،
-- 2026-12-19): تصحيح رقم سجل قديم ناقص نجح وبقيت الحقول الحساسة
-- حرفيًا كما هي مخزّنة؛ تغيير الاسم/الصف/address/examToken رُفض
-- برسالة عربية تسمّي الحقل؛ حفظ أمين الخدمة نجح. التعريف في
-- الإنتاج بعد التطبيق مطابق لهذا الملف، وبقية الدوال (38 من 39)
-- والجداول (17) والسياسات (11) والـ triggers (2) دون تغيير.
--
-- الرجوع: إعادة تعريف kt__protect_student_fields السابق من نسخة
-- supabase/schema.sql قبل هذا الباتش (main @ 7c4118e)، ثم إعادة
-- تصدير schema وتسجيل الرجوع في docs/INVARIANTS.md §5. لا يمس أي
-- بيانات؛ لكنه يعيد عيب رفض تصحيح رقم الخادم على سجل قديم ناقص
-- الحقول بسبب قيم تطبيع العميل، فلا يُنصح به.
-- ============================================================================

begin;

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
  -- أمين الخدمة والعمليات الداخلية بلا قيود
  if auth.uid() is null or public.kt__role() = 'admin' then return new; end if;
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
revoke execute on function public.kt__protect_student_fields() from public;
grant execute on function public.kt__protect_student_fields() to service_role;

commit;
