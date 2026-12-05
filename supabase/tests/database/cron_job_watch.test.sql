-- Cron watchdog state (#620, odd/tasks/sentry-observability.md S9, T11):
-- internal.cron_job_watch keeps, per cron job, when cron-watchdog first saw it
-- and the lasting condition it last reported. fn_cron_watch_sync receives the
-- full list of active jobs as the watchdog classified them and returns only
-- what to report or log: a new or changed reason, or the same reason 24 hours
-- after its last report ('report'), and a recovery ('clear', with the previous
-- reason). It adds jobs it has not seen and deletes jobs missing from the list.
-- Two overlapping calls never both report the same job and reason: that race
-- needs two sessions and is not covered here.
-- The table is emptied inside the transaction, which is rolled back.
-- Runs against the local database only: `supabase start`, then `bun run test:db`.
begin;
select plan(39);

delete from internal.cron_job_watch;

-- The rows a call returns, as 'jobname:action:reason' joined by ', ', or ''.
-- Calls as service_role and goes back to the owner.
create function pg_temp.sync(p_jobs jsonb) returns text language plpgsql as $$
declare
  v_out text;
begin
  perform set_config('request.jwt.claims', '{"role": "service_role"}', true);
  execute 'set local role service_role';
  select coalesce(string_agg(s.jobname || ':' || s.action || ':' || coalesce(s.reason, '-'), ', ' order by o), '')
  into v_out
  from public.fn_cron_watch_sync(p_jobs) with ordinality s(jobname, action, reason, o);
  execute 'reset role';
  return v_out;
end $$;

-- The stored row of a job as 'first_seen_at|reported_reason|reported_at', with
-- times as offsets from now(), or '-' when there is no row. Read as the owner.
create function pg_temp.stored(p_jobname text) returns text language sql as $$
  select coalesce((
    select (now() - w.first_seen_at)::text || '|' || coalesce(w.reported_reason, '-') || '|'
      || coalesce((now() - w.reported_at)::text, '-')
    from internal.cron_job_watch w where w.jobname = p_jobname), '-')
$$;

-- The whole table as text, to prove a rejected call wrote nothing.
create function pg_temp.snapshot() returns text language sql as $$
  select coalesce(string_agg(w::text, ';' order by w.jobname), '')
  from internal.cron_job_watch w
$$;

-- Moves a job's stored times back by the given offsets (NULL keeps the value).
create function pg_temp.backdate(p_jobname text, p_first_seen interval, p_reported interval)
returns void language sql as $$
  update internal.cron_job_watch
  set first_seen_at = coalesce(now() - p_first_seen, first_seen_at),
      reported_at = coalesce(now() - p_reported, reported_at)
  where jobname = p_jobname
$$;

-- Structure, RLS and privileges.
select has_table('internal', 'cron_job_watch', 'internal.cron_job_watch exists');
select is(
  (select string_agg(a.attname || ' ' || format_type(a.atttypid, a.atttypmod) || case when a.attnotnull then ' not null' else '' end,
     ', ' order by a.attnum)
   from pg_attribute a
   where a.attrelid = 'internal.cron_job_watch'::regclass and a.attnum > 0 and not a.attisdropped),
  'jobname text not null, first_seen_at timestamp with time zone not null, reported_reason text, reported_at timestamp with time zone',
  'cron_job_watch has jobname, first_seen_at, reported_reason and reported_at');
select col_is_pk('internal', 'cron_job_watch', 'jobname', 'jobname is the primary key');
select ok(
  (select relrowsecurity from pg_class where oid = 'internal.cron_job_watch'::regclass)
    and not exists (select 1 from pg_policy where polrelid = 'internal.cron_job_watch'::regclass),
  'RLS is on and there is no policy');
select is_empty(
  $$select r.role_name, p.priv
    from (values ('anon'), ('authenticated'), ('service_role')) r(role_name)
    cross join (values ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE'), ('REFERENCES'), ('TRIGGER')) p(priv)
    where has_table_privilege(r.role_name, 'internal.cron_job_watch', p.priv)$$,
  'anon, authenticated and service_role hold no privilege on cron_job_watch');
select throws_ok(
  $$insert into internal.cron_job_watch (jobname, reported_reason, reported_at) values ('w_bad', 'http-failed', now())$$,
  '23514', null, 'reported_reason accepts only failed, overdue and unsupported-schedule');
select throws_ok(
  $$insert into internal.cron_job_watch (jobname, reported_reason) values ('w_bad', 'failed')$$,
  '23514', null, 'a reported_reason without reported_at is refused');
select throws_ok(
  $$insert into internal.cron_job_watch (jobname, reported_at) values ('w_bad', now())$$,
  '23514', null, 'a reported_at without reported_reason is refused');

select is(pg_get_function_result('public.fn_cron_watch_sync(jsonb)'::regprocedure),
  'TABLE(jobname text, action text, reason text)',
  'fn_cron_watch_sync returns jobname, action and reason');
select is(
  (select p.prosecdef::text || ':' || p.provolatile::text || ':' || array_to_string(p.proconfig, ',')
   from pg_proc p where p.oid = 'public.fn_cron_watch_sync(jsonb)'::regprocedure),
  'true:v:search_path=pg_catalog, pg_temp',
  'fn_cron_watch_sync is SECURITY DEFINER, VOLATILE, with search_path pg_catalog, pg_temp');
select ok(
  has_function_privilege('service_role', 'public.fn_cron_watch_sync(jsonb)', 'EXECUTE')
    and not has_function_privilege('anon', 'public.fn_cron_watch_sync(jsonb)', 'EXECUTE')
    and not has_function_privilege('authenticated', 'public.fn_cron_watch_sync(jsonb)', 'EXECUTE'),
  'only service_role can execute fn_cron_watch_sync');

set local role anon;
select throws_ok($$select * from public.fn_cron_watch_sync('[]')$$, '42501', null,
  'anon cannot call fn_cron_watch_sync');
reset role;
set local role authenticated;
select throws_ok($$select * from public.fn_cron_watch_sync('[]')$$, '42501', null,
  'authenticated cannot call fn_cron_watch_sync');
reset role;

-- First call: a job with a lasting condition and a healthy one, both new.
select is(pg_temp.sync('[{"jobname": "w_b", "reason": null}, {"jobname": "w_a", "reason": "overdue"}]'),
  'w_a:report:overdue',
  'first call: a new job with a reason is reported; a new healthy job returns nothing');
select is(pg_temp.stored('w_a'), '00:00:00|overdue|00:00:00',
  'first call stores first_seen_at = now(), the reported reason and reported_at = now()');
select is(pg_temp.stored('w_b'), '00:00:00|-|-',
  'a new healthy job is stored with first_seen_at = now() and nothing reported');

-- Same reason again, one hour after the last report.
select pg_temp.backdate('w_a', interval '2 hours', interval '1 hour');
select pg_temp.backdate('w_b', interval '2 hours', null);
select is(pg_temp.sync('[{"jobname": "w_a", "reason": "overdue"}, {"jobname": "w_b", "reason": null}]'),
  '', 'the same reason within 24 hours and a still-healthy job return nothing');
select is(pg_temp.stored('w_a'), '02:00:00|overdue|01:00:00',
  'the same reason leaves first_seen_at and reported_at unchanged');
select is(pg_temp.stored('w_b'), '02:00:00|-|-',
  'a still-healthy job keeps its first_seen_at');

-- Changed reason.
select is(pg_temp.sync('[{"jobname": "w_a", "reason": "failed"}, {"jobname": "w_b", "reason": null}]'),
  'w_a:report:failed', 'a changed reason is reported again');
select is(pg_temp.stored('w_a'), '02:00:00|failed|00:00:00',
  'a changed reason stores the new reason and reported_at = now(), keeping first_seen_at');

-- The 24-hour reminder: 23h59m does not report, exactly 24h does.
select pg_temp.backdate('w_a', null, interval '23 hours 59 minutes');
select is(pg_temp.sync('[{"jobname": "w_a", "reason": "failed"}, {"jobname": "w_b", "reason": null}]'),
  '', 'the same reason 23h59m after the last report returns nothing');
select is(pg_temp.stored('w_a'), '02:00:00|failed|23:59:00', 'and leaves reported_at unchanged');
select pg_temp.backdate('w_a', null, interval '24 hours');
select is(pg_temp.sync('[{"jobname": "w_a", "reason": "failed"}, {"jobname": "w_b", "reason": null}]'),
  'w_a:report:failed', 'the same reason exactly 24 hours after the last report is reported again');
select is(pg_temp.stored('w_a'), '02:00:00|failed|00:00:00', 'and stores reported_at = now()');

-- Recovery, and a job that reports while another recovers, ordered by jobname.
select is(pg_temp.sync('[{"jobname": "w_b", "reason": "unsupported-schedule"}, {"jobname": "w_a", "reason": null}]'),
  'w_a:clear:failed, w_b:report:unsupported-schedule',
  'a recovered job returns clear with its previous reason; rows come ordered by jobname');
select is(pg_temp.stored('w_a'), '02:00:00|-|-',
  'a recovered job has its reported columns cleared and keeps first_seen_at');
select is(pg_temp.sync('[{"jobname": "w_b", "reason": "unsupported-schedule"}, {"jobname": "w_a", "reason": null}]'),
  '', 'a recovered job is cleared once: the next healthy call returns nothing');

-- A job missing from the list (removed or deactivated) is deleted.
select is(pg_temp.sync('[{"jobname": "w_a"}]'), '',
  'a call that drops a job from the list returns nothing for it; a missing reason means healthy');
select is(pg_temp.stored('w_b'), '-', 'a job missing from the list is deleted');
select is(pg_temp.stored('w_a'), '02:00:00|-|-', 'a listed job is kept');

-- Validation: 22023 and nothing written, even for a valid new job listed first.
select pg_temp.backdate('w_a', null, null);
create temporary table snap on commit drop as select pg_temp.snapshot() as before;
create function pg_temp.rejected(p_jobs text) returns text language plpgsql as $$
begin
  perform pg_temp.sync(p_jobs::jsonb);
  return 'accepted';
exception when others then
  reset role;
  return sqlstate || case when pg_temp.snapshot() = (select before from snap) then ' unchanged' else ' changed' end;
end $$;
select is(
  (select string_agg(pg_temp.rejected(j), ', ' order by o)
   from unnest(array[
     'null',
     '{"jobname": "w_new", "reason": null}',
     '[{"jobname": "w_new", "reason": "failed"}, {"reason": "failed"}]',
     '[{"jobname": "w_new", "reason": "failed"}, {"jobname": "", "reason": null}]',
     '[{"jobname": "w_new", "reason": "failed"}, {"jobname": 7, "reason": null}]',
     '[{"jobname": "w_new", "reason": "failed"}, "w_x"]',
     '[{"jobname": "w_new", "reason": "failed"}, {"jobname": "w_new", "reason": null}]',
     '[{"jobname": "w_new", "reason": "failed"}, {"jobname": "w_x", "reason": "http-failed"}]',
     '[{"jobname": "w_new", "reason": "failed"}, {"jobname": "w_x", "reason": 1}]'
   ]) with ordinality u(j, o)),
  '22023 unchanged, 22023 unchanged, 22023 unchanged, 22023 unchanged, 22023 unchanged, '
    || '22023 unchanged, 22023 unchanged, 22023 unchanged, 22023 unchanged',
  'each invalid input raises 22023 and leaves the table unchanged');
select is(pg_temp.stored('w_new'), '-', 'a rejected call stores no row for a valid job listed before the error');

-- The error messages name the problem.
set local role service_role;
select throws_ok($$select * from public.fn_cron_watch_sync('{}')$$, '22023',
  'p_jobs must be a JSON array of {"jobname": text, "reason": text|null}', 'not an array: message');
select throws_ok($$select * from public.fn_cron_watch_sync('[{"reason": null}]')$$, '22023',
  'p_jobs element 1 needs a non-empty string jobname', 'missing jobname: message');
select throws_ok($$select * from public.fn_cron_watch_sync('[{"jobname": "w_x"}, {"jobname": "w_x"}]')$$, '22023',
  'p_jobs lists jobname w_x more than once', 'repeated jobname: message');
select throws_ok($$select * from public.fn_cron_watch_sync('[{"jobname": "w_x", "reason": "late"}]')$$, '22023',
  'p_jobs element 1 (w_x) has reason "late"; expected null, failed, overdue or unsupported-schedule',
  'invalid reason: message');
reset role;

-- An empty list deletes every row.
select is(pg_temp.sync('[]'), '', 'an empty list returns nothing');
select is(pg_temp.snapshot(), '', 'an empty list deletes every row');

select * from finish();
rollback;
