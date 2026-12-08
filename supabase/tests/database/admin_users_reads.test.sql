-- The Usuarios reads of admin-web that do not touch orders, shipments or
-- disputes (#870 PR 1, S1, S2): what anon, a non-admin, the row owner, an
-- active admin and a suspended admin get from each one. Every read is the
-- select admin-web sends (apps/admin-web/src/features/users/hooks/use-users.ts
-- and use-user-detail.ts), with its PostgREST embeds written as joins, scoped
-- to this file's users so seed rows never change the result. Only an active
-- admin reads the private sources; reviews and profiles.average_rating are
-- public. A denied read reports its SQLSTATE.
-- Runs against the local database only: `supabase start`, then `bun run test:db`.
begin;
select plan(55);

\ir ../fixtures/money.psql

-- Users: 8801 active admin, 8802 the user the admin looks at (seller and row
-- owner), 8803 another user (non-admin, the reporter and reviewer),
-- 8804 suspended admin, 8805 a third user.
select pg_temp.money_user(8801, 'admin');
select pg_temp.money_user(8802);
select pg_temp.money_user(8803);
select pg_temp.money_user(8804, 'admin');
select pg_temp.money_user(8805);
update public.profiles_private set status = 'suspended' where id = pg_temp.mu(8804);
update public.profiles_private
set phone_number = '5512345678', stripe_account_id = 'acct_test_8802', last_sign_in_at = now()
where id = pg_temp.mu(8802);

-- Rows about 8802: an address, a pending, a rejected and a verified listing,
-- a sold listing with a review by 8803, an admin note, an audit row and a
-- report by 8803.
insert into public.addresses (user_id, full_name, phone, street_line1, city, state, zip_code, label)
values (pg_temp.mu(8802), 'Test User', '5512345678', 'Calle 1', 'CDMX', 'CDMX', '06600', 'Casa');

create function pg_temp.listing(p_n integer, p_status text) returns void language sql as $$
  insert into public.products (
    id, name, description, price_cents, category, condition, usage, images, status,
    specifications, seller_id, shipping_cost_cents, origin_zip, package_preset,
    publication_shipping_reserve_cents, publication_commission_rate,
    publication_insurance_rate
  )
  select pg_temp.mu(p_n), 'Test GPU', 'Test listing', 100000, 'GPU', 'used', 'gaming',
    array['https://example.test/p.png'], p_status::public.product_status,
    '{}'::jsonb, pg_temp.mu(8802), 10000, '06600', 'gpu_1',
    10000::bigint + s.shipping_buffer_cents + ceil(100000::numeric * s.insurance_rate)::bigint,
    s.service_fee_pct, s.insurance_rate
  from public.system_settings s where s.id = 1
$$;
select pg_temp.listing(9801, 'pending_verification');
select pg_temp.listing(9802, 'rejected');
select pg_temp.listing(9803, 'verified');
select pg_temp.money_shipment(9810, 9811, 8802, 8803, 'completed');
insert into public.reviews (reviewer_id, seller_id, product_id, rating, comment, order_id, shipment_id)
values (pg_temp.mu(8803), pg_temp.mu(8802), pg_temp.mu(9811), 5, 'Great', pg_temp.mu(9810), pg_temp.mu(9811));
update public.profiles set average_rating = 4.5 where id = pg_temp.mu(8802);

insert into public.admin_user_notes (user_id, admin_id, content)
values (pg_temp.mu(8802), pg_temp.mu(8801), 'note about 8802');
insert into public.admin_audit_logs (admin_id, action_type, target_id, details)
values (pg_temp.mu(8801), 'USER_STATUS_UPDATE', pg_temp.mu(8802), '{}'::jsonb);
insert into public.reports (reporter_id, target_user_id, reason, details)
values (pg_temp.mu(8803), pg_temp.mu(8802), 'fraud', 'Test report');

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

-- Each read admin-web sends, reduced to one text value. %1$L is 8802.
create table pg_temp.src (name text primary key, sql text not null);
insert into pg_temp.src values
  -- use-user-detail: admin_user_directory_view select * eq id
  ('directory_row', $$select count(*) || '|' || coalesce(string_agg(
       coalesce(email, '∅') || ',' || coalesce(role::text, '∅') || ',' || coalesce(status::text, '∅'), ';'), '')
     from public.admin_user_directory_view where id = %1$L$$),
  -- use-users: admin_user_directory_view select * (here, this file's users)
  ('directory_list', $$select count(*) || ' rows|' || count(email) || ' emails|' || count(role) || ' roles|'
       || count(status) || ' statuses'
     from public.admin_user_directory_view
     where id in (select pg_temp.mu(n) from generate_series(8801, 8805) n)$$),
  -- addresses select * eq user_id
  ('addresses', $$select count(*)::text from public.addresses where user_id = %1$L$$),
  -- products select * eq seller_id
  ('products', $$select count(*) || '|' || coalesce(string_agg(status::text, ',' order by status::text), '')
     from public.products where seller_id = %1$L$$),
  -- admin_user_notes select *, admin:profiles!admin_id(username) eq user_id
  ('notes', $$select count(*) || '|' || coalesce(string_agg(a.username || ':' || n.content, ','), '')
     from public.admin_user_notes n left join public.profiles a on a.id = n.admin_id
     where n.user_id = %1$L$$),
  -- admin_audit_logs select *, admin:profiles(username) eq target_id
  ('audit_logs', $$select count(*) || '|' || coalesce(string_agg(a.username || ':' || l.action_type, ','), '')
     from public.admin_audit_logs l left join public.profiles a on a.id = l.admin_id
     where l.target_id = %1$L$$),
  -- reports select id, created_at, reason, details, status, outcome, resolved_at,
  -- reporter:profiles!reporter_id(username) eq target_user_id
  ('reports', $$select count(*) || '|' || coalesce(string_agg(p.username || ':' || r.reason || ':' || r.status, ','), '')
     from (select id, created_at, reason, details, status, outcome, resolved_at, reporter_id
           from public.reports where target_user_id = %1$L) r
     left join public.profiles p on p.id = r.reporter_id$$),
  -- reviews select *, reviewer:profiles!reviews_reviewer_id_fkey(username) eq seller_id
  ('reviews', $$select count(*) || '|' || coalesce(string_agg(p.username || ':' || r.rating, ','), '')
     from public.reviews r left join public.profiles p on p.id = r.reviewer_id
     where r.seller_id = %1$L$$),
  -- profiles_private select stripe_account_id, stripe_onboarding_status,
  -- phone_number, last_sign_in_at eq id
  ('profiles_private', $$select count(*) || '|' || coalesce(string_agg(
       coalesce(stripe_account_id, '∅') || ',' || stripe_onboarding_status || ',' || coalesce(phone_number, '∅')
       || ',' || (last_sign_in_at is not null), ';'), '')
     from public.profiles_private where id = %1$L$$),
  -- seller_trust_stats select * eq seller_id
  ('seller_trust_stats', $$select count(*) || '|' || coalesce(string_agg(
       total_listings || ',' || verified_count || ',' || in_review_count || ',' || rejected_count || ','
       || sold_count || ',' || processed_count, ';'), '')
     from public.seller_trust_stats where seller_id = %1$L$$),
  -- profiles select average_rating eq id
  ('average_rating', $$select string_agg(average_rating::text, ',') from public.profiles where id = %1$L$$);

-- What each role gets. The owner is 8802; the non-admin is 8803.
create table pg_temp.expect (role text, name text, expected text, primary key (role, name));
insert into pg_temp.expect
select r.role, s.name,
  case
    when s.name = 'reviews' then '1|money_8803:5'
    when s.name = 'average_rating' then '4.5'
    when r.role = 'anon' then 'ERR:42501'
    when r.role = 'admin' then case s.name
      when 'directory_row' then '1|money_8802@test.local,user,active'
      when 'directory_list' then '5 rows|5 emails|5 roles|5 statuses'
      when 'addresses' then '1'
      when 'products' then '4|pending_verification,rejected,sold,verified'
      when 'notes' then '1|money_8801:note about 8802'
      when 'audit_logs' then '1|money_8801:USER_STATUS_UPDATE'
      when 'reports' then '1|money_8803:fraud:open'
      when 'profiles_private' then '1|acct_test_8802,pending,5512345678,true'
      when 'seller_trust_stats' then '1|4,1,0,1,1,3'
    end
    when r.role = 'owner' then case s.name
      when 'directory_row' then '1|money_8802@test.local,user,active'
      when 'directory_list' then '5 rows|1 emails|1 roles|1 statuses'
      when 'addresses' then '1'
      when 'products' then '4|pending_verification,rejected,sold,verified'
      when 'profiles_private' then '1|acct_test_8802,pending,5512345678,true'
      else '0|'
    end
    -- non-admin and suspended admin: only their own private row, nothing of 8802
    else case s.name
      when 'directory_row' then '1|∅,∅,∅'
      when 'directory_list' then '5 rows|1 emails|1 roles|1 statuses'
      when 'addresses' then '0'
      else '0|'
    end
  end
from (values ('anon'), ('non_admin'), ('owner'), ('admin'), ('suspended_admin')) as r(role)
cross join pg_temp.src s;
grant select on pg_temp.src, pg_temp.expect to anon, authenticated;

create function pg_temp.check_role(p_role text) returns setof text language sql as $$
  select is(pg_temp.read(format(s.sql, pg_temp.mu(8802))), e.expected, p_role || ' reads ' || s.name)
  from pg_temp.src s join pg_temp.expect e on e.name = s.name and e.role = p_role
  order by s.name
$$;
create function pg_temp.as_user(p_n integer) returns void language sql as $$
  select set_config('request.jwt.claims',
    format('{"sub": "%s", "role": "authenticated"}', pg_temp.mu(p_n)), true)
$$;

select set_config('request.jwt.claims', '{"role": "anon"}', true);
set local role anon;
select pg_temp.check_role('anon');
reset role;

select pg_temp.as_user(8803);
set local role authenticated;
select pg_temp.check_role('non_admin');
reset role;

select pg_temp.as_user(8802);
set local role authenticated;
select pg_temp.check_role('owner');
reset role;

select pg_temp.as_user(8801);
set local role authenticated;
select pg_temp.check_role('admin');
reset role;

select pg_temp.as_user(8804);
set local role authenticated;
select pg_temp.check_role('suspended_admin');
reset role;

select * from finish();
rollback;
