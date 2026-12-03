-- Late carrier activity history (#648, P13): fn_record_tracking_event keeps writing the
-- late_carrier_activity_* columns of shipment_cancellation_operations and also inserts one
-- public.shipment_late_carrier_activities row with the same event type and time;
-- fn_acknowledge_shipment_late_carrier_activity locks the shipment, the operation and then
-- the activity row, and acknowledges both copies with the same admin, note and time, once.
-- A repeated or refused call writes nothing, and every other effect of a scan (tracking
-- event, status transition, milestone notice) stays as it was
-- (docs/specs/money-core.md, "Carrier cancellation, review, and late carrier activity").
-- Runs against the local database only: `supabase start`, then `bun run test:db`.
begin;
select plan(42);
\ir ../fixtures/money.psql

-- Users: 74001 seller, 74002 buyer, 74003 admin, 74004 plain user.
select pg_temp.money_user(74001);
select pg_temp.money_user(74002);
select pg_temp.money_user(74003, 'admin');
select pg_temp.money_user(74004);

-- A cancellation operation of p_ship, started (external_started_at set) or only claimed.
create function pg_temp.op(p_ship integer, p_started boolean default true) returns void language sql as $$
  insert into public.shipment_cancellation_operations (
    shipment_id, order_id, source, reason, claim_token, claim_expires_at, external_started_at)
  select s.id, s.order_id, 'preparing_timeout', 'history test', gen_random_uuid(), now() + interval '15 minutes',
    case when p_started then now() end
  from public.shipments s where s.id = pg_temp.mu(p_ship)
$$;
-- A carrier scan of p_ship with no dispute; p_raw keeps each scan distinct.
create function pg_temp.scan(p_ship integer, p_type text, p_transition text, p_raw text) returns jsonb language sql as $$
  select public.fn_record_tracking_event(pg_temp.mu(p_ship), null, p_type::public.shipment_tracking_event_type,
    '2026-10-24 10:00:00+00'::timestamptz, p_raw, 'CDMX', 'test scan', 'dhl', null, null,
    p_transition::public.order_status)
$$;
create function pg_temp.ack(p_ship integer, p_note text default 'seen', p_admin integer default 74003) returns jsonb
language sql as $$
  select public.fn_acknowledge_shipment_late_carrier_activity(pg_temp.mu(p_ship), pg_temp.mu(p_admin), p_note)
$$;

-- The operation's late activity columns and the activity row: at|type|ack_at|by|note, or '-'.
create function pg_temp.old_late(p_ship integer) returns text language sql as $$
  select coalesce((select coalesce(o.late_carrier_activity_at::text, '-') || '|'
    || coalesce(o.late_carrier_activity_event_type::text, '-') || '|'
    || coalesce(o.late_carrier_activity_acknowledged_at::text, '-') || '|'
    || coalesce(o.late_carrier_activity_acknowledged_by::text, '-') || '|'
    || coalesce(o.late_carrier_activity_acknowledged_note, '-')
    from public.shipment_cancellation_operations o where o.shipment_id = pg_temp.mu(p_ship)), '-|-|-|-|-')
$$;
create function pg_temp.new_late(p_ship integer) returns text language sql as $$
  select coalesce((select a.first_activity_at::text || '|' || a.event_type::text || '|'
    || coalesce(a.acknowledged_at::text, '-') || '|' || coalesce(a.acknowledged_by::text, '-') || '|'
    || coalesce(a.acknowledged_note, '-')
    from public.shipment_late_carrier_activities a where a.shipment_id = pg_temp.mu(p_ship)), '-|-|-|-|-')
$$;
-- Everything the two RPCs write for p_ship, parts joined by ' # ': both copies, the
-- shipment, its tracking events and the buyer's notices.
create function pg_temp.state(p_ship integer) returns text language sql as $$
  select pg_temp.old_late(p_ship) || ' # ' || pg_temp.new_late(p_ship) || ' # '
    || coalesce((select s.status::text || '|' || coalesce(s.shipped_at::text, '-') || '|'
      || coalesce(s.delivered_at::text, '-') from public.shipments s where s.id = pg_temp.mu(p_ship)), '-') || ' # '
    || (select count(*) from public.shipment_tracking_events e where e.shipment_id = pg_temp.mu(p_ship)) || ' # '
    || (select count(*) from public.notifications n where n.event_payload ->> 'shipment_id' = pg_temp.mu(p_ship)::text)
$$;
-- Activity rows of this file's shipments (74101 to 74109) only.
create function pg_temp.total() returns bigint language sql as $$
  select count(*) from public.shipment_late_carrier_activities a
  where a.shipment_id in (select pg_temp.mu(n) from generate_series(74101, 74109) n)
$$;
-- Where p_pattern (a regular expression) first matches the definition of p_fn, or 0.
create function pg_temp.at(p_fn regprocedure, p_pattern text) returns integer language sql as $$
  select regexp_instr(pg_get_functiondef(p_fn), p_pattern)
$$;

-- 74101 preparing, started: in_transit then delivered; 74102 shipped, started: delivered;
-- 74103 preparing, claimed only; 74104 preparing, started, a scan without a transition;
-- 74105 preparing without an operation; 74106 shipped without an operation; 74107 started,
-- a replayed scan; 74108 started, never scanned; 74109 preparing without an operation, ack.
select pg_temp.money_shipment(n + 100, n, 74001, 74002,
  case when n in (74102, 74106) then 'shipped'::public.order_status else 'preparing' end)
from generate_series(74101, 74109) n;
select pg_temp.op(n) from unnest(array[74101, 74102, 74104, 74107, 74108]) n;
select pg_temp.op(74103, false);
select set_config('request.jwt.claims', '{"role": "service_role"}', true);

-- 1. Unchanged contract and lock order ------------------------------------------------
select is(
  (select string_agg(p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ') ' || pg_get_function_result(p.oid),
     ' / ' order by p.proname)
   from pg_proc p where p.pronamespace = 'public'::regnamespace
     and p.proname in ('fn_acknowledge_shipment_late_carrier_activity', 'fn_record_tracking_event')),
  'fn_acknowledge_shipment_late_carrier_activity(p_shipment_id uuid, p_admin_id uuid, p_note text) jsonb / '
    || 'fn_record_tracking_event(p_shipment_id uuid, p_dispute_id uuid, p_event_type shipment_tracking_event_type, '
    || 'p_event_at timestamp with time zone, p_raw_status text, p_location text, p_status_description text, '
    || 'p_carrier_name text, p_webhook_delivery_id uuid, p_polling_run_id uuid, p_transition order_status) jsonb',
  'both RPCs keep one signature and RETURNS jsonb');
-- Each lock is the row read with FOR UPDATE, so removing a FOR UPDATE fails the test.
select ok(
  (select s > 0 and s < o and o < u and u < i
   from (select
     pg_temp.at(f, 'FROM public\.shipments\s+WHERE id = p_shipment_id\s+FOR UPDATE') as s,
     pg_temp.at(f, 'FROM public\.shipment_cancellation_operations\s+WHERE shipment_id = p_shipment_id\s+FOR UPDATE') as o,
     pg_temp.at(f, 'UPDATE public\.shipment_cancellation_operations') as u,
     pg_temp.at(f, 'INSERT INTO public\.shipment_late_carrier_activities') as i
     from (select 'public.fn_record_tracking_event(uuid, uuid, public.shipment_tracking_event_type, timestamptz, text, text, text, text, uuid, uuid, public.order_status)'::regprocedure as f) x) p),
  'scan: locks the shipment, then the operation FOR UPDATE, then writes the old columns and the activity row');
select ok(
  (select s > 0 and s < o and o < a and a < u
   from (select
     pg_temp.at(f, 'FROM public\.shipments\s+WHERE id = p_shipment_id\s+FOR UPDATE') as s,
     pg_temp.at(f, 'FROM public\.shipment_cancellation_operations\s+WHERE shipment_id = p_shipment_id\s+FOR UPDATE') as o,
     pg_temp.at(f, 'FROM public\.shipment_late_carrier_activities\s+WHERE shipment_id = p_shipment_id\s+FOR UPDATE') as a,
     pg_temp.at(f, 'UPDATE public\.shipment_(cancellation_operations|late_carrier_activities)') as u
     from (select 'public.fn_acknowledge_shipment_late_carrier_activity(uuid, uuid, text)'::regprocedure as f) x) p),
  'ack: locks the shipment, then the operation and then the activity row FOR UPDATE, before it writes');

-- 2. A late scan writes both copies with the same values ------------------------------
create table pg_temp.scanned (n integer primary key, r jsonb);
insert into pg_temp.scanned values
  (74101, pg_temp.scan(74101, 'in_transit', 'shipped', 'first')),
  (74102, pg_temp.scan(74102, 'delivered', 'delivered', 'first'));

select is(pg_temp.new_late(n), pg_temp.old_late(n), 'scan ' || n || ': the activity row matches the operation columns')
from unnest(array[74101, 74102]) n;
select is(split_part(pg_temp.new_late(74101), '|', 2) || ' ' || split_part(pg_temp.new_late(74102), '|', 2),
  'in_transit delivered', 'scan: the activity row keeps the event type of the first late scan');
select ok((select a.first_activity_at between transaction_timestamp() and clock_timestamp()
  from public.shipment_late_carrier_activities a where a.shipment_id = pg_temp.mu(74101)),
  'scan: the activity time is when the scan was recorded, not the carrier event time');
select is((select r - 'event_id' from pg_temp.scanned where n = 74101),
  '{"inserted": true, "shipment_status": "preparing"}'::jsonb, 'scan: the response keeps its keys and values');
select is((select (r ->> 'event_id')::uuid from pg_temp.scanned where n = 74101),
  (select e.id from public.shipment_tracking_events e where e.shipment_id = pg_temp.mu(74101) and e.raw_status = 'first'),
  'scan: the response event_id is the tracking event it inserted');
select isnt((select r ->> 'event_id' from pg_temp.scanned where n = 74101), null, 'scan: the response event_id is set');
select is(pg_temp.total(), 2::bigint, 'two late scans wrote two activity rows');

-- 3. Later and refused scans write nothing to either copy -----------------------------
create table pg_temp.before (n integer primary key, s text);
insert into pg_temp.before select n, pg_temp.state(n) from generate_series(74101, 74109) n;

select is(pg_temp.scan(74101, 'delivered', 'delivered', 'second') - 'event_id',
  '{"inserted": true, "shipment_status": "preparing"}'::jsonb, 'later scan: recorded as a tracking event, no status change');
select is(pg_temp.old_late(74101) || ' # ' || pg_temp.new_late(74101),
  split_part((select s from pg_temp.before where n = 74101), ' # ', 1) || ' # '
    || split_part((select s from pg_temp.before where n = 74101), ' # ', 2),
  'later scan: both copies keep the first activity');
select is(pg_temp.scan(74107, 'in_transit', 'shipped', 'first') - 'event_id',
  '{"inserted": true, "shipment_status": "preparing"}'::jsonb, 'replay fixture: the first scan of 74107');
create table pg_temp.replay_before as select pg_temp.state(74107) as s;
select is(pg_temp.scan(74107, 'in_transit', 'shipped', 'first'),
  '{"inserted": false, "shipment_status": "preparing"}'::jsonb, 'replay: the same scan answers inserted false');
select is(pg_temp.state(74107), (select s from pg_temp.replay_before), 'replay: nothing changes');
select is(pg_temp.scan(74104, 'exception', null, 'first') - 'event_id',
  '{"inserted": true, "shipment_status": "preparing"}'::jsonb, 'no transition: the scan is recorded');
select is(pg_temp.old_late(74104) || ' ' || pg_temp.new_late(74104), '-|-|-|-|- -|-|-|-|-',
  'no transition: a scan that would not move the shipment records no late activity in either copy');
select throws_ok($$select public.fn_record_tracking_event(gen_random_uuid(), null, 'in_transit', now(), 'x',
  null, null, null, null, null, 'shipped')$$, 'P0001', 'SHIPMENT_NOT_FOUND', 'refused: an unknown shipment');
select set_config('request.jwt.claims', '{"role": "authenticated"}', true);
select throws_ok($$select pg_temp.scan(74108, 'in_transit', 'shipped', 'denied')$$, 'P0001', 'UNAUTHORIZED',
  'refused: a caller without service_role');
select set_config('request.jwt.claims', '{"role": "service_role"}', true);
select is(pg_temp.state(74108), (select s from pg_temp.before where n = 74108), 'refused: nothing changes');

-- 4. Every other scan behaves as before -----------------------------------------------
select is(pg_temp.scan(74103, 'in_transit', 'shipped', 'first') ->> 'shipment_status', 'shipped',
  'claimed only: a scan still moves a shipment whose operation has not started');
select is(pg_temp.scan(74105, 'in_transit', 'shipped', 'first') ->> 'shipment_status', 'shipped',
  'no operation: preparing moves to shipped');
select is(pg_temp.scan(74106, 'delivered', 'delivered', 'first') ->> 'shipment_status', 'delivered',
  'no operation: shipped moves to delivered');
-- status:shipped_at:delivered_at:events:notices, each time compared as timestamptz with
-- the carrier event time ('-' when NULL).
select is(
  (select string_agg(right(n::text, 5) || ':' || s.status::text || ':'
     || coalesce((s.shipped_at = '2026-10-24 10:00:00+00'::timestamptz)::text, '-') || ':'
     || coalesce((s.delivered_at = '2026-10-24 10:00:00+00'::timestamptz)::text, '-') || ':'
     || split_part(pg_temp.state(n), ' # ', 4) || ':' || split_part(pg_temp.state(n), ' # ', 5), ' ' order by n)
   from unnest(array[74103, 74105, 74106]) n
   join public.shipments s on s.id = pg_temp.mu(n)),
  '74103:shipped:true:-:1:1 74105:shipped:true:-:1:1 74106:delivered:-:true:1:1',
  'moved: the event time is stored, one tracking event and one milestone notice each');
select is(
  (select string_agg(n.event_kind::text, ',' order by n.event_kind) from public.notifications n
   where n.event_payload ->> 'shipment_id' in (pg_temp.mu(74105)::text, pg_temp.mu(74106)::text)),
  'shipment.in_transit,shipment.delivered', 'moved: the milestone notices name the status reached');
select is(
  (select count(*) from public.notifications n
   where n.event_payload ->> 'shipment_id' in (pg_temp.mu(74101)::text, pg_temp.mu(74102)::text)),
  0::bigint, 'late scan: no milestone notice for a shipment whose refund started');
select is(pg_temp.old_late(n) || ' ' || pg_temp.new_late(n), '-|-|-|-|- -|-|-|-|-',
  'moved ' || n || ': no late activity in either copy')
from unnest(array[74103, 74105]) n;
select is(pg_temp.total(), 3::bigint, 'only the three late scans wrote activity rows');

-- 5. Acknowledgement: both copies, once ----------------------------------------------
delete from pg_temp.before;
insert into pg_temp.before select n, pg_temp.state(n) from generate_series(74101, 74109) n;
select throws_ok($$select pg_temp.ack(74101, 'seen', 74004)$$, 'P0001', 'ADMIN_REQUIRED', 'ack refused: a plain user');
select throws_ok($$select pg_temp.ack(74101, '   ')$$, 'P0001', 'INVALID_ACKNOWLEDGEMENT_NOTE', 'ack refused: a blank note');
select throws_ok($$select public.fn_acknowledge_shipment_late_carrier_activity(gen_random_uuid(), pg_temp.mu(74003), 'seen')$$,
  'P0001', 'SHIPMENT_NOT_FOUND', 'ack refused: an unknown shipment');
select throws_ok($$select pg_temp.ack(74108)$$, 'P0001', 'LATE_CARRIER_ACTIVITY_NOT_FOUND',
  'ack refused: a started operation without late activity');
select throws_ok($$select pg_temp.ack(74109)$$, 'P0001', 'LATE_CARRIER_ACTIVITY_NOT_FOUND',
  'ack refused: a shipment without an operation');
select set_config('request.jwt.claims', '{"role": "authenticated"}', true);
select throws_ok($$select pg_temp.ack(74101)$$, 'P0001', 'UNAUTHORIZED', 'ack refused: a caller without service_role');
select set_config('request.jwt.claims', '{"role": "service_role"}', true);
select is((select string_agg(pg_temp.state(n), ' / ' order by n) from generate_series(74101, 74109) n),
  (select string_agg(s, ' / ' order by n) from pg_temp.before), 'ack refused: nothing changes');

create table pg_temp.acked as select pg_temp.ack(74101, '  Package left  ') as r;
select is(pg_temp.new_late(74101), pg_temp.old_late(74101), 'ack: the activity row matches the operation columns');
select is(split_part(pg_temp.new_late(74101), '|', 3) || '|' || split_part(pg_temp.new_late(74101), '|', 4) || '|'
    || split_part(pg_temp.new_late(74101), '|', 5),
  (select (r ->> 'acknowledged_at')::timestamptz::text from pg_temp.acked) || '|' || pg_temp.mu(74003) || '|Package left',
  'ack: both copies store the response time, the admin and the trimmed note');
select is((select r - 'acknowledged_at' from pg_temp.acked),
  jsonb_build_object('acknowledged_by', pg_temp.mu(74003), 'acknowledged_note', 'Package left', 'already_acknowledged', false),
  'ack: the response keeps its keys and values');
create table pg_temp.acked_state as select pg_temp.state(74101) as s;
select is(pg_temp.ack(74101, 'second note'),
  (select r || '{"already_acknowledged": true}'::jsonb from pg_temp.acked),
  'ack repeat: answers the first acknowledgement and already_acknowledged true');
select is(pg_temp.state(74101), (select s from pg_temp.acked_state), 'ack repeat: nothing changes');

select * from finish();
rollback;
