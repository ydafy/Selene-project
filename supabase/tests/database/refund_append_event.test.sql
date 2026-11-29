-- internal.fn_append_refund_event (#648 T1, docs/specs/money-core.md "Refund status
-- machine"): the only writer of refunds.status. The first report of a Stripe refund
-- inserts its row and first event; an allowed transition appends one event and
-- updates the projection; a repeated or backward report, or a repeated Stripe event
-- id, appends nothing and returns changed false; a known refund keeps its identity;
-- the purpose names the operation's kind; an owner has one live refund at a time.
-- Runs against the local database only: `supabase start`, then `bun run test:db`.
begin;
select plan(41);
\ir ../fixtures/money.psql

-- Users: 66001 seller, 66002 buyer, 66003 admin.
select pg_temp.money_user(66001);
select pg_temp.money_user(66002);
select pg_temp.money_user(66003, 'admin');

-- A started cancellation operation on a new shipment p_n of order p_n + 1000,
-- frozen at 11000 cents on pi_test_<order>.
create function pg_temp.op(p_n integer, p_source text default 'buyer') returns void language plpgsql as $$
begin
  perform pg_temp.money_shipment(p_n + 1000, p_n, 66001, 66002,
    case when p_source = 'admin_overdue_payout' then 'completed' else 'paid' end::public.order_status);
  insert into public.shipment_cancellation_operations (
    shipment_id, order_id, source, actor_id, reason, claim_token, claim_expires_at,
    external_started_at, refund_request)
  values (pg_temp.mu(p_n), pg_temp.mu(p_n + 1000), p_source,
    case p_source when 'buyer' then pg_temp.mu(66002) when 'admin_overdue_payout' then pg_temp.mu(66003) end,
    'Changed my mind', gen_random_uuid(), now(), now(),
    jsonb_build_object('payment_intent', 'pi_test_' || (p_n + 1000), 'amount', 11000));
end $$;

-- fn_append_refund_event for the operation of shipment p_n; returns changed:status.
create function pg_temp.append(p_n integer, p_refund text, p_status text, p_event text default null,
  p_reason text default null, p_amount bigint default 11000, p_intent text default null,
  p_purpose text default 'cancellation', p_created timestamptz default null)
returns text language sql as $$
  select a.changed::text || ':' || a.status::text
  from internal.fn_append_refund_event(p_refund, coalesce(p_intent, 'pi_test_' || (p_n + 1000)), p_amount,
    p_purpose::public.refund_purpose, p_status::public.refund_status, 'refund_append_event_test',
    pg_temp.mu(p_n), pg_temp.mu(p_n), null, p_reason, p_event, p_created) a
$$;

-- The events of a refund, oldest first: from>to.
create function pg_temp.events(p_refund text) returns text language sql as $$
  select coalesce(string_agg(coalesce(e.from_status::text, '-') || '>' || e.to_status::text, ',' order by e.recorded_at), '')
  from internal.refund_events e join public.refunds r on r.id = e.refund_id
  where r.stripe_refund_id = p_refund
$$;

select is(
  (select string_agg(p.oid::regprocedure::text || ':' || p.prosecdef || ':' || array_to_string(p.proconfig, ','), ' ')
   from pg_proc p where p.proname = 'fn_append_refund_event'),
  'internal.fn_append_refund_event(text,text,bigint,refund_purpose,refund_status,text,uuid,uuid,uuid,text,text,timestamp with time zone):false:search_path=""',
  'fn_append_refund_event exists once, in internal, SECURITY INVOKER with an empty search_path');

-- 1. First report and the status machine -------------------------------------------
-- One fresh operation per (from, to) pair, 66300 + 10 * from + to.
create table pg_temp.lifecycle (i integer, s text);
insert into pg_temp.lifecycle values (1, 'requires_action'), (2, 'pending'), (3, 'succeeded'), (4, 'failed'), (5, 'canceled');
select pg_temp.op(66300 + 10 * a.i + b.i) from pg_temp.lifecycle a, pg_temp.lifecycle b;
create table pg_temp.transitions as
select a.i as from_i, b.i as to_i, a.s as from_s, b.s as to_s,
  pg_temp.append(66300 + 10 * a.i + b.i, 're_' || (66300 + 10 * a.i + b.i), a.s) as first_r
from pg_temp.lifecycle a, pg_temp.lifecycle b;
alter table pg_temp.transitions add column second_r text;
update pg_temp.transitions set second_r = pg_temp.append(66300 + 10 * from_i + to_i, 're_' || (66300 + 10 * from_i + to_i), to_s);

select is((select count(*) from pg_temp.transitions where first_r <> 'true:' || from_s), 0::bigint,
  'a first report of any status is recorded with changed true');
select is(
  (select count(*) from pg_temp.transitions t
   where pg_temp.events('re_' || (66300 + 10 * t.from_i + t.to_i)) not like '->' || t.from_s || '%'),
  0::bigint, 'the first event of every refund comes from no status');
create function pg_temp.row_of(p_from integer) returns text language sql as $$
  select string_agg(t.to_s || '=' || split_part(t.second_r, ':', 1)
    || '/' || (select count(*) from internal.refund_events e join public.refunds r on r.id = e.refund_id
               where r.stripe_refund_id = 're_' || (66300 + 10 * t.from_i + t.to_i)),
    ',' order by t.to_i)
  from pg_temp.transitions t where t.from_i = p_from
$$;
select is(pg_temp.row_of(1), 'requires_action=false/1,pending=true/2,succeeded=true/2,failed=true/2,canceled=true/2',
  'requires_action moves to pending, succeeded, failed or canceled, each appending one event');
select is(pg_temp.row_of(2), 'requires_action=false/1,pending=false/1,succeeded=true/2,failed=true/2,canceled=true/2',
  'pending moves to succeeded, failed or canceled, never back to requires_action');
select is(pg_temp.row_of(3), 'requires_action=false/1,pending=false/1,succeeded=false/1,failed=true/2,canceled=false/1',
  'succeeded moves only to failed');
select is(pg_temp.row_of(4) || ' ' || pg_temp.row_of(5),
  'requires_action=false/1,pending=false/1,succeeded=false/1,failed=false/1,canceled=false/1 '
    || 'requires_action=false/1,pending=false/1,succeeded=false/1,failed=false/1,canceled=false/1',
  'failed and canceled are terminal: every report appends nothing');
select is(
  (select count(*) from pg_temp.transitions t join public.refunds r on r.stripe_refund_id = 're_' || (66300 + 10 * t.from_i + t.to_i)
   where r.status::text <> case when split_part(t.second_r, ':', 1) = 'true' then t.to_s else t.from_s end
      or split_part(t.second_r, ':', 2) <> r.status::text),
  0::bigint, 'the projection is the last appended status, and a refused report returns the stored one');
select is(
  (select count(*) from public.refunds r join pg_temp.transitions t on r.stripe_refund_id = 're_' || (66300 + 10 * t.from_i + t.to_i)
   where r.status::text <> (select e.to_status::text from internal.refund_events e where e.refund_id = r.id
                            order by e.recorded_at desc limit 1)),
  0::bigint, 'every refund status equals the to_status of its last event');

-- The whole forward path, then a repeat of every step.
select pg_temp.op(66201);
select is(
  pg_temp.append(66201, 're_66201', 'requires_action') || ',' || pg_temp.append(66201, 're_66201', 'pending')
  || ',' || pg_temp.append(66201, 're_66201', 'succeeded') || ',' || pg_temp.append(66201, 're_66201', 'failed', null, 'lost_or_stolen_card'),
  'true:requires_action,true:pending,true:succeeded,true:failed', 'a refund walks requires_action, pending, succeeded, failed');
select is(
  pg_temp.append(66201, 're_66201', 'requires_action') || ',' || pg_temp.append(66201, 're_66201', 'pending')
  || ',' || pg_temp.append(66201, 're_66201', 'succeeded') || ',' || pg_temp.append(66201, 're_66201', 'failed'),
  'false:failed,false:failed,false:failed,false:failed', 'every repeated or backward report returns changed false');
select is(pg_temp.events('re_66201'), '->requires_action,requires_action>pending,pending>succeeded,succeeded>failed',
  'the history keeps one event per change and nothing for the repeats');
select is(
  (select string_agg(e.recorded_by || ':' || coalesce(e.failure_reason, '-') || ':' || coalesce(e.stripe_event_id, '-'), ',' order by e.recorded_at)
   from internal.refund_events e join public.refunds r on r.id = e.refund_id where r.stripe_refund_id = 're_66201'),
  'refund_append_event_test:-:-,refund_append_event_test:-:-,refund_append_event_test:-:-,refund_append_event_test:lost_or_stolen_card:-',
  'each event records the calling function, only the failed one a failure reason, and no event id without a webhook');
select is(
  (select row(r.stripe_payment_intent_id, r.amount_cents, r.purpose, r.shipment_id, r.cancellation_operation_id,
     r.dispute_id, r.status, r.failure_reason, r.status_updated_at is not null)::text
   from public.refunds r where r.stripe_refund_id = 're_66201'),
  row('pi_test_67201', 11000::bigint, 'cancellation'::public.refund_purpose, pg_temp.mu(66201), pg_temp.mu(66201),
    null::uuid, 'failed'::public.refund_status, 'lost_or_stolen_card', true)::text,
  'the refund row keeps its identity, owner and projected status');

-- Failure reasons: trimmed, only for failed.
select pg_temp.op(66202);
select pg_temp.op(66203);
select is(pg_temp.append(66202, 're_66202', 'canceled', null, 'expired_or_canceled_card')
  || ',' || pg_temp.append(66203, 're_66203', 'failed', null, '  lost_or_stolen_card '),
  'true:canceled,true:failed', 'a canceled and a failed refund are recorded');
select is(
  (select string_agg(r.stripe_refund_id || ':' || coalesce(r.failure_reason, '-') || ':' || coalesce(e.failure_reason, '-'), ',' order by r.stripe_refund_id)
   from public.refunds r join internal.refund_events e on e.refund_id = r.id
   where r.stripe_refund_id in ('re_66202', 're_66203')),
  're_66202:-:-,re_66203:lost_or_stolen_card:lost_or_stolen_card',
  'a canceled refund keeps no reason; a failed one keeps the trimmed reason on the row and the event');

-- 2. Stripe event ids ----------------------------------------------------------------
select pg_temp.op(66204);
select is(pg_temp.append(66204, 're_66204', 'pending', 'evt_66204_1', null, 11000, null, 'cancellation', '2026-11-01 10:00:00+00'),
  'true:pending', 'a report with a Stripe event id is recorded');
select is(
  (select e.stripe_event_id || '|' || e.stripe_created::text from internal.refund_events e
   join public.refunds r on r.id = e.refund_id where r.stripe_refund_id = 're_66204'),
  'evt_66204_1|2026-11-01 10:00:00+00', 'the event keeps the Stripe event id and its created time');
select is(pg_temp.append(66204, 're_66204', 'succeeded', 'evt_66204_1'), 'false:pending',
  'a repeated event id appends nothing, even with a status that would move the refund');
select is(pg_temp.events('re_66204'), '->pending', 'the repeated event left the history unchanged');
select is(pg_temp.append(66204, 're_66204', 'succeeded', 'evt_66204_2'), 'true:succeeded',
  'a new event id moves the refund');
select pg_temp.op(66205);
select throws_ok($$select pg_temp.append(66205, 're_66205', 'pending', 'evt_66204_2')$$, 'P0001', 'REFUND_EVENT_MISMATCH',
  'an event id already recorded for another refund is REFUND_EVENT_MISMATCH');
select is((select count(*) from public.refunds where stripe_refund_id = 're_66205'), 0::bigint,
  'the refused event stored no refund');

-- 3. Identity -------------------------------------------------------------------------
select pg_temp.op(66206);
select pg_temp.op(66207);
select pg_temp.append(66206, 're_66206', 'pending');
select throws_ok($$select pg_temp.append(66206, 're_66206', 'succeeded', null, null, 11001)$$, 'P0001',
  'REFUND_IDENTITY_MISMATCH', 'another amount for a known refund is REFUND_IDENTITY_MISMATCH');
select throws_ok($$select pg_temp.append(66206, 're_66206', 'succeeded', null, null, 11000, 'pi_other')$$, 'P0001',
  'REFUND_IDENTITY_MISMATCH', 'another payment intent for a known refund is REFUND_IDENTITY_MISMATCH');
select throws_ok($$select pg_temp.append(66207, 're_66206', 'succeeded', null, null, 11000, 'pi_test_67206')$$, 'P0001',
  'REFUND_IDENTITY_MISMATCH', 'a known refund reported for another operation is REFUND_IDENTITY_MISMATCH');
select pg_temp.money_dispute(66208, 66206);
select throws_ok(
  format($$select * from internal.fn_append_refund_event('re_66206', 'pi_test_67206', 11000, 'dispute', 'succeeded',
    'refund_append_event_test', %L, null, %L)$$, pg_temp.mu(66206), pg_temp.mu(66208)),
  'P0001', 'REFUND_IDENTITY_MISMATCH', 'a known refund reported with another purpose is REFUND_IDENTITY_MISMATCH');
select is(pg_temp.events('re_66206') || '|' || (select status::text from public.refunds where stripe_refund_id = 're_66206'),
  '->pending|pending', 'the refused reports appended nothing and kept the status');

-- The purpose names the operation's source.
select pg_temp.op(66209, 'admin_overdue_payout');
select throws_ok($$select pg_temp.append(66209, 're_66209', 'pending')$$, 'P0001', 'REFUND_PURPOSE_MISMATCH',
  'a cancellation refund on an overdue payout operation is REFUND_PURPOSE_MISMATCH');
select throws_ok($$select pg_temp.append(66207, 're_66207', 'pending', null, null, 11000, null, 'overdue_payout')$$, 'P0001',
  'REFUND_PURPOSE_MISMATCH', 'an overdue payout refund on a buyer operation is REFUND_PURPOSE_MISMATCH');
select is(pg_temp.append(66209, 're_66209', 'pending', null, null, 11000, null, 'overdue_payout'), 'true:pending',
  'an overdue payout refund on its operation is recorded');

-- Arguments.
select throws_ok($$select * from internal.fn_append_refund_event('re_x', 'pi_x', 11000, 'cancellation', null, 'test')$$,
  'P0001', 'INVALID_REFUND_STATUS', 'a NULL status is INVALID_REFUND_STATUS');
select throws_ok($$select * from internal.fn_append_refund_event('  ', 'pi_x', 11000, 'cancellation', 'pending', 'test')$$,
  'P0001', 'INVALID_REFUND_ID', 'a blank refund id is INVALID_REFUND_ID');
select throws_ok($$select * from internal.fn_append_refund_event('re_x', 'pi_x', 11000, 'cancellation', 'pending', ' ')$$,
  'P0001', 'INVALID_RECORDED_BY', 'a blank caller name is INVALID_RECORDED_BY');
select throws_ok($$select * from internal.fn_append_refund_event('re_x', 'pi_x', 11000, null, 'pending', 'test')$$,
  'P0001', 'INVALID_REFUND_PURPOSE', 'a NULL purpose is INVALID_REFUND_PURPOSE');
select throws_ok($$select * from internal.fn_append_refund_event('re_x', 'pi_x', 11000, 'cancellation', 'pending', 'test',
    p_stripe_event_id => '  ')$$,
  'P0001', 'INVALID_STRIPE_EVENT_ID', 'a blank Stripe event id is INVALID_STRIPE_EVENT_ID');
select throws_ok($$select pg_temp.append(66207, 're_66207', 'pending', null, null, 0, 'pi_test_67207')$$, '23514', null,
  'a refund of 0 cents is refused by the amount CHECK');

-- 4. One live refund per operation --------------------------------------------------------
select pg_temp.op(66210);
select pg_temp.append(66210, 're_66210_a', 'pending');
select throws_ok($$select pg_temp.append(66210, 're_66210_b', 'pending')$$, '23505', null,
  'a second refund of an operation with a live refund is refused');
select pg_temp.append(66210, 're_66210_a', 'failed');
select is(pg_temp.append(66210, 're_66210_b', 'pending'), 'true:pending',
  'after the first refund failed, a second refund of the operation is recorded');
select throws_ok($$select pg_temp.append(66210, 're_66210_c', 'requires_action')$$, '23505', null,
  'a third refund is refused while the second one is live');
select is(
  (select string_agg(stripe_refund_id || ':' || status::text || ':' || pg_temp.events(stripe_refund_id), ',' order by stripe_refund_id)
   from public.refunds where cancellation_operation_id = pg_temp.mu(66210)),
  're_66210_a:failed:->pending,pending>failed,re_66210_b:pending:->pending',
  'the failed refund keeps its history next to the live one');

select * from finish();
rollback;
