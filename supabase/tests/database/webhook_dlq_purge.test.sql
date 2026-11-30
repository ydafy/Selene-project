-- internal.fn_purge_webhook_dlq and the purge-webhook-dlq cron job (#450,
-- odd/tasks/table-retention.md S3, S5): dead-letter rows created more than 90
-- days ago are deleted oldest first, at most p_limit per call, resolved or not.
-- Runs against the local database only: `supabase start`, then `bun run test:db`.
begin;
select plan(12);

-- 1. Limit -----------------------------------------------------------------
select throws_ok($$select internal.fn_purge_webhook_dlq(0)$$,
  'P0001', 'INVALID_WEBHOOK_DLQ_PURGE_LIMIT', 'purge: a limit of 0 is refused');
select throws_ok($$select internal.fn_purge_webhook_dlq(10001)$$,
  'P0001', 'INVALID_WEBHOOK_DLQ_PURGE_LIMIT', 'purge: a limit of 10001 is refused');
select throws_ok($$select internal.fn_purge_webhook_dlq(null)$$,
  'P0001', 'INVALID_WEBHOOK_DLQ_PURGE_LIMIT', 'purge: a NULL limit is refused');
select lives_ok($$select internal.fn_purge_webhook_dlq(10000)$$,
  'purge: a limit of 10000 is accepted');

select is_empty(
  $$select r.role_name from (values ('anon'), ('authenticated'), ('service_role')) as r(role_name)
    where has_function_privilege(r.role_name, 'internal.fn_purge_webhook_dlq(integer)', 'EXECUTE')$$,
  'no client role, service_role included, can execute internal.fn_purge_webhook_dlq(integer)');

-- 2. What is deleted and what stays ------------------------------------------
-- now() is fixed for the whole transaction, so the cutoff is exact.
insert into public.webhook_dlq (event_type, payload, error_message, resolved, resolved_at, created_at)
values
  ('retention-test', '{"tag": "d1"}', 'err', true, now() - interval '99 days', now() - interval '100 days'),
  ('retention-test', '{"tag": "d2"}', 'err', false, null, now() - interval '95 days'),
  ('retention-test', '{"tag": "d3"}', 'err', true, now() - interval '90 days', now() - interval '91 days'),
  ('retention-test', '{"tag": "d4"}', 'err', false, null, now() - interval '90 days 1 second'),
  ('retention-test', '{"tag": "d5"}', 'err', false, null, now() - interval '90 days'),
  ('retention-test', '{"tag": "d6"}', 'err', true, now() - interval '1 day', now() - interval '89 days');

create function pg_temp.left_tags() returns text[] language sql as $$
  select array_agg(payload ->> 'tag' order by payload ->> 'tag')
  from public.webhook_dlq where event_type = 'retention-test'
$$;

select is(internal.fn_purge_webhook_dlq(2), 2, 'purge: deletes at most the limit');
select is(pg_temp.left_tags(), array['d3', 'd4', 'd5', 'd6'],
  'purge: the oldest rows go first, resolved or not');
select is(internal.fn_purge_webhook_dlq(100), 2, 'purge: returns the number of rows deleted');
select is(pg_temp.left_tags(), array['d5', 'd6'],
  'purge: rows exactly 90 days old or younger are kept');
select is(internal.fn_purge_webhook_dlq(100), 0, 'purge: a second run deletes nothing');

-- 3. Index and job -----------------------------------------------------------
select is(
  (select indexdef from pg_indexes
   where schemaname = 'public' and indexname = 'webhook_dlq_created_at_idx'),
  'CREATE INDEX webhook_dlq_created_at_idx ON public.webhook_dlq USING btree (created_at)',
  'an index on created_at covers the purge');

select is(
  (select schedule || ' | ' || command || ' | ' || username || ' | ' || active::text
   from cron.job where jobname = 'purge-webhook-dlq'),
  '50 * * * * | select internal.fn_purge_webhook_dlq(5000) | postgres | true',
  'the purge-webhook-dlq job runs the purge hourly as postgres');

select * from finish();
rollback;
