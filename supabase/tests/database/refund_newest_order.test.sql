-- An operation's newest refund is the one recorded last (#648, P18b). public.refunds.created_at is
-- the inserting transaction's start time and id is a random uuid, so a transaction that started
-- earlier but inserted later sorts as older, and two refunds inserted in one transaction tie on
-- created_at with an arbitrary id tie-break. recorded_seq is the insertion order; the readers
-- fn_get_shipment_cancellation_summary and fn_get_shipment_cancellation_recovery and the
-- resolution writer fn_resolve_shipment_cancellation_refund pick the operation's refund with the
-- highest recorded_seq. Each fixture inserts the newest refund last but gives it an older
-- created_at (or the same one, with the smallest id), so ordering by created_at, id gets it wrong.
-- Runs against the local database only: `supabase start`, then `bun run test:db`.
begin;
select plan(10);
\ir ../fixtures/money.psql

-- Users: 82000 seller, 82098 buyer, 82099 admin. Case n has order 82100 + n and shipment 82200 + n.
select pg_temp.money_user(82000);
select pg_temp.money_user(82098);
select pg_temp.money_user(82099, 'admin');

create function pg_temp.t(p_hours integer) returns timestamptz language sql as $$
  select '2026-11-01 12:00:00+00'::timestamptz + make_interval(hours => p_hours)
$$;
-- A shipment in p_status and its started buyer operation.
create function pg_temp.op(p_case integer, p_status public.order_status default 'paid') returns void
language plpgsql as $$
begin
  perform pg_temp.money_shipment(82100 + p_case, 82200 + p_case, 82000, 82098, p_status);
  insert into public.shipment_cancellation_operations (
    shipment_id, order_id, source, actor_id, reason, claim_token, claim_expires_at,
    external_started_at, refund_request, cancellation_loss_cents)
  values (pg_temp.mu(82200 + p_case), pg_temp.mu(82100 + p_case), 'buyer', pg_temp.mu(82098),
    'newest order test', gen_random_uuid(), now() - interval '1 day', pg_temp.t(-10),
    jsonb_build_object('payment_intent', 'pi_test_' || (82100 + p_case), 'amount', 11000), 300);
end $$;
-- A cancellation refund of the case's operation. p_created_hours NULL keeps the default created_at
-- (the transaction start, the same for every insert of this file); p_id NULL keeps a random id.
create function pg_temp.refund(p_case integer, p_stripe_id text, p_status text, p_hours integer,
  p_created_hours integer, p_id uuid default null) returns void language sql as $$
  insert into public.refunds (id, stripe_refund_id, stripe_payment_intent_id, amount_cents, purpose, shipment_id,
    cancellation_operation_id, status, status_updated_at, created_at)
  values (coalesce(p_id, gen_random_uuid()), p_stripe_id, 'pi_test_' || (82100 + p_case), 11000, 'cancellation',
    pg_temp.mu(82200 + p_case), pg_temp.mu(82200 + p_case), p_status::public.refund_status, pg_temp.t(p_hours),
    coalesce(pg_temp.t(p_created_hours), now()))
$$;
create function pg_temp.summ(p_case integer) returns text language plpgsql as $$
declare
  v text;
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', pg_temp.mu(82098), 'role', 'authenticated')::text, true);
  set local role authenticated;
  select string_agg(s.refund_state || '|' || coalesce(s.refund_updated_at::text, '-'), ',')
  into v from public.fn_get_shipment_cancellation_summary(pg_temp.mu(82200 + p_case)) s;
  reset role;
  return v;
end $$;
create function pg_temp.recovery(p_case integer) returns text language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '{"role": "service_role"}', true);
  return (select r ->> 'refund_id' || ':' || (r ->> 'refund_status')
    from public.fn_get_shipment_cancellation_recovery(pg_temp.mu(82200 + p_case)) r);
end $$;

-- 1 and 2: the summary. 1: a succeeded refund recorded first with the newer created_at, then a
-- failed one with an older created_at. 2: three refunds in one transaction (same created_at); the
-- last one recorded has the smallest id.
select pg_temp.op(n) from generate_series(1, 4) n;
select pg_temp.refund(1, 're_n1a', 'failed', -7, -3);
select pg_temp.refund(1, 're_n1b', 'failed', -6, -9);
select pg_temp.refund(2, 're_n2a', 'failed', -6, null, 'ffffffff-ffff-4fff-bfff-ffffffffff02');
select pg_temp.refund(2, 're_n2b', 'failed', -5, null, '88888888-8888-4888-8888-888888888888');
select pg_temp.refund(2, 're_n2c', 'pending', -2, null, '00000000-0000-4000-8000-000000000001');
select is(pg_temp.summ(1), 'delayed|' || pg_temp.t(-6),
  'summary: the refund recorded last decides the time, even with an older created_at');
select is(pg_temp.summ(2), 'processing|' || pg_temp.t(-2),
  'summary: among refunds recorded in one transaction, the one recorded last decides the state');

-- 3 and 4: the recovery read, with the same two shapes.
select pg_temp.refund(3, 're_n3a', 'failed', -7, -3);
select pg_temp.refund(3, 're_n3b', 'pending', -6, -9);
select pg_temp.refund(4, 're_n4a', 'failed', -6, null, 'ffffffff-ffff-4fff-bfff-ffffffffff04'::uuid);
select pg_temp.refund(4, 're_n4b', 'pending', -2, null, '00000000-0000-4000-8000-000000000002'::uuid);
select is(pg_temp.recovery(3), 're_n3b:pending',
  'recovery: the refund recorded last is returned, even with an older created_at');
select is(pg_temp.recovery(4), 're_n4b:pending',
  'recovery: among refunds recorded in one transaction, the one recorded last is returned');

-- 5 and 6: the resolution names the refund recorded last. The shipments are already cancelled, so
-- resolving records the resolution and completes nothing else. The operation columns name the last
-- refund too, as the writers keep them until P22.
select pg_temp.op(5, 'cancelled');
select pg_temp.op(6, 'cancelled');
select pg_temp.refund(5, 're_n5a', 'failed', -7, -3);
select pg_temp.refund(5, 're_n5b', 'failed', -6, -9);
select pg_temp.refund(6, 're_n6a', 'canceled', -6, null, 'ffffffff-ffff-4fff-bfff-ffffffffff06'::uuid);
select pg_temp.refund(6, 're_n6b', 'failed', -2, null, '00000000-0000-4000-8000-000000000003'::uuid);
update public.shipment_cancellation_operations
  set refund_id = 're_n' || n || 'b', refund_status = 'failed', refund_status_updated_at = pg_temp.t(-2)
  from generate_series(5, 6) n where shipment_id = pg_temp.mu(82200 + n);
select set_config('request.jwt.claims', '{"role": "service_role"}', true);
select public.fn_resolve_shipment_cancellation_refund(pg_temp.mu(82200 + n), pg_temp.mu(82099), 'SPEI-' || n)
  from generate_series(5, 6) n;
select is(
  (select r.stripe_refund_id from public.shipment_refund_resolutions x join public.refunds r on r.id = x.refund_id
   where x.shipment_id = pg_temp.mu(82205)),
  're_n5b', 'resolution: names the refund recorded last, even with an older created_at');
select is(
  (select r.stripe_refund_id from public.shipment_refund_resolutions x join public.refunds r on r.id = x.refund_id
   where x.shipment_id = pg_temp.mu(82206)),
  're_n6b', 'resolution: among refunds recorded in one transaction, names the one recorded last');

-- 7 to 10: recorded_seq is assigned by the database and never changes.
select is((select attidentity::text from pg_attribute
   where attrelid = 'public.refunds'::regclass and attname = 'recorded_seq' and not attisdropped),
  'a', 'recorded_seq is GENERATED ALWAYS AS IDENTITY');
select throws_ok($$update public.refunds set recorded_seq = default where stripe_refund_id = 're_n1a'$$,
  'P0001', 'only status, failure_reason and status_updated_at of a refund can change',
  'the refund guard refuses a new recorded_seq');
select throws_ok($$update public.refunds set recorded_seq = 1 where stripe_refund_id = 're_n1a'$$,
  '428C9', null, 'recorded_seq cannot be set to a chosen value');
select is(
  (select bool_or(has_sequence_privilege(r, 'public.refunds_recorded_seq_seq', p))
   from unnest(array['anon', 'authenticated', 'service_role']) r, unnest(array['USAGE', 'SELECT', 'UPDATE']) p),
  false, 'no client role or service_role can draw from or setval the recorded_seq sequence');

select * from finish();
rollback;
