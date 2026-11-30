-- Verifier regression probes for the write-both cancellation refund writers (P8, P9).
-- Test 6 expects REFUND_IDENTITY_MISMATCH until P22, which changes it to
-- REFUND_ID_ALREADY_LINKED.
begin;
select plan(7);
\ir ../fixtures/money.psql
select pg_temp.money_user(95001); select pg_temp.money_user(95002); select pg_temp.money_user(95003, 'admin');
select pg_temp.money_shipment(n + 100, n, 95001, 95002, 'paid') from generate_series(95111, 95117) as n;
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
create function pg_temp.ev(p_n int, p_refund text, p_status text, p_evt text, p_created timestamptz default null)
returns jsonb language sql as $$
  select public.fn_apply_shipment_cancellation_refund_event(pg_temp.mu(p_n), p_refund,
    (select stripe_payment_intent_id from public.shipments where id = pg_temp.mu(p_n)), 11000, p_status,
    case when p_status = 'failed' then 'expired_or_canceled_card' end, p_evt, p_created) $$;
create function pg_temp.rec(p_n int, p_refund text, p_status text, p_evt text) returns jsonb language sql as $$
  select public.fn_record_shipment_cancellation_refund(pg_temp.mu(p_n), p_refund,
    (select stripe_payment_intent_id from public.shipments where id = pg_temp.mu(p_n)), 11000, p_status,
    case when p_status = 'failed' then 'expired_or_canceled_card' end, p_evt) $$;
select set_config('request.jwt.claims', '{"role": "service_role"}', true);
select pg_temp.start_cancel(n) from generate_series(95111, 95117) as n;
select pg_temp.ev(95111, 're_v1', 'requires_action', 'evt_v1a', '2026-11-01');
select pg_temp.ev(95111, 're_v1', 'pending', 'evt_v1b', '2026-11-02');
select is((select string_agg(coalesce(e.from_status::text, '') || '>' || e.to_status || '@' || e.stripe_event_id || '#'
    || to_char(e.stripe_created at time zone 'UTC', 'YYYY-MM-DD'), ',' order by e.recorded_at)
  from internal.refund_events e join public.refunds r on r.id = e.refund_id where r.cancellation_operation_id = pg_temp.mu(95111)),
  '>requires_action@evt_v1a#2026-11-01,requires_action>pending@evt_v1b#2026-11-02', 'each event keeps its Stripe event id and created time');
select pg_temp.ev(95112, 're_v2', 'pending', 'evt_v2');
select is(pg_temp.ev(95112, 're_v2', 'succeeded', 'evt_v2')->>'outcome'
    || ':' || (select refund_status from public.shipment_cancellation_operations where shipment_id = pg_temp.mu(95112))
    || ':' || (select status::text from public.refunds where cancellation_operation_id = pg_temp.mu(95112)),
  'unchanged:pending:pending', 'a repeated event id carrying a forward status changes neither copy');
select pg_temp.ev(95113, 're_v3', 'pending', 'evt_v3a');
select pg_temp.ev(95113, 're_v3', 'failed', 'evt_v3b');
select public.fn_resolve_shipment_cancellation_refund(pg_temp.mu(95113), pg_temp.mu(95003), 'SPEI-V3');
select is(pg_temp.rec(95113, 're_v3', 'succeeded', 'evt_v3c')->>'changed', 'false', 'a direct record on a resolved operation changes nothing');
select is((select count(*) from internal.refund_events e join public.refunds r on r.id = e.refund_id
    where r.cancellation_operation_id = pg_temp.mu(95113)) || ':'
    || (select status::text from public.refunds where cancellation_operation_id = pg_temp.mu(95113)),
  '2:failed', 'the resolved operation keeps its two events and its failed refund');
select throws_ok($$select pg_temp.ev(95115, 're_v5', 'pending', '   ')$$, 'P0001', 'INVALID_STRIPE_EVENT_ID', 'a blank event id is refused');
select pg_temp.money_dispute(95501, 95116, 'open');
select internal.fn_append_refund_event('re_v6', 'pi_test_95216', 11000, 'dispute', 'pending', 'probe',
  pg_temp.mu(95116), null, pg_temp.mu(95501));
select throws_ok($$select pg_temp.ev(95117, 're_v6', 'pending', null)$$, 'P0001', 'REFUND_IDENTITY_MISMATCH',
  'a cancellation never takes a dispute refund''s Stripe id');
select is((select count(*) from public.refunds where cancellation_operation_id = pg_temp.mu(95117)), 0::bigint, 'and records nothing');
select * from finish();
rollback;
