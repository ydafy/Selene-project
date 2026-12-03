-- fn_close_account reads the refund records (#648, P14): the pending_refunds blocker of a
-- started shipment cancellation reads public.refunds and public.shipment_refund_resolutions,
-- not the refund_* columns of shipment_cancellation_operations
-- (docs/specs/money-core.md, "Refund and cancellation records" and "Code path changes").
-- Each fixture makes the two copies disagree, so only a closure that reads the records
-- gets every answer right; the writers keep both copies equal (P8 to P10), and
-- account_closure_blockers.test.sql covers that case.
-- An operation's refund is settled when one of its refunds succeeded; it is unsettled
-- when it has refunds and none succeeded (a live pending or requires_action refund, or
-- only failed and canceled ones), until an admin records a resolution.
-- Runs against the local database only: `supabase start`, then `bun run test:db`.
begin;
select plan(14);
\ir ../fixtures/money.psql

-- Users: 75000 seller of every sale, 75099 admin; each case n closes buyer n (or seller
-- 75120), whose order is n + 100 and shipment n + 200.
select pg_temp.money_user(75000);
select pg_temp.money_user(75099, 'admin');
select pg_temp.money_user(n) from generate_series(75101, 75110) n;
select pg_temp.money_user(75120);
select pg_temp.money_user(75121);

-- A finished sale of p_seller to p_buyer with a started cancellation operation and no
-- refund in either copy.
create function pg_temp.sale(p_buyer integer, p_status public.order_status, p_seller integer default 75000)
returns void language plpgsql as $$
begin
  perform pg_temp.money_shipment(p_buyer + 100, p_buyer + 200, p_seller, p_buyer, p_status);
  -- The shipment trigger derives the order status; pin it to the requested one.
  update public.orders set status = p_status where id = pg_temp.mu(p_buyer + 100);
  insert into public.shipment_cancellation_operations (
    shipment_id, order_id, source, reason, claim_token, claim_expires_at, external_started_at)
  values (pg_temp.mu(p_buyer + 200), pg_temp.mu(p_buyer + 100), 'preparing_timeout', 'closure test',
    gen_random_uuid(), now() + interval '15 minutes', now());
end $$;
-- The old copy: the operation's refund_* columns (p_status NULL leaves them empty).
create function pg_temp.old_refund(p_buyer integer, p_status text, p_resolved boolean default false)
returns void language sql as $$
  update public.shipment_cancellation_operations set
    refund_id = case when p_status is not null then 're_old_' || p_buyer end,
    refund_status = p_status,
    refund_status_updated_at = case when p_status is not null then now() end,
    refund_resolved_at = case when p_resolved then now() end,
    refund_resolved_by = case when p_resolved then pg_temp.mu(75099) end,
    refund_resolution_reference = case when p_resolved then 'old-ref' end
  where shipment_id = pg_temp.mu(p_buyer + 200)
$$;
-- The new copy: one public.refunds row of the operation.
create function pg_temp.new_refund(p_buyer integer, p_ref text, p_status public.refund_status)
returns void language sql as $$
  insert into public.refunds (
    stripe_refund_id, stripe_payment_intent_id, amount_cents, purpose, shipment_id,
    cancellation_operation_id, status, failure_reason, status_updated_at)
  values (p_ref, 'pi_test_' || (p_buyer + 100), 100000, 'cancellation', pg_temp.mu(p_buyer + 200),
    pg_temp.mu(p_buyer + 200), p_status, case when p_status = 'failed' then 'card_lost' end, now())
$$;
create function pg_temp.new_resolution(p_buyer integer, p_ref text) returns void language sql as $$
  insert into public.shipment_refund_resolutions (shipment_id, refund_id, reference, resolved_by)
  values (pg_temp.mu(p_buyer + 200), (select r.id from public.refunds r where r.stripe_refund_id = p_ref),
    'spei-' || p_buyer, pg_temp.mu(75099))
$$;
create function pg_temp.close(p_user integer) returns text language sql as $$
  select r ->> 'status' || ':' || coalesce(r ->> 'reason', '-')
  from (select public.fn_close_account(pg_temp.mu(p_user)) as r) x
$$;

select pg_temp.sale(n, 'cancelled') from generate_series(75101, 75108) n;
select pg_temp.sale(75110, 'cancelled');
select pg_temp.sale(75109, 'completed');
select pg_temp.sale(75121, 'cancelled', 75120);

-- 75101: only the record has a refund, pending.
select pg_temp.new_refund(75101, 're_75101', 'pending');
-- 75102 / 75103: the old copy says succeeded, the record requires_action / failed.
select pg_temp.old_refund(n, 'succeeded') from unnest(array[75102, 75103]) n;
select pg_temp.new_refund(75102, 're_75102', 'requires_action');
select pg_temp.new_refund(75103, 're_75103', 'failed');
-- 75104: only the record has a refund, canceled.
select pg_temp.new_refund(75104, 're_75104', 'canceled');
-- 75105: both copies failed; only the record is resolved by an admin.
select pg_temp.old_refund(75105, 'failed');
select pg_temp.new_refund(75105, 're_75105', 'failed');
select pg_temp.new_resolution(75105, 're_75105');
-- 75106: the old copy says pending, the record succeeded.
select pg_temp.old_refund(75106, 'pending');
select pg_temp.new_refund(75106, 're_75106', 'succeeded');
-- 75107 / 75108: a failed refund and its retry, succeeded / still pending.
select pg_temp.old_refund(75107, 'succeeded');
select pg_temp.new_refund(75107, 're_75107_a', 'failed');
select pg_temp.new_refund(75107, 're_75107_b', 'succeeded');
select pg_temp.old_refund(75108, 'pending');
select pg_temp.new_refund(75108, 're_75108_a', 'failed');
select pg_temp.new_refund(75108, 're_75108_b', 'pending');
-- 75109: a completed shipment whose cancellation started and has no refund in either copy.
-- 75110: both copies failed; only the old copy is resolved.
select pg_temp.old_refund(75110, 'failed', true);
select pg_temp.new_refund(75110, 're_75110', 'failed');
-- 75120: the seller side of 75121, whose only refund is a pending record.
select pg_temp.new_refund(75121, 're_75121', 'pending');

select set_config('request.jwt.claims', '{"role": "service_role"}', true);

select is(pg_temp.close(75101), 'blocked:pending_refunds', 'a pending refund record blocks the buyer');
select is(pg_temp.close(75102), 'blocked:pending_refunds', 'a requires_action refund record blocks, whatever the old columns say');
select is(pg_temp.close(75103), 'blocked:pending_refunds', 'a failed refund record without a resolution blocks');
select is(pg_temp.close(75104), 'blocked:pending_refunds', 'a canceled refund record without a resolution blocks');
select is(pg_temp.close(75105), 'closed:-', 'a failed refund with a resolution record no longer blocks');
select is(pg_temp.close(75106), 'closed:-', 'a succeeded refund record no longer blocks, whatever the old columns say');
select is(pg_temp.close(75107), 'closed:-', 'a failed refund retried with a succeeded one no longer blocks');
select is(pg_temp.close(75108), 'blocked:pending_refunds', 'a failed refund retried with a pending one blocks');
select is(pg_temp.close(75109), 'blocked:pending_refunds',
  'a started cancellation without a refund blocks while its shipment is not cancelled');
select is(pg_temp.close(75110), 'blocked:pending_refunds',
  'a failed refund resolved only in the old columns blocks: the resolution record decides');
select is(pg_temp.close(75120), 'blocked:pending_refunds', 'a pending refund record blocks the seller');
select is(pg_temp.close(75121), 'blocked:pending_refunds', 'and the buyer of that sale');

select is(
  (select string_agg(right(p.id::text, 5) || ':' || (p.deleted_at is not null)::text || ':'
     || exists (select 1 from internal.account_closures c where c.user_id = p.id)::text, ' ' order by p.id)
   from public.profiles p
   where p.id in (select pg_temp.mu(n) from unnest(array[75101, 75102, 75103, 75104, 75108, 75109, 75110, 75120, 75121]) n)),
  '75101:false:false 75102:false:false 75103:false:false 75104:false:false 75108:false:false '
    || '75109:false:false 75110:false:false 75120:false:false 75121:false:false',
  'a blocked closure changes nothing');
select is(
  (select string_agg(right(p.id::text, 5) || ':' || (p.deleted_at is not null)::text || ':'
     || exists (select 1 from internal.account_closures c where c.user_id = p.id)::text, ' ' order by p.id)
   from public.profiles p
   where p.id in (select pg_temp.mu(n) from unnest(array[75105, 75106, 75107]) n)),
  '75105:true:true 75106:true:true 75107:true:true',
  'a closure the records allow anonymizes the profile and records the closure');

select * from finish();
rollback;
