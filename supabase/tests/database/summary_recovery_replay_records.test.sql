-- fn_get_shipment_cancellation_summary, fn_get_shipment_cancellation_recovery and
-- fn_lease_overdue_refund_replay read the refund and cancellation records (#648, P18):
-- public.refunds, public.shipment_refund_escalations, public.shipment_refund_resolutions and
-- public.shipment_cancellation_reviews, not the refund_*, recovery_escalation_* and review_*
-- columns of shipment_cancellation_operations (docs/specs/money-core.md, "Refund and
-- cancellation records" and "Code path changes"). Each fixture makes the two copies disagree,
-- so only a function that reads the records gets every answer right; the writers keep both
-- copies equal (P8 to P12), and the summary, recovery and overdue hardening tests cover that case.
-- The rule for an operation's refunds, whatever their number: the summary and the recovery read
-- report the newest refund (the one recorded last, recorded_seq; refund_newest_order.test.sql); the replay lease is busy once the operation
-- has any refund or a resolution. Dispute refunds of the same shipment are not the operation's.
-- Runs against the local database only: `supabase start`, then `bun run test:db`.
begin;
select plan(25);
\ir ../fixtures/money.psql

-- Users: 81000 seller, 81098 buyer, 81099 admin. Case n has order 81100 + n and shipment
-- 81200 + n. Cases 1-12 read the summary, 21-25 the recovery, 31-38 take the replay lease.
select pg_temp.money_user(81000);
select pg_temp.money_user(81098);
select pg_temp.money_user(81099, 'admin');

-- A fixed clock for the stored times, so every expected value is a literal.
create function pg_temp.t(p_hours integer) returns timestamptz language sql as $$
  select '2026-11-01 12:00:00+00'::timestamptz + make_interval(hours => p_hours)
$$;
-- A paid shipment and its started operation of p_source, whose claim lease expired a day ago.
create function pg_temp.op(p_case integer, p_source text default 'buyer') returns void language plpgsql as $$
begin
  perform pg_temp.money_shipment(81100 + p_case, 81200 + p_case, 81000, 81098, 'paid');
  insert into public.shipment_cancellation_operations (
    shipment_id, order_id, source, actor_id, reason, claim_token, claim_expires_at,
    external_started_at, refund_request, cancellation_loss_cents)
  values (pg_temp.mu(81200 + p_case), pg_temp.mu(81100 + p_case), p_source,
    case p_source when 'buyer' then pg_temp.mu(81098) when 'admin_overdue_payout' then pg_temp.mu(81099) end,
    'records test', gen_random_uuid(), now() - interval '1 day', pg_temp.t(-10),
    jsonb_build_object('payment_intent', 'pi_test_' || (81100 + p_case), 'amount', 11000), 300);
end $$;

-- The old copy: the operation's refund_*, recovery_escalation_* and review_* columns.
create function pg_temp.old_refund(p_case integer, p_status text, p_hours integer) returns void language sql as $$
  update public.shipment_cancellation_operations
  set refund_id = 're_old_' || p_case, refund_status = p_status, refund_status_updated_at = pg_temp.t(p_hours)
  where shipment_id = pg_temp.mu(81200 + p_case)
$$;
create function pg_temp.old_escalation(p_case integer, p_hours integer) returns void language sql as $$
  update public.shipment_cancellation_operations
  set recovery_escalated_at = pg_temp.t(p_hours), recovery_escalation_reason = 'refund_not_found'
  where shipment_id = pg_temp.mu(81200 + p_case)
$$;
create function pg_temp.old_resolution(p_case integer) returns void language sql as $$
  update public.shipment_cancellation_operations
  set refund_resolved_at = pg_temp.t(-1), refund_resolved_by = pg_temp.mu(81099), refund_resolution_reference = 'SPEI-old'
  where shipment_id = pg_temp.mu(81200 + p_case)
$$;
create function pg_temp.old_review(p_case integer, p_resolution text) returns void language sql as $$
  update public.shipment_cancellation_operations
  set review_reason = 'tracking_unknown', review_required_at = pg_temp.t(-8), review_resolution = p_resolution,
    review_resolved_at = case when p_resolution is not null then pg_temp.t(-7) end,
    review_resolved_by = case when p_resolution is not null then pg_temp.mu(81099) end,
    review_resolution_note = case when p_resolution is not null then 'old copy' end
  where shipment_id = pg_temp.mu(81200 + p_case)
$$;

-- The records. A refund's purpose follows its operation's source; p_created_hours sets its creation time.
create function pg_temp.new_refund(p_case integer, p_id text, p_status text, p_hours integer,
  p_created_hours integer default -9) returns void language sql as $$
  insert into public.refunds (stripe_refund_id, stripe_payment_intent_id, amount_cents, purpose, shipment_id,
    cancellation_operation_id, status, status_updated_at, created_at)
  select p_id, 'pi_test_' || (81100 + p_case), 11000,
    case when o.source = 'admin_overdue_payout' then 'overdue_payout' else 'cancellation' end::public.refund_purpose,
    o.shipment_id, o.shipment_id, p_status::public.refund_status, pg_temp.t(p_hours), pg_temp.t(p_created_hours)
  from public.shipment_cancellation_operations o where o.shipment_id = pg_temp.mu(81200 + p_case)
$$;
create function pg_temp.new_escalation(p_case integer, p_hours integer) returns void language sql as $$
  insert into public.shipment_refund_escalations (shipment_id, reason, escalated_at)
  values (pg_temp.mu(81200 + p_case), 'refund_not_found', pg_temp.t(p_hours))
$$;
create function pg_temp.new_resolution(p_case integer) returns void language sql as $$
  insert into public.shipment_refund_resolutions (shipment_id, refund_id, reference, resolved_by, resolved_at)
  values (pg_temp.mu(81200 + p_case),
    (select r.id from public.refunds r where r.cancellation_operation_id = pg_temp.mu(81200 + p_case)
     order by r.recorded_seq desc limit 1),
    'SPEI-new', pg_temp.mu(81099), pg_temp.t(-1))
$$;
create function pg_temp.new_review(p_case integer, p_resolution text) returns void language sql as $$
  insert into public.shipment_cancellation_reviews (shipment_id, reason, required_at, resolution, resolved_at,
    resolved_by, resolution_note)
  values (pg_temp.mu(81200 + p_case), 'tracking_unknown', pg_temp.t(-8), p_resolution,
    case when p_resolution is not null then pg_temp.t(-7) end,
    case when p_resolution is not null then pg_temp.mu(81099) end,
    case when p_resolution is not null then 'new copy' end)
$$;

-- The summary row the buyer gets, as state|updated_at.
create function pg_temp.summ(p_case integer) returns text language plpgsql as $$
declare
  v text;
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', pg_temp.mu(81098), 'role', 'authenticated')::text, true);
  set local role authenticated;
  select string_agg(s.refund_state || '|' || coalesce(s.refund_updated_at::text, '-'), ',')
  into v from public.fn_get_shipment_cancellation_summary(pg_temp.mu(81200 + p_case)) s;
  reset role;
  return v;
end $$;
create function pg_temp.recovery(p_case integer) returns jsonb language sql as $$
  select public.fn_get_shipment_cancellation_recovery(pg_temp.mu(81200 + p_case))
$$;
-- The lease answer, or {"error": <message>} when it raises, so one refusal does not end the file.
create function pg_temp.lease(p_case integer) returns jsonb language plpgsql as $$
begin
  return public.fn_lease_overdue_refund_replay(pg_temp.mu(81200 + p_case));
exception when others then
  return jsonb_build_object('error', sqlerrm);
end $$;

-- 1. Summary --------------------------------------------------------------------------------------
select pg_temp.op(n) from generate_series(1, 12) n;
-- 1: the columns say succeeded, the record says pending.
select pg_temp.old_refund(1, 'succeeded', -5);
select pg_temp.new_refund(1, 're_new_1', 'pending', -3);
-- 2: only the record has a refund, and it failed.
select pg_temp.new_refund(2, 're_new_2', 'failed', -3);
-- 3: the columns say a failed refund was resolved; the records have the failed refund and no resolution.
select pg_temp.old_refund(3, 'failed', -5);
select pg_temp.old_resolution(3);
select pg_temp.new_refund(3, 're_new_3', 'failed', -3);
-- 4: the columns say failed and unresolved; the records have the failed refund and its resolution.
select pg_temp.old_refund(4, 'failed', -5);
select pg_temp.new_refund(4, 're_new_4', 'failed', -3);
select pg_temp.new_resolution(4);
-- 5: escalated only in the columns; 6: only in the records.
select pg_temp.old_escalation(5, -4);
select pg_temp.new_escalation(6, -4);
-- 7: a review open only in the columns; 8: only in the records.
select pg_temp.old_review(7, null);
select pg_temp.new_review(8, null);
-- 9: the columns say closed_no_refund, the record says refund_approved; 10: the reverse.
select pg_temp.old_review(9, 'closed_no_refund');
select pg_temp.new_review(9, 'refund_approved');
select pg_temp.old_review(10, 'refund_approved');
select pg_temp.new_review(10, 'closed_no_refund');
-- 11: a failed refund, then a succeeded one recorded later; 12: a failed refund, then a pending one recorded
-- later with an older created_at.
select pg_temp.new_refund(11, 're_new_11a', 'failed', -6, -9);
select pg_temp.new_refund(11, 're_new_11b', 'succeeded', -2, -4);
select pg_temp.new_refund(12, 're_new_12a', 'failed', -6, -4);
select pg_temp.new_refund(12, 're_new_12b', 'pending', -2, -9);

select is(pg_temp.summ(1), 'processing|' || pg_temp.t(-3),
  'summary: the state and time come from the refund record, not the refund columns');
select is(pg_temp.summ(2), 'delayed|' || pg_temp.t(-3), 'summary: a failed refund record is delayed');
select is(pg_temp.summ(3), 'delayed|' || pg_temp.t(-3),
  'summary: a resolution only in the columns does not make the failed refund refunded');
select is(pg_temp.summ(4), 'refunded|' || pg_temp.t(-3), 'summary: a resolution record makes the failed refund refunded');
select is(pg_temp.summ(5), 'processing|-', 'summary: an escalation only in the columns is not delayed');
select is(pg_temp.summ(6), 'delayed|-', 'summary: an escalation record is delayed');
select is(pg_temp.summ(7), 'processing|-', 'summary: a review open only in the columns is not delayed');
select is(pg_temp.summ(8), 'delayed|-', 'summary: an open review record is delayed');
select is(pg_temp.summ(9), 'processing|-', 'summary: a review record approved for refund is not delayed');
select is(pg_temp.summ(10), 'delayed|-', 'summary: a review record closed without refund is delayed');
select is(pg_temp.summ(11) || ' ' || pg_temp.summ(12), 'refunded|' || pg_temp.t(-2) || ' processing|' || pg_temp.t(-2),
  'summary: the refund recorded last decides the state and time');

-- 2. Recovery read ----------------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"role": "service_role"}', true);
select pg_temp.op(n) from generate_series(21, 23) n;
-- 21: the columns say re_old_21 succeeded and escalated at -4; the records say re_new_21 pending, escalated at -2.
select pg_temp.old_refund(21, 'succeeded', -5);
select pg_temp.old_escalation(21, -4);
select pg_temp.new_refund(21, 're_new_21', 'pending', -3);
select pg_temp.new_escalation(21, -2);
-- 22: a refund and an escalation only in the columns.
select pg_temp.old_refund(22, 'pending', -5);
select pg_temp.old_escalation(22, -4);
-- 23: a failed refund, then a pending one recorded later; 25: a claimed operation that never started.
select pg_temp.new_refund(23, 're_new_23a', 'failed', -6, -9);
select pg_temp.new_refund(23, 're_new_23b', 'pending', -2, -4);
select pg_temp.op(25);
update public.shipment_cancellation_operations set external_started_at = null where shipment_id = pg_temp.mu(81225);
select pg_temp.new_refund(25, 're_new_25', 'pending', -3);

select is(pg_temp.recovery(21),
  jsonb_build_object('operation_key', 'cancel_shipment_' || pg_temp.mu(81221), 'order_id', pg_temp.mu(81121),
    'source', 'buyer', 'actor_id', pg_temp.mu(81098), 'reason', 'records test',
    'refund_request', jsonb_build_object('payment_intent', 'pi_test_81121', 'amount', 11000),
    'cancellation_loss_cents', 300, 'refund_id', 're_new_21', 'refund_status', 'pending',
    'external_started_at', pg_temp.t(-10), 'recovery_escalated_at', pg_temp.t(-2)),
  'recovery: the refund and the escalation come from the records, everything else from the operation');
select is(pg_temp.recovery(22) - array['operation_key', 'order_id', 'source', 'actor_id', 'reason', 'refund_request',
    'cancellation_loss_cents', 'external_started_at'],
  jsonb_build_object('refund_id', null, 'refund_status', null, 'recovery_escalated_at', null),
  'recovery: a refund and an escalation only in the columns read as none');
select is((pg_temp.recovery(23) ->> 'refund_id') || ':' || (pg_temp.recovery(23) ->> 'refund_status'), 're_new_23b:pending',
  'recovery: the refund recorded last is the one returned');
select is(coalesce(pg_temp.recovery(25)::text, 'null'), 'null', 'recovery: an operation that never started still reads as NULL');

-- 3. Replay lease -----------------------------------------------------------------------------------
select pg_temp.op(n, 'admin_overdue_payout') from generate_series(31, 38) n;
-- 31: escalated only in the columns; 32: only in the records.
select pg_temp.old_escalation(31, -4);
select pg_temp.new_escalation(32, -4);
-- 33: escalated in both, a refund only in the columns; 34: only in the records.
select pg_temp.old_escalation(n, -4) from unnest(array[33, 34, 35, 36, 38]) n;
select pg_temp.new_escalation(n, -4) from unnest(array[33, 34, 35, 36, 38]) n;
select pg_temp.old_refund(33, 'pending', -3);
select pg_temp.new_refund(34, 're_new_34', 'failed', -3);
-- 35: a resolution only in the columns; 36: only in the records.
select pg_temp.old_resolution(35);
select pg_temp.new_resolution(36);
-- 37: not escalated, with a refund record: the escalation check comes before the busy check.
select pg_temp.new_refund(37, 're_new_37', 'pending', -3);
-- 38: escalated, with a refund of a dispute on the same shipment.
select pg_temp.money_dispute(81338, 81238);
insert into public.refunds (stripe_refund_id, stripe_payment_intent_id, amount_cents, purpose, shipment_id, dispute_id,
  status, status_updated_at)
values ('re_dispute_38', 'pi_test_81138', 5000, 'dispute', pg_temp.mu(81238), pg_temp.mu(81338), 'pending', pg_temp.t(-3));

select is(pg_temp.lease(31), '{"error": "OVERDUE_REFUND_NOT_ESCALATED"}'::jsonb,
  'lease: an escalation only in the columns is not escalated');
select is(pg_temp.lease(32) ->> 'status', 'leased', 'lease: an escalation record lets the replay take the lease');
select is(pg_temp.lease(33) ->> 'status', 'leased', 'lease: a refund only in the columns does not make it busy');
select is(pg_temp.lease(34), '{"status": "busy"}'::jsonb, 'lease: a refund record, even a failed one, makes it busy');
select is(pg_temp.lease(35) ->> 'status', 'leased', 'lease: a resolution only in the columns does not make it busy');
select is(pg_temp.lease(36), '{"status": "busy"}'::jsonb, 'lease: a resolution record makes it busy');
select is(pg_temp.lease(37), '{"error": "OVERDUE_REFUND_NOT_ESCALATED"}'::jsonb,
  'lease: an operation that is not escalated raises before its refund record is considered');
select is(pg_temp.lease(38) ->> 'status', 'leased', 'lease: a dispute refund of the same shipment is not the operation''s refund');
create function pg_temp.lease_live(p_case integer) returns text language sql as $$
  select (claim_expires_at > now())::text from public.shipment_cancellation_operations
  where shipment_id = pg_temp.mu(81200 + p_case)
$$;
select is(pg_temp.lease_live(33) || ',' || pg_temp.lease_live(34) || ',' || pg_temp.lease_live(36), 'true,false,false',
  'lease: only the leased operation stores a new lease; busy ones keep theirs');
select is(
  (select count(*) from public.refunds where cancellation_operation_id = pg_temp.mu(81234))
    || ':' || (select count(*) from public.shipment_refund_resolutions where shipment_id = pg_temp.mu(81236))
    || ':' || (select count(*) from public.shipment_refund_escalations
               where shipment_id in (select pg_temp.mu(n) from generate_series(81231, 81238) n)),
  '1:1:6', 'lease: reading the records writes none');

select * from finish();
rollback;
