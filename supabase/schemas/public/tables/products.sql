CREATE TABLE "public"."products" (
  "id"          uuid                     NOT NULL DEFAULT gen_random_uuid(),
  "created_at"  timestamp with time zone NOT NULL DEFAULT now(),
  "name"        text                     NOT NULL,
  "description" text                     NOT NULL,
  "price_cents" bigint                   NOT NULL,
  "category"    text                     NOT NULL,
  "condition"   text                     NOT NULL,
  "usage"       text                     NOT NULL,
  "images"      text[]                   NOT NULL DEFAULT '{}'::text[],
  CONSTRAINT "products_pkey" PRIMARY KEY (id)
);

ALTER TABLE "public"."products"
  ENABLE ROW LEVEL SECURITY;

COMMENT ON TABLE "public"."products" IS 'Retention: kept forever: orders, disputes and reviews reference sold listings.';

ALTER TABLE "public"."products"
  ADD COLUMN "status" public.product_status NOT NULL DEFAULT 'pending_verification'::public.product_status;

ALTER TABLE "public"."products"
  ADD COLUMN "specifications" jsonb NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE "public"."products"
  ADD COLUMN "seller_id" uuid NOT NULL;

ALTER TABLE "public"."products"
  ADD COLUMN "views" integer NOT NULL DEFAULT 0;

ALTER TABLE "public"."products"
  ADD COLUMN "aspect_ratio" double precision NOT NULL DEFAULT 1.0;

ALTER TABLE "public"."products"
  ADD COLUMN "shipping_cost_cents" bigint NOT NULL DEFAULT 0;

ALTER TABLE "public"."products"
  ADD COLUMN "shipping_payer" text NOT NULL DEFAULT 'buyer'::text;

ALTER TABLE "public"."products"
  ADD COLUMN "origin_zip" text;

ALTER TABLE "public"."products"
  ADD COLUMN "package_preset" text;

ALTER TABLE "public"."products"
  ADD COLUMN "updated_at" timestamp WITH time zone NOT NULL DEFAULT now();

ALTER TABLE "public"."products"
  ADD COLUMN "reserved_at" timestamp WITH time zone;

ALTER TABLE "public"."products"
  ADD COLUMN "fts" tsvector;

ALTER TABLE "public"."products"
  ADD COLUMN "deleted_at" timestamp WITH time zone;

ALTER TABLE "public"."products"
  ADD COLUMN "publication_shipping_reserve_cents" bigint NOT NULL;

ALTER TABLE "public"."products"
  ADD COLUMN "publication_commission_rate" numeric(5,4) NOT NULL;

ALTER TABLE "public"."products"
  ADD COLUMN "publication_insurance_rate" numeric(5,4) NOT NULL;

ALTER TABLE "public"."products"
  ADD COLUMN "status_before_account_hold" public.product_status;

ALTER TABLE "public"."products"
  ADD COLUMN "admin_hide_audit_id" uuid;

ALTER TABLE "public"."products"
  ADD CONSTRAINT "product_publication_economics_snapshot_check"
    CHECK
    (((publication_shipping_reserve_cents >= 0) AND (publication_commission_rate >= (0)::numeric) AND (publication_commission_rate <= (1)::numeric) AND
    (publication_insurance_rate >= (0)::numeric) AND (publication_insurance_rate <= (1)::numeric)));

ALTER TABLE "public"."products"
  ADD CONSTRAINT "products_price_cents_check" CHECK (((price_cents >= 1000) AND (price_cents <= 50000000)));

ALTER TABLE "public"."products"
  ADD CONSTRAINT "products_shipping_cost_cents_check" CHECK ((shipping_cost_cents >= 0));

ALTER TABLE "public"."products"
  ADD CONSTRAINT "products_views_check" CHECK ((views >= 0));

ALTER TABLE "public"."products"
  ADD CONSTRAINT "products_aspect_ratio_check" CHECK ((aspect_ratio > (0)::double precision));

ALTER TABLE "public"."products"
  ADD CONSTRAINT "products_origin_zip_check" CHECK ((origin_zip ~ '^[0-9]{5}$'::text));

ALTER TABLE "public"."products"
  ADD CONSTRAINT "products_shipping_payer_check" CHECK ((shipping_payer = ANY (ARRAY['buyer'::text, 'seller'::text])));

ALTER TABLE "public"."products"
  ADD CONSTRAINT "products_category_fkey" FOREIGN KEY (category) REFERENCES public.category_configurations(category_name) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE "public"."products"
  ADD CONSTRAINT "products_seller_id_fkey" FOREIGN KEY (seller_id) REFERENCES public.profiles(id) ON DELETE CASCADE;

ALTER TABLE "public"."products"
  ADD CONSTRAINT "products_admin_hide_audit_id_fkey" FOREIGN KEY (admin_hide_audit_id) REFERENCES public.admin_audit_logs(id) ON DELETE RESTRICT;

CREATE INDEX idx_products_admin_hide_audit_id ON public.products USING btree (admin_hide_audit_id)
  WHERE (admin_hide_audit_id IS NOT NULL);

CREATE INDEX idx_products_fts ON public.products USING gin (fts);

CREATE INDEX idx_products_reserved_status_reserved_at ON public.products USING btree (status, reserved_at)
  WHERE (status = 'reserved'::public.product_status);

CREATE INDEX idx_products_specifications ON public.products USING gin (specifications);

CREATE INDEX ix_products_category ON public.products USING btree (category);

CREATE INDEX ix_products_seller_id ON public.products USING btree (seller_id);

CREATE TRIGGER tr_product_fts_update
  BEFORE INSERT OR UPDATE ON public.products
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_update_product_fts();

CREATE TRIGGER tr_product_verified_edit_guard
  BEFORE UPDATE ON public.products
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_owner_verified_edit();

CREATE TRIGGER trg_product_available_on_verify
  AFTER UPDATE OF status ON public.products
  FOR EACH ROW
  WHEN
    (((old.status = ANY (ARRAY['pending_verification'::public.product_status, 'in_review'::public.product_status])) AND (new.status =
    'verified'::public.product_status)))
  EXECUTE FUNCTION public.fn_tr_product_available_on_verify();

CREATE TRIGGER validate_product_publication_economics
  BEFORE INSERT OR UPDATE ON public.products
  FOR EACH ROW
  EXECUTE FUNCTION public.validate_product_publication_economics();

CREATE TRIGGER products_set_updated_at
  BEFORE UPDATE ON public.products
  FOR EACH ROW
  EXECUTE FUNCTION internal.fn_set_updated_at();

CREATE POLICY "products_delete_block" ON "public"."products"
  FOR DELETE
  TO "anon", "authenticated"
  USING (false);

CREATE POLICY "products_insert" ON "public"."products"
  FOR INSERT
  TO "authenticated"
  WITH
    CHECK
    (((( SELECT auth.uid() AS uid) = seller_id) AND (status = 'pending_verification'::public.product_status) AND (deleted_at IS NULL) AND
    (reserved_at IS NULL) AND (status_before_account_hold IS NULL) AND (admin_hide_audit_id IS NULL) AND ( SELECT public.fn_current_account_is_active() AS fn_current_account_is_active)));

CREATE POLICY "products_select_owner_or_admin" ON "public"."products"
  FOR SELECT
  TO "authenticated"
  USING (((seller_id = ( SELECT auth.uid() AS uid)) OR ( SELECT public.is_admin() AS is_admin)));

CREATE POLICY "products_update_owner_or_admin" ON "public"."products"
  FOR UPDATE
  TO "authenticated"
  USING
    ((( SELECT public.is_admin() AS is_admin) OR ((seller_id = ( SELECT auth.uid() AS uid)) AND (deleted_at IS NULL) AND (status = ANY (ARRAY['pending_verification'::public.product_status,
    'verified'::public.product_status,
    'hidden'::public.product_status, 'rejected'::public.product_status])) AND ( SELECT public.fn_current_account_is_active() AS fn_current_account_is_active))))
  WITH
    CHECK
    ((( SELECT public.is_admin() AS is_admin) OR ((seller_id = ( SELECT auth.uid() AS uid)) AND (status = ANY (ARRAY['pending_verification'::public.product_status, 'verified'::public.product_status,
    'hidden'::public.product_status])) AND (status_before_account_hold IS NULL) AND (admin_hide_audit_id IS NULL) AND ( SELECT public.fn_current_account_is_active() AS fn_current_account_is_active))));

REVOKE ALL ON TABLE "public"."products" FROM "anon", "authenticated";

GRANT INSERT, SELECT, UPDATE ON TABLE "public"."products" TO "authenticated";

GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE "public"."products" TO "service_role";

COMMENT ON COLUMN "public"."products"."status_before_account_hold" IS 'Listing status captured when the seller account was suspended or banned; restored and cleared when a suspension is lifted. NULL means no account hold is tracked.';

REVOKE ALL ON TABLE "public"."products" FROM "postgres";

GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE "public"."products" TO "postgres";

COMMENT ON COLUMN "public"."products"."admin_hide_audit_id" IS 'The PRODUCT_SOFT_DELETE audit row of the admin hide that set deleted_at; fn_admin_restore_product reads the previous status from it and clears it. NULL when the listing is not hidden by an admin. Clients can never set it (products_insert, products_update).';
