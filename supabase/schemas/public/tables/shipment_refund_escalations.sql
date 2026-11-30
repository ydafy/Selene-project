CREATE TABLE "public"."shipment_refund_escalations" (
  "shipment_id"  uuid                     NOT NULL,
  "reason"       text                     NOT NULL,
  "escalated_at" timestamp with time zone NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT "shipment_refund_escalations_pkey" PRIMARY KEY (shipment_id),
  CONSTRAINT "shipment_refund_escalations_reason_check" CHECK ((reason = ANY (ARRAY['refund_not_found'::text, 'refund_ambiguous'::text]))),
  CONSTRAINT "shipment_refund_escalations_shipment_id_fkey" FOREIGN KEY (shipment_id) REFERENCES public.shipment_cancellation_operations(shipment_id) ON DELETE RESTRICT
);

ALTER TABLE "public"."shipment_refund_escalations"
  ENABLE ROW LEVEL SECURITY;

CREATE TRIGGER trg_shipment_refund_escalations_written_once
  BEFORE DELETE OR UPDATE ON public.shipment_refund_escalations
  FOR EACH ROW
  EXECUTE FUNCTION internal.fn_refuse_record_change();

CREATE TRIGGER trg_shipment_refund_escalations_no_truncate
  BEFORE TRUNCATE ON public.shipment_refund_escalations
  FOR EACH STATEMENT
  EXECUTE FUNCTION internal.fn_refuse_record_truncate();

COMMENT ON COLUMN "public"."shipment_refund_escalations"."reason" IS 'Why recovery escalated: refund_not_found (no Stripe refund found) or refund_ambiguous (several found).';

COMMENT ON TABLE "public"."shipment_refund_escalations" IS 'When automatic recovery of a started cancellation refund gave up, once per operation, written by fn_escalate_shipment_cancellation (docs/specs/money-core.md, "Escalation and manual repayment"). The row stays as history after a resolution; triggers refuse UPDATE, DELETE and TRUNCATE. Retention: kept forever: money history.';

REVOKE ALL ON TABLE "public"."shipment_refund_escalations" FROM "postgres";

GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE "public"."shipment_refund_escalations" TO "postgres";

-- Only SECURITY DEFINER functions owned by postgres read or write it, as
-- shipment_cancellation_operations.
REVOKE ALL ON TABLE "public"."shipment_refund_escalations" FROM PUBLIC, "anon", "authenticated", "service_role";
