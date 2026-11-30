CREATE TABLE "public"."shipment_carrier_cancellations" (
  "shipment_id"         uuid                     NOT NULL,
  "outcome"             text                     NOT NULL,
  "recorded_at"         timestamp with time zone NOT NULL DEFAULT clock_timestamp(),
  "balance_returned"    boolean,
  "balance_returned_at" timestamp with time zone,
  CONSTRAINT "shipment_carrier_cancellations_pkey" PRIMARY KEY (shipment_id),
  CONSTRAINT "shipment_carrier_cancellations_outcome_check" CHECK ((outcome = ANY (ARRAY['accepted'::text, 'refused'::text, 'ambiguous'::text]))),
  CONSTRAINT "shipment_carrier_cancellations_balance_consistent" CHECK (((outcome = 'accepted'::text) = (balance_returned IS NOT NULL))),
  CONSTRAINT "shipment_carrier_cancellations_balance_date" CHECK (((balance_returned_at IS NULL) OR (balance_returned IS TRUE))),
  CONSTRAINT "shipment_carrier_cancellations_shipment_id_fkey" FOREIGN KEY (shipment_id) REFERENCES public.shipment_cancellation_operations(shipment_id) ON DELETE RESTRICT
);

ALTER TABLE "public"."shipment_carrier_cancellations"
  ENABLE ROW LEVEL SECURITY;

CREATE TRIGGER trg_shipment_carrier_cancellations_written_once
  BEFORE DELETE OR UPDATE ON public.shipment_carrier_cancellations
  FOR EACH ROW
  EXECUTE FUNCTION internal.fn_refuse_record_change();

CREATE TRIGGER trg_shipment_carrier_cancellations_no_truncate
  BEFORE TRUNCATE ON public.shipment_carrier_cancellations
  FOR EACH STATEMENT
  EXECUTE FUNCTION internal.fn_refuse_record_truncate();

COMMENT ON COLUMN "public"."shipment_carrier_cancellations"."balance_returned" IS 'Whether the carrier returned the label cost (Envia balanceReturned). Set exactly when the outcome is accepted; label cancellation and label money returned are separate facts.';

COMMENT ON COLUMN "public"."shipment_carrier_cancellations"."balance_returned_at" IS 'When the carrier returned the label cost (Envia balanceReturnDate). Only with balance_returned true; may stay NULL if the carrier gave no date.';

COMMENT ON COLUMN "public"."shipment_carrier_cancellations"."outcome" IS 'What the carrier answered to the label cancellation: accepted, refused or ambiguous. Only accepted lets a preparing-timeout refund start without an approved review.';

COMMENT ON TABLE "public"."shipment_carrier_cancellations" IS 'The carrier''s answer to the label cancellation of a preparing-timeout cancellation operation, written once by fn_record_shipment_carrier_cancellation (docs/specs/money-core.md, "Carrier cancellation, review, and late carrier activity"). Triggers refuse UPDATE, DELETE and TRUNCATE. Retention: kept forever: money history.';

REVOKE ALL ON TABLE "public"."shipment_carrier_cancellations" FROM "postgres";

GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE "public"."shipment_carrier_cancellations" TO "postgres";

-- Only SECURITY DEFINER functions owned by postgres read or write it, as
-- shipment_cancellation_operations.
REVOKE ALL ON TABLE "public"."shipment_carrier_cancellations" FROM PUBLIC, "anon", "authenticated", "service_role";
