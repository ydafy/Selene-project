-- Refund records (#648 T1, docs/specs/money-core.md "Refunds"): public.refunds
-- holds one row per Stripe refund and internal.refund_events its append-only
-- status history. The purpose names its owner, an owner has at most one live
-- refund, a failure reason belongs only to a failed status, a refund is never
-- deleted and only its status projection changes, an event never changes, and
-- neither table can be truncated.
-- Runs against the local database only: `supabase start`, then `bun run test:db`.
begin;
select plan(40);
\ir ../fixtures/money.psql

-- Users: 66001 seller, 66002 buyer.
select pg_temp.money_user(66001);
select pg_temp.money_user(66002);

-- A started buyer cancellation operation on a new paid shipment p_n of order p_n + 1000.
create function pg_temp.op(p_n integer) returns void language plpgsql as $$
begin
  perform pg_temp.money_shipment(p_n + 1000, p_n, 66001, 66002, 'paid');
  insert into public.shipment_cancellation_operations (
    shipment_id, order_id, source, actor_id, reason, claim_token, claim_expires_at,
    external_started_at, refund_request)
  values (pg_temp.mu(p_n), pg_temp.mu(p_n + 1000), 'buyer', pg_temp.mu(66002), 'Changed my mind',
    gen_random_uuid(), now(), now(), jsonb_build_object('payment_intent', 'pi_test_' || (p_n + 1000), 'amount', 11000));
end $$;

-- A refund row written directly as the owner, with id p_refund (random when NULL).
create function pg_temp.raw(p_purpose text, p_shipment integer, p_operation integer, p_dispute integer,
  p_status text default 'failed', p_refund text default null, p_amount bigint default 100)
returns void language sql as $$
  insert into public.refunds (stripe_refund_id, stripe_payment_intent_id, amount_cents, purpose,
    shipment_id, cancellation_operation_id, dispute_id, status, status_updated_at)
  values (coalesce(p_refund, 're_raw_' || gen_random_uuid()), 'pi_raw', p_amount, p_purpose::public.refund_purpose,
    pg_temp.mu(p_shipment), pg_temp.mu(p_operation), pg_temp.mu(p_dispute), p_status::public.refund_status, now())
$$;

-- An event of refund p_refund written directly as the owner.
create function pg_temp.raw_event(p_refund text, p_from text, p_to text, p_reason text default null,
  p_event text default null, p_by text default 'refund_records_test')
returns void language sql as $$
  insert into internal.refund_events (refund_id, from_status, to_status, failure_reason, stripe_event_id, recorded_by)
  select r.id, p_from::public.refund_status, p_to::public.refund_status, p_reason, p_event, p_by
  from public.refunds r where r.stripe_refund_id = p_refund
$$;

-- 1. Types, placement and grants --------------------------------------------------
select enum_has_labels('public', 'refund_status', array['pending', 'requires_action', 'succeeded', 'failed', 'canceled'],
  'refund_status has the five Stripe refund statuses');
select enum_has_labels('public', 'refund_purpose', array['cancellation', 'overdue_payout', 'dispute', 'checkout_recovery'],
  'refund_purpose has the four refund paths');
select is(
  (select string_agg(c.oid::regclass::text || ':' || c.relrowsecurity, ' ' order by c.oid::regclass::text)
   from pg_class c where c.oid in ('public.refunds'::regclass, 'internal.refund_events'::regclass)),
  'internal.refund_events:true refunds:true', 'refunds lives in public and refund_events in internal, both with RLS on');
select is_empty(
  $$select tablename from pg_policies where (schemaname, tablename) in (('public', 'refunds'), ('internal', 'refund_events'))$$,
  'neither table has a policy');
select is_empty(
  $$select c.relname, case when a.grantee = 0 then 'PUBLIC' else a.grantee::regrole::text end, a.privilege_type
    from pg_class c, aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a
    where c.oid in ('public.refunds'::regclass, 'internal.refund_events'::regclass) and a.grantee <> c.relowner$$,
  'no role but the owner holds a privilege on refunds or refund_events, service_role included');

-- 2. Purpose and owner ----------------------------------------------------------------
select pg_temp.op(66206);
select pg_temp.op(66207);
select pg_temp.money_dispute(66208, 66206);
select throws_ok($$select pg_temp.raw('checkout_recovery', null, null, null)$$, '23514', null,
  'a checkout_recovery refund cannot be stored yet');
select throws_ok($$select pg_temp.raw('checkout_recovery', 66207, null, null)$$, '23514', null,
  'a checkout_recovery refund with a shipment cannot be stored');
select throws_ok($$select pg_temp.raw('cancellation', 66207, 66206, null)$$, '23514', null,
  'a cancellation refund whose shipment and operation differ is refused');
select throws_ok($$select pg_temp.raw('cancellation', 66207, null, null)$$, '23514', null,
  'a cancellation refund without its operation is refused');
select throws_ok($$select pg_temp.raw('overdue_payout', 66206, null, null)$$, '23514', null,
  'an overdue payout refund without its operation is refused');
select throws_ok($$select pg_temp.raw('cancellation', 66206, 66206, 66208)$$, '23514', null,
  'a cancellation refund with a dispute is refused');
select throws_ok($$select pg_temp.raw('dispute', 66206, 66206, 66208)$$, '23514', null,
  'a dispute refund with a cancellation operation is refused');
select throws_ok($$select pg_temp.raw('dispute', 66206, null, null)$$, '23514', null,
  'a dispute refund without its dispute is refused');
select throws_ok($$select pg_temp.raw('dispute', null, null, 66208)$$, '23514', null,
  'a dispute refund without its shipment is refused');
select lives_ok($$select pg_temp.raw('dispute', 66206, null, 66208)$$,
  'a dispute refund on its shipment and dispute is stored');
select lives_ok($$select pg_temp.raw('cancellation', 66207, 66207, null)$$,
  'a cancellation refund on its operation is stored');
select lives_ok($$select pg_temp.raw('overdue_payout', 66206, 66206, null)$$,
  'an overdue payout refund on its operation is stored');
select throws_ok($$select pg_temp.raw('cancellation', 66207, 66207, null, 'failed', null, 0)$$, '23514', null,
  'a refund of 0 cents is refused');

-- 3. Failure reasons and events ---------------------------------------------------------
select throws_ok(
  $$insert into public.refunds (stripe_refund_id, stripe_payment_intent_id, amount_cents, purpose, shipment_id,
      cancellation_operation_id, status, failure_reason, status_updated_at)
    values ('re_raw_reason', 'pi_raw', 100, 'cancellation', pg_temp.mu(66207), pg_temp.mu(66207), 'canceled', 'x', now())$$,
  '23514', null, 'a refund that is not failed cannot keep a failure reason');
select pg_temp.raw('cancellation', 66207, 66207, null, 'failed', 're_66207');
select throws_ok($$select pg_temp.raw_event('re_66207', null, 'pending', 'x')$$, '23514', null,
  'an event to a status other than failed cannot carry a failure reason');
select throws_ok($$select pg_temp.raw_event('re_66207', 'pending', 'pending')$$, '23514', null,
  'an event must change the status');
select throws_ok($$select pg_temp.raw_event('re_66207', null, 'pending', null, null, ' ')$$, '23514', null,
  'an event must name the function that recorded it');
select lives_ok($$select pg_temp.raw_event('re_66207', null, 'pending', null, 'evt_66207_1')$$,
  'a first event from no status is stored');
select lives_ok($$select pg_temp.raw_event('re_66207', 'pending', 'failed', 'lost_or_stolen_card', 'evt_66207_2')$$,
  'a failed event keeps its failure reason');
select throws_ok($$select pg_temp.raw_event('re_66207', 'succeeded', 'pending')$$, '23505', null,
  'a refund reaches each status at most once');
select throws_ok(
  $$insert into internal.refund_events (refund_id, to_status, stripe_event_id, recorded_by)
    select id, 'succeeded', 'evt_66207_1', 'refund_records_test' from public.refunds where stripe_refund_id = 're_66207'$$,
  '23505', null, 'a Stripe event id is recorded once');

-- 4. One live refund per owner ----------------------------------------------------------
select pg_temp.op(66210);
select pg_temp.raw('cancellation', 66210, 66210, null, 'pending', 're_66210_a');
select throws_ok($$select pg_temp.raw('cancellation', 66210, 66210, null, 'requires_action', 're_66210_b')$$, '23505', null,
  'a second live refund of an operation is refused');
update public.refunds set status = 'failed' where stripe_refund_id = 're_66210_a';
select lives_ok($$select pg_temp.raw('cancellation', 66210, 66210, null, 'pending', 're_66210_b')$$,
  'after the first refund failed, a second live refund of the operation is stored');
select pg_temp.money_dispute(66211, 66210);
select pg_temp.raw('dispute', 66210, null, 66211, 'canceled');
select pg_temp.raw('dispute', 66210, null, 66211, 'failed');
select results_eq(
  $$with u as (update public.refunds set status = 'pending' where dispute_id = pg_temp.mu(66211) and status = 'canceled'
      returning 1) select count(*)::integer from u$$,
  $$values (1)$$, 'one live refund of a dispute is stored next to its failed one');
select throws_ok(
  $$update public.refunds set status = 'pending' where dispute_id = pg_temp.mu(66211) and status = 'failed'$$,
  '23505', null, 'a dispute has at most one live refund');

-- 5. Immutability ---------------------------------------------------------------------
select results_eq(
  $$with u as (update public.refunds set status = 'succeeded' where stripe_refund_id = 're_66210_b' returning 1)
    select count(*)::integer from u$$,
  $$values (1)$$, 'the status of a refund can change');
select results_eq(
  $$with u as (update public.refunds set failure_reason = 'lost_or_stolen_card' where stripe_refund_id = 're_66207'
      returning failure_reason) select failure_reason from u$$,
  $$values ('lost_or_stolen_card'::text)$$, 'the failure reason of a failed refund can change');
select results_eq(
  $$with u as (update public.refunds set status_updated_at = status_updated_at + interval '1 minute'
      where stripe_refund_id = 're_66207' returning 1) select count(*)::integer from u$$,
  $$values (1)$$, 'the status time of a refund can change');
select throws_ok(
  $$update internal.refund_events set recorded_by = 'someone' where refund_id = (select id from public.refunds where stripe_refund_id = 're_66207')$$,
  'P0001', 'refund_events is append-only and immutable', 'a refund event cannot be updated');
select throws_ok(
  $$delete from internal.refund_events where refund_id = (select id from public.refunds where stripe_refund_id = 're_66207')$$,
  'P0001', 'refund_events is append-only and immutable', 'a refund event cannot be deleted');
select throws_ok($$update public.refunds set amount_cents = 1 where stripe_refund_id = 're_66207'$$,
  'P0001', 'only status, failure_reason and status_updated_at of a refund can change', 'a refund amount cannot change');
select throws_ok($$update public.refunds set stripe_refund_id = 're_other' where stripe_refund_id = 're_66207'$$,
  'P0001', 'only status, failure_reason and status_updated_at of a refund can change', 'a refund id cannot change');
select throws_ok($$delete from public.refunds where stripe_refund_id = 're_66207'$$,
  'P0001', 'refunds rows cannot be deleted', 'a refund cannot be deleted');
select throws_ok($$truncate internal.refund_events$$,
  'P0001', 'internal.refund_events cannot be truncated', 'refund_events cannot be truncated');
-- CASCADE passes the foreign key check of refund_events, so the refunds trigger answers.
select throws_ok($$truncate public.refunds cascade$$,
  'P0001', 'public.refunds cannot be truncated', 'refunds cannot be truncated');

select * from finish();
rollback;
