SET local check_function_bodies = off;

CREATE TABLE "public"."shipment_carrier_cancellations" (
  "shipment_id"         uuid                     NOT NULL,
  "outcome"             text                     NOT NULL,
  "recorded_at"         timestamp with time zone NOT NULL DEFAULT clock_timestamp(),
  "balance_returned"    boolean,
  "balance_returned_at" timestamp with time zone,
  CONSTRAINT "shipment_carrier_cancellations_balance_consistent" CHECK (((outcome = 'accepted'::text) = (balance_returned IS NOT NULL))),
  CONSTRAINT "shipment_carrier_cancellations_balance_date" CHECK (((balance_returned_at IS NULL) OR (balance_returned IS TRUE))),
  CONSTRAINT "shipment_carrier_cancellations_outcome_check" CHECK ((outcome = ANY (ARRAY['accepted'::text, 'refused'::text, 'ambiguous'::text]))),
  CONSTRAINT "shipment_carrier_cancellations_pkey" PRIMARY KEY (shipment_id)
);

ALTER TABLE "public"."shipment_carrier_cancellations"
  ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE "public"."shipment_carrier_cancellations" FROM "service_role", "anon", "authenticated";

CREATE OR REPLACE FUNCTION internal.fn_assert_shipment_carrier_balance (
  p_shipment_id uuid
)
  RETURNS void
  LANGUAGE plpgsql
  SET search_path TO ''
  AS $function$
DECLARE
  v_operation public.shipment_cancellation_operations%ROWTYPE;
  v_carrier public.shipment_carrier_cancellations%ROWTYPE;
BEGIN
  -- The two rules the operation's carrier_balance_consistent and
  -- carrier_balance_no_loss CHECKs held while the carrier and review columns
  -- lived on it. They read three tables, so every writer of the label loss or
  -- the carrier row calls this while it holds the operation lock.
  SELECT * INTO STRICT v_operation FROM public.shipment_cancellation_operations
    WHERE shipment_id = p_shipment_id;
  SELECT * INTO v_carrier FROM public.shipment_carrier_cancellations
    WHERE shipment_id = p_shipment_id;

  -- A label loss without an accepted carrier cancellation needs an approved
  -- review or an overdue payout refund.
  IF v_operation.label_cost_loss_cents IS NOT NULL
     AND v_carrier.outcome IS DISTINCT FROM 'accepted'
     AND v_operation.source IS DISTINCT FROM 'admin_overdue_payout'
     AND NOT EXISTS (SELECT 1 FROM public.shipment_cancellation_reviews
       WHERE shipment_id = p_shipment_id AND resolution = 'refund_approved') THEN
    RAISE EXCEPTION 'CARRIER_BALANCE_CONSISTENT' USING ERRCODE = 'check_violation';
  END IF;
  -- A returned carrier balance means Selene lost nothing on the label (a NULL
  -- loss passed the CHECK too).
  IF v_carrier.balance_returned IS TRUE AND v_operation.label_cost_loss_cents <> 0 THEN
    RAISE EXCEPTION 'CARRIER_BALANCE_NO_LOSS' USING ERRCODE = 'check_violation';
  END IF;
END;
$function$;

ALTER TABLE "public"."shipment_carrier_cancellations"
  ADD CONSTRAINT "shipment_carrier_cancellations_shipment_id_fkey" FOREIGN KEY (shipment_id) REFERENCES public.shipment_cancellation_operations(shipment_id) ON DELETE RESTRICT;

CREATE TRIGGER trg_shipment_carrier_cancellations_no_truncate
  BEFORE TRUNCATE ON public.shipment_carrier_cancellations
  FOR EACH STATEMENT
  EXECUTE FUNCTION internal.fn_refuse_record_truncate();

COMMENT ON COLUMN "public"."shipment_carrier_cancellations"."balance_returned" IS 'Whether the carrier returned the label cost (Envia balanceReturned). Set exactly when the outcome is accepted; label cancellation and label money returned are separate facts.';

COMMENT ON COLUMN "public"."shipment_carrier_cancellations"."balance_returned_at" IS 'When the carrier returned the label cost (Envia balanceReturnDate). Only with balance_returned true; may stay NULL if the carrier gave no date.';

COMMENT ON COLUMN "public"."shipment_carrier_cancellations"."outcome" IS 'What the carrier answered to the label cancellation: accepted, refused or ambiguous. Only accepted lets a preparing-timeout refund start without an approved review.';

COMMENT ON FUNCTION "internal"."fn_assert_shipment_carrier_balance"(uuid) IS 'Raises CARRIER_BALANCE_CONSISTENT when an operation keeps a label loss without an accepted carrier cancellation, an approved review or the overdue payout source, and CARRIER_BALANCE_NO_LOSS when a returned carrier balance has a label loss other than 0 or NULL (SQLSTATE 23514). The caller holds the shipment and operation locks.';

COMMENT ON TABLE "public"."shipment_carrier_cancellations" IS 'The carrier''s answer to the label cancellation of a preparing-timeout cancellation operation, written once by fn_record_shipment_carrier_cancellation (docs/specs/money-core.md, "Carrier cancellation, review, and late carrier activity"). The trigger refuses TRUNCATE. Retention: kept forever: money history.';

REVOKE ALL ON FUNCTION "internal"."fn_assert_shipment_carrier_balance"(uuid) FROM PUBLIC;

REVOKE ALL ON TABLE "public"."shipment_carrier_cancellations" FROM "postgres";

GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE "public"."shipment_carrier_cancellations" TO "postgres";
