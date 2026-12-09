-- The system_settings row (id = 1) comes from a migration, not from the seed
-- (#930): a project built from migrations alone, such as production, has the
-- rates, limits and Envia label settings before anything is published. The
-- seed no longer inserts it. This file reads the row before any fixture runs.
-- Runs against the local database only: `supabase start`, then `bun run test:db`.
begin;
select plan(8);

select is((select count(*)::integer from public.system_settings), 1,
  'the migrations create exactly one system_settings row');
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

select * from finish();
rollback;
