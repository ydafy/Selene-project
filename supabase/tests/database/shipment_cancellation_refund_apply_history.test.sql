-- Cancellation refund history through the webhook path (#648, P9):
-- fn_apply_shipment_cancellation_refund_event passes the Stripe event id and time to
-- fn_record_shipment_cancellation_refund, so public.refunds and internal.refund_events
-- keep the event that reported each status (since P22c only there, not in the operation's
-- refund columns). A redelivered event and a report on a resolved operation append nothing
-- (docs/specs/money-core.md, "Refund status machine").
-- Runs against the local database only: `supabase start`, then `bun run test:db`.
begin;
select plan(18);
\ir ../fixtures/money.psql

-- Users: 67001 seller, 67002 buyer, 67003 admin.
select pg_temp.money_user(67001);
select pg_temp.money_user(67002);
select pg_temp.money_user(67003, 'admin');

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

-- The webhook RPC for shipment p_n with the shipment's payment intent.
create function pg_temp.apply(p_n integer, p_refund text, p_status text, p_reason text default null,
  p_event text default null, p_created timestamptz default null)
returns jsonb language sql as $$
  select public.fn_apply_shipment_cancellation_refund_event(pg_temp.mu(p_n), p_refund,
    (select stripe_payment_intent_id from public.shipments where id = pg_temp.mu(p_n)),
    11000, p_status, p_reason, p_event, p_created)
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

-- The operation's refunds rows: stripe id|intent|amount|purpose|status|reason.
create function pg_temp.refunds_of(p_n integer) returns text language sql as $$
  select coalesce(string_agg(r.stripe_refund_id || '|' || r.stripe_payment_intent_id || '|' || r.amount_cents
      || '|' || r.purpose || '|' || r.status || '|' || coalesce(r.failure_reason, '-'),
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

-- Everything an event can change on shipment p_n: the refund records, the shipment,
-- its listing and the buyer notices.
create function pg_temp.state(p_n integer) returns text language sql as $$
  select pg_temp.old(p_n) || ' ' || coalesce((pg_temp.newest(p_n)).status_updated_at::text, '-')
    || ' ' || pg_temp.refunds_of(p_n) || ' ' || pg_temp.events_of(p_n)
    || ' ' || (select s.status::text || '|' || p.status::text from public.shipments s
      join public.products p on p.id = s.id where s.id = pg_temp.mu(p_n))
    || ' ' || (select count(*) from public.notifications n where n.event_payload->>'shipment_id' = pg_temp.mu(p_n)::text)
$$;

create function pg_temp.totals() returns text language sql as $$
  select (select count(*) from public.refunds) || ':' || (select count(*) from internal.refund_events)
    || ':' || (select count(*) from public.notifications)
$$;

create table pg_temp.before (n integer primary key, v text);

-- 67101 a failure reported by a webhook, then redelivered; 67102 a redelivered event id
-- with another status; 67103 a success that completes the cancellation; 67104 a foreign
-- event id; 67105 resolved after a failed refund.
select pg_temp.money_shipment(67200 + n, 67100 + n, 67001, 67002, 'paid') from generate_series(1, 5) n;
select set_config('request.jwt.claims', '{"role": "service_role"}', true);
select pg_temp.start_cancel(67100 + n) from generate_series(1, 5) n;

-- 1. Signature ---------------------------------------------------------------------
select is(
  (select string_agg(pg_get_function_identity_arguments(p.oid), ' / ')
   from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'fn_apply_shipment_cancellation_refund_event'),
  'p_shipment_id uuid, p_refund_id text, p_payment_intent_id text, p_amount_cents bigint, p_status text, '
    || 'p_failure_reason text, p_stripe_event_id text, p_stripe_created timestamp with time zone',
  'apply: one function, which takes the Stripe event id and time');

-- 2. A webhook failure records its event in the history ----------------------------
select public.fn_record_shipment_cancellation_refund(pg_temp.mu(67101), 're_67101', 'pi_test_67201', 11000, 'pending');
select is(pg_temp.apply(67101, 're_67101', 'failed', 'lost_or_stolen_card', 'evt_67101_1', '2026-11-02 09:00:00+00'),
  ('{"refund_id": "re_67101", "refund_status": "failed", "refund_failure_reason": "lost_or_stolen_card", '
    || '"amount_owed_cents": 11000, "outcome": "failed_before_cancellation"}')::jsonb,
  'apply: a webhook failure returns the failed refund and the outcome');
select is(pg_temp.old(67101), 're_67101|failed|lost_or_stolen_card|true',
  'apply: the operation''s newest refund follows the event');
select is(pg_temp.refunds_of(67101), 're_67101|pi_test_67201|11000|cancellation|failed|lost_or_stolen_card',
  'apply: the refund row follows the event, still one row');
select is(pg_temp.events_of(67101),
  '>pending:-:fn_record_shipment_cancellation_refund:-:-,'
    || 'pending>failed:lost_or_stolen_card:fn_record_shipment_cancellation_refund:evt_67101_1:2026-11-02 09:00:00+00',
  'apply: the history keeps the create answer without an event id and the webhook event with its id and time');

-- 3. A redelivered event appends nothing -------------------------------------------
insert into pg_temp.before values (67101, pg_temp.state(67101));
select is(pg_temp.apply(67101, 're_67101', 'failed', 'lost_or_stolen_card', 'evt_67101_1', '2026-11-02 09:00:00+00'),
  ('{"refund_id": "re_67101", "refund_status": "failed", "refund_failure_reason": "lost_or_stolen_card", '
    || '"amount_owed_cents": 11000, "outcome": "failed_before_cancellation"}')::jsonb,
  'apply: a redelivered failure reports again with the same response');
select is(pg_temp.state(67101), (select v from pg_temp.before where n = 67101),
  'apply: the redelivery changed neither copy, appended no event and added no notice');

select pg_temp.apply(67102, 're_67102', 'pending', null, 'evt_67102_1', '2026-11-02 10:00:00+00');
insert into pg_temp.before values (67102, pg_temp.state(67102));
select is(pg_temp.apply(67102, 're_67102', 'succeeded', null, 'evt_67102_1', '2026-11-02 10:00:00+00'),
  ('{"refund_id": "re_67102", "refund_status": "pending", "refund_failure_reason": null, '
    || '"amount_owed_cents": 11000, "outcome": "unchanged"}')::jsonb,
  'apply: an event id already recorded reports unchanged, even with an allowed status');
select is(pg_temp.state(67102), (select v from pg_temp.before where n = 67102),
  'apply: the redelivered event id left the refund, the shipment and the listing as they were');
select is(pg_temp.old(67102) || ' ' || pg_temp.events_of(67102)
    || ' ' || (select status::text from public.shipments where id = pg_temp.mu(67102)),
  're_67102|pending|-|true >pending:-:fn_record_shipment_cancellation_refund:evt_67102_1:2026-11-02 10:00:00+00 paid',
  'apply: the first event keeps its id and time and the shipment stays paid');

-- 4. A webhook success completes the cancellation and records its event ------------
select is(pg_temp.apply(67103, 're_67103', 'succeeded', null, 'evt_67103_1', '2026-11-02 11:00:00+00'),
  ('{"refund_id": "re_67103", "refund_status": "succeeded", "refund_failure_reason": null, '
    || '"amount_owed_cents": 11000, "outcome": "completed"}')::jsonb,
  'apply: a webhook success completes the cancellation');
select is(pg_temp.old(67103) || ' ' || pg_temp.refunds_of(67103) || ' ' || pg_temp.events_of(67103)
    || ' ' || (select status::text from public.shipments where id = pg_temp.mu(67103)),
  're_67103|succeeded|-|true re_67103|pi_test_67203|11000|cancellation|succeeded|- '
    || '>succeeded:-:fn_record_shipment_cancellation_refund:evt_67103_1:2026-11-02 11:00:00+00 cancelled',
  'apply: the refund holds the success, the history its event, and the shipment is cancelled');

-- 5. A foreign event id is refused and changes nothing -----------------------------
insert into pg_temp.before values (67104, pg_temp.state(67104)), (0, pg_temp.totals());
select throws_ok($$select pg_temp.apply(67104, 're_67104', 'pending', null, 'evt_67101_1')$$, 'P0001',
  'REFUND_EVENT_MISMATCH', 'apply: an event id recorded for another refund is refused');
select is(pg_temp.state(67104) || ' ' || pg_temp.totals(),
  (select v from pg_temp.before where n = 67104) || ' ' || (select v from pg_temp.before where n = 0),
  'apply: the refused event left no refund, no event, and no notice');

-- 6. A resolved operation takes no event -------------------------------------------
select pg_temp.apply(67105, 're_67105', 'failed', 'expired_or_canceled_card', 'evt_67105_1');
select public.fn_resolve_shipment_cancellation_refund(pg_temp.mu(67105), pg_temp.mu(67003), 'SPEI-67105');
insert into pg_temp.before values (67105, pg_temp.state(67105));
delete from pg_temp.before where n = 0;
insert into pg_temp.before values (0, pg_temp.totals());
select is(pg_temp.apply(67105, 're_67105', 'succeeded', null, 'evt_67105_2', '2026-11-03 09:00:00+00'),
  ('{"refund_id": "re_67105", "refund_status": "succeeded", "refund_failure_reason": null, '
    || '"amount_owed_cents": 11000, "resolution_reference": "SPEI-67105", "outcome": "after_resolution"}')::jsonb,
  'apply: an event after a resolution returns after_resolution with the reference');
select is(pg_temp.apply(67105, 're_67105', 'failed', 'expired_or_canceled_card', 'evt_67105_3'),
  ('{"refund_id": "re_67105", "refund_status": "failed", "refund_failure_reason": "expired_or_canceled_card", '
    || '"amount_owed_cents": 11000, "outcome": "unchanged"}')::jsonb,
  'apply: the stored status after a resolution returns unchanged');
select is(pg_temp.state(67105) || ' ' || pg_temp.totals(),
  (select v from pg_temp.before where n = 67105) || ' ' || (select v from pg_temp.before where n = 0),
  'apply: the events on the resolved operation changed neither copy and appended nothing');
select is((select count(*) from internal.refund_events where stripe_event_id in ('evt_67105_2', 'evt_67105_3')), 0::bigint,
  'apply: the resolved operation kept neither reported event id');

select * from finish();
rollback;
