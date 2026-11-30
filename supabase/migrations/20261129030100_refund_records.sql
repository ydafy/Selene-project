SET local check_function_bodies = off;

CREATE TABLE "public"."refunds" (
  "id"                       uuid   NOT NULL DEFAULT gen_random_uuid(),
  "stripe_refund_id"         text   NOT NULL,
  "stripe_payment_intent_id" text   NOT NULL,
  "amount_cents"             bigint NOT NULL,
  CONSTRAINT "refunds_amount_cents_check" CHECK ((amount_cents > 0)),
  CONSTRAINT "refunds_pkey" PRIMARY KEY (id),
  CONSTRAINT "refunds_stripe_refund_id_key" UNIQUE (stripe_refund_id)
);

ALTER TABLE "public"."refunds"
  ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE "public"."refunds" FROM "service_role", "anon", "authenticated";

CREATE TYPE "public"."refund_purpose" AS ENUM (
  'cancellation',
  'overdue_payout',
  'dispute',
  'checkout_recovery'
);

ALTER TABLE "public"."refunds"
  ADD COLUMN "purpose" public.refund_purpose NOT NULL;

ALTER TABLE "public"."refunds"
  ADD COLUMN "shipment_id" uuid;

ALTER TABLE "public"."refunds"
  ADD COLUMN "cancellation_operation_id" uuid;

ALTER TABLE "public"."refunds"
  ADD COLUMN "dispute_id" uuid;

CREATE TYPE "public"."refund_status" AS ENUM (
  'pending',
  'requires_action',
  'succeeded',
  'failed',
  'canceled'
);

ALTER TABLE "public"."refunds"
  ADD COLUMN "status" public.refund_status NOT NULL;

ALTER TABLE "public"."refunds"
  ADD COLUMN "failure_reason" text;

ALTER TABLE "public"."refunds"
  ADD COLUMN "status_updated_at" timestamp WITH time zone NOT NULL;

ALTER TABLE "public"."refunds"
  ADD COLUMN "created_at" timestamp WITH time zone NOT NULL DEFAULT now();

CREATE OR REPLACE FUNCTION internal.fn_guard_refund_mutation()
  RETURNS TRIGGER
  LANGUAGE plpgsql
  SET search_path TO ''
  AS $function$
BEGIN
  -- A refund is money history: it is never deleted, and only its status
  -- projection (written by internal.fn_append_refund_event) changes.
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'refunds rows cannot be deleted';
  END IF;
  -- Every column but the projection, so a column added later is covered too.
  IF (to_jsonb(NEW) - ARRAY['status', 'failure_reason', 'status_updated_at'])
     IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'failure_reason', 'status_updated_at']) THEN
    RAISE EXCEPTION 'only status, failure_reason and status_updated_at of a refund can change';
  END IF;
  RETURN NEW;
END;
$function$;

ALTER TABLE "public"."refunds"
  ADD CONSTRAINT "refunds_cancellation_operation_id_fkey" FOREIGN KEY (cancellation_operation_id) REFERENCES public.shipment_cancellation_operations(shipment_id) ON DELETE RESTRICT;

ALTER TABLE "public"."refunds"
  ADD CONSTRAINT "refunds_dispute_id_fkey" FOREIGN KEY (dispute_id) REFERENCES public.disputes(id) ON DELETE RESTRICT;

ALTER TABLE "public"."refunds"
  ADD CONSTRAINT "refunds_failure_reason_only_failed" CHECK (((failure_reason IS NULL) OR (status = 'failed'::public.refund_status)));

ALTER TABLE "public"."refunds"
  ADD CONSTRAINT "refunds_purpose_owner" CHECK ((((purpose = ANY (ARRAY['cancellation'::public.refund_purpose, 'overdue_payout'::public.refund_purpose])) AND (shipment_id IS
    NOT NULL) AND (cancellation_operation_id IS
    NOT NULL) AND (cancellation_operation_id = shipment_id) AND (dispute_id IS NULL)) OR ((purpose = 'dispute'::public.refund_purpose) AND (shipment_id IS
    NOT NULL) AND (dispute_id IS NOT NULL) AND (cancellation_operation_id IS NULL))));

ALTER TABLE "public"."refunds"
  ADD CONSTRAINT "refunds_shipment_id_fkey" FOREIGN KEY (shipment_id) REFERENCES public.shipments(id) ON DELETE RESTRICT;

CREATE INDEX refunds_cancellation_operation_id_idx ON public.refunds USING btree (cancellation_operation_id);

CREATE INDEX refunds_dispute_id_idx ON public.refunds USING btree (dispute_id);

CREATE UNIQUE INDEX refunds_one_live_per_cancellation_operation ON public.refunds USING btree (cancellation_operation_id)
  WHERE (status <> ALL (ARRAY['failed'::public.refund_status, 'canceled'::public.refund_status]));

CREATE UNIQUE INDEX refunds_one_live_per_dispute ON public.refunds USING btree (dispute_id)
  WHERE (status <> ALL (ARRAY['failed'::public.refund_status, 'canceled'::public.refund_status]));

CREATE INDEX refunds_shipment_id_idx ON public.refunds USING btree (shipment_id);

CREATE TRIGGER trg_refunds_projection_only
  BEFORE DELETE OR UPDATE ON public.refunds
  FOR EACH ROW
  EXECUTE FUNCTION internal.fn_guard_refund_mutation();

COMMENT ON COLUMN "public"."refunds"."failure_reason" IS 'Stripe failure_reason, set only while status is failed.';

COMMENT ON COLUMN "public"."refunds"."status" IS 'Projection of internal.refund_events: the to_status of the refund''s last event. Written only by internal.fn_append_refund_event.';

COMMENT ON COLUMN "public"."refunds"."stripe_payment_intent_id" IS 'The PaymentIntent the refund returns money from, as the writer validated it (for a cancellation, the frozen refund_request payment intent).';

COMMENT ON TABLE "public"."refunds" IS 'One row per Stripe refund of every path (docs/specs/money-core.md, "Refunds"). Kept forever as money history: the trigger refuses DELETE and any update but the status projection. At most one live (not failed or canceled) refund per owner.';

REVOKE ALL ON FUNCTION "internal"."fn_guard_refund_mutation"() FROM PUBLIC;

REVOKE ALL ON TABLE "public"."refunds" FROM "postgres";

GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE "public"."refunds" TO "postgres";
