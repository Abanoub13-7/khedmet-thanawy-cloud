/* 0012 — per-row revisions, the attendance mark time, and a report from kt_apply.
 *
 * -- Date: 21 Dec 2026
 * -- Statement: 5 columns `rev bigint not null default 0` + `kt__bump_rev()` triggers on
 *    kt_students/kt_servants/kt_meetings/kt_attendance/kt_outreach; 2 columns `marked_at`,
 *    `marked_at_source` on kt_attendance; kt_apply(ops) recreated returning jsonb
 *    {ok, ops, revs:[{store,id,rev}]}. No row rewritten, no column dropped, no policy touched.
 * -- Verification: row counts of the five tables identical before and after (5/7/23/5/14);
 *    a put through kt_apply applies, bumps rev 0 -> 1 on the second put, and the body reports
 *    the row's rev; the old call shape (same payload, body ignored) still applies and deletes;
 *    then re-export supabase/schema.sql and the drift gate reports SCHEMA OK.
 * -- Revert: drop the five *_rev triggers and the five rev columns, drop marked_at and
 *    marked_at_source, restore kt_apply returning void from the pre-0012 export.
 *
 * Stage 3, part one (additive only). Nothing here changes what a write does; it adds the facts
 * the conflict policy will need and starts returning them to the client.
 *
 * Owner's go-ahead, relayed by main verbatim: «تمام موافق كمل» (21 Dec 2026), answering the
 * stage 3 plan (docs/STAGE3-PLAN.md) which described this migration.
 *
 * Deliberately NOT here: refusing a write whose base is stale. That changes kt__apply's
 * behaviour and lands in 0013 together with the client that sends a base; enforcing it before
 * any client sends one would refuse every write.
 */
begin;

alter table public.kt_students   add column if not exists rev bigint not null default 0;
alter table public.kt_servants   add column if not exists rev bigint not null default 0;
alter table public.kt_meetings   add column if not exists rev bigint not null default 0;
alter table public.kt_attendance add column if not exists rev bigint not null default 0;
alter table public.kt_outreach   add column if not exists rev bigint not null default 0;

alter table public.kt_attendance add column if not exists marked_at timestamptz;
alter table public.kt_attendance add column if not exists marked_at_source text;

create or replace function public.kt__bump_rev() returns trigger
language plpgsql as $fn$
begin
  new.rev := coalesce(old.rev, 0) + 1;
  return new;
end $fn$;

do $do$
declare t text;
begin
  foreach t in array array['kt_students','kt_servants','kt_meetings','kt_attendance','kt_outreach'] loop
    execute format('drop trigger if exists %I_rev on public.%I', t, t);
    execute format('create trigger %I_rev before update on public.%I for each row execute function public.kt__bump_rev()', t, t);
  end loop;
end $do$;

/* the return type changes from void to jsonb, and create-or-replace cannot do that:
   drop and recreate inside this same transaction, so no client ever sees it missing. */
drop function if exists public.kt_apply(jsonb);

create function public.kt_apply(ops jsonb) returns jsonb
language plpgsql security definer set search_path to 'public' as $fn$
declare
  op jsonb; tbl text; rev bigint; revs jsonb := '[]'::jsonb;
begin
  perform public.kt__apply(ops, true);
  for op in select * from jsonb_array_elements(ops) loop
    tbl := case op->>'s'
      when 'servants' then 'kt_servants' when 'students' then 'kt_students'
      when 'meetings' then 'kt_meetings' when 'attendance' then 'kt_attendance'
      when 'auditLog' then 'kt_auditlog' when 'outreach' then 'kt_outreach'
      else null end;
    if tbl is null or coalesce(op->>'o','') <> 'put' then continue; end if;
    if tbl in ('kt_settings','kt_metadata') then continue; end if;
    rev := null;
    execute format('select rev from public.%I where id = $1', tbl) into rev using (op->>'id');
    revs := revs || jsonb_build_array(jsonb_build_object('store', op->>'s', 'id', op->>'id', 'rev', coalesce(rev, 0)));
  end loop;
  return jsonb_build_object('ok', true, 'ops', jsonb_array_length(ops), 'revs', revs);
end $fn$;

revoke execute on function public.kt_apply(ops jsonb) from public;
grant execute on function public.kt_apply(ops jsonb) to authenticated;
grant execute on function public.kt_apply(ops jsonb) to service_role;

commit;
