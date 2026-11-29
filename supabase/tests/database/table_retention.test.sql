-- Table retention guard (#450, odd/tasks/table-retention.md S1): every table in
-- public and internal ends its COMMENT ON TABLE with a Retention clause, one of
--   Retention: bounded[: <why>]
--   Retention: purged by <pg_cron job | schema.function>[ <detail>]
--   Retention: kept forever: <reason>
-- A `purged by` names a job in cron.job or, for a purge that runs outside
-- pg_cron (an Edge Function or another function calls it), an existing function.
-- A new table without the clause fails this test (docs/conventions.md,
-- "Design target").
-- Runs against the local database only: `supabase start`, then `bun run test:db`.
begin;
select plan(8);

-- One row per problem: a table without a valid clause, or a `purged by` whose
-- job or function does not exist. Extension members and partitions are not ours.
create function pg_temp.retention_violations()
returns table (table_name text, problem text)
language sql stable as $$
  with own_tables as (
    select n.nspname || '.' || c.relname as table_name,
           substring(obj_description(c.oid, 'pg_class') from '(?:^|\s)Retention: (.*)$') as clause
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname in ('public', 'internal')
      and c.relkind in ('r', 'p')
      and not c.relispartition
      and not exists (
        select 1 from pg_depend d
        where d.classid = 'pg_class'::regclass and d.objid = c.oid and d.deptype = 'e')
  ), classified as (
    select table_name, clause,
           substring(clause from '^purged by ([A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)?)') as purger
    from own_tables
  )
  select table_name, 'no Retention clause'
  from classified
  where clause is null
     or clause !~ '^(bounded(: \S.*)?|purged by [A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+)?( \S.*)?|kept forever: \S.*)$'
  union all
  select table_name, 'purged by unknown ' || purger
  from classified
  where purger is not null
    and not exists (select 1 from cron.job j where j.jobname = purger)
    and not exists (
      select 1 from pg_proc p join pg_namespace pn on pn.oid = p.pronamespace
      where pn.nspname || '.' || p.proname = purger)
  order by 1, 2
$$;

select is_empty(
  $$select table_name || ': ' || problem from pg_temp.retention_violations()$$,
  'every table in public and internal ends its comment with a valid Retention clause');

-- The guard itself: a probe table proves each rule can fail and can pass.
create table public.retention_guard_probe (id integer);

select results_eq(
  $$select problem from pg_temp.retention_violations() where table_name = 'public.retention_guard_probe'$$,
  $$values ('no Retention clause')$$,
  'a table without a comment is reported');

comment on table public.retention_guard_probe is 'Probe. Retention (#450): kept forever as evidence.';
select results_eq(
  $$select problem from pg_temp.retention_violations() where table_name = 'public.retention_guard_probe'$$,
  $$values ('no Retention clause')$$,
  'a comment without the exact "Retention:" prefix is reported');

comment on table public.retention_guard_probe is 'Probe. Retention: kept forever';
select results_eq(
  $$select problem from pg_temp.retention_violations() where table_name = 'public.retention_guard_probe'$$,
  $$values ('no Retention clause')$$,
  'kept forever without a reason is reported');

comment on table public.retention_guard_probe is 'Probe. Retention: purged by no-such-job (hourly).';
select results_eq(
  $$select problem from pg_temp.retention_violations() where table_name = 'public.retention_guard_probe'$$,
  $$values ('purged by unknown no-such-job')$$,
  'a purge naming a job or function that does not exist is reported');

comment on table public.retention_guard_probe is 'Probe. Retention: purged by purge-cron-run-details (7 days).';
select is_empty(
  $$select problem from pg_temp.retention_violations() where table_name = 'public.retention_guard_probe'$$,
  'a purge naming an existing pg_cron job passes');

comment on table public.retention_guard_probe is 'Probe. Retention: purged by public.fn_purge_push_deliveries (called by dispatch-push).';
select is_empty(
  $$select problem from pg_temp.retention_violations() where table_name = 'public.retention_guard_probe'$$,
  'a purge naming an existing function passes');

comment on table public.retention_guard_probe is 'Retention: bounded: one row per user.';
select is_empty(
  $$select problem from pg_temp.retention_violations() where table_name = 'public.retention_guard_probe'$$,
  'bounded, with or without a reason, passes');

select * from finish();
rollback;
