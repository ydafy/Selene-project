-- fn_apply_shipment_cancellation_refund_event reads the operation's refund (the newest
-- public.refunds row by recorded_seq) and its resolution (public.shipment_refund_resolutions)
-- from the records (#648, P22b), not from the refund_* columns of
-- shipment_cancellation_operations, which P22d drops. Cases 1-8 and 11-16 make the two copies
-- disagree, so only a function that reads the records gets every answer right; since P22c the
-- record call ignores the old columns too, so a refund only there is recorded as the event's
-- refund. Cases 9-10 use only the writers. Cases 11-14 are overdue payout refunds (#549) of a
-- completed shipment; 15-16 a canceled refund; 17-18 two refunds of one operation with opposite
-- statuses, where the one recorded last decides.
-- No time is compared across copies (#847).
-- Runs against the local database only: `supabase start`, then `bun run test:db`.
begin;
select plan(23);
\ir ../fixtures/money.psql

-- Users: 78500 seller, 78599 admin; case n is bought by n, order n + 100, shipment n + 200.
select pg_temp.money_user(78500);
select pg_temp.money_user(78599, 'admin');
select pg_temp.money_user(n) from generate_series(78501, 78518) n;
select pg_temp.money_shipment(n + 100, n + 200, 78500, n,
  case when n between 78511 and 78514 then 'completed' else 'paid' end::public.order_status)
from generate_series(78501, 78518) n;
-- An overdue payout refund starts on a shipment completed long ago whose label was used.
update public.shipments set completed_at = now() - interval '40 days', label_provider_cost_cents = 15000
where id in (select pg_temp.mu(n + 200) from generate_series(78511, 78514) n);

-- A started operation of 11000 cents with no refund and no resolution in either copy.
insert into public.shipment_cancellation_operations (shipment_id, order_id, source, actor_id, reason,
  claim_token, claim_expires_at, external_started_at, refund_request, cancellation_loss_cents)
select pg_temp.mu(n + 200), pg_temp.mu(n + 100),
  case when n between 78511 and 78514 then 'admin_overdue_payout' else 'preparing_timeout' end,
  case when n between 78511 and 78514 then pg_temp.mu(78599) end, 'records test', gen_random_uuid(),
  now() + interval '15 minutes', now(), jsonb_build_object('payment_intent', 'pi_test_' || (n + 100), 'amount', 11000), 0
from generate_series(78501, 78518) n where n not in (78509, 78510);
-- The old copies: the operation's refund and resolution columns.
create function pg_temp.old(p_n integer, p_status text, p_resolved boolean default false) returns void language sql as $$
  update public.shipment_cancellation_operations
    set refund_id = case when p_status is not null then 're_' || p_n end, refund_status = p_status,
        refund_status_updated_at = case when p_status is not null then now() end,
        recovery_escalated_at = case when p_resolved and p_status is null then now() end,
        recovery_escalation_reason = case when p_resolved and p_status is null then 'refund_not_found' end,
        refund_resolved_at = case when p_resolved then now() end,
        refund_resolved_by = case when p_resolved then pg_temp.mu(78599) end,
        refund_resolution_reference = case when p_resolved then 'old-' || p_n end
  where shipment_id = pg_temp.mu(p_n + 200)
$$;
-- The records: a public.refunds row and/or a resolution naming it.
create function pg_temp.rec(p_n integer, p_status public.refund_status, p_resolved boolean default false,
  p_ref text default null) returns void language plpgsql as $$
declare v_refund uuid;
begin
  if p_status is not null then
    insert into public.refunds (stripe_refund_id, stripe_payment_intent_id, amount_cents, purpose, shipment_id,
      cancellation_operation_id, status, failure_reason, status_updated_at)
    select coalesce(p_ref, 're_' || p_n), 'pi_test_' || (p_n + 100), 11000,
      case when c.source = 'admin_overdue_payout' then 'overdue_payout' else 'cancellation' end::public.refund_purpose,
      c.shipment_id, c.shipment_id, p_status, case when p_status = 'failed' then 'card_lost' end, now()
    from public.shipment_cancellation_operations c where c.shipment_id = pg_temp.mu(p_n + 200)
    returning id into v_refund;
  end if;
  if p_resolved then
    insert into public.shipment_refund_resolutions (shipment_id, refund_id, reference, resolved_by)
    values (pg_temp.mu(p_n + 200), v_refund, 'new-' || p_n, pg_temp.mu(78599));
  end if;
end $$;
-- The webhook RPC for case p_n's refund re_<n>; an error is returned as its message.
create function pg_temp.apply(p_n integer, p_status text, p_event text default null, p_ref text default null)
returns text language plpgsql as $$
begin
  return public.fn_apply_shipment_cancellation_refund_event(pg_temp.mu(p_n + 200), coalesce(p_ref, 're_' || p_n),
    'pi_test_' || (p_n + 100), 11000, p_status, null, p_event)::text;
exception when others then return 'error: ' || sqlerrm;
end $$;
-- What an event may change: refunds|events|shipment status|refund failure notice keys.
create function pg_temp.state(p_n integer) returns text language sql as $$
  select (select count(*) from public.refunds r where r.cancellation_operation_id = pg_temp.mu(p_n + 200))
    || '|' || (select count(*) from internal.refund_events e join public.refunds r on r.id = e.refund_id
      where r.cancellation_operation_id = pg_temp.mu(p_n + 200))
    || '|' || (select s.status::text from public.shipments s where s.id = pg_temp.mu(p_n + 200))
    || '|' || coalesce((select string_agg(replace(n.source_event_key, pg_temp.mu(p_n + 200)::text, 's'), ',')
      from public.notifications n where n.event_payload ->> 'shipment_id' = pg_temp.mu(p_n + 200)::text
        and n.event_kind = 'shipment.refund_failed'), '-')
$$;
create function pg_temp.out(p_ref text, p_status text, p_reason text, p_outcome text, p_extra jsonb default '{}')
returns text language sql as $$
  select (jsonb_build_object('refund_id', p_ref, 'refund_status', p_status, 'refund_failure_reason', p_reason,
    'amount_owed_cents', 11000, 'outcome', p_outcome) || p_extra)::text
$$;

select pg_temp.rec(78501, null, true);                                  -- resolution only in the record
select pg_temp.old(78502, 'failed', true);                              -- resolution and refund only in old columns
select pg_temp.old(78503, null, true); select pg_temp.rec(78503, 'failed', true);  -- resolved; refund only recorded
select pg_temp.old(78504, 'failed', true); select pg_temp.rec(78504, null, true);  -- resolved; refund only old
select pg_temp.rec(78505, 'succeeded');                                 -- refund only in the record
select pg_temp.old(78506, 'succeeded');                                 -- refund only in old columns
select pg_temp.rec(78507, 'failed');
select pg_temp.old(78508, 'failed');
select pg_temp.rec(78511, 'succeeded');                                 -- overdue: refund only in the record
select pg_temp.old(78512, 'succeeded');                                 -- overdue: refund only in old columns
select pg_temp.rec(78513, 'failed');
select pg_temp.old(78514, 'failed');
select pg_temp.rec(78515, 'canceled');
select pg_temp.old(78516, 'canceled');
select pg_temp.rec(78517, 'succeeded', false, 're_78517_old'); select pg_temp.rec(78517, 'failed');  -- success, then failure
select pg_temp.rec(78518, 'failed', false, 're_78518_old'); select pg_temp.rec(78518, 'succeeded');  -- failure, then success
select set_config('request.jwt.claims', '{"role": "service_role"}', true);

-- Resolution: only the record's resolution stops the event.
select is(pg_temp.apply(78501, 'succeeded') || ' ' || pg_temp.state(78501),
  pg_temp.out('re_78501', 'succeeded', null, 'after_resolution', '{"resolution_reference": "new-78501"}') || ' 0|0|paid|-',
  '1: a resolution only in the record answers after_resolution and records nothing');
select is(pg_temp.apply(78502, 'succeeded') || ' ' || pg_temp.state(78502),
  pg_temp.out('re_78502', 'succeeded', null, 'completed') || ' 1|1|cancelled|-',
  '2: a resolution only in the old columns does not answer after_resolution');
-- On a resolved operation, unchanged means the event repeats the recorded refund.
select is(pg_temp.apply(78503, 'failed'), pg_temp.out('re_78503', 'failed', 'card_lost', 'unchanged'),
  '3: an event repeating the recorded refund of a resolved operation is unchanged, with the record''s fields');
select is(pg_temp.apply(78504, 'failed'),
  pg_temp.out('re_78504', 'failed', null, 'after_resolution', '{"resolution_reference": "new-78504"}'),
  '4: a refund only in the old columns of a resolved operation is not the recorded one');
-- After the record call, the outcome follows the recorded refund.
select is(pg_temp.apply(78505, 'succeeded', 'evt_78505') || ' ' || pg_temp.state(78505),
  pg_temp.out('re_78505', 'succeeded', null, 'completed') || ' 1|0|cancelled|-',
  '5: a recorded success completes the cancellation, whatever the old columns say');
select is(pg_temp.apply(78506, 'succeeded') || ' ' || pg_temp.state(78506),
  pg_temp.out('re_78506', 'succeeded', null, 'completed') || ' 1|1|cancelled|-',
  '6: a success only in the old columns is not recorded: the event records the refund and completes');
select is(pg_temp.apply(78507, 'failed') || ' ' || pg_temp.state(78507),
  pg_temp.out('re_78507', 'failed', 'card_lost', 'failed_before_cancellation')
    || ' 1|0|paid|shipment.refund_failed:s:re_78507',
  '7: a recorded failure notifies the buyer under the recorded refund''s key');
select is(pg_temp.apply(78508, 'failed') || ' ' || pg_temp.state(78508),
  pg_temp.out('re_78508', 'failed', null, 'failed_before_cancellation') || ' 1|1|paid|shipment.refund_failed:s:re_78508',
  '8: a failure only in the old columns is not recorded: the event records the refund and notifies');
-- An overdue payout refund: only a recorded success refunds the completed shipment.
select is(pg_temp.apply(78511, 'succeeded', 'evt_78511') || ' ' || pg_temp.state(78511),
  pg_temp.out('re_78511', 'succeeded', null, 'completed') || ' 1|0|refunded|-',
  '11: a recorded success of an overdue payout refund refunds the shipment, whatever the old columns say');
select is(pg_temp.apply(78512, 'succeeded') || ' ' || pg_temp.state(78512),
  pg_temp.out('re_78512', 'succeeded', null, 'completed') || ' 1|1|refunded|-',
  '12: an overdue payout refund''s success only in the old columns is not recorded: the event records it and refunds');
select is(pg_temp.apply(78513, 'failed') || ' ' || pg_temp.state(78513),
  pg_temp.out('re_78513', 'failed', 'card_lost', 'failed_before_cancellation')
    || ' 1|0|completed|shipment.refund_failed:s:re_78513',
  '13: a recorded failure of an overdue payout refund notifies the buyer under the recorded refund''s key');
select is(pg_temp.apply(78514, 'failed') || ' ' || pg_temp.state(78514),
  pg_temp.out('re_78514', 'failed', null, 'failed_before_cancellation')
    || ' 1|1|completed|shipment.refund_failed:s:re_78514',
  '14: an overdue payout refund''s failure only in the old columns is not recorded: the event records it and notifies');
-- A canceled refund takes the failure notice too.
select is(pg_temp.apply(78515, 'canceled') || ' ' || pg_temp.state(78515),
  pg_temp.out('re_78515', 'canceled', null, 'failed_before_cancellation')
    || ' 1|0|paid|shipment.refund_failed:s:re_78515',
  '15: a recorded cancellation of the refund notifies the buyer under the recorded refund''s key');
select is(pg_temp.apply(78516, 'canceled') || ' ' || pg_temp.state(78516),
  pg_temp.out('re_78516', 'canceled', null, 'failed_before_cancellation') || ' 1|1|paid|shipment.refund_failed:s:re_78516',
  '16: a canceled refund only in the old columns is not recorded: the event records it and notifies');
-- Two refunds with opposite statuses: the one recorded last decides (CodeRabbit, #898).
select is(pg_temp.apply(78517, 'failed') || ' ' || pg_temp.state(78517),
  pg_temp.out('re_78517', 'failed', 'card_lost', 'failed_before_cancellation')
    || ' 2|0|paid|shipment.refund_failed:s:re_78517',
  '17: a failure recorded after a success decides: the buyer is notified and the shipment stays paid');
select is(pg_temp.apply(78517, 'succeeded', null, 're_78517_old') || ' ' || pg_temp.state(78517),
  'error: REFUND_ID_MISMATCH 2|0|paid|shipment.refund_failed:s:re_78517',
  '17: the older success does not complete the cancellation whose newest refund failed');
select is(pg_temp.apply(78518, 'succeeded') || ' ' || pg_temp.state(78518),
  pg_temp.out('re_78518', 'succeeded', null, 'completed') || ' 2|0|cancelled|-',
  '18: a success recorded after a failure decides: the cancellation completes and nobody is notified');

-- Writers only: claim and start, then the record, escalation and resolution RPCs.
select public.fn_start_shipment_cancellation_refund(pg_temp.mu(n + 200),
  (public.fn_claim_shipment_cancellation(pg_temp.mu(n + 200), pg_temp.mu(n + 100), pg_temp.mu(n), 'buyer',
    'Changed my mind') ->> 'claim_token')::uuid,
  jsonb_build_object('payment_intent', 'pi_test_' || (n + 100), 'amount', 11000, 'reason', 'requested_by_customer',
    'metadata', jsonb_build_object('shipment_id', pg_temp.mu(n + 200)::text, 'order_id', pg_temp.mu(n + 100)::text,
      'caller_role', 'buyer', 'reason', 'Changed my mind', 'seguro_share_cents', 500)), 0)
from generate_series(78509, 78510) n;

-- 9: a failed then a succeeded event of one refund: failed is terminal.
select public.fn_record_shipment_cancellation_refund(pg_temp.mu(78709), 're_78509', 'pi_test_78609', 11000, 'pending');
select is(pg_temp.apply(78509, 'failed', 'evt_78509_1') || ' ' || pg_temp.state(78509),
  pg_temp.out('re_78509', 'failed', null, 'failed_before_cancellation') || ' 1|2|paid|shipment.refund_failed:s:re_78509',
  '9: a failure event records the failure and notifies the buyer once');
select is(pg_temp.apply(78509, 'succeeded', 'evt_78509_2') || ' ' || pg_temp.state(78509),
  pg_temp.out('re_78509', 'failed', null, 'unchanged') || ' 1|2|paid|shipment.refund_failed:s:re_78509',
  '9: a later success of the failed refund is unchanged and appends nothing');

-- 10: an operation escalated without a refund and resolved; then events arrive.
select public.fn_escalate_shipment_cancellation(pg_temp.mu(78710), 'refund_not_found');
select public.fn_resolve_shipment_cancellation_refund(pg_temp.mu(78710), pg_temp.mu(78599), 'spei-78510');
select is(pg_temp.state(78510), '0|0|cancelled|-', '10: the resolution cancelled the shipment without a refund');
select is(pg_temp.apply(78510, 'succeeded', 'evt_78510_1'),
  pg_temp.out('re_78510', 'succeeded', null, 'after_resolution', '{"resolution_reference": "spei-78510"}'),
  '10: a success after the resolution answers after_resolution');
select is(pg_temp.apply(78510, 'failed', 'evt_78510_2'),
  pg_temp.out('re_78510', 'failed', null, 'after_resolution', '{"resolution_reference": "spei-78510"}'),
  '10: a failure after the resolution answers after_resolution');
select is(pg_temp.state(78510) || ' ' || (select count(*) from internal.refund_events
    where stripe_event_id in ('evt_78510_1', 'evt_78510_2')),
  '0|0|cancelled|- 0', '10: the events after the resolution recorded nothing and notified nobody');

select * from finish();
rollback;
