-- Admin Productos screen (odd/tasks/admin-products-tests.md, #866): hiding a
-- listing with a reason and restoring it to its previous status, both audited
-- with the session admin (S2); listings in a money flow cannot be hidden (S3);
-- the reason is checked on the server (S5); and the reads the screen makes
-- through RLS (S7). Runs against the local database only: `supabase start`,
-- then `bun run test:db`.
begin;
select plan(57);
\ir ../fixtures/settings.psql

-- products.category references category_configurations; this file does not
-- depend on the seed's rows.
insert into public.category_configurations (category_name, sell_fields, filter_fields)
values ('GPU', '[]'::jsonb, '[]'::jsonb)
on conflict (category_name) do nothing;

create function pg_temp.make_listing(p_id uuid, p_seller uuid, p_status text) returns void
language sql security definer as $$
  insert into public.products (
    id, name, description, price_cents, category, condition, usage, images, status,
    specifications, seller_id, shipping_cost_cents, origin_zip, package_preset,
    publication_shipping_reserve_cents, publication_commission_rate, publication_insurance_rate,
    reserved_at
  )
  select
    p_id, 'Test GPU', 'Test listing', 100000, 'GPU', 'used', 'gaming',
    array['https://example.test/p.png'], p_status::public.product_status, '{}'::jsonb,
    p_seller, 10000, '06600', 'gpu_1',
    10000::bigint + s.shipping_buffer_cents + ceil(100000::numeric * s.insurance_rate)::bigint,
    s.service_fee_pct, s.insurance_rate,
    case when p_status = 'reserved' then now() end
  from public.system_settings s where s.id = 1
$$;

create function pg_temp.as_user(p_id uuid) returns void language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', p_id, 'role', 'authenticated')::text, true)
$$;

create function pg_temp.listing(p_id uuid) returns text language sql security definer as $$
  select status::text || ':' || (deleted_at is not null)::text
  from public.products where id = p_id
$$;

create function pg_temp.audits(p_id uuid) returns bigint language sql security definer as $$
  select count(*) from public.admin_audit_logs where target_id = p_id
$$;

-- 01 admin, 02 seller, 03 another user.
insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, recovery_token, email_change_token_new, email_change
)
select '00000000-0000-0000-0000-000000000000', u.id, 'authenticated', 'authenticated',
  u.email, '', now(), '{}'::jsonb, jsonb_build_object('username', u.username), now(), now(), '', '', '', ''
from (values
  ('e8660000-0000-4000-8000-000000000001'::uuid, 'products_admin@test.local', 'products_admin'),
  ('e8660000-0000-4000-8000-000000000002'::uuid, 'products_seller@test.local', 'products_seller'),
  ('e8660000-0000-4000-8000-000000000003'::uuid, 'products_other@test.local', 'products_other'),
  ('e8660000-0000-4000-8000-000000000004'::uuid, 'products_reader@test.local', 'products_reader'),
  ('e8660000-0000-4000-8000-000000000005'::uuid, 'products_suspended@test.local', 'products_suspended'),
  ('e8660000-0000-4000-8000-000000000006'::uuid, 'products_closed@test.local', 'products_closed')
) as u(id, email, username);
update public.profiles_private set role = 'admin'
where id = 'e8660000-0000-4000-8000-000000000001';

-- a1 verified, a2 rejected, a3 reserved, a4 in_dispute, a5 sold,
-- a6 hidden with deleted_at and no admin log (as account closure leaves it).
select pg_temp.make_listing('e8660000-0000-4000-8000-0000000000a1', 'e8660000-0000-4000-8000-000000000002', 'verified');
select pg_temp.make_listing('e8660000-0000-4000-8000-0000000000a2', 'e8660000-0000-4000-8000-000000000002', 'rejected');
select pg_temp.make_listing('e8660000-0000-4000-8000-0000000000a3', 'e8660000-0000-4000-8000-000000000002', 'reserved');
select pg_temp.make_listing('e8660000-0000-4000-8000-0000000000a4', 'e8660000-0000-4000-8000-000000000002', 'in_dispute');
select pg_temp.make_listing('e8660000-0000-4000-8000-0000000000a5', 'e8660000-0000-4000-8000-000000000002', 'sold');
select pg_temp.make_listing('e8660000-0000-4000-8000-0000000000a6', 'e8660000-0000-4000-8000-000000000002', 'hidden');
update public.products set deleted_at = now()
where id = 'e8660000-0000-4000-8000-0000000000a6';
-- a7 verified, of user 03: hidden and restored by an admin, later deleted by its seller.
select pg_temp.make_listing('e8660000-0000-4000-8000-0000000000a7', 'e8660000-0000-4000-8000-000000000003', 'verified');
-- a8 verified, of user 03: hidden with a padded reason.
select pg_temp.make_listing('e8660000-0000-4000-8000-0000000000a8', 'e8660000-0000-4000-8000-000000000003', 'verified');
-- aa pending_verification, of user 03: a draft its seller may still edit.
select pg_temp.make_listing('e8660000-0000-4000-8000-0000000000aa', 'e8660000-0000-4000-8000-000000000003', 'pending_verification');
-- User 04 has one listing in each of the eight statuses (S7 reads).
select pg_temp.make_listing(('e8660000-0000-4000-8000-0000000000b' || n)::uuid, 'e8660000-0000-4000-8000-000000000004', s)
from unnest(array['pending_verification', 'in_review', 'verified', 'sold', 'rejected', 'hidden', 'reserved', 'in_dispute'])
  with ordinality as t(s, n);

-- S2: hide and restore round trip ------------------------------------------------
select pg_temp.as_user('e8660000-0000-4000-8000-000000000001');
set local role authenticated;
select is(
  public.fn_admin_soft_delete_product('e8660000-0000-4000-8000-0000000000a1', 'Fotos de otro producto'),
  true, 'an admin hides a verified listing with a reason');
select is(
  public.fn_admin_soft_delete_product('e8660000-0000-4000-8000-0000000000a1', 'Fotos de otro producto'),
  false, 'hiding an already hidden listing returns false');
select is(
  public.fn_admin_soft_delete_product('e8660000-0000-4000-8000-0000000000ff', 'No existe este producto'),
  false, 'hiding an unknown listing returns false');
reset role;
select is(pg_temp.listing('e8660000-0000-4000-8000-0000000000a1'), 'hidden:true',
  'the hidden listing has status hidden and deleted_at set');
select is(
  (select admin_id::text || '|' || (details->>'reason') || '|' || (details->>'previous_status')
   from public.admin_audit_logs
   where target_id = 'e8660000-0000-4000-8000-0000000000a1' and action_type = 'PRODUCT_SOFT_DELETE'),
  'e8660000-0000-4000-8000-000000000001|Fotos de otro producto|verified',
  'the hide is audited with the session admin, the reason and the previous status');
select is(pg_temp.audits('e8660000-0000-4000-8000-0000000000a1'), 1::bigint,
  'the refused second hide wrote no audit row');
select is(
  (select admin_hide_audit_id from public.products where id = 'e8660000-0000-4000-8000-0000000000a1'),
  (select id from public.admin_audit_logs
   where target_id = 'e8660000-0000-4000-8000-0000000000a1' and action_type = 'PRODUCT_SOFT_DELETE'),
  'the hidden listing links the audit row of its hide');
select set_config('test.a1_hide_audit', (select id::text from public.admin_audit_logs
  where target_id = 'e8660000-0000-4000-8000-0000000000a1' and action_type = 'PRODUCT_SOFT_DELETE'), true);

select pg_temp.as_user('e8660000-0000-4000-8000-000000000001');
set local role authenticated;
select lives_ok(
  $$select public.fn_admin_restore_product('e8660000-0000-4000-8000-0000000000a1')$$,
  'an admin restores a hidden listing without an error');
reset role;
select is(pg_temp.listing('e8660000-0000-4000-8000-0000000000a1'), 'verified:false',
  'the restored listing is back to its previous status with deleted_at cleared');
select is(
  (select admin_id::text || '|' || (details->>'restored_status')
   from public.admin_audit_logs
   where target_id = 'e8660000-0000-4000-8000-0000000000a1' and action_type = 'PRODUCT_RESTORE'),
  'e8660000-0000-4000-8000-000000000001|verified',
  'the restore is audited with the session admin and the restored status');
select is(
  (select admin_hide_audit_id is null from public.products where id = 'e8660000-0000-4000-8000-0000000000a1'),
  true, 'the restore clears the hide link');

select pg_temp.as_user('e8660000-0000-4000-8000-000000000001');
set local role authenticated;
select is(
  public.fn_admin_restore_product('e8660000-0000-4000-8000-0000000000a1'),
  false, 'restoring a listing that is not hidden returns false');
select is(
  public.fn_admin_restore_product('e8660000-0000-4000-8000-0000000000a6'),
  true, 'an admin restores a listing hidden without an admin log');
reset role;
select is(pg_temp.listing('e8660000-0000-4000-8000-0000000000a6'), 'pending_verification:false',
  'a listing hidden without an admin log goes back to moderation, never straight to verified');
select is(pg_temp.audits('e8660000-0000-4000-8000-0000000000a1'), 2::bigint,
  'the refused second restore wrote no audit row');

-- A rejected listing can be hidden (history tab).
select pg_temp.as_user('e8660000-0000-4000-8000-000000000001');
set local role authenticated;
select is(
  public.fn_admin_soft_delete_product('e8660000-0000-4000-8000-0000000000a2', 'Spam repetido'),
  true, 'an admin hides a rejected listing');
reset role;

-- S2: an old admin hide does not decide a later restore -----------------------------
select pg_temp.as_user('e8660000-0000-4000-8000-000000000001');
set local role authenticated;
select is(
  public.fn_admin_soft_delete_product('e8660000-0000-4000-8000-0000000000a7', 'Precio equivocado')
    and public.fn_admin_restore_product('e8660000-0000-4000-8000-0000000000a7'),
  true, 'an admin hides and restores a7');
reset role;
-- Its seller deletes it later from the app, whose phone clock runs 5 minutes slow:
-- the deleted_at it sends is older than the admin hide.
select pg_temp.as_user('e8660000-0000-4000-8000-000000000003');
set local role authenticated;
select lives_ok(
  $$update public.products set status = 'hidden', deleted_at = now() - interval '5 minutes'
    where id = 'e8660000-0000-4000-8000-0000000000a7'$$,
  'the seller deletes the listing with a slow device clock');
reset role;
select pg_temp.as_user('e8660000-0000-4000-8000-000000000001');
set local role authenticated;
select is(
  public.fn_admin_restore_product('e8660000-0000-4000-8000-0000000000a7'),
  true, 'an admin restores a listing its seller deleted after an earlier admin hide');
reset role;
select is(pg_temp.listing('e8660000-0000-4000-8000-0000000000a7'), 'pending_verification:false',
  'the earlier admin hide does not send it back to verified: it goes to moderation');

-- Clients never set the hide link -------------------------------------------------
-- The insert a seller's app sends, valid in every other respect (economics snapshot
-- read here because authenticated cannot read system_settings).
select set_config('test.insert_with_link', format($$insert into public.products (
      id, name, description, price_cents, category, condition, usage, images, status,
      specifications, seller_id, shipping_cost_cents, origin_zip, package_preset,
      publication_shipping_reserve_cents, publication_commission_rate, publication_insurance_rate,
      admin_hide_audit_id
    ) values (
      'e8660000-0000-4000-8000-0000000000a9', 'Test GPU', 'Test listing', 100000, 'GPU', 'used', 'gaming',
      array['https://example.test/p.png'], 'pending_verification', '{}'::jsonb,
      'e8660000-0000-4000-8000-000000000003', 10000, '06600', 'gpu_1', %s, %s, %s, %L)$$,
    10000::bigint + s.shipping_buffer_cents + ceil(100000::numeric * s.insurance_rate)::bigint,
    s.service_fee_pct, s.insurance_rate, current_setting('test.a1_hide_audit')), true)
from public.system_settings s where s.id = 1;
select pg_temp.as_user('e8660000-0000-4000-8000-000000000003');
set local role authenticated;
select throws_ok(
  format($$update public.products set admin_hide_audit_id = %L
    where id = 'e8660000-0000-4000-8000-0000000000aa'$$, current_setting('test.a1_hide_audit')),
  '42501', 'new row violates row-level security policy for table "products"', 'a seller cannot point their listing at an admin hide');
select throws_ok(current_setting('test.insert_with_link'),
  '42501', 'new row violates row-level security policy for table "products"',
  'a seller cannot publish a listing with a hide link');
select lives_ok(
  replace(current_setting('test.insert_with_link'),
    quote_literal(current_setting('test.a1_hide_audit')), 'NULL'),
  'control: the same insert without the hide link is accepted');
reset role;

-- #880: restore refuses listings of sellers who are not active --------------------
-- c1 of seller 05 and c2 of seller 06, both hidden by an admin while active.
select pg_temp.make_listing('e8660000-0000-4000-8000-0000000000c1', 'e8660000-0000-4000-8000-000000000005', 'verified');
select pg_temp.make_listing('e8660000-0000-4000-8000-0000000000c2', 'e8660000-0000-4000-8000-000000000006', 'verified');
select pg_temp.as_user('e8660000-0000-4000-8000-000000000001');
set local role authenticated;
select is(
  public.fn_admin_soft_delete_product('e8660000-0000-4000-8000-0000000000c1', 'Fotos borrosas')
    and public.fn_admin_soft_delete_product('e8660000-0000-4000-8000-0000000000c2', 'Fotos borrosas'),
  true, 'an admin hides c1 and c2 while their sellers are active');
reset role;
-- Seller 05 is suspended; seller 06 closed their account (closure leaves it banned).
update public.profiles_private set status = 'suspended' where id = 'e8660000-0000-4000-8000-000000000005';
update public.profiles_private set status = 'banned' where id = 'e8660000-0000-4000-8000-000000000006';
select pg_temp.as_user('e8660000-0000-4000-8000-000000000001');
set local role authenticated;
select throws_ok(
  $$select public.fn_admin_restore_product('e8660000-0000-4000-8000-0000000000c1')$$,
  'P0001', 'SELLER_ACCOUNT_NOT_ACTIVE', 'restore refuses a listing of a suspended seller');
select throws_ok(
  $$select public.fn_admin_restore_product('e8660000-0000-4000-8000-0000000000c2')$$,
  'P0001', 'SELLER_ACCOUNT_NOT_ACTIVE', 'restore refuses a listing of a banned or closed seller');
reset role;
select is(
  pg_temp.listing('e8660000-0000-4000-8000-0000000000c1') || ' '
    || pg_temp.listing('e8660000-0000-4000-8000-0000000000c2'),
  'hidden:true hidden:true', 'the refused listings stay hidden');
select is(
  pg_temp.audits('e8660000-0000-4000-8000-0000000000c1')
    + pg_temp.audits('e8660000-0000-4000-8000-0000000000c2'),
  2::bigint, 'the refused restores wrote no audit row');
-- Once the suspension is lifted, the admin can restore.
update public.profiles_private set status = 'active' where id = 'e8660000-0000-4000-8000-000000000005';
select pg_temp.as_user('e8660000-0000-4000-8000-000000000001');
set local role authenticated;
select is(
  public.fn_admin_restore_product('e8660000-0000-4000-8000-0000000000c1'),
  true, 'after the suspension is lifted, restore works');
reset role;
select is(pg_temp.listing('e8660000-0000-4000-8000-0000000000c1'), 'verified:false',
  'the listing is back to its previous status');
-- One session cannot race a suspension; pin that restore locks the seller's
-- account row (FOR SHARE) before the listing, as a suspension does.
select ok(
  pg_get_functiondef('public.fn_admin_restore_product(uuid)'::regprocedure)
    ~ 'FROM public\.profiles_private\s+WHERE id = v_seller_id\s+FOR SHARE;.*FROM public\.products\s+WHERE id = p_product_id\s+FOR UPDATE;',
  'restore locks the seller account row before the listing');

-- S3: listings in a money flow cannot be hidden -------------------------------------
select pg_temp.as_user('e8660000-0000-4000-8000-000000000001');
set local role authenticated;
select throws_ok(
  $$select public.fn_admin_soft_delete_product('e8660000-0000-4000-8000-0000000000a3', 'Motivo valido')$$,
  'P0001', 'PRODUCT_IN_MONEY_FLOW', 'a reserved listing cannot be hidden');
select throws_ok(
  $$select public.fn_admin_soft_delete_product('e8660000-0000-4000-8000-0000000000a4', 'Motivo valido')$$,
  'P0001', 'PRODUCT_IN_MONEY_FLOW', 'a listing in dispute cannot be hidden');
select throws_ok(
  $$select public.fn_admin_soft_delete_product('e8660000-0000-4000-8000-0000000000a5', 'Motivo valido')$$,
  'P0001', 'PRODUCT_IN_MONEY_FLOW', 'a sold listing cannot be hidden');
reset role;
select is(
  pg_temp.listing('e8660000-0000-4000-8000-0000000000a3') || ' '
    || pg_temp.listing('e8660000-0000-4000-8000-0000000000a4') || ' '
    || pg_temp.listing('e8660000-0000-4000-8000-0000000000a5'),
  'reserved:false in_dispute:false sold:false',
  'the refused listings keep their status and are not hidden');
select is(
  pg_temp.audits('e8660000-0000-4000-8000-0000000000a3')
    + pg_temp.audits('e8660000-0000-4000-8000-0000000000a4')
    + pg_temp.audits('e8660000-0000-4000-8000-0000000000a5'),
  0::bigint, 'the refused hides wrote no audit row');

-- S5: the reason is checked on the server -------------------------------------------
select pg_temp.as_user('e8660000-0000-4000-8000-000000000001');
set local role authenticated;
select throws_ok(
  $$select public.fn_admin_soft_delete_product('e8660000-0000-4000-8000-0000000000a1', '  abcd  ')$$,
  'P0001', 'REASON_TOO_SHORT', 'a reason shorter than 5 characters after trimming is refused');
select throws_ok(
  $$select public.fn_admin_soft_delete_product('e8660000-0000-4000-8000-0000000000a1', null)$$,
  'P0001', 'REASON_TOO_SHORT', 'a null reason is refused');
select is(
  public.fn_admin_soft_delete_product('e8660000-0000-4000-8000-0000000000a1', ' abcde '),
  true, 'a reason of exactly 5 characters after trimming is accepted');
select throws_ok(
  format('select public.fn_admin_soft_delete_product(%L, %L)',
    'e8660000-0000-4000-8000-0000000000a8', E'\t\t\t\t\t\n\n'),
  'P0001', 'REASON_TOO_SHORT', 'a reason made only of tabs and newlines is refused');
select is(
  public.fn_admin_soft_delete_product('e8660000-0000-4000-8000-0000000000a8', E'\n\t fghij \t\n'),
  true, 'a reason padded with tabs and newlines is accepted');
reset role;
select is(
  (select details->>'reason' from public.admin_audit_logs
   where target_id = 'e8660000-0000-4000-8000-0000000000a8' and action_type = 'PRODUCT_SOFT_DELETE'),
  'fghij', 'tabs and newlines are trimmed from the audited reason');
select is(
  (select count(*) from public.admin_audit_logs
   where target_id = 'e8660000-0000-4000-8000-0000000000a1' and action_type = 'PRODUCT_SOFT_DELETE'
     and details->>'reason' = 'abcde'),
  1::bigint, 'the audited reason is stored trimmed');
select is(pg_temp.audits('e8660000-0000-4000-8000-0000000000a1'), 3::bigint,
  'the refused short reasons wrote no audit row');

-- Only admins call either RPC --------------------------------------------------------
select pg_temp.as_user('e8660000-0000-4000-8000-000000000002');
set local role authenticated;
select throws_ok(
  $$select public.fn_admin_soft_delete_product('e8660000-0000-4000-8000-0000000000a2', 'Motivo valido')$$,
  'P0001', 'UNAUTHORIZED_ADMIN_ONLY', 'a seller cannot hide through the admin RPC');
select throws_ok(
  $$select public.fn_admin_restore_product('e8660000-0000-4000-8000-0000000000a1')$$,
  'P0001', 'UNAUTHORIZED_ADMIN_ONLY', 'a seller cannot restore through the admin RPC');
reset role;
select is(pg_temp.listing('e8660000-0000-4000-8000-0000000000a1'), 'hidden:true',
  'the refused restore left the listing hidden');

-- S7: the reads the Productos screen makes ------------------------------------------
select pg_temp.as_user('e8660000-0000-4000-8000-000000000001');
set local role authenticated;
select is(
  (select string_agg(status::text, ',' order by status::text) from public.products
   where seller_id = 'e8660000-0000-4000-8000-000000000002'),
  'hidden,hidden,in_dispute,pending_verification,reserved,sold',
  'an admin reads the seller''s listings in every status, hidden ones included');
select is(
  (select count(*) from public.products
   where seller_id = 'e8660000-0000-4000-8000-000000000002' and deleted_at is not null),
  2::bigint, 'an admin reads deleted_at of hidden listings');
select is(
  (select string_agg(status::text, ',' order by status::text) from public.products
   where seller_id = 'e8660000-0000-4000-8000-000000000004'),
  'hidden,in_dispute,in_review,pending_verification,rejected,reserved,sold,verified',
  'an admin reads listings in each of the eight statuses');
select is(
  (select username from public.profiles where id = 'e8660000-0000-4000-8000-000000000002'),
  'products_seller', 'an admin reads the seller username the screen embeds');
reset role;

select pg_temp.as_user('e8660000-0000-4000-8000-000000000003');
set local role authenticated;
select is(
  (select count(*) from public.products
   where seller_id = 'e8660000-0000-4000-8000-000000000002'),
  0::bigint, 'another user reads none of the seller''s listings from the table');
select is(
  (select count(*) from public.products where id = 'e8660000-0000-4000-8000-0000000000a1'),
  0::bigint, 'another user cannot read a hidden listing of someone else');
reset role;

select pg_temp.as_user('e8660000-0000-4000-8000-000000000002');
set local role authenticated;
select is(
  (select count(*) from public.products
   where seller_id = 'e8660000-0000-4000-8000-000000000002'),
  6::bigint, 'the seller reads their own listings, hidden ones included');
reset role;

set local role anon;
select set_config('request.jwt.claims', '{"role": "anon"}', true);
select throws_ok(
  $$select count(*) from public.products$$,
  '42501', null, 'anon cannot read the products table');
select throws_ok(
  $$select public.fn_admin_soft_delete_product('e8660000-0000-4000-8000-0000000000a2', 'Motivo valido')$$,
  '42501', null, 'anon cannot execute the hide RPC');
select throws_ok(
  $$select public.fn_admin_restore_product('e8660000-0000-4000-8000-0000000000a1')$$,
  '42501', null, 'anon cannot execute the restore RPC');
reset role;

select * from finish();
rollback;
