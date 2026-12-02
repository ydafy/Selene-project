-- Carrier cancellation history (#648, P11): fn_record_shipment_carrier_cancellation keeps
-- writing the carrier columns of shipment_cancellation_operations and also writes one row
-- of public.shipment_carrier_cancellations with the same outcome, balance and recorded
-- time. A repeated or refused call writes nothing. After the write, still under the
-- operation lock, it calls internal.fn_assert_shipment_carrier_balance (docs/specs/money-core.md,
-- "Carrier cancellation, review, and late carrier activity").
-- Runs against the local database only: `supabase start`, then `bun run test:db`.
begin;
select plan(30);
\ir ../fixtures/money.psql

-- Users: 72001 seller, 72002 buyer.
select pg_temp.money_user(72001);
select pg_temp.money_user(72002);

-- A preparing shipment p_ship of order p_ship + 100 with a generated label that cost p_cost cents.
create function pg_temp.prep(p_ship integer, p_cost bigint default 8900) returns void language plpgsql as $$
begin
  perform pg_temp.money_shipment(p_ship + 100, p_ship, 72001, 72002, 'preparing');
  update public.shipments set label_generation_state = 'generated', label_provider_cost_cents = p_cost
  where id = pg_temp.mu(p_ship);
end $$;

-- Claim tokens by shipment number.
create table pg_temp.tok (n integer primary key, t uuid);
create function pg_temp.claim(p_ship integer, p_source text default 'preparing_timeout') returns uuid language sql as $$
  select (public.fn_claim_shipment_cancellation(pg_temp.mu(p_ship), s.order_id, null, p_source,
    p_source || ' test') ->> 'claim_token')::uuid
  from public.shipments s where s.id = pg_temp.mu(p_ship)
$$;
create function pg_temp.rec(p_ship integer, p_outcome text, p_returned boolean default null,
  p_returned_at timestamptz default null) returns jsonb language sql as $$
  select public.fn_record_shipment_carrier_cancellation(pg_temp.mu(p_ship),
    (select t from pg_temp.tok where n = p_ship), p_outcome, p_returned, p_returned_at)
$$;

-- The operation's carrier columns and the carrier row: outcome|recorded|returned|date, or '-'.
create function pg_temp.old_carrier(p_ship integer) returns text language sql as $$
  select coalesce(o.carrier_cancellation_outcome || '|' || o.carrier_cancellation_recorded_at::text || '|'
    || coalesce(o.carrier_balance_returned::text, '-') || '|' || coalesce(o.carrier_balance_returned_at::text, '-'), '-')
  from public.shipment_cancellation_operations o where o.shipment_id = pg_temp.mu(p_ship)
$$;
create function pg_temp.new_carrier(p_ship integer) returns text language sql as $$
  select coalesce((select c.outcome || '|' || c.recorded_at::text || '|'
    || coalesce(c.balance_returned::text, '-') || '|' || coalesce(c.balance_returned_at::text, '-')
    from public.shipment_carrier_cancellations c where c.shipment_id = pg_temp.mu(p_ship)), '-')
$$;
-- Everything the RPC writes for shipment p_ship, to prove a call changed nothing.
create function pg_temp.state(p_ship integer) returns text language sql as $$
  select pg_temp.old_carrier(p_ship) || ' ' || pg_temp.new_carrier(p_ship) || ' '
    || coalesce((select o.label_cost_loss_cents::text from public.shipment_cancellation_operations o
      where o.shipment_id = pg_temp.mu(p_ship)), '-')
$$;
create function pg_temp.total() returns bigint language sql as $$
  select count(*) from public.shipment_carrier_cancellations
$$;

-- 72101 accepted with the balance returned and a date; 72102 accepted without the balance;
-- 72103 refused; 72104 ambiguous; 72105 refused calls; 72106 a paid timeout (wrong source);
-- 72107 expired claim; 72108 no longer preparing; 72109 and 72110 the balance assert.
select pg_temp.prep(n) from generate_series(72101, 72110) n where n <> 72106;
select pg_temp.money_shipment(72206, 72106, 72001, 72002, 'paid');
select set_config('request.jwt.claims', '{"role": "service_role"}', true);
insert into pg_temp.tok select n, pg_temp.claim(n) from generate_series(72101, 72110) n where n <> 72106;
insert into pg_temp.tok values (72106, pg_temp.claim(72106, 'paid_timeout'));

-- 1. Unchanged contract and lock order ------------------------------------------------
select is(
  (select string_agg(pg_get_function_identity_arguments(p.oid) || ' ' || pg_get_function_result(p.oid), ' / ')
   from pg_proc p where p.pronamespace = 'public'::regnamespace
     and p.proname = 'fn_record_shipment_carrier_cancellation'),
  'p_shipment_id uuid, p_claim_token uuid, p_outcome text, p_balance_returned boolean, '
    || 'p_balance_returned_at timestamp with time zone jsonb',
  'the RPC keeps one signature and RETURNS jsonb');
-- The shipment, then the operation, both FOR UPDATE, then the carrier row, then the assert.
select ok(
  (select strpos(d, 'FROM public.shipments WHERE id = p_shipment_id FOR UPDATE') > 0
     and strpos(d, 'FROM public.shipments WHERE id = p_shipment_id FOR UPDATE')
       < strpos(d, 'WHERE shipment_id = p_shipment_id FOR UPDATE')
     and strpos(d, 'WHERE shipment_id = p_shipment_id FOR UPDATE')
       < strpos(d, 'INSERT INTO public.shipment_carrier_cancellations')
     and strpos(d, 'INSERT INTO public.shipment_carrier_cancellations')
       < strpos(d, 'PERFORM internal.fn_assert_shipment_carrier_balance(p_shipment_id)')
   from pg_get_functiondef('public.fn_record_shipment_carrier_cancellation(uuid, uuid, text, boolean, timestamptz)'::regprocedure) d),
  'locks the shipment, then the operation, writes the carrier row, then asserts the balance rules');

-- 2. A record writes both copies with the same values --------------------------------
create table pg_temp.res (n integer primary key, r jsonb);
insert into pg_temp.res values
  (72101, pg_temp.rec(72101, 'accepted', true, '2026-10-23 10:00:00+00')),
  (72102, pg_temp.rec(72102, 'accepted', false)),
  (72103, pg_temp.rec(72103, 'refused')),
  (72104, pg_temp.rec(72104, 'ambiguous'));

select is(pg_temp.new_carrier(n), pg_temp.old_carrier(n), 'record ' || n || ': the carrier row matches the operation columns')
from generate_series(72101, 72104) n;
select is(pg_temp.new_carrier(72101), 'accepted|' || (select r->>'carrier_cancellation_recorded_at' from pg_temp.res where n = 72101)::timestamptz::text
    || '|true|2026-10-23 10:00:00+00',
  'record: the carrier row stores the outcome, the response time, the balance and its date');
select is(
  (select string_agg(n || ':' || (r->>'carrier_cancellation_recorded_at')::timestamptz::text, ' ' order by n) from pg_temp.res),
  (select string_agg(n || ':' || c.recorded_at::text, ' ' order by n) from pg_temp.res
     join public.shipment_carrier_cancellations c on c.shipment_id = pg_temp.mu(n)),
  'record: the response time is the carrier row time');
select is(
  (select string_agg(coalesce(c.balance_returned::text, '-') || '|' || coalesce(c.balance_returned_at::text, '-'), ' '
     order by c.shipment_id)
   from public.shipment_carrier_cancellations c where c.shipment_id in (pg_temp.mu(72103), pg_temp.mu(72104))),
  '-|- -|-', 'record: a refused or ambiguous carrier row has no balance');
select is(
  (select string_agg(n || ':' || coalesce(o.label_cost_loss_cents::text, '-'), ' ' order by n) from pg_temp.res
     join public.shipment_cancellation_operations o on o.shipment_id = pg_temp.mu(n)),
  '72101:0 72102:8900 72103:- 72104:-', 'record: the label loss is computed as before');
select is((select r - 'carrier_cancellation_recorded_at' from pg_temp.res where n = 72102),
  '{"changed": true, "label_cost_loss_cents": 8900, "carrier_balance_returned": false, "carrier_balance_returned_at": null, "carrier_cancellation_outcome": "accepted"}'::jsonb,
  'record: the response keeps its keys and values');
select is(pg_temp.total(), 4::bigint, 'four records wrote four carrier rows');

-- 3. Repeated and refused calls append nothing ----------------------------------------
create table pg_temp.before (n integer primary key, s text);
insert into pg_temp.before select n, pg_temp.state(n) from generate_series(72101, 72110) n;

select is(pg_temp.rec(72101, 'accepted', true, '2026-10-23 10:00:00+00') - 'carrier_cancellation_recorded_at',
  (select r - 'carrier_cancellation_recorded_at' || '{"changed": false}'::jsonb from pg_temp.res where n = 72101),
  'repeat: the same outcome answers changed false');
select is((pg_temp.rec(72103, 'refused')->>'carrier_cancellation_recorded_at')::timestamptz,
  (select recorded_at from public.shipment_carrier_cancellations where shipment_id = pg_temp.mu(72103)),
  'repeat: the response keeps the first recorded time');
select throws_ok($$select pg_temp.rec(72102, 'accepted', true)$$, 'P0001', 'CARRIER_CANCELLATION_ALREADY_RECORDED',
  'repeat: another balance is refused');
select throws_ok($$select pg_temp.rec(72104, 'refused')$$, 'P0001', 'CARRIER_CANCELLATION_ALREADY_RECORDED',
  'repeat: another outcome is refused');
select throws_ok(
  $$select public.fn_record_shipment_carrier_cancellation(pg_temp.mu(72105), gen_random_uuid(), 'refused')$$,
  'P0001', 'STALE_CANCELLATION_CLAIM', 'refused: a stale claim token');
select throws_ok($$select pg_temp.rec(72105, 'accepted')$$, 'P0001', 'INVALID_CARRIER_CANCELLATION_OUTCOME',
  'refused: accepted without the balance answer');
select throws_ok($$select pg_temp.rec(72106, 'refused')$$, 'P0001', 'INVALID_CARRIER_CANCELLATION_SOURCE',
  'refused: an operation that is not a preparing timeout');
update public.shipment_cancellation_operations set claim_expires_at = clock_timestamp() - interval '1 minute'
where shipment_id = pg_temp.mu(72107);
select throws_ok($$select pg_temp.rec(72107, 'refused')$$, 'P0001', 'CANCELLATION_CLAIM_EXPIRED',
  'refused: an expired claim');
update public.shipments set status = 'shipped' where id = pg_temp.mu(72108);
select throws_ok($$select pg_temp.rec(72108, 'refused')$$, 'P0001', 'SHIPMENT_NOT_CANCELABLE',
  'refused: a shipment that is no longer preparing');
select set_config('request.jwt.claims', '{"role": "authenticated"}', true);
select throws_ok($$select pg_temp.rec(72105, 'refused')$$, 'P0001', 'UNAUTHORIZED', 'refused: a caller without service_role');
select set_config('request.jwt.claims', '{"role": "service_role"}', true);

select is(
  (select string_agg(b.n || ' ' || pg_temp.state(b.n), ' / ' order by b.n) from pg_temp.before b),
  (select string_agg(b.n || ' ' || b.s, ' / ' order by b.n) from pg_temp.before b),
  'repeated and refused calls left both copies and the label loss unchanged');
select is(pg_temp.total(), 4::bigint, 'repeated and refused calls added no carrier row');

-- 4. The balance assert fires from the writer -----------------------------------------
-- The writer derives the label loss from its own outcome, so the operation and the
-- carrier row it writes always pass both rules. To reach the assert, a test-only trigger
-- makes the carrier row disagree with the operation columns the old CHECKs still read.
create function public.pg_temp_p11_skew_carrier() returns trigger language plpgsql as $$
begin
  if current_setting('p11.skew', true) = 'consistent' then
    new.outcome := 'refused'; new.balance_returned := null; new.balance_returned_at := null;
  elsif current_setting('p11.skew', true) = 'no_loss' then
    new.balance_returned := true;
  end if;
  return new;
end $$;
create trigger p11_skew before insert on public.shipment_carrier_cancellations
  for each row execute function public.pg_temp_p11_skew_carrier();

select set_config('p11.skew', 'consistent', true);
select throws_ok($$select pg_temp.rec(72109, 'accepted', false)$$, '23514', 'CARRIER_BALANCE_CONSISTENT',
  'assert: a label loss whose carrier row is not accepted is refused by the writer');
select set_config('p11.skew', 'no_loss', true);
select throws_ok($$select pg_temp.rec(72110, 'accepted', false)$$, '23514', 'CARRIER_BALANCE_NO_LOSS',
  'assert: a returned balance with a label loss is refused by the writer');
select set_config('p11.skew', '', true);
drop trigger p11_skew on public.shipment_carrier_cancellations;
drop function public.pg_temp_p11_skew_carrier();

select is(pg_temp.state(72109) || ' / ' || pg_temp.state(72110), '- - - / - - -',
  'assert: a refused write leaves neither copy nor a label loss');
select is(pg_temp.rec(72109, 'accepted', false)->>'changed', 'true', 'assert: the same call passes without the skew');
select is(pg_temp.new_carrier(72109), pg_temp.old_carrier(72109), 'assert: and both copies agree');
select is(pg_temp.total(), 5::bigint, 'the passing call added one carrier row');

select * from finish();
rollback;
