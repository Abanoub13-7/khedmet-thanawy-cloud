-- باتش 1.0.4: دالة kt_apply (فيها where true عشان Supabase مبيسمحش DELETE من غير WHERE)
-- الصقه كله في SQL Editor واضغط Run. آمن: بيستبدل الدالة بس ومبيلمسش البيانات.
create or replace function public.kt_apply(ops jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare
  op jsonb; tbl text;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  for op in select * from jsonb_array_elements(ops) loop
    tbl := case op->>'s'
      when 'servants' then 'kt_servants' when 'students' then 'kt_students'
      when 'meetings' then 'kt_meetings' when 'attendance' then 'kt_attendance'
      when 'auditLog' then 'kt_auditlog' when 'outreach' then 'kt_outreach'
      when 'settings' then 'kt_settings' when 'metadata' then 'kt_metadata'
      else null end;
    if tbl is null then raise exception 'unknown store: %', op->>'s'; end if;

    if op->>'o' = 'clear' then
      execute format('delete from public.%I where true', tbl);
    elsif op->>'o' = 'del' then
      if tbl in ('kt_settings','kt_metadata') then
        execute format('delete from public.%I where key = $1', tbl) using (op->>'id');
      else
        execute format('delete from public.%I where id = $1', tbl) using (op->>'id');
      end if;
    elsif op->>'o' = 'put' then
      if tbl in ('kt_settings','kt_metadata') then
        execute format('insert into public.%I (key, value, updated_at) values ($1, $2, now())
                        on conflict (key) do update set value = excluded.value, updated_at = now()', tbl)
          using (op->>'id'), (op->'v');
      else
        execute format('insert into public.%I (id, data, updated_at) values ($1, $2, now())
                        on conflict (id) do update set data = excluded.data, updated_at = now()', tbl)
          using (op->>'id'), (op->'d');
      end if;
    else
      raise exception 'unknown op: %', op->>'o';
    end if;
  end loop;
end $$;
