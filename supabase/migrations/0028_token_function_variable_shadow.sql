-- ============================================================================
-- Migration 0028 — تصحيح kt__student_by_token: الاسم src كان بيتعارض مع عمود الجدول
-- Date: 2026-12-25 (recorded in INVARIANTS §5 BEFORE applying)
-- Statement: one function replaced. No schema change, no data change.
--   0027 أعطى العمود اسم src واستخدم نفس الاسم كمتغير داخل الدالة، فكل نداء كان بيرمي
--   «column reference "src" is ambiguous» — يعني صفحة المخدوم وبدء الامتحان وقعوا
--   لحظة تطبيق 0027. الفحص الحيّ هو اللي كشفها (I323 كان بيتأكد من وجود النمط لا من
--   صحة الاستعلام). المتغير بقى v_src والعمود فضل src.
-- Depends on: 0027.
-- Verification: نداء حقيقي بيرجّع null لرمز غلط (مش خطأ)، والحدّ لكل مصدر بيمنع مصدره
--   بس، والسقف العام بيمنع الكل فوق 300، والأعداد زي ما هي.
-- Revert: re-create the function from the 0027 text.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.kt__student_by_token(p_token text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  sid text; fails int; total int; hdr text; v_src text;
begin
  /* المصدر: آخر عنوان في سلسلة x-forwarded-for، متخزّن كبصمة (12 hex) مش كنص خام.
     آخر عنوان مش أوله بقصد: لو الـgateway بيستبدل القيمة دي هي اللي شافها هو، ولو
     بيضيف عليها فالقيمة اللي بيحطها هو بتبقى في الآخر وأي قيمة يبعتها العميل بتفضل
     على الشمال فمش بتأثر على التقسيم. لو الهيدر مش موجود كله بيتحسب تحت 'unknown'. */
  begin
    hdr := coalesce(nullif(current_setting('request.headers', true), '')::jsonb->>'x-forwarded-for', '');
  exception when others then
    hdr := '';
  end;
  v_src := left(md5(coalesce(nullif(trim(regexp_replace(hdr, '^.*,', '')), ''), 'unknown')), 12);
  /* العدّ لكل مصدر، وقبل أي إدخال: مصدر واحد ما يصرفش رصيد غيره. */
  select count(*) filter (where f.src = v_src), count(*) into fails, total
    from public.kt_token_failures f
   where f.at > now() - interval '1 minute';
  /* وسقف عام أعلى بكتير: لو حد بيلفّ المصادر عشان يعدّي الحد الفردي، الخدمة كلها بتقفل
     دقيقة بدل ما تفضل مفتوحة بلا أي حد. الصفوف القديمة (src = '') بتتحسب في السقف
     العام بس، ومش بتقع في bucket حد. */
  if total > 300 then raise exception 'busy'; end if;
  if fails > 40 then raise exception 'busy'; end if;
  if p_token is null or p_token !~ '^[A-Za-z0-9_\-]{16,80}$' then
    insert into public.kt_token_failures (at, src) values (now(), v_src);
    return null;
  end if;
  select t.student_id into sid from public.kt_student_tokens t where t.token = p_token and not t.disabled;
  -- طالب الاختبار مالوش صفحة مخدوم ولا امتحان: التوكن يتعامل كأنه غلط
  if sid is not null and (public.kt__is_test(sid, null)
       or exists (select 1 from public.kt_students s where s.id = sid
                   and public.kt__is_test(s.id, s.data))) then
    sid := null;
  end if;
  if sid is null then
    insert into public.kt_token_failures (at, src) values (now(), v_src);
    delete from public.kt_token_failures where at < now() - interval '1 day';
    perform pg_sleep(0.4);
    return null;
  end if;
  update public.kt_student_tokens t set last_used_at = now() where t.student_id = sid;
  return sid;
end $function$;
