-- disputes.admin_notes stays internal (odd/tasks/dispute-admin-notes.md, S1, S2,
-- S5). The buyer and the seller of a dispute read every other column of their
-- own dispute but get a permission error on admin_notes; an admin gets the same
-- error on a direct read and reads the notes only through
-- fn_get_dispute_admin_notes, which refuses non-admins, suspended and banned
-- admins, and anon.
-- Runs against the local database only: `supabase start`, then `bun run test:db`.
begin;
select plan(18);

\ir ../fixtures/money.psql

-- Users: 9501 buyer, 9502 seller, 9503 admin, 9504 suspended admin, 9505 banned
-- admin, 9506 other buyer, 9507 other seller.
select pg_temp.money_user(9501);
select pg_temp.money_user(9502);
select pg_temp.money_user(9503, 'admin');
select pg_temp.money_user(9504, 'admin');
select pg_temp.money_user(9505, 'admin');
select pg_temp.money_user(9506);
select pg_temp.money_user(9507);
update public.profiles_private set status = 'suspended' where id = pg_temp.mu(9504);
update public.profiles_private set status = 'banned' where id = pg_temp.mu(9505);

-- Dispute 9701 (buyer 9501, seller 9502) has notes; dispute 9702 (buyer 9506,
-- seller 9507) has none.
select pg_temp.money_shipment(9601, 9611, 9502, 9501);
select pg_temp.money_shipment(9602, 9612, 9507, 9506);
select pg_temp.money_dispute(9701, 9611);
select pg_temp.money_dispute(9702, 9612);
update public.disputes set admin_notes = 'internal note' where id = pg_temp.mu(9701);

create function pg_temp.as_user(p_n integer) returns void language sql as $$
  select set_config('request.jwt.claims',
    format('{"sub": "%s", "role": "authenticated"}', pg_temp.mu(p_n)), true)
$$;

-- Every disputes column except admin_notes, read for the test's two disputes.
create function pg_temp.readable_ids() returns setof uuid language sql as $$
  select id from (
    select id, order_id, buyer_id, seller_id, reason, description, buyer_evidence,
      seller_evidence, status, resolution_type, created_at, updated_at, locked_by,
      locked_at, resolved_by, return_label_url, return_tracking_number,
      return_delivered_at, return_payout_id, return_payout_status,
      return_last_tracked_at, shipment_id
    from public.disputes
    where id in (pg_temp.mu(9701), pg_temp.mu(9702))
  ) d
$$;

-- Catalog ------------------------------------------------------------------------
-- The column list above is hard-coded; this reads the live columns, so a column
-- added later without its grant (or admin_notes regaining one) fails here.
select ok(
  exists(select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'disputes'
      and column_name = 'admin_notes'),
  'the catalog lists disputes.admin_notes, so the next check is not vacuous');
select is_empty(
  $$select column_name::text from information_schema.columns
    where table_schema = 'public' and table_name = 'disputes'
      and has_column_privilege('authenticated', 'public.disputes', column_name, 'SELECT')
        is distinct from (column_name <> 'admin_notes')$$,
  'authenticated can SELECT every disputes column in the catalog except admin_notes');

-- The notes the RPC returns, '<null>' for none, or the error's SQLSTATE.
create function pg_temp.notes_of(p_n integer) returns text language plpgsql as $$
declare
  v_notes text;
begin
  execute 'select public.fn_get_dispute_admin_notes($1)' into v_notes using pg_temp.mu(p_n);
  return coalesce(v_notes, '<null>');
exception when others then
  return 'ERROR ' || sqlstate;
end $$;

-- Buyer ----------------------------------------------------------------------------
select pg_temp.as_user(9501);
set local role authenticated;
select throws_ok(
  format($$select admin_notes from public.disputes where id = %L$$, pg_temp.mu(9701)),
  '42501', null, 'the buyer cannot select admin_notes');
select throws_ok(
  format($$select * from public.disputes where id = %L$$, pg_temp.mu(9701)),
  '42501', null, 'the buyer cannot select every column with *');
select results_eq(
  'select pg_temp.readable_ids()',
  format($$values (%L::uuid)$$, pg_temp.mu(9701)),
  'the buyer reads every other column, of their own dispute only');
select throws_ok(
  format($$select public.fn_get_dispute_admin_notes(%L)$$, pg_temp.mu(9701)),
  '42501', 'UNAUTHORIZED_ADMIN_ONLY', 'the buyer cannot read the notes through the RPC');
reset role;

-- Seller ---------------------------------------------------------------------------
select pg_temp.as_user(9502);
set local role authenticated;
select throws_ok(
  format($$select admin_notes from public.disputes where id = %L$$, pg_temp.mu(9701)),
  '42501', null, 'the seller cannot select admin_notes');
select results_eq(
  'select pg_temp.readable_ids()',
  format($$values (%L::uuid)$$, pg_temp.mu(9701)),
  'the seller reads every other column, of their own dispute only');
select throws_ok(
  format($$select public.fn_get_dispute_admin_notes(%L)$$, pg_temp.mu(9701)),
  '42501', 'UNAUTHORIZED_ADMIN_ONLY', 'the seller cannot read the notes through the RPC');
reset role;

-- Active admin ---------------------------------------------------------------------
select pg_temp.as_user(9503);
set local role authenticated;
select throws_ok(
  format($$select admin_notes from public.disputes where id = %L$$, pg_temp.mu(9701)),
  '42501', null, 'an admin cannot select admin_notes directly either');
select results_eq(
  'select pg_temp.readable_ids() order by 1',
  format($$values (%L::uuid), (%L::uuid)$$, pg_temp.mu(9701), pg_temp.mu(9702)),
  'an admin reads every other column of every dispute');
select is(pg_temp.notes_of(9701), 'internal note',
  'an admin reads the notes through the RPC');
select is(pg_temp.notes_of(9702), '<null>',
  'the RPC returns NULL for a dispute without notes');
select throws_ok(
  format($$select public.fn_get_dispute_admin_notes(%L)$$, pg_temp.mu(9799)),
  'P0002', 'DISPUTE_NOT_FOUND', 'the RPC refuses a dispute that does not exist');
reset role;

-- Suspended and banned admins ------------------------------------------------------
select pg_temp.as_user(9504);
set local role authenticated;
select throws_ok(
  format($$select public.fn_get_dispute_admin_notes(%L)$$, pg_temp.mu(9701)),
  '42501', 'UNAUTHORIZED_ADMIN_ONLY', 'a suspended admin cannot read the notes');
reset role;
select pg_temp.as_user(9505);
set local role authenticated;
select throws_ok(
  format($$select public.fn_get_dispute_admin_notes(%L)$$, pg_temp.mu(9701)),
  '42501', 'UNAUTHORIZED_ADMIN_ONLY', 'a banned admin cannot read the notes');
reset role;

-- Anon -----------------------------------------------------------------------------
select ok(
  coalesce(
    not has_function_privilege('anon',
      to_regprocedure('public.fn_get_dispute_admin_notes(uuid)'), 'EXECUTE'),
    false),
  'anon has no EXECUTE on fn_get_dispute_admin_notes');
select set_config('request.jwt.claims', '{"role": "anon"}', true);
set local role anon;
select throws_ok(
  format($$select public.fn_get_dispute_admin_notes(%L)$$, pg_temp.mu(9701)),
  '42501', null, 'anon cannot call the RPC');
reset role;

select * from finish();
rollback;
