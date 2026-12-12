CREATE TABLE "public"."system_settings" (
  "id"                                         integer                  NOT NULL,
  "is_maintenance"                             boolean                  NOT NULL DEFAULT false,
  "min_version_android"                        text                     NOT NULL DEFAULT '1.0.0'::text,
  "min_version_ios"                            text                     NOT NULL DEFAULT '1.0.0'::text,
  "service_fee_pct"                            numeric(5,4)                  NOT NULL,
  "insurance_rate"                             numeric(5,4)                  NOT NULL,
  "updated_at"                                 timestamp with time zone NOT NULL DEFAULT now(),
  "shipping_buffer_cents"                      integer                  NOT NULL,
  "package_presets"                            jsonb                    NOT NULL DEFAULT
    '{"cpu_1": {"width": 15, "height": 15, "length": 15, "weight": 1}, "cpu_2": {"width": 15, "height": 10, "length": 20, "weight": 1}, "gpu_1": {"width": 30, "height": 20, "length": 41, "weight": 5}, "ram_1": {"width": 15, "height": 15, "length": 15, "weight": 1}, "ram_2": {"width": 15, "height": 10, "length": 20, "weight": 1}, "mobo_1": {"width": 30, "height": 15, "length": 46, "weight": 5}}'::jsonb,
  "return_label_fee_cents"                     integer                  NOT NULL,
  "order_expiration_hours"                     integer                  NOT NULL DEFAULT 48,
  "preparing_expiration_hours"                 integer                  NOT NULL DEFAULT 96,
  "novice_completed_threshold"                 integer                  NOT NULL DEFAULT 3,
  "novice_active_limit"                        integer                  NOT NULL DEFAULT 3,
  "trusted_active_limit"                       integer                  NOT NULL DEFAULT 10,
  "envia_carrier"                              text,
  "envia_service"                              text,
  "envia_print_format"                         text,
  "envia_print_size"                           text,
  "listing_quote_reference_destination"        jsonb,
  "checkout_recovery_enabled"                  boolean                  NOT NULL DEFAULT false,
  "payouts_paused"                             boolean                  NOT NULL DEFAULT false,
  "payouts_paused_reason"                      text,
  "payouts_paused_at"                          timestamp with time zone,
  "payouts_paused_by"                          uuid,
  CONSTRAINT "system_settings_envia_tuple_check"
    CHECK
    ((((envia_carrier IS NULL) AND (envia_service IS NULL) AND (envia_print_format IS NULL) AND (envia_print_size IS NULL) AND (listing_quote_reference_destination IS NULL)) OR
    ((envia_carrier = 'paquetexpress'::text) AND (lower(regexp_replace(btrim(envia_service), '\s+'::text, ' '::text, 'g'::text)) = 'ground'::text) AND (length(TRIM(BOTH FROM
    envia_print_format)) > 0) AND (length(TRIM(BOTH FROM envia_print_size)) > 0) AND (jsonb_typeof(listing_quote_reference_destination) = 'object'::text) AND
    (listing_quote_reference_destination ?& ARRAY['name'::text, 'phone'::text, 'street'::text, 'number'::text, 'district'::text, 'city'::text, 'state'::text, 'country'::text,
    'postalCode'::text]) AND (length(TRIM(BOTH FROM (listing_quote_reference_destination ->> 'name'::text))) > 0) AND
    (length(TRIM(BOTH FROM (listing_quote_reference_destination ->> 'phone'::text))) > 0) AND (length(TRIM(BOTH FROM (listing_quote_reference_destination ->> 'street'::text))) > 0)
    AND (length(TRIM(BOTH FROM (listing_quote_reference_destination ->> 'number'::text))) > 0) AND
    (length(TRIM(BOTH FROM (listing_quote_reference_destination ->> 'district'::text))) > 0) AND
    (length(TRIM(BOTH FROM (listing_quote_reference_destination ->> 'city'::text))) > 0) AND (length(TRIM(BOTH FROM (listing_quote_reference_destination ->> 'state'::text))) > 0)
    AND (upper((listing_quote_reference_destination ->> 'state'::text)) <> 'MX'::text) AND ((listing_quote_reference_destination ->> 'country'::text) = 'MX'::text) AND
    ((listing_quote_reference_destination ->> 'postalCode'::text) ~ '^[0-9]{5}$'::text)))),
  CONSTRAINT "system_settings_active_limits_check" CHECK ((trusted_active_limit >= novice_active_limit)),
  CONSTRAINT "system_settings_id_check" CHECK ((id = 1)),
  CONSTRAINT "system_settings_novice_active_limit_check" CHECK ((novice_active_limit >= 0)),
  CONSTRAINT "system_settings_novice_completed_threshold_check" CHECK ((novice_completed_threshold >= 0)),
  CONSTRAINT "system_settings_order_expiration_hours_check" CHECK ((order_expiration_hours > 0)),
  CONSTRAINT "system_settings_payouts_paused_by_fkey" FOREIGN KEY (payouts_paused_by) REFERENCES public.profiles(id) ON DELETE RESTRICT,
  CONSTRAINT "system_settings_payouts_pause_details_check"
    CHECK
    ((((payouts_paused = true) AND (payouts_paused_reason IS NOT NULL) AND (payouts_paused_at IS NOT NULL) AND (payouts_paused_by IS NOT NULL)) OR
    ((payouts_paused = false) AND (payouts_paused_reason IS NULL) AND (payouts_paused_at IS NULL) AND (payouts_paused_by IS NULL)))),
  CONSTRAINT "system_settings_preparing_expiration_hours_check" CHECK ((preparing_expiration_hours > 0)),
  CONSTRAINT "system_settings_return_label_fee_cents_check" CHECK ((return_label_fee_cents >= 0)),
  CONSTRAINT "system_settings_shipping_buffer_cents_check" CHECK ((shipping_buffer_cents >= 0)),
  CONSTRAINT "system_settings_pkey" PRIMARY KEY (id),
  CONSTRAINT "system_settings_rates_check"
    CHECK
    (((service_fee_pct >= (0)::numeric) AND (service_fee_pct <= (1)::numeric) AND (insurance_rate >= (0)::numeric) AND (insurance_rate <= (1)::numeric)))
);

ALTER TABLE "public"."system_settings"
  ENABLE ROW LEVEL SECURITY;

COMMENT ON TABLE "public"."system_settings" IS 'Retention: bounded: configuration.';

-- Required by the foreign key index lint (tests/database/foreign_key_indexes.test.sql).
CREATE INDEX ix_system_settings_payouts_paused_by ON public.system_settings USING btree (payouts_paused_by) WHERE (payouts_paused_by IS NOT NULL);

CREATE TRIGGER system_settings_set_updated_at
  BEFORE UPDATE ON public.system_settings
  FOR EACH ROW
  EXECUTE FUNCTION internal.fn_set_updated_at();

CREATE POLICY "system_settings_read" ON "public"."system_settings"
  FOR SELECT
  TO "anon", "authenticated"
  USING (true);

REVOKE ALL ON TABLE "public"."system_settings" FROM "anon", "authenticated";

-- Clients read only the columns the app selects (useSystemConfig and the
-- publish flow; id is the filter). One cached query serves the guest guard and
-- signed-in screens, so anon gets the same list. The Envia reference address
-- stays server-only (#305, #309).
GRANT SELECT ("id", "insurance_rate", "is_maintenance", "min_version_android", "min_version_ios", "order_expiration_hours", "package_presets", "preparing_expiration_hours", "service_fee_pct", "shipping_buffer_cents") ON TABLE "public"."system_settings" TO "anon";

GRANT SELECT ("id", "insurance_rate", "is_maintenance", "min_version_android", "min_version_ios", "order_expiration_hours", "package_presets", "preparing_expiration_hours", "service_fee_pct", "shipping_buffer_cents") ON TABLE "public"."system_settings" TO "authenticated";

GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE "public"."system_settings" TO "service_role";

COMMENT ON COLUMN "public"."system_settings"."service_fee_pct" IS 'Legacy/Selene marketplace commission percentage. In Stripe Connect checkout this is a seller-side deduction, not a buyer charge.';

COMMENT ON COLUMN "public"."system_settings"."payouts_paused" IS 'Emergency pause for money sent to sellers (#777). While true, release-connect-payout and resume-pending-payouts create no Stripe transfer or payout: fn_claim_awaiting_balance_payout_run claims no run, and fn_begin_payout_create_fence, fn_begin_manual_payout_create_fence and fn_begin_shipment_transfer raise PAYOUTS_PAUSED. It does not cancel a Stripe call whose claim, fence or transfer begin committed before the pause did; wait for it, then check. Server-only; admins change it through fn_admin_set_payouts_pause.';

COMMENT ON COLUMN "public"."system_settings"."shipping_buffer_cents" IS 'Seller-side logistics buffer in centavos used by seller earnings estimates. Buyer does not pay seller shipping in Stripe Connect checkout.';

REVOKE ALL ON TABLE "public"."system_settings" FROM "postgres";

GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE "public"."system_settings" TO "postgres";
