-- admin_user_notes (#870, S7): an active admin reads every note and writes a
-- note only under their own id; a note under another admin's id is refused by
-- RLS. A non-admin, a suspended admin and anon read nothing and write nothing;
-- nobody updates or deletes a note. fn_resolve_product_verdict still writes
-- the private note under the calling admin's id.
-- Runs against the local database only: `supabase start`, then `bun run test:db`.
begin;
select plan(19);

\ir ../fixtures/money.psql

-- Users: 8701 admin, 8702 second admin, 8703 plain user, 8704 seller,
-- 8705 suspended admin.
select pg_temp.money_user(8701, 'admin');
select pg_temp.money_user(8702, 'admin');
select pg_temp.money_user(8703);
select pg_temp.money_user(8704);
select pg_temp.money_user(8705, 'admin');
update public.profiles_private set status = 'suspended' where id = pg_temp.mu(8705);

-- A note the second admin wrote about the seller.
insert into public.admin_user_notes (id, user_id, admin_id, content)
values (pg_temp.mu(9701), pg_temp.mu(8704), pg_temp.mu(8702), 'second admin note');

create function pg_temp.notes() returns text language sql as $$
  select coalesce(string_agg(admin_id::text || '|' || content, ' ; ' order by content), '-')
  from public.admin_user_notes where user_id = pg_temp.mu(8704)
$$;
create table pg_temp.before (v text);
insert into pg_temp.before select pg_temp.notes();
grant select on pg_temp.before to anon, authenticated;

create function pg_temp.as_user(p_n integer) returns void language sql as $$
  select set_config('request.jwt.claims',
    format('{"sub": "%s", "role": "authenticated"}', pg_temp.mu(p_n)), true)
$$;

-- Active admin -------------------------------------------------------------------
select pg_temp.as_user(8701);
set local role authenticated;
select throws_ok(
  format($$insert into public.admin_user_notes (user_id, admin_id, content)
           values (%L, %L, 'impersonated note')$$, pg_temp.mu(8704), pg_temp.mu(8702)),
  '42501', 'new row violates row-level security policy for table "admin_user_notes"',
  'an admin cannot write a note under another admin''s id');
select lives_ok(
  format($$insert into public.admin_user_notes (user_id, admin_id, content)
           values (%L, %L, 'own note')$$, pg_temp.mu(8704), pg_temp.mu(8701)),
  'an admin writes a note under their own id');
select is(
  (select count(*) from public.admin_user_notes where user_id = pg_temp.mu(8704)),
  2::bigint,
  'an admin reads every note about the user, their own and another admin''s');
-- The 42501 below comes from the missing table privilege, not from RLS
-- (RLS without a policy filters rows silently), so pin the privilege too.
select ok(
  not has_table_privilege('authenticated', 'public.admin_user_notes', 'UPDATE'),
  'authenticated has no UPDATE privilege on admin_user_notes');
select ok(
  not has_table_privilege('authenticated', 'public.admin_user_notes', 'DELETE'),
  'authenticated has no DELETE privilege on admin_user_notes');
select throws_ok(
  format($$update public.admin_user_notes set content = 'edited' where id = %L$$, pg_temp.mu(9701)),
  '42501', null, 'an admin cannot update a note');
select throws_ok(
  format($$delete from public.admin_user_notes where id = %L$$, pg_temp.mu(9701)),
  '42501', null, 'an admin cannot delete a note');
reset role;
select is(pg_temp.notes(),
  format('%s|own note ; %s|second admin note', pg_temp.mu(8701), pg_temp.mu(8702)),
  'only the own note was added; the impersonated note, update and delete left nothing');
delete from pg_temp.before;
insert into pg_temp.before select pg_temp.notes();

-- Non-admin authenticated user -----------------------------------------------------
select pg_temp.as_user(8703);
set local role authenticated;
select is(
  (select count(*) from public.admin_user_notes),
  0::bigint,
  'a non-admin reads no note');
select throws_ok(
  format($$insert into public.admin_user_notes (user_id, admin_id, content)
           values (%L, %L, 'user note')$$, pg_temp.mu(8704), pg_temp.mu(8703)),
  '42501', 'new row violates row-level security policy for table "admin_user_notes"',
  'a non-admin cannot write a note, even under their own id');

-- Suspended admin ------------------------------------------------------------------
select pg_temp.as_user(8705);
set local role authenticated;
select is(
  (select count(*) from public.admin_user_notes),
  0::bigint,
  'a suspended admin reads no note');
select throws_ok(
  format($$insert into public.admin_user_notes (user_id, admin_id, content)
           values (%L, %L, 'suspended note')$$, pg_temp.mu(8704), pg_temp.mu(8705)),
  '42501', 'new row violates row-level security policy for table "admin_user_notes"',
  'a suspended admin cannot write a note under their own id');

-- Anon -----------------------------------------------------------------------------
reset role;
select set_config('request.jwt.claims', '{"role": "anon"}', true);
set local role anon;
select throws_ok(
  'select count(*) from public.admin_user_notes',
  '42501', null, 'anon cannot read notes');
select throws_ok(
  format($$insert into public.admin_user_notes (user_id, admin_id, content)
           values (%L, %L, 'anon note')$$, pg_temp.mu(8704), pg_temp.mu(8701)),
  '42501', null, 'anon cannot write a note');
reset role;
select is(pg_temp.notes(), (select v from pg_temp.before),
  'the non-admin, suspended admin and anon attempts left the notes unchanged');

-- fn_resolve_product_verdict writes the private note as the calling admin --------
insert into public.products (
  id, name, description, price_cents, category, condition, usage, images, status,
  specifications, seller_id, shipping_cost_cents, origin_zip, package_preset,
  publication_shipping_reserve_cents, publication_commission_rate,
  publication_insurance_rate
)
select pg_temp.mu(9710), 'Test GPU', 'Test listing', 100000, 'GPU', 'used', 'gaming',
  array['https://example.test/p.png'], 'in_review'::public.product_status,
  '{}'::jsonb, pg_temp.mu(8704), 10000, '06600', 'gpu_1',
  10000::bigint + s.shipping_buffer_cents + ceil(100000::numeric * s.insurance_rate)::bigint,
  s.service_fee_pct, s.insurance_rate
from public.system_settings s where s.id = 1;
insert into public.product_verifications (id, product_id, submitted_by, submitted_at, locked_by, locked_at)
values (pg_temp.mu(9711), pg_temp.mu(9710), pg_temp.mu(8704), now() - interval '1 hour',
  pg_temp.mu(8701), now() - interval '1 minute');

select pg_temp.as_user(8701);
set local role authenticated;
select is(
  public.fn_resolve_product_verdict(pg_temp.mu(9710), pg_temp.mu(9711), 'APPROVE', null, '  verdict note  '),
  true,
  'an admin approves a listing with a private note');
reset role;
select is(
  (select n.admin_id::text || '|' || n.user_id::text || '|' || n.content
   from public.product_verifications v
   join public.admin_user_notes n on n.id = v.private_note_id
   where v.id = pg_temp.mu(9711)),
  pg_temp.mu(8701)::text || '|' || pg_temp.mu(8704)::text || '|verdict note',
  'the verdict''s private note is written under the calling admin''s id');

-- The same admin reads the verdict note through the table like admin-web does.
select pg_temp.as_user(8701);
set local role authenticated;
select is(
  (select count(*) from public.admin_user_notes where content = 'verdict note'),
  1::bigint,
  'the admin reads the verdict note');
select pg_temp.as_user(8702);
select is(
  (select count(*) from public.admin_user_notes where user_id = pg_temp.mu(8704)),
  3::bigint,
  'another admin reads every note about the user, the verdict note included');
reset role;

select * from finish();
rollback;
