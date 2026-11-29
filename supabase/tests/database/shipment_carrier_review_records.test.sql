-- Cancellation review records (#648 T2, docs/specs/money-core.md
-- "Carrier cancellation, review, and late carrier activity"):
-- public.shipment_cancellation_reviews holds one row per review of a
-- preparing-timeout cancellation operation, at most one open per operation,
-- final once resolved. The table cannot be truncated. Rows are inserted
-- directly as the owner here: fn_mark_shipment_cancellation_review and
-- fn_resolve_shipment_cancellation_review do not write this table yet.
-- Runs against the local database only: `supabase start`, then `bun run test:db`.
begin;
select plan(27);
\ir ../fixtures/money.psql

-- Users: 67001 seller, 67002 buyer, 67003 admin.
select pg_temp.money_user(67001);
select pg_temp.money_user(67002);
select pg_temp.money_user(67003, 'admin');

-- A preparing-timeout cancellation operation on a new preparing shipment p_n of order p_n + 1000.
create function pg_temp.op(p_n integer) returns void language plpgsql as $$
begin
  perform pg_temp.money_shipment(p_n + 1000, p_n, 67001, 67002, 'preparing');
  insert into public.shipment_cancellation_operations (
    shipment_id, order_id, source, actor_id, reason, claim_token, claim_expires_at)
  values (pg_temp.mu(p_n), pg_temp.mu(p_n + 1000), 'preparing_timeout', null, 'Preparing timeout',
    gen_random_uuid(), now() + interval '15 minutes');
end $$;

-- A review row written directly as the owner.
create function pg_temp.review(p_n integer, p_reason text default 'carrier_refused', p_resolution text default null,
  p_resolved_at timestamptz default null, p_by integer default null, p_note text default null,
  p_required_at timestamptz default now())
returns void language sql as $$
  insert into public.shipment_cancellation_reviews (shipment_id, reason, required_at, resolution, resolved_at,
    resolved_by, resolution_note)
  values (pg_temp.mu(p_n), p_reason, p_required_at, p_resolution, p_resolved_at, pg_temp.mu(p_by), p_note)
$$;

-- 1. Placement and grants ---------------------------------------------------------
select is(
  (select c.oid::regclass::text || ':' || c.relrowsecurity
   from pg_class c where c.oid = 'public.shipment_cancellation_reviews'::regclass),
  'shipment_cancellation_reviews:true',
  'the table lives in public with RLS on');
select is_empty(
  $$select tablename from pg_policies where schemaname = 'public'
      and tablename = 'shipment_cancellation_reviews'$$,
  'the table has no policy');
select is_empty(
  $$select c.relname, case when a.grantee = 0 then 'PUBLIC' else a.grantee::regrole::text end, a.privilege_type
    from pg_class c, aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a
    where c.oid = 'public.shipment_cancellation_reviews'::regclass
      and a.grantee <> c.relowner$$,
  'no role but the owner holds a privilege on the table, service_role included');

-- 2. Reviews ----------------------------------------------------------------------
select pg_temp.op(67103);
select throws_ok($$select pg_temp.review(67103, 'carrier_lost')$$, '23514', null,
  'review: the reason is tracking_unknown, carrier_refused or carrier_ambiguous');
select throws_ok($$select pg_temp.review(67103, 'carrier_refused', 'refund_maybe', now(), 67003, 'Note')$$, '23514', null,
  'review: the resolution is refund_approved or closed_no_refund');
select throws_ok($$select pg_temp.review(67103, 'carrier_refused', 'refund_approved', now(), 67003, null)$$, '23514', null,
  'review: a resolution needs its note');
select throws_ok($$select pg_temp.review(67103, 'carrier_refused', 'refund_approved', null, 67003, 'Note')$$, '23514', null,
  'review: a resolution needs its time');
select throws_ok($$select pg_temp.review(67103, 'carrier_refused', null, now(), 67003, null)$$, '23514', null,
  'review: a resolution time or admin needs a resolution');
select throws_ok(
  $$select pg_temp.review(67103, 'carrier_refused', 'refund_approved', now() - interval '1 hour', 67003, 'Note')$$,
  '23514', null, 'review: a resolution is not before the review was required');
select throws_ok($$select pg_temp.review(67103, 'carrier_refused', 'closed_no_refund', now(), 67003, ' Note')$$, '23514', null,
  'review: the note is trimmed');
select throws_ok($$select pg_temp.review(67103, 'carrier_refused', 'closed_no_refund', now(), 67003, repeat('x', 501))$$,
  '23514', null, 'review: the note is at most 500 characters');
select throws_ok($$select pg_temp.review(67103, 'carrier_refused', 'closed_no_refund', now(), 67099, 'Note')$$, '23503', null,
  'review: the admin who resolved it is a profile');
select throws_ok($$select pg_temp.review(67199)$$, '23503', null, 'review: a review needs its cancellation operation');
select lives_ok($$select pg_temp.review(67103)$$, 'review: an open review is stored');
select throws_ok($$select pg_temp.review(67103, 'tracking_unknown')$$, '23505', null,
  'review: an operation has at most one open review');
select lives_ok(
  $$select pg_temp.review(67103, 'carrier_refused', 'closed_no_refund', now() + interval '1 minute', 67003, repeat('x', 500))$$,
  'review: a resolved review is stored next to the open one');

-- 3. A resolution is final ----------------------------------------------------------
select throws_ok($$delete from public.shipment_cancellation_reviews where shipment_id = pg_temp.mu(67103) and resolution is null$$,
  'P0001', 'shipment_cancellation_reviews rows cannot be deleted', 'review: an open review cannot be deleted');
select pg_temp.op(67104);
select throws_ok(
  $$update public.shipment_cancellation_reviews set shipment_id = pg_temp.mu(67104)
      where shipment_id = pg_temp.mu(67103) and resolution is null$$,
  'P0001', 'an open shipment cancellation review can only be resolved', 'review: an open review keeps its operation');
select throws_ok(
  $$update public.shipment_cancellation_reviews set reason = 'tracking_unknown'
      where shipment_id = pg_temp.mu(67103) and resolution is null$$,
  'P0001', 'an open shipment cancellation review can only be resolved', 'review: an open review keeps its reason');
select throws_ok(
  $$update public.shipment_cancellation_reviews set required_at = required_at - interval '1 day'
      where shipment_id = pg_temp.mu(67103) and resolution is null$$,
  'P0001', 'an open shipment cancellation review can only be resolved', 'review: an open review keeps its required time');
select throws_ok(
  $$update public.shipment_cancellation_reviews set id = gen_random_uuid()
      where shipment_id = pg_temp.mu(67103) and resolution is null$$,
  'P0001', 'an open shipment cancellation review can only be resolved', 'review: an open review keeps its id');
select lives_ok(
  $$update public.shipment_cancellation_reviews
      set resolution = 'refund_approved', resolved_at = now() + interval '2 minutes', resolved_by = pg_temp.mu(67003),
          resolution_note = 'Approved'
      where shipment_id = pg_temp.mu(67103) and resolution is null$$,
  'review: an open review is resolved by an update');
select throws_ok(
  $$update public.shipment_cancellation_reviews set resolution = 'closed_no_refund'
      where shipment_id = pg_temp.mu(67103) and resolution_note = 'Approved'$$,
  'P0001', 'a resolved shipment cancellation review cannot change', 'review: a resolved review cannot change its decision');
select throws_ok(
  $$update public.shipment_cancellation_reviews set resolution_note = 'Edited'
      where shipment_id = pg_temp.mu(67103) and resolution_note = 'Approved'$$,
  'P0001', 'a resolved shipment cancellation review cannot change', 'review: a resolved review cannot change its note');
select throws_ok($$delete from public.shipment_cancellation_reviews where shipment_id = pg_temp.mu(67103)$$,
  'P0001', 'shipment_cancellation_reviews rows cannot be deleted', 'review: a resolved review cannot be deleted');
select is(
  (select string_agg(resolution, ',' order by resolution) from public.shipment_cancellation_reviews
   where shipment_id = pg_temp.mu(67103)),
  'closed_no_refund,refund_approved', 'review: both resolved reviews are kept unchanged');
select throws_ok($$truncate public.shipment_cancellation_reviews$$,
  'P0001', 'public.shipment_cancellation_reviews cannot be truncated', 'review: the table cannot be truncated');

select * from finish();
rollback;
