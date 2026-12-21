/* 0017 — the internal helpers are not callable by clients, which the record already claimed.
 *
 * -- Date: 21 Dec 2026
 * -- Statement: revokes EXECUTE on public.kt__token_hash(text), public.kt__hidden_fields(text, text)
 *    and public.kt__conflict_guard(jsonb, text, jsonb) from anon and authenticated; keeps
 *    service_role. No body, column, row or policy change.
 * -- Why: measured on production after 0016, has_function_privilege reported anon=true and
 *    authenticated=true for all three. `revoke ... from public` does not remove the explicit grants
 *    Supabase's default privileges create for anon and authenticated on a new function in public, so
 *    the migration that said "service_role only" left them callable by every client. None of the
 *    three leaks row data — a hash, a list of field names, and a guard that raises for an
 *    unauthenticated caller — but the database did not match the record, and the static checks
 *    passed because they looked for the revoke-from-public line rather than at the effect.
 * -- Verification: in one rollback on production, has_function_privilege for anon and authenticated
 *    is false for all three and true for service_role, and kt_apply and kt_pull still work for a
 *    signed-in account (they call the helpers from a SECURITY DEFINER body owned by postgres).
 * -- Revert: grant execute on the three functions to anon and authenticated.
 */
begin;

revoke execute on function public.kt__token_hash(text) from anon;
revoke execute on function public.kt__token_hash(text) from authenticated;
revoke execute on function public.kt__hidden_fields(text, text) from anon;
revoke execute on function public.kt__hidden_fields(text, text) from authenticated;
revoke execute on function public.kt__conflict_guard(jsonb, text, jsonb) from anon;
revoke execute on function public.kt__conflict_guard(jsonb, text, jsonb) from authenticated;

commit;
