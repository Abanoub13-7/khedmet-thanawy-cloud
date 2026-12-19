-- ============================================================================
-- supabase-patch-2.5.7-protect-student-reject.sql
-- khedmet-thanawy-cloud — توثيق تنفيذ إصلاح الكتابة الجزئية الصامتة 2026-12-19
--
-- الترقيم (تصحيح FIX-004): الرقم 2.5.7 رقم باتش لا إصدار التطبيق المنشور
-- (وقت التطبيق v1-2.6.22-cloud في meta kt-version بـ index.html وVERSION
-- بـ service-worker.js)؛ مأخوذ من سلسلتين قديمتين لم تُحدَّثا
-- (APP_VERSION في backup-service.js وسطر «about» في index.html)، وهو نفس
-- رقم supabase-patch-2.5.7-servant-scope.sql في نفس اليوم. الاسم يبقى كما
-- هو حتى لا تنكسر المراجع، واللاحقة protect-student-reject تميّزه عن باتش
-- نطاق الخادم؛ الاصطلاح الموثق في supabase/README.md (Patch numbering).
-- التغيير سيرفر فقط ولم يرفع إصدار التطبيق.
--
-- الحالة: طُبِّق على الإنتاج في 2026-12-19 بموافقة صريحة من المستخدم، وهذا
-- الملف يوثّقه بالتعريف الفعلي المسحوب من الإنتاج بـ pg_get_functiondef في
-- نفس اليوم (لا نسخ من مسودة). تطبيقه على قاعدة فيها trigger الحماية
-- بالدمج الصامت (حالة ما بعد patch 2.5.7-servant-scope) يوصلها لحالة
-- الإنتاج الحالية؛ إعادة تطبيقه آمنة (create or replace).
--
-- المشكلة (مراجعة Instinct REV-003/004): kt__protect_student_fields كان
-- يدمج حقول التواصل المسموحة من حساب الخادم ويتجاهل تغييرات الحقول
-- المحمية بصمت. واجهة حفظ نموذج المخدوم تعتبر نجاح kt_apply نجاحًا
-- كاملًا وتقول «تم التعديل»، ثم يرجع التغيير في أول pull — كتابة جزئية
-- صامتة تكسر I5 وروح I43.
--
-- الإصلاح: عند محاولة خادم تغيير حقل محمي فعليًا (قيمة غير فارغة مختلفة
-- عن المحفوظة)، يرفع الـ trigger exception برسالة عربية تسمي الحقل،
-- فتتوقف الكتابة في قائمة المرفوض عند العميل بدل النجاح الكاذب. الحقول
-- الغائبة أو الفارغة في new (التي لا يراها الخادم أصلًا: examToken و
-- photo وaddress وnotes وadditionalPhones) تُتجاهل ولا تمسح المحفوظ،
-- فحفظ العميل القديم بالسجل الكامل كما يراه الخادم لا ينكسر، ومسح حقل
-- محمي من حساب خادم مستحيل. الدمج لحقول التواصل المسموحة وكتابات أمين
-- الخدمة والداخلية (auth.uid() null) وسلوك upsert (trigger الـ INSERT
-- يرجع new؛ منع الإنشاء على kt__servant_check وRLS) كما هي.
--
-- أثناء التحقق أُصلح تأهيل e.k في استعلام كشف الحقول المتغيرة
-- (jsonb_each(new.data) as e(k, v)) قبل إعلان النجاح.
--
-- التحقق بعد التطبيق (محاكاة خادم، داخل transaction ثم rollback):
--   * تغيير الاسم مرفوض برسالة عربية تسمي الحقل.
--   * حفظ حقول التواصل فقط ناجح، والرمز والعنوان محفوظان وnoWhatsapp
--     اتطبق.
--   * حفظ العميل القديم بالسجل الكامل كما يراه الخادم ناجح دون رفض.
--
-- الرجوع: إعادة تعريف الدالة السابق (الدمج الصامت) من نسخة schema.sql
-- قبل هذا الباتش (main @ 53a034e) أو ملف الرجوع المرافق للمسودة، ثم
-- إعادة تصدير schema وتسجيل الرجوع في INVARIANTS §5. لا يمس أي بيانات.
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

  -- كشف محاولة تغيير حقل محمي: قيمة غير فارغة مختلفة عن المحفوظة
  for k, v in select e.k, e.v from jsonb_each(new.data) as e(k, v) loop
    if k = any(editable) then continue; end if;
    if v is null or v = 'null'::jsonb or v = '""'::jsonb
       or v = '[]'::jsonb or v = '{}'::jsonb then
      continue;  -- غائب فعليًا من رؤية الخادم: لا تغيير ولا مسح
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

revoke execute on function public.kt__protect_student_fields() from public, anon, authenticated;
grant execute on function public.kt__protect_student_fields() to service_role;

commit;
