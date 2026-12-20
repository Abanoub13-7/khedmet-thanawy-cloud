-- 0011: the audit log cannot be rewritten either — insert-only, and read-only for app roles
-- Date: 2026-12-20
-- Owner's rule, relayed by main verbatim: «سيبا الادمن يقرأ عادي إنما ميقدرش يتحكم أو يمسح سجل العمليات».
-- Owner's go-ahead for this migration, relayed by main verbatim (20 Dec 2026, 17:39 EET):
--   «تمام نزله»
--   Both lines are the owner's own words relayed through main, not seen by the agent.
--   §5 record: docs/INVARIANTS.md, «Recorded BEFORE applying (20 Dec 2026) — migration 0011».
-- Defect (Muse review, verified by the reviewer): 0010 closed erase but not control. The put path in
--   kt__apply is an upsert (insert ... on conflict (id) do update set data = excluded.data), so an admin
--   could put an audit row with an existing id and rewrite its event type, actor, target and time; only
--   recordedBy/recordedByUid/recordedAt survived, which preserves who wrote it, not what it said.
--   TRUNCATE was also still granted to anon and authenticated (latent: PostgREST does not expose it).
-- Decision on the restore path (deliberate, recorded): a restore now MERGES the log instead of replacing
--   it — rows that are missing come back, rows that exist are left exactly as they are. A restore brings
--   back state; the audit log is not state, it is a record of what happened, and a restore that overwrites
--   it is a rewrite of history. clear is already refused (0010), so restore was already merging in effect.
-- Statement: kt__apply inserts audit rows with `on conflict (id) do nothing`; grants on public.kt_auditlog
--   become select-only for anon and authenticated (appends go through kt__apply, SECURITY DEFINER, which
--   stamps the actor from the session). One function body replaced, grants narrowed; no data change.
-- Verification: as an admin, put an audit row with an existing id and different content -> the stored row
--   is unchanged (byte-for-byte data), a new id appends; TRUNCATE/DELETE/UPDATE as authenticated -> refused.
-- Revert: re-run kt__apply from the pre-0011 export and restore the previous grants.

-- kt__apply(ops jsonb, p_stamp boolean)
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
  is_test_role boolean; kv_key text; ref text;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  me_role := public.kt__role();
  if me_role is null then raise exception 'حسابك مش متربط بخادم. كلّم أمين الخدمة.'; end if;
  if me_role not in ('admin', 'servant', 'test_admin') then raise exception 'دور غير معروف'; end if;
  is_test_role := me_role = 'test_admin';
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

    /* سجل العمليات: أمين الخدمة بيقراه عادي، لكن ما يقدرش يمسحه ولا يمسح منه.
       الإضافة (put) شغالة زي ما هي — كل عملية بتكتب سطرها. */
    if tbl = 'kt_auditlog' and me_role = 'admin' and coalesce(op->>'o', '') in ('del', 'clear') then
      raise exception 'سجل العمليات ما يتمسحش — تقدر تقراه بس.';
    end if;

    /* FIX-001: العميل يكتب سطر change_attendance عند حفظ حضور اجتماع معاد
       فتحه، وكتابة auditLog ممنوعة على الخادم فكان الطلب كله يُرفض. لا نفتح
       auditLog للخادم: نتجاهل سطر العميل بشروط صارمة (حدث change_attendance
       لاجتماع موجود معاد فتحه وغير مقفل والخادم موزع عليه) والسيرفر يكتب
       سطرًا مكافئًا من تغييرات الحضور الفعلية في نفس الطلب (آخر الدالة).
       أي سطر تدقيق آخر من خادم يمر على kt__servant_check فيُرفض كالمعتاد. */
    if me_role = 'servant' and op->>'s' = 'auditLog' and op->>'o' = 'put'
       and coalesce(op->'d'->>'eventType','') = 'change_attendance' then
      select data into am from public.kt_meetings where id = op->'d'->>'meetingId';
      if am is not null and coalesce((am->>'reopenActive')::boolean, false)
         and not public.kt__locked(am) and me_sid = any(public.kt__placed(am)) then
        continue;
      end if;
    end if;

    if me_role = 'servant' then
      perform public.kt__servant_check(op, me_sid);
      if op->>'s' = 'metadata' then continue; end if;   -- lastSave/dataVersion: نتجاهلها للخادم
    end if;

    /* عزل test-lab (migration 0002): كل طرف يكتب صفوفه بس. test_admin
       صفوفه id يبدأ test- وdata._test=true (السيرفر يفرض الاثنين، ويرفض
       id غير مبدوء بدل إعادة تسميته) وإعداداته بمفتاح test:<key>؛ الأمين
       والخادم ممنوعان من أي صف/مرجع/مفتاح معلّم، وممنوع تحويل صف بين
       الطرفين أو مرجع متقاطع (meetingId/studentId/servantId/توزيعة). */
    if tbl in ('kt_settings', 'kt_metadata') then
      if op->>'o' in ('put', 'del') and starts_with(coalesce(op->>'id', ''), 'test:') then
        raise exception 'مفتاح إعدادات الاختبار بيتبعت من غير بادئة test: والسيرفر بيضيفها';
      end if;
    elsif op->>'o' in ('put', 'del') then
      execute format('select data from public.%I where id = $1', tbl) into old using (op->>'id');
      if is_test_role then
        if not starts_with(coalesce(op->>'id', ''), 'test-') then
          raise exception 'سجلات الاختبار لازم الـ id بتاعها يبدأ بـ test-';
        end if;
        if old is not null and not public.kt__is_test(op->>'id', old) then
          raise exception 'حساب الاختبار ما يقدرش يلمس سجل حقيقي';
        end if;
      else
        if starts_with(coalesce(op->>'id', ''), 'test-')
           or (old is not null and public.kt__is_test(op->>'id', old))
           or coalesce(op->'d'->'_test' = 'true'::jsonb, false) then
          raise exception 'سجلات الاختبار مش متاحة للحساب ده';
        end if;
      end if;
      if op->>'o' = 'put' and op->'d' is not null then
        foreach ref in array array['id', 'meetingId', 'studentId', 'servantId'] loop
          if coalesce(op->'d'->>ref, '') <> ''
             and starts_with(op->'d'->>ref, 'test-') <> is_test_role then
            raise exception 'مرجع % بره نطاق الحساب ده', ref;
          end if;
        end loop;
        if exists (select 1 from jsonb_array_elements(coalesce(op->'d'->'segments', '[]'::jsonb)) g
                    where coalesce(g->>'servantId', '') <> ''
                      and starts_with(g->>'servantId', 'test-') <> is_test_role)
           or exists (select 1 from jsonb_array_elements(coalesce(op->'d'->'classAssignments', '[]'::jsonb)) c
                       where coalesce(c->>'servantId', '') <> ''
                         and starts_with(c->>'servantId', 'test-') <> is_test_role) then
          raise exception 'التوزيعة فيها خادم من الطرف التاني';
        end if;
      end if;
    end if;

    if op->>'o' = 'clear' then
      if tbl in ('kt_settings', 'kt_metadata') then
        execute format('delete from public.%I where starts_with(key, ''test:'') = $1', tbl) using is_test_role;
      else
        execute format('delete from public.%I where public.kt__is_test(id, data) = $1', tbl) using is_test_role;
      end if;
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
        kv_key := case when is_test_role then 'test:' || (op->>'id') else op->>'id' end;
        execute format('delete from public.%I where key = $1', tbl) using kv_key;
      else
        execute format('delete from public.%I where id = $1', tbl) using (op->>'id');
      end if;
      touched := true;

    elsif op->>'o' = 'put' then
      if tbl in ('kt_settings','kt_metadata') then
        kv_key := case when is_test_role then 'test:' || (op->>'id') else op->>'id' end;
        execute format('insert into public.%I (key, value, updated_at) values ($1, $2, now())
                        on conflict (key) do update set value = excluded.value, updated_at = now()', tbl)
          using kv_key, (op->'v');

      elsif tbl = 'kt_attendance' then
        d := op->'d';
        if is_test_role then d := d || jsonb_build_object('_test', true, 'id', op->>'id'); end if;
        -- السجل الموجود حاليًا لنفس (الاجتماع، المخدوم) سواء بنفس الـid أو بـid تاني
        select a.id, a.data into conflict_row from public.kt_attendance a
          where a.data->>'meetingId' = d->>'meetingId' and a.data->>'studentId' = d->>'studentId' limit 1;
        old := conflict_row.data;
        if conflict_row.id is not null
           and public.kt__is_test(conflict_row.id, conflict_row.data) <> is_test_role then
          raise exception 'سجل الحضور الموجود من الطرف التاني';
        end if;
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
        if is_test_role then d := d || jsonb_build_object('_test', true, 'id', op->>'id'); end if;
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
            values ((case when is_test_role then 'test-srv-reopen-' else 'srv-reopen-' end) || (op->>'id') || '-' || extract(epoch from clock_timestamp())::bigint,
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
                    ) || case when is_test_role then '{"_test": true}'::jsonb else '{}'::jsonb end, now());
        end if;
        -- إشعار لكل خادم اتحط في التوزيعة لأول مرة (أمين الخدمة بس هو اللي يعدّل التوزيعة)
        if me_role = 'admin' and not public.kt__locked(d) and not public.kt__is_test(op->>'id', d) then
          oldp := public.kt__placed(coalesce(old, '{}'::jsonb));
          newp := public.kt__placed(d);
          mname := coalesce(nullif(d->>'name',''), 'اجتماع') || coalesce(' · ' || nullif(d->>'date',''), '');
          foreach psid in array newp loop
            if not (psid = any(oldp)) then
              select p.user_id into target from public.kt_profiles p where p.servant_id = psid and p.active and p.role <> 'test_admin' limit 1;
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
        if is_test_role then d := d || jsonb_build_object('_test', true, 'id', op->>'id'); end if;
        if p_stamp and tbl in ('kt_outreach','kt_auditlog') then
          -- نختم السجل باسم اللي سجّله (ونحافظ على الختم القديم لو موجود)
          execute format('select data from public.%I where id = $1', tbl) into old using (op->>'id');
          if old is not null and old->>'recordedBy' is not null then
            d := d || jsonb_build_object('recordedBy', old->'recordedBy', 'recordedByUid', old->'recordedByUid', 'recordedAt', old->'recordedAt');
          else
            d := d || jsonb_build_object('recordedBy', me_name, 'recordedByUid', auth.uid()::text, 'recordedAt', ts);
          end if;
        end if;
        if tbl = 'kt_auditlog' then
          /* سجل العمليات إضافة فقط: السطر الموجود ما يتكتبش فوقه ولا يتغيّر نوعه ولا فاعله
             ولا هدفه ولا وقته. الاختيار المتعمَّد للاستعادة: الاستعادة بترجّع الصفوف الغايبة
             وتترك الموجود زي ما هو — دمج، مش استبدال. السبب إن السجل مش حالة بترجع،
             هو شهادة بما حصل؛ واستعادة بتكتب فوقه تبقى إعادة كتابة للتاريخ. */
          execute format('insert into public.%I (id, data, updated_at) values ($1, $2, now())
                          on conflict (id) do nothing', tbl)
            using (op->>'id'), d;
        else
          execute format('insert into public.%I (id, data, updated_at) values ($1, $2, now())
                          on conflict (id) do update set data = excluded.data, updated_at = now()', tbl)
            using (op->>'id'), d;
        end if;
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
    if me_role in ('admin', 'test_admin') and client_audited then continue; end if;
    insert into public.kt_auditlog (id, data, updated_at)
      values ((case when starts_with(mk, 'test-') then 'test-srv-change-' else 'srv-change-' end) || substr(md5(random()::text || clock_timestamp()::text), 1, 16),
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
              ) || case when starts_with(mk, 'test-') then '{"_test": true}'::jsonb else '{}'::jsonb end, now());
    touched := true;
  end loop;

  -- FIX-007: كتابات test-lab المعلّمة ما ترفعش kt_pulse، عشان ما توقّظش
  -- عملاء الإنتاج يسحبوا على الفاضي (العزل بيخلي السحب بلا تغيير عندهم).
  if touched and not is_test_role then update public.kt_pulse set at = now() where id = 1; end if;
end $function$;
revoke execute on function public.kt__apply(ops jsonb, p_stamp boolean) from public;
grant execute on function public.kt__apply(ops jsonb, p_stamp boolean) to service_role;

/* السجل يتقرأ بس من أدوار التطبيق: الإضافة بتحصل جوّه kt_apply (SECURITY DEFINER) اللي
   بيختم السطر بالفاعل من الجلسة. مفيش كتابة مباشرة ولا تعديل ولا مسح ولا truncate. */
grant select on public.kt_auditlog to anon;
grant select on public.kt_auditlog to authenticated;
revoke insert, update, delete, truncate on public.kt_auditlog from anon, authenticated;
