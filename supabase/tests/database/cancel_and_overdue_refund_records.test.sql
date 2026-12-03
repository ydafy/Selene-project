-- fn_cancel_shipment and fn_complete_overdue_payout_refund read the refund records (#648,
-- P15): their refund guard, the buyer notice and the response's refund_id read
-- public.refunds and public.shipment_refund_resolutions, not the refund_* columns of
-- shipment_cancellation_operations (docs/specs/money-core.md, "Refund and cancellation
-- records" and "Code path changes"). Each fixture makes the two copies disagree, so only a
-- function that reads the records gets every answer right; the writers keep both copies
-- equal (P8 to P10), and the cancellation and overdue payout refund tests cover that case.
-- The rule for an operation's refunds, whatever their number: one succeeded (the partial
-- unique index allows at most one live refund) settles the refund; otherwise an admin
-- resolution settles a cancellation, and settles an overdue payout refund only when the
-- operation has refunds and all of them failed or were canceled. The response's refund_id
-- is the live refund, else the one the resolution names, else the only refund.
-- Runs against the local database only: `supabase start`, then `bun run test:db`.
begin;
select plan(21);
\ir ../fixtures/money.psql

-- Users: 76000 seller of every sale, 76099 admin; case n is bought by n, whose order is
-- n + 100 and shipment n + 200. Cases 76101-76108 cancel a paid shipment, 76111-76119
-- complete the overdue payout refund of a completed one.
select pg_temp.money_user(76000);
select pg_temp.money_user(76099, 'admin');
select pg_temp.money_user(n) from generate_series(76101, 76108) n;
select pg_temp.money_user(n) from generate_series(76111, 76119) n;

-- A sale with a started operation and no refund in either copy (76108 has no operation).
create function pg_temp.sale(p_buyer integer, p_overdue boolean) returns void language plpgsql as $$
begin
  perform pg_temp.money_shipment(p_buyer + 100, p_buyer + 200, 76000, p_buyer,
    case when p_overdue then 'completed' else 'paid' end::public.order_status);
  if p_overdue then
    update public.shipments set completed_at = now() - interval '40 days', label_provider_cost_cents = 15000
    where id = pg_temp.mu(p_buyer + 200);
  end if;
  insert into public.shipment_cancellation_operations (
    shipment_id, order_id, source, actor_id, reason, claim_token, claim_expires_at, external_started_at,
    refund_request, cancellation_loss_cents)
  values (pg_temp.mu(p_buyer + 200), pg_temp.mu(p_buyer + 100),
    case when p_overdue then 'admin_overdue_payout' else 'preparing_timeout' end,
    case when p_overdue then pg_temp.mu(76099) end, 'records test',
    gen_random_uuid(), now() + interval '15 minutes', now(),
    jsonb_build_object('payment_intent', 'pi_test_' || (p_buyer + 100), 'amount', 11000), 300);
end $$;
-- The old copy: the operation's refund_* columns.
create function pg_temp.old_refund(p_buyer integer, p_status text, p_resolved boolean default false)
returns void language sql as $$
  update public.shipment_cancellation_operations set
    refund_id = 're_old_' || p_buyer,
    refund_status = p_status,
    refund_status_updated_at = now(),
    refund_resolved_at = case when p_resolved then now() end,
    refund_resolved_by = case when p_resolved then pg_temp.mu(76099) end,
    refund_resolution_reference = case when p_resolved then 'old-ref' end
  where shipment_id = pg_temp.mu(p_buyer + 200)
$$;
-- The new copy: a public.refunds row of the operation, and its resolution.
create function pg_temp.new_refund(p_buyer integer, p_ref text, p_status public.refund_status)
returns void language sql as $$
  insert into public.refunds (
    stripe_refund_id, stripe_payment_intent_id, amount_cents, purpose, shipment_id,
    cancellation_operation_id, status, failure_reason, status_updated_at)
  select p_ref, 'pi_test_' || (p_buyer + 100), 11000,
    case when c.source = 'admin_overdue_payout' then 'overdue_payout' else 'cancellation' end::public.refund_purpose,
    c.shipment_id, c.shipment_id, p_status, case when p_status = 'failed' then 'card_lost' end, now()
  from public.shipment_cancellation_operations c where c.shipment_id = pg_temp.mu(p_buyer + 200)
$$;
create function pg_temp.new_resolution(p_buyer integer, p_ref text) returns void language sql as $$
  insert into public.shipment_refund_resolutions (shipment_id, refund_id, reference, resolved_by)
  values (pg_temp.mu(p_buyer + 200), (select r.id from public.refunds r where r.stripe_refund_id = p_ref),
    'spei-' || p_buyer, pg_temp.mu(76099))
$$;
create function pg_temp.cancel(p_buyer integer) returns text language sql as $$
  select c.success::text || ':' || coalesce(c.error_message, '-')
  from public.fn_cancel_shipment(pg_temp.mu(p_buyer + 200), 'system', 'records test', null) c
$$;
-- A raised error is returned as its message; the block's savepoint undoes the call.
create function pg_temp.finish(p_buyer integer) returns text language plpgsql as $$
declare
  r jsonb;
begin
  r := public.fn_complete_overdue_payout_refund(pg_temp.mu(p_buyer + 200));
  return (r ->> 'shipment_status') || ':' || coalesce(r ->> 'refund_id', '-');
exception when others then
  return 'raised:' || sqlerrm;
end $$;
create function pg_temp.statuses(p_buyers integer[]) returns text language sql as $$
  select string_agg(right(s.id::text, 5) || ':' || s.status::text, ' ' order by s.id)
  from public.shipments s where s.id in (select pg_temp.mu(n + 200) from unnest(p_buyers) n)
$$;

select pg_temp.sale(n, false) from generate_series(76101, 76107) n;
select pg_temp.money_shipment(76208, 76308, 76000, 76108, 'paid');
select pg_temp.sale(n, true) from generate_series(76111, 76119) n;

-- 76101: the old copy says succeeded, the record pending.
select pg_temp.old_refund(76101, 'succeeded');
select pg_temp.new_refund(76101, 're_76101', 'pending');
-- 76102: the old copy says pending, the record succeeded.
select pg_temp.old_refund(76102, 'pending');
select pg_temp.new_refund(76102, 're_76102', 'succeeded');
-- 76103: both copies failed; only the old copy is resolved.
select pg_temp.old_refund(76103, 'failed', true);
select pg_temp.new_refund(76103, 're_76103', 'failed');
-- 76104: both copies failed; only the record is resolved.
select pg_temp.old_refund(76104, 'failed');
select pg_temp.new_refund(76104, 're_76104', 'failed');
select pg_temp.new_resolution(76104, 're_76104');
-- 76105: a failed refund retried with a succeeded one; the old copy says pending.
select pg_temp.old_refund(76105, 'pending');
select pg_temp.new_refund(76105, 're_76105_a', 'failed');
select pg_temp.new_refund(76105, 're_76105_b', 'succeeded');
-- 76106: an escalated operation without a refund, resolved only in the record.
select pg_temp.new_resolution(76106, null);
-- 76107: a failed refund retried with a pending one; the old copy says succeeded.
select pg_temp.old_refund(76107, 'succeeded');
select pg_temp.new_refund(76107, 're_76107_a', 'failed');
select pg_temp.new_refund(76107, 're_76107_b', 'pending');

-- 76111: the old copy says succeeded, the record pending.
select pg_temp.old_refund(76111, 'succeeded');
select pg_temp.new_refund(76111, 're_76111', 'pending');
-- 76112: the old copy says pending, the record succeeded.
select pg_temp.old_refund(76112, 'pending');
select pg_temp.new_refund(76112, 're_76112', 'succeeded');
-- 76113: both copies failed; only the old copy is resolved.
select pg_temp.old_refund(76113, 'failed', true);
select pg_temp.new_refund(76113, 're_76113', 'failed');
-- 76114: both copies failed; only the record is resolved.
select pg_temp.old_refund(76114, 'failed');
select pg_temp.new_refund(76114, 're_76114', 'failed');
select pg_temp.new_resolution(76114, 're_76114');
-- 76115: the old copy says succeeded; the record failed and is resolved.
select pg_temp.old_refund(76115, 'succeeded');
select pg_temp.new_refund(76115, 're_76115', 'failed');
select pg_temp.new_resolution(76115, 're_76115');
-- 76116: a failed refund retried with a succeeded one; the old copy says pending.
select pg_temp.old_refund(76116, 'pending');
select pg_temp.new_refund(76116, 're_76116_a', 'failed');
select pg_temp.new_refund(76116, 're_76116_b', 'succeeded');
-- 76117: a failed refund and a canceled retry, the second one resolved; no old refund.
select pg_temp.new_refund(76117, 're_76117_a', 'failed');
select pg_temp.new_refund(76117, 're_76117_b', 'canceled');
select pg_temp.new_resolution(76117, 're_76117_b');
-- 76118: a resolved failed refund and a pending retry; the old copy is failed and resolved.
select pg_temp.old_refund(76118, 'failed', true);
select pg_temp.new_refund(76118, 're_76118_a', 'failed');
select pg_temp.new_resolution(76118, 're_76118_a');
select pg_temp.new_refund(76118, 're_76118_b', 'pending');
-- 76119: a resolution without a refund in either copy.
select pg_temp.new_resolution(76119, null);

select set_config('request.jwt.claims', '{"role": "service_role"}', true);

-- fn_cancel_shipment
select is(pg_temp.cancel(76101), 'false:REFUND_NOT_SUCCEEDED',
  'cancel: a pending refund record refuses, whatever the old columns say');
select is(pg_temp.cancel(76102), 'true:-', 'cancel: a succeeded refund record cancels, whatever the old columns say');
select is(pg_temp.cancel(76103), 'false:REFUND_NOT_SUCCEEDED',
  'cancel: a failed refund resolved only in the old columns refuses: the resolution record decides');
select is(pg_temp.cancel(76104), 'true:-', 'cancel: a failed refund with a resolution record cancels');
select is(pg_temp.cancel(76105), 'true:-', 'cancel: a failed refund retried with a succeeded one cancels');
select is(pg_temp.cancel(76106), 'true:-', 'cancel: a resolution record without a refund cancels');
select is(pg_temp.cancel(76107), 'false:REFUND_NOT_SUCCEEDED',
  'cancel: a failed refund retried with a pending one refuses');
select is((select c.success::text || ':' || c.error_message
           from public.fn_cancel_shipment(pg_temp.mu(76308), 'system', 'records test', null) c),
  'false:REFUND_NOT_SUCCEEDED', 'cancel: a shipment without an operation refuses');
select is(pg_temp.statuses(array[76101, 76102, 76103, 76104, 76105, 76106, 76107]),
  '76301:paid 76302:cancelled 76303:paid 76304:cancelled 76305:cancelled 76306:cancelled 76307:paid',
  'cancel: only the shipments the records allow are cancelled');

-- fn_complete_overdue_payout_refund
select is(pg_temp.finish(76111), 'raised:REFUND_NOT_SUCCEEDED',
  'overdue: a pending refund record refuses, whatever the old columns say');
select is(pg_temp.finish(76112), 'refunded:re_76112',
  'overdue: a succeeded refund record refunds, and the response names the record');
select is(pg_temp.finish(76113), 'raised:REFUND_NOT_SUCCEEDED',
  'overdue: a failed refund resolved only in the old columns refuses');
select is(pg_temp.finish(76114), 'refunded:re_76114', 'overdue: a failed refund with a resolution record refunds');
select is(pg_temp.finish(76115), 'refunded:re_76115',
  'overdue: a resolved failed record refunds although the old copy says succeeded');
select is(pg_temp.finish(76116), 'refunded:re_76116_b',
  'overdue: a failed refund retried with a succeeded one refunds and names the succeeded one');
select is(pg_temp.finish(76117), 'refunded:re_76117_b',
  'overdue: failed and canceled refunds with a resolution refund and name the resolved one');
select is(pg_temp.finish(76118), 'raised:REFUND_NOT_SUCCEEDED',
  'overdue: a resolution with a live pending refund refuses');
select is(pg_temp.finish(76119), 'raised:REFUND_NOT_SUCCEEDED',
  'overdue: a resolution without any refund refuses, as the old copy without a refund did');
select is(pg_temp.finish(76112), 'refunded:re_76112', 'overdue: a repeated completion returns the same refund');
select is(pg_temp.statuses(array[76111, 76112, 76113, 76114, 76115, 76116, 76117, 76118, 76119]),
  '76311:completed 76312:refunded 76313:completed 76314:refunded 76315:refunded 76316:refunded '
    || '76317:refunded 76318:completed 76319:completed',
  'overdue: only the shipments the records allow are refunded');
select is(
  (select string_agg(right(n.event_payload ->> 'shipment_id', 5) || ':' || left(n.message, 12), ' '
     order by n.event_payload ->> 'shipment_id')
   from public.notifications n
   where n.event_kind = 'shipment.refunded'
     and n.event_payload ->> 'shipment_id' in (select pg_temp.mu(n + 200)::text from generate_series(76111, 76119) n)),
  '76312:Reembolsamos 76314:El reembolso 76315:El reembolso 76316:Reembolsamos 76317:El reembolso',
  'overdue: the buyer notice says refunded when a refund record succeeded, repaid by hand otherwise');

select * from finish();
rollback;
