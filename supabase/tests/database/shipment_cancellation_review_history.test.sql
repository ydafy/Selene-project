-- Cancellation review history (#648, P12): fn_mark_shipment_cancellation_review keeps
-- writing the review columns of shipment_cancellation_operations and also inserts one
-- public.shipment_cancellation_reviews row with the same reason and time;
-- fn_resolve_shipment_cancellation_review resolves both copies with the same decision,
-- admin, note and time, then calls internal.fn_assert_shipment_carrier_balance under the
-- shipment-then-operation lock. A repeated or refused call writes nothing
-- (docs/specs/money-core.md, "Carrier cancellation, review, and late carrier activity").
-- Runs against the local database only: `supabase start`, then `bun run test:db`.
begin;
select plan(42);
\ir ../fixtures/money.psql

-- Users: 73001 seller, 73002 buyer, 73003 admin.
select pg_temp.money_user(73001);
select pg_temp.money_user(73002);
select pg_temp.money_user(73003, 'admin');

-- A preparing shipment p_ship of order p_ship + 100 with a generated label that cost 8900 cents.
create function pg_temp.prep(p_ship integer) returns void language plpgsql as $$
begin
  perform pg_temp.money_shipment(p_ship + 100, p_ship, 73001, 73002, 'preparing');
  update public.shipments set label_generation_state = 'generated', label_provider_cost_cents = 8900
  where id = pg_temp.mu(p_ship);
end $$;

-- Claim tokens by shipment number.
create table pg_temp.tok (n integer primary key, t uuid);
create function pg_temp.claim(p_ship integer, p_source text default 'preparing_timeout') returns uuid language sql as $$
  select (public.fn_claim_shipment_cancellation(pg_temp.mu(p_ship), s.order_id, null, p_source,
    p_source || ' test') ->> 'claim_token')::uuid
  from public.shipments s where s.id = pg_temp.mu(p_ship)
$$;
create function pg_temp.mark(p_ship integer, p_reason text) returns jsonb language sql as $$
  select public.fn_mark_shipment_cancellation_review(pg_temp.mu(p_ship),
    (select t from pg_temp.tok where n = p_ship), p_reason)
$$;
create function pg_temp.resolve(p_ship integer, p_resolution text, p_note text default 'checked',
  p_admin integer default 73003) returns jsonb language sql as $$
  select public.fn_resolve_shipment_cancellation_review(pg_temp.mu(p_ship), pg_temp.mu(p_admin), p_resolution, p_note)
$$;
create function pg_temp.carrier(p_ship integer, p_outcome text, p_returned boolean default null) returns jsonb language sql as $$
  select public.fn_record_shipment_carrier_cancellation(pg_temp.mu(p_ship),
    (select t from pg_temp.tok where n = p_ship), p_outcome, p_returned, null)
$$;

-- The operation's review columns and the review rows: reason|required|resolution|resolved|by|note, or '-'.
create function pg_temp.old_review(p_ship integer) returns text language sql as $$
  select coalesce(o.review_reason || '|' || o.review_required_at::text || '|'
    || coalesce(o.review_resolution, '-') || '|' || coalesce(o.review_resolved_at::text, '-') || '|'
    || coalesce(o.review_resolved_by::text, '-') || '|' || coalesce(o.review_resolution_note, '-'), '-')
  from public.shipment_cancellation_operations o where o.shipment_id = pg_temp.mu(p_ship)
$$;
create function pg_temp.new_review(p_ship integer) returns text language sql as $$
  select coalesce((select string_agg(r.reason || '|' || r.required_at::text || '|'
    || coalesce(r.resolution, '-') || '|' || coalesce(r.resolved_at::text, '-') || '|'
    || coalesce(r.resolved_by::text, '-') || '|' || coalesce(r.resolution_note, '-'), ' + ' order by r.required_at, r.id)
    from public.shipment_cancellation_reviews r where r.shipment_id = pg_temp.mu(p_ship)), '-')
$$;
-- Everything the two RPCs write for shipment p_ship, to prove a call changed nothing.
create function pg_temp.state(p_ship integer) returns text language sql as $$
  select pg_temp.old_review(p_ship) || ' ' || pg_temp.new_review(p_ship) || ' '
    || coalesce((select o.label_cost_loss_cents::text from public.shipment_cancellation_operations o
      where o.shipment_id = pg_temp.mu(p_ship)), '-')
$$;
create function pg_temp.total() returns bigint language sql as $$
  select count(*) from public.shipment_cancellation_reviews
$$;

-- 73101 tracking_unknown then refund_approved without a carrier outcome; 73102 refused then
-- closed_no_refund; 73103 accepted with the balance returned, then refund_approved;
-- 73104 refused mark calls; 73105 claimed and never marked; 73106 a paid timeout (wrong
-- source); 73107 expired claim; 73108 no longer preparing; 73109 external call started;
-- 73110 and 73111 marked, then no longer preparing or external call started; 73112 the
-- balance assert; 73113 marked through the old columns only.
select pg_temp.prep(n) from generate_series(73101, 73113) n where n <> 73106;
select pg_temp.money_shipment(73206, 73106, 73001, 73002, 'paid');
select set_config('request.jwt.claims', '{"role": "service_role"}', true);
insert into pg_temp.tok select n, pg_temp.claim(n) from generate_series(73101, 73113) n where n <> 73106;
insert into pg_temp.tok values (73106, pg_temp.claim(73106, 'paid_timeout'));

-- 1. Unchanged contract and lock order ------------------------------------------------
select is(
  (select string_agg(p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ') ' || pg_get_function_result(p.oid),
     ' / ' order by p.proname)
   from pg_proc p where p.pronamespace = 'public'::regnamespace
     and p.proname in ('fn_mark_shipment_cancellation_review', 'fn_resolve_shipment_cancellation_review')),
  'fn_mark_shipment_cancellation_review(p_shipment_id uuid, p_claim_token uuid, p_reason text) jsonb / '
    || 'fn_resolve_shipment_cancellation_review(p_shipment_id uuid, p_admin_id uuid, p_resolution text, p_note text) jsonb',
  'both RPCs keep one signature and RETURNS jsonb');
select ok(
  (select strpos(d, 'FROM public.shipments WHERE id = p_shipment_id FOR UPDATE') > 0
     and strpos(d, 'FROM public.shipments WHERE id = p_shipment_id FOR UPDATE')
       < strpos(d, 'WHERE shipment_id = p_shipment_id FOR UPDATE')
     and strpos(d, 'WHERE shipment_id = p_shipment_id FOR UPDATE')
       < strpos(d, 'INSERT INTO public.shipment_cancellation_reviews')
   from pg_get_functiondef('public.fn_mark_shipment_cancellation_review(uuid, uuid, text)'::regprocedure) d),
  'mark locks the shipment, then the operation, then inserts the review row');
select ok(
  (select strpos(d, 'FROM public.shipments WHERE id = p_shipment_id FOR UPDATE') > 0
     and strpos(d, 'FROM public.shipments WHERE id = p_shipment_id FOR UPDATE')
       < strpos(d, 'WHERE shipment_id = p_shipment_id FOR UPDATE')
     and strpos(d, 'WHERE shipment_id = p_shipment_id FOR UPDATE')
       < strpos(d, 'UPDATE public.shipment_cancellation_reviews')
     and strpos(d, 'UPDATE public.shipment_cancellation_reviews')
       < strpos(d, 'PERFORM internal.fn_assert_shipment_carrier_balance(p_shipment_id)')
   from pg_get_functiondef('public.fn_resolve_shipment_cancellation_review(uuid, uuid, text, text)'::regprocedure) d),
  'resolve locks the shipment, then the operation, updates the review row, then asserts the balance rules');

-- 2. A mark writes both copies with the same values -----------------------------------
select pg_temp.carrier(73102, 'refused');
select pg_temp.carrier(73103, 'accepted', true);
create table pg_temp.marked (n integer primary key, r jsonb);
insert into pg_temp.marked values
  (73101, pg_temp.mark(73101, 'tracking_unknown')),
  (73102, pg_temp.mark(73102, 'carrier_refused')),
  (73103, pg_temp.mark(73103, 'carrier_ambiguous'));

select is(pg_temp.new_review(n), pg_temp.old_review(n), 'mark ' || n || ': the review row matches the operation columns')
from generate_series(73101, 73103) n;
select is(pg_temp.new_review(73101),
  'tracking_unknown|' || (select (r->>'review_required_at')::timestamptz::text from pg_temp.marked where n = 73101) || '|-|-|-|-',
  'mark: the review row is open, with the reason and the response time');
select is((select r - 'review_required_at' from pg_temp.marked where n = 73102),
  '{"marked": true, "review_reason": "carrier_refused"}'::jsonb, 'mark: the response keeps its keys and values');
select is(pg_temp.total(), 3::bigint, 'three marks wrote three review rows');

-- 3. Repeated and refused marks write nothing -----------------------------------------
create table pg_temp.before (n integer primary key, s text);
insert into pg_temp.before select n, pg_temp.state(n) from generate_series(73101, 73113) n;

select is(pg_temp.mark(73101, 'carrier_refused'),
  (select r || '{"marked": false}'::jsonb from pg_temp.marked where n = 73101),
  'repeat: a second mark answers marked false with the first reason and time');
select throws_ok($$select pg_temp.mark(73104, 'because')$$, 'P0001', 'INVALID_REVIEW_REASON',
  'refused: an invalid reason');
select throws_ok(
  $$select public.fn_mark_shipment_cancellation_review(pg_temp.mu(73104), gen_random_uuid(), 'carrier_refused')$$,
  'P0001', 'STALE_CANCELLATION_CLAIM', 'refused: a stale claim token');
select throws_ok($$select pg_temp.mark(73106, 'carrier_refused')$$, 'P0001', 'INVALID_CARRIER_CANCELLATION_SOURCE',
  'refused: an operation that is not a preparing timeout');
update public.shipment_cancellation_operations set claim_expires_at = clock_timestamp() - interval '1 minute'
where shipment_id = pg_temp.mu(73107);
select throws_ok($$select pg_temp.mark(73107, 'carrier_refused')$$, 'P0001', 'CANCELLATION_CLAIM_EXPIRED',
  'refused: an expired claim');
update public.shipments set status = 'shipped' where id = pg_temp.mu(73108);
select throws_ok($$select pg_temp.mark(73108, 'carrier_refused')$$, 'P0001', 'SHIPMENT_NOT_CANCELABLE',
  'refused: a shipment that is no longer preparing');
update public.shipment_cancellation_operations set external_started_at = clock_timestamp()
where shipment_id = pg_temp.mu(73109);
select throws_ok($$select pg_temp.mark(73109, 'carrier_refused')$$, 'P0001', 'CANCELLATION_EXTERNAL_ALREADY_STARTED',
  'refused: an external call already started');
select set_config('request.jwt.claims', '{"role": "authenticated"}', true);
select throws_ok($$select pg_temp.mark(73104, 'carrier_refused')$$, 'P0001', 'UNAUTHORIZED',
  'refused: a caller without service_role');
select set_config('request.jwt.claims', '{"role": "service_role"}', true);

select is(
  (select string_agg(b.n || ' ' || pg_temp.state(b.n), ' / ' order by b.n) from pg_temp.before b),
  (select string_agg(b.n || ' ' || b.s, ' / ' order by b.n) from pg_temp.before b),
  'repeated and refused marks left both copies unchanged');
select is(pg_temp.total(), 3::bigint, 'repeated and refused marks added no review row');

-- 4. A resolution writes both copies with the same values -----------------------------
select pg_temp.mark(n, 'carrier_refused') from generate_series(73110, 73112) n;
create table pg_temp.resolved (n integer primary key, r jsonb);
insert into pg_temp.resolved values
  (73101, pg_temp.resolve(73101, 'refund_approved', '  seller confirmed  ')),
  (73102, pg_temp.resolve(73102, 'closed_no_refund', 'the package travels')),
  (73103, pg_temp.resolve(73103, 'refund_approved'));

select is(pg_temp.new_review(n), pg_temp.old_review(n), 'resolve ' || n || ': the review row matches the operation columns')
from generate_series(73101, 73103) n;
select is(pg_temp.new_review(73101),
  'tracking_unknown|' || (select (r->>'review_required_at')::timestamptz::text from pg_temp.marked where n = 73101)
    || '|refund_approved|' || (select (r->>'review_resolved_at')::timestamptz::text from pg_temp.resolved where n = 73101)
    || '|' || pg_temp.mu(73003) || '|seller confirmed',
  'resolve: the review row stores the decision, the response time, the admin and the trimmed note');
select is(
  (select string_agg(n || ':' || coalesce(o.label_cost_loss_cents::text, '-'), ' ' order by n) from pg_temp.resolved
     join public.shipment_cancellation_operations o on o.shipment_id = pg_temp.mu(n)),
  '73101:8900 73102:- 73103:0', 'resolve: the label loss is computed as before');
select is((select r - 'review_resolved_at' from pg_temp.resolved where n = 73102),
  jsonb_build_object('review_resolution', 'closed_no_refund', 'review_resolved_by', pg_temp.mu(73003),
    'review_resolution_note', 'the package travels', 'label_cost_loss_cents', null),
  'resolve: the response keeps its keys and values');
select is(pg_temp.total(), 6::bigint, 'resolutions added no review row');

-- 5. Repeated and refused resolutions write nothing -----------------------------------
delete from pg_temp.before;
insert into pg_temp.before select n, pg_temp.state(n) from generate_series(73101, 73112) n;
update public.shipments set status = 'shipped' where id = pg_temp.mu(73110);
update public.shipment_cancellation_operations set external_started_at = clock_timestamp()
where shipment_id = pg_temp.mu(73111);

select throws_ok($$select pg_temp.resolve(73102, 'closed_no_refund', 'again')$$, 'P0001', 'CARRIER_REVIEW_ALREADY_RESOLVED',
  'repeat: the same decision again is refused');
select throws_ok($$select pg_temp.resolve(73101, 'closed_no_refund', 'second decision')$$, 'P0001',
  'CARRIER_REVIEW_ALREADY_RESOLVED', 'repeat: another decision is refused');
select throws_ok($$select pg_temp.resolve(73105, 'refund_approved')$$, 'P0001', 'CARRIER_REVIEW_NOT_PENDING',
  'refused: an operation that was never marked');
select throws_ok($$select pg_temp.resolve(73112, 'refund_approved', 'ok', 73001)$$, 'P0001', 'ADMIN_REQUIRED',
  'refused: a caller that is not an admin');
select throws_ok($$select pg_temp.resolve(73112, 'approved')$$, 'P0001', 'INVALID_REVIEW_RESOLUTION',
  'refused: an invalid resolution');
select throws_ok($$select pg_temp.resolve(73112, 'refund_approved', '   ')$$, 'P0001', 'INVALID_REVIEW_NOTE',
  'refused: a blank note');
select throws_ok($$select pg_temp.resolve(73110, 'refund_approved')$$, 'P0001', 'SHIPMENT_NOT_CANCELABLE',
  'refused: a shipment that is no longer preparing');
select throws_ok($$select pg_temp.resolve(73111, 'refund_approved')$$, 'P0001', 'CANCELLATION_EXTERNAL_ALREADY_STARTED',
  'refused: an external call already started');
-- An operation marked only through the old columns has no review row: it is not pending
-- in the new table, so resolving it refuses before either copy changes.
update public.shipment_cancellation_operations
  set review_reason = 'tracking_unknown', review_required_at = clock_timestamp()
where shipment_id = pg_temp.mu(73113);
select throws_ok($$select pg_temp.resolve(73113, 'refund_approved')$$, 'P0001', 'CARRIER_REVIEW_NOT_PENDING',
  'refused: a marker without its review row');
select is(split_part(pg_temp.old_review(73113), '|', 3) || ' ' || pg_temp.new_review(73113), '- -',
  'refused: the marker stays unresolved and no review row appears');
select set_config('request.jwt.claims', '{"role": "authenticated"}', true);
select throws_ok($$select pg_temp.resolve(73112, 'refund_approved')$$, 'P0001', 'UNAUTHORIZED',
  'refused: a caller without service_role');
select set_config('request.jwt.claims', '{"role": "service_role"}', true);

select is(
  (select string_agg(b.n || ' ' || pg_temp.state(b.n), ' / ' order by b.n) from pg_temp.before b),
  (select string_agg(b.n || ' ' || b.s, ' / ' order by b.n) from pg_temp.before b),
  'repeated and refused resolutions left both copies and the label loss unchanged');

-- 6. The balance assert fires from the writer -----------------------------------------
-- The writer derives the label loss from its own decision, so both copies always pass
-- both rules. To reach the assert, a test-only trigger makes the review row disagree with
-- the operation columns that the old CHECKs still read.
create function public.pg_temp_p12_skew_review() returns trigger language plpgsql as $$
begin
  if current_setting('p12.skew', true) = 'consistent' then new.resolution := 'closed_no_refund'; end if;
  return new;
end $$;
create trigger p12_skew before update on public.shipment_cancellation_reviews
  for each row execute function public.pg_temp_p12_skew_review();

select pg_temp.carrier(73112, 'refused');
delete from pg_temp.before;
insert into pg_temp.before values (73112, pg_temp.state(73112));
select set_config('p12.skew', 'consistent', true);
select throws_ok($$select pg_temp.resolve(73112, 'refund_approved')$$, '23514', 'CARRIER_BALANCE_CONSISTENT',
  'assert: a label loss whose review row is not refund_approved is refused by the writer');
select set_config('p12.skew', '', true);
drop trigger p12_skew on public.shipment_cancellation_reviews;
drop function public.pg_temp_p12_skew_review();

select is(pg_temp.state(73112), (select s from pg_temp.before where n = 73112),
  'assert: a refused resolution leaves both copies and the label loss unchanged');
select is(pg_temp.resolve(73112, 'refund_approved')->>'label_cost_loss_cents', '8900',
  'assert: the same call passes without the skew');
select is(pg_temp.new_review(73112), pg_temp.old_review(73112), 'assert: and both copies agree');

select * from finish();
rollback;
