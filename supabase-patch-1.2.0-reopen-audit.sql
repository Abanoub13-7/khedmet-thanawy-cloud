-- خدمة ثانوي — باتش 1.2.0 (إعادة فتح اجتماع مُنهى: سبب إجباري + سجل تدقيق من السيرفر)
--
-- ليه: إعادة فتح اجتماع مُنهى كانت بتتسجّل في سجل التدقيق من جهة العميل بس. العميل بيقدر
-- يتخطاها، والسيرفر ماكانش بيسأل عن سبب أصلًا. الباتش ده بيخلي السيرفر نفسه:
--   1) يرفض أي إعادة فتح من غير سبب مكتوب (3 أحرف على الأقل) — للحسابات المسموح لها أصلًا.
--   2) يكتب سجل التدقيق بنفسه لو العميل مابعتش سجل في نفس الدفعة، فمافيش تكرار ومافيش ثغرة.
--
-- مين يقدر يعيد الفتح: ده محكوم بالدور قبل كده (kt__servant_check بيرفض أي كتابة على اجتماع
-- مقفول، وأمين الخدمة بس هو اللي بيعدّي) — الباتش ده مابيغيّرش الصلاحيات، بيضيف الشرط والسجل.
--
-- ملاحظة مهمة: الدالة تحت مبنية على النسخة اللي شغالة فعلًا على المشروع (فيها ختم recordedBy
-- لسجلات kt_outreach وkt_auditlog اللي اتضاف بعد 1.1.0)، مش على 1.1.0 نفسها. لو بنيت الباتش
-- على 1.1.0 كان هيرجّع الختم ده لورا.
--
-- تطبيق: انسخ الملف كله والصقه في SQL Editor وشغّله مرة واحدة. آمن يتشغّل أكتر من مرة
-- (create or replace فقط، مافيش حذف ولا تغيير بيانات). للرجوع: أعِد تشغيل
-- supabase-patch-1.1.0.sql (نفس الدالة بدون الشرط والسجل) — البيانات ما بتتأثرش في الحالتين.
--
-- حالة التطبيق: اتشغّل على المشروع ljucxyyfyuyybrlvhawm يوم 2026-12-18 عن طريق Management API،
-- والتحقق بعده: has_reason_guard = t، has_server_audit = t، keeps_outreach_stamp = t،
-- والدالة المنشورة مطابقة للنص اللي تحت بالحرف، وصفر صفوف إعادة فتح مكررة (الجدول كان فاضي أصلًا:
-- 0 صف 'reopened' و5 اجتماعات مُنهى من 23). اختبار الرفض الحقيقي (سبب فاضي) بيتعمل من التطبيق.
--
-- تحقق بعد التشغيل (المتوقع مكتوب في كل سطر):
--   -- 1) الدالة اتحدثت وبتشوف السبب:
--   select pg_get_functiondef('public.kt__apply(jsonb,boolean)'::regprocedure) like '%reopeningReason%';
--   --    المتوقع: t
--
--   -- 2) سجلات إعادة الفتح اللي كتبها السيرفر (بعد أول إعادة فتح من التطبيق):
--   select id, data->>'meetingId' as meeting, data->>'actor' as actor, data->>'reason' as reason, data->>'timestamp' as at
--   from public.kt_auditlog
--   where data->>'eventType' = 'reopened' and data->>'source' = 'server'
--   order by updated_at desc limit 20;
--   --    المتوقع: صف واحد لكل إعادة فتح ماكانش معاها سجل من العميل، وفيه actor و reason
--
--   -- 3) مافيش تكرار: كل إعادة فتح ليها سجل واحد بس لكل اجتماع/وقت:
--   select data->>'meetingId' as meeting, data->>'timestamp' as at, count(*)
--   from public.kt_auditlog
--   where data->>'eventType' = 'reopened'
--   group by 1,2 having count(*) > 1;
--   --    المتوقع: صفر صفوف
--
--   -- 4) اختبار الرفض (من حساب أمين الخدمة، على اجتماع مُنهى حقيقي):
--   --    افتح اجتماع مُنهى من التطبيق، امسح خانة السبب، واضغط «إعادة الفتح»
--   --    المتوقع: رسالة «سبب إعادة الفتح إجباري» من الواجهة، ولو اتخطتها الواجهة
--   --    السيرفر بيرفض بنفس الرسالة، والاجتماع بيفضل مُنهى.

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

    if me_role <> 'admin' then
      perform public.kt__servant_check(op, me_sid);
      if op->>'s' = 'metadata' then continue; end if;   -- lastSave/dataVersion: نتجاهلها للخادم
    end if;

    if op->>'o' = 'clear' then
      execute format('delete from public.%I where true', tbl);
      touched := true;

    elsif op->>'o' = 'del' then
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

  if touched then update public.kt_pulse set at = now() where id = 1; end if;
end $function$
