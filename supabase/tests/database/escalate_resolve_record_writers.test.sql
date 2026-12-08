-- fn_escalate_shipment_cancellation writes and reads only public.shipment_refund_escalations,
-- and fn_resolve_shipment_cancellation_refund writes and reads only
-- public.shipment_refund_escalations and public.shipment_refund_resolutions (plus its audit row)
-- (#648, P23; docs/specs/money-core.md, "Escalation and manual repayment"). Records written
-- directly here stand for an earlier writer call.
-- Runs against the local database only: `supabase start`, then `bun run test:db`.
begin;
select plan(7);
\ir ../fixtures/money.psql

-- Users: 79600 seller of every sale, 79699 admin; case n is bought by n, whose order is
-- n + 100 and shipment n + 200.
select pg_temp.money_user(79600);
select pg_temp.money_user(79699, 'admin');
select pg_temp.money_user(n) from generate_series(79601, 79605) n;

-- A paid sale with a started operation and no refund.
create function pg_temp.sale(p_buyer integer) returns void language plpgsql as $$
begin
  perform pg_temp.money_shipment(p_buyer + 100, p_buyer + 200, 79600, p_buyer, 'paid');
  insert into public.shipment_cancellation_operations (
    shipment_id, order_id, source, actor_id, reason, claim_token, claim_expires_at, external_started_at,
    refund_request, cancellation_loss_cents)
  values (pg_temp.mu(p_buyer + 200), pg_temp.mu(p_buyer + 100), 'preparing_timeout', null, 'records test',
    gen_random_uuid(), now() + interval '15 minutes', now(),
    jsonb_build_object('payment_intent', 'pi_test_' || (p_buyer + 100), 'amount', 11000), 300);
end $$;
create function pg_temp.failed_refund(p_buyer integer) returns void language sql as $$
  insert into public.refunds (
    stripe_refund_id, stripe_payment_intent_id, amount_cents, purpose, shipment_id,
    cancellation_operation_id, status, failure_reason, status_updated_at)
  values ('re_' || p_buyer, 'pi_test_' || (p_buyer + 100), 11000, 'cancellation', pg_temp.mu(p_buyer + 200),
    pg_temp.mu(p_buyer + 200), 'failed', 'card_lost', now())
$$;
create function pg_temp.escalation(p_buyer integer, p_reason text) returns void language sql as $$
  insert into public.shipment_refund_escalations (shipment_id, reason) values (pg_temp.mu(p_buyer + 200), p_reason)
$$;
-- Each call returns its response, or its error as a JSON string, so one failure fails one test.
create function pg_temp.escalate(p_buyer integer) returns jsonb language plpgsql as $$
begin
  return public.fn_escalate_shipment_cancellation(pg_temp.mu(p_buyer + 200), 'refund_not_found');
exception when others then return to_jsonb(sqlerrm);
end $$;
create function pg_temp.resolve(p_buyer integer) returns jsonb language plpgsql as $$
begin
  return public.fn_resolve_shipment_cancellation_refund(pg_temp.mu(p_buyer + 200), pg_temp.mu(79699),
    'spei-' || p_buyer);
exception when others then return to_jsonb(sqlerrm);
end $$;
-- escalation rows|escalation reason|resolution rows|resolution reference|audit rows|audit escalation_reason|shipment
create function pg_temp.records(p_buyer integer) returns text language sql as $$
  select (select count(*) from public.shipment_refund_escalations e where e.shipment_id = s.id)
    || '|' || coalesce((select e.reason from public.shipment_refund_escalations e where e.shipment_id = s.id), '-')
    || '|' || (select count(*) from public.shipment_refund_resolutions r where r.shipment_id = s.id)
    || '|' || coalesce((select r.reference from public.shipment_refund_resolutions r where r.shipment_id = s.id), '-')
    || '|' || (select count(*) from public.admin_audit_logs a
      where a.target_id = s.id and a.action_type = 'SHIPMENT_REFUND_RESOLVED')
    || '|' || coalesce((select a.details ->> 'escalation_reason' from public.admin_audit_logs a
      where a.target_id = s.id and a.action_type = 'SHIPMENT_REFUND_RESOLVED'), '-')
    || '|' || s.status::text
  from public.shipments s where s.id = pg_temp.mu(p_buyer + 200)
$$;

select pg_temp.sale(n) from generate_series(79601, 79605) n;
-- 79601: nothing yet.
-- 79602: already escalated (refund_ambiguous).
select pg_temp.escalation(79602, 'refund_ambiguous');
-- 79603: escalated (refund_ambiguous), no refund.
select pg_temp.escalation(79603, 'refund_ambiguous');
-- 79604: a failed refund, already resolved with reference first-ref.
select pg_temp.failed_refund(79604);
insert into public.shipment_refund_resolutions (shipment_id, refund_id, reference, resolved_by)
select pg_temp.mu(79804), r.id, 'first-ref', pg_temp.mu(79699)
from public.refunds r where r.cancellation_operation_id = pg_temp.mu(79804);
-- 79605: a failed refund, never escalated.
select pg_temp.failed_refund(79605);

select set_config('request.jwt.claims', '{"role": "service_role"}', true);

select is(pg_temp.escalate(79601) ->> 'escalated', 'true', 'escalate: a started operation without a refund escalates');
select is(pg_temp.records(79601), '1|refund_not_found|0|-|0|-|paid', 'escalate: one escalation row with the reason');

select is(pg_temp.escalate(79602) ->> 'escalated', 'false',
  'escalate: an operation with an escalation row does not escalate again');
select is(pg_temp.records(79602), '1|refund_ambiguous|0|-|0|-|paid',
  'escalate: the repeat keeps the first escalation row and writes nothing');

select is(pg_temp.resolve(79603)::text || '|' || pg_temp.records(79603),
  '{"resolved": true, "reference": "spei-79603", "amount_owed_cents": 11000, "shipment_cancelled": true}'
  || '|1|refund_ambiguous|1|spei-79603|1|refund_ambiguous|cancelled',
  'resolve: an operation escalated in its record without a refund is resolved, and the audit names the record''s reason');

select is(pg_temp.resolve(79604)::text || '|' || pg_temp.records(79604),
  '{"resolved": false, "reference": "first-ref", "amount_owed_cents": 11000, "shipment_cancelled": false}'
  || '|0|-|1|first-ref|0|-|paid',
  'resolve: an operation with a resolution row returns its reference and writes nothing');

select is(pg_temp.resolve(79605) ->> 'resolved' || '|' || pg_temp.records(79605),
  'true|0|-|1|spei-79605|1|-|cancelled',
  'resolve: a failed refund without escalation is resolved; the audit has no escalation reason');

select * from finish();
rollback;
