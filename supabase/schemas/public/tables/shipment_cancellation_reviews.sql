CREATE TABLE "public"."shipment_cancellation_reviews" (
  "id"              uuid                     NOT NULL DEFAULT gen_random_uuid(),
  "shipment_id"     uuid                     NOT NULL,
  "reason"          text                     NOT NULL,
  "required_at"     timestamp with time zone NOT NULL DEFAULT clock_timestamp(),
  "resolution"      text,
  "resolved_at"     timestamp with time zone,
  "resolved_by"     uuid,
  "resolution_note" text,
  CONSTRAINT "shipment_cancellation_reviews_pkey" PRIMARY KEY (id),
  CONSTRAINT "shipment_cancellation_reviews_reason_check" CHECK ((reason = ANY (ARRAY['tracking_unknown'::text, 'carrier_refused'::text, 'carrier_ambiguous'::text]))),
  CONSTRAINT "shipment_cancellation_reviews_resolution_check" CHECK ((resolution = ANY (ARRAY['refund_approved'::text, 'closed_no_refund'::text]))),
  CONSTRAINT "shipment_cancellation_reviews_resolution_recorded"
    CHECK
    ((((resolution IS NULL) = (resolved_at IS NULL)) AND ((resolution IS NULL) = (resolved_by IS NULL)) AND ((resolution IS NULL) = (resolution_note IS NULL)))),
  CONSTRAINT "shipment_cancellation_reviews_resolved_after_required" CHECK (((resolved_at IS NULL) OR (resolved_at >= required_at))),
  CONSTRAINT "shipment_cancellation_reviews_note_format"
    CHECK
    (((resolution_note IS NULL) OR ((resolution_note = btrim(resolution_note)) AND ((char_length(resolution_note) >= 1) AND (char_length(resolution_note) <= 500))))),
  CONSTRAINT "shipment_cancellation_reviews_shipment_id_fkey" FOREIGN KEY (shipment_id) REFERENCES public.shipment_cancellation_operations(shipment_id) ON DELETE RESTRICT,
  CONSTRAINT "shipment_cancellation_reviews_resolved_by_fkey" FOREIGN KEY (resolved_by) REFERENCES public.profiles(id) ON DELETE RESTRICT
);

ALTER TABLE "public"."shipment_cancellation_reviews"
  ENABLE ROW LEVEL SECURITY;

CREATE INDEX shipment_cancellation_reviews_shipment_id_idx ON public.shipment_cancellation_reviews USING btree (shipment_id);

CREATE UNIQUE INDEX shipment_cancellation_reviews_one_open ON public.shipment_cancellation_reviews USING btree (shipment_id)
  WHERE (resolution IS NULL);

CREATE INDEX shipment_cancellation_reviews_resolved_by_idx ON public.shipment_cancellation_reviews USING btree (resolved_by)
  WHERE (resolved_by IS NOT NULL);

CREATE TRIGGER trg_shipment_cancellation_reviews_final
  BEFORE DELETE OR UPDATE ON public.shipment_cancellation_reviews
  FOR EACH ROW
  EXECUTE FUNCTION internal.fn_guard_shipment_cancellation_review_mutation();

CREATE TRIGGER trg_shipment_cancellation_reviews_no_truncate
  BEFORE TRUNCATE ON public.shipment_cancellation_reviews
  FOR EACH STATEMENT
  EXECUTE FUNCTION internal.fn_refuse_record_truncate();

COMMENT ON COLUMN "public"."shipment_cancellation_reviews"."reason" IS 'Why the preparing-timeout cancellation needs an admin: tracking_unknown, carrier_refused or carrier_ambiguous.';

COMMENT ON COLUMN "public"."shipment_cancellation_reviews"."required_at" IS 'When the operation was marked for carrier review. While the resolution is NULL the claim raises SHIPMENT_CANCELLATION_UNDER_REVIEW.';

COMMENT ON COLUMN "public"."shipment_cancellation_reviews"."resolution" IS 'Final admin decision: refund_approved (the next run may start the refund) or closed_no_refund (the claim raises SHIPMENT_CANCELLATION_REVIEW_CLOSED). Set once by fn_resolve_shipment_cancellation_review.';

COMMENT ON COLUMN "public"."shipment_cancellation_reviews"."resolution_note" IS 'Admin-provided reason for the decision, 1-500 characters, trimmed. Kept together with the resolution.';

COMMENT ON TABLE "public"."shipment_cancellation_reviews" IS 'One row per carrier review of a preparing-timeout cancellation operation, at most one open per operation (docs/specs/money-core.md, "Carrier cancellation, review, and late carrier activity"). A resolution is final: the triggers refuse any update of a resolved row, any DELETE and TRUNCATE. Retention: kept forever: money history.';

REVOKE ALL ON TABLE "public"."shipment_cancellation_reviews" FROM "postgres";

GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE "public"."shipment_cancellation_reviews" TO "postgres";

-- Only SECURITY DEFINER functions owned by postgres read or write it, as
-- shipment_cancellation_operations.
REVOKE ALL ON TABLE "public"."shipment_cancellation_reviews" FROM PUBLIC, "anon", "authenticated", "service_role";
