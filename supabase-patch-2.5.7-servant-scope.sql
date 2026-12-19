-- ============================================================================
-- supabase-patch-2.5.7-servant-scope.sql
-- khedmet-thanawy-cloud — توثيق تغييري إنتاج 2026-12-19 (أمان + افتقاد الخادم)
--
-- الترقيم (تصحيح FIX-004): الرقم 2.5.7 رقم باتش لا إصدار التطبيق المنشور.
-- وقت التطبيق كان إصدار التطبيق v1-2.6.22-cloud (meta kt-version في
-- index.html وVERSION في service-worker.js)؛ و2.5.7 مأخوذة من سلسلتين
-- قديمتين لم تُحدَّثا (APP_VERSION في backup-service.js وسطر «about» في
-- index.html). الاسم يبقى كما هو حتى لا تنكسر المراجع (PR #4 المدمج،
-- docs/INVARIANTS.md §5، supabase/README.md، ترويسة schema.sql)؛ واللاحقة
-- servant-scope تميّزه. الاصطلاح من هنا: رقم الباتش = إصدار التطبيق وقت
-- التطبيق من kt-version، مع لاحقة وصفية عند تعدد باتشات نفس الإصدار
-- (انظر supabase/README.md §Patch numbering). التغيير سيرفر فقط، فلا رفع
-- لإصدار التطبيق.
--
-- الحالة: طُبِّق على الإنتاج في 2026-12-19 بموافقة صريحة من المستخدم، على
-- خطوتين، وهذا الملف يوثّقهما معًا بالتعريفات الفعلية المسحوبة من الإنتاج
-- بـ pg_get_functiondef في نفس اليوم (لا نسخ من مسودات). تطبيقه على قاعدة
-- قبل الخطوتين يوصلها لحالة الإنتاج الحالية؛ إعادة تطبيقه على الإنتاج
-- الحالي آمنة (create or replace + drop trigger if exists).
--
-- الخطوة 1 — إصلاح kt_pull (تسريب مؤكد): النسخة المنشورة قبلها كانت ترجع
-- كل البيانات كاملة لأي مستخدم له profile (admin أو servant) بدون فلترة،
-- بما فيها examToken وهواتف وعناوين الطلاب وإعدادات الامتحانات وسجل
-- التدقيق والافتقاد. الإصلاح طبّق تصميم patch 1.1.0 §5 مع حذف examToken
-- وphoto من رد الخادم.
--
-- الخطوة 2 — صلاحيات الخادم والافتقاد (مراجعة Instinct REV-001 + قرار
-- المستخدم إن الخادم بيعمل افتقاد):
--   * kt__servant_check مقيدة بالنطاق: حضور/اجتماعات/مخدومون/افتقاد داخل
--     نطاق الخادم فقط، وservants وauditLog ممنوعان، والإعدادات قائمة سماح
--     تشغيلية (أغلقت كتابة exams/contests التي كانت مسموحة).
--   * kt__my_grades: صفوف نطاق الخادم عبر كل الاجتماعات.
--   * trigger kt_students_protect: حفظ الخادم لسجل طالب يُدمج على السجل
--     المحفوظ (حقول التواصل فقط)، فلا تُمسح الحقول التي لا يراها.
--   * kt_pull للخادم: أرقام التواصل وتاريخ الميلاد الكامل وسجلات outreach
--     لطلاب نطاقه فقط (قرار المستخدم: تاريخ الميلاد مش بيانات أساسية
--     الحساسية وعادي الخدام يشوفوها لنطاقهم)، وتبقى examToken وaddress
--     وphoto وnotes وadditionalPhones محذوفة، وauditLog فارغًا، والإعدادات
--     تشغيلية فقط.
--
-- التحقق بعد التطبيق (محاكاة، عدّادات ومفاتيح فقط):
--   * خادم: أرقام وتاريخ ميلاد موجودة، examToken/address/additionalPhones
--     غائبة، outreach موجود، auditLog فارغ، لا exams في الإعدادات.
--   * أمين الخدمة: البيانات الكاملة كما هي.
--   * رفض: حذف servants/students وكتابة settings/exams بحساب خادم مرفوضة.
--   * دمج: حفظ خادم مع name معدّل — الرمز والعنوان والاسم بقوا كما هم
--     وتعديل noWhatsapp اتطبق (داخل transaction ثم rollback).
--   * أثناء التحقق أُصلح خطآن في trigger قبل إعلان النجاح: kt__apply يكتب
--     INSERT..ON CONFLICT فـ trigger الـ INSERT يرجع new (منع الإنشاء على
--     kt__servant_check وRLS)، وjsonb_each يحتاج alias e(k, v).
--
-- الرجوع: لا يُنصح به (يرجع التسريب). عند الضرورة: استعد تعريفي kt_pull و
-- kt__servant_check من نسخة schema.sql قبل هذا الباتش (commit 1e64199)
-- واحذف trigger kt_students_protect والدالتين kt__my_grades و
-- kt__protect_student_fields. لا يمس أي بيانات في الحالتين.
-- ============================================================================

begin;

-- ============ 1) مساعد: صفوف نطاق الخادم ============
-- kt__my_grades(p_sid text)
CREATE OR REPLACE FUNCTION public.kt__my_grades(p_sid text)
 RETURNS text[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(array_agg(distinct g), array[]::text[])
    from (select unnest(public.kt__scope(m.data, p_sid)) as g from public.kt_meetings m) t
$function$;
revoke execute on function public.kt__my_grades(p_sid text) from public;
grant execute on function public.kt__my_grades(p_sid text) to service_role;

-- ============ 2) فحص صلاحيات الخادم (مقيد بالنطاق) ============
-- kt__servant_check(op jsonb, sid text)
CREATE OR REPLACE FUNCTION public.kt__servant_check(op jsonb, sid text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  s text := op->>'s'; o text := op->>'o';
  m jsonb; d jsonb; old jsonb; grade text; grades text[];
  -- إعدادات تشغيلية يسمح للخادم بكتابتها (قوالب وطابور ورسائل جروب)
  settings_write text[] := array[
    'followupTemplate','outreachQueue','outreachLastTemplate','outreachServantId',
    'birthdayTemplates','birthdayDefaultTemplateId',
    'groupMsgs','groupSent','customOccasions','showSaints'
  ];
begin
  if o not in ('put','del') then raise exception 'الاستعادة والمسح لأمين الخدمة بس'; end if;
  if sid is null or sid = '' then raise exception 'حسابك مش متربط بخادم. كلّم أمين الخدمة.'; end if;
  grades := public.kt__my_grades(sid);

  if s = 'metadata' then
    if o = 'put' and (op->>'id') in ('lastSave','dataVersion') then return; end if;
    raise exception 'مفيش صلاحية للعملية دي (أمين الخدمة بس)';
  end if;

  if s = 'settings' then
    -- قبل كده كان مسموحًا بأي إعداد عدا managerPin، بما فيه exams وcontests
    if (op->>'id') = any(settings_write) then return; end if;
    raise exception 'الإعداد ده لأمين الخدمة بس';
  end if;

  if s = 'attendance' then
    if o = 'put' then
      d := op->'d';
      if d is null or (d->>'meetingId') is null or (d->>'studentId') is null then raise exception 'سجل حضور ناقص'; end if;
      if coalesce(d->>'status','') not in ('present','absent','excused') then raise exception 'حالة حضور غير صالحة'; end if;
      select data into m from public.kt_meetings where id = d->>'meetingId';
      select data->>'grade' into grade from public.kt_students where id = d->>'studentId';
    else
      select data into old from public.kt_attendance where id = op->>'id';
      if old is null then return; end if;
      select data into m from public.kt_meetings where id = old->>'meetingId';
      select data->>'grade' into grade from public.kt_students where id = old->>'studentId';
    end if;
    if m is null then raise exception 'الاجتماع غير موجود'; end if;
    if public.kt__locked(m) then raise exception 'الاجتماع مُنهى أو ملغي ولا يقبل تعديل الحضور'; end if;
    -- الجديد: الحضور فقط لطالب من صفوف الخادم في هذا الاجتماع تحديدًا
    if grade is null or not (grade = any(public.kt__scope(m, sid))) then
      raise exception 'مش مسموح لك تسجل حضور المخدوم ده (مش من فصلك في الاجتماع ده)';
    end if;
    return;
  end if;

  if s = 'meetings' then
    if o <> 'put' then raise exception 'حذف الاجتماعات لأمين الخدمة بس'; end if;
    d := op->'d';
    select data into old from public.kt_meetings where id = op->>'id';
    if old is null or d is null then raise exception 'إنشاء الاجتماعات لأمين الخدمة بس'; end if;
    if not (sid = any(public.kt__placed(old))) then raise exception 'مش مسموح لك تعدّل الاجتماع ده'; end if;
    if public.kt__locked(old) then raise exception 'الاجتماع مُنهى ولا يقبل تعديل'; end if;
    -- الجديد: لا يتغير إلا lifecycle وattendanceCompletedAt (نتيجة تسجيل الحضور)
    if (old - 'lifecycle' - 'attendanceCompletedAt') <> (d - 'lifecycle' - 'attendanceCompletedAt') then
      raise exception 'بيانات الاجتماع والتوزيعة بيعدّلها أمين الخدمة بس';
    end if;
    if coalesce(d->>'lifecycle','') not in ('preparing','distribution_ready','in_progress') then
      raise exception 'إنهاء الاجتماع واعتماده لأمين الخدمة بس';
    end if;
    return;
  end if;

  if s = 'students' then
    -- لا إنشاء ولا حذف؛ تعديل سجل موجود داخل النطاق فقط.
    -- الحقول المسموح تغييرها فعليًا يفرضها trigger الحماية في القسم 2.
    if o <> 'put' then raise exception 'حذف المخدومين لأمين الخدمة بس'; end if;
    select data into old from public.kt_students where id = op->>'id';
    if old is null then raise exception 'إضافة المخدومين لأمين الخدمة بس'; end if;
    if not (coalesce(old->>'grade','') = any(grades)) then
      raise exception 'المخدوم ده مش من نطاقك';
    end if;
    return;
  end if;

  if s = 'outreach' then
    if o = 'put' then
      d := op->'d';
      if d is null or (d->>'studentId') is null then raise exception 'سجل افتقاد ناقص'; end if;
      select data->>'grade' into grade from public.kt_students where id = d->>'studentId';
      if grade is null or not (grade = any(grades)) then
        raise exception 'المخدوم ده مش من نطاقك';
      end if;
      -- تحديث سجل موجود: لازم يكون لنفس المخدوم (لا نقل سجل لمخدوم آخر)
      select data into old from public.kt_outreach where id = op->>'id';
      if old is not null and coalesce(old->>'studentId','') <> (d->>'studentId') then
        raise exception 'مش مسموح تنقل سجل افتقاد لمخدوم تاني';
      end if;
      return;
    else
      -- الحذف لسجلات الخادم نفسه فقط (تراجع عن تسجيله)، لا مسح تاريخ غيره
      select data into old from public.kt_outreach where id = op->>'id';
      if old is null then return; end if;
      if coalesce(old->>'recordedByUid','') = auth.uid()::text
         or coalesce(old->>'by','') = sid then return; end if;
      raise exception 'مش مسموح تحذف سجل افتقاد سجّله غيرك';
    end if;
  end if;

  -- servants وauditLog وأي مخزن آخر: ممنوع تمامًا على الخادم
  raise exception 'مفيش صلاحية للعملية دي (أمين الخدمة بس)';
end $function$;
revoke execute on function public.kt__servant_check(op jsonb, sid text) from public;
grant execute on function public.kt__servant_check(op jsonb, sid text) to service_role;

-- ============ 3) حماية سجل المخدوم من الاستبدال المدمر ============
-- kt__protect_student_fields()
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
begin
  if auth.uid() is null or public.kt__role() = 'admin' then return new; end if;
  -- ملحوظة: kt__apply يكتب بـ INSERT .. ON CONFLICT DO UPDATE، فـ trigger
  -- الـ INSERT يعمل حتى عند التحديث. منع الإنشاء الفعلي مسؤولية
  -- kt__servant_check (يرفض id غير موجود) وRLS على الجدول، لا هذا الـ trigger.
  if tg_op = 'INSERT' then return new; end if;
  new.data := old.data || coalesce(
    (select jsonb_object_agg(k, v) from jsonb_each(new.data) as e(k, v) where k = any(editable)),
    '{}'::jsonb);
  new.id := old.id;
  return new;
end $function$;
revoke execute on function public.kt__protect_student_fields() from public;
grant execute on function public.kt__protect_student_fields() to service_role;

drop trigger if exists kt_students_protect on public.kt_students;
CREATE TRIGGER kt_students_protect BEFORE INSERT OR UPDATE ON public.kt_students FOR EACH ROW EXECUTE FUNCTION kt__protect_student_fields();

-- ============ 4) kt_pull النهائية (فلترة + افتقاد النطاق) ============
-- kt_pull()
CREATE OR REPLACE FUNCTION public.kt_pull()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  r text; sid text; grades text[];
  strip_student text[] := array[
    'examToken','photo','address','notes',
    'additionalPhones','legacyPhone','legacyPhoneOwner','birthDateLegacy'
  ];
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

  if r = 'admin' then
    return jsonb_build_object(
      'servants',   (select coalesce(jsonb_agg(x.data order by x.id), '[]'::jsonb) from public.kt_servants x),
      'students',   (select coalesce(jsonb_agg(x.data order by x.id), '[]'::jsonb) from public.kt_students x),
      'meetings',   (select coalesce(jsonb_agg(x.data order by x.id), '[]'::jsonb) from public.kt_meetings x),
      'attendance', (select coalesce(jsonb_agg(x.data order by x.id), '[]'::jsonb) from public.kt_attendance x),
      'auditLog',   (select coalesce(jsonb_agg(x.data order by x.id), '[]'::jsonb) from public.kt_auditlog x),
      'outreach',   (select coalesce(jsonb_agg(x.data order by x.id), '[]'::jsonb) from public.kt_outreach x),
      'settings',   (select coalesce(jsonb_object_agg(x.key, x.value), '{}'::jsonb) from public.kt_settings x),
      'metadata',   (select coalesce(jsonb_object_agg(x.key, x.value), '{}'::jsonb) from public.kt_metadata x)
    );
  end if;

  sid := public.kt__sid();
  grades := public.kt__my_grades(sid);

  return jsonb_build_object(
    'servants',   (select coalesce(jsonb_agg((x.data - 'phone' - 'notes' - 'photo') order by x.id), '[]'::jsonb) from public.kt_servants x),
    'students',   (select coalesce(jsonb_agg((x.data - strip_student) order by x.id), '[]'::jsonb)
                     from public.kt_students x
                    where (x.data->>'grade') = any(grades)),
    'meetings',   (select coalesce(jsonb_agg(x.data order by x.id), '[]'::jsonb) from public.kt_meetings x),
    'attendance', (select coalesce(jsonb_agg(a.data order by a.id), '[]'::jsonb)
                     from public.kt_attendance a
                    where exists (select 1 from public.kt_students s
                                   where s.id = a.data->>'studentId'
                                     and (s.data->>'grade') = any(grades))),
    'auditLog',   '[]'::jsonb,
    'outreach',   (select coalesce(jsonb_agg(o.data order by o.id), '[]'::jsonb)
                     from public.kt_outreach o
                    where exists (select 1 from public.kt_students s
                                   where s.id = o.data->>'studentId'
                                     and (s.data->>'grade') = any(grades))),
    'settings',   (select coalesce(jsonb_object_agg(x.key, x.value), '{}'::jsonb)
                     from public.kt_settings x
                    where x.key = any(settings_read)),
    'metadata',   (select coalesce(jsonb_object_agg(x.key, x.value), '{}'::jsonb)
                     from public.kt_metadata x
                    where x.key in ('dataVersion','migration'))
  );
end $function$;
revoke execute on function public.kt_pull() from public;
grant execute on function public.kt_pull() to authenticated;
grant execute on function public.kt_pull() to service_role;

commit;
