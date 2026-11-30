-- shipments.closed_at and the purge of public.shipment_tracking_events (#450,
-- odd/tasks/table-retention.md S4, S5, L14, L17).
-- A BEFORE INSERT OR UPDATE OF status, closed_at trigger sets closed_at when a
-- shipment enters completed, cancelled or refunded, keeps the first close while
-- it moves between those or a writer sets closed_at directly, and clears it when
-- the shipment leaves them or is open.
-- The fixtures backdate closed_at with the trigger disabled, because the
-- trigger now ignores a direct closed_at write; the transaction rolls back.
-- internal.fn_purge_shipment_tracking_events deletes the events of shipments
-- closed more than 5 years ago, oldest closed first, at most p_limit per call,
-- unless the shipment has an event received in the last 5 years or a dispute
-- outside resolved and rejected (on the shipment, on the event, or on its order
-- with no shipment_id).
-- Runs against the local database only: `supabase start`, then `bun run test:db`.
begin;
select plan(32);

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, recovery_token, email_change_token_new, email_change
)
select '00000000-0000-0000-0000-000000000000', u.id, 'authenticated', 'authenticated',
  u.email, '', now(), '{}'::jsonb, jsonb_build_object('username', u.username), now(), now(), '', '', '', ''
from (values
  ('e6000000-0000-4000-8000-000000000001'::uuid, 'step_buyer@test.local', 'step_buyer'),
  ('e6000000-0000-4000-8000-000000000002'::uuid, 'step_seller@test.local', 'step_seller')
) as u(id, email, username);

-- One order (bNN) and one shipment (cNN) per case, NN from 01 to 13.
insert into public.orders (id, buyer_id, total_amount_cents, shipping_address)
select ('e6000000-0000-4000-8000-0000000b00' || lpad(n::text, 2, '0'))::uuid,
  'e6000000-0000-4000-8000-000000000001', 100000, '{}'::jsonb
from generate_series(1, 13) as n;

create function pg_temp.sid(n integer) returns uuid language sql as $$
  select ('e6000000-0000-4000-8000-0000000c00' || lpad(n::text, 2, '0'))::uuid
$$;

-- 1. closed_at trigger --------------------------------------------------------
insert into public.shipments (id, order_id, seller_id, status, closed_at, stripe_payment_intent_id)
values
  (pg_temp.sid(1), 'e6000000-0000-4000-8000-0000000b0001', 'e6000000-0000-4000-8000-000000000002',
    'paid', now() - interval '1 day', 'pi_test_step_1'),
  (pg_temp.sid(2), 'e6000000-0000-4000-8000-0000000b0002', 'e6000000-0000-4000-8000-000000000002',
    'completed', now() - interval '9 years', 'pi_test_step_2');

select is((select closed_at from public.shipments where id = pg_temp.sid(1)), null,
  'closed_at: a shipment inserted open has none, whatever the writer sent');
select is((select closed_at from public.shipments where id = pg_temp.sid(2)), now(),
  'closed_at: a shipment inserted terminal is closed now, whatever the writer sent');

update public.shipments set status = 'shipped' where id = pg_temp.sid(1);
select is((select closed_at from public.shipments where id = pg_temp.sid(1)), null,
  'closed_at: a move between open statuses leaves it NULL');

update public.shipments set status = 'cancelled' where id = pg_temp.sid(1);
select is((select closed_at from public.shipments where id = pg_temp.sid(1)), now(),
  'closed_at: entering cancelled closes the shipment now');

alter table public.shipments disable trigger shipments_set_closed_at;
update public.shipments set closed_at = now() - interval '3 days' where id = pg_temp.sid(1);
alter table public.shipments enable trigger shipments_set_closed_at;
update public.shipments set status = 'refunded' where id = pg_temp.sid(1);
select is((select closed_at from public.shipments where id = pg_temp.sid(1)), now() - interval '3 days',
  'closed_at: moving from cancelled to refunded keeps the first close');

update public.shipments set status = 'refunded' where id = pg_temp.sid(1);
select is((select closed_at from public.shipments where id = pg_temp.sid(1)), now() - interval '3 days',
  'closed_at: rewriting the same terminal status keeps the close');

update public.shipments set closed_at = now() - interval '9 years' where id = pg_temp.sid(1);
select is((select closed_at from public.shipments where id = pg_temp.sid(1)), now() - interval '3 days',
  'closed_at: a direct write on a terminal shipment keeps the close');

update public.shipments set status = 'dispute' where id = pg_temp.sid(1);
select is((select closed_at from public.shipments where id = pg_temp.sid(1)), null,
  'closed_at: leaving the terminal statuses clears it');

select lives_ok(
  $$update public.shipments set closed_at = now() - interval '9 years' where id = pg_temp.sid(1)$$,
  'closed_at: a direct write on an open shipment raises nothing');
select is((select closed_at from public.shipments where id = pg_temp.sid(1)), null,
  'closed_at: a direct write on an open shipment leaves it NULL');

-- The CHECK still backs the trigger: with the trigger off, an open shipment
-- cannot carry a close.
alter table public.shipments disable trigger shipments_set_closed_at;
select throws_ok(
  $$update public.shipments set closed_at = now() where id = pg_temp.sid(1)$$,
  '23514', null, 'closed_at: an open shipment cannot carry a close');
alter table public.shipments enable trigger shipments_set_closed_at;

select is(
  (select pg_get_triggerdef(t.oid) from pg_trigger t
   where t.tgrelid = 'public.shipments'::regclass and t.tgname = 'shipments_set_closed_at'),
  'CREATE TRIGGER shipments_set_closed_at BEFORE INSERT OR UPDATE OF status, closed_at ON public.shipments FOR EACH ROW EXECUTE FUNCTION internal.fn_set_shipment_closed_at()',
  'closed_at: the trigger fires before insert and before a status or closed_at update');

update public.shipments set status = 'completed' where id = pg_temp.sid(1);
select is((select closed_at from public.shipments where id = pg_temp.sid(1)), now(),
  'closed_at: entering completed closes the shipment now');

-- 2. Limit and privileges -------------------------------------------------------
select throws_ok($$select internal.fn_purge_shipment_tracking_events(0)$$,
  'P0001', 'INVALID_SHIPMENT_TRACKING_EVENTS_PURGE_LIMIT', 'purge: a limit of 0 is refused');
select throws_ok($$select internal.fn_purge_shipment_tracking_events(10001)$$,
  'P0001', 'INVALID_SHIPMENT_TRACKING_EVENTS_PURGE_LIMIT', 'purge: a limit of 10001 is refused');
select throws_ok($$select internal.fn_purge_shipment_tracking_events(null)$$,
  'P0001', 'INVALID_SHIPMENT_TRACKING_EVENTS_PURGE_LIMIT', 'purge: a NULL limit is refused');
select lives_ok($$select internal.fn_purge_shipment_tracking_events(10000)$$,
  'purge: a limit of 10000 is accepted');

select is_empty(
  $$select r.role_name from (values ('anon'), ('authenticated'), ('service_role')) as r(role_name)
    where has_function_privilege(r.role_name, 'internal.fn_purge_shipment_tracking_events(integer)', 'EXECUTE')
       or has_function_privilege(r.role_name, 'internal.fn_set_shipment_closed_at()', 'EXECUTE')$$,
  'no client role, service_role included, can execute the purge or the trigger function');

-- 3. What is deleted and what stays ---------------------------------------------
-- Shipments 3 to 13, all open while their disputes are created:
--   c03 closed 7 years ago, 1 old event: deleted first.
--   c04 closed 5 years and 1 second ago, 2 old events: deleted.
--   c05 closed exactly 5 years ago: kept (boundary).
--   c06 closed 6 years ago, one event received 4 years ago: all its events kept.
--   c07 closed 6 years ago, open dispute on the shipment: kept.
--   c08 closed 6 years ago, resolved dispute: deleted.
--   c09 closed 6 years ago, order-level dispute under review, no shipment_id: kept.
--   c10 completed before T4 (closed_at NULL, L16): kept.
--   c11 still shipped: kept.
--   c12 closed 6 years ago, rejected dispute, its event linked to an open
--       dispute of another order: kept.
--   c13 closed 6 years ago, one event received exactly 5 years ago: all its
--       events kept (boundary of the recent-event hold).
insert into public.shipments (id, order_id, seller_id, status, stripe_payment_intent_id)
select pg_temp.sid(n), ('e6000000-0000-4000-8000-0000000b00' || lpad(n::text, 2, '0'))::uuid,
  'e6000000-0000-4000-8000-000000000002', 'shipped', 'pi_test_step_' || n
from generate_series(3, 13) as n;

-- Disputes open on a shipment, as fn_notify_dispute_opened requires; the
-- order-level ones (shipment_id NULL) drop it afterwards.
select set_config('request.jwt.claims', '{"role": "service_role"}', true);
insert into public.disputes (id, order_id, buyer_id, seller_id, reason, description, shipment_id)
values
  ('e6000000-0000-4000-8000-0000000d0007', 'e6000000-0000-4000-8000-0000000b0007', 'e6000000-0000-4000-8000-000000000001',
    'e6000000-0000-4000-8000-000000000002', 'damaged', 'Open dispute', pg_temp.sid(7)),
  ('e6000000-0000-4000-8000-0000000d0008', 'e6000000-0000-4000-8000-0000000b0008', 'e6000000-0000-4000-8000-000000000001',
    'e6000000-0000-4000-8000-000000000002', 'damaged', 'Resolved dispute', pg_temp.sid(8)),
  ('e6000000-0000-4000-8000-0000000d0009', 'e6000000-0000-4000-8000-0000000b0009', 'e6000000-0000-4000-8000-000000000001',
    'e6000000-0000-4000-8000-000000000002', 'damaged', 'Order-level dispute', pg_temp.sid(9)),
  ('e6000000-0000-4000-8000-0000000d0012', 'e6000000-0000-4000-8000-0000000b0012', 'e6000000-0000-4000-8000-000000000001',
    'e6000000-0000-4000-8000-000000000002', 'damaged', 'Rejected dispute', pg_temp.sid(12)),
  ('e6000000-0000-4000-8000-0000000d0011', 'e6000000-0000-4000-8000-0000000b0011', 'e6000000-0000-4000-8000-000000000001',
    'e6000000-0000-4000-8000-000000000002', 'damaged', 'Open dispute elsewhere', pg_temp.sid(11));
update public.disputes set status = 'resolved' where id = 'e6000000-0000-4000-8000-0000000d0008';
update public.disputes set status = 'under_review', shipment_id = null where id = 'e6000000-0000-4000-8000-0000000d0009';
update public.disputes set shipment_id = null where id = 'e6000000-0000-4000-8000-0000000d0011';
update public.disputes set status = 'rejected' where id = 'e6000000-0000-4000-8000-0000000d0012';

insert into public.shipment_tracking_events (shipment_id, dispute_id, event_type, event_at, received_at, raw_status)
values
  (pg_temp.sid(3), null, 'in_transit', now() - interval '7 years', now() - interval '7 years', 'e03a'),
  (pg_temp.sid(4), null, 'in_transit', now() - interval '6 years', now() - interval '6 years', 'e04a'),
  (pg_temp.sid(4), null, 'delivered', now() - interval '5 years 1 day', now() - interval '5 years 1 day', 'e04b'),
  (pg_temp.sid(5), null, 'delivered', now() - interval '6 years', now() - interval '6 years', 'e05a'),
  (pg_temp.sid(6), null, 'delivered', now() - interval '6 years', now() - interval '6 years', 'e06a'),
  (pg_temp.sid(6), null, 'information', now() - interval '4 years', now() - interval '4 years', 'e06b'),
  (pg_temp.sid(7), null, 'delivered', now() - interval '6 years', now() - interval '6 years', 'e07a'),
  (pg_temp.sid(8), null, 'delivered', now() - interval '6 years', now() - interval '6 years', 'e08a'),
  (pg_temp.sid(9), null, 'delivered', now() - interval '6 years', now() - interval '6 years', 'e09a'),
  (pg_temp.sid(10), null, 'delivered', now() - interval '6 years', now() - interval '6 years', 'e10a'),
  (pg_temp.sid(11), null, 'in_transit', now() - interval '6 years', now() - interval '6 years', 'e11a'),
  (pg_temp.sid(12), 'e6000000-0000-4000-8000-0000000d0011', 'delivered', now() - interval '6 years', now() - interval '6 years', 'e12a'),
  (pg_temp.sid(13), null, 'delivered', now() - interval '6 years', now() - interval '6 years', 'e13a'),
  (pg_temp.sid(13), null, 'information', now() - interval '5 years', now() - interval '5 years', 'e13b');

-- Close them (the trigger stamps now()), then backdate the close with the
-- trigger off, since it ignores a direct closed_at write.
update public.shipments set status = 'completed' where id in (
  pg_temp.sid(3), pg_temp.sid(4), pg_temp.sid(5), pg_temp.sid(6), pg_temp.sid(7),
  pg_temp.sid(8), pg_temp.sid(9), pg_temp.sid(10), pg_temp.sid(12), pg_temp.sid(13));
update public.shipments set status = 'shipped' where id = pg_temp.sid(11);
alter table public.shipments disable trigger shipments_set_closed_at;
update public.shipments s set closed_at = now() - v.age
from (values (3, interval '7 years'), (4, interval '5 years 1 second'), (5, interval '5 years'),
  (6, interval '6 years'), (7, interval '6 years'), (8, interval '6 years'), (9, interval '6 years'),
  (12, interval '6 years'), (13, interval '6 years')) as v(n, age)
where s.id = pg_temp.sid(v.n);
update public.shipments set closed_at = null where id = pg_temp.sid(10);
alter table public.shipments enable trigger shipments_set_closed_at;

create function pg_temp.left_events() returns text[] language sql as $$
  select array_agg(e.raw_status order by e.raw_status)
  from public.shipment_tracking_events e
  where e.shipment_id::text like 'e6000000-%'
$$;

select is(internal.fn_purge_shipment_tracking_events(1), 1, 'purge: deletes at most the limit');
select is(pg_temp.left_events(),
  array['e04a', 'e04b', 'e05a', 'e06a', 'e06b', 'e07a', 'e08a', 'e09a', 'e10a', 'e11a', 'e12a', 'e13a', 'e13b'],
  'purge: the events of the oldest closed shipment go first');
select is(internal.fn_purge_shipment_tracking_events(100), 3, 'purge: returns the number of events deleted');
select is(pg_temp.left_events(),
  array['e05a', 'e06a', 'e06b', 'e07a', 'e09a', 'e10a', 'e11a', 'e12a', 'e13a', 'e13b'],
  'purge: closed more than 5 years ago with no hold, resolved dispute included, is deleted');
select ok('e05a' = any(pg_temp.left_events()), 'purge: a shipment closed exactly 5 years ago is kept');
select ok(array['e06a', 'e06b'] <@ pg_temp.left_events(),
  'purge: an event received in the last 5 years keeps every event of its shipment');
select ok(array['e13a', 'e13b'] <@ pg_temp.left_events(),
  'purge: an event received exactly 5 years ago keeps every event of its shipment');
select ok('e07a' = any(pg_temp.left_events()), 'purge: an open dispute on the shipment keeps its events');
select ok('e09a' = any(pg_temp.left_events()), 'purge: an open order-level dispute keeps the events');
select ok(array['e10a', 'e11a'] <@ pg_temp.left_events(),
  'purge: a shipment with no close (open, or closed before T4) keeps its events');
select ok('e12a' = any(pg_temp.left_events()), 'purge: an event linked to an open dispute is kept');
select is(internal.fn_purge_shipment_tracking_events(100), 0, 'purge: a second run deletes nothing');

-- 4. Index and job --------------------------------------------------------------
select is(
  (select indexdef from pg_indexes
   where schemaname = 'public' and indexname = 'shipments_closed_at_idx'),
  'CREATE INDEX shipments_closed_at_idx ON public.shipments USING btree (closed_at) WHERE (closed_at IS NOT NULL)',
  'a partial index on closed_at covers the purge');

select is(
  (select schedule || ' | ' || command || ' | ' || username || ' | ' || active::text
   from cron.job where jobname = 'purge-shipment-tracking-events'),
  '20 4 * * * | select internal.fn_purge_shipment_tracking_events(10000) | postgres | true',
  'the purge-shipment-tracking-events job runs the purge daily as postgres');

select * from finish();
rollback;
