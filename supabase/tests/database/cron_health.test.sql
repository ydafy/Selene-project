-- Cron health read model (#277 T8): fn_cron_health returns one row per pg_cron
-- job with its name, schedule, active flag and the start time and status of
-- its newest started run (highest runid), never the job command or a run's
-- return message. It also returns the latest HTTP outcome of the job's tracked
-- pg_net requests (internal.cron_http_requests joined to net._http_response,
-- odd/tasks/ops-cron-storage.md S3, L6): the status code of the newest
-- response, and the time and text of the newest failed one. Last comes the
-- time cron-watchdog first saw the job (internal.cron_job_watch, #620), NULL
-- until it has, or when its watch row belongs to an earlier job with the same
-- name (another jobid, #852), then the job's pg_cron jobid, the request_id of
-- the newest failed response, and how many failed responses of the last day
-- came after the newest failure Sentry accepted (http_reported_created of the
-- watch row with the same jobid; all of them without one, #858). The jobs, runs,
-- requests and responses below are created inside the transaction and rolled
-- back. Runs against the local database only: `supabase start`,
-- then `bun run test:db`.
begin;
select plan(25);

-- Jobs created out of name order: z, a, b, c, then one without a name.
create temporary table t8_jobs (tag text primary key, jobid bigint not null) on commit drop;
insert into t8_jobs values
  ('z', cron.schedule('t8_health_z', '0 5 * * *', 'select 1')),
  ('a', cron.schedule('t8_health_a', '0 3 * * *', 'select 1')),
  ('b', cron.schedule('t8_health_b', '*/10 * * * *', 'select 1')),
  ('c', cron.schedule('t8_health_c', '0 4 * * *', 'select 1')),
  ('d', cron.schedule('t8_health_d', '*/5 * * * *', 'select 1')),
  ('e', cron.schedule('t8_health_e', '*/5 * * * *', 'select 1')),
  ('f', cron.schedule('t8_health_f', '*/5 * * * *', 'select 1')),
  ('g', cron.schedule('t8_health_g', '*/5 * * * *', 'select 1')),
  ('h', cron.schedule('t8_health_h', '*/5 * * * *', 'select 1')),
  ('unnamed', cron.schedule('0 6 * * *', 'select 1'));
select cron.alter_job((select jobid from t8_jobs where tag = 'b'), active := false);
grant select on t8_jobs to service_role;

-- Runs, inserted in runid order. Job a: the newest run started earlier than
-- the previous one. Job c: the newest run has not started. Job b: no runs.
-- runids far above the real ones (the test cannot use cron.runid_seq).
create temporary sequence t8_runid start 9000000000000001;
create function pg_temp.run(p_tag text, p_ago interval, p_status text) returns void language sql as $$
  insert into cron.job_run_details (jobid, runid, command, status, return_message, start_time)
  select j.jobid, nextval('t8_runid'), 'select 1', p_status, 'secret detail', now() - p_ago
  from t8_jobs j where j.tag = p_tag
$$;
select pg_temp.run('a', interval '1 hour', 'failed');
select pg_temp.run('a', interval '2 hours', 'succeeded');
select pg_temp.run('c', interval '3 hours', 'succeeded');
select pg_temp.run('c', null, 'starting');

-- Tracked HTTP requests, in request order, with the response pg_net wrote
-- p_ago before now (no response when p_ago is NULL: still pending). Request
-- ids far above the real ones. Job d: HTTP 500, then 200. Job e: a refused
-- connection, then a timeout. Job f: a refused connection. Job g: 200, then a
-- request still pending. Job h: only an HTTP 500 written more than a day ago.
-- Jobs a, b, c and the unnamed one: no tracked request.
create temporary sequence t8_request_id start 9000000000000001;
create function pg_temp.http(p_tag text, p_ago interval, p_status integer, p_timed_out boolean, p_error text)
returns void language plpgsql as $$
declare
  v_id bigint := internal.fn_track_cron_request('t8_health_' || p_tag, nextval('t8_request_id'));
begin
  -- Tracked first, unconditionally: a CTE filtered by a constant-false WHERE
  -- is never evaluated, which would drop the pending request.
  if p_ago is not null then
    insert into net._http_response (id, status_code, timed_out, error_msg, created)
    values (v_id, p_status, p_timed_out, p_error, now() - p_ago);
  end if;
end
$$;
select pg_temp.http('d', interval '50 minutes', 500, false, null);
select pg_temp.http('d', interval '10 minutes', 200, false, null);
select pg_temp.http('e', interval '40 minutes', null, false, 'Could not connect to server');
select pg_temp.http('e', interval '20 minutes', null, true, null);
select pg_temp.http('f', interval '30 minutes', null, false, 'Could not connect to server');
select pg_temp.http('g', interval '15 minutes', 200, false, null);
select pg_temp.http('g', null, null, null, null);
select pg_temp.http('h', interval '25 hours', 500, false, null);

select is(
  (select count(*) from internal.cron_http_requests t
   where t.jobname = 't8_health_g'
     and not exists (select 1 from net._http_response r where r.id = t.request_id)),
  1::bigint,
  'job g has one tracked request still waiting for its response');

-- The row of a job tag, as text, read as service_role.
create function pg_temp.health(p_tag text) returns text language sql as $$
  select row(h.*)::text from public.fn_cron_health() h
  where h.jobname = coalesce('t8_health_' || nullif(p_tag, 'unnamed'),
    'job-' || (select jobid from t8_jobs where tag = 'unnamed'))
$$;

-- Watch rows (cron-watchdog state) for job z and the unnamed job, keyed by the
-- name fn_cron_health reports and the job's jobid. A row for a name no job has
-- must not leak. Job c has a row from an earlier job with the same name (an
-- unscheduled job scheduled again gets a new jobid, #852): it must not leak
-- either, or the recreated job would be overdue at once.
insert into internal.cron_job_watch (jobname, jobid, first_seen_at) values
  ('t8_health_z', (select jobid from t8_jobs where tag = 'z'), now() - interval '40 minutes'),
  ('job-' || (select jobid from t8_jobs where tag = 'unnamed'), (select jobid from t8_jobs where tag = 'unnamed'),
    now() - interval '7 minutes'),
  ('t8_health_c', (select max(jobid) + 1000 from cron.job), now() - interval '3 days'),
  ('t8_health_gone', 9000000000000001, now() - interval '1 hour')
on conflict (jobname) do update set jobid = excluded.jobid, first_seen_at = excluded.first_seen_at;

select set_config('request.jwt.claims', '{"role": "service_role"}', true);
set local role service_role;

select is(
  (select h.first_seen_at from public.fn_cron_health() h where h.jobname = 't8_health_z'),
  now() - interval '40 minutes',
  'a job with a watch row returns its first_seen_at');
select is(
  (select h.first_seen_at from public.fn_cron_health() h where h.jobname = 't8_health_c'),
  null::timestamptz,
  'a watch row with the same name but another jobid (a recreated job) gives first_seen_at NULL');

select is(pg_get_function_result('public.fn_cron_health()'::regprocedure),
  'TABLE(jobname text, schedule text, active boolean, last_start timestamp with time zone, last_status text, last_http_status integer, last_http_failed_at timestamp with time zone, last_http_error text, first_seen_at timestamp with time zone, jobid bigint, last_http_failed_request_id bigint, http_failures_unreported integer)',
  'returns jobname, schedule, active, last_start, last_status, the HTTP outcome, first_seen_at, jobid, the newest failure''s request id and the unreported failure count, and no command, return_message or response body column');
select is(pg_temp.health('a'),
  row('t8_health_a', '0 3 * * *', true, now() - interval '2 hours', 'succeeded', null::integer, null::timestamptz, null::text, null::timestamptz, (select jobid from t8_jobs where tag = 'a'), null::bigint, 0)::text,
  'a job reports its newest run by runid, even when an older run started later');
select is(pg_temp.health('c'),
  row('t8_health_c', '0 4 * * *', true, now() - interval '3 hours', 'succeeded', null::integer, null::timestamptz, null::text, null::timestamptz, (select jobid from t8_jobs where tag = 'c'), null::bigint, 0)::text,
  'a run without a start time is skipped');
select is(pg_temp.health('b'),
  row('t8_health_b', '*/10 * * * *', false, null::timestamptz, null::text, null::integer, null::timestamptz, null::text, null::timestamptz, (select jobid from t8_jobs where tag = 'b'), null::bigint, 0)::text,
  'a job with no runs and no tracked request is listed with its active flag and NULL run and HTTP columns');
select is(pg_temp.health('unnamed'),
  row('job-' || (select jobid from t8_jobs where tag = 'unnamed'), '0 6 * * *', true, null::timestamptz, null::text, null::integer, null::timestamptz, null::text, now() - interval '7 minutes', (select jobid from t8_jobs where tag = 'unnamed'), null::bigint, 0)::text,
  'a job without a name is listed as job-<jobid> and matches its watch row by that name');
select is(
  (select array_agg(h.jobname order by o)
   from public.fn_cron_health() with ordinality
     h(jobname, schedule, active, last_start, last_status, last_http_status, last_http_failed_at, last_http_error, first_seen_at, jobid, last_http_failed_request_id, http_failures_unreported, o)
   where h.jobname like 't8_health_%'),
  array['t8_health_a', 't8_health_b', 't8_health_c', 't8_health_d', 't8_health_e', 't8_health_f', 't8_health_g', 't8_health_h', 't8_health_z'],
  'rows come ordered by job name');
select is((select count(*) from public.fn_cron_health() h where h.jobname in ('t8_health_a', 't8_health_c', 't8_health_d', 't8_health_g')), 4::bigint,
  'one row per job, however many runs and tracked requests it has');

select is(pg_temp.health('d'),
  row('t8_health_d', '*/5 * * * *', true, null::timestamptz, null::text, 200, now() - interval '50 minutes', 'HTTP 500', null::timestamptz, (select jobid from t8_jobs where tag = 'd'), 9000000000000001::bigint, 1)::text,
  'an HTTP 500 followed by a success: the latest status is 200 and the earlier failure stays visible as HTTP 500');
select is(pg_temp.health('e'),
  row('t8_health_e', '*/5 * * * *', true, null::timestamptz, null::text, null::integer, now() - interval '20 minutes', 'timed out', null::timestamptz, (select jobid from t8_jobs where tag = 'e'), 9000000000000004::bigint, 2)::text,
  'a timed-out response is the latest failure, reported as timed out with no status code, with its request id; both failures count as unreported');
select is(pg_temp.health('f'),
  row('t8_health_f', '*/5 * * * *', true, null::timestamptz, null::text, null::integer, now() - interval '30 minutes', 'Could not connect to server', null::timestamptz, (select jobid from t8_jobs where tag = 'f'), 9000000000000005::bigint, 1)::text,
  'a response without a status code reports the pg_net error message');
select is(pg_temp.health('g'),
  row('t8_health_g', '*/5 * * * *', true, null::timestamptz, null::text, 200, null::timestamptz, null::text, null::timestamptz, (select jobid from t8_jobs where tag = 'g'), null::bigint, 0)::text,
  'a request still waiting for its response is skipped: the latest status is the newest response');
-- fn_cron_health reads net._http_response through a one-day window on created
-- (#782): pg_net keeps responses 6 hours, so a response older than a day only
-- exists if pg_net.ttl was raised, and then this window has to be revisited.
select is(pg_temp.health('h'),
  row('t8_health_h', '*/5 * * * *', true, null::timestamptz, null::text, null::integer, null::timestamptz, null::text, null::timestamptz, (select jobid from t8_jobs where tag = 'h'), null::bigint, 0)::text,
  'a response written more than a day ago is ignored: no HTTP status and no failure');

-- #858: the unreported failure count starts after the newest failure Sentry
-- accepted for this job (http_reported_created of its watch row with the same
-- jobid) and counts every failure of the last day when there is none. Job e
-- failed 40 and 20 minutes ago (request ids ...03 and ...04).
create function pg_temp.unreported(p_tag text) returns integer language sql as $$
  select h.http_failures_unreported from public.fn_cron_health() h where h.jobname = 't8_health_' || p_tag
$$;
reset role;
insert into internal.cron_job_watch (jobname, jobid, first_seen_at) values
  ('t8_health_e', (select jobid from t8_jobs where tag = 'e'), now());
set local role service_role;
select is(pg_temp.unreported('e'), 2,
  'a watch row without a delivered failure counts every failed response of the last day');
reset role;
update internal.cron_job_watch
set http_reported_request_id = 9000000000000003, http_reported_created = now() - interval '40 minutes'
where jobname = 't8_health_e';
set local role service_role;
select is(pg_temp.unreported('e'), 1,
  'after the 40-minute failure was delivered, only the 20-minute one is unreported');
reset role;
update internal.cron_job_watch
set http_reported_request_id = 9000000000000004, http_reported_created = now() - interval '20 minutes'
where jobname = 't8_health_e';
set local role service_role;
select is(pg_temp.unreported('e'), 0,
  'after the newest failure was delivered, nothing is unreported');
select is(
  (select h.last_http_failed_request_id from public.fn_cron_health() h where h.jobname = 't8_health_e'),
  9000000000000004::bigint,
  'a delivered failure is still returned as the newest failure');
reset role;
update internal.cron_job_watch
set jobid = (select max(jobid) + 1000 from cron.job)
where jobname = 't8_health_e';
set local role service_role;
select is(pg_temp.unreported('e'), 2,
  'a watch row of an earlier job with the same name (another jobid) is ignored: every failure counts');

-- The newest failure is the one with the newest response created time, the key
-- the delivered-failure mark advances by, not the newest request: job i sent
-- request A 30 minutes ago and request B 20 minutes ago, but A's failed
-- response was written 5 minutes ago and B's 15 minutes ago. Picking B would
-- leave A counted as unreported and never reported while B stays in the window.
-- The latest status still comes from the newest request (B).
reset role;
insert into t8_jobs values ('i', cron.schedule('t8_health_i', '*/5 * * * *', 'select 1'));
select pg_temp.http('i', interval '5 minutes', 500, false, null);
select pg_temp.http('i', interval '15 minutes', 502, false, null);
update internal.cron_http_requests
set requested_at = now() - case when request_id = currval('t8_request_id') then interval '20 minutes'
  else interval '30 minutes' end
where request_id in (currval('t8_request_id') - 1, currval('t8_request_id'));
select is(
  (select h.last_http_failed_request_id from public.fn_cron_health() h where h.jobname = 't8_health_i'),
  currval('t8_request_id') - 1,
  'the newest failure is the one whose response was created last, even when its request was sent first');
select is(
  (select h.last_http_failed_at || ' ' || h.last_http_error from public.fn_cron_health() h where h.jobname = 't8_health_i'),
  (now() - interval '5 minutes') || ' HTTP 500',
  'and its failure time and error are that response''s');
select is(
  (select h.last_http_status from public.fn_cron_health() h where h.jobname = 't8_health_i'),
  502,
  'the latest HTTP status still comes from the newest request');

-- The body checks no role: the EXECUTE grant (function_grants.test.sql) is its only guard.
reset role;
select set_config('request.jwt.claims', '{"role": "authenticated"}', true);
select is(pg_temp.health('b'),
  row('t8_health_b', '*/10 * * * *', false, null::timestamptz, null::text, null::integer, null::timestamptz, null::text, null::timestamptz, (select jobid from t8_jobs where tag = 'b'), null::bigint, 0)::text,
  'the body reads no JWT role: a caller holding EXECUTE gets the rows whatever its claims');

select is(
  (select p.prosecdef::text || ':' || array_to_string(p.proconfig, ',')
   from pg_proc p where p.oid = 'public.fn_cron_health()'::regprocedure),
  'true:search_path=pg_catalog, pg_temp',
  'fn_cron_health stays SECURITY DEFINER with search_path pg_catalog, pg_temp, so service_role needs no privilege on cron, internal or net');

select * from finish();
rollback;
