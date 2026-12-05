-- fn_list_shipment_refund_problems and fn_list_shipment_late_carrier_activity read the refund and
-- cancellation records (#648, P19): public.refunds, public.shipment_refund_escalations,
-- public.shipment_refund_resolutions and public.shipment_late_carrier_activities, not the refund_*,
-- recovery_escalation_*, refund_resolved_* and late_carrier_activity_* columns of
-- shipment_cancellation_operations (docs/specs/money-core.md, "Refund and cancellation records" and
-- "Code path changes"). Each fixture makes the two copies disagree, so only a function that reads
-- the records gets every answer right; the writers keep both copies equal (P8 to P13), and
-- shipment_cancellation_refund_problems, shipment_cancellation_tracking and shipment_tracking cover
-- that case. An operation's refund is its newest one, the one recorded last (recorded_seq,
-- refund_newest_order.test.sql); dispute refunds of the same shipment are not the operation's.
-- Runs against the local database only: `supabase start`, then `bun run test:db`.
begin;
select plan(21);
\ir ../fixtures/money.psql

-- Users: 82000 seller, 82098 buyer, 82099 admin. Case n has order 82100 + n and shipment
-- 82200 + n. Cases 1-12 read the refund problems, 21-27 the late carrier activity.
select pg_temp.money_user(82000);
select pg_temp.money_user(82098);
select pg_temp.money_user(82099, 'admin');

-- A fixed clock for the stored times, so every expected value is a literal.
create function pg_temp.t(p_hours integer) returns timestamptz language sql as $$
  select '2026-11-01 12:00:00+00'::timestamptz + make_interval(hours => p_hours)
$$;
-- A paid shipment and its buyer operation, started unless p_started is false.
create function pg_temp.op(p_case integer, p_started boolean default true) returns void language plpgsql as $$
begin
  perform pg_temp.money_shipment(82100 + p_case, 82200 + p_case, 82000, 82098, 'paid');
  update public.shipments set tracking_number = 'TRK' || (82200 + p_case), carrier = 'dhl'
  where id = pg_temp.mu(82200 + p_case);
  insert into public.shipment_cancellation_operations (
    shipment_id, order_id, source, actor_id, reason, claim_token, claim_expires_at,
    external_started_at, refund_request, cancellation_loss_cents)
  values (pg_temp.mu(82200 + p_case), pg_temp.mu(82100 + p_case), 'buyer', pg_temp.mu(82098),
    'records test', gen_random_uuid(), now() - interval '1 day',
    case when p_started then pg_temp.t(-10) end,
    case when p_started then jsonb_build_object('payment_intent', 'pi_test_' || (82100 + p_case), 'amount', 11000) end,
    case when p_started then 300 end);
end $$;

-- The old copy: the operation's refund_*, recovery_escalation_*, refund_resolved_* and
-- late_carrier_activity_* columns.
create function pg_temp.old_refund(p_case integer, p_status text, p_hours integer) returns void language sql as $$
  update public.shipment_cancellation_operations
  set refund_id = 're_old_' || p_case, refund_status = p_status, refund_status_updated_at = pg_temp.t(p_hours),
    refund_failure_reason = case when p_status = 'failed' then 'old_reason' end
  where shipment_id = pg_temp.mu(82200 + p_case)
$$;
create function pg_temp.old_escalation(p_case integer, p_reason text, p_hours integer) returns void language sql as $$
  update public.shipment_cancellation_operations
  set recovery_escalated_at = pg_temp.t(p_hours), recovery_escalation_reason = p_reason
  where shipment_id = pg_temp.mu(82200 + p_case)
$$;
create function pg_temp.old_activity(p_case integer, p_hours integer, p_acknowledged boolean default false)
returns void language sql as $$
  update public.shipment_cancellation_operations
  set late_carrier_activity_at = pg_temp.t(p_hours), late_carrier_activity_event_type = 'in_transit',
    late_carrier_activity_acknowledged_at = case when p_acknowledged then pg_temp.t(p_hours + 1) end,
    late_carrier_activity_acknowledged_by = case when p_acknowledged then pg_temp.mu(82099) end,
    late_carrier_activity_acknowledged_note = case when p_acknowledged then 'old copy' end
  where shipment_id = pg_temp.mu(82200 + p_case)
$$;

-- The records. p_created_hours sets a refund's creation time, which never decides the newest refund.
create function pg_temp.new_refund(p_case integer, p_id text, p_status text, p_hours integer,
  p_created_hours integer default -9) returns void language sql as $$
  insert into public.refunds (stripe_refund_id, stripe_payment_intent_id, amount_cents, purpose, shipment_id,
    cancellation_operation_id, status, failure_reason, status_updated_at, created_at)
  values (p_id, 'pi_test_' || (82100 + p_case), 11000, 'cancellation', pg_temp.mu(82200 + p_case),
    pg_temp.mu(82200 + p_case), p_status::public.refund_status,
    case when p_status = 'failed' then 'lost_or_stolen_card' end, pg_temp.t(p_hours), pg_temp.t(p_created_hours))
$$;
create function pg_temp.new_escalation(p_case integer, p_reason text, p_hours integer) returns void language sql as $$
  insert into public.shipment_refund_escalations (shipment_id, reason, escalated_at)
  values (pg_temp.mu(82200 + p_case), p_reason, pg_temp.t(p_hours))
$$;
create function pg_temp.new_resolution(p_case integer) returns void language sql as $$
  insert into public.shipment_refund_resolutions (shipment_id, refund_id, reference, resolved_by, resolved_at)
  values (pg_temp.mu(82200 + p_case),
    (select id from public.refunds where cancellation_operation_id = pg_temp.mu(82200 + p_case)
     order by recorded_seq desc limit 1),
    'SPEI-new', pg_temp.mu(82099), pg_temp.t(-1))
$$;
create function pg_temp.new_activity(p_case integer, p_hours integer, p_event public.shipment_tracking_event_type,
  p_acknowledged boolean default false) returns void language sql as $$
  insert into public.shipment_late_carrier_activities (shipment_id, first_activity_at, event_type,
    acknowledged_at, acknowledged_by, acknowledged_note)
  values (pg_temp.mu(82200 + p_case), pg_temp.t(p_hours), p_event,
    case when p_acknowledged then pg_temp.t(p_hours + 1) end,
    case when p_acknowledged then pg_temp.mu(82099) end,
    case when p_acknowledged then 'new copy' end)
$$;

-- 1. fn_list_shipment_refund_problems ----------------------------------------------
select pg_temp.op(n) from generate_series(1, 10) n;
select pg_temp.op(11, false);
-- 1: the newest refund failed; the old copy says succeeded.
select pg_temp.old_refund(1, 'succeeded', -6);
select pg_temp.new_refund(1, 're_new_1', 'failed', 1);
-- 2: the newest refund was canceled; the old copy says pending.
select pg_temp.old_refund(2, 'pending', -6);
select pg_temp.new_refund(2, 're_new_2', 'canceled', 2);
-- 3: escalated refund_ambiguous with no refund; the old copy has nothing.
select pg_temp.new_escalation(3, 'refund_ambiguous', 3);
-- 4: escalated refund_not_found; the old copy says refund_ambiguous at another time.
select pg_temp.old_escalation(4, 'refund_ambiguous', -5);
select pg_temp.new_escalation(4, 'refund_not_found', 4);
-- 5: a failed refund that is resolved; the old copy says unresolved.
select pg_temp.old_refund(5, 'failed', -6);
select pg_temp.new_refund(5, 're_new_5', 'failed', 5);
select pg_temp.new_resolution(5);
-- 6: the newest refund succeeded; the old copy says failed.
select pg_temp.old_refund(6, 'failed', -6);
select pg_temp.new_refund(6, 're_new_6', 'succeeded', 6);
-- 7: escalated, then a pending refund; the old copy has the escalation only.
select pg_temp.old_escalation(7, 'refund_not_found', -6);
select pg_temp.new_escalation(7, 'refund_not_found', -6);
select pg_temp.new_refund(7, 're_new_7', 'pending', 7);
-- 8: a failed refund, then a succeeded one recorded last; the old copy keeps the failure.
select pg_temp.old_refund(8, 'failed', -6);
select pg_temp.new_refund(8, 're_new_8a', 'failed', -6);
select pg_temp.new_refund(8, 're_new_8b', 'succeeded', 8);
-- 9: a canceled refund created later, then a failed one recorded last but created earlier.
select pg_temp.new_refund(9, 're_new_9a', 'canceled', 0, -2);
select pg_temp.new_refund(9, 're_new_9b', 'failed', 9, -8);
-- 10: a failed dispute refund of the same shipment, which is not the operation's; the old copy has nothing.
select pg_temp.money_dispute(82310, 82210, 'waiting_return');
insert into public.refunds (stripe_refund_id, stripe_payment_intent_id, amount_cents, purpose, shipment_id,
  dispute_id, status, failure_reason, status_updated_at)
values ('re_dispute_10', 'pi_test_82110', 11000, 'dispute', pg_temp.mu(82210), pg_temp.mu(82310), 'failed',
  'lost_or_stolen_card', pg_temp.t(10));
-- 11: a failed refund on an operation that never started; the old copy says failed too.
select pg_temp.old_refund(11, 'failed', -6);
select pg_temp.new_refund(11, 're_new_11', 'failed', 11);
-- 12: a failed overdue payout refund of the operation is the operation's refund too.
select pg_temp.op(12);
update public.shipment_cancellation_operations set source = 'admin_overdue_payout'
where shipment_id = pg_temp.mu(82212);
insert into public.refunds (stripe_refund_id, stripe_payment_intent_id, amount_cents, purpose, shipment_id,
  cancellation_operation_id, status, failure_reason, status_updated_at)
values ('re_new_12', 'pi_test_82112', 11000, 'overdue_payout', pg_temp.mu(82212), pg_temp.mu(82212), 'failed',
  'lost_or_stolen_card', pg_temp.t(12));

select set_config('request.jwt.claims', '{"role": "service_role"}', true);
create table pg_temp.problems as
select row_number() over () as i, p.* from public.fn_list_shipment_refund_problems() p
where p.shipment_id in (select pg_temp.mu(82200 + n) from generate_series(1, 12) n);
create function pg_temp.problem(p_case integer) returns text language sql as $$
  select row(kind, refund_id, refund_failure_reason, since)::text from pg_temp.problems
  where shipment_id = pg_temp.mu(82200 + p_case)
$$;

select is(
  (select string_agg(right(shipment_id::text, 2) || ':' || kind, ',' order by i) from pg_temp.problems),
  '01:refund_failed,02:refund_canceled,03:refund_ambiguous,04:refund_not_found,09:refund_failed,12:refund_failed',
  'problems: exactly the operations the records make a problem, oldest first');
select is(pg_temp.problem(1),
  row('refund_failed', 're_new_1', 'lost_or_stolen_card', pg_temp.t(1))::text,
  'problems: a failed refund shows the refund record''s id, reason and status time');
select is(
  (select row(order_id, buyer_id, shipment_status, amount_owed_cents, payment_intent_id)::text
   from pg_temp.problems where shipment_id = pg_temp.mu(82201)),
  row(pg_temp.mu(82101), pg_temp.mu(82098), 'paid', 11000::bigint, 'pi_test_82101')::text,
  'problems: the order, buyer, shipment status, frozen amount owed and payment intent are unchanged');
select is(pg_temp.problem(2), row('refund_canceled', 're_new_2', null, pg_temp.t(2))::text,
  'problems: a canceled refund record is a refund_canceled problem');
select is(pg_temp.problem(3), row('refund_ambiguous', null, null, pg_temp.t(3))::text,
  'problems: an escalation record without a refund is a problem dated by the escalation');
select is(pg_temp.problem(4), row('refund_not_found', null, null, pg_temp.t(4))::text,
  'problems: the kind and time come from the escalation record, not the old columns');
select is((select count(*) from pg_temp.problems where shipment_id = pg_temp.mu(82205)), 0::bigint,
  'problems: a resolution record closes a failed refund');
select is((select count(*) from pg_temp.problems where shipment_id = pg_temp.mu(82206)), 0::bigint,
  'problems: a succeeded refund record is not a problem, whatever the old columns say');
select is((select count(*) from pg_temp.problems where shipment_id = pg_temp.mu(82207)), 0::bigint,
  'problems: an escalated operation with a pending refund record is not a problem');
select is((select count(*) from pg_temp.problems where shipment_id = pg_temp.mu(82208)), 0::bigint,
  'problems: a succeeded refund recorded after a failed one is not a problem');
select is(pg_temp.problem(9), row('refund_failed', 're_new_9b', 'lost_or_stolen_card', pg_temp.t(9))::text,
  'problems: the refund recorded last decides, not the one created last');
select is((select count(*) from pg_temp.problems where shipment_id in (pg_temp.mu(82210), pg_temp.mu(82211))), 0::bigint,
  'problems: a dispute refund of the shipment and a refund of an operation that never started are not problems');
select is(pg_temp.problem(12), row('refund_failed', 're_new_12', 'lost_or_stolen_card', pg_temp.t(12))::text,
  'problems: a failed overdue payout refund of the operation is listed');

-- 2. fn_list_shipment_late_carrier_activity ----------------------------------------
select pg_temp.op(n) from generate_series(21, 27) n;
-- 21: unacknowledged activity record; the old copy has none.
select pg_temp.new_activity(21, 1, 'in_transit');
-- 22: an acknowledged record; the old copy is unacknowledged.
select pg_temp.old_activity(22, -4);
select pg_temp.new_activity(22, -4, 'in_transit', true);
-- 23: the record's time and event type differ from the old copy's.
select pg_temp.old_activity(23, -7);
select pg_temp.new_activity(23, 3, 'delivered');
-- 24: the newest refund record failed; the old copy says succeeded.
select pg_temp.old_activity(24, 4);
select pg_temp.new_activity(24, 4, 'in_transit');
select pg_temp.old_refund(24, 'succeeded', -6);
select pg_temp.new_refund(24, 're_new_24', 'failed', 0);
-- 25: a canceled refund created later, then a pending one recorded last but created earlier.
select pg_temp.new_activity(25, 5, 'exception');
select pg_temp.new_refund(25, 're_new_25a', 'canceled', 0, -2);
select pg_temp.new_refund(25, 're_new_25b', 'pending', 0, -8);
-- 26: only the old copy has an activity.
select pg_temp.old_activity(26, 6);
-- 27: an activity with no refund; the old copy says pending.
select pg_temp.new_activity(27, 7, 'in_transit');
select pg_temp.old_refund(27, 'pending', -6);

create table pg_temp.late as
select row_number() over () as i, l.* from public.fn_list_shipment_late_carrier_activity() l
where l.seller_id = pg_temp.mu(82000);
create function pg_temp.late_row(p_case integer) returns text language sql as $$
  select row(refund_status, late_carrier_activity_at, late_carrier_activity_event_type)::text from pg_temp.late
  where shipment_id = pg_temp.mu(82200 + p_case)
$$;

select is(
  (select string_agg(right(shipment_id::text, 2), ',' order by i) from pg_temp.late),
  '21,23,24,25,27',
  'late activity: exactly the unacknowledged activity records, oldest first');
select is(pg_temp.late_row(21), row(null, pg_temp.t(1), 'in_transit')::text,
  'late activity: a record the old columns lack is listed');
select is(pg_temp.late_row(23), row(null, pg_temp.t(3), 'delivered')::text,
  'late activity: the time and event type come from the record');
select is(
  (select row(order_id, seller_id, tracking_number, carrier, shipment_status, source)::text
   from pg_temp.late where shipment_id = pg_temp.mu(82223)),
  row(pg_temp.mu(82123), pg_temp.mu(82000), 'TRK82223', 'dhl', 'paid', 'buyer')::text,
  'late activity: the order, seller, tracking, carrier, shipment status and source are unchanged');
select is(pg_temp.late_row(24), row('failed', pg_temp.t(4), 'in_transit')::text,
  'late activity: the refund status is the refund record''s');
select is(pg_temp.late_row(25), row('pending', pg_temp.t(5), 'exception')::text,
  'late activity: the refund recorded last decides, not the one created last');
select is(pg_temp.late_row(27), row(null, pg_temp.t(7), 'in_transit')::text,
  'late activity: an operation with no refund record has no refund status');
select is((select count(*) from pg_temp.late where shipment_id in (pg_temp.mu(82222), pg_temp.mu(82226))), 0::bigint,
  'late activity: an acknowledged record and an activity only in the old columns are not listed');

select * from finish();
rollback;
