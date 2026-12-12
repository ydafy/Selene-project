-- Hand-written: the schema files hold structure, not rows (#930).
--
-- The system_settings row (id = 1) holds the rates, deadlines, seller limits
-- and Envia label settings that publication, checkout and label generation
-- read. Before this migration only supabase/seed.sql created it, so a project
-- built from migrations alone (production) had no row: no listing could be
-- published. The values are staging's on 2026-12-09. Rates live only in this
-- row (AGENTS.md, "Money and security rules"): change them later with an
-- update, never with a column default.
--
-- on conflict do nothing: a project that already has the row (staging) keeps
-- its values. listing_quote_reference_destination stays null, as on staging;
-- nothing reads it (#958).
insert into public.system_settings (
  id, is_maintenance, min_version_android, min_version_ios,
  service_fee_pct, insurance_rate, shipping_buffer_cents, package_presets,
  return_label_fee_cents, order_expiration_hours, preparing_expiration_hours,
  novice_completed_threshold, novice_active_limit, trusted_active_limit,
  envia_carrier, envia_service, envia_print_format, envia_print_size,
  listing_quote_reference_destination, checkout_recovery_enabled
) values (
  1, false, '1.0.0', '1.0.0',
  0.06, 0.012, 3000,
  '{
    "cpu_1": {"label": "Con Disipador (Caja Original)", "width": 15, "height": 15, "length": 15, "weight": 1, "category": "CPU"},
    "cpu_2": {"label": "Solo Procesador (Sin Disipador)", "width": 15, "height": 8, "length": 20, "weight": 1, "category": "CPU"},
    "gpu_1": {"label": "Dual-Fan (2 Ventiladores)", "width": 25, "height": 15, "length": 35, "weight": 3, "category": "GPU"},
    "gpu_2": {"label": "Triple-Fan (3 Ventiladores)", "width": 32, "height": 18, "length": 44, "weight": 5, "category": "GPU"},
    "ram_1": {"label": "Blister / Caja Plana", "width": 15, "height": 6, "length": 20, "weight": 1, "category": "RAM"},
    "mobo_1": {"label": "Caja Estándar (ATX / M-ATX)", "width": 30, "height": 10, "length": 38, "weight": 3, "category": "Motherboard"}
  }'::jsonb,
  30000, 48, 72,
  3, 3, 10,
  'paquetexpress', 'ground', 'PDF', 'STOCK_4X6',
  null, true
)
on conflict (id) do nothing;
