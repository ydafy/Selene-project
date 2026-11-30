-- Refund escalation and resolution records (#648 T2, docs/specs/money-core.md
-- "Escalation and manual repayment"): public.shipment_refund_escalations holds
-- when automatic recovery gave up, once per operation, and
-- public.shipment_refund_resolutions an admin's manual repayment, once per
-- operation and final. Neither table's rows can be updated or deleted, and
-- neither table can be truncated. Rows are inserted directly as the owner here:
-- fn_escalate_shipment_cancellation and fn_resolve_shipment_cancellation_refund
-- do not write these tables yet.
-- Runs against the local database only: `supabase start`, then `bun run test:db`.
begin;
select plan(25);
\ir ../fixtures/money.psql

-- Users: 69001 seller, 69002 buyer, 69003 admin.
select pg_temp.money_user(69001);
select pg_temp.money_user(69002);
select pg_temp.money_user(69003, 'admin');

-- A started buyer cancellation operation on a new paid shipment p_n of order p_n + 1000.
create function pg_temp.op(p_n integer) returns void language plpgsql as $$
begin
  perform pg_temp.money_shipment(p_n + 1000, p_n, 69001, 69002, 'paid');
  insert into public.shipment_cancellation_operations (
    shipment_id, order_id, source, actor_id, reason, claim_token, claim_expires_at, external_started_at, refund_request)
  values (pg_temp.mu(p_n), pg_temp.mu(p_n + 1000), 'buyer', pg_temp.mu(69002), 'Changed my mind',
    gen_random_uuid(), now(), now(), jsonb_build_object('payment_intent', 'pi_test_' || p_n, 'amount', 11000));
end $$;

-- A resolution written directly as the owner, for the operation's refund p_refund when set.
create function pg_temp.resolution(p_n integer, p_reference text default 'SPEI-1', p_by integer default 69003,
  p_refund text default null)
returns void language sql as $$
  insert into public.shipment_refund_resolutions (shipment_id, refund_id, reference, resolved_by)
  values (pg_temp.mu(p_n), (select id from public.refunds where stripe_refund_id = p_refund), p_reference,
    pg_temp.mu(p_by))
$$;

-- 1. Placement and grants ---------------------------------------------------------
select is(
  (select string_agg(c.oid::regclass::text || ':' || c.relrowsecurity, ' ' order by c.oid::regclass::text)
   from pg_class c where c.oid in ('public.shipment_refund_escalations'::regclass,
     'public.shipment_refund_resolutions'::regclass)),
  'shipment_refund_escalations:true shipment_refund_resolutions:true',
  'both tables live in public with RLS on');
select is_empty(
  $$select tablename from pg_policies where schemaname = 'public'
      and tablename in ('shipment_refund_escalations', 'shipment_refund_resolutions')$$,
  'neither table has a policy');
select is_empty(
  $$select c.relname, case when a.grantee = 0 then 'PUBLIC' else a.grantee::regrole::text end, a.privilege_type
    from pg_class c, aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a
    where c.oid in ('public.shipment_refund_escalations'::regclass, 'public.shipment_refund_resolutions'::regclass)
      and a.grantee <> c.relowner$$,
  'no role but the owner holds a privilege on either table, service_role included');

-- 2. Escalations ------------------------------------------------------------------
select pg_temp.op(69101);
select pg_temp.op(69102);
select pg_temp.op(69103);
select throws_ok(
  $$insert into public.shipment_refund_escalations (shipment_id, reason) values (pg_temp.mu(69101), 'refund_lost')$$,
  '23514', null, 'escalation: the reason is refund_not_found or refund_ambiguous');
select throws_ok(
  $$insert into public.shipment_refund_escalations (shipment_id, reason) values (pg_temp.mu(69199), 'refund_not_found')$$,
  '23503', null, 'escalation: an escalation needs its cancellation operation');
select lives_ok(
  $$insert into public.shipment_refund_escalations (shipment_id, reason) values (pg_temp.mu(69101), 'refund_not_found')$$,
  'escalation: an escalation is stored');
select is(
  (select (escalated_at between now() and clock_timestamp())::text
   from public.shipment_refund_escalations where shipment_id = pg_temp.mu(69101)),
  'true', 'escalation: the escalation time defaults to now');
select throws_ok(
  $$insert into public.shipment_refund_escalations (shipment_id, reason) values (pg_temp.mu(69101), 'refund_ambiguous')$$,
  '23505', null, 'escalation: an operation escalates once');
select throws_ok($$update public.shipment_refund_escalations set reason = 'refund_ambiguous' where shipment_id = pg_temp.mu(69101)$$,
  'P0001', 'public.shipment_refund_escalations rows cannot change', 'escalation: an escalation cannot be updated');
select throws_ok($$delete from public.shipment_refund_escalations where shipment_id = pg_temp.mu(69101)$$,
  'P0001', 'public.shipment_refund_escalations rows cannot change', 'escalation: an escalation cannot be deleted');

-- 3. Resolutions --------------------------------------------------------------------
select internal.fn_append_refund_event('re_69102', 'pi_test_69102', 11000, 'cancellation', 'failed',
  'refund_escalation_records_test', pg_temp.mu(69102), pg_temp.mu(69102));
select throws_ok($$select pg_temp.resolution(69101, '')$$, '23514', null, 'resolution: the reference is not empty');
select throws_ok($$select pg_temp.resolution(69101, ' SPEI-1')$$, '23514', null, 'resolution: the reference is trimmed');
select throws_ok($$select pg_temp.resolution(69101, repeat('x', 201))$$, '23514', null,
  'resolution: the reference is at most 200 characters');
select throws_ok($$select pg_temp.resolution(69101, null)$$, '23502', null, 'resolution: the reference is required');
select throws_ok($$select pg_temp.resolution(69101, 'SPEI-1', null)$$, '23502', null, 'resolution: the admin is required');
select throws_ok($$select pg_temp.resolution(69101, 'SPEI-1', 69099)$$, '23503', null,
  'resolution: the admin who resolved it is a profile');
select throws_ok($$select pg_temp.resolution(69199)$$, '23503', null, 'resolution: a resolution needs its cancellation operation');
select lives_ok($$select pg_temp.resolution(69101, repeat('x', 200))$$,
  'resolution: an escalated operation without a refund is resolved with no refund id');
select lives_ok($$select pg_temp.resolution(69102, 'SPEI-2', 69003, 're_69102')$$,
  'resolution: a failed refund is resolved with its refund id');
select is(
  (select r.stripe_refund_id || '|' || x.reference || '|' || (x.resolved_at is not null)::text
   from public.shipment_refund_resolutions x join public.refunds r on r.id = x.refund_id
   where x.shipment_id = pg_temp.mu(69102)),
  're_69102|SPEI-2|true', 'resolution: the refund, reference and time are stored');
select throws_ok($$select pg_temp.resolution(69102, 'SPEI-3')$$, '23505', null, 'resolution: an operation is resolved once');

-- 4. A resolution is final ----------------------------------------------------------
select throws_ok($$update public.shipment_refund_resolutions set reference = 'SPEI-9' where shipment_id = pg_temp.mu(69102)$$,
  'P0001', 'shipment_refund_resolutions is final and immutable', 'resolution: a resolution cannot be updated');
select throws_ok($$delete from public.shipment_refund_resolutions where shipment_id = pg_temp.mu(69102)$$,
  'P0001', 'shipment_refund_resolutions is final and immutable', 'resolution: a resolution cannot be deleted');
select throws_ok($$truncate public.shipment_refund_escalations$$,
  'P0001', 'public.shipment_refund_escalations cannot be truncated', 'escalation: the table cannot be truncated');
select throws_ok($$truncate public.shipment_refund_resolutions$$,
  'P0001', 'public.shipment_refund_resolutions cannot be truncated', 'resolution: the table cannot be truncated');

select * from finish();
rollback;
