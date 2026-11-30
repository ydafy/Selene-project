-- Late carrier activity records (#648 T2, docs/specs/money-core.md
-- "Carrier cancellation, review, and late carrier activity"):
-- public.shipment_late_carrier_activities holds the first carrier scan after a
-- cancellation refund started, once per shipment, and its acknowledgement.
-- Only the acknowledgement columns change, once; a row is never deleted and
-- the table cannot be truncated. Rows are written directly as the owner here:
-- fn_record_tracking_event and fn_acknowledge_shipment_late_carrier_activity
-- do not write this table yet.
-- Runs against the local database only: `supabase start`, then `bun run test:db`.
begin;
select plan(24);
\ir ../fixtures/money.psql

-- Users: 68001 seller, 68002 buyer, 68003 admin.
select pg_temp.money_user(68001);
select pg_temp.money_user(68002);
select pg_temp.money_user(68003, 'admin');

-- A started buyer cancellation operation on a new paid shipment p_n of order p_n + 1000.
create function pg_temp.op(p_n integer) returns void language plpgsql as $$
begin
  perform pg_temp.money_shipment(p_n + 1000, p_n, 68001, 68002, 'paid');
  insert into public.shipment_cancellation_operations (
    shipment_id, order_id, source, actor_id, reason, claim_token, claim_expires_at, external_started_at)
  values (pg_temp.mu(p_n), pg_temp.mu(p_n + 1000), 'buyer', pg_temp.mu(68002), 'Changed my mind',
    gen_random_uuid(), now(), now());
end $$;

-- A late activity row written directly as the owner.
create function pg_temp.late(p_n integer, p_at timestamptz default now(), p_type text default 'in_transit',
  p_ack_at timestamptz default null, p_by integer default null, p_note text default null)
returns void language sql as $$
  insert into public.shipment_late_carrier_activities (shipment_id, first_activity_at, event_type, acknowledged_at,
    acknowledged_by, acknowledged_note)
  values (pg_temp.mu(p_n), p_at, p_type::public.shipment_tracking_event_type, p_ack_at, pg_temp.mu(p_by), p_note)
$$;

-- 1. Placement and grants ---------------------------------------------------------
select is(
  (select c.oid::regclass::text || ':' || c.relrowsecurity from pg_class c
   where c.oid = 'public.shipment_late_carrier_activities'::regclass),
  'shipment_late_carrier_activities:true', 'the table lives in public with RLS on');
select is_empty(
  $$select tablename from pg_policies where schemaname = 'public' and tablename = 'shipment_late_carrier_activities'$$,
  'the table has no policy');
select is_empty(
  $$select case when a.grantee = 0 then 'PUBLIC' else a.grantee::regrole::text end, a.privilege_type
    from pg_class c, aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a
    where c.oid = 'public.shipment_late_carrier_activities'::regclass and a.grantee <> c.relowner$$,
  'no role but the owner holds a privilege on the table, service_role included');

-- 2. Activity and acknowledgement ---------------------------------------------------
select pg_temp.op(68101);
select pg_temp.op(68102);
select throws_ok($$select pg_temp.late(68199)$$, '23503', null, 'activity: a row needs its cancellation operation');
select throws_ok($$select pg_temp.late(68101, null)$$, '23502', null, 'activity: the first activity time is required');
select throws_ok(
  $$insert into public.shipment_late_carrier_activities (shipment_id, first_activity_at) values (pg_temp.mu(68101), now())$$,
  '23502', null, 'activity: the event type is required');
select throws_ok($$select pg_temp.late(68101, now(), 'in_transit', now(), null, 'Seen')$$, '23514', null,
  'ack: an acknowledgement needs its admin');
select throws_ok($$select pg_temp.late(68101, now(), 'in_transit', now(), 68003, null)$$, '23514', null,
  'ack: an acknowledgement needs its note');
select throws_ok($$select pg_temp.late(68101, now(), 'in_transit', null, 68003, 'Seen')$$, '23514', null,
  'ack: an admin or a note needs the acknowledgement time');
select throws_ok($$select pg_temp.late(68101, now(), 'in_transit', now() - interval '1 minute', 68003, 'Seen')$$,
  '23514', null, 'ack: an acknowledgement is not before the activity');
select throws_ok($$select pg_temp.late(68101, now(), 'in_transit', now(), 68003, ' Seen')$$, '23514', null,
  'ack: the note is trimmed');
select throws_ok($$select pg_temp.late(68101, now(), 'in_transit', now(), 68003, repeat('x', 201))$$, '23514', null,
  'ack: the note is at most 200 characters');
select throws_ok($$select pg_temp.late(68101, now(), 'in_transit', now(), 68099, 'Seen')$$, '23503', null,
  'ack: the admin who acknowledged it is a profile');
select lives_ok($$select pg_temp.late(68101)$$, 'activity: an unacknowledged activity is stored');
select throws_ok($$select pg_temp.late(68101, now(), 'delivered')$$, '23505', null,
  'activity: a shipment has one late activity row');
select lives_ok($$select pg_temp.late(68102, now(), 'delivered', now(), 68003, repeat('x', 200))$$,
  'ack: an acknowledged activity with a 200-character note is stored');

-- 3. Only the acknowledgement changes, once -----------------------------------------
select pg_temp.op(68103);
select throws_ok(
  $$update public.shipment_late_carrier_activities set event_type = 'delivered' where shipment_id = pg_temp.mu(68101)$$,
  'P0001', 'an unacknowledged late carrier activity can only be acknowledged', 'guard: the event type cannot change');
select throws_ok(
  $$update public.shipment_late_carrier_activities set first_activity_at = now() - interval '1 day'
    where shipment_id = pg_temp.mu(68101)$$,
  'P0001', 'an unacknowledged late carrier activity can only be acknowledged', 'guard: the first activity time cannot change');
select throws_ok(
  $$update public.shipment_late_carrier_activities set shipment_id = pg_temp.mu(68103) where shipment_id = pg_temp.mu(68101)$$,
  'P0001', 'an unacknowledged late carrier activity can only be acknowledged', 'guard: the shipment cannot change');
select lives_ok(
  $$update public.shipment_late_carrier_activities
    set acknowledged_at = clock_timestamp(), acknowledged_by = pg_temp.mu(68003), acknowledged_note = 'Seen'
    where shipment_id = pg_temp.mu(68101)$$,
  'guard: an unacknowledged activity is acknowledged');
select is(
  (select acknowledged_by::text || '|' || acknowledged_note from public.shipment_late_carrier_activities
   where shipment_id = pg_temp.mu(68101)),
  pg_temp.mu(68003)::text || '|Seen', 'guard: the acknowledgement is stored');
select throws_ok(
  $$update public.shipment_late_carrier_activities set acknowledged_note = 'Seen again' where shipment_id = pg_temp.mu(68101)$$,
  'P0001', 'an acknowledged late carrier activity cannot change', 'guard: an acknowledgement is final');
select throws_ok($$delete from public.shipment_late_carrier_activities where shipment_id = pg_temp.mu(68101)$$,
  'P0001', 'shipment_late_carrier_activities rows cannot be deleted', 'guard: a row cannot be deleted');
select throws_ok($$truncate public.shipment_late_carrier_activities$$,
  'P0001', 'public.shipment_late_carrier_activities cannot be truncated', 'the table cannot be truncated');

select * from finish();
rollback;
