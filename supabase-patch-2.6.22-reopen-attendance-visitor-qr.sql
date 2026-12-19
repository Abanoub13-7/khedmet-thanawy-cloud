-- ============================================================================
-- supabase-patch-2.6.22-reopen-attendance-visitor-qr.sql
-- khedmet-thanawy-cloud — توثيق تنفيذ FIX-001 + FIX-002 في 2026-12-19
-- (حضور اجتماع معاد فتحه + حضور زائر بالـ QR)
--
-- الترقيم: 2.6.22 هو إصدار التطبيق المنشور وقت التطبيق
-- (v1-2.6.22-cloud في meta kt-version بـ index.html وVERSION
-- بـ service-worker.js) بلا غلاف v1-/-cloud، واللاحقة
-- reopen-attendance-visitor-qr تميّزه؛ الاصطلاح الموثق في
-- supabase/README.md (Patch numbering). التغيير سيرفر فقط ولم يرفع
-- إصدار التطبيق.
--
-- الحالة: طُبِّق على الإنتاج في 2026-12-19 بموافقة صريحة من المستخدم،
-- وهذا الملف يوثّقه بالتعريفين الفعليين المسحوبين من الإنتاج
-- بـ pg_get_functiondef في نفس اليوم (مطابقين حرفيًا لملف التطبيق).
-- بُني التعديل أصلًا على تعريفي الإنتاج السابقين حرفيًا (I42)
-- بتعديلات موضعية. تطبيقه على قاعدة فيها تعريفا ما بعد
-- patch 2.5.7-protect-student-reject يوصلها لحالة الإنتاج الحالية؛
-- إعادة تطبيقه آمنة (create or replace). لا يمس أي بيانات ولا
-- جداول ولا سياسات ولا منحًا (المنح أدناه كما هي في الإنتاج).
--
-- FIX-001 — حضور اجتماع معاد فتحه: حفظ حضور اجتماع معاد فتحه
-- (reopenActive) يكتب في العميل سطر change_attendance في auditLog
-- (meeting-service.js logAttendanceChange، يستدعيه attendance.js
-- وqr-attendance.js)، وكتابة auditLog ممنوعة على الخادم منذ إصلاح
-- الصلاحيات، فكان طلب الحفظ كله يُرفض. الحل سيرفر فقط: kt__apply
-- يتجاهل سطر العميل بشروط صارمة (حدث change_attendance لاجتماع
-- موجود معاد فتحه وغير مقفل والخادم موزع عليه) ويكتب بنفسه سطرًا
-- مكافئًا مشتقًا من تغييرات الحضور الفعلية في نفس الطلب (from من
-- قاعدة البيانات، والفاعل من الجلسة، والوقت من السيرفر). لا تُفتح
-- كتابة auditLog للخادم عمومًا: أي سطر آخر يمر على
-- kt__servant_check فيُرفض كالمعتاد. مسار أمين الخدمة كما هو (سطر
-- العميل يبقى، ولا تكرار)؛ ولو غاب سطر العميل كتبه السيرفر. حارس
-- p_stamp يستثني الاستعادة/الاستيراد المرحلي (kt_stage_commit،
-- أمين خدمة فقط).
--
-- FIX-002 — حضور زائر بالـ QR: مسح QR لطالب من فصل آخر في اجتماع
-- مقسم بالفصول كان يُرفض لأن kt__servant_check يشترط صف الطالب
-- داخل kt__scope للخادم. سجل الحضور لا يحمل علامة مصدر
-- (qr-attendance.js وattendance.js يكتبان الشكل نفسه)، فالتمييز
-- بين المسح والحفظ اليدوي مستحيل سيرفريًا، وعلامة عميل مثل
-- source='qr' قابلة للتزوير بأي طلب مصنوع فلا تضيف أمانًا. أضيق
-- قبول ممكن: «حاضر» فقط (دلالة المسح)، لطالب موجود ونشط، صفّه من
-- فصول الاجتماع (classAssignments) أو صف الاجتماع (grade) أو
-- الاجتماع غير مقسم بفصول، والخادم موزع على الاجتماع والاجتماع
-- غير مقفل. الغياب/الاعتذار/الحذف خارج نطاق الخادم يبقى مرفوضًا،
-- وواجهة الحفظ اليدوي لا تعرض أصلًا إلا طلاب نطاق الخادم
-- (attendance.js scopeStudents).
--
-- التحقق بعد التطبيق (محاكاة، 2026-12-19): حفظ حضور اجتماع معاد
-- فتحه من حساب خادم نجح وكتب السيرفر سطر change_attendance بنفسه؛
-- ومسح QR زائر (طالب من فصل آخر داخل فصول الاجتماع) سُجّل
-- «حاضر». التعريفان في الإنتاج بعد التطبيق مطابقان لهذا الملف،
-- وبقية الدوال (37 من 39) والجداول (17) والسياسات (11)
-- والـ triggers (2) دون تغيير.
--
-- الرجوع: إعادة تعريفي kt__apply وkt__servant_check السابقين من
-- نسخة supabase/schema.sql قبل هذا الباتش (main @ 8af536e) أو ملف
-- الرجوع المرافق لمسودة التطبيق، ثم إعادة تصدير schema وتسجيل
-- الرجوع في docs/INVARIANTS.md §5. لا يمس أي بيانات؛ لكنه يعيد
-- رفض حضور الاجتماع المعاد فتحه وحضور الزائر للخادم.
-- ============================================================================

begin;

CREATE OR REPLACE FUNCTION public.kt__apply(ops jsonb, p_stamp boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  op jsonb; tbl text; me_role text; me_sid text; me_name text;
  d jsonb; old jsonb; conflict_row record; stamp jsonb; ts text;
  oldp text[]; newp text[]; psid text; target uuid; mname text; touched boolean := false;
  reopen_now boolean := false; client_audited boolean := false;
  -- FIX-001: تغييرات حضور اجتماع معاد فتحه، تُجمع من العمليات الفعلية
  -- ليكتب السيرفر سطر change_attendance بنفسه (meetingId -> {name,date,changes})
  reopen_changes jsonb := '{}'::jsonb; am jsonb; chg jsonb; mk text; mv jsonb;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  me_role := public.kt__role();
  if me_role is null then raise exception 'حسابك مش متربط بخادم. كلّم أمين الخدمة.'; end if;
  me_sid := public.kt__sid();
  me_name := public.kt__actor_name();
  ts := to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"');

  for op in select * from jsonb_array_elements(ops) loop
    tbl := case op->>'s'
      when 'servants' then 'kt_servants' when 'students' then 'kt_students'
      when 'meetings' then 'kt_meetings' when 'attendance' then 'kt_attendance'
      when 'auditLog' then 'kt_auditlog' when 'outreach' then 'kt_outreach'
      when 'settings' then 'kt_settings' when 'metadata' then 'kt_metadata'
      else null end;
    if tbl is null then raise exception 'unknown store: %', op->>'s'; end if;

    /* FIX-001: العميل يكتب سطر change_attendance عند حفظ حضور اجتماع معاد
       فتحه، وكتابة auditLog ممنوعة على الخادم فكان الطلب كله يُرفض. لا نفتح
       auditLog للخادم: نتجاهل سطر العميل بشروط صارمة (حدث change_attendance
       لاجتماع موجود معاد فتحه وغير مقفل والخادم موزع عليه) والسيرفر يكتب
       سطرًا مكافئًا من تغييرات الحضور الفعلية في نفس الطلب (آخر الدالة).
       أي سطر تدقيق آخر من خادم يمر على kt__servant_check فيُرفض كالمعتاد. */
    if me_role <> 'admin' and op->>'s' = 'auditLog' and op->>'o' = 'put'
       and coalesce(op->'d'->>'eventType','') = 'change_attendance' then
      select data into am from public.kt_meetings where id = op->'d'->>'meetingId';
      if am is not null and coalesce((am->>'reopenActive')::boolean, false)
         and not public.kt__locked(am) and me_sid = any(public.kt__placed(am)) then
        continue;
      end if;
    end if;

    if me_role <> 'admin' then
      perform public.kt__servant_check(op, me_sid);
      if op->>'s' = 'metadata' then continue; end if;   -- lastSave/dataVersion: نتجاهلها للخادم
    end if;

    if op->>'o' = 'clear' then
      execute format('delete from public.%I where true', tbl);
      touched := true;

    elsif op->>'o' = 'del' then
      if tbl = 'kt_attendance' and p_stamp then
        select a2.data into old from public.kt_attendance a2 where a2.id = op->>'id';
        if old is not null then
          select data into am from public.kt_meetings where id = old->>'meetingId';
          if am is not null and coalesce((am->>'reopenActive')::boolean, false) then
            mk := old->>'meetingId';
            chg := jsonb_build_object('studentId', old->>'studentId',
                                      'from', old->'status', 'to', null);
            reopen_changes := reopen_changes || jsonb_build_object(mk, jsonb_build_object(
              'name', coalesce(am->>'name',''), 'date', coalesce(am->>'date',''),
              'changes', coalesce(reopen_changes->mk->'changes','[]'::jsonb) || chg));
          end if;
        end if;
      end if;
      if tbl in ('kt_settings','kt_metadata') then
        execute format('delete from public.%I where key = $1', tbl) using (op->>'id');
      else
        execute format('delete from public.%I where id = $1', tbl) using (op->>'id');
      end if;
      touched := true;

    elsif op->>'o' = 'put' then
      if tbl in ('kt_settings','kt_metadata') then
        execute format('insert into public.%I (key, value, updated_at) values ($1, $2, now())
                        on conflict (key) do update set value = excluded.value, updated_at = now()', tbl)
          using (op->>'id'), (op->'v');

      elsif tbl = 'kt_attendance' then
        d := op->'d';
        -- السجل الموجود حاليًا لنفس (الاجتماع، المخدوم) سواء بنفس الـid أو بـid تاني
        select a.id, a.data into conflict_row from public.kt_attendance a
          where a.data->>'meetingId' = d->>'meetingId' and a.data->>'studentId' = d->>'studentId' limit 1;
        old := conflict_row.data;
        if p_stamp and coalesce(old->>'status','') <> coalesce(d->>'status','') then
          select data into am from public.kt_meetings where id = d->>'meetingId';
          if am is not null and coalesce((am->>'reopenActive')::boolean, false) then
            mk := d->>'meetingId';
            chg := jsonb_build_object('studentId', d->>'studentId',
                                      'from', old->'status', 'to', d->'status');
            reopen_changes := reopen_changes || jsonb_build_object(mk, jsonb_build_object(
              'name', coalesce(am->>'name',''), 'date', coalesce(am->>'date',''),
              'changes', coalesce(reopen_changes->mk->'changes','[]'::jsonb) || chg));
          end if;
        end if;
        if p_stamp then
          if old is null or coalesce(old->>'status','') <> coalesce(d->>'status','') then
            d := d || jsonb_build_object('recordedBy', me_name, 'recordedByUid', auth.uid()::text, 'recordedAt', ts);
          else
            d := d || jsonb_strip_nulls(jsonb_build_object('recordedBy', old->'recordedBy', 'recordedByUid', old->'recordedByUid', 'recordedAt', old->'recordedAt'));
          end if;
        end if;
        if conflict_row.id is not null then
          -- نحافظ على id الصف الموجود (التطبيق بيقرأ id من جوه data)
          update public.kt_attendance set data = d || jsonb_build_object('id', conflict_row.id), updated_at = now() where id = conflict_row.id;
          if conflict_row.id <> op->>'id' then
            delete from public.kt_attendance where id = op->>'id';
          end if;
        else
          insert into public.kt_attendance (id, data, updated_at) values (op->>'id', d, now())
            on conflict (id) do update set data = excluded.data, updated_at = now();
        end if;

      elsif tbl = 'kt_meetings' then
        d := op->'d';
        select m.data into old from public.kt_meetings m where m.id = op->>'id';
        /* إعادة فتح اجتماع مُنهى: صلاحية أمين الخدمة (الخادم بيمنع غير كده فوق)،
           وسبب مكتوب إجباري، وسجل تدقيق من السيرفر نفسه مش من العميل. */
        reopen_now := old is not null
          and coalesce(old->>'lifecycle','') in ('completed','legacy_approved')
          and coalesce(d->>'lifecycle','') = 'in_progress';
        if reopen_now then
          if length(btrim(coalesce(d->>'reopeningReason',''))) < 3 then
            raise exception 'إعادة فتح اجتماع مُنهى لازم يكون معاها سبب مكتوب (3 أحرف على الأقل)';
          end if;
          select exists (
            select 1 from jsonb_array_elements(ops) x
            where coalesce(x->>'s','') = 'auditLog' and coalesce(x->>'o','') = 'put'
              and coalesce(x->'d'->>'eventType','') = 'reopened'
              and coalesce(x->'d'->>'meetingId','') = (op->>'id')
          ) into client_audited;
        end if;
        insert into public.kt_meetings (id, data, updated_at) values (op->>'id', d, now())
          on conflict (id) do update set data = excluded.data, updated_at = now();
        if reopen_now and not client_audited then
          insert into public.kt_auditlog (id, data, updated_at)
            values ('srv-reopen-' || (op->>'id') || '-' || extract(epoch from clock_timestamp())::bigint,
                    jsonb_build_object(
                      'eventType','reopened',
                      'meetingId', op->>'id',
                      'meetingName', coalesce(d->>'name',''),
                      'meetingDate', coalesce(d->>'date',''),
                      'previousValues', old,
                      'newValues', d,
                      'reason', btrim(coalesce(d->>'reopeningReason','')),
                      'timestamp', ts,
                      'actor', coalesce(me_name, 'أمين الخدمة'),
                      'source', 'server'
                    ), now());
        end if;
        -- إشعار لكل خادم اتحط في التوزيعة لأول مرة (أمين الخدمة بس هو اللي يعدّل التوزيعة)
        if me_role = 'admin' and not public.kt__locked(d) then
          oldp := public.kt__placed(coalesce(old, '{}'::jsonb));
          newp := public.kt__placed(d);
          mname := coalesce(nullif(d->>'name',''), 'اجتماع') || coalesce(' · ' || nullif(d->>'date',''), '');
          foreach psid in array newp loop
            if not (psid = any(oldp)) then
              select p.user_id into target from public.kt_profiles p where p.servant_id = psid and p.active limit 1;
              if target is not null and target <> auth.uid() then
                insert into public.kt_notifications (user_id, kind, title, body, meeting_id)
                  values (target, 'placed', 'اتحطيت في توزيعة اجتماع', mname || coalesce(E'\n' || nullif(public.kt__placement_text(d, psid),''), ''), op->>'id')
                  on conflict (user_id, kind, meeting_id) where read_at is null
                  do update set body = excluded.body, created_at = now();
              end if;
              target := null;
            end if;
          end loop;
        end if;

      else
        d := op->'d';
        if p_stamp and tbl in ('kt_outreach','kt_auditlog') then
          -- نختم السجل باسم اللي سجّله (ونحافظ على الختم القديم لو موجود)
          execute format('select data from public.%I where id = $1', tbl) into old using (op->>'id');
          if old is not null and old->>'recordedBy' is not null then
            d := d || jsonb_build_object('recordedBy', old->'recordedBy', 'recordedByUid', old->'recordedByUid', 'recordedAt', old->'recordedAt');
          else
            d := d || jsonb_build_object('recordedBy', me_name, 'recordedByUid', auth.uid()::text, 'recordedAt', ts);
          end if;
        end if;
        execute format('insert into public.%I (id, data, updated_at) values ($1, $2, now())
                        on conflict (id) do update set data = excluded.data, updated_at = now()', tbl)
          using (op->>'id'), d;
      end if;
      touched := true;
    else
      raise exception 'unknown op: %', op->>'o';
    end if;
  end loop;

  /* FIX-001: سطر change_attendance من السيرفر لكل اجتماع معاد فتحه تغيّر
     حضوره فعلًا في هذا الطلب، بالفاعل من الجلسة والوقت من السيرفر. لو
     الطلب نفسه حمل سطر عميل مكافئًا (مسار أمين الخدمة) لا نكرر. الحارس
     p_stamp يستثني الاستعادة/الاستيراد المرحلي (أمين خدمة فقط أصلًا). */
  for mk, mv in select key, value from jsonb_each(reopen_changes) loop
    select exists (
      select 1 from jsonb_array_elements(ops) x
      where coalesce(x->>'s','') = 'auditLog' and coalesce(x->>'o','') = 'put'
        and coalesce(x->'d'->>'eventType','') = 'change_attendance'
        and coalesce(x->'d'->>'meetingId','') = mk
    ) into client_audited;
    if me_role = 'admin' and client_audited then continue; end if;
    insert into public.kt_auditlog (id, data, updated_at)
      values ('srv-change-' || substr(md5(random()::text || clock_timestamp()::text), 1, 16),
              jsonb_build_object(
                'eventType', 'change_attendance',
                'meetingId', mk,
                'meetingName', mv->>'name',
                'meetingDate', mv->>'date',
                'previousValues', null,
                'newValues', jsonb_build_object('changes', mv->'changes'),
                'reason', '',
                'timestamp', ts,
                'actor', coalesce(me_name, 'أمين الخدمة'),
                'source', 'server',
                'recordedBy', me_name,
                'recordedByUid', auth.uid()::text,
                'recordedAt', ts
              ), now());
    touched := true;
  end loop;

  if touched then update public.kt_pulse set at = now() where id = 1; end if;
end $function$;

revoke execute on function public.kt__apply(ops jsonb, p_stamp boolean) from public;
grant execute on function public.kt__apply(ops jsonb, p_stamp boolean) to service_role;

CREATE OR REPLACE FUNCTION public.kt__servant_check(op jsonb, sid text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  s text := op->>'s'; o text := op->>'o';
  m jsonb; d jsonb; old jsonb; grade text; grades text[]; stu jsonb;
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
      select data into stu from public.kt_students where id = d->>'studentId';
      grade := stu->>'grade';
    else
      select data into old from public.kt_attendance where id = op->>'id';
      if old is null then return; end if;
      select data into m from public.kt_meetings where id = old->>'meetingId';
      select data->>'grade' into grade from public.kt_students where id = old->>'studentId';
    end if;
    if m is null then raise exception 'الاجتماع غير موجود'; end if;
    if public.kt__locked(m) then raise exception 'الاجتماع مُنهى أو ملغي ولا يقبل تعديل الحضور'; end if;
    -- الحضور لطالب من صفوف الخادم في هذا الاجتماع تحديدًا
    if grade is not null and grade = any(public.kt__scope(m, sid)) then return; end if;
    /* FIX-002 (حضور زائر بالـ QR): سجل الحضور لا يحمل علامة مصدر، فالمسح
       والحفظ اليدوي متماثلان على السيرفر. أضيق قبول ممكن: «حاضر» فقط،
       لطالب موجود ونشط، صفّه من فصول هذا الاجتماع (أو صف الاجتماع نفسه،
       أو الاجتماع غير مقسم بفصول)، والخادم موزع على الاجتماع والاجتماع
       مفتوح (القفل مفحوص فوق). الغياب/الاعتذار/الحذف خارج النطاق يبقى
       مرفوضًا، وواجهة الحفظ اليدوي أصلًا لا تعرض إلا طلاب النطاق. */
    if o = 'put' and coalesce(d->>'status','') = 'present'
       and stu is not null and coalesce((stu->>'active')::boolean, true)
       and sid = any(public.kt__placed(m))
       and (jsonb_array_length(coalesce(m->'classAssignments','[]'::jsonb)) = 0
            or grade = any(array(select distinct ca->>'grade'
                                  from jsonb_array_elements(coalesce(m->'classAssignments','[]'::jsonb)) ca))
            or (coalesce(m->>'grade','') <> '' and grade = m->>'grade')) then
      return;
    end if;
    raise exception 'مش مسموح لك تسجل حضور المخدوم ده (مش من فصلك في الاجتماع ده)';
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

commit;
