CREATE TABLE "public"."shipments" (
  "id"        uuid NOT NULL DEFAULT gen_random_uuid(),
  "order_id"  uuid NOT NULL,
  "seller_id" uuid NOT NULL,
  CONSTRAINT "shipments_order_id_fkey" FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE RESTRICT,
  CONSTRAINT "shipments_pkey" PRIMARY KEY (id),
  CONSTRAINT "shipments_seller_id_fkey" FOREIGN KEY (seller_id) REFERENCES public.profiles(id) ON DELETE RESTRICT
);

ALTER TABLE "public"."shipments"
  ENABLE ROW LEVEL SECURITY;

COMMENT ON TABLE "public"."shipments" IS 'Retention: kept forever: money history (CFF art. 30, 5 years).';

ALTER TABLE "public"."shipments"
  ADD COLUMN "status" public.order_status NOT NULL DEFAULT 'paid'::public.order_status;

ALTER TABLE "public"."shipments"
  ADD COLUMN "origin_address" jsonb;

ALTER TABLE "public"."shipments"
  ADD COLUMN "tracking_number" text;

ALTER TABLE "public"."shipments"
  ADD COLUMN "label_url" text;

ALTER TABLE "public"."shipments"
  ADD COLUMN "carrier" text;

ALTER TABLE "public"."shipments"
  ADD COLUMN "envia_shipment_id" text;

ALTER TABLE "public"."shipments"
  ADD COLUMN "shipped_at" timestamp WITH time zone;

ALTER TABLE "public"."shipments"
  ADD COLUMN "delivered_at" timestamp WITH time zone;

ALTER TABLE "public"."shipments"
  ADD COLUMN "completed_at" timestamp WITH time zone;

ALTER TABLE "public"."shipments"
  ADD COLUMN "last_tracked_at" timestamp WITH time zone;

ALTER TABLE "public"."shipments"
  ADD COLUMN "return_tracking_number" text;

ALTER TABLE "public"."shipments"
  ADD COLUMN "return_label_url" text;

ALTER TABLE "public"."shipments"
  ADD COLUMN "created_at" timestamp WITH time zone NOT NULL DEFAULT now();

ALTER TABLE "public"."shipments"
  ADD COLUMN "updated_at" timestamp WITH time zone NOT NULL DEFAULT now();

ALTER TABLE "public"."shipments"
  ADD COLUMN "stripe_payment_intent_id" text;

ALTER TABLE "public"."shipments"
  ADD COLUMN "stripe_payout_id" text;

ALTER TABLE "public"."shipments"
  ADD COLUMN "shipping_evidence" jsonb;

ALTER TABLE "public"."shipments"
  ADD COLUMN "shipping_cost_cents" bigint NOT NULL DEFAULT 0;

ALTER TABLE "public"."shipments"
  ADD COLUMN "stripe_transfer_id" text;

ALTER TABLE "public"."shipments"
  ADD COLUMN "label_generation_state" text NOT NULL DEFAULT 'unclaimed'::text;

ALTER TABLE "public"."shipments"
  ADD COLUMN "claim_token" uuid;

ALTER TABLE "public"."shipments"
  ADD COLUMN "claim_expires_at" timestamp WITH time zone;

ALTER TABLE "public"."shipments"
  ADD COLUMN "service" text;

ALTER TABLE "public"."shipments"
  ADD COLUMN "print_format" text;

ALTER TABLE "public"."shipments"
  ADD COLUMN "print_size" text;

ALTER TABLE "public"."shipments"
  ADD COLUMN "label_provider_cost_cents" bigint;

ALTER TABLE "public"."shipments"
  ADD COLUMN "label_generated_at" timestamp WITH time zone;

ALTER TABLE "public"."shipments"
  ADD COLUMN "label_quote_carrier" text;

ALTER TABLE "public"."shipments"
  ADD COLUMN "label_quote_service" text;

ALTER TABLE "public"."shipments"
  ADD COLUMN "label_quote_cost_cents" bigint;

ALTER TABLE "public"."shipments"
  ADD COLUMN "label_quote_reference" text;

ALTER TABLE "public"."shipments"
  ADD COLUMN "label_quote_rated_at" timestamp WITH time zone;

ALTER TABLE "public"."shipments"
  ADD COLUMN "label_quote_input_hash" text;

ALTER TABLE "public"."shipments"
  ADD COLUMN "origin_address_id" uuid;

ALTER TABLE "public"."shipments"
  ADD COLUMN "buyer_confirmed_at" timestamp WITH time zone;

ALTER TABLE "public"."shipments"
  ADD COLUMN "closed_at" timestamp WITH time zone;

ALTER TABLE "public"."shipments"
  ADD CONSTRAINT "shipments_closed_at_terminal_check" CHECK (((closed_at IS NULL) OR (status = ANY (ARRAY['completed'::public.order_status, 'cancelled'::public.order_status, 'refunded'::public.order_status]))));

ALTER TABLE "public"."shipments"
  ADD CONSTRAINT "shipments_label_claim_check" CHECK (((label_generation_state = ANY (ARRAY['claimed'::text, 'generation_sent'::text, 'orphan_pending'::text])) = (claim_token IS
    NOT NULL)));

ALTER TABLE "public"."shipments"
  ADD CONSTRAINT "shipments_label_generation_state_check"
    CHECK
    ((label_generation_state = ANY (ARRAY['unclaimed'::text, 'claimed'::text, 'generation_sent'::text, 'retryable_rejected'::text, 'orphan_pending'::text, 'generated'::text])));

ALTER TABLE "public"."shipments"
  ADD CONSTRAINT "shipments_label_provider_cost_cents_check" CHECK (((label_provider_cost_cents IS NULL) OR (label_provider_cost_cents >= 0)));

ALTER TABLE "public"."shipments"
  ADD CONSTRAINT "shipments_shipping_cost_cents_check" CHECK ((shipping_cost_cents >= 0));

ALTER TABLE "public"."shipments"
  ADD CONSTRAINT "shipments_label_quote_cost_cents_check" CHECK (((label_quote_cost_cents IS NULL) OR (label_quote_cost_cents >= 0)));

ALTER TABLE "public"."shipments"
  ADD CONSTRAINT "shipments_stripe_payment_intent_id_check" CHECK ((stripe_payment_intent_id ~ '^pi_\S+$'::text));

ALTER TABLE "public"."shipments"
  ADD CONSTRAINT "shipments_origin_address_id_fkey" FOREIGN KEY (origin_address_id) REFERENCES public.addresses(id) ON DELETE RESTRICT;

CREATE INDEX idx_shipments_auto_completion_due ON public.shipments USING btree (delivered_at)
  WHERE ((status = 'delivered'::public.order_status) AND (buyer_confirmed_at IS NULL) AND (delivered_at IS NOT NULL));

CREATE INDEX idx_shipments_order_id ON public.shipments USING btree (order_id);

CREATE INDEX idx_shipments_origin_address_id ON public.shipments USING btree (origin_address_id);

CREATE INDEX idx_shipments_seller_id ON public.shipments USING btree (seller_id);

CREATE INDEX idx_shipments_stripe_payment_intent_id ON public.shipments USING btree (stripe_payment_intent_id)
  WHERE (stripe_payment_intent_id IS NOT NULL);

CREATE INDEX idx_shipments_stripe_transfer_id ON public.shipments USING btree (stripe_transfer_id)
  WHERE (stripe_transfer_id IS NOT NULL);

CREATE INDEX shipments_label_generation_state_idx ON public.shipments USING btree (label_generation_state)
  WHERE (label_generation_state = ANY (ARRAY['claimed'::text, 'orphan_pending'::text]));

CREATE INDEX shipments_closed_at_idx ON public.shipments USING btree (closed_at)
  WHERE (closed_at IS NOT NULL);

CREATE TRIGGER shipments_origin_snapshot_immutable
  BEFORE UPDATE ON public.shipments
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_shipment_origin_snapshot_mutation();

CREATE TRIGGER shipments_set_closed_at
  BEFORE INSERT OR UPDATE OF status, closed_at ON public.shipments
  FOR EACH ROW
  EXECUTE FUNCTION internal.fn_set_shipment_closed_at();

CREATE TRIGGER trg_shipments_status
  AFTER INSERT OR UPDATE OF status ON public.shipments
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_shipments_status_trigger();

CREATE POLICY "shipments_delete_block" ON "public"."shipments"
  FOR DELETE
  TO "anon", "authenticated"
  USING (false);

CREATE POLICY "shipments_insert_block" ON "public"."shipments"
  FOR INSERT
  TO "anon", "authenticated"
  WITH CHECK (false);

CREATE POLICY "shipments_select_participant_or_admin" ON "public"."shipments"
  FOR SELECT
  TO "authenticated"
  USING (((seller_id = ( SELECT auth.uid() AS uid)) OR (EXISTS ( SELECT 1
   FROM public.orders o
  WHERE ((o.id = shipments.order_id) AND (o.buyer_id = ( SELECT auth.uid() AS uid))))) OR ( SELECT public.is_admin() AS is_admin)));

GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE "public"."shipments" TO "service_role";

COMMENT ON COLUMN "public"."shipments"."closed_at" IS 'When the shipment entered completed, cancelled or refunded. Set by the shipments_set_closed_at trigger on every insert and every update of status or closed_at: kept while the shipment moves between those statuses, cleared if it leaves them, and never taken from the writer, so a direct write cannot backdate or forge it. NULL for shipments closed before #450 T4 (no backfill before go-live, odd/tasks/table-retention.md L16). The purge of shipment_tracking_events counts its 5 years from here.';

COMMENT ON COLUMN "public"."shipments"."stripe_payment_intent_id" IS 'Stripe PaymentIntent that paid this shipment, copied from its order. Without one the shipment has no payout path: fn_release_shipment_funds and fn_confirm_shipment_delivery refuse it (SHIPMENT_NOT_CONNECT).';

COMMENT ON COLUMN "public"."shipments"."stripe_payout_id" IS 'Stripe Payout ID when the seller''s Connect balance was transferred to their bank. NULL until release-connect-payout processes the completed shipment.';

COMMENT ON COLUMN "public"."shipments"."stripe_transfer_id" IS 'Stripe Transfer ID created by manual admin release moving platform funds to the seller Connect account, grouped under orders.stripe_transfer_group. NULL until release creates it; written exactly once.';

REVOKE ALL ON TABLE "public"."shipments" FROM "anon";

REVOKE ALL ON TABLE "public"."shipments" FROM "authenticated";

GRANT SELECT ON TABLE "public"."shipments" TO "authenticated";

REVOKE ALL ON TABLE "public"."shipments" FROM "postgres";

GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE "public"."shipments" TO "postgres";
