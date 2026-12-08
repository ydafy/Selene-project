-- fn_escalate_shipment_cancellation and fn_resolve_shipment_cancellation_refund read the
-- operation's refund from public.refunds (#648, P22a), not from the refund_* columns of
-- shipment_cancellation_operations, which P22d drops (docs/specs/money-core.md, "Refund and
-- cancellation records"). Each fixture makes the two copies disagree, so only a function that
-- reads the records gets every answer right; the writers keep both copies equal until P22c,
-- and the escalation and resolution history tests cover that case. The escalation and
-- resolution columns stay both written and read until P23. No time is compared across copies
-- (#847).
-- Runs against the local database only: `supabase start`, then `bun run test:db`.
begin;
select plan(14);
\ir ../fixtures/money.psql

-- Users: 78400 seller of every sale, 78499 admin; case n is bought by n, whose order is
-- n + 100 and shipment n + 200.
select pg_temp.money_user(78400);
select pg_temp.money_user(78499, 'admin');
select pg_temp.money_user(n) from generate_series(78401, 78407) n;

-- A paid sale with a started operation and no refund in either copy.
create function pg_temp.sale(p_buyer integer) returns void language plpgsql as $$
begin
  perform pg_temp.money_shipment(p_buyer + 100, p_buyer + 200, 78400, p_buyer, 'paid');
  insert into public.shipment_cancellation_operations (
    shipment_id, order_id, source, actor_id, reason, claim_token, claim_expires_at, external_started_at,
    refund_request, cancellation_loss_cents)
  values (pg_temp.mu(p_buyer + 200), pg_temp.mu(p_buyer + 100), 'preparing_timeout', null, 'records test',
    gen_random_uuid(), now() + interval '15 minutes', now(),
    jsonb_build_object('payment_intent', 'pi_test_' || (p_buyer + 100), 'amount', 11000), 300);
end $$;
-- The old copy: the operation's refund_* columns.
create function pg_temp.old_refund(p_buyer integer, p_status text) returns void language sql as $$
  update public.shipment_cancellation_operations
    set refund_id = 're_old_' || p_buyer, refund_status = p_status, refund_status_updated_at = now()
  where shipment_id = pg_temp.mu(p_buyer + 200)
$$;
-- The new copy: a public.refunds row of the operation.
create function pg_temp.new_refund(p_buyer integer, p_ref text, p_status public.refund_status)
returns void language sql as $$
  insert into public.refunds (
    stripe_refund_id, stripe_payment_intent_id, amount_cents, purpose, shipment_id,
    cancellation_operation_id, status, failure_reason, status_updated_at)
  values (p_ref, 'pi_test_' || (p_buyer + 100), 11000, 'cancellation', pg_temp.mu(p_buyer + 200),
    pg_temp.mu(p_buyer + 200), p_status, case when p_status = 'failed' then 'card_lost' end, now())
$$;
-- An escalation in both copies, as fn_escalate_shipment_cancellation writes it.
create function pg_temp.escalated(p_buyer integer) returns void language sql as $$
  update public.shipment_cancellation_operations
    set recovery_escalated_at = now(), recovery_escalation_reason = 'refund_not_found'
  where shipment_id = pg_temp.mu(p_buyer + 200);
  insert into public.shipment_refund_escalations (shipment_id, reason)
  values (pg_temp.mu(p_buyer + 200), 'refund_not_found');
$$;
create function pg_temp.escalate(p_buyer integer) returns jsonb language sql as $$
  select public.fn_escalate_shipment_cancellation(pg_temp.mu(p_buyer + 200), 'refund_not_found')
$$;
create function pg_temp.resolve(p_buyer integer) returns jsonb language sql as $$
  select public.fn_resolve_shipment_cancellation_refund(pg_temp.mu(p_buyer + 200), pg_temp.mu(78499),
    'spei-' || p_buyer)
$$;
-- What a resolve may write: old resolution|resolution row|audit row|shipment status.
create function pg_temp.written(p_buyer integer) returns text language sql as $$
  select coalesce(o.refund_resolution_reference, '-')
    || '|' || (select count(*) from public.shipment_refund_resolutions r where r.shipment_id = o.shipment_id)
    || '|' || (select count(*) from public.admin_audit_logs a
      where a.target_id = o.shipment_id and a.action_type = 'SHIPMENT_REFUND_RESOLVED')
    || '|' || (select s.status::text from public.shipments s where s.id = o.shipment_id)
  from public.shipment_cancellation_operations o where o.shipment_id = pg_temp.mu(p_buyer + 200)
$$;
-- The audit row's refund fields and the resolution row's refund: refund_id|refund_status|resolution refund.
create function pg_temp.resolved_refund(p_buyer integer) returns text language sql as $$
  select coalesce(a.details ->> 'refund_id', '-') || '|' || coalesce(a.details ->> 'refund_status', '-')
    || '|' || coalesce((select f.stripe_refund_id from public.shipment_refund_resolutions r
      join public.refunds f on f.id = r.refund_id where r.shipment_id = a.target_id), '-')
  from public.admin_audit_logs a
  where a.target_id = pg_temp.mu(p_buyer + 200) and a.action_type = 'SHIPMENT_REFUND_RESOLVED'
$$;

select pg_temp.sale(n) from generate_series(78401, 78407) n;
-- 78401: only the old copy has a refund.
select pg_temp.old_refund(78401, 'failed');
-- 78402: only the record has a refund.
select pg_temp.new_refund(78402, 're_78402', 'failed');
-- 78403: escalated; only the record has a refund, failed.
select pg_temp.escalated(78403);
select pg_temp.new_refund(78403, 're_78403', 'failed');
-- 78404: the old copy says failed, the record succeeded.
select pg_temp.old_refund(78404, 'failed');
select pg_temp.new_refund(78404, 're_78404', 'succeeded');
-- 78405: not escalated; only the old copy has a refund, failed.
select pg_temp.old_refund(78405, 'failed');
-- 78406: escalated; only the record has a refund, still pending.
select pg_temp.escalated(78406);
select pg_temp.new_refund(78406, 're_78406', 'pending');
-- 78407: escalated; two failed refunds in the record, recorded in order a, b.
select pg_temp.escalated(78407);
select pg_temp.new_refund(78407, 're_78407_a', 'failed');
select pg_temp.new_refund(78407, 're_78407_b', 'failed');

select set_config('request.jwt.claims', '{"role": "service_role"}', true);

-- Escalation: "no refund recorded" means no public.refunds row of the operation.
select is(pg_temp.escalate(78401) ->> 'escalated', 'true',
  'escalate: an operation whose refund exists only in the old columns escalates');
select is((select e.reason from public.shipment_refund_escalations e where e.shipment_id = pg_temp.mu(78601))
  || '|' || (select o.recovery_escalation_reason from public.shipment_cancellation_operations o
    where o.shipment_id = pg_temp.mu(78601)),
  'refund_not_found|refund_not_found',
  'escalate: both escalation copies are written');
select is(pg_temp.escalate(78402) ->> 'escalated', 'false',
  'escalate: an operation with a public.refunds row does not escalate');
select is((select count(*) from public.shipment_refund_escalations e where e.shipment_id = pg_temp.mu(78602))::text
  || '|' || coalesce((select o.recovery_escalation_reason from public.shipment_cancellation_operations o
    where o.shipment_id = pg_temp.mu(78602)), '-'),
  '0|-',
  'escalate: an operation with a refund record gets no escalation in either copy');

-- Resolution: the refund guard, the audit fields and the resolution's refund come from public.refunds.
select is(pg_temp.resolve(78403) ->> 'resolved', 'true',
  'resolve: an escalated operation whose recorded refund failed is resolved');
select is(pg_temp.resolved_refund(78403), 're_78403|failed|re_78403',
  'resolve: the audit row and the resolution name the recorded refund and its status');
select is(pg_temp.written(78403), 'spei-78403|1|1|cancelled',
  'resolve: both resolution copies, one audit row, and the paid shipment is cancelled');

select throws_ok($$ select pg_temp.resolve(78404) $$, 'P0001', 'REFUND_NOT_RESOLVABLE',
  'resolve: a recorded succeeded refund is not resolvable, whatever the old columns say');
select is(pg_temp.written(78404), '-|0|0|paid', 'resolve: the refused call writes nothing');

select throws_ok($$ select pg_temp.resolve(78405) $$, 'P0001', 'REFUND_NOT_RESOLVABLE',
  'resolve: a refund only in the old columns of an operation not escalated is not resolvable');
select is(pg_temp.written(78405), '-|0|0|paid', 'resolve: the refused call writes nothing');

select throws_ok($$ select pg_temp.resolve(78406) $$, 'P0001', 'REFUND_NOT_RESOLVABLE',
  'resolve: an escalated operation whose recorded refund is pending is not resolvable');
select is(pg_temp.written(78406), '-|0|0|paid', 'resolve: the refused call writes nothing');

select pg_temp.resolve(78407);
select is(pg_temp.resolved_refund(78407), 're_78407_b|failed|re_78407_b',
  'resolve: with two failed refunds, the audit row and the resolution name the one recorded last');

select * from finish();
rollback;
