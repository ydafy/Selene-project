-- Refusal order of fn_acknowledge_shipment_late_carrier_activity (#648, P26): the admin is checked
-- before the note, and the note before the shipment lookup; refusals write nothing; a repeat keeps
-- the first acknowledgement. Proposed by the P26 independent verifier.
-- Users: 97701 seller, 97702 buyer, 97703 admin, 97704 suspended admin; order 97710, shipment 97720
-- (97799 is never created).
begin;
select plan(6);

\ir ../fixtures/money.psql

select pg_temp.money_user(97701);
select pg_temp.money_user(97702);
select pg_temp.money_user(97703, 'admin');
select pg_temp.money_user(97704, 'admin');
update public.profiles_private set status = 'suspended' where id = pg_temp.mu(97704);
select pg_temp.money_shipment(97710, 97720, 97701, 97702, 'preparing');

insert into public.shipment_cancellation_operations (
  shipment_id, order_id, source, reason, claim_token, claim_expires_at, external_started_at)
select s.id, s.order_id, 'preparing_timeout', 'refusal test', gen_random_uuid(), now() + interval '15 minutes', now()
from public.shipments s where s.id = pg_temp.mu(97720);
insert into public.shipment_late_carrier_activities (shipment_id, first_activity_at, event_type)
values (pg_temp.mu(97720), now(), 'in_transit');

select set_config('request.jwt.claims', '{"role": "service_role"}', true);

create function pg_temp.ack(p_ship integer, p_admin integer, p_note text) returns jsonb language sql as $$
  select public.fn_acknowledge_shipment_late_carrier_activity(pg_temp.mu(p_ship), pg_temp.mu(p_admin), p_note)
$$;
create table pg_temp.before as
  select to_jsonb(a)::text as r from public.shipment_late_carrier_activities a where shipment_id = pg_temp.mu(97720);

select throws_ok($$select pg_temp.ack(97799, 97702, '')$$, 'P0001', 'ADMIN_REQUIRED',
  'a non-admin is refused before the note and the shipment');
select throws_ok($$select pg_temp.ack(97720, 97704, 'seen')$$, 'P0001', 'ADMIN_REQUIRED',
  'a suspended admin is refused');
select throws_ok($$select pg_temp.ack(97799, 97703, '')$$, 'P0001', 'INVALID_ACKNOWLEDGEMENT_NOTE',
  'a bad note is refused before the shipment lookup');
select is(
  (select to_jsonb(a)::text from public.shipment_late_carrier_activities a where shipment_id = pg_temp.mu(97720)),
  (select r from pg_temp.before),
  'refusals wrote nothing');
select is(pg_temp.ack(97720, 97703, '  first  ')->>'acknowledged_note', 'first', 'the note is stored trimmed');
select is(pg_temp.ack(97720, 97703, 'second')->>'acknowledged_note', 'first', 'a repeat returns the stored note');

select * from finish();
rollback;
