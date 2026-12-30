-- Read-only production schema export for the drift gate (I50).
-- Run with a read-only connection; output is one JSON document:
--   psql "$SUPABASE_DB_URL_READONLY" -At -f tools/gate/schema-export.sql > /tmp/prod-schema.json
--   node tools/gate/check-schema-drift.mjs /tmp/prod-schema.json
-- Contains function/trigger definitions only — no row data, no secrets.
-- Function keys are the FULL identity: proname || '(' ||
-- pg_get_function_identity_arguments(oid) || ')' — overloads never
-- collapse into one name+arity key (FIX-006).
-- The kt-push-hook webhook trigger is excluded because its definition
-- carries an Authorization header secret; it is documented in schema.sql
-- without the secret and checked by name in the baseline instead.
select json_build_object(
  /* الجداول: مجموعة الأسماء بس. من غيرها كان جدول ناقص في المرآة بيعدّي البوابة،
     لأن المقارنة كانت بتغطي الدوال والـRLS والصلاحيات على الجداول اللي الريبو بيسَمّيها. */
  'tables', (
    select coalesce(json_agg(c.relname order by c.relname), '[]'::json)
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r'
  ),
  'functions', (
    select coalesce(json_object_agg(sig, def), '{}'::json)
    from (
      select p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' as sig,
             pg_get_functiondef(p.oid) as def
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public'
    ) f
  ),
  'triggers', (
    select coalesce(json_object_agg(name, def), '{}'::json)
    from (
      select t.tgname || ' on ' || c.relname as name,
             pg_get_triggerdef(t.oid) as def
      from pg_trigger t
      join pg_class c on c.oid = t.tgrelid
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and not t.tgisinternal
        and t.tgname <> 'kt-push-hook'
    ) tr
  ),
  'rls', (
    select coalesce(json_object_agg(c.relname, c.relrowsecurity), '{}'::json)
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r'
  ),
  'policies', (
    select coalesce(json_object_agg(p.polname || ' on ' || c.relname, true), '{}'::json)
    from pg_policy p
    join pg_class c on c.oid = p.polrelid
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
  ),
  /* Grants are read from relacl, not from information_schema.role_table_grants.
     That view only shows rows where the grantor or grantee is a currently enabled role,
     and it omits tables made accessible through a grant to PUBLIC — so a GRANT TO PUBLIC
     simply never appeared in the export and the comparison had nothing to compare.
     In an ACL, grantee 0 IS PUBLIC. */
  'grants', (
    select coalesce(json_object_agg(tbl, roles), '{}'::json)
    from (
      select c.relname as tbl,
             json_agg(distinct x.r order by x.r) as roles
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      cross join lateral (
        select case when a.grantee = 0 then 'public' else lower(coalesce(pg_get_userbyid(a.grantee), 'unknown')) end as r
        from aclexplode(c.relacl) a
      ) x
      where n.nspname = 'public' and c.relkind = 'r'
        and x.r in ('anon', 'authenticated', 'service_role', 'public')
      group by c.relname
    ) g
  ),
  /* Privilege by privilege, not just "this role has something here": a table that
     keeps SELECT but gains TRUNCATE back is invisible to the role list above.
     Keyed "table|role", values uppercase privilege names. */
  /* MAINTAIN does not appear in information_schema at all (PG17 keeps it out of the
     standard view), so it is read directly. A non-empty list here means production
     still hands maintenance rights on a public table to an app role. */
  'maintain', (
    select coalesce(json_agg(c.relname || '|' || r.role order by c.relname, r.role), '[]'::json)
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    cross join (values ('anon'), ('authenticated')) r(role)
    where n.nspname = 'public' and c.relkind in ('r', 'p', 'v', 'm', 'f')
      and has_table_privilege(r.role, c.oid, 'MAINTAIN')
  ),
  /* نفس المصدر ونفس السبب: aclexplode على relacl، وPUBLIC هو grantee = 0 */
  'grants_detail', (
    select coalesce(json_object_agg(k, privs), '{}'::json)
    from (
      select c.relname || '|' || x.r as k,
             json_agg(distinct a.privilege_type order by a.privilege_type) as privs
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      cross join lateral aclexplode(c.relacl) a
      cross join lateral (
        select case when a.grantee = 0 then 'public' else lower(coalesce(pg_get_userbyid(a.grantee), 'unknown')) end as r
      ) x
      where n.nspname = 'public' and c.relkind = 'r'
        and x.r in ('anon', 'authenticated', 'service_role', 'public')
      group by 1
    ) gd
  )

);
