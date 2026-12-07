-- Cron watchdog state (#620, odd/tasks/sentry-observability.md S9, T11; S11,
-- T18, T19): internal.cron_job_watch keeps, per cron job, when cron-watchdog
-- first saw it, the lasting condition it observes now (observed_reason, since
-- observed_since: one occurrence) and when Sentry accepted a report of that
-- occurrence (reported_at). fn_cron_watch_sync receives the full list of active
-- jobs as the watchdog classified them; a changed reason starts a new,
-- undelivered occurrence (#853). It returns only what to report or log: an
-- occurrence not delivered yet, or delivered 24 hours ago or more ('report',
-- with the reason and observed_since), and a recovery ('clear', with the
-- previous reason). It adds jobs it has not seen and deletes jobs missing from
-- the list. Each job carries its pg_cron jobid: a job recreated under the same
-- name has a new jobid and is treated as a new job (#852).
-- A 'report' is not recorded by fn_cron_watch_sync: the watchdog records it
-- with fn_cron_watch_mark_reported after Sentry accepted it (at-least-once),
-- naming the occurrence (reason and observed_since); a mark whose occurrence
-- changed or was cleared updates nothing (compare-and-set, #851), so an
-- unmarked occurrence is returned again on the next call.
-- Two overlapping calls may both report the same occurrence (a duplicate, never
-- a lost report) and never both clear it: that race needs two sessions and is
-- not covered here; the late mark of an overlapping run is (#851).
-- pg_net HTTP failures (#858): each job also carries the newest failure the
-- watchdog saw (http_failure: request_id and created, or null). Sync returns
-- 'report' with reason 'http-failed' for a failure other than the newest one
-- Sentry accepted (http_reported_request_id, http_reported_created) and not
-- older than it; the mark records it, never moving back to an older failure.
-- pg_temp.sync and pg_temp.sync_since add "http_failure": null to an object
-- element without that key, so the lasting cases read as before; a missing
-- key is checked with a direct call.
-- now() is fixed inside the transaction, so the tests move stored times back
-- to tell occurrences apart.
-- The table is emptied inside the transaction, which is rolled back.
-- Runs against the local database only: `supabase start`, then `bun run test:db`.
begin;
select plan(151);

delete from internal.cron_job_watch;

-- The rows a call returns, as 'jobname:action:reason' joined by ', ', or ''.
-- Calls as service_role and goes back to the owner.
create function pg_temp.with_http(p_jobs jsonb) returns jsonb language sql as $$
  select case when jsonb_typeof(p_jobs) = 'array' then (
    select coalesce(jsonb_agg(case when jsonb_typeof(e.value) = 'object' and not e.value ? 'http_failure'
        then e.value || '{"http_failure": null}' else e.value end order by e.o), '[]')
    from jsonb_array_elements(p_jobs) with ordinality e(value, o))
  else p_jobs end
$$;

create function pg_temp.sync(p_jobs jsonb) returns text language plpgsql as $$
declare
  v_out text;
begin
  perform set_config('request.jwt.claims', '{"role": "service_role"}', true);
  execute 'set local role service_role';
  select coalesce(string_agg(s.jobname || ':' || s.action || ':' || coalesce(s.reason, '-'), ', ' order by s.ordinality), '')
  into v_out
  from public.fn_cron_watch_sync(pg_temp.with_http(p_jobs)) with ordinality s;
  execute 'reset role';
  return v_out;
end $$;

-- Like pg_temp.sync, with observed_since as an offset from now() (or '-'):
-- 'jobname:action:reason:observed_since'.
create function pg_temp.sync_since(p_jobs jsonb) returns text language plpgsql as $$
declare
  v_out text;
begin
  perform set_config('request.jwt.claims', '{"role": "service_role"}', true);
  execute 'set local role service_role';
  select coalesce(string_agg(s.jobname || ':' || s.action || ':' || coalesce(s.reason, '-') || ':'
      || coalesce((now() - (to_jsonb(s) ->> 'observed_since')::timestamptz)::text, '-'),
      ', ' order by s.ordinality), '')
  into v_out
  from public.fn_cron_watch_sync(pg_temp.with_http(p_jobs)) with ordinality s;
  execute 'reset role';
  return v_out;
end $$;

-- Like pg_temp.sync_since, plus the http_request_id (or '-'):
-- 'jobname:action:reason:observed_since:http_request_id'.
create function pg_temp.sync_http(p_jobs jsonb) returns text language plpgsql as $$
declare
  v_out text;
begin
  perform set_config('request.jwt.claims', '{"role": "service_role"}', true);
  execute 'set local role service_role';
  select coalesce(string_agg(s.jobname || ':' || s.action || ':' || coalesce(s.reason, '-') || ':'
      || coalesce((now() - (to_jsonb(s) ->> 'observed_since')::timestamptz)::text, '-') || ':'
      || coalesce(to_jsonb(s) ->> 'http_request_id', '-'),
      ', ' order by s.ordinality), '')
  into v_out
  from public.fn_cron_watch_sync(pg_temp.with_http(p_jobs)) with ordinality s;
  execute 'reset role';
  return v_out;
end $$;

-- The number of rows fn_cron_watch_mark_reported updated, or NULL when the
-- function does not exist (so a missing function fails assertions instead of
-- aborting the file). Calls as service_role and goes back to the owner.
create function pg_temp.mark(p_jobs jsonb) returns integer language plpgsql as $$
declare
  v_out integer;
begin
  if to_regprocedure('public.fn_cron_watch_mark_reported(jsonb)') is null then
    return null;
  end if;
  perform set_config('request.jwt.claims', '{"role": "service_role"}', true);
  execute 'set local role service_role';
  execute 'select public.fn_cron_watch_mark_reported($1)' into v_out using p_jobs;
  execute 'reset role';
  return v_out;
end $$;

-- A mark of one job's occurrence: the given reason and observed_since.
create function pg_temp.mark_one(p_jobname text, p_reason text, p_since timestamptz)
returns integer language sql as $$
  select pg_temp.mark(jsonb_build_array(
    jsonb_build_object('jobname', p_jobname, 'reason', p_reason, 'observed_since', p_since)))
$$;

-- The stored observed_since of a job (NULL without a row or occurrence).
create function pg_temp.since(p_jobname text) returns timestamptz language sql as $$
  select (to_jsonb(w) ->> 'observed_since')::timestamptz
  from internal.cron_job_watch w where w.jobname = p_jobname
$$;

-- A mark of the job's stored occurrence, as the watchdog sends it after
-- Sentry accepted the report.
create function pg_temp.mark_current(p_jobname text, p_reason text) returns integer language sql as $$
  select pg_temp.mark_one(p_jobname, p_reason, pg_temp.since(p_jobname))
$$;

-- The stored row of a job as 'first_seen_at|observed_reason|observed_since|reported_at',
-- with times as offsets from now(), or '-' when there is no row. Read as the owner.
create function pg_temp.stored(p_jobname text) returns text language sql as $$
  select coalesce((
    select (now() - (j ->> 'first_seen_at')::timestamptz)::text
      || '|' || coalesce(j ->> 'observed_reason', '-')
      || '|' || coalesce((now() - (j ->> 'observed_since')::timestamptz)::text, '-')
      || '|' || coalesce((now() - (j ->> 'reported_at')::timestamptz)::text, '-')
    from (select to_jsonb(w) as j from internal.cron_job_watch w where w.jobname = p_jobname) r), '-')
$$;

-- The newest delivered HTTP failure of a job as 'request_id|created' (created
-- as an offset from now()), '-|-' when none, or '-' when there is no row.
create function pg_temp.http_stored(p_jobname text) returns text language sql as $$
  select coalesce((
    select coalesce(j ->> 'http_reported_request_id', '-')
      || '|' || coalesce((now() - (j ->> 'http_reported_created')::timestamptz)::text, '-')
    from (select to_jsonb(w) as j from internal.cron_job_watch w where w.jobname = p_jobname) r), '-')
$$;

-- The whole table as text, to prove a rejected call wrote nothing.
create function pg_temp.snapshot() returns text language sql as $$
  select coalesce(string_agg(w::text, ';' order by w.jobname), '')
  from internal.cron_job_watch w
$$;

-- Moves a job's stored times back by the given offsets (NULL keeps the value).
create function pg_temp.backdate(p_jobname text, p_first_seen interval, p_observed interval, p_reported interval)
returns void language plpgsql as $$
begin
  update internal.cron_job_watch
  set first_seen_at = coalesce(now() - p_first_seen, first_seen_at),
      observed_since = coalesce(now() - p_observed, observed_since),
      reported_at = coalesce(now() - p_reported, reported_at)
  where jobname = p_jobname;
end $$;

-- Structure, RLS and privileges.
select has_table('internal', 'cron_job_watch', 'internal.cron_job_watch exists');
select is(
  (select string_agg(a.attname || ' ' || format_type(a.atttypid, a.atttypmod) || case when a.attnotnull then ' not null' else '' end,
     ', ' order by a.attnum)
   from pg_attribute a
   where a.attrelid = 'internal.cron_job_watch'::regclass and a.attnum > 0 and not a.attisdropped),
  'jobname text not null, first_seen_at timestamp with time zone not null, reported_at timestamp with time zone, '
    || 'jobid bigint not null, observed_reason text, observed_since timestamp with time zone, '
    || 'http_reported_request_id bigint, http_reported_created timestamp with time zone',
  'cron_job_watch has jobname, first_seen_at, reported_at, a required jobid, observed_reason, observed_since and the delivered HTTP failure');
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
  $$insert into internal.cron_job_watch (jobname, jobid, observed_reason, observed_since) values ('w_bad', 1, 'http-failed', now())$$,
  '23514', null, 'observed_reason accepts only failed, overdue and unsupported-schedule');
select throws_ok(
  $$insert into internal.cron_job_watch (jobname, jobid, observed_reason) values ('w_bad', 1, 'failed')$$,
  '23514', null, 'an observed_reason without observed_since is refused');
select throws_ok(
  $$insert into internal.cron_job_watch (jobname, jobid, observed_since) values ('w_bad', 1, now())$$,
  '23514', null, 'an observed_since without observed_reason is refused');
select throws_ok(
  $$insert into internal.cron_job_watch (jobname, jobid, reported_at) values ('w_bad', 1, now())$$,
  '23514', null, 'a reported_at without an observed occurrence is refused');
select lives_ok(
  $$insert into internal.cron_job_watch (jobname, jobid, observed_reason, observed_since) values ('w_ok', 1, 'failed', now());
    delete from internal.cron_job_watch where jobname = 'w_ok'$$,
  'an observed occurrence not reported yet is a valid row');
select throws_ok(
  $$insert into internal.cron_job_watch (jobname) values ('w_bad')$$,
  '23502', null, 'a row without jobid is refused');
select throws_ok(
  $$insert into internal.cron_job_watch (jobname, jobid, http_reported_request_id) values ('w_bad', 1, 5)$$,
  '23514', null, 'an http_reported_request_id without http_reported_created is refused');
select throws_ok(
  $$insert into internal.cron_job_watch (jobname, jobid, http_reported_created) values ('w_bad', 1, now())$$,
  '23514', null, 'an http_reported_created without http_reported_request_id is refused');
select lives_ok(
  $$insert into internal.cron_job_watch (jobname, jobid, http_reported_request_id, http_reported_created) values ('w_ok', 1, 5, now());
    delete from internal.cron_job_watch where jobname = 'w_ok'$$,
  'a delivered HTTP failure needs no observed occurrence');

select is(pg_get_function_result('public.fn_cron_watch_sync(jsonb)'::regprocedure),
  'TABLE(jobname text, action text, reason text, observed_since timestamp with time zone, http_request_id bigint)',
  'fn_cron_watch_sync returns jobname, action, reason, observed_since and http_request_id');
select is(
  (select p.prosecdef::text || ':' || p.provolatile::text || ':' || array_to_string(p.proconfig, ',')
   from pg_proc p where p.oid = 'public.fn_cron_watch_sync(jsonb)'::regprocedure),
  'true:v:search_path=pg_catalog, pg_temp',
  'fn_cron_watch_sync is SECURITY DEFINER, VOLATILE, with search_path pg_catalog, pg_temp');
select ok(
  has_function_privilege('service_role', 'public.fn_cron_watch_sync(jsonb)', 'EXECUTE')
    and not has_function_privilege('anon', 'public.fn_cron_watch_sync(jsonb)', 'EXECUTE')
    and not has_function_privilege('authenticated', 'public.fn_cron_watch_sync(jsonb)', 'EXECUTE')
    and not exists (
      select 1 from pg_proc p, aclexplode(p.proacl) a
      where p.oid = 'public.fn_cron_watch_sync(jsonb)'::regprocedure and a.grantee = 0),
  'only service_role can execute fn_cron_watch_sync; PUBLIC holds no EXECUTE');

set local role anon;
select throws_ok($$select * from public.fn_cron_watch_sync('[]')$$, '42501', null,
  'anon cannot call fn_cron_watch_sync');
reset role;
set local role authenticated;
select throws_ok($$select * from public.fn_cron_watch_sync('[]')$$, '42501', null,
  'authenticated cannot call fn_cron_watch_sync');
reset role;

select has_function('public', 'fn_cron_watch_mark_reported', array['jsonb'],
  'fn_cron_watch_mark_reported(jsonb) exists');
select is(
  (select pg_get_function_result(p.oid) || ':' || l.lanname || ':' || p.prosecdef::text || ':'
     || p.provolatile::text || ':' || array_to_string(p.proconfig, ',')
   from pg_proc p join pg_language l on l.oid = p.prolang
   where p.oid = to_regprocedure('public.fn_cron_watch_mark_reported(jsonb)')),
  'integer:plpgsql:true:v:search_path=pg_catalog, pg_temp',
  'fn_cron_watch_mark_reported returns integer, is plpgsql, SECURITY DEFINER, VOLATILE, with search_path pg_catalog, pg_temp');
select ok(
  case when to_regprocedure('public.fn_cron_watch_mark_reported(jsonb)') is null then false
  else has_function_privilege('service_role', 'public.fn_cron_watch_mark_reported(jsonb)', 'EXECUTE')
    and not has_function_privilege('anon', 'public.fn_cron_watch_mark_reported(jsonb)', 'EXECUTE')
    and not has_function_privilege('authenticated', 'public.fn_cron_watch_mark_reported(jsonb)', 'EXECUTE')
    and not exists (
      select 1 from pg_proc p, aclexplode(p.proacl) a
      where p.oid = to_regprocedure('public.fn_cron_watch_mark_reported(jsonb)') and a.grantee = 0)
  end,
  'only service_role can execute fn_cron_watch_mark_reported; PUBLIC holds no EXECUTE');

set local role anon;
select throws_ok($$select public.fn_cron_watch_mark_reported('[]')$$, '42501', null,
  'anon cannot call fn_cron_watch_mark_reported');
reset role;
set local role authenticated;
select throws_ok($$select public.fn_cron_watch_mark_reported('[]')$$, '42501', null,
  'authenticated cannot call fn_cron_watch_mark_reported');
reset role;

-- First call: a job with a lasting condition and a healthy one, both new.
select is(pg_temp.sync('[{"jobname": "w_b", "jobid": 2, "reason": null}, {"jobname": "w_a", "jobid": 1, "reason": "overdue"}]'),
  'w_a:report:overdue',
  'first call: a new job with a reason is reported; a new healthy job returns nothing');
select is(pg_temp.stored('w_a'), '00:00:00|overdue|00:00:00|-',
  'sync records the observed occurrence (reason, observed_since = now()) but not a delivery');
select is(pg_temp.stored('w_b'), '00:00:00|-|-|-',
  'a new healthy job is stored with first_seen_at = now() and nothing observed');

-- At-least-once: an unmarked report is returned again, for the same occurrence.
select pg_temp.backdate('w_a', null, interval '10 minutes', null);
select is(pg_temp.sync_since('[{"jobname": "w_b", "jobid": 2, "reason": null}, {"jobname": "w_a", "jobid": 1, "reason": "overdue"}]'),
  'w_a:report:overdue:00:10:00',
  'a report that was never marked is returned again with the same observed_since');
select is(pg_temp.stored('w_a'), '00:00:00|overdue|00:10:00|-', 'and the occurrence stays undelivered');

-- The watchdog marks what it delivered.
select is(pg_temp.mark_current('w_a', 'overdue'), 1,
  'marking a delivered report of the current occurrence updates one row');
select is(pg_temp.stored('w_a'), '00:00:00|overdue|00:10:00|00:00:00',
  'a mark sets reported_at = now(), keeping first_seen_at and the occurrence');

-- Same reason again, one hour after the last report.
select pg_temp.backdate('w_a', interval '2 hours', interval '2 hours', interval '1 hour');
select pg_temp.backdate('w_b', interval '2 hours', null, null);
select is(pg_temp.sync('[{"jobname": "w_a", "jobid": 1, "reason": "overdue"}, {"jobname": "w_b", "jobid": 2, "reason": null}]'),
  '', 'the same reason within 24 hours of the mark and a still-healthy job return nothing');
select is(pg_temp.stored('w_a'), '02:00:00|overdue|02:00:00|01:00:00',
  'the same reason leaves first_seen_at, the occurrence and reported_at unchanged');
select is(pg_temp.stored('w_b'), '02:00:00|-|-|-',
  'a still-healthy job keeps its first_seen_at');

-- Changed reason: a new occurrence, not delivered yet.
select is(pg_temp.sync_since('[{"jobname": "w_a", "jobid": 1, "reason": "failed"}, {"jobname": "w_b", "jobid": 2, "reason": null}]'),
  'w_a:report:failed:00:00:00', 'a changed reason is reported as a new occurrence (observed_since = now())');
select is(pg_temp.stored('w_a'), '02:00:00|failed|00:00:00|-',
  'a changed reason replaces the occurrence and clears reported_at, keeping first_seen_at');
select is(pg_temp.mark_one('w_a', 'overdue', now() - interval '2 hours'), 0,
  'a mark of the previous occurrence updates nothing');
select is(pg_temp.mark_one('w_a', 'failed', now() - interval '2 hours'), 0,
  'a mark with the current reason but another observed_since updates nothing');
select is(pg_temp.stored('w_a'), '02:00:00|failed|00:00:00|-', 'and the occurrence stays undelivered');
select is(pg_temp.mark_current('w_a', 'failed'), 1, 'the new occurrence is marked');
select is(pg_temp.stored('w_a'), '02:00:00|failed|00:00:00|00:00:00',
  'the mark sets reported_at = now()');
select is(pg_temp.sync('[{"jobname": "w_a", "jobid": 1, "reason": "failed"}, {"jobname": "w_b", "jobid": 2, "reason": null}]'),
  '', 'after the mark, the same reason returns nothing');

-- The 24-hour reminder, measured from the marked reported_at: 23h59m does not
-- report, exactly 24h and 25h do, for the same occurrence.
select pg_temp.backdate('w_a', null, null, interval '23 hours 59 minutes');
select is(pg_temp.sync('[{"jobname": "w_a", "jobid": 1, "reason": "failed"}, {"jobname": "w_b", "jobid": 2, "reason": null}]'),
  '', 'the same reason 23h59m after the marked report returns nothing');
select is(pg_temp.stored('w_a'), '02:00:00|failed|00:00:00|23:59:00', 'and leaves reported_at unchanged');
select pg_temp.backdate('w_a', null, null, interval '24 hours');
select is(pg_temp.sync_since('[{"jobname": "w_a", "jobid": 1, "reason": "failed"}, {"jobname": "w_b", "jobid": 2, "reason": null}]'),
  'w_a:report:failed:00:00:00', 'the same reason exactly 24 hours after the marked report is reported again, same occurrence');
select is(pg_temp.stored('w_a'), '02:00:00|failed|00:00:00|1 day', 'and leaves reported_at unchanged');
select pg_temp.backdate('w_a', null, null, interval '25 hours');
select is(pg_temp.sync('[{"jobname": "w_a", "jobid": 1, "reason": "failed"}, {"jobname": "w_b", "jobid": 2, "reason": null}]'),
  'w_a:report:failed', 'until it is marked, the reminder is returned again (25 hours after the mark)');
select is(pg_temp.mark_current('w_a', 'failed'), 1, 'the reminder is marked');
select is(pg_temp.stored('w_a'), '02:00:00|failed|00:00:00|00:00:00', 'and the mark restarts the 24 hours');

-- Marks on jobs without a row are ignored and not counted.
select is(pg_temp.mark(jsonb_build_array(
    jsonb_build_object('jobname', 'w_zz', 'reason', 'overdue', 'observed_since', now()),
    jsonb_build_object('jobname', 'w_a', 'reason', 'failed', 'observed_since', pg_temp.since('w_a')))), 1,
  'a mark counts only the rows it updated');
select is(pg_temp.stored('w_zz'), '-', 'a mark on a jobname with no row inserts nothing');
select is(pg_temp.mark('[]'), 0, 'an empty mark returns 0');
select is(pg_temp.stored('w_a'), '02:00:00|failed|00:00:00|00:00:00', 'an empty mark changes nothing');

-- Recovery, and a job that reports while another recovers, ordered by jobname.
select is(pg_temp.sync_since('[{"jobname": "w_b", "jobid": 2, "reason": "unsupported-schedule"}, {"jobname": "w_a", "jobid": 1, "reason": null}]'),
  'w_a:clear:failed:-, w_b:report:unsupported-schedule:00:00:00',
  'a recovered job returns clear with its previous reason and no observed_since; rows come ordered by jobname');
select is(pg_temp.stored('w_a'), '02:00:00|-|-|-',
  'a recovered job has its occurrence and reported_at cleared at once and keeps first_seen_at');
select is(pg_temp.sync('[{"jobname": "w_b", "jobid": 2, "reason": "unsupported-schedule"}, {"jobname": "w_a", "jobid": 1, "reason": null}]'),
  'w_b:report:unsupported-schedule',
  'a recovered job is cleared once; the unmarked report of the other job comes again');
select is(pg_temp.mark_current('w_b', 'unsupported-schedule'), 1, 'the other job is marked');
select is(pg_temp.sync('[{"jobname": "w_b", "jobid": 2, "reason": "unsupported-schedule"}, {"jobname": "w_a", "jobid": 1, "reason": null}]'),
  '', 'after the mark nothing is returned');

-- A job missing from the list (removed or deactivated) is deleted.
select is(pg_temp.sync('[{"jobname": "w_a", "jobid": 1}]'), '',
  'a call that drops a job from the list returns nothing for it; a missing reason means healthy');
select is(pg_temp.stored('w_b'), '-', 'a job missing from the list is deleted');
select is(pg_temp.stored('w_a'), '02:00:00|-|-|-', 'a listed job is kept');

-- #853: failed is delivered, then overdue is observed but Sentry rejects its
-- report (no mark), then failed comes back within 24 hours. The relapse is a
-- new occurrence and is reported, with a newer observed_since.
select is(pg_temp.sync_since('[{"jobname": "w_a", "jobid": 1, "reason": null}, {"jobname": "w_c", "jobid": 3, "reason": "failed"}]'),
  'w_c:report:failed:00:00:00', '#853: failed is reported');
select pg_temp.backdate('w_c', null, interval '3 hours', null);
select is(pg_temp.mark_current('w_c', 'failed'), 1, '#853: Sentry accepted failed and the watchdog marked it');
select is(pg_temp.sync_since('[{"jobname": "w_a", "jobid": 1, "reason": null}, {"jobname": "w_c", "jobid": 3, "reason": "overdue"}]'),
  'w_c:report:overdue:00:00:00', '#853: overdue is reported as a new occurrence');
select is(pg_temp.stored('w_c'), '00:00:00|overdue|00:00:00|-', '#853: the overdue occurrence is undelivered');
select pg_temp.backdate('w_c', null, interval '1 hour', null);
select is(pg_temp.sync_since('[{"jobname": "w_a", "jobid": 1, "reason": null}, {"jobname": "w_c", "jobid": 3, "reason": "failed"}]'),
  'w_c:report:failed:00:00:00',
  '#853: with the overdue report never marked, failed again within 24 hours is reported with a newer observed_since');
select is(pg_temp.stored('w_c'), '00:00:00|failed|00:00:00|-', '#853: the relapse is a new undelivered occurrence');

-- #851: run A syncs and gets a report, run B syncs with the job healthy and
-- clears it, then run A marks its report late. The late mark changes nothing,
-- so a relapse within 24 hours is reported.
select is(pg_temp.sync_since('[{"jobname": "w_a", "jobid": 1, "reason": null}, {"jobname": "w_d", "jobid": 4, "reason": "failed"}]'),
  'w_d:report:failed:00:00:00', '#851: run A gets a report of failed');
select pg_temp.backdate('w_d', null, interval '1 hour', null);
create temporary table run_a on commit drop as select pg_temp.since('w_d') as since;
select is(pg_temp.sync('[{"jobname": "w_a", "jobid": 1, "reason": null}, {"jobname": "w_d", "jobid": 4, "reason": null}]'),
  'w_d:clear:failed', '#851: run B clears the recovered job');
select is(pg_temp.mark_one('w_d', 'failed', (select since from run_a)), 0,
  '#851: the late mark of run A updates nothing');
select is(pg_temp.stored('w_d'), '00:00:00|-|-|-', '#851: reported_at stays null after the late mark');
select is(pg_temp.sync_since('[{"jobname": "w_a", "jobid": 1, "reason": null}, {"jobname": "w_d", "jobid": 4, "reason": "failed"}]'),
  'w_d:report:failed:00:00:00', '#851: a relapse within 24 hours is reported');
select is(pg_temp.mark_one('w_d', 'failed', (select since from run_a)), 0,
  '#851: a late mark of the earlier occurrence does not mark the relapse');
select is(pg_temp.stored('w_d'), '00:00:00|failed|00:00:00|-', '#851: the relapse stays undelivered');
select is(pg_temp.mark_current('w_d', 'failed'), 1, '#851: the mark of the relapse updates its row');
select is(pg_temp.sync('[{"jobname": "w_a", "jobid": 1, "reason": null}, {"jobname": "w_d", "jobid": 4, "reason": "failed"}]'),
  '', '#851: after that mark the next sync returns nothing');

-- Validation: 22023 and nothing written, even for a valid new job listed first.
-- w_a gets an undelivered occurrence, so a mark of it would show as a write.
select is(pg_temp.sync('[{"jobname": "w_a", "jobid": 1, "reason": "failed"}]'),
  'w_a:report:failed', 'w_a observes failed (and w_c, w_d leave the list)');
select pg_temp.backdate('w_a', null, interval '5 minutes', null);
create temporary table snap on commit drop as select pg_temp.snapshot() as before;
create function pg_temp.rejected(p_jobs text) returns text language plpgsql as $$
begin
  perform pg_temp.sync(p_jobs::jsonb);
  return 'accepted';
exception when others then
  reset role;
  return sqlstate || case when pg_temp.snapshot() = (select before from snap) then ' unchanged' else ' changed' end;
end $$;
-- Like pg_temp.rejected, without adding a missing http_failure key.
create function pg_temp.rejected_raw(p_jobs text) returns text language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '{"role": "service_role"}', true);
  set local role service_role;
  perform public.fn_cron_watch_sync(p_jobs::jsonb);
  reset role;
  return 'accepted';
exception when others then
  reset role;
  return sqlstate || case when pg_temp.snapshot() = (select before from snap) then ' unchanged' else ' changed' end;
end $$;
select is(
  (select string_agg(pg_temp.rejected(j), ', ' order by o)
   from unnest(array[
     'null',
     '{"jobname": "w_new", "jobid": 3, "reason": null}',
     '[{"jobname": "w_new", "jobid": 3, "reason": "failed"}, {"jobid": 4, "reason": "failed"}]',
     '[{"jobname": "w_new", "jobid": 3, "reason": "failed"}, {"jobname": "", "jobid": 4, "reason": null}]',
     '[{"jobname": "w_new", "jobid": 3, "reason": "failed"}, {"jobname": 7, "jobid": 4, "reason": null}]',
     '[{"jobname": "w_new", "jobid": 3, "reason": "failed"}, "w_x"]',
     '[{"jobname": "w_new", "jobid": 3, "reason": "failed"}, {"jobname": "w_new", "jobid": 3, "reason": null}]',
     '[{"jobname": "w_new", "jobid": 3, "reason": "failed"}, {"jobname": "w_x", "jobid": 4, "reason": "http-failed"}]',
     '[{"jobname": "w_new", "jobid": 3, "reason": "failed"}, {"jobname": "w_x", "jobid": 4, "reason": 1}]',
     '[{"jobname": "w_new", "jobid": 3, "reason": "failed"}, {"jobname": "w_x", "reason": null}]',
     '[{"jobname": "w_new", "jobid": 3, "reason": "failed"}, {"jobname": "w_x", "jobid": null, "reason": null}]',
     '[{"jobname": "w_new", "jobid": 3, "reason": "failed"}, {"jobname": "w_x", "jobid": "4", "reason": null}]',
     '[{"jobname": "w_new", "jobid": 3, "reason": "failed"}, {"jobname": "w_x", "jobid": 0, "reason": null}]',
     '[{"jobname": "w_new", "jobid": 3, "reason": "failed"}, {"jobname": "w_x", "jobid": -4, "reason": null}]',
     '[{"jobname": "w_new", "jobid": 3, "reason": "failed"}, {"jobname": "w_x", "jobid": 1.5, "reason": null}]',
     '[{"jobname": "w_new", "jobid": 3, "reason": "failed"}, {"jobname": "w_x", "jobid": 9223372036854775808, "reason": null}]',
     '[{"jobname": "w_new", "jobid": 3, "reason": "failed"}, {"jobname": "w_x", "jobid": true, "reason": null}]',
     '[{"jobname": "w_new", "jobid": 3, "reason": "failed"}, {"jobname": "w_x", "jobid": 4, "reason": null, "http_failure": "x"}]',
     '[{"jobname": "w_new", "jobid": 3, "reason": "failed"}, {"jobname": "w_x", "jobid": 4, "reason": null, "http_failure": 5}]',
     '[{"jobname": "w_new", "jobid": 3, "reason": "failed"}, {"jobname": "w_x", "jobid": 4, "reason": null, "http_failure": []}]',
     '[{"jobname": "w_new", "jobid": 3, "reason": "failed"}, {"jobname": "w_x", "jobid": 4, "reason": null, "http_failure": {}}]',
     '[{"jobname": "w_new", "jobid": 3, "reason": "failed"}, {"jobname": "w_x", "jobid": 4, "reason": null, "http_failure": {"created": "2026-12-06T00:00:00Z"}}]',
     '[{"jobname": "w_new", "jobid": 3, "reason": "failed"}, {"jobname": "w_x", "jobid": 4, "reason": null, "http_failure": {"request_id": "7", "created": "2026-12-06T00:00:00Z"}}]',
     '[{"jobname": "w_new", "jobid": 3, "reason": "failed"}, {"jobname": "w_x", "jobid": 4, "reason": null, "http_failure": {"request_id": 0, "created": "2026-12-06T00:00:00Z"}}]',
     '[{"jobname": "w_new", "jobid": 3, "reason": "failed"}, {"jobname": "w_x", "jobid": 4, "reason": null, "http_failure": {"request_id": -7, "created": "2026-12-06T00:00:00Z"}}]',
     '[{"jobname": "w_new", "jobid": 3, "reason": "failed"}, {"jobname": "w_x", "jobid": 4, "reason": null, "http_failure": {"request_id": 7.5, "created": "2026-12-06T00:00:00Z"}}]',
     '[{"jobname": "w_new", "jobid": 3, "reason": "failed"}, {"jobname": "w_x", "jobid": 4, "reason": null, "http_failure": {"request_id": 9223372036854775808, "created": "2026-12-06T00:00:00Z"}}]',
     '[{"jobname": "w_new", "jobid": 3, "reason": "failed"}, {"jobname": "w_x", "jobid": 4, "reason": null, "http_failure": {"request_id": 7}}]',
     '[{"jobname": "w_new", "jobid": 3, "reason": "failed"}, {"jobname": "w_x", "jobid": 4, "reason": null, "http_failure": {"request_id": 7, "created": null}}]',
     '[{"jobname": "w_new", "jobid": 3, "reason": "failed"}, {"jobname": "w_x", "jobid": 4, "reason": null, "http_failure": {"request_id": 7, "created": 1700000000}}]',
     '[{"jobname": "w_new", "jobid": 3, "reason": "failed"}, {"jobname": "w_x", "jobid": 4, "reason": null, "http_failure": {"request_id": 7, "created": "soon"}}]',
     '[{"jobname": "w_new", "jobid": 3, "reason": "failed"}, {"jobname": "w_x", "jobid": 4, "reason": null, "http_failure": {"request_id": 7, "created": "2026-13-45T00:00:00Z"}}]'
   ]) with ordinality u(j, o)),
  '22023 unchanged, 22023 unchanged, 22023 unchanged, 22023 unchanged, 22023 unchanged, '
    || '22023 unchanged, 22023 unchanged, 22023 unchanged, 22023 unchanged, 22023 unchanged, '
    || '22023 unchanged, 22023 unchanged, 22023 unchanged, 22023 unchanged, 22023 unchanged, 22023 unchanged, '
    || '22023 unchanged, 22023 unchanged, 22023 unchanged, 22023 unchanged, 22023 unchanged, 22023 unchanged, '
    || '22023 unchanged, 22023 unchanged, 22023 unchanged, 22023 unchanged, 22023 unchanged, 22023 unchanged, '
    || '22023 unchanged, 22023 unchanged, 22023 unchanged, 22023 unchanged',
  'each invalid input raises 22023 and leaves the table unchanged');
select is(
  (select pg_temp.rejected_raw('[{"jobname": "w_new", "jobid": 3, "reason": "failed"}]')),
  '22023 unchanged', 'an element without the http_failure key raises 22023 and leaves the table unchanged');
select is(pg_temp.stored('w_new'), '-', 'a rejected call stores no row for a valid job listed before the error');

-- The error messages name the problem.
set local role service_role;
select throws_ok($$select * from public.fn_cron_watch_sync('{}')$$, '22023',
  'p_jobs must be a JSON array of {"jobname": text, "jobid": integer, "reason": text|null, "http_failure": object|null}', 'not an array: message');
select throws_ok($$select * from public.fn_cron_watch_sync('[{"reason": null}]')$$, '22023',
  'p_jobs element 1 needs a non-empty string jobname', 'missing jobname: message');
select throws_ok($$select * from public.fn_cron_watch_sync('[{"jobname": "w_x", "jobid": 4, "http_failure": null}, {"jobname": "w_x", "jobid": 4, "http_failure": null}]')$$, '22023',
  'p_jobs lists jobname w_x more than once', 'repeated jobname: message');
select throws_ok($$select * from public.fn_cron_watch_sync('[{"jobname": "w_x", "jobid": 4, "reason": "late"}]')$$, '22023',
  'p_jobs element 1 (w_x) has reason "late"; expected null, failed, overdue or unsupported-schedule',
  'invalid reason: message');
select throws_ok($$select * from public.fn_cron_watch_sync('[{"jobname": "w_x"}]')$$, '22023',
  'p_jobs element 1 (w_x) has jobid <NULL>; expected a positive integer',
  'missing jobid: message');
select throws_ok($$select * from public.fn_cron_watch_sync('[{"jobname": "w_x", "jobid": 1.5}]')$$, '22023',
  'p_jobs element 1 (w_x) has jobid 1.5; expected a positive integer',
  'fractional jobid: message');
select throws_ok($$select * from public.fn_cron_watch_sync('[{"jobname": "w_x", "jobid": 4, "reason": null}]')$$, '22023',
  'p_jobs element 1 (w_x) has http_failure <NULL>; expected null or {"request_id": positive integer, "created": timestamp string}',
  'missing http_failure: message');
select throws_ok($$select * from public.fn_cron_watch_sync('[{"jobname": "w_x", "jobid": 4, "reason": null, "http_failure": {"request_id": 7, "created": "soon"}}]')$$, '22023',
  'p_jobs element 1 (w_x) has http_failure {"created": "soon", "request_id": 7}; expected null or {"request_id": positive integer, "created": timestamp string}',
  'http_failure with a created that is not a timestamp: message');
reset role;

-- fn_cron_watch_mark_reported validation: 22023 and nothing written, even for
-- the current occurrence of w_a listed first (it is undelivered, so a write
-- shows). SINCE stands for w_a's observed_since.
create function pg_temp.rejected_mark(p_jobs text) returns text language plpgsql as $$
begin
  perform pg_temp.mark(replace(p_jobs, 'SINCE', to_jsonb(pg_temp.since('w_a')) #>> '{}')::jsonb);
  return 'accepted';
exception when others then
  reset role;
  return sqlstate || case when pg_temp.snapshot() = (select before from snap) then ' unchanged' else ' changed' end;
end $$;
select is(pg_temp.rejected_mark('[]'), 'accepted', 'an empty mark is valid input');
select is(
  (select string_agg(pg_temp.rejected_mark(j), ', ' order by o)
   from unnest(array[
     'null',
     '{"jobname": "w_a", "reason": "failed", "observed_since": "SINCE"}',
     '[{"jobname": "w_a", "reason": "failed", "observed_since": "SINCE"}, {"reason": "failed", "observed_since": "SINCE"}]',
     '[{"jobname": "w_a", "reason": "failed", "observed_since": "SINCE"}, {"jobname": "", "reason": "failed", "observed_since": "SINCE"}]',
     '[{"jobname": "w_a", "reason": "failed", "observed_since": "SINCE"}, {"jobname": 7, "reason": "failed", "observed_since": "SINCE"}]',
     '[{"jobname": "w_a", "reason": "failed", "observed_since": "SINCE"}, "w_x"]',
     '[{"jobname": "w_a", "reason": "failed", "observed_since": "SINCE"}, {"jobname": "w_x", "observed_since": "SINCE"}]',
     '[{"jobname": "w_a", "reason": "failed", "observed_since": "SINCE"}, {"jobname": "w_x", "reason": null, "observed_since": "SINCE"}]',
     '[{"jobname": "w_a", "reason": "failed", "observed_since": "SINCE"}, {"jobname": "w_x", "reason": "http-failed", "observed_since": "SINCE"}]',
     '[{"jobname": "w_a", "reason": "failed", "observed_since": "SINCE"}, {"jobname": "w_x", "reason": 1, "observed_since": "SINCE"}]',
     '[{"jobname": "w_a", "reason": "failed", "observed_since": "SINCE"}, {"jobname": "w_x", "reason": "failed"}]',
     '[{"jobname": "w_a", "reason": "failed", "observed_since": "SINCE"}, {"jobname": "w_x", "reason": "failed", "observed_since": null}]',
     '[{"jobname": "w_a", "reason": "failed", "observed_since": "SINCE"}, {"jobname": "w_x", "reason": "failed", "observed_since": 1700000000}]',
     '[{"jobname": "w_a", "reason": "failed", "observed_since": "SINCE"}, {"jobname": "w_x", "reason": "failed", "observed_since": "soon"}]',
     '[{"jobname": "w_a", "reason": "failed", "observed_since": "SINCE"}, {"jobname": "w_x", "reason": "failed", "observed_since": "2026-13-45T00:00:00Z"}]',
     '[{"jobname": "w_a", "reason": "failed", "observed_since": "SINCE"}, {"jobname": "w_x", "reason": "failed", "observed_since": ""}]',
     '[{"jobname": "w_a", "reason": "failed", "observed_since": "SINCE"}, {"jobname": "w_a", "reason": "overdue", "observed_since": "SINCE"}]',
     '[{"jobname": "w_a", "reason": "failed", "observed_since": "SINCE"}, {"jobname": "w_x", "reason": "http-failed", "observed_since": "SINCE", "http_request_id": null}]',
     '[{"jobname": "w_a", "reason": "failed", "observed_since": "SINCE"}, {"jobname": "w_x", "reason": "http-failed", "observed_since": "SINCE", "http_request_id": "7"}]',
     '[{"jobname": "w_a", "reason": "failed", "observed_since": "SINCE"}, {"jobname": "w_x", "reason": "http-failed", "observed_since": "SINCE", "http_request_id": 0}]',
     '[{"jobname": "w_a", "reason": "failed", "observed_since": "SINCE"}, {"jobname": "w_x", "reason": "http-failed", "observed_since": "SINCE", "http_request_id": 7.5}]',
     '[{"jobname": "w_a", "reason": "failed", "observed_since": "SINCE"}, {"jobname": "w_x", "reason": "http-failed", "observed_since": "SINCE", "http_request_id": 9223372036854775808}]',
     '[{"jobname": "w_a", "reason": "failed", "observed_since": "SINCE"}, {"jobname": "w_x", "reason": "http-failed", "observed_since": 1700000000, "http_request_id": 7}]',
     '[{"jobname": "w_a", "reason": "failed", "observed_since": "SINCE"}, {"jobname": "w_x", "reason": "http-failed", "observed_since": "soon", "http_request_id": 7}]',
     '[{"jobname": "w_a", "reason": "failed", "observed_since": "SINCE"}, {"jobname": "w_x", "reason": "http-failed", "observed_since": "SINCE", "http_request_id": 7}, {"jobname": "w_x", "reason": "http-failed", "observed_since": "SINCE", "http_request_id": 8}]'
   ]) with ordinality u(j, o)),
  '22023 unchanged, 22023 unchanged, 22023 unchanged, 22023 unchanged, 22023 unchanged, 22023 unchanged, '
    || '22023 unchanged, 22023 unchanged, 22023 unchanged, 22023 unchanged, 22023 unchanged, 22023 unchanged, '
    || '22023 unchanged, 22023 unchanged, 22023 unchanged, 22023 unchanged, 22023 unchanged, '
    || '22023 unchanged, 22023 unchanged, 22023 unchanged, 22023 unchanged, 22023 unchanged, 22023 unchanged, '
    || '22023 unchanged, 22023 unchanged',
  'each invalid mark raises 22023 and leaves the table unchanged');
select is(pg_temp.stored('w_a'), '02:00:00|failed|00:05:00|-',
  'a rejected mark leaves the current occurrence of a job listed before the error undelivered');

set local role service_role;
select throws_ok($$select public.fn_cron_watch_mark_reported('{}')$$, '22023',
  'p_jobs must be a JSON array of {"jobname": text, "reason": text, "observed_since": timestamptz}', 'mark, not an array: message');
select throws_ok($$select public.fn_cron_watch_mark_reported('[{"reason": "failed"}]')$$, '22023',
  'p_jobs element 1 needs a non-empty string jobname', 'mark, missing jobname: message');
select throws_ok($$select public.fn_cron_watch_mark_reported('[{"jobname": "w_x"}]')$$, '22023',
  'p_jobs element 1 (w_x) has reason <NULL>; expected failed, overdue, unsupported-schedule or http-failed',
  'mark, missing reason: message');
select throws_ok($$select public.fn_cron_watch_mark_reported('[{"jobname": "w_x", "reason": null}]')$$, '22023',
  'p_jobs element 1 (w_x) has reason null; expected failed, overdue, unsupported-schedule or http-failed',
  'mark, null reason: message');
select throws_ok($$select public.fn_cron_watch_mark_reported('[{"jobname": "w_x", "reason": "late"}]')$$, '22023',
  'p_jobs element 1 (w_x) has reason "late"; expected failed, overdue, unsupported-schedule or http-failed',
  'mark, invalid reason: message');
select throws_ok($$select public.fn_cron_watch_mark_reported('[{"jobname": "w_x", "reason": "http-failed", "observed_since": "2026-12-06T00:00:00Z"}]')$$, '22023',
  'p_jobs element 1 (w_x) has http_request_id <NULL>; expected a positive integer',
  'mark, http-failed without http_request_id: message');
select throws_ok($$select public.fn_cron_watch_mark_reported('[{"jobname": "w_x", "reason": "http-failed", "observed_since": 5, "http_request_id": 7}]')$$, '22023',
  'p_jobs element 1 (w_x) has observed_since 5; expected a timestamp string',
  'mark, http-failed with a numeric observed_since: message');
select throws_ok($$select public.fn_cron_watch_mark_reported('[{"jobname": "w_x", "reason": "failed"}]')$$, '22023',
  'p_jobs element 1 (w_x) has observed_since <NULL>; expected a timestamp string',
  'mark, missing observed_since: message');
select throws_ok($$select public.fn_cron_watch_mark_reported('[{"jobname": "w_x", "reason": "failed", "observed_since": 5}]')$$, '22023',
  'p_jobs element 1 (w_x) has observed_since 5; expected a timestamp string',
  'mark, numeric observed_since: message');
select throws_ok($$select public.fn_cron_watch_mark_reported('[{"jobname": "w_x", "reason": "failed", "observed_since": "soon"}]')$$, '22023',
  'p_jobs element 1 (w_x) has observed_since "soon"; expected a timestamp string',
  'mark, observed_since that is not a timestamp: message');
select throws_ok(
  $$select public.fn_cron_watch_mark_reported('[{"jobname": "w_x", "reason": "failed", "observed_since": "2026-12-06T00:00:00Z"}, {"jobname": "w_x", "reason": "failed", "observed_since": "2026-12-06T00:00:00Z"}]')$$,
  '22023', 'p_jobs lists jobname w_x more than once', 'mark, repeated jobname: message');
reset role;

-- A mark whose observed_since is the same instant written in another offset
-- still matches: it is compared as a timestamptz, not as text.
select is(pg_temp.mark(jsonb_build_array(jsonb_build_object('jobname', 'w_a', 'reason', 'failed',
    'observed_since', to_char(pg_temp.since('w_a') at time zone interval '-06:00', 'YYYY-MM-DD"T"HH24:MI:SS.US') || '-06:00'))), 1,
  'a mark with the same observed_since written in another UTC offset matches');
select is(pg_temp.stored('w_a'), '02:00:00|failed|00:05:00|00:00:00', 'and sets reported_at');

-- A job unscheduled and scheduled again under the same name gets a new pg_cron
-- jobid and no run history (#852): sync treats it as a new job, with a fresh
-- first_seen_at and no occurrence, and returns no 'clear' for it.
select is(pg_temp.sync('[{"jobname": "w_r", "jobid": 11, "reason": "failed"}]'),
  'w_r:report:failed', 'a job with jobid 11 and a reason is reported');
select is(pg_temp.mark_current('w_r', 'failed'), 1, 'and marked');
select is((select jobid from internal.cron_job_watch where jobname = 'w_r'), 11::bigint,
  'sync stores the jobid of a new job');
select pg_temp.backdate('w_r', interval '3 days', interval '2 hours', interval '1 hour');
select is(pg_temp.stored('w_r'), '3 days|failed|02:00:00|01:00:00',
  'the job was first seen 3 days ago, failing for 2 hours, reported 1 hour ago');
select is(pg_temp.sync('[{"jobname": "w_r", "jobid": 12, "reason": null}]'),
  '', 'the same name with a new jobid and no reason returns nothing: no clear for a recreated job');
select is(pg_temp.stored('w_r'), '00:00:00|-|-|-',
  'a changed jobid restarts first_seen_at at now() and clears the occurrence and reported_at');
select is((select jobid from internal.cron_job_watch where jobname = 'w_r'), 12::bigint,
  'a changed jobid is stored');

select is(pg_temp.sync('[{"jobname": "w_r", "jobid": 12, "reason": "failed"}]'),
  'w_r:report:failed', 'the recreated job fails and is reported');
select is(pg_temp.mark_current('w_r', 'failed'), 1, 'and marked');
select pg_temp.backdate('w_r', interval '3 days', interval '2 hours', interval '1 hour');
select is(pg_temp.sync('[{"jobname": "w_r", "jobid": 13, "reason": "failed"}]'),
  'w_r:report:failed', 'a recreated job with a reason is reported, even with the same reason delivered 1 hour ago');
select is(pg_temp.stored('w_r'), '00:00:00|failed|00:00:00|-',
  'and its state is restarted before the report: a new undelivered occurrence');

select is(pg_temp.mark_current('w_r', 'failed'), 1, 'that occurrence is marked');
select pg_temp.backdate('w_r', interval '2 hours', null, null);
select is(pg_temp.sync('[{"jobname": "w_r", "jobid": 13, "reason": "failed"}]'),
  '', 'the same jobid again returns nothing');
select is(pg_temp.stored('w_r'), '02:00:00|failed|00:00:00|00:00:00', 'the same jobid keeps first_seen_at');

-- pg_net HTTP failures (#858). Job w_h (jobid 21). A failure is named by its
-- request id and created time: pg_net reissues request ids after an unclean
-- restart. pg_temp.hf builds the http_failure of request p_id created p_ago ago.
create function pg_temp.hf(p_id bigint, p_ago interval) returns jsonb language sql as $$
  select jsonb_build_object('request_id', p_id, 'created', now() - p_ago)
$$;
create function pg_temp.sync_h(p_reason text, p_http jsonb, p_jobid integer default 21) returns text language sql as $$
  select pg_temp.sync_http(jsonb_build_array(jsonb_build_object(
    'jobname', 'w_h', 'jobid', p_jobid, 'reason', p_reason, 'http_failure', p_http)))
$$;
-- A mark of an HTTP failure, as the watchdog sends it after Sentry accepted it.
create function pg_temp.mark_h(p_id bigint, p_ago interval) returns integer language sql as $$
  select pg_temp.mark(jsonb_build_array(jsonb_build_object('jobname', 'w_h', 'reason', 'http-failed',
    'observed_since', now() - p_ago, 'http_request_id', p_id)))
$$;

select is(pg_temp.sync_h(null, pg_temp.hf(100, interval '10 minutes')),
  'w_h:report:http-failed:00:10:00:100',
  '#858: a new HTTP failure is reported with its created time as observed_since and its request id');
select is(pg_temp.http_stored('w_h'), '-|-', '#858: sync does not record the HTTP failure as delivered');
select is(pg_temp.sync_h(null, pg_temp.hf(100, interval '10 minutes')),
  'w_h:report:http-failed:00:10:00:100', '#858: until it is marked, the same failure is reported again');
select is(pg_temp.mark_h(100, interval '10 minutes'), 1, '#858: the delivered failure is marked');
select is(pg_temp.http_stored('w_h'), '100|00:10:00', '#858: the mark stores its request id and created time');
select is(pg_temp.stored('w_h'), '00:00:00|-|-|-', '#858: the HTTP mark leaves the lasting state alone');
select is(pg_temp.sync_h(null, pg_temp.hf(100, interval '10 minutes')), '',
  '#858: the same failure after its mark returns nothing');
select is(pg_temp.sync_h(null, null), '', '#858: no failure returns nothing');
select is(pg_temp.http_stored('w_h'), '100|00:10:00', '#858: and keeps the delivered failure');
select is(pg_temp.mark_h(100, interval '10 minutes'), 0, '#858: marking the same failure again updates nothing');

select is(pg_temp.sync_h(null, pg_temp.hf(101, interval '5 minutes')),
  'w_h:report:http-failed:00:05:00:101', '#858: a new request id is a new failure');
select is(pg_temp.mark_h(101, interval '5 minutes'), 1, '#858: and is marked');
select is(pg_temp.sync_h(null, pg_temp.hf(101, interval '2 minutes')),
  'w_h:report:http-failed:00:02:00:101',
  '#858: a reissued request id with a later created time is a new failure');
select is(pg_temp.mark_h(101, interval '2 minutes'), 1, '#858: and is marked');
select is(pg_temp.http_stored('w_h'), '101|00:02:00', '#858: the newest delivered failure is stored');
select is(pg_temp.sync_h(null, pg_temp.hf(99, interval '30 minutes')), '',
  '#858: a failure older than the delivered one is never reported');
select is(pg_temp.mark_h(99, interval '30 minutes'), 0,
  '#858: a late mark of an older failure updates nothing');
select is(pg_temp.http_stored('w_h'), '101|00:02:00', '#858: and the newest delivered failure stays');

select is(pg_temp.sync_h(null, pg_temp.hf(102, interval '2 minutes')),
  'w_h:report:http-failed:00:02:00:102',
  '#858: another request id with the same created time is a new failure');
select is(pg_temp.mark_h(102, interval '2 minutes'), 1, '#858: and is marked');
select is(pg_temp.mark_h(101, interval '2 minutes'), 1,
  '#858: failures are ordered by created only: a mark of another request id with the same created time records it');
select is(pg_temp.http_stored('w_h'), '101|00:02:00', '#858: and stores that request id');

select is(pg_temp.sync_h('failed', pg_temp.hf(103, interval '1 minute')),
  'w_h:report:failed:00:00:00:-, w_h:report:http-failed:00:01:00:103',
  '#858: a lasting report and an HTTP report of one job come in one call, ordered by action and reason');
select is(pg_temp.mark(jsonb_build_array(
    jsonb_build_object('jobname', 'w_h', 'reason', 'failed', 'observed_since', pg_temp.since('w_h')),
    jsonb_build_object('jobname', 'w_h', 'reason', 'http-failed', 'observed_since', now() - interval '1 minute',
      'http_request_id', 103))), 2,
  '#858: one mark records both kinds of report of one job and counts both');
select is(pg_temp.sync_h('failed', pg_temp.hf(103, interval '1 minute')), '',
  '#858: after that mark the next sync returns nothing');
select is(pg_temp.http_stored('w_h'), '103|00:01:00', '#858: the marked failure is stored');

-- The mark compares observed_since as a timestamptz, to the microsecond: a
-- value rounded to milliseconds (as a client that parses it as a Date would
-- send it) or one microsecond off marks nothing. The stored times are pinned
-- to a known sub-millisecond value so the result does not depend on the clock.
update internal.cron_job_watch
set observed_since = date_trunc('milliseconds', now()) + interval '500 microseconds'
where jobname = 'w_h';
select is(pg_temp.mark(jsonb_build_array(jsonb_build_object('jobname', 'w_h', 'reason', 'failed',
    'observed_since', to_char(date_trunc('milliseconds', now()) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')))), 0,
  'a mark with observed_since rounded to milliseconds marks nothing');
select is(pg_temp.mark(jsonb_build_array(jsonb_build_object('jobname', 'w_h', 'reason', 'failed',
    'observed_since', to_char((date_trunc('milliseconds', now()) + interval '501 microseconds') at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')))), 0,
  'a mark with an observed_since one microsecond off the stored one marks nothing');
select is(pg_temp.mark(jsonb_build_array(jsonb_build_object('jobname', 'w_h', 'reason', 'failed',
    'observed_since', to_char((date_trunc('milliseconds', now()) + interval '500 microseconds') at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')))), 1,
  'a mark with the stored observed_since to the microsecond marks the row');

-- A changed jobid restarts the row (#852), including the delivered failure:
-- the recreated job reports the newest failure under its name again.
select is(pg_temp.sync_h(null, pg_temp.hf(105, interval '1 minute'), 22),
  'w_h:report:http-failed:00:01:00:105', '#852/#858: a changed jobid clears the delivered failure');
select is(pg_temp.http_stored('w_h'), '-|-', '#852/#858: and the row holds no delivered failure');

-- An empty list deletes every row.
select is(pg_temp.sync('[]'), '', 'an empty list returns nothing');
select is(pg_temp.snapshot(), '', 'an empty list deletes every row');

select * from finish();
rollback;
