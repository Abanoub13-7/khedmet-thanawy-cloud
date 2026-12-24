-- ============================================================================
-- Migration 0025 — تسجيل رموز المخدومين لأمين الخدمة بس، وإدخال بس (kt_register_tokens)
-- Date: 2026-12-25 (recorded in INVARIANTS §5 BEFORE applying)
-- Statement: one function replaced, plus grants revoked. No data change.
--   1) kt_register_tokens now requires role 'admin' AND is insert-only: an existing
--      token row is never overwritten and `disabled` is never cleared by it. It
--      previously accepted 'servant' and checked nothing but that the student existed,
--      so any servant could set a token he knows on any member and reactivate it — proven
--      with a synthetic row inside a rolled-back block: the call returned 1, the token
--      became the attacker's, disabled flipped true -> false, and kt__student_by_token
--      resolved it. Insert-only is what lets the client register safely at print time.
--   2) Hygiene: revoke TRUNCATE, REFERENCES, TRIGGER and MAINTAIN on public.kt_students
--      from anon and authenticated. The default Supabase ACL grants them; RLS covers DML
--      but not TRUNCATE, and no app role needs any of the four.
-- Depends on: nothing.
-- Verification: the §5 rehearsal — a servant's call refused and the stored token
--   unchanged; an admin's call inserting a row for a member who has none, and that member
--   then resolving through kt__student_by_token; an admin's call for a member who already
--   has a row leaving it byte-identical (no overwrite, `disabled` untouched); and the
--   kt_students privileges read back without the four surplus ones; all inside a
--   rolled-back transaction, then catalog evidence and unchanged row counts.
-- Revert: re-create kt_register_tokens from its pre-0025 definition and grant the four
--   privileges back. Not recommended — it restores the hole.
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
  if auth.uid() is null or public.kt__role() is null or public.kt__role() <> 'admin' then raise exception 'تسجيل رموز المخدومين لأمين الخدمة بس'; end if;
  for it in select * from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) loop
    if (it->>'id') is null or (it->>'t') is null or (it->>'t') !~ '^[A-Za-z0-9_\-]{16,80}$' then continue; end if;
    if not exists (select 1 from public.kt_students s where s.id = it->>'id' and not public.kt__is_test(s.id, s.data)) then continue; end if;
    /* إدخال بس: الصف الموجود ما بيتغيّرش أبدًا. الطبع بيسجّل اللي مالهوش صف، ومستحيل
       يكتب فوق رمز شغّال أو يفكّ تعطيله. */
    insert into public.kt_student_tokens (student_id, token) values (it->>'id', it->>'t')
      on conflict (student_id) do nothing;
    n := n + 1;
  end loop;
  return n;
end $function$;

/* الصلاحيات الزايدة على جدول المخدومين: مش محتاجة من أدوار التطبيق، وTRUNCATE
   تحديدًا ما بتغطيهاش RLS. */
revoke truncate, references, trigger, maintain on public.kt_students from anon;
revoke truncate, references, trigger, maintain on public.kt_students from authenticated;
