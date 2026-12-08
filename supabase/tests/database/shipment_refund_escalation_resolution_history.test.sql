-- Escalation and resolution history (#648, P10): fn_escalate_shipment_cancellation and
-- fn_resolve_shipment_cancellation_refund keep writing the escalation and resolution
-- columns of shipment_cancellation_operations and also write
-- public.shipment_refund_escalations and public.shipment_refund_resolutions, with the
-- same values and times. A resolution stores the operation's newest refund in
-- public.refunds, or none for an escalated operation without one. A repeated or refused
-- call writes nothing (docs/specs/money-core.md, "Escalation and manual repayment").
-- Runs against the local database only: `supabase start`, then `bun run test:db`.
begin;
select plan(37);
\ir ../fixtures/money.psql

-- Users: 70001 seller, 70002 buyer, 70003 and 70004 admins.
select pg_temp.money_user(70001);
select pg_temp.money_user(70002);
select pg_temp.money_user(70003, 'admin');
select pg_temp.money_user(70004, 'admin');

-- Claims shipment p_n for the buyer and, unless p_start is false, starts its refund of 11000 cents.
create function pg_temp.start_cancel(p_n integer, p_start boolean default true) returns void language plpgsql as $$
declare
  v_ship public.shipments%rowtype;
  v_buyer uuid;
  v_claim jsonb;
begin
  select * into v_ship from public.shipments where id = pg_temp.mu(p_n);
  select buyer_id into v_buyer from public.orders where id = v_ship.order_id;
  v_claim := public.fn_claim_shipment_cancellation(v_ship.id, v_ship.order_id, v_buyer, 'buyer', 'Changed my mind');
  if p_start then
    perform public.fn_start_shipment_cancellation_refund(v_ship.id, (v_claim->>'claim_token')::uuid,
      jsonb_build_object('payment_intent', v_ship.stripe_payment_intent_id, 'amount', 11000,
        'reason', 'requested_by_customer',
        'metadata', jsonb_build_object('shipment_id', v_ship.id::text, 'order_id', v_ship.order_id::text,
          'caller_role', 'buyer', 'reason', 'Changed my mind', 'seguro_share_cents', 500)),
      0);
  end if;
end $$;

create function pg_temp.rec(p_n integer, p_refund text, p_status text) returns jsonb language sql as $$
  select public.fn_record_shipment_cancellation_refund(pg_temp.mu(p_n), p_refund,
    (select stripe_payment_intent_id from public.shipments where id = pg_temp.mu(p_n)), 11000, p_status,
    case when p_status = 'failed' then 'card_declined' end)
$$;
create function pg_temp.escalate(p_n integer, p_reason text) returns jsonb language sql as $$
  select public.fn_escalate_shipment_cancellation(pg_temp.mu(p_n), p_reason)
$$;
create function pg_temp.resolve(p_n integer, p_admin integer, p_reference text) returns jsonb language sql as $$
  select public.fn_resolve_shipment_cancellation_refund(pg_temp.mu(p_n), pg_temp.mu(p_admin), p_reference)
$$;

-- The operation's escalation columns and its escalation row: reason|time, or '-'.
create function pg_temp.old_escalation(p_n integer) returns text language sql as $$
  select coalesce(o.recovery_escalation_reason || '|' || o.recovery_escalated_at::text, '-')
  from public.shipment_cancellation_operations o where o.shipment_id = pg_temp.mu(p_n)
$$;
create function pg_temp.new_escalation(p_n integer) returns text language sql as $$
  select coalesce((select e.reason || '|' || e.escalated_at::text
    from public.shipment_refund_escalations e where e.shipment_id = pg_temp.mu(p_n)), '-')
$$;
-- The operation's resolution columns and its resolution row: reference|admin|time, or '-'.
create function pg_temp.old_resolution(p_n integer) returns text language sql as $$
  select coalesce(o.refund_resolution_reference || '|' || o.refund_resolved_by::text || '|'
    || o.refund_resolved_at::text, '-')
  from public.shipment_cancellation_operations o where o.shipment_id = pg_temp.mu(p_n)
$$;
create function pg_temp.new_resolution(p_n integer) returns text language sql as $$
  select coalesce((select x.reference || '|' || x.resolved_by::text || '|' || x.resolved_at::text
    from public.shipment_refund_resolutions x where x.shipment_id = pg_temp.mu(p_n)), '-')
$$;
-- The Stripe refund the resolution row points at, 'none' when it has no refund, '-' without a row.
create function pg_temp.resolution_refund(p_n integer) returns text language sql as $$
  select coalesce((select coalesce(r.stripe_refund_id, 'none')
    from public.shipment_refund_resolutions x left join public.refunds r on r.id = x.refund_id
    where x.shipment_id = pg_temp.mu(p_n)), '-')
$$;
-- Everything the two RPCs write for shipment p_n, to prove a call changed nothing.
create function pg_temp.state(p_n integer) returns text language sql as $$
  select pg_temp.old_escalation(p_n) || ' ' || pg_temp.new_escalation(p_n) || ' '
    || pg_temp.old_resolution(p_n) || ' ' || pg_temp.new_resolution(p_n) || ' '
    || pg_temp.resolution_refund(p_n) || ' '
    || (select s.status::text from public.shipments s where s.id = pg_temp.mu(p_n))
$$;
create function pg_temp.totals() returns text language sql as $$
  select (select count(*) from public.shipment_refund_escalations) || ':'
    || (select count(*) from public.shipment_refund_resolutions) || ':'
    || (select count(*) from public.admin_audit_logs where action_type = 'SHIPMENT_REFUND_RESOLVED')
$$;

-- 70101 escalated, then resolved without a refund; 70102 started, refused escalations;
-- 70103 a failed refund resolved; 70104 escalated, then its refund failed and is resolved;
-- 70105 a pending refund the admin cannot resolve; 70106 two refunds, the newest resolved;
-- 70107 claimed only.
select pg_temp.money_shipment(70200 + n, 70100 + n, 70001, 70002, 'paid') from generate_series(1, 7) n;
select set_config('request.jwt.claims', '{"role": "service_role"}', true);
select pg_temp.start_cancel(70100 + n) from generate_series(1, 6) n;
select pg_temp.start_cancel(70107, false);

-- 1. Unchanged contract and lock order ------------------------------------------------
select is(
  (select string_agg(p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ') ' || pg_get_function_result(p.oid),
     ' / ' order by p.proname)
   from pg_proc p where p.pronamespace = 'public'::regnamespace
     and p.proname in ('fn_escalate_shipment_cancellation', 'fn_resolve_shipment_cancellation_refund')),
  'fn_escalate_shipment_cancellation(p_shipment_id uuid, p_reason text) jsonb / '
    || 'fn_resolve_shipment_cancellation_refund(p_shipment_id uuid, p_admin_id uuid, p_reference text) jsonb',
  'both RPCs keep one signature and RETURNS jsonb');
-- The shipment, then the operation, both FOR UPDATE, before the new row is written.
select ok(
  (select strpos(d, 'FROM public.shipments WHERE id = p_shipment_id FOR UPDATE') > 0
     and strpos(d, 'FROM public.shipments WHERE id = p_shipment_id FOR UPDATE')
       < strpos(d, 'WHERE shipment_id = p_shipment_id FOR UPDATE')
     and strpos(d, 'WHERE shipment_id = p_shipment_id FOR UPDATE')
       < strpos(d, 'INSERT INTO public.shipment_refund_escalations')
   from pg_get_functiondef('public.fn_escalate_shipment_cancellation(uuid, text)'::regprocedure) d),
  'escalate: locks the shipment, then the operation, then writes the escalation row');
select ok(
  (select strpos(d, 'FROM public.shipments WHERE id = p_shipment_id FOR UPDATE') > 0
     and strpos(d, 'FROM public.shipments WHERE id = p_shipment_id FOR UPDATE')
       < strpos(d, 'WHERE shipment_id = p_shipment_id FOR UPDATE')
     and strpos(d, 'WHERE shipment_id = p_shipment_id FOR UPDATE') < strpos(d, 'FROM public.refunds')
     and strpos(d, 'FROM public.refunds') < strpos(d, 'INSERT INTO public.shipment_refund_resolutions')
   from pg_get_functiondef('public.fn_resolve_shipment_cancellation_refund(uuid, uuid, text)'::regprocedure) d),
  'resolve: locks the shipment, then the operation, then reads the refund and writes the resolution row');

-- 2. Escalation writes both copies once ------------------------------------------------
select is(pg_temp.escalate(70101, 'refund_not_found'), '{"escalated": true}'::jsonb,
  'escalate: a first escalation returns escalated true');
select ok(pg_temp.old_escalation(70101) like 'refund_not_found|%', 'escalate: the operation keeps its escalation columns');
select is(pg_temp.new_escalation(70101), pg_temp.old_escalation(70101),
  'escalate: the escalation row has the same reason and time as the operation columns');

create table pg_temp.before (n integer primary key, v text);
insert into pg_temp.before values (70101, pg_temp.state(70101));
create table pg_temp.totals_before as select pg_temp.totals() as v;
select is(pg_temp.escalate(70101, 'refund_ambiguous'), '{"escalated": false}'::jsonb,
  'escalate: a repeat returns escalated false');
select is(pg_temp.state(70101) || ' ' || pg_temp.totals(),
  (select v from pg_temp.before where n = 70101) || ' ' || (select v from pg_temp.totals_before),
  'escalate: a repeat keeps the first reason and time in both copies and adds no row');

-- 3. Refused escalations write nothing -----------------------------------------------
select throws_ok($$select pg_temp.escalate(70102, 'refund_lost')$$, 'P0001', 'INVALID_ESCALATION_REASON',
  'escalate: an unknown reason is refused');
select throws_ok($$select pg_temp.escalate(70102, null)$$, 'P0001', 'INVALID_ESCALATION_REASON',
  'escalate: a missing reason is refused');
select throws_ok($$select pg_temp.escalate(70107, 'refund_not_found')$$, 'P0001', 'CANCELLATION_NOT_STARTED',
  'escalate: a claimed-only operation is refused');
select throws_ok($$select public.fn_escalate_shipment_cancellation(gen_random_uuid(), 'refund_not_found')$$, 'P0001',
  'SHIPMENT_NOT_FOUND', 'escalate: an unknown shipment is refused');
select set_config('request.jwt.claims', '{"role": "authenticated"}', true);
select throws_ok($$select pg_temp.escalate(70102, 'refund_not_found')$$, 'P0001', 'UNAUTHORIZED',
  'escalate: a caller without the service_role claim is refused');
select set_config('request.jwt.claims', '{"role": "service_role"}', true);
select is(pg_temp.state(70102) || ' ' || pg_temp.state(70107) || ' ' || pg_temp.totals(),
  '- - - - - paid - - - - - paid ' || (select v from pg_temp.totals_before),
  'escalate: the refused calls wrote neither copy');

-- 4. Resolving an escalated operation without a refund -------------------------------
create table pg_temp.escalation_before as select pg_temp.new_escalation(70101) as v;
select is(pg_temp.resolve(70101, 70003, '  SPEI-70101 '),
  '{"resolved": true, "shipment_cancelled": true, "amount_owed_cents": 11000, "reference": "SPEI-70101"}'::jsonb,
  'resolve: an escalated operation without a refund is resolved and its cancellation completed');
select ok(pg_temp.old_resolution(70101) like 'SPEI-70101|' || pg_temp.mu(70003) || '|%',
  'resolve: the operation keeps its resolution columns');
select is(pg_temp.new_resolution(70101), pg_temp.old_resolution(70101),
  'resolve: the resolution row has the same reference, admin and time as the operation columns');
select is(pg_temp.resolution_refund(70101), 'none', 'resolve: without a recorded refund the resolution has no refund');
select is(pg_temp.new_escalation(70101) || ' ' || pg_temp.old_escalation(70101),
  (select v || ' ' || v from pg_temp.escalation_before),
  'resolve: the escalation row stays as history');

update pg_temp.before set v = pg_temp.state(70101) where n = 70101;
delete from pg_temp.totals_before;
insert into pg_temp.totals_before select pg_temp.totals();
select is(pg_temp.resolve(70101, 70004, 'SPEI-OTHER'),
  '{"resolved": false, "shipment_cancelled": false, "amount_owed_cents": 11000, "reference": "SPEI-70101"}'::jsonb,
  'resolve: a repeat returns the first reference');
select is(pg_temp.state(70101) || ' ' || pg_temp.totals(),
  (select v from pg_temp.before where n = 70101) || ' ' || (select v from pg_temp.totals_before),
  'resolve: a repeat keeps the first admin, reference and time in both copies and adds no row or audit');

-- 5. Resolving a failed refund stores the refund ------------------------------------
select pg_temp.rec(70103, 're_70103', 'pending');
select pg_temp.rec(70103, 're_70103', 'failed');
select is(pg_temp.resolve(70103, 70003, 'SPEI-70103')->>'resolved', 'true', 'resolve: a failed refund is resolved');
select is(pg_temp.new_resolution(70103), pg_temp.old_resolution(70103),
  'resolve: both copies of the failed refund''s resolution agree');
select is(pg_temp.resolution_refund(70103), 're_70103', 'resolve: the resolution stores the operation''s refund');

select pg_temp.escalate(70104, 'refund_ambiguous');
select pg_temp.rec(70104, 're_70104', 'canceled');
select is(pg_temp.resolve(70104, 70003, 'SPEI-70104')->>'resolved', 'true',
  'resolve: an escalated operation whose refund was canceled is resolved');
select is(pg_temp.new_resolution(70104) || ' ' || pg_temp.resolution_refund(70104),
  pg_temp.old_resolution(70104) || ' re_70104', 'resolve: both copies agree and the resolution stores the refund');
select is(pg_temp.new_escalation(70104), pg_temp.old_escalation(70104),
  'resolve: the escalation row and columns still agree after the resolution');
select is((select details->>'escalation_reason' from public.admin_audit_logs
    where target_id = pg_temp.mu(70104) and action_type = 'SHIPMENT_REFUND_RESOLVED'),
  'refund_ambiguous', 'resolve: the audit row still names the escalation reason');

-- 6. The newest refund ------------------------------------------------------------------
-- Two failed refunds of the same operation, written as the owner: the earlier one an hour
-- before. The writer takes one refund per operation, so both are inserted here.
insert into public.refunds (stripe_refund_id, stripe_payment_intent_id, amount_cents, purpose, shipment_id,
  cancellation_operation_id, status, failure_reason, status_updated_at, created_at)
values ('re_70106_old', 'pi_test_70206', 11000, 'cancellation', pg_temp.mu(70106), pg_temp.mu(70106),
  'failed', 'card_declined', now() - interval '1 hour', now() - interval '1 hour');
insert into public.refunds (stripe_refund_id, stripe_payment_intent_id, amount_cents, purpose, shipment_id,
  cancellation_operation_id, status, failure_reason, status_updated_at)
values ('re_70106', 'pi_test_70206', 11000, 'cancellation', pg_temp.mu(70106), pg_temp.mu(70106),
  'failed', null, now());
select is(pg_temp.resolve(70106, 70003, 'SPEI-70106')->>'resolved', 'true', 'resolve: an operation with two refunds is resolved');
select is(pg_temp.resolution_refund(70106), 're_70106', 'resolve: the resolution stores the operation''s newest refund');

-- 7. Refused resolutions write nothing ---------------------------------------------
select pg_temp.rec(70105, 're_70105', 'pending');
insert into pg_temp.before values (70105, pg_temp.state(70105));
delete from pg_temp.totals_before;
insert into pg_temp.totals_before select pg_temp.totals();
select throws_ok($$select pg_temp.resolve(70105, 70003, 'SPEI-70105')$$, 'P0001', 'REFUND_NOT_RESOLVABLE',
  'resolve: a pending refund is refused');
select throws_ok($$select pg_temp.resolve(70105, 70003, '   ')$$, 'P0001', 'INVALID_RESOLUTION_REFERENCE',
  'resolve: a blank reference is refused');
select throws_ok($$select pg_temp.resolve(70105, 70002, 'SPEI-70105')$$, 'P0001', 'ADMIN_REQUIRED',
  'resolve: a non-admin is refused');
select throws_ok($$select pg_temp.resolve(70107, 70003, 'SPEI-70107')$$, 'P0001', 'REFUND_NOT_RESOLVABLE',
  'resolve: a claimed-only operation is refused');
select is(pg_temp.state(70105) || ' ' || pg_temp.state(70107) || ' ' || pg_temp.totals(),
  (select v from pg_temp.before where n = 70105) || ' - - - - - paid ' || (select v from pg_temp.totals_before),
  'resolve: the refused calls wrote neither copy and no audit');

-- 8. No escalation once a refund is recorded ------------------------------------------
-- A recovery caller can read an operation without a refund, then escalate after a webhook
-- recorded one. The design keeps no escalation row once the refund is recorded
-- (docs/specs/money-core.md, the walkthrough's step 3), and escalated: false sends no alert.
select is(pg_temp.escalate(70105, 'refund_not_found')->>'escalated' || ' ' || pg_temp.old_escalation(70105)
    || ' ' || pg_temp.new_escalation(70105),
  'false - -', 'escalate: an operation with a recorded refund is not escalated');
select is(pg_temp.escalate(70103, 'refund_ambiguous')->>'escalated' || ' ' || pg_temp.old_escalation(70103)
    || ' ' || pg_temp.new_escalation(70103),
  'false - -', 'escalate: a resolved operation is not escalated');

select * from finish();
rollback;
