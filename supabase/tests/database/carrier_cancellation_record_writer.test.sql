-- fn_record_shipment_carrier_cancellation writes and reads only
-- public.shipment_carrier_cancellations, plus the label loss that stays on the operation
-- (#648, P24; docs/specs/money-core.md, "Carrier cancellation, review, and late carrier
-- activity"). A carrier row written directly here stands for an earlier writer call: the
-- writer answers from it, and a different outcome is refused, without a second row.
-- Runs against the local database only: `supabase start`, then `bun run test:db`.
begin;
select plan(8);
\ir ../fixtures/money.psql

-- Users: 79700 seller, 79799 buyer. Shipment n belongs to order n + 100.
select pg_temp.money_user(79700);
select pg_temp.money_user(79799);

-- A preparing shipment with a generated label that cost 8900 cents and a live
-- preparing-timeout claim, whose token is kept in pg_temp.tok.
create table pg_temp.tok (n integer primary key, t uuid);
create function pg_temp.prep(p_ship integer) returns void language plpgsql as $$
begin
  perform pg_temp.money_shipment(p_ship + 100, p_ship, 79700, 79799, 'preparing');
  update public.shipments set label_generation_state = 'generated', label_provider_cost_cents = 8900
  where id = pg_temp.mu(p_ship);
  insert into pg_temp.tok values (p_ship, (public.fn_claim_shipment_cancellation(pg_temp.mu(p_ship),
    pg_temp.mu(p_ship + 100), null, 'preparing_timeout', 'records test') ->> 'claim_token')::uuid);
end $$;
-- The writer's response, or its error as a JSON string, so one failure fails one test.
create function pg_temp.rec(p_ship integer, p_outcome text, p_returned boolean default null,
  p_returned_at timestamptz default null) returns jsonb language plpgsql as $$
begin
  return public.fn_record_shipment_carrier_cancellation(pg_temp.mu(p_ship),
    (select t from pg_temp.tok where n = p_ship), p_outcome, p_returned, p_returned_at);
exception when others then return to_jsonb(sqlerrm);
end $$;
-- carrier rows|outcome|recorded_at|balance returned|balance date|operation label loss
create function pg_temp.records(p_ship integer) returns text language sql as $$
  select (select count(*) from public.shipment_carrier_cancellations c where c.shipment_id = o.shipment_id)
    || '|' || coalesce((select c.outcome || '|' || c.recorded_at::text || '|'
      || coalesce(c.balance_returned::text, '-') || '|' || coalesce(c.balance_returned_at::text, '-')
      from public.shipment_carrier_cancellations c where c.shipment_id = o.shipment_id), '-|-|-|-')
    || '|' || coalesce(o.label_cost_loss_cents::text, '-')
  from public.shipment_cancellation_operations o where o.shipment_id = pg_temp.mu(p_ship)
$$;

select set_config('request.jwt.claims', '{"role": "service_role"}', true);
select pg_temp.prep(n) from generate_series(79701, 79703) n;
-- 79701: the carrier refused, recorded at 10:00.
insert into public.shipment_carrier_cancellations (shipment_id, outcome, recorded_at)
values (pg_temp.mu(79701), 'refused', '2026-10-20 10:00:00+00');
-- 79702: the carrier accepted and returned the balance; the loss is 0.
insert into public.shipment_carrier_cancellations (shipment_id, outcome, recorded_at, balance_returned,
  balance_returned_at)
values (pg_temp.mu(79702), 'accepted', '2026-10-20 11:00:00+00', true, '2026-10-21 09:00:00+00');
-- 79703: nothing recorded yet.

-- The balance rules read the carrier row (internal.fn_assert_shipment_carrier_balance), so
-- the operation holds a label loss without carrier columns of its own.
select lives_ok(
  $$update public.shipment_cancellation_operations set label_cost_loss_cents = 0 where shipment_id = pg_temp.mu(79702)$$,
  'the operation keeps a label loss beside an accepted carrier row with no carrier columns of its own');

select is(pg_temp.rec(79701, 'refused'),
  ('{"changed": false, "label_cost_loss_cents": null, "carrier_balance_returned": null, '
  || '"carrier_balance_returned_at": null, "carrier_cancellation_outcome": "refused", '
  || '"carrier_cancellation_recorded_at": "2026-10-20T10:00:00+00:00"}')::jsonb,
  'repeat: the same outcome as the carrier row answers changed false with the row''s values');
select is(pg_temp.rec(79701, 'ambiguous'), to_jsonb('CARRIER_CANCELLATION_ALREADY_RECORDED'::text),
  'repeat: another outcome than the carrier row is refused');
select is(pg_temp.records(79701), '1|refused|2026-10-20 10:00:00+00|-|-|-',
  'repeat: the carrier row stays the only one and the label loss stays empty');

select is(pg_temp.rec(79702, 'accepted', true, '2026-10-21 09:00:00+00'),
  ('{"changed": false, "label_cost_loss_cents": 0, "carrier_balance_returned": true, '
  || '"carrier_balance_returned_at": "2026-10-21T09:00:00+00:00", "carrier_cancellation_outcome": "accepted", '
  || '"carrier_cancellation_recorded_at": "2026-10-20T11:00:00+00:00"}')::jsonb,
  'repeat: an accepted carrier row answers its balance and date, and the operation''s loss');
select is(pg_temp.rec(79702, 'accepted', false), to_jsonb('CARRIER_CANCELLATION_ALREADY_RECORDED'::text),
  'repeat: another balance than the carrier row is refused');

select is(pg_temp.rec(79703, 'accepted', false) - 'carrier_cancellation_recorded_at',
  ('{"changed": true, "label_cost_loss_cents": 8900, "carrier_balance_returned": false, '
  || '"carrier_balance_returned_at": null, "carrier_cancellation_outcome": "accepted"}')::jsonb,
  'record: a first outcome answers changed true with the label provider cost as the loss');
select is(pg_temp.records(79703),
  '1|accepted|' || (select recorded_at::text from public.shipment_carrier_cancellations
    where shipment_id = pg_temp.mu(79703)) || '|false|-|8900',
  'record: one carrier row with the outcome and balance, and the loss on the operation');

select * from finish();
rollback;
