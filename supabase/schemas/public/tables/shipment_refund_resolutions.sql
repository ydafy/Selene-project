CREATE TABLE "public"."shipment_refund_resolutions" (
  "shipment_id" uuid                     NOT NULL,
  "refund_id"   uuid,
  "reference"   text                     NOT NULL,
  "resolved_by" uuid                     NOT NULL,
  "resolved_at" timestamp with time zone NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT "shipment_refund_resolutions_pkey" PRIMARY KEY (shipment_id),
  CONSTRAINT "shipment_refund_resolutions_reference_format"
    CHECK (((reference = btrim(reference)) AND ((char_length(reference) >= 1) AND (char_length(reference) <= 200)))),
  CONSTRAINT "shipment_refund_resolutions_shipment_id_fkey" FOREIGN KEY (shipment_id) REFERENCES public.shipment_cancellation_operations(shipment_id) ON DELETE RESTRICT,
  CONSTRAINT "shipment_refund_resolutions_refund_id_fkey" FOREIGN KEY (refund_id) REFERENCES public.refunds(id) ON DELETE RESTRICT,
  CONSTRAINT "shipment_refund_resolutions_resolved_by_fkey" FOREIGN KEY (resolved_by) REFERENCES public.profiles(id) ON DELETE RESTRICT
);

ALTER TABLE "public"."shipment_refund_resolutions"
  ENABLE ROW LEVEL SECURITY;

CREATE INDEX shipment_refund_resolutions_refund_id_idx ON public.shipment_refund_resolutions USING btree (refund_id)
  WHERE (refund_id IS NOT NULL);

CREATE INDEX shipment_refund_resolutions_resolved_by_idx ON public.shipment_refund_resolutions USING btree (resolved_by);

CREATE TRIGGER trg_shipment_refund_resolutions_final
  BEFORE DELETE OR UPDATE ON public.shipment_refund_resolutions
  FOR EACH ROW
  EXECUTE FUNCTION internal.fn_prevent_shipment_refund_resolution_mutation();

CREATE TRIGGER trg_shipment_refund_resolutions_no_truncate
  BEFORE TRUNCATE ON public.shipment_refund_resolutions
  FOR EACH STATEMENT
  EXECUTE FUNCTION internal.fn_refuse_record_truncate();

COMMENT ON COLUMN "public"."shipment_refund_resolutions"."reference" IS 'Admin-provided proof of the manual repayment (for example a SPEI tracking key), 1-200 characters, trimmed.';

COMMENT ON COLUMN "public"."shipment_refund_resolutions"."refund_id" IS 'The failed or canceled refund the admin repaid by hand; NULL for an escalated operation with no recorded refund.';

COMMENT ON TABLE "public"."shipment_refund_resolutions" IS 'An admin''s record that a failed or canceled cancellation refund, or an escalated operation without one, was repaid outside Stripe, once per operation, written by fn_resolve_shipment_cancellation_refund (docs/specs/money-core.md, "Escalation and manual repayment"). Final: the trigger refuses UPDATE and DELETE. Retention: kept forever: money history.';

REVOKE ALL ON TABLE "public"."shipment_refund_resolutions" FROM "postgres";

GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE "public"."shipment_refund_resolutions" TO "postgres";

-- Only SECURITY DEFINER functions owned by postgres read or write it, as
-- shipment_cancellation_operations.
REVOKE ALL ON TABLE "public"."shipment_refund_resolutions" FROM PUBLIC, "anon", "authenticated", "service_role";
