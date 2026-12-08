-- fn_record_shipment_cancellation_refund in its final form (#648, P22c): it records the refund
-- only in public.refunds and internal.refund_events, never in the refund_* columns of
-- shipment_cancellation_operations (P22d drops them), and decides REFUND_ID_MISMATCH,
-- REFUND_ID_ALREADY_LINKED and the transition from the operation's newest refund (by
-- recorded_seq) and its resolution from public.shipment_refund_resolutions. Every other report
-- goes through internal.fn_append_refund_event, so an event id of another refund is refused even
-- when the status changes nothing. Cases 2-9 and 11 make the two copies disagree, so only a
-- function that reads the records gets every answer right. No time is compared across copies
-- (#847).
-- Runs against the local database only: `supabase start`, then `bun run test:db`.
begin;
select plan(28);
\ir ../fixtures/money.psql

-- Users: 79300 seller, 79399 admin; case n is bought by n, order n + 100, shipment n + 200.
select pg_temp.money_user(79300);
select pg_temp.money_user(79399, 'admin');
select pg_temp.money_user(n) from generate_series(79301, 79314) n;
select pg_temp.money_shipment(n + 100, n + 200, 79300, n, 'paid') from generate_series(79301, 79314) n;
-- A started operation of 11000 cents with no refund and no resolution in either copy.
insert into public.shipment_cancellation_operations (shipment_id, order_id, source, actor_id, reason,
  claim_token, claim_expires_at, external_started_at, refund_request, cancellation_loss_cents)
select pg_temp.mu(n + 200), pg_temp.mu(n + 100), 'preparing_timeout', null, 'records test', gen_random_uuid(),
  now() + interval '15 minutes', now(), jsonb_build_object('payment_intent', 'pi_test_' || (n + 100), 'amount', 11000), 0
from generate_series(79301, 79314) n;

-- The old copy: the operation's refund columns.
create function pg_temp.old_refund(p_n integer, p_ref text, p_status text) returns void language sql as $$
  update public.shipment_cancellation_operations
    set refund_id = p_ref, refund_status = p_status, refund_status_updated_at = now()
  where shipment_id = pg_temp.mu(p_n + 200)
$$;
-- The records: a public.refunds row of the operation (recorded_seq follows the insert order).
create function pg_temp.new_refund(p_n integer, p_ref text, p_status public.refund_status) returns uuid
language sql as $$
  insert into public.refunds (stripe_refund_id, stripe_payment_intent_id, amount_cents, purpose, shipment_id,
    cancellation_operation_id, status, failure_reason, status_updated_at)
  values (p_ref, 'pi_test_' || (p_n + 100), 11000, 'cancellation', pg_temp.mu(p_n + 200), pg_temp.mu(p_n + 200),
    p_status, case when p_status = 'failed' then 'card_lost' end, now())
  returning id
$$;
-- The record RPC for case p_n; an error is returned as its message.
create function pg_temp.rec(p_n integer, p_ref text, p_status text, p_event text default null,
  p_reason text default null) returns text language plpgsql as $$
begin
  return public.fn_record_shipment_cancellation_refund(pg_temp.mu(p_n + 200), p_ref, 'pi_test_' || (p_n + 100),
    11000, p_status, p_reason, p_event)::text;
exception when others then return 'error: ' || sqlerrm;
end $$;
create function pg_temp.out(p_ref text, p_status text, p_reason text, p_changed boolean) returns text
language sql as $$
  select jsonb_build_object('refund_id', p_ref, 'refund_status', p_status, 'refund_failure_reason', p_reason,
    'changed', p_changed)::text
$$;
-- What a call may change: old columns refund_id|status|reason|time set, then the records
-- stripe id:status:reason in recorded_seq order, then the operation's event count.
create function pg_temp.state(p_n integer) returns text language sql as $$
  select (select coalesce(o.refund_id, '-') || '|' || coalesce(o.refund_status, '-') || '|'
      || coalesce(o.refund_failure_reason, '-') || '|' || (o.refund_status_updated_at is not null)
    from public.shipment_cancellation_operations o where o.shipment_id = pg_temp.mu(p_n + 200))
    || ' ' || coalesce((select string_agg(r.stripe_refund_id || ':' || r.status || ':' || coalesce(r.failure_reason, '-'),
      ',' order by r.recorded_seq) from public.refunds r where r.cancellation_operation_id = pg_temp.mu(p_n + 200)), '-')
    || ' ' || (select count(*) from internal.refund_events e join public.refunds r on r.id = e.refund_id
      where r.cancellation_operation_id = pg_temp.mu(p_n + 200))
$$;

select pg_temp.new_refund(79302, 're_79302', 'pending');                 -- refund only in the records
select pg_temp.old_refund(79303, 're_79303_old', 'pending');             -- refund only in the old columns
select pg_temp.new_refund(79305, 're_79305', 'pending');                 -- another operation's refund
select pg_temp.new_refund(79306, 're_79306', 'pending'); select pg_temp.old_refund(79306, 're_79306', 'succeeded');
select pg_temp.new_refund(79307, 're_79307', 'failed'); select pg_temp.old_refund(79307, 're_79307', 'pending');
-- 79308: resolved in the records after a failed refund; the old columns know neither.
insert into public.shipment_refund_resolutions (shipment_id, refund_id, reference, resolved_by)
values (pg_temp.mu(79508), pg_temp.new_refund(79308, 're_79308', 'failed'), 'spei-79308', pg_temp.mu(79399));
-- 79309: escalated and resolved without a refund only in the old columns; a pending refund recorded.
select pg_temp.new_refund(79309, 're_79309', 'pending');
update public.shipment_cancellation_operations
  set recovery_escalated_at = now(), recovery_escalation_reason = 'refund_not_found', refund_resolved_at = now(),
      refund_resolved_by = pg_temp.mu(79399), refund_resolution_reference = 'old-79309'
where shipment_id = pg_temp.mu(79509);
-- 79310: resolved without a refund only in the records.
insert into public.shipment_refund_resolutions (shipment_id, refund_id, reference, resolved_by)
values (pg_temp.mu(79510), null, 'spei-79310', pg_temp.mu(79399));
-- 79313: two refunds recorded; the failed one first, the pending one last.
select pg_temp.new_refund(79313, 're_79313_a', 'failed'); select pg_temp.new_refund(79313, 're_79313_b', 'pending');
select set_config('request.jwt.claims', '{"role": "service_role"}', true);

-- 1. The writer fills only the records.
select is(pg_temp.rec(79301, 're_79301', 'pending'), pg_temp.out('re_79301', 'pending', null, true),
  '1: a first report returns the recorded refund');
select is(pg_temp.state(79301), '-|-|-|false re_79301:pending:- 1',
  '1: the first report inserts the refund and its event and leaves the old columns empty');
select is(pg_temp.rec(79301, 're_79301', 'failed', 'evt_79301', ' card_declined '),
  pg_temp.out('re_79301', 'failed', 'card_declined', true), '1: a transition returns the new status and trimmed reason');
select is(pg_temp.state(79301), '-|-|-|false re_79301:failed:card_declined 2',
  '1: the transition appends one event and still leaves the old columns empty');

-- 2-3. REFUND_ID_MISMATCH follows the recorded refund.
select is(pg_temp.rec(79302, 're_79302_other', 'pending'), 'error: REFUND_ID_MISMATCH',
  '2: another refund id than the recorded one is REFUND_ID_MISMATCH');
select is(pg_temp.state(79302), '-|-|-|false re_79302:pending:- 0', '2: the refused call recorded nothing');
select is(pg_temp.rec(79303, 're_79303', 'pending'), pg_temp.out('re_79303', 'pending', null, true),
  '3: a refund only in the old columns does not make another refund id a mismatch');
select is(pg_temp.state(79303), 're_79303_old|pending|-|true re_79303:pending:- 1',
  '3: the call recorded the refund and left the old columns as they were');

-- 4. REFUND_ID_ALREADY_LINKED follows the records.
select is(pg_temp.rec(79304, 're_79305', 'pending'), 'error: REFUND_ID_ALREADY_LINKED',
  '4: a refund recorded for another operation is REFUND_ID_ALREADY_LINKED');
select is(pg_temp.state(79304) || ' ' || pg_temp.state(79305), '-|-|-|false - 0 -|-|-|false re_79305:pending:- 0',
  '4: the refused call recorded nothing on either operation');

-- 5-6. The transition starts from the recorded status.
select is(pg_temp.rec(79306, 're_79306', 'succeeded'), pg_temp.out('re_79306', 'succeeded', null, true),
  '5: a success after a recorded pending is a transition, whatever the old columns say');
select is(pg_temp.state(79306), 're_79306|succeeded|-|true re_79306:succeeded:- 1',
  '5: the transition appended one event and left the old columns as they were');
select is(pg_temp.rec(79307, 're_79307', 'succeeded'), pg_temp.out('re_79307', 'failed', 'card_lost', false),
  '6: a success after a recorded failure changes nothing and returns the recorded refund');
select is(pg_temp.state(79307), 're_79307|pending|-|true re_79307:failed:card_lost 0',
  '6: the backward report appended nothing');

-- 7-9. The resolution comes from public.shipment_refund_resolutions.
select is(pg_temp.rec(79308, 're_79308', 'failed', 'evt_79308'), pg_temp.out('re_79308', 'failed', 'card_lost', false),
  '7: a report on an operation resolved in the records returns the recorded refund, changed false');
select is(pg_temp.state(79308) || ' ' || (select count(*) from internal.refund_events where stripe_event_id = 'evt_79308'),
  '-|-|-|false re_79308:failed:card_lost 0 0', '7: the report on the resolved operation appended nothing');
select is(pg_temp.rec(79309, 're_79309', 'succeeded'), pg_temp.out('re_79309', 'succeeded', null, true),
  '8: a resolution only in the old columns does not stop a transition');
select is(pg_temp.rec(79310, 're_79310', 'succeeded', 'evt_79310'), pg_temp.out(null, null, null, false),
  '9: an operation resolved without a refund in the records returns no refund id (L33), changed false');
select is(pg_temp.state(79310) || ' ' || (select count(*) from internal.refund_events where stripe_event_id = 'evt_79310'),
  '-|-|-|false - 0 0', '9: the report on the operation resolved without a refund recorded nothing');

-- 10. Every report goes through the append, so a foreign event id is refused even without a change.
select pg_temp.rec(79311, 're_79311', 'pending', 'evt_79311');
select pg_temp.rec(79312, 're_79312', 'pending');
select is(pg_temp.rec(79312, 're_79312', 'pending', 'evt_79311'), 'error: REFUND_EVENT_MISMATCH',
  '10: an event id of another refund is REFUND_EVENT_MISMATCH even when the status repeats');
select is(pg_temp.state(79312), '-|-|-|false re_79312:pending:- 1', '10: the refused call appended nothing');

-- 11. The newest refund by recorded_seq decides.
select is(pg_temp.rec(79313, 're_79313_a', 'succeeded'), 'error: REFUND_ID_MISMATCH',
  '11: an older recorded refund is not the operation''s refund');
select is(pg_temp.rec(79313, 're_79313_b', 'succeeded'), pg_temp.out('re_79313_b', 'succeeded', null, true),
  '11: the refund recorded last takes the transition');
select is(pg_temp.state(79313), '-|-|-|false re_79313_a:failed:card_lost,re_79313_b:succeeded:- 1',
  '11: only the newest refund changed');

-- 12. A refund failed only in the records can be resolved: the refund_resolution_status CHECK is gone.
select is(pg_temp.rec(79314, 're_79314', 'failed', null, 'card_lost'),
  pg_temp.out('re_79314', 'failed', 'card_lost', true), '12: the writer records the failure');
select is(public.fn_resolve_shipment_cancellation_refund(pg_temp.mu(79514), pg_temp.mu(79399), 'spei-79314')->>'resolved',
  'true', '12: the operation with the failed refund resolves');
select is((select r.stripe_refund_id from public.shipment_refund_resolutions s join public.refunds r on r.id = s.refund_id
    where s.shipment_id = pg_temp.mu(79514)), 're_79314', '12: the resolution names the failed refund the writer recorded');
select is((select count(*) from pg_constraint
    where conname = 'shipment_cancellation_operations_refund_resolution_status'), 0::bigint,
  '12: the operation no longer has the refund_resolution_status CHECK');

select * from finish();
rollback;
