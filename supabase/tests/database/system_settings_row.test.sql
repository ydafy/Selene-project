-- The system_settings row (id = 1) comes from a migration, not from the seed
-- (#930): a project built from migrations alone, such as production, gets the
-- rates, limits and Envia label settings before anything is published, and a
-- project that already has the row (staging) keeps its values. The file runs
-- the migration itself against both states (its SQL as
-- supabase_migrations.schema_migrations recorded it), so it does not depend on
-- what the local database holds. The seed no longer inserts the row.
-- Runs against the local database only: `supabase start`, then `bun run test:db`.
begin;
select plan(10);

-- Runs the applied migration again, from the statements the CLI recorded.
create function pg_temp.run_settings_migration() returns void language plpgsql as $$
declare s text;
begin
  for s in select unnest(statements) from supabase_migrations.schema_migrations
            where version = '20261209090000' loop
    execute s;
  end loop;
end $$;

-- (a) No row, as on a project built from migrations alone.
delete from public.system_settings;
select pg_temp.run_settings_migration();

select is((select count(*)::integer from public.system_settings), 1,
  'the migration creates exactly one system_settings row');
select is((select service_fee_pct from public.system_settings where id = 1), 0.0600::numeric(5,4),
  'commission is 6%');
select is((select insurance_rate from public.system_settings where id = 1), 0.0120::numeric(5,4),
  'Seguro Selene rate is 1.2%');
select is((select shipping_buffer_cents from public.system_settings where id = 1), 3000,
  'shipping buffer is 3000 cents');
select is((select return_label_fee_cents from public.system_settings where id = 1), 30000,
  'return label fee is 30000 cents');
select is(
  (select row(envia_carrier, envia_service, envia_print_format, envia_print_size)::text
     from public.system_settings where id = 1),
  row('paquetexpress', 'ground', 'PDF', 'STOCK_4X6')::text,
  'Envia label settings are set, so labels can be generated');
select is(
  (select array(select jsonb_object_keys(package_presets) order by 1)
     from public.system_settings where id = 1),
  array['cpu_1', 'cpu_2', 'gpu_1', 'gpu_2', 'mobo_1', 'ram_1']::text[],
  'package presets cover every listing preset');
select is(
  (select row(order_expiration_hours, preparing_expiration_hours, novice_completed_threshold,
              novice_active_limit, trusted_active_limit, checkout_recovery_enabled, is_maintenance)::text
     from public.system_settings where id = 1),
  row(48, 72, 3, 3, 10, true, false)::text,
  'deadlines, seller limits and flags match staging');

-- (b) A row that already exists, as on staging: the migration keeps it.
update public.system_settings set service_fee_pct = 0.07, envia_carrier = null, envia_service = null,
  envia_print_format = null, envia_print_size = null where id = 1;
select pg_temp.run_settings_migration();

select is((select count(*)::integer from public.system_settings), 1,
  'running it on a project that has the row adds no row');
select is((select service_fee_pct from public.system_settings where id = 1), 0.0700::numeric(5,4),
  'an existing row keeps its own commission');

select * from finish();
rollback;
