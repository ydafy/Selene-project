-- fn_claim_shipment_cancellation, fn_get_shipment_carrier_cancellation and
-- fn_list_shipment_cancellation_reviews read the carrier cancellation and review records
-- (#648, P17): public.shipment_carrier_cancellations and public.shipment_cancellation_reviews,
-- not the carrier_* and review_* columns of shipment_cancellation_operations
-- (docs/specs/money-core.md, "Refund and cancellation records" and "Code path changes").
-- Each fixture makes the two copies disagree, so only a function that reads the records gets
-- every answer right; the writers keep both copies equal (P11, P12), and the carrier review
-- tests cover that case. label_cost_loss_cents is a loss column and stays on the operation (S6).
-- The rule for an operation's reviews, whatever their number: the claim refuses while any
-- review is open, then while any review is closed_no_refund; the carrier read returns the
-- newest review (required_at, then id); the review list shows each open review once.
-- Runs against the local database only: `supabase start`, then `bun run test:db`.
begin;
select plan(22);
\ir ../fixtures/money.psql

-- Users: 78000 seller, 78098 buyer, 78099 admin. Case n has order 78100 + n and shipment
-- 78200 + n, and its operation's claim token is pg_temp.mu(78300 + n). Cases 1-9 claim,
-- 11-16 read the carrier cancellation, 21-26 list the open reviews.
select pg_temp.money_user(78000);
select pg_temp.money_user(78098);
select pg_temp.money_user(78099, 'admin');

-- A fixed clock for the stored times, so every expected value is a literal.
create function pg_temp.t(p_hours integer) returns timestamptz language sql as $$
  select '2026-11-01 12:00:00+00'::timestamptz + make_interval(hours => p_hours)
$$;
-- A preparing shipment with a generated label and, unless p_operation is false, a
-- preparing-timeout operation whose claim expired a day ago and that never started.
create function pg_temp.sale(p_case integer, p_operation boolean default true) returns void
language plpgsql as $$
begin
  perform pg_temp.money_shipment(78100 + p_case, 78200 + p_case, 78000, 78098, 'preparing');
  update public.shipments set label_generation_state = 'generated', label_provider_cost_cents = 8900
  where id = pg_temp.mu(78200 + p_case);
  if p_operation then
    insert into public.shipment_cancellation_operations (
      shipment_id, order_id, source, reason, claim_token, claim_expires_at)
    values (pg_temp.mu(78200 + p_case), pg_temp.mu(78100 + p_case), 'preparing_timeout', 'records test',
      pg_temp.mu(78300 + p_case), now() - interval '1 day');
  end if;
end $$;
-- The old copy: the operation's carrier_* and review_* columns.
create function pg_temp.old_carrier(p_case integer, p_outcome text) returns void language sql as $$
  update public.shipment_cancellation_operations set
    carrier_cancellation_outcome = p_outcome,
    carrier_cancellation_recorded_at = pg_temp.t(-20),
    carrier_balance_returned = case when p_outcome = 'accepted' then false end
  where shipment_id = pg_temp.mu(78200 + p_case)
$$;
create function pg_temp.old_review(p_case integer, p_resolution text, p_required integer default -10)
returns void language sql as $$
  update public.shipment_cancellation_operations set
    review_reason = 'carrier_refused',
    review_required_at = pg_temp.t(p_required),
    review_resolution = p_resolution,
    review_resolved_at = case when p_resolution is not null then pg_temp.t(p_required + 1) end,
    review_resolved_by = case when p_resolution is not null then pg_temp.mu(78099) end,
    review_resolution_note = case when p_resolution is not null then 'old copy' end
  where shipment_id = pg_temp.mu(78200 + p_case)
$$;
-- The new copy: the carrier cancellation row and review rows of the operation.
create function pg_temp.new_carrier(p_case integer, p_outcome text, p_returned boolean default false)
returns void language sql as $$
  insert into public.shipment_carrier_cancellations (shipment_id, outcome, recorded_at, balance_returned,
    balance_returned_at)
  values (pg_temp.mu(78200 + p_case), p_outcome, pg_temp.t(1),
    case when p_outcome = 'accepted' then p_returned end,
    case when p_outcome = 'accepted' and p_returned then pg_temp.t(2) end)
$$;
create function pg_temp.new_review(p_case integer, p_resolution text, p_required integer default 0,
  p_reason text default 'carrier_ambiguous') returns void language sql as $$
  insert into public.shipment_cancellation_reviews (
    shipment_id, reason, required_at, resolution, resolved_at, resolved_by, resolution_note)
  values (pg_temp.mu(78200 + p_case), p_reason, pg_temp.t(p_required), p_resolution,
    case when p_resolution is not null then pg_temp.t(p_required + 1) end,
    case when p_resolution is not null then pg_temp.mu(78099) end,
    case when p_resolution is not null then 'new copy' end)
$$;
-- The claim's status, or the raised message; the block's savepoint undoes a refused call.
create function pg_temp.claim(p_case integer) returns text language plpgsql as $$
begin
  return public.fn_claim_shipment_cancellation(pg_temp.mu(78200 + p_case), pg_temp.mu(78100 + p_case),
    null, 'preparing_timeout', 'records test') ->> 'status';
exception when others then
  return sqlerrm;
end $$;
create function pg_temp.carrier(p_shipment uuid) returns jsonb language plpgsql as $$
begin
  return public.fn_get_shipment_carrier_cancellation(p_shipment);
exception when others then
  return to_jsonb(sqlerrm);
end $$;

select pg_temp.sale(n) from generate_series(1, 9) n;
select pg_temp.sale(n) from generate_series(11, 15) n;
select pg_temp.sale(16, false);
select pg_temp.sale(n) from generate_series(21, 26) n;

-- 1: only the old copy holds an open review.
select pg_temp.old_review(1, null);
-- 2: only the record holds an open review.
select pg_temp.new_review(2, null);
-- 3: only the old copy holds a closed review.
select pg_temp.old_review(3, 'closed_no_refund');
-- 4: only the record holds a closed review.
select pg_temp.new_review(4, 'closed_no_refund');
-- 5: the old copy approved; the record is open.
select pg_temp.old_review(5, 'refund_approved');
select pg_temp.new_review(5, null);
-- 6: the old copy is open; the records hold a closed review and an approved one.
select pg_temp.old_review(6, null);
select pg_temp.new_review(6, 'closed_no_refund', -3);
select pg_temp.new_review(6, 'refund_approved', -1);
-- 7: the records hold a closed review and an open one; the old copy holds none.
select pg_temp.new_review(7, 'closed_no_refund', -3);
select pg_temp.new_review(7, null, -1);
-- 8: the old copy is closed; the record approved.
select pg_temp.old_review(8, 'closed_no_refund');
select pg_temp.new_review(8, 'refund_approved');
-- 9: a started operation; only the record holds an open review.
update public.shipment_cancellation_operations set external_started_at = now()
where shipment_id = pg_temp.mu(78209);
select pg_temp.new_review(9, null);

-- 11: the copies disagree on every carrier and review field; the loss is on the operation.
select pg_temp.old_carrier(11, 'accepted');
select pg_temp.old_review(11, 'refund_approved');
update public.shipment_cancellation_operations set label_cost_loss_cents = 8900
where shipment_id = pg_temp.mu(78211);
select pg_temp.new_carrier(11, 'refused');
select pg_temp.new_review(11, 'closed_no_refund');
-- 12: only the old copy holds a carrier outcome and a review.
select pg_temp.old_carrier(12, 'refused');
select pg_temp.old_review(12, null);
-- 13: only the records hold a carrier outcome, with its balance returned, and an open review.
select pg_temp.new_carrier(13, 'accepted', true);
select pg_temp.new_review(13, null, 0, 'tracking_unknown');
-- 14: two review records: an older approved one and a newer open one.
select pg_temp.new_review(14, 'refund_approved', -3, 'carrier_refused');
select pg_temp.new_review(14, null, -1, 'tracking_unknown');
-- 15: two review records with the same required_at: the larger id wins.
select pg_temp.new_review(15, 'refund_approved', 0, 'carrier_refused');
select pg_temp.new_review(15, null, 0, 'tracking_unknown');
-- 16: a shipment with no operation.

-- 21: only the old copy holds an open review.
select pg_temp.old_review(21, null, -5);
-- 22: only the record is open (tracking_unknown at +3); the copies disagree on the carrier,
-- and the old copy is open earlier than every record.
select pg_temp.old_carrier(22, 'refused');
select pg_temp.old_review(22, null, -9);
select pg_temp.new_carrier(22, 'ambiguous');
select pg_temp.new_review(22, null, 3, 'tracking_unknown');
-- 23: the old copy is open; the record is closed.
select pg_temp.old_review(23, null, -4);
select pg_temp.new_review(23, 'closed_no_refund', -4);
-- 24: the old copy is closed; the record is open at +1, the carrier refused only in the record.
select pg_temp.old_review(24, 'closed_no_refund', -2);
select pg_temp.new_carrier(24, 'refused');
select pg_temp.new_review(24, null, 1, 'carrier_refused');
-- 25: two records, a closed one at 0 and an open one at +2.
select pg_temp.new_review(25, 'closed_no_refund', 0, 'carrier_refused');
select pg_temp.new_review(25, null, 2, 'carrier_ambiguous');
-- 26: open record at +1, the same time as 24; the carrier outcome only in the old copy.
select pg_temp.old_carrier(26, 'refused');
select pg_temp.new_review(26, null, 1, 'carrier_ambiguous');

-- Guards of the three functions. ------------------------------------------------------
select set_config('request.jwt.claims', '{"role": "authenticated"}', true);
select is(pg_temp.claim(2), 'UNAUTHORIZED', 'the claim refuses a caller that is not the service role');
select is(pg_temp.carrier(pg_temp.mu(78211)), to_jsonb('UNAUTHORIZED'::text),
  'the carrier read refuses a caller that is not the service role');
select throws_ok('select * from public.fn_list_shipment_cancellation_reviews()', 'P0001', 'UNAUTHORIZED',
  'the review list refuses a caller that is not the service role');

select set_config('request.jwt.claims', '{"role": "service_role"}', true);

-- The claim of an existing operation. --------------------------------------------------
select is(pg_temp.claim(1), 'claimed', 'an open review only in the old columns does not hold the claim');
select is(pg_temp.claim(2), 'SHIPMENT_CANCELLATION_UNDER_REVIEW', 'an open review record holds the claim');
select is(pg_temp.claim(3), 'claimed', 'a closed review only in the old columns does not refuse the claim');
select is(pg_temp.claim(4), 'SHIPMENT_CANCELLATION_REVIEW_CLOSED', 'a closed review record refuses the claim');
select is(pg_temp.claim(5), 'SHIPMENT_CANCELLATION_UNDER_REVIEW',
  'an open review record holds the claim when the old columns approved');
select is(pg_temp.claim(6), 'SHIPMENT_CANCELLATION_REVIEW_CLOSED',
  'a closed review record refuses the claim even beside an approved one');
select is(pg_temp.claim(7), 'SHIPMENT_CANCELLATION_UNDER_REVIEW',
  'an open review record holds the claim before a closed one refuses it');
select is(pg_temp.claim(8), 'claimed', 'an approved review record lets the claim through');
select is(pg_temp.claim(9), 'SHIPMENT_CANCELLATION_UNDER_REVIEW',
  'an open review record holds a started operation before recovery');
select is((select string_agg(right(o.shipment_id::text, 2) || ':'
      || (o.claim_token = pg_temp.mu(78300 + right(o.shipment_id::text, 3)::integer - 200))::text, ' '
      order by o.shipment_id)
    from public.shipment_cancellation_operations o
    where o.shipment_id in (select pg_temp.mu(78200 + n) from generate_series(1, 9) n)),
  '01:false 02:true 03:false 04:true 05:true 06:true 07:true 08:false 09:true',
  'only the claimed operations rotate their token');

-- The carrier cancellation read. -------------------------------------------------------
select is(pg_temp.carrier(pg_temp.mu(78211)), jsonb_build_object(
    'carrier_cancellation_outcome', 'refused',
    'carrier_cancellation_recorded_at', pg_temp.t(1),
    'carrier_balance_returned', null,
    'carrier_balance_returned_at', null,
    'label_cost_loss_cents', 8900,
    'review_reason', 'carrier_ambiguous',
    'review_required_at', pg_temp.t(0),
    'review_resolution', 'closed_no_refund',
    'review_resolved_at', pg_temp.t(1),
    'review_resolved_by', pg_temp.mu(78099),
    'review_resolution_note', 'new copy'),
  'every carrier and review field comes from the records, the loss from the operation');
select is(pg_temp.carrier(pg_temp.mu(78212)), jsonb_build_object(
    'carrier_cancellation_outcome', null, 'carrier_cancellation_recorded_at', null,
    'carrier_balance_returned', null, 'carrier_balance_returned_at', null,
    'label_cost_loss_cents', null, 'review_reason', null, 'review_required_at', null,
    'review_resolution', null, 'review_resolved_at', null, 'review_resolved_by', null,
    'review_resolution_note', null),
  'a carrier outcome and a review only in the old columns read as none');
select is(pg_temp.carrier(pg_temp.mu(78213)), jsonb_build_object(
    'carrier_cancellation_outcome', 'accepted',
    'carrier_cancellation_recorded_at', pg_temp.t(1),
    'carrier_balance_returned', true,
    'carrier_balance_returned_at', pg_temp.t(2),
    'label_cost_loss_cents', null,
    'review_reason', 'tracking_unknown',
    'review_required_at', pg_temp.t(0),
    'review_resolution', null, 'review_resolved_at', null, 'review_resolved_by', null,
    'review_resolution_note', null),
  'the records alone give the returned balance and the open review');
select is(pg_temp.carrier(pg_temp.mu(78214)) - array['carrier_cancellation_outcome',
    'carrier_cancellation_recorded_at', 'carrier_balance_returned', 'carrier_balance_returned_at',
    'label_cost_loss_cents'],
  jsonb_build_object('review_reason', 'tracking_unknown', 'review_required_at', pg_temp.t(-1),
    'review_resolution', null, 'review_resolved_at', null, 'review_resolved_by', null,
    'review_resolution_note', null),
  'of several reviews, the read returns the newest');
select is(pg_temp.carrier(pg_temp.mu(78215)) ->> 'review_reason',
  (select reason from public.shipment_cancellation_reviews where shipment_id = pg_temp.mu(78215)
    order by id desc limit 1),
  'of reviews required at the same time, the read returns the one with the larger id');
select is(pg_temp.carrier(pg_temp.mu(78216)), to_jsonb('CANCELLATION_OPERATION_NOT_FOUND'::text),
  'a shipment with no operation has no carrier cancellation');
select is(pg_temp.carrier(pg_temp.mu(78299)), to_jsonb('SHIPMENT_NOT_FOUND'::text),
  'an unknown shipment is refused');

-- The open review list. ----------------------------------------------------------------
select is((select string_agg(right(l.shipment_id::text, 2) || ':' || l.review_reason || ':'
      || coalesce(l.carrier_cancellation_outcome, '-') || ':'
      || (extract(epoch from l.review_required_at - pg_temp.t(0)) / 3600)::integer, ' ' order by l.n)
    from public.fn_list_shipment_cancellation_reviews() with ordinality
      as l(shipment_id, order_id, seller_id, tracking_number, carrier, label_provider_cost_cents,
        review_reason, carrier_cancellation_outcome, review_required_at, n)
    where l.shipment_id in (select pg_temp.mu(78200 + n) from generate_series(21, 26) n)),
  '24:carrier_refused:refused:1 26:carrier_ambiguous:-:1 25:carrier_ambiguous:-:2 '
    || '22:tracking_unknown:ambiguous:3',
  'the list shows each open review record once, oldest first, then by shipment');
select is((select string_agg(right(l.shipment_id::text, 2) || ':' || right(l.order_id::text, 3) || ':'
      || right(l.seller_id::text, 5) || ':' || l.label_provider_cost_cents, ' ' order by l.shipment_id)
    from public.fn_list_shipment_cancellation_reviews() l
    where l.shipment_id in (select pg_temp.mu(78200 + n) from generate_series(21, 26) n)),
  '22:122:78000:8900 24:124:78000:8900 25:125:78000:8900 26:126:78000:8900',
  'each listed review keeps its order, seller and label cost from the operation and shipment');

select * from finish();
rollback;
