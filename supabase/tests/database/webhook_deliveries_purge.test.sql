-- internal.fn_purge_webhook_deliveries and the purge-webhook-deliveries cron job
-- (#450, odd/tasks/table-retention.md S2, S5): processed and failed deliveries
-- received more than 90 days ago are deleted oldest first, at most p_limit per
-- call; received rows (a crashed handler) are never purged; tracking events
-- keep their row with webhook_delivery_id set to NULL.
-- Runs against the local database only: `supabase start`, then `bun run test:db`.
begin;
select plan(16);
\ir ../fixtures/money.psql

-- 1. Limit -----------------------------------------------------------------
select throws_ok($$select internal.fn_purge_webhook_deliveries(0)$$,
  'P0001', 'INVALID_WEBHOOK_PURGE_LIMIT', 'purge: a limit of 0 is refused');
select throws_ok($$select internal.fn_purge_webhook_deliveries(10001)$$,
  'P0001', 'INVALID_WEBHOOK_PURGE_LIMIT', 'purge: a limit of 10001 is refused');
select throws_ok($$select internal.fn_purge_webhook_deliveries(null)$$,
  'P0001', 'INVALID_WEBHOOK_PURGE_LIMIT', 'purge: a NULL limit is refused');
select lives_ok($$select internal.fn_purge_webhook_deliveries(10000)$$,
  'purge: a limit of 10000 is accepted');

select is_empty(
  $$select r.role_name from (values ('anon'), ('authenticated'), ('service_role')) as r(role_name)
    where has_function_privilege(r.role_name, 'internal.fn_purge_webhook_deliveries(integer)', 'EXECUTE')$$,
  'no client role, service_role included, can execute internal.fn_purge_webhook_deliveries(integer)');

-- 2. What is deleted and what stays ------------------------------------------
-- now() is fixed for the whole transaction, so the cutoff is exact.
insert into internal.webhook_deliveries (provider, delivery_id, event_name, payload_sha256, received_at, state)
values
  ('retention-test', 'p1', 'tracking', 'sha', now() - interval '100 days', 'processed'),
  ('retention-test', 'p2', 'tracking', 'sha', now() - interval '95 days', 'failed'),
  ('retention-test', 'p3', 'tracking', 'sha', now() - interval '91 days', 'processed'),
  ('retention-test', 'p4', 'tracking', 'sha', now() - interval '200 days', 'received'),
  ('retention-test', 'p5', 'tracking', 'sha', now() - interval '90 days', 'processed'),
  ('retention-test', 'p6', 'tracking', 'sha', now() - interval '89 days', 'failed'),
  ('retention-test', 'p7', 'tracking', 'sha', now() - interval '90 days 1 second', 'failed');

create function pg_temp.left_ids() returns text[] language sql as $$
  select array_agg(delivery_id order by delivery_id)
  from internal.webhook_deliveries where provider = 'retention-test'
$$;

select is(internal.fn_purge_webhook_deliveries(2), 2, 'purge: deletes at most the limit');
select is(pg_temp.left_ids(), array['p3', 'p4', 'p5', 'p6', 'p7'],
  'purge: the oldest processed or failed rows go first');
select is(internal.fn_purge_webhook_deliveries(100), 2, 'purge: returns the number of rows deleted');
select is(pg_temp.left_ids(), array['p4', 'p5', 'p6'],
  'purge: received rows and rows exactly 90 days old or younger are kept');
select is(internal.fn_purge_webhook_deliveries(100), 0, 'purge: a second run deletes nothing');

-- 3. Index, job and foreign key ----------------------------------------------
select is(
  (select indexdef from pg_indexes
   where schemaname = 'internal' and indexname = 'webhook_deliveries_purge_idx'),
  'CREATE INDEX webhook_deliveries_purge_idx ON internal.webhook_deliveries USING btree (received_at) WHERE (state = ANY (ARRAY[''processed''::text, ''failed''::text]))',
  'a partial index on received_at covers the purgeable states');

select is(
  (select schedule || ' | ' || command || ' | ' || username || ' | ' || active::text
   from cron.job where jobname = 'purge-webhook-deliveries'),
  '40 * * * * | select internal.fn_purge_webhook_deliveries(5000) | postgres | true',
  'the purge-webhook-deliveries job runs the purge hourly as postgres');

select is(
  (select confdeltype::text from pg_constraint
   where conname = 'shipment_tracking_events_webhook_delivery_id_fkey'),
  'n',
  'deleting a delivery sets shipment_tracking_events.webhook_delivery_id to NULL');

-- 4. A purged delivery keeps its tracking event ------------------------------
-- Users: 45001 seller, 45002 buyer; order 45100, shipment 45200.
select pg_temp.money_user(n) from unnest(array[45001, 45002]) n;
select pg_temp.money_shipment(45100, 45200, 45001, 45002, 'shipped');
insert into internal.webhook_deliveries (id, provider, delivery_id, event_name, payload_sha256, received_at, state)
values (pg_temp.mu(45300), 'retention-fk-test', 'f1', 'tracking', 'sha', now() - interval '100 days', 'processed');
insert into public.shipment_tracking_events (id, shipment_id, event_type, event_at, raw_status, webhook_delivery_id)
values (pg_temp.mu(45400), pg_temp.mu(45200), 'in_transit', '2026-11-01 10:00:00+00', 'RFK1', pg_temp.mu(45300));

select internal.fn_purge_webhook_deliveries(100);

select is_empty(
  $$select 1 from internal.webhook_deliveries where id = pg_temp.mu(45300)$$,
  'purge: a processed delivery linked to a tracking event is deleted');
select isnt_empty(
  $$select 1 from public.shipment_tracking_events where id = pg_temp.mu(45400)$$,
  'purge: the tracking event of a purged delivery stays');
select is(
  (select webhook_delivery_id from public.shipment_tracking_events where id = pg_temp.mu(45400)),
  null::uuid,
  'purge: the tracking event of a purged delivery has webhook_delivery_id NULL');

select * from finish();
rollback;
