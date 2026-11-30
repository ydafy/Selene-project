-- Carrier balance rules (#648 T2, docs/specs/money-core.md "Carrier
-- cancellation, review, and late carrier activity"):
-- internal.fn_assert_shipment_carrier_balance holds the two rules of the
-- operation's carrier_balance_consistent and carrier_balance_no_loss CHECKs
-- across the operation, its carrier row and its reviews. It raises
-- CARRIER_BALANCE_CONSISTENT when a label loss has no accepted carrier
-- outcome, no approved review and not the overdue payout source, and
-- CARRIER_BALANCE_NO_LOSS when a returned balance has a label loss other than 0
-- or NULL (SQLSTATE 23514). No writer calls it yet, so it is called directly as
-- postgres. The operation's own carrier columns say accepted with no balance
-- returned, so its CHECKs pass whatever the loss; the helper reads only the
-- new tables.
-- Runs against the local database only: `supabase start`, then `bun run test:db`.
begin;
select plan(11);
\ir ../fixtures/money.psql

-- Users: 68001 seller, 68002 buyer, 68003 admin.
select pg_temp.money_user(68001);
select pg_temp.money_user(68002);
select pg_temp.money_user(68003, 'admin');

-- A cancellation operation on a new preparing shipment p_n of order p_n + 1000, with label loss p_loss.
create function pg_temp.op(p_n integer, p_loss bigint, p_source text default 'preparing_timeout')
returns void language plpgsql as $$
begin
  perform pg_temp.money_shipment(p_n + 1000, p_n, 68001, 68002, 'preparing');
  insert into public.shipment_cancellation_operations (
    shipment_id, order_id, source, actor_id, reason, claim_token, claim_expires_at,
    carrier_cancellation_outcome, carrier_cancellation_recorded_at, carrier_balance_returned, label_cost_loss_cents)
  values (pg_temp.mu(p_n), pg_temp.mu(p_n + 1000), p_source,
    case when p_source = 'admin_overdue_payout' then pg_temp.mu(68003) end, 'Timeout',
    gen_random_uuid(), now() + interval '15 minutes', 'accepted', now(), false, p_loss);
end $$;

-- A carrier row written directly as the owner.
create function pg_temp.carrier(p_n integer, p_outcome text, p_returned boolean default null)
returns void language sql as $$
  insert into public.shipment_carrier_cancellations (shipment_id, outcome, balance_returned)
  values (pg_temp.mu(p_n), p_outcome, p_returned)
$$;

-- A resolved review written directly as the owner.
create function pg_temp.review(p_n integer, p_resolution text)
returns void language sql as $$
  insert into public.shipment_cancellation_reviews (shipment_id, reason, required_at, resolution, resolved_at,
    resolved_by, resolution_note)
  values (pg_temp.mu(p_n), 'carrier_refused', now(), p_resolution, now(), pg_temp.mu(68003), 'Checked')
$$;

create function pg_temp.assert(p_n integer) returns void language sql as $$
  select internal.fn_assert_shipment_carrier_balance(pg_temp.mu(p_n))
$$;

-- 1. CARRIER_BALANCE_CONSISTENT ----------------------------------------------------
select pg_temp.op(68101, 8900);
select throws_ok($$select pg_temp.assert(68101)$$, '23514', 'CARRIER_BALANCE_CONSISTENT',
  'consistent: a label loss without a carrier row is refused');
select pg_temp.op(68102, 8900);
select pg_temp.carrier(68102, 'refused');
select pg_temp.review(68102, 'closed_no_refund');
select throws_ok($$select pg_temp.assert(68102)$$, '23514', 'CARRIER_BALANCE_CONSISTENT',
  'consistent: a refused outcome and a review closed without a refund do not allow a label loss');
select pg_temp.op(68103, 8900);
select pg_temp.carrier(68103, 'ambiguous');
select throws_ok($$select pg_temp.assert(68103)$$, '23514', 'CARRIER_BALANCE_CONSISTENT',
  'consistent: an ambiguous outcome does not allow a label loss');

-- 2. CARRIER_BALANCE_NO_LOSS -------------------------------------------------------
select pg_temp.op(68104, 8900);
select pg_temp.carrier(68104, 'accepted', true);
select throws_ok($$select pg_temp.assert(68104)$$, '23514', 'CARRIER_BALANCE_NO_LOSS',
  'no loss: a returned balance with a label loss is refused');

-- 3. Passing cases -----------------------------------------------------------------
select pg_temp.op(68105, null);
select lives_ok($$select pg_temp.assert(68105)$$, 'passes: no label loss and no carrier row');
select pg_temp.op(68106, 0);
select pg_temp.carrier(68106, 'accepted', true);
select lives_ok($$select pg_temp.assert(68106)$$, 'passes: a returned balance with a label loss of 0');
select pg_temp.op(68107, null);
select pg_temp.carrier(68107, 'accepted', true);
select lives_ok($$select pg_temp.assert(68107)$$, 'passes: a returned balance with no label loss recorded');
select pg_temp.op(68108, 8900);
select pg_temp.carrier(68108, 'accepted', false);
select lives_ok($$select pg_temp.assert(68108)$$, 'passes: an accepted outcome without the balance returned allows a label loss');
select pg_temp.op(68109, 8900);
select pg_temp.carrier(68109, 'refused');
select pg_temp.review(68109, 'refund_approved');
select lives_ok($$select pg_temp.assert(68109)$$, 'passes: an approved review allows a label loss without an accepted outcome');
select pg_temp.op(68110, 8900, 'admin_overdue_payout');
select lives_ok($$select pg_temp.assert(68110)$$, 'passes: an overdue payout refund allows a label loss without a carrier row');

-- 4. Unknown operation -------------------------------------------------------------
select throws_ok($$select pg_temp.assert(68199)$$, 'P0002', null, 'an unknown shipment has no operation to check');

select * from finish();
rollback;
