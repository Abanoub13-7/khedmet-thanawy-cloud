-- ============================================================================
-- Migration 0025 — تسجيل رموز المخدومين لأمين الخدمة بس (kt_register_tokens)
-- Date: 2026-12-25 (recorded in INVARIANTS §5 BEFORE applying)
-- Statement: one function replaced, plus grants revoked. No data change.
--   1) kt_register_tokens now requires role 'admin'. It previously accepted 'servant'
--      and checked nothing else: any servant could set a token he knows on any member
--      (no scope check) and clear that member's `disabled` flag, then open the member's
--      student page and sit an exam as him. Proven with a synthetic row inside a
--      rolled-back block as a real servant with an empty scope: the call returned 1,
--      the token became the attacker's, disabled flipped true -> false, and
--      kt__student_by_token resolved it. The card screen is admin-only in the client and
--      nothing a servant can reach calls this function, so no flow needs the old grant.
--   2) Hygiene: revoke TRUNCATE, REFERENCES and TRIGGER on public.kt_students from anon
--      and authenticated. The default Supabase ACL grants them; RLS covers DML but not
--      TRUNCATE, and no app role needs any of the three.
-- Depends on: nothing.
-- Verification: the §5 rehearsal — a servant's call refused with the new message and the
--   stored token unchanged, an admin's call still registers (and still overwrites, which
--   is what a card re-print does), the member resolves through kt__student_by_token, and
--   the kt_students privileges read back without the three surplus ones; all inside a
--   rolled-back transaction, then catalog evidence and unchanged row counts.
-- Revert: re-create kt_register_tokens from 0001's definition and grant the three
--   privileges back to anon/authenticated. Not recommended — it restores the hole.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.kt_register_tokens(p_items jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  it jsonb; n int := 0;
begin
  /* أمين الخدمة بس. كان مفتوح للخادم كمان، ومن غير أي فحص نطاق: أي خادم يقدر
     يحط رمز يعرفه على أي مخدوم ويفكّ تعطيل رمزه — يعني يفتح صفحة المخدوم ويتقدّم
     عنه في الامتحان. شاشة الكارنيهات أصلًا admin-only في الواجهة، ومفيش أي مسار
     للخادم محتاج الدالة دي، فالسماح ليه مالوش لازمة. */
  if auth.uid() is null or public.kt__role() is null or public.kt__role() <> 'admin' then raise exception 'تسجيل رموز المخدومين لأمين الخدمة بس'; end if;
  for it in select * from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) loop
    if (it->>'id') is null or (it->>'t') is null or (it->>'t') !~ '^[A-Za-z0-9_\-]{16,80}$' then continue; end if;
    if not exists (select 1 from public.kt_students s where s.id = it->>'id' and not public.kt__is_test(s.id, s.data)) then continue; end if;
    insert into public.kt_student_tokens (student_id, token) values (it->>'id', it->>'t')
      on conflict (student_id) do update set token = excluded.token, disabled = false;
    n := n + 1;
  end loop;
  return n;
end $function$;

/* الصلاحيات الزايدة على جدول المخدومين: مش محتاجة من أدوار التطبيق، وTRUNCATE
   تحديدًا ما بتغطيهاش RLS. */
revoke truncate, references, trigger on public.kt_students from anon;
revoke truncate, references, trigger on public.kt_students from authenticated;
