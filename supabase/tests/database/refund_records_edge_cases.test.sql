-- Edge cases of cancellation refund records (#648): redelivered events, corrections,
-- foreign event or refund ids, a 0 amount, and an escalated operation resolved without a refund.
-- Each case also checks the operation's newest refund record, which the writers fill alone since P22c.
-- Runs against the local database only: `supabase start`, then `bun run test:db`.
begin;
select plan(12);
\ir ../fixtures/money.psql
select pg_temp.money_user(94001); select pg_temp.money_user(94002); select pg_temp.money_user(94003, 'admin');
select pg_temp.money_shipment(94201, 94101, 94001, 94002, 'paid');
select pg_temp.money_shipment(94202, 94102, 94001, 94002, 'paid');
select pg_temp.money_shipment(94203, 94103, 94001, 94002, 'paid');
create function pg_temp.start_cancel(p_n integer) returns void language plpgsql as $$
declare v_ship public.shipments%rowtype; v_buyer uuid; v_claim jsonb;
begin
  select * into v_ship from public.shipments where id = pg_temp.mu(p_n);
  select buyer_id into v_buyer from public.orders where id = v_ship.order_id;
  v_claim := public.fn_claim_shipment_cancellation(v_ship.id, v_ship.order_id, v_buyer, 'buyer', 'Changed my mind');
  perform public.fn_start_shipment_cancellation_refund(v_ship.id, (v_claim->>'claim_token')::uuid,
    jsonb_build_object('payment_intent', v_ship.stripe_payment_intent_id, 'amount', 11000, 'reason', 'requested_by_customer',
      'metadata', jsonb_build_object('shipment_id', v_ship.id::text, 'order_id', v_ship.order_id::text,
        'caller_role', 'buyer', 'reason', 'Changed my mind', 'seguro_share_cents', 500)), 0);
end $$;
create function pg_temp.ev(p_n int, p_refund text, p_status text, p_evt text, p_amount bigint default 11000)
returns jsonb language sql as $$
  select public.fn_apply_shipment_cancellation_refund_event(pg_temp.mu(p_n), p_refund,
    (select stripe_payment_intent_id from public.shipments where id = pg_temp.mu(p_n)), p_amount, p_status,
    case when p_status = 'failed' then 'expired_or_canceled_card' end, p_evt, null) $$;
create function pg_temp.events(p_n int) returns bigint language sql as $$
  select count(*) from internal.refund_events e join public.refunds r on r.id = e.refund_id
  where r.cancellation_operation_id = pg_temp.mu(p_n) $$;
-- The operation's newest refund record: stripe id|status|failure reason.
create function pg_temp.old(p_n int) returns text language sql as $$
  select coalesce(max(r.stripe_refund_id), '-') || '|' || coalesce(max(r.status::text), '-') || '|'
    || coalesce(max(r.failure_reason), '-')
  from (select * from public.refunds where cancellation_operation_id = pg_temp.mu(p_n)
    order by recorded_seq desc limit 1) r $$;
create function pg_temp.totals() returns text language sql as $$
  select (select count(*) from public.refunds) || ':' || (select count(*) from internal.refund_events) $$;
select set_config('request.jwt.claims', '{"role": "service_role"}', true);
select pg_temp.start_cancel(94101); select pg_temp.start_cancel(94102); select pg_temp.start_cancel(94103);

select pg_temp.ev(94101, 're_e1', 'succeeded', 'evt_e1');
select is(pg_temp.ev(94101, 're_e1', 'succeeded', 'evt_e1')->>'outcome' || ':' || pg_temp.events(94101),
  'unchanged:1', 'a redelivered event appends nothing');
select is(pg_temp.ev(94101, 're_e1', 'failed', 'evt_e2')->>'outcome'
    || ':' || (select status::text from public.shipments where id = pg_temp.mu(94101)) || ':' || pg_temp.events(94101),
  'failed_after_cancellation:cancelled:2', 'succeeded to failed after cancellation appends one event and keeps the shipment cancelled');
select pg_temp.ev(94101, 're_e1', 'failed', 'evt_e2');
select is((select count(*) from public.notifications where event_kind = 'shipment.refund_failed'
    and event_payload->>'shipment_id' = pg_temp.mu(94101)::text), 1::bigint, 'a redelivered failure adds no second notice');
select is(pg_temp.ev(94101, 're_e1', 'succeeded', 'evt_e3')->>'refund_status' || ':' || pg_temp.events(94101),
  'failed:2', 'a backward report after failed appends nothing');
select is(pg_temp.old(94101) || ' ' || (select r.status || '|' || r.failure_reason from public.refunds r
    where r.cancellation_operation_id = pg_temp.mu(94101)),
  're_e1|failed|expired_or_canceled_card failed|expired_or_canceled_card',
  'the newest refund record holds the correction');
create table pg_temp.totals_before as select pg_temp.totals() as v;
select throws_ok($$select pg_temp.ev(94102, 're_e2', 'pending', 'evt_e1')$$, 'P0001', 'REFUND_EVENT_MISMATCH',
  'an event id of another refund is refused');
select is((select count(*) from public.refunds where cancellation_operation_id = pg_temp.mu(94102)), 0::bigint,
  'the refused event left no refund row');
select throws_ok($$select pg_temp.ev(94102, 're_e1', 'pending', null)$$, 'P0001', 'REFUND_ID_ALREADY_LINKED',
  'a refund of another operation is refused');
select throws_ok($$select pg_temp.ev(94102, 're_e3', 'pending', null, 0)$$, 'P0001', 'REFUND_AMOUNT_MISMATCH',
  'a 0 amount never matches the frozen request');
select is(pg_temp.old(94102) || ' ' || pg_temp.totals(), '-|-|- ' || (select v from pg_temp.totals_before),
  'the refused reports left the operation without a refund and appended nothing anywhere');
select public.fn_escalate_shipment_cancellation(pg_temp.mu(94103), 'refund_not_found');
select public.fn_resolve_shipment_cancellation_refund(pg_temp.mu(94103), pg_temp.mu(94003), 'SPEI-1');
select is(pg_temp.ev(94103, 're_e4', 'succeeded', 'evt_e4')->>'outcome'
    || ':' || (select count(*) from public.refunds where cancellation_operation_id = pg_temp.mu(94103)),
  'after_resolution:0', 'an event after a resolution without a refund records nothing');
select is(pg_temp.old(94103) || ' ' || (select status::text from public.shipments where id = pg_temp.mu(94103))
    || ' ' || (select count(*) from internal.refund_events where stripe_event_id = 'evt_e4'),
  '-|-|- cancelled 0', 'the resolved operation kept no refund columns and no event id, and the resolution cancelled the shipment');
select * from finish();
rollback;
