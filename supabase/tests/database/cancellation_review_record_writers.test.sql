-- fn_mark_shipment_cancellation_review and fn_resolve_shipment_cancellation_review write and
-- decide only from public.shipment_cancellation_reviews (#648, P25; docs/specs/money-core.md,
-- "Carrier cancellation, review, and late carrier activity"). A review row written directly
-- here stands for an earlier writer call: mark answers from it without a second row, and
-- resolve decides an open row, refuses a resolved one and answers from the row it wrote.
-- Runs against the local database only: `supabase start`, then `bun run test:db`.
begin;
select plan(10);
\ir ../fixtures/money.psql

-- Users: 79800 seller, 79899 buyer, 79898 admin. Shipment n belongs to order n + 100.
select pg_temp.money_user(79800);
select pg_temp.money_user(79899);
select pg_temp.money_user(79898, 'admin');

-- A preparing shipment with a generated label that cost 8900 cents and a live
-- preparing-timeout claim, whose token is kept in pg_temp.tok.
create table pg_temp.tok (n integer primary key, t uuid);
create function pg_temp.prep(p_ship integer) returns void language plpgsql as $$
begin
  perform pg_temp.money_shipment(p_ship + 100, p_ship, 79800, 79899, 'preparing');
  update public.shipments set label_generation_state = 'generated', label_provider_cost_cents = 8900
  where id = pg_temp.mu(p_ship);
  insert into pg_temp.tok values (p_ship, (public.fn_claim_shipment_cancellation(pg_temp.mu(p_ship),
    pg_temp.mu(p_ship + 100), null, 'preparing_timeout', 'records test') ->> 'claim_token')::uuid);
end $$;
-- The writers' responses, or their error as a JSON string, so one failure fails one test.
create function pg_temp.mark(p_ship integer, p_reason text) returns jsonb language plpgsql as $$
begin
  return public.fn_mark_shipment_cancellation_review(pg_temp.mu(p_ship),
    (select t from pg_temp.tok where n = p_ship), p_reason);
exception when others then return to_jsonb(sqlerrm);
end $$;
create function pg_temp.resolve(p_ship integer, p_resolution text, p_note text default 'checked')
returns jsonb language plpgsql as $$
begin
  return public.fn_resolve_shipment_cancellation_review(pg_temp.mu(p_ship), pg_temp.mu(79898),
    p_resolution, p_note);
exception when others then return to_jsonb(sqlerrm);
end $$;
-- The review rows of a shipment, oldest first: reason|required|resolution|resolved|by|note.
create function pg_temp.reviews(p_ship integer) returns text language sql as $$
  select coalesce(string_agg(r.reason || '|' || r.required_at::text || '|' || coalesce(r.resolution, '-')
    || '|' || coalesce(r.resolved_at::text, '-') || '|' || coalesce(right(r.resolved_by::text, 5), '-')
    || '|' || coalesce(r.resolution_note, '-'), ' + ' order by r.required_at, r.id), '-')
  from public.shipment_cancellation_reviews r where r.shipment_id = pg_temp.mu(p_ship)
$$;

select set_config('request.jwt.claims', '{"role": "service_role"}', true);
select pg_temp.prep(n) from generate_series(79801, 79805) n;
-- 79801: an open review, required at 10:00.
insert into public.shipment_cancellation_reviews (shipment_id, reason, required_at)
values (pg_temp.mu(79801), 'carrier_refused', '2026-10-20 10:00:00+00');
-- 79802 and 79804: a review closed without refund at 11:00.
insert into public.shipment_cancellation_reviews (shipment_id, reason, required_at, resolution, resolved_at,
  resolved_by, resolution_note)
select pg_temp.mu(n), 'tracking_unknown', '2026-10-20 10:00:00+00', 'closed_no_refund',
  '2026-10-20 11:00:00+00', pg_temp.mu(79898), 'travels'
from unnest(array[79802, 79804]) n;
-- 79803: an open review, required at 09:00. 79805: no review.
insert into public.shipment_cancellation_reviews (shipment_id, reason, required_at)
values (pg_temp.mu(79803), 'carrier_ambiguous', '2026-10-20 09:00:00+00');

-- 1. Mark answers from the review record ----------------------------------------------
select is(pg_temp.mark(79801, 'tracking_unknown'),
  '{"marked": false, "review_reason": "carrier_refused", "review_required_at": "2026-10-20T10:00:00+00:00"}'::jsonb,
  'mark: an open review row answers marked false with its reason and time');
select is(pg_temp.reviews(79801), 'carrier_refused|2026-10-20 10:00:00+00|-|-|-|-',
  'mark: the open review row stays the only one, unchanged');
select is(pg_temp.mark(79802, 'carrier_refused'),
  '{"marked": false, "review_reason": "tracking_unknown", "review_required_at": "2026-10-20T10:00:00+00:00"}'::jsonb,
  'mark: a resolved review row answers marked false with its reason and time');
select is(pg_temp.reviews(79802), 'tracking_unknown|2026-10-20 10:00:00+00|closed_no_refund|2026-10-20 11:00:00+00|79898|travels',
  'mark: a resolved review gets no second row');

-- 2. Resolve decides from the review record --------------------------------------------
create table pg_temp.resolved (n integer primary key, r jsonb);
insert into pg_temp.resolved values (79803, pg_temp.resolve(79803, 'refund_approved', '  seller confirmed  '));
select is((select r from pg_temp.resolved where n = 79803),
  jsonb_build_object('review_resolution', 'refund_approved',
    'review_resolved_at', (select resolved_at from public.shipment_cancellation_reviews
      where shipment_id = pg_temp.mu(79803)),
    'review_resolved_by', pg_temp.mu(79898), 'review_resolution_note', 'seller confirmed',
    'label_cost_loss_cents', 8900),
  'resolve: an open review row is decided; the answer holds the row''s decision, time, admin and note, and the loss');
select is(pg_temp.reviews(79803),
  'carrier_ambiguous|2026-10-20 09:00:00+00|refund_approved|'
    || (select (r ->> 'review_resolved_at')::timestamptz::text from pg_temp.resolved where n = 79803)
    || '|79898|seller confirmed',
  'resolve: the review row stores the decision with the answered time');
select is((select label_cost_loss_cents from public.shipment_cancellation_operations
    where shipment_id = pg_temp.mu(79803)), 8900::bigint,
  'resolve: the approved refund without a carrier outcome stores the label cost as the loss');
select is(pg_temp.resolve(79804, 'refund_approved'), to_jsonb('CARRIER_REVIEW_ALREADY_RESOLVED'::text),
  'resolve: a resolved review row is CARRIER_REVIEW_ALREADY_RESOLVED');
select is(pg_temp.reviews(79804) || ' ' || coalesce((select label_cost_loss_cents::text
    from public.shipment_cancellation_operations where shipment_id = pg_temp.mu(79804)), '-'),
  'tracking_unknown|2026-10-20 10:00:00+00|closed_no_refund|2026-10-20 11:00:00+00|79898|travels -',
  'resolve: the refused call leaves the review row and the label loss unchanged');
select is(pg_temp.resolve(79805, 'refund_approved'), to_jsonb('CARRIER_REVIEW_NOT_PENDING'::text),
  'resolve: an operation without a review row is CARRIER_REVIEW_NOT_PENDING');

select * from finish();
rollback;
