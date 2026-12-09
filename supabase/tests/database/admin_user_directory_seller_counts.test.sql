-- admin_user_directory_view seller counts (#870, S11): the Usuarios list sorts
-- "Más ventas" by sold_count and ranks each card from sold_count,
-- verified_count and processed_count. An active admin gets the counts of
-- seller_trust_stats, and 0 for a user without listings. Everyone else gets
-- null: seller_trust_stats returns no rows to a non-admin, and the view does
-- not turn that into 0, so a non-admin cannot tell a seller from a non-seller.
-- Runs against the local database only: `supabase start`, then `bun run test:db`.
begin;
select plan(11);

\ir ../fixtures/money.psql

-- Users: 8901 active admin, 8902 seller with one sale, 8903 seller with three
-- sales, 8904 non-admin without listings, 8905 user without listings,
-- 8906 suspended admin.
select pg_temp.money_user(8901, 'admin');
select pg_temp.money_user(8902);
select pg_temp.money_user(8903);
select pg_temp.money_user(8904);
select pg_temp.money_user(8905);
select pg_temp.money_user(8906, 'admin');
update public.profiles_private set status = 'suspended' where id = pg_temp.mu(8906);

-- 8902: pending, two verified, rejected and sold. 8903: three sold.
select pg_temp.money_product(9901, 8902);
select pg_temp.money_product(9902, 8902);
select pg_temp.money_product(9903, 8902);
select pg_temp.money_product(9904, 8902);
select pg_temp.money_product(9905, 8902);
update public.products set status = 'pending_verification' where id = pg_temp.mu(9901);
update public.products set status = 'verified' where id in (pg_temp.mu(9902), pg_temp.mu(9903));
update public.products set status = 'rejected' where id = pg_temp.mu(9904);
select pg_temp.money_product(9906, 8903);
select pg_temp.money_product(9907, 8903);
select pg_temp.money_product(9908, 8903);

-- The value of p_sql run as the current role, or ERR:<SQLSTATE> when it fails.
create function pg_temp.read(p_sql text) returns text language plpgsql as $$
declare
  v text;
begin
  execute p_sql into v;
  return coalesce(v, 'null');
exception when others then
  return 'ERR:' || sqlstate;
end $$;
-- sold|verified|processed of user p_n in the view, as the current role.
create function pg_temp.counts(p_n integer) returns text language sql as $$
  select pg_temp.read(format(
    $q$select coalesce(sold_count::text, 'null') || '|' || coalesce(verified_count::text, 'null')
         || '|' || coalesce(processed_count::text, 'null')
       from public.admin_user_directory_view where id = %L$q$, pg_temp.mu(p_n)))
$$;
-- This file's users ordered like "Más ventas" (sold_count desc), tie by username.
create function pg_temp.by_sales() returns text language sql as $$
  select pg_temp.read($q$select string_agg(username || ':' || coalesce(sold_count::text, 'null'), ','
       order by sold_count desc, username)
     from public.admin_user_directory_view
     where id in (select pg_temp.mu(n) from generate_series(8901, 8906) n)$q$)
$$;
create function pg_temp.as_user(p_n integer) returns void language sql as $$
  select set_config('request.jwt.claims',
    format('{"sub": "%s", "role": "authenticated"}', pg_temp.mu(p_n)), true)
$$;

-- Active admin ----------------------------------------------------------------------
select pg_temp.as_user(8901);
set local role authenticated;
select is(pg_temp.counts(8902), '1|2|4',
  'an admin gets the sold, verified and processed counts of a seller');
select is(pg_temp.counts(8902),
  (select sold_count || '|' || verified_count || '|' || processed_count
   from public.seller_trust_stats where seller_id = pg_temp.mu(8902)),
  'the counts are the ones seller_trust_stats gives the admin');
select is(pg_temp.counts(8905), '0|0|0',
  'an admin gets 0, not null, for a user without listings');
select is(pg_temp.by_sales(),
  'money_8903:3,money_8902:1,money_8901:0,money_8904:0,money_8905:0,money_8906:0',
  'an admin sorts the directory by sold_count, most sales first');
reset role;

-- Non-admin -------------------------------------------------------------------------
select pg_temp.as_user(8904);
set local role authenticated;
select is(pg_temp.counts(8902), 'null|null|null',
  'a non-admin gets null counts for a seller');
select is(pg_temp.counts(8904), 'null|null|null',
  'a non-admin gets null counts for themselves');
select is(pg_temp.by_sales(),
  'money_8901:null,money_8902:null,money_8903:null,money_8904:null,money_8905:null,money_8906:null',
  'a non-admin sorting by sold_count learns nothing about sales');
reset role;

-- The seller as a non-admin ------------------------------------------------------------
select pg_temp.as_user(8903);
set local role authenticated;
select is(pg_temp.counts(8903), 'null|null|null',
  'a seller who is not an admin gets null counts, even their own');
reset role;

-- Suspended admin ---------------------------------------------------------------------
select pg_temp.as_user(8906);
set local role authenticated;
select is(pg_temp.counts(8902), 'null|null|null',
  'a suspended admin gets null counts for a seller');
select is(pg_temp.counts(8905), 'null|null|null',
  'a suspended admin gets null counts for a user without listings');
reset role;

-- Anon ------------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"role": "anon"}', true);
set local role anon;
select is(pg_temp.counts(8902), 'ERR:42501', 'anon cannot read the directory');
reset role;

select * from finish();
rollback;
