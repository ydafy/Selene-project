-- fn_start_shipment_cancellation_refund and fn_claim_overdue_payout_refund read the carrier
-- cancellation and review records (#648, P16): the preparing-timeout refund start and the
-- overdue claim's re-own guard read public.shipment_carrier_cancellations and
-- public.shipment_cancellation_reviews, not the carrier_* and review_* columns of
-- shipment_cancellation_operations (docs/specs/money-core.md, "Refund and cancellation
-- records" and "Code path changes"). Each fixture makes the two copies disagree, so only a
-- function that reads the records gets every answer right; the writers keep both copies
-- equal (P11, P12), and the carrier review tests cover that case.
-- The rule for an operation's reviews, whatever their number: a preparing-timeout refund
-- starts only when every review is refund_approved, and the carrier accepted or a review
-- approved the refund. The overdue claim never re-owns an operation that has a carrier
-- outcome or any review, whatever its resolution.
-- Runs against the local database only: `supabase start`, then `bun run test:db`.
begin;
select plan(17);
\ir ../fixtures/money.psql

-- Users: 77000 seller whose Stripe account was rejected, 77098 buyer, 77099 admin. Case n
-- has order 77100 + n and shipment 77200 + n, and its operation's claim token is
-- pg_temp.mu(77300 + n). Cases 1-9 start a preparing-timeout refund, 11-15 claim the
-- overdue payout refund of a completed shipment.
select pg_temp.money_user(77000);
select pg_temp.money_user(77098);
select pg_temp.money_user(77099, 'admin');
update public.profiles_private set stripe_account_id = 'acct_test_77000', stripe_onboarding_status = 'rejected'
where id = pg_temp.mu(77000);

-- A preparing-timeout operation with a live claim that never started. Cases 1-9 keep the
-- shipment preparing with a generated label; cases 11-15 complete it 40 days ago and let
-- the claim expire.
create function pg_temp.sale(p_case integer) returns void language plpgsql as $$
begin
  perform pg_temp.money_shipment(77100 + p_case, 77200 + p_case, 77000, 77098,
    case when p_case < 10 then 'preparing' else 'completed' end::public.order_status);
  if p_case < 10 then
    update public.shipments set label_generation_state = 'generated', label_provider_cost_cents = 8900
    where id = pg_temp.mu(77200 + p_case);
  else
    update public.shipments set completed_at = now() - interval '40 days', label_provider_cost_cents = 8900
    where id = pg_temp.mu(77200 + p_case);
  end if;
  insert into public.shipment_cancellation_operations (
    shipment_id, order_id, source, reason, claim_token, claim_expires_at)
  values (pg_temp.mu(77200 + p_case), pg_temp.mu(77100 + p_case), 'preparing_timeout', 'records test',
    pg_temp.mu(77300 + p_case),
    case when p_case < 10 then now() + interval '15 minutes' else now() - interval '1 day' end);
end $$;
-- The old copy: the operation's carrier_* and review_* columns.
create function pg_temp.old_carrier(p_case integer, p_outcome text) returns void language sql as $$
  update public.shipment_cancellation_operations set
    carrier_cancellation_outcome = p_outcome,
    carrier_cancellation_recorded_at = now(),
    carrier_balance_returned = case when p_outcome = 'accepted' then false end
  where shipment_id = pg_temp.mu(77200 + p_case)
$$;
create function pg_temp.old_review(p_case integer, p_resolution text) returns void language sql as $$
  update public.shipment_cancellation_operations set
    review_reason = 'carrier_refused',
    review_required_at = now() - interval '1 hour',
    review_resolution = p_resolution,
    review_resolved_at = case when p_resolution is not null then now() end,
    review_resolved_by = case when p_resolution is not null then pg_temp.mu(77099) end,
    review_resolution_note = case when p_resolution is not null then 'old copy' end
  where shipment_id = pg_temp.mu(77200 + p_case)
$$;
-- The new copy: the carrier cancellation row and review rows of the operation.
create function pg_temp.new_carrier(p_case integer, p_outcome text) returns void language sql as $$
  insert into public.shipment_carrier_cancellations (shipment_id, outcome, balance_returned)
  values (pg_temp.mu(77200 + p_case), p_outcome, case when p_outcome = 'accepted' then false end)
$$;
create function pg_temp.new_review(p_case integer, p_resolution text) returns void language sql as $$
  insert into public.shipment_cancellation_reviews (
    shipment_id, reason, required_at, resolution, resolved_at, resolved_by, resolution_note)
  values (pg_temp.mu(77200 + p_case), 'carrier_refused', now() - interval '1 hour', p_resolution,
    case when p_resolution is not null then now() end,
    case when p_resolution is not null then pg_temp.mu(77099) end,
    case when p_resolution is not null then 'new copy' end)
$$;
-- The refund request the Edge Function freezes for a preparing-timeout operation.
create function pg_temp.request(p_case integer) returns jsonb language sql as $$
  select jsonb_build_object('payment_intent', 'pi_test_' || (77100 + p_case), 'amount', 100000,
    'reason', 'requested_by_customer',
    'metadata', jsonb_build_object('shipment_id', pg_temp.mu(77200 + p_case)::text,
      'order_id', pg_temp.mu(77100 + p_case)::text, 'caller_role', 'system', 'reason', 'records test',
      'seguro_share_cents', 0))
$$;
-- 'ok' or the raised message; the block's savepoint undoes a refused call.
create function pg_temp.start(p_case integer) returns text language plpgsql as $$
begin
  perform public.fn_start_shipment_cancellation_refund(pg_temp.mu(77200 + p_case), pg_temp.mu(77300 + p_case),
    pg_temp.request(p_case), 0);
  return 'ok';
exception when others then
  return sqlerrm;
end $$;
create function pg_temp.claim(p_case integer) returns text language plpgsql as $$
begin
  return public.fn_claim_overdue_payout_refund(pg_temp.mu(77099), pg_temp.mu(77200 + p_case)) ->> 'status';
exception when others then
  return sqlerrm;
end $$;
-- Case number and the value of p_expr over the operation o, in case order.
create function pg_temp.ops(p_cases integer[], p_expr text) returns text language plpgsql as $$
declare
  v text;
begin
  execute format('select string_agg(right(o.shipment_id::text, 2) || '':'' || (%s)::text, '' ''
    order by o.shipment_id) from public.shipment_cancellation_operations o
    where o.shipment_id in (select pg_temp.mu(77200 + n) from unnest($1) n)', p_expr)
    into v using p_cases;
  return v;
end $$;

select pg_temp.sale(n) from generate_series(1, 9) n;
select pg_temp.sale(n) from generate_series(11, 15) n;

-- 1: only the old copy says the carrier accepted.
select pg_temp.old_carrier(1, 'accepted');
-- 2: only the record says the carrier accepted.
select pg_temp.new_carrier(2, 'accepted');
-- 3: only the old copy holds an approved review.
select pg_temp.old_review(3, 'refund_approved');
-- 4: only the record holds an approved review.
select pg_temp.new_review(4, 'refund_approved');
-- 5: the carrier accepted in both copies; only the old copy holds a pending review.
select pg_temp.old_carrier(5, 'accepted');
select pg_temp.new_carrier(5, 'accepted');
select pg_temp.old_review(5, null);
-- 6: the carrier accepted in both copies; only the record holds a pending review.
select pg_temp.old_carrier(6, 'accepted');
select pg_temp.new_carrier(6, 'accepted');
select pg_temp.new_review(6, null);
-- 7: the carrier accepted in both copies; only the record holds a closed review.
select pg_temp.old_carrier(7, 'accepted');
select pg_temp.new_carrier(7, 'accepted');
select pg_temp.new_review(7, 'closed_no_refund');
-- 8: the old copy approved; the records hold a closed review and an approved one.
select pg_temp.old_review(8, 'refund_approved');
select pg_temp.new_review(8, 'closed_no_refund');
select pg_temp.new_review(8, 'refund_approved');
-- 9: the records hold two approved reviews; the old copy holds none.
select pg_temp.new_review(9, 'refund_approved');
select pg_temp.new_review(9, 'refund_approved');

-- 11: only the old copy holds a carrier outcome.
select pg_temp.old_carrier(11, 'refused');
-- 12: only the record holds a carrier outcome.
select pg_temp.new_carrier(12, 'refused');
-- 13: only the old copy holds a review.
select pg_temp.old_review(13, null);
-- 14: only the record holds a review, closed.
select pg_temp.new_review(14, 'closed_no_refund');
-- 15: neither copy holds a carrier outcome or a review.

select set_config('request.jwt.claims', '{"role": "service_role"}', true);

-- The refund start of a preparing-timeout operation. ----------------------------------
select is(pg_temp.start(1), 'CARRIER_CANCELLATION_NOT_CONFIRMED',
  'an accepted outcome only in the old columns does not start the refund');
select is(pg_temp.start(2), 'ok', 'an accepted carrier cancellation record starts the refund');
select is(pg_temp.start(3), 'CARRIER_CANCELLATION_NOT_CONFIRMED',
  'an approval only in the old columns does not start the refund');
select is(pg_temp.start(4), 'ok', 'an approved review record starts the refund without a carrier outcome');
select is(pg_temp.start(5), 'ok', 'a pending review only in the old columns does not hold an accepted cancellation');
select is(pg_temp.start(6), 'CARRIER_CANCELLATION_NOT_CONFIRMED',
  'a pending review record holds the refund even when the carrier accepted');
select is(pg_temp.start(7), 'CARRIER_CANCELLATION_NOT_CONFIRMED',
  'a closed review record holds the refund even when the carrier accepted');
select is(pg_temp.start(8), 'CARRIER_CANCELLATION_NOT_CONFIRMED',
  'a closed review holds the refund even beside an approved one');
select is(pg_temp.start(9), 'ok', 'several reviews, all approved, start the refund');
select is(pg_temp.ops(array[1, 2, 3, 4, 5, 6, 7, 8, 9],
    '(o.external_started_at is not null)::text || ''/'' || (o.refund_request is not null)::text'),
  '01:false/false 02:true/true 03:false/false 04:true/true 05:true/true 06:false/false '
    || '07:false/false 08:false/false 09:true/true',
  'every refused start leaves its operation unstarted, every accepted one starts it');

-- The overdue payout claim of a completed shipment. -----------------------------------
select is(pg_temp.claim(11), 'claimed', 'a carrier outcome only in the old columns does not stop the claim');
select is(pg_temp.claim(12), 'SHIPMENT_CANCELLATION_OPERATION_ACTIVE',
  'a carrier cancellation record keeps the operation in its flow');
select is(pg_temp.claim(13), 'claimed', 'a review only in the old columns does not stop the claim');
select is(pg_temp.claim(14), 'SHIPMENT_CANCELLATION_OPERATION_ACTIVE',
  'a review record, even closed, keeps the operation in its flow');
select is(pg_temp.claim(15), 'claimed', 'an expired claim with neither record is re-owned');
select is(pg_temp.ops(array[11, 12, 13, 14, 15], 'o.source'),
  '11:admin_overdue_payout 12:preparing_timeout 13:admin_overdue_payout 14:preparing_timeout 15:admin_overdue_payout',
  'only the claimed operations change owner');
select is((select count(*) from public.admin_audit_logs
    where action_type = 'OVERDUE_PAYOUT_REFUND_CLAIMED'
      and target_id in (select pg_temp.mu(77200 + n) from unnest(array[11, 12, 13, 14, 15]) n)), 3::bigint, 'only the claimed operations are audited');

select * from finish();
rollback;
