-- The payout pause at the step right before each Stripe create (#777,
-- odd/tasks/payout-emergency-pause.md S4, S8, L11). The Edge Functions read the
-- pause first, but a pause committed after that read must still stop the money,
-- so fn_claim_awaiting_balance_payout_run, fn_begin_payout_create_fence,
-- fn_begin_manual_payout_create_fence and fn_begin_shipment_transfer read
-- system_settings row 1 FOR SHARE (it waits for the setter's FOR UPDATE). While
-- paused, or with the row missing, the claim returns no run and each fence
-- raises PAYOUTS_PAUSED; nothing in the runs or their mappings changes.
-- Runs against the local database only: `supabase start`, then `bun run test:db`.
begin;
select plan(22);
\ir ../fixtures/money.psql

-- Runs p_setup and p_query inside a subtransaction that always rolls back and
-- returns p_query's value (or p_after's, when given, read after p_query). An
-- error other than the rollback marker propagates, so throws_ok works on it.
create function pg_temp.peek(p_setup text, p_query text, p_after text default null)
returns text language plpgsql as $$
declare
  v text;
begin
  begin
    execute p_setup;
    execute p_query into v;
    if p_after is not null then
      execute p_after into v;
    end if;
    raise exception 'peek_rollback';
  exception when raise_exception then
    if sqlerrm <> 'peek_rollback' then
      raise;
    end if;
  end;
  return v;
end $$;

-- Every payout run and mapping row, so a refused call can be shown to change nothing.
create function pg_temp.snap() returns text language sql as $$
  select coalesce((select string_agg(r::text, ';' order by r.id) from public.connect_payout_runs r), '')
    || '|' || coalesce((select string_agg(m::text, ';' order by m.id) from public.connect_payout_run_shipments m), '')
$$;

create function pg_temp.pause() returns void language sql as $$
  update public.system_settings
  set payouts_paused = true, payouts_paused_reason = 'claim gate test',
      payouts_paused_at = now(), payouts_paused_by = pg_temp.mu(3)
  where id = 1
$$;

-- Setup strings for pg_temp.peek.
create function pg_temp.unpaused() returns text language sql as $$
  select 'update public.system_settings set payouts_paused = false, payouts_paused_reason = null,
    payouts_paused_at = null, payouts_paused_by = null where id = 1'
$$;
create function pg_temp.missing() returns text language sql as $$
  select 'delete from public.system_settings where id = 1'
$$;

-- Lease timing (#777, CodeRabbit round 2): the lease starts and is checked on
-- the wall clock (clock_timestamp()), not at the transaction start (now()), so a
-- wait for the locks neither eats the requested lease nor keeps a lapsed one
-- alive. This file runs in one transaction, so clock_timestamp() is already
-- past now() here.
-- Unpauses and sets the run's lease to a moment between the transaction start
-- and the wall clock: alive for now(), lapsed for clock_timestamp().
create function pg_temp.unpause_and_lapse(p_run uuid) returns void language plpgsql as $$
begin
  update public.system_settings set payouts_paused = false, payouts_paused_reason = null,
    payouts_paused_at = null, payouts_paused_by = null where id = 1;
  update public.connect_payout_runs
  set payout_claim_expires_at = now() + (clock_timestamp() - now()) / 2
  where id = p_run;
end $$;

-- Claims with a one-second lease and reports the run and whether the lease
-- ends at least one second after the wall clock read right before the call.
create function pg_temp.claim_on_wall_clock() returns text language plpgsql as $$
declare
  v_before timestamptz := clock_timestamp();
  v_run uuid;
  v_expires timestamptz;
begin
  select run_id, claim_expires_at into v_run, v_expires
  from public.fn_claim_awaiting_balance_payout_run(1);
  return format('%s|%s', coalesce(v_run::text, '-'),
    coalesce((v_expires >= v_before + interval '1 second')::text, '-'));
end $$;

-- Seller 1 and seller 11 have Stripe accounts, 2 is the buyer, 3 the admin.
select pg_temp.money_user(1);
select pg_temp.money_user(2);
select pg_temp.money_user(3, 'admin');
select pg_temp.money_user(11);
update public.profiles_private set stripe_account_id = 'acct_gate_1' where id = pg_temp.mu(1);
update public.profiles_private set stripe_account_id = 'acct_gate_11', stripe_onboarding_status = 'complete'
where id = pg_temp.mu(11);
insert into internal.connect_account_actionability (stripe_account_id, is_actionable, stripe_created)
values ('acct_gate_11', true, now());

-- Run 10: awaiting balance, its shipment already transferred (the create claim).
select pg_temp.money_shipment(110, 101, 1, 2);
update public.shipments set stripe_transfer_id = 'tr_gate_101' where id = pg_temp.mu(101);
select pg_temp.money_payout_run(10, 1, 3, array[101], 'pending_reconciliation', 'awaiting_connected_balance');

-- Run 61: an accepted release with no executor claim (the manual fence).
select pg_temp.money_shipment(161, 161, 1, 2);
select pg_temp.money_payout_run(61, 1, 3, array[161], 'pending_reconciliation', 'release_accepted');

-- Run 901: a completed shipment ready for its transfer (the shipment transfer).
select pg_temp.money_shipment(211, 111, 11, 2);
update public.orders set stripe_charge_id = 'ch_gate_211', stripe_transfer_group = 'tg_gate_211'
where id = pg_temp.mu(211);
update public.shipments set status = 'completed', completed_at = now() - interval '8 days', shipping_cost_cents = 1000
where id = pg_temp.mu(111);
select pg_temp.money_payout_run(901, 11, 3, array[111], 'pending_reconciliation', 'release_accepted');
update public.connect_payout_run_shipments m set net_payout_cents = v.release_amount_cents
from public.admin_connect_payout_release_view v
where v.shipment_id = m.shipment_id and m.run_id = pg_temp.mu(901);
update public.connect_payout_runs r
set amount_cents = (select sum(net_payout_cents) from public.connect_payout_run_shipments where run_id = r.id)
where id = pg_temp.mu(901);

select set_config('request.jwt.claims', '{"role": "service_role"}', true);

-- One session cannot show a call waiting on the setter's lock, so this reads
-- the deployed definitions instead.
select is(
  (select array_agg(p.proname::text order by p.proname) from pg_proc p
   where p.pronamespace = 'public'::regnamespace
     and p.proname in ('fn_claim_awaiting_balance_payout_run', 'fn_begin_payout_create_fence',
       'fn_begin_manual_payout_create_fence', 'fn_begin_shipment_transfer')
     and pg_get_functiondef(p.oid) ~* 'payouts_paused\s+INTO\s+\w+\s+FROM\s+public\.system_settings\s+WHERE\s+id\s*=\s*1\s+FOR\s+SHARE'),
  array['fn_begin_manual_payout_create_fence', 'fn_begin_payout_create_fence',
    'fn_begin_shipment_transfer', 'fn_claim_awaiting_balance_payout_run'],
  'the claim and the three fences read the pause FOR SHARE, so they wait for a pause being written'
);

-- Create claim ---------------------------------------------------------------------
select is(pg_temp.peek('select 1', 'select run_id::text from public.fn_claim_awaiting_balance_payout_run(60)'),
  pg_temp.mu(10)::text, 'not paused: the claim returns the due run');

create table pg_temp.before as select pg_temp.snap() as v;
select pg_temp.pause();
select is((select count(*)::integer from public.fn_claim_awaiting_balance_payout_run(60)), 0,
  'paused: the claim returns no run');
select is(pg_temp.snap(), (select v from pg_temp.before), 'paused: the claim changes no run or mapping');

select is(pg_temp.peek(pg_temp.missing(),
    'select count(*)::text from public.fn_claim_awaiting_balance_payout_run(60)'),
  '0', 'missing settings row: the claim returns no run');
select is(pg_temp.peek(pg_temp.missing(),
    'select count(*)::text from public.fn_claim_awaiting_balance_payout_run(60)', 'select pg_temp.snap()'),
  (select v from pg_temp.before), 'missing settings row: the claim changes no run or mapping');

-- Worker create fence (run 10, claimed while not paused) ---------------------------
update public.system_settings set payouts_paused = false, payouts_paused_reason = null,
  payouts_paused_at = null, payouts_paused_by = null where id = 1;
select is((select run_id from public.fn_claim_awaiting_balance_payout_run(60)), pg_temp.mu(10),
  'not paused: a worker claims run 10');
drop table pg_temp.before;
create table pg_temp.before as select pg_temp.snap() as v;
select pg_temp.pause();

select throws_ok(
  format('select public.fn_begin_payout_create_fence(id, payout_claim_token, release_stage_version)
    from public.connect_payout_runs where id = %L', pg_temp.mu(10)),
  'P0001', 'PAYOUTS_PAUSED', 'paused: the worker fence raises PAYOUTS_PAUSED');
select is(pg_temp.snap(), (select v from pg_temp.before), 'paused: the worker fence changes no run or mapping');
select throws_ok(
  format('select pg_temp.peek(%L, %L)', pg_temp.missing(),
    format('select public.fn_begin_payout_create_fence(id, payout_claim_token, release_stage_version)::text
      from public.connect_payout_runs where id = %L', pg_temp.mu(10))),
  'P0001', 'PAYOUTS_PAUSED', 'missing settings row: the worker fence raises PAYOUTS_PAUSED');
select is(
  pg_temp.peek(pg_temp.unpaused(),
    format('select public.fn_begin_payout_create_fence(id, payout_claim_token, release_stage_version)::text
      from public.connect_payout_runs where id = %L', pg_temp.mu(10)),
    format('select release_stage from public.connect_payout_runs where id = %L', pg_temp.mu(10))),
  'payout_create_in_progress', 'not paused: the worker fence opens');

-- Manual create fence (run 61) ------------------------------------------------------
select throws_ok(format('select public.fn_begin_manual_payout_create_fence(%L)', pg_temp.mu(61)),
  'P0001', 'PAYOUTS_PAUSED', 'paused: the manual fence raises PAYOUTS_PAUSED');
select is(pg_temp.snap(), (select v from pg_temp.before), 'paused: the manual fence changes no run or mapping');
select throws_ok(
  format('select pg_temp.peek(%L, %L)', pg_temp.missing(),
    format('select public.fn_begin_manual_payout_create_fence(%L)::text', pg_temp.mu(61))),
  'P0001', 'PAYOUTS_PAUSED', 'missing settings row: the manual fence raises PAYOUTS_PAUSED');
select is(
  pg_temp.peek(pg_temp.unpaused(),
    format('select public.fn_begin_manual_payout_create_fence(%L)::text', pg_temp.mu(61)),
    format('select release_stage from public.connect_payout_runs where id = %L', pg_temp.mu(61))),
  'payout_create_in_progress', 'not paused: the manual fence opens');

-- Shipment transfer (run 901) -------------------------------------------------------
select throws_ok(
  format('select public.fn_begin_shipment_transfer(%L, %L, release_stage_version)
    from public.connect_payout_runs where id = %L', pg_temp.mu(901), pg_temp.mu(111), pg_temp.mu(901)),
  'P0001', 'PAYOUTS_PAUSED', 'paused: the shipment transfer raises PAYOUTS_PAUSED');
select is(pg_temp.snap(), (select v from pg_temp.before),
  'paused: the shipment transfer changes no run or mapping (no transfer_started_at)');
select throws_ok(
  format('select pg_temp.peek(%L, %L)', pg_temp.missing(),
    format('select public.fn_begin_shipment_transfer(%L, %L, release_stage_version)::text
      from public.connect_payout_runs where id = %L', pg_temp.mu(901), pg_temp.mu(111), pg_temp.mu(901))),
  'P0001', 'PAYOUTS_PAUSED', 'missing settings row: the shipment transfer raises PAYOUTS_PAUSED');
select is(
  pg_temp.peek(pg_temp.unpaused(),
    format('select public.fn_begin_shipment_transfer(%L, %L, release_stage_version)::text
      from public.connect_payout_runs where id = %L', pg_temp.mu(901), pg_temp.mu(111), pg_temp.mu(901)),
    format('select (transfer_started_at is not null)::text from public.connect_payout_run_shipments
      where run_id = %L', pg_temp.mu(901))),
  'true', 'not paused: the shipment transfer starts');

-- Lease timing (run 10, claimed above) ----------------------------------------------
select ok(
  (select pg_get_functiondef(p.oid) ~ 'SKIP LOCKED.*v_lease := clock_timestamp\(\) \+ make_interval.*UPDATE public\.connect_payout_runs'
      and pg_get_functiondef(p.oid) !~ 'now\(\) \+ make_interval'
   from pg_proc p
   where p.oid = 'public.fn_claim_awaiting_balance_payout_run(integer)'::regprocedure),
  'the claim computes its lease from the wall clock after locking the run, right before the claim update');
select is(
  pg_temp.peek(format('select pg_temp.unpause_and_lapse(%L)', pg_temp.mu(10)),
    'select pg_temp.claim_on_wall_clock()'),
  pg_temp.mu(10)::text || '|true',
  'a lease lapsed on the wall clock is claimable, and the new lease runs its full length from the claim');
select throws_ok(
  format('select pg_temp.peek(%L, %L)',
    format('select pg_temp.unpause_and_lapse(%L)', pg_temp.mu(10)),
    format('select public.fn_begin_payout_create_fence(id, payout_claim_token, release_stage_version)::text
      from public.connect_payout_runs where id = %L', pg_temp.mu(10))),
  'P0001', 'CLAIM_LEASE_EXPIRED', 'the worker fence refuses a lease lapsed on the wall clock');

select * from finish();
rollback;
