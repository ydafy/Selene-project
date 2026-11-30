SET local check_function_bodies = off;

CREATE TABLE "public"."shipment_refund_escalations" (
  "shipment_id"  uuid                     NOT NULL,
  "reason"       text                     NOT NULL,
  "escalated_at" timestamp with time zone NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT "shipment_refund_escalations_pkey" PRIMARY KEY (shipment_id),
  CONSTRAINT "shipment_refund_escalations_reason_check" CHECK ((reason = ANY (ARRAY['refund_not_found'::text, 'refund_ambiguous'::text])))
);

ALTER TABLE "public"."shipment_refund_escalations"
  ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE "public"."shipment_refund_escalations" FROM "service_role", "anon", "authenticated";

CREATE TABLE "public"."shipment_refund_resolutions" (
  "shipment_id" uuid                     NOT NULL,
  "refund_id"   uuid,
  "reference"   text                     NOT NULL,
  "resolved_by" uuid                     NOT NULL,
  "resolved_at" timestamp with time zone NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT "shipment_refund_resolutions_pkey" PRIMARY KEY (shipment_id),
  CONSTRAINT "shipment_refund_resolutions_reference_format" CHECK (((reference = btrim(reference)) AND ((char_length(reference) >= 1) AND (char_length(reference) <= 200))))
);

ALTER TABLE "public"."shipment_refund_resolutions"
  ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE "public"."shipment_refund_resolutions" FROM "service_role", "anon", "authenticated";

CREATE OR REPLACE FUNCTION internal.fn_prevent_shipment_refund_resolution_mutation()
  RETURNS TRIGGER
  LANGUAGE plpgsql
  SET search_path TO ''
  AS $function$
BEGIN
  RAISE EXCEPTION 'shipment_refund_resolutions is final and immutable';
END;
$function$;

ALTER TABLE "public"."shipment_refund_escalations"
  ADD CONSTRAINT "shipment_refund_escalations_shipment_id_fkey" FOREIGN KEY (shipment_id) REFERENCES public.shipment_cancellation_operations(shipment_id) ON DELETE RESTRICT;

ALTER TABLE "public"."shipment_refund_resolutions"
  ADD CONSTRAINT "shipment_refund_resolutions_refund_id_fkey" FOREIGN KEY (refund_id) REFERENCES public.refunds(id) ON DELETE RESTRICT;

ALTER TABLE "public"."shipment_refund_resolutions"
  ADD CONSTRAINT "shipment_refund_resolutions_resolved_by_fkey" FOREIGN KEY (resolved_by) REFERENCES public.profiles(id) ON DELETE RESTRICT;

ALTER TABLE "public"."shipment_refund_resolutions"
  ADD CONSTRAINT "shipment_refund_resolutions_shipment_id_fkey" FOREIGN KEY (shipment_id) REFERENCES public.shipment_cancellation_operations(shipment_id) ON DELETE RESTRICT;

CREATE INDEX shipment_refund_resolutions_refund_id_idx ON public.shipment_refund_resolutions USING btree (refund_id)
  WHERE (refund_id IS NOT NULL);

CREATE INDEX shipment_refund_resolutions_resolved_by_idx ON public.shipment_refund_resolutions USING btree (resolved_by);

CREATE TRIGGER trg_shipment_refund_resolutions_final
  BEFORE DELETE OR UPDATE ON public.shipment_refund_resolutions
  FOR EACH ROW
  EXECUTE FUNCTION internal.fn_prevent_shipment_refund_resolution_mutation();

COMMENT ON COLUMN "public"."shipment_refund_escalations"."reason" IS 'Why recovery escalated: refund_not_found (no Stripe refund found) or refund_ambiguous (several found).';

COMMENT ON COLUMN "public"."shipment_refund_resolutions"."reference" IS 'Admin-provided proof of the manual repayment (for example a SPEI tracking key), 1-200 characters, trimmed.';

COMMENT ON COLUMN "public"."shipment_refund_resolutions"."refund_id" IS 'The failed or canceled refund the admin repaid by hand; NULL for an escalated operation with no recorded refund.';

COMMENT ON TABLE "public"."shipment_refund_escalations" IS 'When automatic recovery of a started cancellation refund gave up, once per operation, written by fn_escalate_shipment_cancellation (docs/specs/money-core.md, "Escalation and manual repayment"). The row stays as history after a resolution.';

COMMENT ON TABLE "public"."shipment_refund_resolutions" IS 'An admin''s record that a failed or canceled cancellation refund, or an escalated operation without one, was repaid outside Stripe, once per operation, written by fn_resolve_shipment_cancellation_refund (docs/specs/money-core.md, "Escalation and manual repayment"). Final: the trigger refuses UPDATE and DELETE.';

REVOKE ALL ON FUNCTION "internal"."fn_prevent_shipment_refund_resolution_mutation"() FROM PUBLIC;

REVOKE ALL ON TABLE "public"."shipment_refund_escalations" FROM "postgres";

GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE "public"."shipment_refund_escalations" TO "postgres";

REVOKE ALL ON TABLE "public"."shipment_refund_resolutions" FROM "postgres";

GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE "public"."shipment_refund_resolutions" TO "postgres";
