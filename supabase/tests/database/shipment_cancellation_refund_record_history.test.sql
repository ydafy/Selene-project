-- Cancellation refund history (#648, P8, P22c): fn_record_shipment_cancellation_refund records
-- the Stripe refund in public.refunds and internal.refund_events through
-- internal.fn_append_refund_event, with the webhook event id and time when one reported it.
-- Since P22c it no longer writes the refund columns of shipment_cancellation_operations.
-- A repeated call or a repeated event id appends nothing, and an operation resolved by
-- hand takes no new refund (docs/specs/money-core.md, "Refund status machine").
-- Runs against the local database only: `supabase start`, then `bun run test:db`.
begin;
select plan(24);
\ir ../fixtures/money.psql

-- Users: 65001 seller, 65002 buyer, 65003 admin.
select pg_temp.money_user(65001);
select pg_temp.money_user(65002);
select pg_temp.money_user(65003, 'admin');

-- Claims shipment p_n for the buyer and starts its refund of 11000 cents.
create function pg_temp.start_cancel(p_n integer) returns void language plpgsql as $$
declare
  v_ship public.shipments%rowtype;
  v_buyer uuid;
  v_claim jsonb;
begin
  select * into v_ship from public.shipments where id = pg_temp.mu(p_n);
  select buyer_id into v_buyer from public.orders where id = v_ship.order_id;
  v_claim := public.fn_claim_shipment_cancellation(v_ship.id, v_ship.order_id, v_buyer, 'buyer', 'Changed my mind');
  perform public.fn_start_shipment_cancellation_refund(v_ship.id, (v_claim->>'claim_token')::uuid,
    jsonb_build_object('payment_intent', v_ship.stripe_payment_intent_id, 'amount', 11000,
      'reason', 'requested_by_customer',
      'metadata', jsonb_build_object('shipment_id', v_ship.id::text, 'order_id', v_ship.order_id::text,
        'caller_role', 'buyer', 'reason', 'Changed my mind', 'seguro_share_cents', 500)),
    0);
end $$;

-- The record RPC for shipment p_n with the shipment's payment intent.
create function pg_temp.rec(p_n integer, p_refund text, p_status text, p_reason text default null,
  p_event text default null, p_created timestamptz default null, p_amount bigint default 11000)
returns jsonb language sql as $$
  select public.fn_record_shipment_cancellation_refund(pg_temp.mu(p_n), p_refund,
    (select stripe_payment_intent_id from public.shipments where id = pg_temp.mu(p_n)),
    p_amount, p_status, p_reason, p_event, p_created)
$$;

-- The operation's newest refund record: stripe id|status|failure reason|status time set.
create function pg_temp.newest(p_n integer) returns public.refunds language sql as $$
  select * from public.refunds r where r.cancellation_operation_id = pg_temp.mu(p_n)
  order by r.recorded_seq desc limit 1
$$;
create function pg_temp.old(p_n integer) returns text language sql as $$
  select coalesce(r.stripe_refund_id, '-') || '|' || coalesce(r.status::text, '-') || '|'
    || coalesce(r.failure_reason, '-') || '|' || (r.status_updated_at is not null)
  from pg_temp.newest(p_n) r
$$;

-- The operation's refunds rows: stripe id|intent|amount|purpose|shipment|operation|no dispute|status|reason.
create function pg_temp.refunds_of(p_n integer) returns text language sql as $$
  select coalesce(string_agg(r.stripe_refund_id || '|' || r.stripe_payment_intent_id || '|' || r.amount_cents
      || '|' || r.purpose || '|' || (r.shipment_id = pg_temp.mu(p_n)) || '|'
      || (r.cancellation_operation_id = pg_temp.mu(p_n)) || '|' || (r.dispute_id is null) || '|'
      || r.status || '|' || coalesce(r.failure_reason, '-'),
      ',' order by r.created_at, r.id), '-')
  from public.refunds r where r.cancellation_operation_id = pg_temp.mu(p_n)
$$;

-- The history of the operation's refunds: from>to:reason:recorded_by:event id:event time.
create function pg_temp.events_of(p_n integer) returns text language sql as $$
  select coalesce(string_agg(coalesce(e.from_status::text, '') || '>' || e.to_status || ':'
      || coalesce(e.failure_reason, '-') || ':' || e.recorded_by || ':' || coalesce(e.stripe_event_id, '-')
      || ':' || coalesce(e.stripe_created::text, '-'), ',' order by e.recorded_at, e.id), '-')
  from internal.refund_events e join public.refunds r on r.id = e.refund_id
  where r.cancellation_operation_id = pg_temp.mu(p_n)
$$;

-- Everything a call can change on shipment p_n, to prove a call changed nothing.
create function pg_temp.state(p_n integer) returns text language sql as $$
  select pg_temp.old(p_n) || ' ' || coalesce((pg_temp.newest(p_n)).status_updated_at::text, '-')
    || ' ' || pg_temp.refunds_of(p_n) || ' ' || pg_temp.events_of(p_n)
    || ' ' || (select s.status::text from public.shipments s where s.id = pg_temp.mu(p_n))
$$;

create function pg_temp.totals() returns text language sql as $$
  select (select count(*) from public.refunds) || ':' || (select count(*) from internal.refund_events)
$$;

-- 65101 a refund through its lifecycle; 65102 a replay; 65103 a redelivered event;
-- 65104 a foreign event id; 65105 escalated and resolved without a refund;
-- 65106 resolved with a failed refund.
select pg_temp.money_shipment(65200 + n, 65100 + n, 65001, 65002, 'paid') from generate_series(1, 6) n;
select set_config('request.jwt.claims', '{"role": "service_role"}', true);
select pg_temp.start_cancel(65100 + n) from generate_series(1, 6) n;

-- 1. Signature ---------------------------------------------------------------------
select is(
  (select string_agg(pg_get_function_identity_arguments(p.oid), ' / ')
   from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'fn_record_shipment_cancellation_refund'),
  'p_shipment_id uuid, p_refund_id text, p_payment_intent_id text, p_amount_cents bigint, p_status text, '
    || 'p_failure_reason text, p_stripe_event_id text, p_stripe_created timestamp with time zone',
  'record: one function, which takes the Stripe event id and time');
select is(
  public.fn_record_shipment_cancellation_refund(pg_temp.mu(65102), 're_65102', 'pi_test_65202', 11000, 'pending'),
  '{"refund_id": "re_65102", "refund_status": "pending", "refund_failure_reason": null, "changed": true}'::jsonb,
  'record: a call with the six earlier arguments still records the refund');

-- 2. First report and a transition ----------------------------------------------------
select is(pg_temp.rec(65101, 're_65101', 'pending'),
  '{"refund_id": "re_65101", "refund_status": "pending", "refund_failure_reason": null, "changed": true}'::jsonb,
  'record: a first report returns the recorded refund');
select is(pg_temp.old(65101), 're_65101|pending|-|true', 'record: the operation''s newest refund is the reported one');
select is(pg_temp.refunds_of(65101), 're_65101|pi_test_65201|11000|cancellation|true|true|true|pending|-',
  'record: the first report inserts one cancellation refund with the frozen intent and amount');
select is(pg_temp.events_of(65101), '>pending:-:fn_record_shipment_cancellation_refund:-:-',
  'record: the first report appends one event from no status, without an event id');

select is(pg_temp.rec(65101, 're_65101', 'failed', '  card_declined ', 'evt_65101_1', '2026-11-02 09:00:00+00'),
  '{"refund_id": "re_65101", "refund_status": "failed", "refund_failure_reason": "card_declined", "changed": true}'::jsonb,
  'record: an allowed transition returns the new status and trimmed reason');
select is(pg_temp.old(65101), 're_65101|failed|card_declined|true', 'record: the newest refund follows the transition');
select is(pg_temp.refunds_of(65101), 're_65101|pi_test_65201|11000|cancellation|true|true|true|failed|card_declined',
  'record: the transition updates the refund row, still one row');
select is(pg_temp.events_of(65101),
  '>pending:-:fn_record_shipment_cancellation_refund:-:-,'
    || 'pending>failed:card_declined:fn_record_shipment_cancellation_refund:evt_65101_1:2026-11-02 09:00:00+00',
  'record: the transition appends one event with the Stripe event id and time');

-- 3. Repeats append nothing ----------------------------------------------------------
create table pg_temp.before (n integer primary key, v text);
insert into pg_temp.before select 65100 + n, pg_temp.state(65100 + n) from generate_series(1, 2) n;
select is(pg_temp.rec(65102, 're_65102', 'pending'),
  '{"refund_id": "re_65102", "refund_status": "pending", "refund_failure_reason": null, "changed": false}'::jsonb,
  'record: a replay of the same status returns changed false');
select is(pg_temp.rec(65101, 're_65101', 'failed', 'card_declined', 'evt_65101_1', '2026-11-02 09:00:00+00')->>'changed',
  'false', 'record: a redelivered terminal event returns changed false');
select is((select string_agg(pg_temp.state(n), ' / ' order by n) from pg_temp.before),
  (select string_agg(v, ' / ' order by n) from pg_temp.before),
  'record: the replays changed no refund and appended no event');

select pg_temp.rec(65103, 're_65103', 'pending', null, 'evt_65103_1');
select is(pg_temp.rec(65103, 're_65103', 'succeeded', null, 'evt_65103_1'),
  '{"refund_id": "re_65103", "refund_status": "pending", "refund_failure_reason": null, "changed": false}'::jsonb,
  'record: an event id already recorded for this refund reports nothing new, even with an allowed status');
select is(pg_temp.old(65103) || ' ' || pg_temp.refunds_of(65103) || ' ' || pg_temp.events_of(65103),
  're_65103|pending|-|true re_65103|pi_test_65203|11000|cancellation|true|true|true|pending|- '
    || '>pending:-:fn_record_shipment_cancellation_refund:evt_65103_1:-',
  'record: the redelivered event id left the refund and its one event unchanged');

-- 4. Rejected calls change nothing -------------------------------------------------
create table pg_temp.totals_before as select pg_temp.totals() as v;
select throws_ok($$select pg_temp.rec(65104, 're_65104', 'pending', null, 'evt_65103_1')$$, 'P0001',
  'REFUND_EVENT_MISMATCH', 'record: an event id recorded for another refund is refused');
select throws_ok($$select pg_temp.rec(65101, 're_other', 'failed', null, 'evt_65101_9')$$, 'P0001',
  'REFUND_ID_MISMATCH', 'record: another refund id on a recorded refund is still REFUND_ID_MISMATCH');
select throws_ok($$select pg_temp.rec(65104, 're_65104', 'pending', null, 'evt_65104_1', null, 11001)$$, 'P0001',
  'REFUND_AMOUNT_MISMATCH', 'record: an amount off the frozen request is still REFUND_AMOUNT_MISMATCH');
select is(pg_temp.old(65104) || ' ' || pg_temp.refunds_of(65104) || ' ' || pg_temp.totals(),
  '-|-|-|false - ' || (select v from pg_temp.totals_before),
  'record: the rejected calls left no refund row and no event');

-- 5. A resolved operation takes no new refund --------------------------------------
select public.fn_escalate_shipment_cancellation(pg_temp.mu(65105), 'refund_not_found');
select public.fn_resolve_shipment_cancellation_refund(pg_temp.mu(65105), pg_temp.mu(65003), 'SPEI-65105');
insert into pg_temp.before values (65105, pg_temp.state(65105));
delete from pg_temp.totals_before;
insert into pg_temp.totals_before select pg_temp.totals();
select is(pg_temp.rec(65105, 're_65105', 'succeeded', null, 'evt_65105_1'),
  '{"refund_id": null, "refund_status": null, "refund_failure_reason": null, "changed": false}'::jsonb,
  'record: an operation escalated and resolved without a refund returns changed false');
select is(pg_temp.state(65105) || ' ' || pg_temp.totals()
    || ' ' || (select o.refund_resolution_reference from public.shipment_cancellation_operations o
      where o.shipment_id = pg_temp.mu(65105)),
  (select v from pg_temp.before where n = 65105) || ' ' || (select v from pg_temp.totals_before) || ' SPEI-65105',
  'record: the report on the resolved operation recorded no refund, no event and kept the resolution');

select pg_temp.rec(65106, 're_65106', 'failed', 'lost_or_stolen_card');
select public.fn_resolve_shipment_cancellation_refund(pg_temp.mu(65106), pg_temp.mu(65003), 'SPEI-65106');
insert into pg_temp.before values (65106, pg_temp.state(65106));
select is(pg_temp.rec(65106, 're_65106', 'failed', 'lost_or_stolen_card', 'evt_65106_1'),
  '{"refund_id": "re_65106", "refund_status": "failed", "refund_failure_reason": "lost_or_stolen_card", "changed": false}'::jsonb,
  'record: a report on an operation resolved after a failed refund returns the stored refund, changed false');
select is(pg_temp.state(65106), (select v from pg_temp.before where n = 65106),
  'record: the report on the resolved operation appended no event');
select is((select count(*) from internal.refund_events where stripe_event_id in ('evt_65105_1', 'evt_65106_1')), 0::bigint,
  'record: neither resolved operation kept the reported event id');

select * from finish();
rollback;
