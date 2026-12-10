-- Late carrier activity writers in final form (#648, P26a). fn_record_tracking_event decides only
-- from public.shipment_late_carrier_activities: under the shipment and then the operation lock it
-- records the first scan that would have moved a shipment whose refund started (external_started_at
-- read under the operation lock, the rule late_activity_after_start held) with an insert that does
-- nothing on conflict. fn_acknowledge_shipment_late_carrier_activity locks the shipment, the
-- operation and the activity row, and acknowledges only that row, once. Neither writes a column of
-- shipment_cancellation_operations (docs/specs/money-core.md, "Carrier cancellation, review, and
-- late carrier activity"). The operation is compared as a whole row, so the checks hold after its
-- late activity columns are dropped.
-- Runs against the local database only: `supabase start`, then `bun run test:db`.
begin;
select plan(24);
\ir ../fixtures/money.psql

-- Users: 75001 seller, 75002 buyer, 75003 admin, 75004 plain user.
select pg_temp.money_user(75001);
select pg_temp.money_user(75002);
select pg_temp.money_user(75003, 'admin');
select pg_temp.money_user(75004);

-- A cancellation operation of p_ship, started (external_started_at set) or only claimed.
create function pg_temp.op(p_ship integer, p_started boolean default true) returns void language sql as $$
  insert into public.shipment_cancellation_operations (
    shipment_id, order_id, source, reason, claim_token, claim_expires_at, external_started_at)
  select s.id, s.order_id, 'preparing_timeout', 'writer test', gen_random_uuid(), now() + interval '15 minutes',
    case when p_started then now() end
  from public.shipments s where s.id = pg_temp.mu(p_ship)
$$;
-- A carrier scan of p_ship with no dispute; p_raw keeps each scan distinct.
create function pg_temp.scan(p_ship integer, p_type text, p_transition text, p_raw text) returns jsonb language sql as $$
  select public.fn_record_tracking_event(pg_temp.mu(p_ship), null, p_type::public.shipment_tracking_event_type,
    '2026-10-24 10:00:00+00'::timestamptz, p_raw, 'CDMX', 'test scan', 'dhl', null, null,
    p_transition::public.order_status)
$$;
create function pg_temp.ack(p_ship integer, p_note text default 'seen', p_admin integer default 75003) returns jsonb
language sql as $$
  select public.fn_acknowledge_shipment_late_carrier_activity(pg_temp.mu(p_ship), pg_temp.mu(p_admin), p_note)
$$;
-- The error message of a statement, or 'ok'; the exception block rolls the statement back.
create function pg_temp.err(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return 'ok';
exception when others then
  return sqlerrm;
end $$;
-- The whole operation row of p_ship as JSON, or '-'.
create function pg_temp.op_row(p_ship integer) returns text language sql as $$
  select coalesce((select to_jsonb(o)::text from public.shipment_cancellation_operations o
    where o.shipment_id = pg_temp.mu(p_ship)), '-')
$$;
-- The activity row of p_ship as JSON, or '-'.
create function pg_temp.act_row(p_ship integer) returns text language sql as $$
  select coalesce((select to_jsonb(a)::text from public.shipment_late_carrier_activities a
    where a.shipment_id = pg_temp.mu(p_ship)), '-')
$$;
-- Activity rows of this file's shipments (75101 to 75106) only.
create function pg_temp.total() returns bigint language sql as $$
  select count(*) from public.shipment_late_carrier_activities a
  where a.shipment_id in (select pg_temp.mu(n) from generate_series(75101, 75106) n)
$$;
-- Where p_pattern (a regular expression) first matches the definition of p_fn, or 0.
create function pg_temp.at(p_fn regprocedure, p_pattern text) returns integer language sql as $$
  select regexp_instr(pg_get_functiondef(p_fn), p_pattern)
$$;

-- 75101 preparing, started; 75102 preparing, started, its activity row already recorded;
-- 75103 preparing, claimed only; 75104 preparing, started, never scanned; 75105 preparing,
-- no operation; 75106 shipped, started.
select pg_temp.money_shipment(n + 100, n, 75001, 75002,
  case when n = 75106 then 'shipped'::public.order_status else 'preparing' end)
from generate_series(75101, 75106) n;
select pg_temp.op(n) from unnest(array[75101, 75102, 75104, 75106]) n;
select pg_temp.op(75103, false);
insert into public.shipment_late_carrier_activities (shipment_id, first_activity_at, event_type)
values (pg_temp.mu(75102), now() - interval '1 hour', 'exception');
select set_config('request.jwt.claims', '{"role": "service_role"}', true);

create table pg_temp.ops_before (n integer primary key, op text, act text);
insert into pg_temp.ops_before select n, pg_temp.op_row(n), pg_temp.act_row(n) from generate_series(75101, 75106) n;

-- 1. Lock order and writes, read from the definitions -----------------------------------
create table pg_temp.fns as select
  'public.fn_record_tracking_event(uuid, uuid, public.shipment_tracking_event_type, timestamptz, text, text, text, text, uuid, uuid, public.order_status)'::regprocedure as rec,
  'public.fn_acknowledge_shipment_late_carrier_activity(uuid, uuid, text)'::regprocedure as ack;
select ok(
  (select s > 0 and s < o and o < i
   from (select
     pg_temp.at(rec, 'FROM public\.shipments\s+WHERE id = p_shipment_id\s+FOR UPDATE') as s,
     pg_temp.at(rec, 'SELECT external_started_at\s+INTO \w+\s+FROM public\.shipment_cancellation_operations\s+WHERE shipment_id = p_shipment_id\s+FOR UPDATE') as o,
     pg_temp.at(rec, 'INSERT INTO public\.shipment_late_carrier_activities[^;]*ON CONFLICT \(shipment_id\) DO NOTHING') as i
     from pg_temp.fns) p),
  'scan: locks the shipment, then reads external_started_at under the operation lock, then inserts the activity row doing nothing on conflict');
select ok(
  (select s > 0 and s < o and o < a and a < u
   from (select
     pg_temp.at(ack, 'FROM public\.shipments\s+WHERE id = p_shipment_id\s+FOR UPDATE') as s,
     pg_temp.at(ack, 'FROM public\.shipment_cancellation_operations\s+WHERE shipment_id = p_shipment_id\s+FOR UPDATE') as o,
     pg_temp.at(ack, 'FROM public\.shipment_late_carrier_activities\s+WHERE shipment_id = p_shipment_id\s+FOR UPDATE') as a,
     pg_temp.at(ack, 'UPDATE public\.shipment_late_carrier_activities') as u
     from pg_temp.fns) p),
  'ack: locks the shipment, the operation and the activity row FOR UPDATE, then updates the activity row');
select is(
  (select pg_temp.at(rec, 'UPDATE public\.shipment_cancellation_operations') || ':'
     || pg_temp.at(ack, 'UPDATE public\.shipment_cancellation_operations') from pg_temp.fns),
  '0:0', 'neither writer updates shipment_cancellation_operations');

-- 2. A scan after the refund started records one row and leaves the operation alone ---------
create table pg_temp.first as select pg_temp.scan(75101, 'in_transit', 'shipped', 'first') as r;
select is((select r - 'event_id' from pg_temp.first), '{"inserted": true, "shipment_status": "preparing"}'::jsonb,
  'scan: the response keeps its keys and values');
select is((select count(*) from public.shipment_late_carrier_activities a
  where a.shipment_id = pg_temp.mu(75101) and a.event_type = 'in_transit'
    and a.first_activity_at between transaction_timestamp() and clock_timestamp()
    and a.acknowledged_at is null), 1::bigint,
  'scan: one activity row with the event type and the recording time, unacknowledged');
select is(pg_temp.op_row(75101), (select op from pg_temp.ops_before where n = 75101),
  'scan: the operation row is unchanged');
select is(pg_temp.scan(75106, 'delivered', 'delivered', 'first') ->> 'shipment_status', 'shipped',
  'scan: a shipped shipment whose refund started stays shipped');
select is((select a.event_type::text from public.shipment_late_carrier_activities a where a.shipment_id = pg_temp.mu(75106))
    || ' ' || (pg_temp.op_row(75106) = (select op from pg_temp.ops_before where n = 75106)),
  'delivered true', 'scan: the shipped shipment records its activity and leaves its operation unchanged');

-- 3. Repeated and earlier-recorded scans add nothing -----------------------------------------
create table pg_temp.after_first as select pg_temp.act_row(75101) as act;
select is(pg_temp.scan(75101, 'delivered', 'delivered', 'second') - 'event_id',
  '{"inserted": true, "shipment_status": "preparing"}'::jsonb, 'repeat: a later scan is stored as a tracking event');
select is(pg_temp.act_row(75101) || ' ' || pg_temp.op_row(75101),
  (select act from pg_temp.after_first) || ' ' || (select op from pg_temp.ops_before where n = 75101),
  'repeat: the activity row keeps the first scan and the operation is unchanged');
select is(pg_temp.scan(75102, 'in_transit', 'shipped', 'first') - 'event_id',
  '{"inserted": true, "shipment_status": "preparing"}'::jsonb,
  'recorded: a scan of a shipment whose activity row exists is answered normally');
select is(pg_temp.act_row(75102) || ' ' || pg_temp.op_row(75102),
  (select act || ' ' || op from pg_temp.ops_before where n = 75102),
  'recorded: the existing activity row decides; nothing is written');

-- 4. A scan before the refund started records nothing ---------------------------------------
select is(pg_temp.scan(75103, 'in_transit', 'shipped', 'first') ->> 'shipment_status', 'shipped',
  'claimed only: the scan moves the shipment');
select is(pg_temp.act_row(75103) || ' ' || (pg_temp.op_row(75103) = (select op from pg_temp.ops_before where n = 75103)),
  '- true', 'claimed only: no activity row and the operation is unchanged');
select is(pg_temp.scan(75105, 'in_transit', 'shipped', 'first') ->> 'shipment_status' || ' ' || pg_temp.act_row(75105),
  'shipped -', 'no operation: the scan moves the shipment and records no activity');
select is(pg_temp.total(), 3::bigint, 'only the two late scans and the existing row are activity rows');

-- 5. Refused acknowledgements write nothing ---------------------------------------------------
create table pg_temp.ack_before as
select n, pg_temp.op_row(n) as op, pg_temp.act_row(n) as act from generate_series(75101, 75106) n;
select set_config('request.jwt.claims', '{"role": "authenticated"}', true);
select is(pg_temp.err($$select pg_temp.ack(75101, '   ', 75004)$$), 'UNAUTHORIZED',
  'ack refused: a caller without service_role, checked first');
select set_config('request.jwt.claims', '{"role": "service_role"}', true);
select is(pg_temp.err($$select pg_temp.ack(75101, '   ', 75004)$$)
    || ' ' || pg_temp.err($$select public.fn_acknowledge_shipment_late_carrier_activity(gen_random_uuid(), pg_temp.mu(75003), '   ')$$)
    || ' ' || pg_temp.err($$select public.fn_acknowledge_shipment_late_carrier_activity(gen_random_uuid(), pg_temp.mu(75003), 'seen')$$)
    || ' ' || pg_temp.err($$select pg_temp.ack(75104)$$)
    || ' ' || pg_temp.err($$select pg_temp.ack(75105)$$),
  'ADMIN_REQUIRED INVALID_ACKNOWLEDGEMENT_NOTE SHIPMENT_NOT_FOUND LATE_CARRIER_ACTIVITY_NOT_FOUND LATE_CARRIER_ACTIVITY_NOT_FOUND',
  'ack refused: admin, then note, then shipment, then activity, in that order');
select is(
  (select string_agg(pg_temp.op_row(n) || pg_temp.act_row(n), ' / ' order by n) from generate_series(75101, 75106) n),
  (select string_agg(op || act, ' / ' order by n) from pg_temp.ack_before), 'ack refused: nothing changes');

-- 6. The acknowledgement writes only the activity row, once -----------------------------------
create table pg_temp.acked as select pg_temp.ack(75101, '  Package left  ') as r;
select is((select r - 'acknowledged_at' from pg_temp.acked),
  jsonb_build_object('acknowledged_by', pg_temp.mu(75003), 'acknowledged_note', 'Package left', 'already_acknowledged', false),
  'ack: the response names the admin, the trimmed note and already_acknowledged false');
select is(
  (select a.acknowledged_at::text || '|' || a.acknowledged_by || '|' || a.acknowledged_note
   from public.shipment_late_carrier_activities a where a.shipment_id = pg_temp.mu(75101)),
  (select (r ->> 'acknowledged_at')::timestamptz::text from pg_temp.acked) || '|' || pg_temp.mu(75003) || '|Package left',
  'ack: the activity row stores the response time, the admin and the trimmed note');
select is(pg_temp.op_row(75101), (select op from pg_temp.ops_before where n = 75101),
  'ack: the operation row is unchanged');
create table pg_temp.acked_state as select pg_temp.op_row(75101) || pg_temp.act_row(75101) as s;
select is(pg_temp.ack(75101, 'second note', 75003),
  (select r || '{"already_acknowledged": true}'::jsonb from pg_temp.acked),
  'ack repeat: answers the stored acknowledgement and already_acknowledged true');
select is(pg_temp.op_row(75101) || pg_temp.act_row(75101), (select s from pg_temp.acked_state),
  'ack repeat: nothing changes');

select * from finish();
rollback;
