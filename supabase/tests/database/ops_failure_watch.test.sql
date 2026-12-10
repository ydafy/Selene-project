-- ops_failures report state (#913, odd/tasks/sentry-observability.md S13,
-- T26): a failure that a writer repeats on every run reaches Sentry once, then
-- at most once a day with a count, instead of once per internal.ops_failures
-- row. fn_ops_failures_sync folds the rows into internal.ops_failure_watch,
-- keyed by (source, code, subject), deletes them, and returns the failures to
-- report: never delivered, or delivered 24 hours ago or more, with the count of
-- rows since the last delivered report. The subject is the first of
-- shipment_id, dispute_id, order_id, seller_id, product_id and target_id found
-- in context, as 'key:value', or '' when none is there.
-- fn_ops_failures_mark_reported records the reports Sentry accepted, after
-- delivery (at-least-once): a compare-and-set on reported_at, so a late or
-- repeated mark changes nothing. A failure has no recovery: its state is
-- dropped once every row was reported and none came for a day, and a later
-- row starts a new failure.
-- now() is fixed inside the transaction, so the tests move stored times back.
-- Both tables are emptied inside the transaction, which is rolled back.
-- Runs against the local database only: `supabase start`, then `bun run test:db`.
begin;
select plan(49);

delete from internal.ops_failures;
delete from internal.ops_failure_watch;

-- What a sync returns, as 'source/code/subject=count' joined by ', ', or ''.
create function pg_temp.due(p_limit integer default 100) returns text language sql as $$
  select coalesce(string_agg(s.source || '/' || s.code || '/' || s.subject || '=' || s.failure_count, ', '
    order by s.source, s.code, s.subject), '')
  from public.fn_ops_failures_sync(p_limit) s
$$;

-- A mark for one stored failure, built from its current state.
create function pg_temp.mark_of(p_source text, p_subject text, p_count integer default null) returns jsonb language sql as $$
  select jsonb_build_array(jsonb_build_object(
    'source', w.source, 'code', w.code, 'subject', w.subject,
    'failure_count', coalesce(p_count, w.unreported_count),
    'reported_at', w.reported_at))
  from internal.ops_failure_watch w
  where w.source = p_source and w.subject = p_subject
$$;

create function pg_temp.fail(p_source text, p_context jsonb, p_code text default 'P0001') returns void language sql as $$
  insert into internal.ops_failures (source, code, context) values (p_source, p_code, p_context)
$$;

-- Shape and privileges. The drain RPCs it replaced are gone.
select hasnt_function('public', 'fn_list_ops_failures', array['integer'], 'fn_list_ops_failures is dropped');
select hasnt_function('public', 'fn_delete_ops_failures', array['bigint[]'], 'fn_delete_ops_failures is dropped');
select has_table('internal', 'ops_failure_watch', 'internal.ops_failure_watch exists');
select is((select relrowsecurity from pg_class where oid = 'internal.ops_failure_watch'::regclass), true,
  'RLS is on');
select is((select count(*)::integer from information_schema.role_table_grants
    where table_schema = 'internal' and table_name = 'ops_failure_watch'
      and grantee in ('PUBLIC', 'anon', 'authenticated', 'service_role')), 0,
  'no client role and not service_role hold a privilege on the state table');
select results_eq(
  $$select p.proname::text collate "default", p.prosecdef
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('fn_ops_failures_sync', 'fn_ops_failures_mark_reported')
    order by 1$$,
  $$values ('fn_ops_failures_mark_reported', true), ('fn_ops_failures_sync', true)$$,
  'both functions exist and are SECURITY DEFINER');
select results_eq(
  $$select r.rolname::text collate "default", f.fn, has_function_privilege(r.rolname, f.fn, 'EXECUTE')
    from (values ('anon'), ('authenticated'), ('service_role')) r(rolname)
    cross join (values ('public.fn_ops_failures_mark_reported(jsonb)'), ('public.fn_ops_failures_sync(integer)')) f(fn)
    order by 1, 2$$,
  $$values ('anon', 'public.fn_ops_failures_mark_reported(jsonb)', false),
           ('anon', 'public.fn_ops_failures_sync(integer)', false),
           ('authenticated', 'public.fn_ops_failures_mark_reported(jsonb)', false),
           ('authenticated', 'public.fn_ops_failures_sync(integer)', false),
           ('service_role', 'public.fn_ops_failures_mark_reported(jsonb)', true),
           ('service_role', 'public.fn_ops_failures_sync(integer)', true)$$,
  'only service_role may execute them');

set local role anon;
select throws_ok('select * from public.fn_ops_failures_sync(10)', '42501', null, 'anon cannot sync');
select throws_ok($$select public.fn_ops_failures_mark_reported('[]')$$, '42501', null, 'anon cannot mark');
reset role;

-- Repeated rows fold into one failure per (source, code, subject).
select pg_temp.fail('fn_notify_held_payouts', '{"shipment_id": "s-1", "stage": "insert", "error": "a"}');
select pg_temp.fail('fn_notify_held_payouts', '{"shipment_id": "s-1", "stage": "insert", "error": "b"}');
select pg_temp.fail('fn_notify_held_payouts', '{"shipment_id": "s-1", "stage": "insert", "error": "c"}');
select pg_temp.fail('fn_notify_held_payouts', '{"shipment_id": "s-2", "error": "a"}');
select pg_temp.fail('fn_refresh_seller_stats', '{"error": "a"}', '23505');
update internal.ops_failures set occurred_at = now() - interval '3 hours' where context ->> 'error' = 'a';
update internal.ops_failures set occurred_at = now() - interval '2 hours' where context ->> 'error' = 'b';
update internal.ops_failures set occurred_at = now() - interval '1 hour' where context ->> 'error' = 'c';

set local role service_role;
select set_config('request.jwt.claims', '{"role": "service_role"}', true);
select is(pg_temp.due(),
  'fn_notify_held_payouts/P0001/shipment_id:s-1=3, fn_notify_held_payouts/P0001/shipment_id:s-2=1, fn_refresh_seller_stats/23505/=1',
  'service_role syncs: one failure per key, with the count of its rows');
reset role;

select is((select count(*)::integer from internal.ops_failures), 0, 'sync deletes the rows it folded');
select results_eq(
  $$select first_seen_at, last_seen_at, last_context ->> 'error', reported_at
    from internal.ops_failure_watch where subject = 'shipment_id:s-1'$$,
  $$values (now() - interval '3 hours', now() - interval '1 hour', 'c', null::timestamptz)$$,
  'the state keeps the first and last time and the newest context, not yet reported');
select results_eq(
  $$select context ->> 'error', first_seen_at, last_seen_at, reported_at
    from public.fn_ops_failures_sync(100) where subject = 'shipment_id:s-1'$$,
  $$values ('c', now() - interval '3 hours', now() - interval '1 hour', null::timestamptz)$$,
  'sync returns the newest context and the times of the failure');
select is(pg_temp.due(),
  'fn_notify_held_payouts/P0001/shipment_id:s-1=3, fn_notify_held_payouts/P0001/shipment_id:s-2=1, fn_refresh_seller_stats/23505/=1',
  'an unmarked failure is returned again (at-least-once)');

-- The subject.
select pg_temp.fail('fn_cron_dispute_payout_timeout', '{"dispute_id": "d-1", "shipment_id": "s-9"}', 'SHIPMENT_NOT_CONNECT');
select pg_temp.fail('fn_complete_shipment_transfer', '{"run_id": "r-1"}');
select pg_temp.fail('fn_complete_shipment_transfer', '{"run_id": "r-2"}');
select pg_temp.fail('fn_admin_toggle_verified_seller', '{"admin_id": "a-1", "target_id": "t-1"}');
select pg_temp.fail('fn_update_product_fts', '{"product_id": 42}');
select pg_temp.due();
select results_eq(
  $$select source, subject, unreported_count from internal.ops_failure_watch
    where source in ('fn_cron_dispute_payout_timeout', 'fn_complete_shipment_transfer',
                     'fn_admin_toggle_verified_seller', 'fn_update_product_fts')
    order by 1$$,
  $$values ('fn_admin_toggle_verified_seller', 'target_id:t-1', 1),
           ('fn_complete_shipment_transfer', '', 2),
           ('fn_cron_dispute_payout_timeout', 'shipment_id:s-9', 1),
           ('fn_update_product_fts', 'product_id:42', 1)$$,
  'the subject is the first listed key in context; run_id and admin_id are not subjects');
delete from internal.ops_failure_watch
where source in ('fn_cron_dispute_payout_timeout', 'fn_complete_shipment_transfer',
                 'fn_admin_toggle_verified_seller', 'fn_update_product_fts');

-- Marking.
select is(public.fn_ops_failures_mark_reported(
    pg_temp.mark_of('fn_notify_held_payouts', 'shipment_id:s-1') || pg_temp.mark_of('fn_refresh_seller_stats', '')),
  2, 'the mark returns how many failures it recorded');
select results_eq(
  $$select reported_at, unreported_count from internal.ops_failure_watch where subject = 'shipment_id:s-1'$$,
  $$values (now(), 0)$$,
  'a mark sets reported_at and subtracts the reported rows');
select is(pg_temp.due(), 'fn_notify_held_payouts/P0001/shipment_id:s-2=1',
  'a delivered failure is not returned again');

select is(public.fn_ops_failures_mark_reported(
    '[{"source": "fn_notify_held_payouts", "code": "P0001", "subject": "shipment_id:s-1", "failure_count": 3, "reported_at": null}]'),
  0, 'a late mark of a report already recorded changes nothing (compare-and-set)');
select is((select unreported_count from internal.ops_failure_watch where subject = 'shipment_id:s-1'), 0,
  'the late mark did not subtract again');
select is(public.fn_ops_failures_mark_reported(
    '[{"source": "fn_gone", "code": "P0001", "subject": "", "failure_count": 1, "reported_at": null}]'),
  0, 'a mark of a failure with no state is ignored');
select is((select count(*)::integer from internal.ops_failure_watch where source = 'fn_gone'), 0,
  'and creates no state');

-- The same failure again within the day: counted, not reported.
select pg_temp.fail('fn_notify_held_payouts', '{"shipment_id": "s-1", "error": "d"}');
select pg_temp.fail('fn_notify_held_payouts', '{"shipment_id": "s-1", "error": "e"}');
select is(pg_temp.due(), 'fn_notify_held_payouts/P0001/shipment_id:s-2=1',
  'a repeat within 24 hours of the last report is not returned');
select is((select unreported_count from internal.ops_failure_watch where subject = 'shipment_id:s-1'), 2,
  'but its rows are counted');
select is((select last_context ->> 'error' from internal.ops_failure_watch where subject = 'shipment_id:s-1'), 'e',
  'and the newest context kept');

update internal.ops_failure_watch set reported_at = now() - interval '24 hours' where subject = 'shipment_id:s-1';
select is(pg_temp.due(),
  'fn_notify_held_payouts/P0001/shipment_id:s-1=2, fn_notify_held_payouts/P0001/shipment_id:s-2=1',
  'after 24 hours it is returned again with the count since the last report');

-- A row folded between the sync and the mark stays unreported.
select pg_temp.fail('fn_notify_held_payouts', '{"shipment_id": "s-1", "error": "f"}');
select pg_temp.due(1000);
select is(public.fn_ops_failures_mark_reported(pg_temp.mark_of('fn_notify_held_payouts', 'shipment_id:s-1', 2)), 1,
  'a mark of the two reported rows');
select results_eq(
  $$select unreported_count, reported_at from internal.ops_failure_watch where subject = 'shipment_id:s-1'$$,
  $$values (1, now())$$,
  'leaves the row that came after the report unreported, for the next daily report');

-- A failure that stopped for a day is dropped; a later row is a new failure.
update internal.ops_failure_watch set unreported_count = 0, first_seen_at = now() - interval '2 days', last_seen_at = now() - interval '1 day 1 minute'
where subject = 'shipment_id:s-1';
update internal.ops_failure_watch set first_seen_at = now() - interval '3 days', last_seen_at = now() - interval '2 days' where subject = 'shipment_id:s-2';
select is(pg_temp.due(), 'fn_notify_held_payouts/P0001/shipment_id:s-2=1',
  'sync returns what is still unreported');
select is((select count(*)::integer from internal.ops_failure_watch where subject = 'shipment_id:s-1'), 0,
  'and drops a fully reported failure quiet for a day');
select is((select count(*)::integer from internal.ops_failure_watch where subject = 'shipment_id:s-2'), 1,
  'but keeps an old failure that was never reported');
select pg_temp.fail('fn_notify_held_payouts', '{"shipment_id": "s-1", "error": "g"}');
select is(pg_temp.due(),
  'fn_notify_held_payouts/P0001/shipment_id:s-1=1, fn_notify_held_payouts/P0001/shipment_id:s-2=1',
  'a row after the drop is a new failure, reported at once');

-- The limit, oldest first.
select is(pg_temp.due(1), 'fn_notify_held_payouts/P0001/shipment_id:s-2=1', 'p_limit 1 returns the oldest failure');
select is((select count(*)::integer from public.fn_ops_failures_sync(0)), 1, 'a limit below 1 returns one');
insert into internal.ops_failures (source, code, context)
select 'fn_bulk', 'P0001', jsonb_build_object('shipment_id', g::text) from generate_series(1, 120) g;
select is((select count(*)::integer from public.fn_ops_failures_sync(null)), 100, 'a null limit returns 100');
select is((select count(*)::integer from public.fn_ops_failures_sync(1000)), 100, 'a limit above 100 is lowered to 100');

-- Invalid marks raise 22023 and write nothing.
select throws_ok($$select public.fn_ops_failures_mark_reported('{}')$$, '22023', null, 'a mark that is not an array');
select throws_ok($$select public.fn_ops_failures_mark_reported(null)$$, '22023', null, 'a null mark');
select throws_ok(
  $$select public.fn_ops_failures_mark_reported('[{"source": "fn_bulk", "code": "P0001", "subject": "shipment_id:1", "failure_count": 0, "reported_at": null}]')$$,
  '22023', null, 'a failure_count below 1');
select throws_ok(
  $$select public.fn_ops_failures_mark_reported('[{"source": "fn_bulk", "code": "P0001", "failure_count": 1, "reported_at": null}]')$$,
  '22023', null, 'a missing subject');
select throws_ok(
  $$select public.fn_ops_failures_mark_reported('[{"source": "fn_bulk", "code": "P0001", "subject": "", "failure_count": 1, "reported_at": "soon"}]')$$,
  '22023', null, 'a reported_at that is not a timestamp');
select throws_ok(
  $$select public.fn_ops_failures_mark_reported('[{"source": "fn_bulk", "code": "P0001", "subject": "shipment_id:1", "failure_count": 1}]')$$,
  '22023', null, 'a missing reported_at');

select throws_ok(
  $$select public.fn_ops_failures_mark_reported('[{"source": "fn_bulk", "code": "P0001", "subject": "shipment_id:2", "failure_count": 1, "reported_at": null},
                                                {"source": "fn_bulk", "code": "P0001", "subject": "shipment_id:2", "failure_count": 1, "reported_at": null}]')$$,
  '22023', null, 'a failure listed twice');
select throws_ok(
  $$select public.fn_ops_failures_mark_reported('[{"source": "fn_bulk", "code": "P0001", "subject": "shipment_id:2", "failure_count": 1, "reported_at": null},
                                                {"source": "fn_bulk", "code": "P0001", "subject": "shipment_id:3", "failure_count": 1.5, "reported_at": null}]')$$,
  '22023', null, 'a failure_count that is not a whole number, after a valid element');
select is((select reported_at from internal.ops_failure_watch where source = 'fn_bulk' and subject = 'shipment_id:2'), null,
  'the valid element before an invalid one is not recorded');
select throws_ok($$select public.fn_ops_failures_mark_reported('["fn_bulk"]')$$, '22023', null, 'an element that is not an object');
select is(public.fn_ops_failures_mark_reported(
    '[{"source": "fn_bulk", "code": "P0001", "subject": "shipment_id:2", "failure_count": 1.0, "reported_at": null}]'),
  1, 'a whole failure_count written as 1.0 is accepted');

-- A mark matches a reported_at with microseconds sent back as text, the way
-- PostgREST returns it; number and string ids with the same text are one subject.
select pg_temp.fail('fn_probe', '{"shipment_id": "p-1"}');
select pg_temp.due(1000);
update internal.ops_failure_watch set reported_at = '2026-01-01 00:00:00.123456+00' where source = 'fn_probe';
select is(public.fn_ops_failures_mark_reported(jsonb_build_array(jsonb_build_object(
    'source', 'fn_probe', 'code', 'P0001', 'subject', 'shipment_id:p-1', 'failure_count', 1,
    'reported_at', '2026-01-01T00:00:00.123456+00:00'))),
  1, 'a mark matches a reported_at with microseconds');
select pg_temp.fail('fn_probe2', '{"product_id": 7}');
select pg_temp.fail('fn_probe2', '{"product_id": "7"}');
select pg_temp.due(1000);
select is((select unreported_count from internal.ops_failure_watch where source = 'fn_probe2'), 2,
  'a number and a string id with the same text fold into one subject');

select * from finish();
rollback;
