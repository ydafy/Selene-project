-- fn_mark_shipment_cancellation_review and fn_resolve_shipment_cancellation_review refusals and
-- late calls after P25 (#648): a refused call writes nothing; an admin decides after the claim expires.
-- Runs against the local database only: `supabase start`, then `bun run test:db`.
begin;
select plan(9);
\ir ../fixtures/money.psql

select pg_temp.money_user(79900);
select pg_temp.money_user(79999);
select pg_temp.money_user(79998, 'admin');
select pg_temp.money_user(79997, 'admin');
update public.profiles_private set status = 'suspended' where id = pg_temp.mu(79997);

create table pg_temp.tok (n integer primary key, t uuid);
create function pg_temp.prep(p_ship integer) returns void language plpgsql as $$
begin
  perform pg_temp.money_shipment(p_ship + 100, p_ship, 79900, 79999, 'preparing');
  update public.shipments set label_generation_state = 'generated', label_provider_cost_cents = 8900
  where id = pg_temp.mu(p_ship);
  insert into pg_temp.tok values (p_ship, (public.fn_claim_shipment_cancellation(pg_temp.mu(p_ship),
    pg_temp.mu(p_ship + 100), null, 'preparing_timeout', 'refusal test') ->> 'claim_token')::uuid);
end $$;
create function pg_temp.mark(p_ship integer, p_reason text) returns jsonb language plpgsql as $$
begin
  return public.fn_mark_shipment_cancellation_review(pg_temp.mu(p_ship),
    (select t from pg_temp.tok where n = p_ship), p_reason);
exception when others then return to_jsonb(sqlerrm);
end $$;
create function pg_temp.resolve(p_ship integer, p_admin integer, p_resolution text, p_note text default 'checked')
returns jsonb language plpgsql as $$
begin
  return public.fn_resolve_shipment_cancellation_review(pg_temp.mu(p_ship), pg_temp.mu(p_admin), p_resolution, p_note);
exception when others then return to_jsonb(sqlerrm);
end $$;
create function pg_temp.start(p_ship integer) returns jsonb language plpgsql as $$
begin
  return public.fn_start_shipment_cancellation_refund(pg_temp.mu(p_ship), (select t from pg_temp.tok where n = p_ship),
    jsonb_build_object('payment_intent', 'pi_test_' || (p_ship + 100), 'reason', 'requested_by_customer', 'amount', 100000,
      'metadata', jsonb_build_object('shipment_id', pg_temp.mu(p_ship)::text, 'order_id', pg_temp.mu(p_ship + 100)::text,
        'caller_role', 'system', 'reason', 'refusal test', 'seguro_share_cents', 0)));
exception when others then return to_jsonb(sqlerrm);
end $$;
-- Reviews (reason|resolution|note, oldest first), the label loss and whether the refund started.
create function pg_temp.state(p_ship integer) returns text language sql as $$
  select coalesce((select string_agg(r.reason || '|' || coalesce(r.resolution, '-') || '|' || coalesce(r.resolution_note, '-'),
      ' + ' order by r.required_at, r.id) from public.shipment_cancellation_reviews r where r.shipment_id = pg_temp.mu(p_ship)), '-')
    || ' loss=' || coalesce(o.label_cost_loss_cents::text, '-') || ' started=' || (o.external_started_at is not null)::text
  from public.shipment_cancellation_operations o where o.shipment_id = pg_temp.mu(p_ship)
$$;
create function pg_temp.expire(p_ship integer) returns void language sql as $$
  update public.shipment_cancellation_operations set claim_expires_at = clock_timestamp() - interval '1 minute'
  where shipment_id = pg_temp.mu(p_ship)
$$;

select set_config('request.jwt.claims', '{"role": "service_role"}', true);
select pg_temp.prep(n) from generate_series(79901, 79905) n;

-- 1. Mark after a resolved review, with an expired claim, answers the review and writes nothing.
select pg_temp.mark(79901, 'carrier_refused');
select pg_temp.resolve(79901, 79998, 'closed_no_refund', 'travels');
select pg_temp.expire(79901);
select is((pg_temp.mark(79901, 'tracking_unknown') ->> 'marked') || ' ' || pg_temp.state(79901),
  'false carrier_refused|closed_no_refund|travels loss=- started=false',
  'mark: a resolved review answers marked false even after the claim expired, with no second row');

-- 2. The admin decides after the claim expired; a 500-character note is trimmed and kept.
select pg_temp.mark(79902, 'tracking_unknown');
select pg_temp.expire(79902);
select is(pg_temp.resolve(79902, 79998, 'refund_approved', '  ' || repeat('c', 500) || '  ') ->> 'review_resolution_note',
  repeat('c', 500), 'resolve: an expired claim does not stop the decision; the 500-character note is trimmed');
select is(pg_temp.state(79902), 'tracking_unknown|refund_approved|' || repeat('c', 500) || ' loss=8900 started=false',
  'resolve: the decision and the label loss are stored');

-- 3. A suspended admin is refused and nothing changes.
select pg_temp.mark(79903, 'carrier_ambiguous');
select is(pg_temp.resolve(79903, 79997, 'refund_approved'), to_jsonb('ADMIN_REQUIRED'::text),
  'resolve: a suspended admin is ADMIN_REQUIRED');
select is(pg_temp.state(79903), 'carrier_ambiguous|-|- loss=- started=false',
  'resolve: the refused call leaves the review open and the loss unset');

-- 4. After the refund started, mark and resolve are refused without writing.
select public.fn_record_shipment_carrier_cancellation(pg_temp.mu(79904), (select t from pg_temp.tok where n = 79904), 'accepted', false, null);
select pg_temp.start(79904);
select is(pg_temp.mark(79904, 'carrier_refused'), to_jsonb('CANCELLATION_EXTERNAL_ALREADY_STARTED'::text),
  'mark: a started refund is CANCELLATION_EXTERNAL_ALREADY_STARTED');
insert into public.shipment_cancellation_reviews (shipment_id, reason) values (pg_temp.mu(79904), 'carrier_refused');
select is(jsonb_build_array(pg_temp.resolve(79904, 79998, 'closed_no_refund'), to_jsonb(pg_temp.state(79904))),
  '["CANCELLATION_EXTERNAL_ALREADY_STARTED", "carrier_refused|-|- loss=8900 started=true"]'::jsonb,
  'resolve: an open review of a started refund is refused and stays open; the loss stays');

-- 5. A shipment that left preparing is refused without writing.
select pg_temp.mark(79905, 'carrier_refused');
update public.shipments set status = 'shipped' where id = pg_temp.mu(79905);
select is(pg_temp.resolve(79905, 79998, 'refund_approved'), to_jsonb('SHIPMENT_NOT_CANCELABLE'::text),
  'resolve: a shipment that is no longer preparing is SHIPMENT_NOT_CANCELABLE');
select is(pg_temp.state(79905), 'carrier_refused|-|- loss=- started=false',
  'resolve: the refused call leaves the review open and the loss unset');

select * from finish();
rollback;
