CREATE TABLE "public"."refunds" (
  "id"                        uuid                     NOT NULL DEFAULT gen_random_uuid(),
  "stripe_refund_id"          text                     NOT NULL,
  "stripe_payment_intent_id"  text                     NOT NULL,
  "amount_cents"              bigint                   NOT NULL,
  "purpose"                   public.refund_purpose    NOT NULL,
  "shipment_id"               uuid,
  "cancellation_operation_id" uuid,
  "dispute_id"                uuid,
  "status"                    public.refund_status     NOT NULL,
  "failure_reason"            text,
  "status_updated_at"         timestamp with time zone NOT NULL,
  "created_at"                timestamp with time zone NOT NULL DEFAULT now(),
  "recorded_seq"              bigint                   GENERATED ALWAYS AS IDENTITY NOT NULL,
  CONSTRAINT "refunds_pkey" PRIMARY KEY (id),
  CONSTRAINT "refunds_stripe_refund_id_key" UNIQUE (stripe_refund_id),
  CONSTRAINT "refunds_recorded_seq_key" UNIQUE (recorded_seq),
  CONSTRAINT "refunds_amount_cents_check" CHECK ((amount_cents > 0)),
  CONSTRAINT "refunds_failure_reason_only_failed" CHECK (((failure_reason IS NULL) OR (status = 'failed'::public.refund_status))),
  CONSTRAINT "refunds_purpose_owner"
    CHECK
    ((((purpose = ANY (ARRAY['cancellation'::public.refund_purpose, 'overdue_payout'::public.refund_purpose])) AND (shipment_id IS NOT NULL) AND
    (cancellation_operation_id IS NOT NULL) AND (cancellation_operation_id = shipment_id) AND (dispute_id IS NULL)) OR ((purpose = 'dispute'::public.refund_purpose) AND (shipment_id IS NOT NULL) AND
    (dispute_id IS NOT NULL) AND (cancellation_operation_id IS NULL)))),
  CONSTRAINT "refunds_shipment_id_fkey" FOREIGN KEY (shipment_id) REFERENCES public.shipments(id) ON DELETE RESTRICT,
  CONSTRAINT "refunds_cancellation_operation_id_fkey" FOREIGN KEY (cancellation_operation_id) REFERENCES public.shipment_cancellation_operations(shipment_id) ON DELETE RESTRICT,
  CONSTRAINT "refunds_dispute_id_fkey" FOREIGN KEY (dispute_id) REFERENCES public.disputes(id) ON DELETE RESTRICT
);

ALTER TABLE "public"."refunds"
  ENABLE ROW LEVEL SECURITY;

CREATE INDEX refunds_shipment_id_idx ON public.refunds USING btree (shipment_id);

CREATE INDEX refunds_cancellation_operation_id_idx ON public.refunds USING btree (cancellation_operation_id);

CREATE INDEX refunds_dispute_id_idx ON public.refunds USING btree (dispute_id);

CREATE UNIQUE INDEX refunds_one_live_per_cancellation_operation ON public.refunds USING btree (cancellation_operation_id)
  WHERE (status <> ALL (ARRAY['failed'::public.refund_status, 'canceled'::public.refund_status]));

CREATE UNIQUE INDEX refunds_one_live_per_dispute ON public.refunds USING btree (dispute_id)
  WHERE (status <> ALL (ARRAY['failed'::public.refund_status, 'canceled'::public.refund_status]));

CREATE TRIGGER trg_refunds_projection_only
  BEFORE DELETE OR UPDATE ON public.refunds
  FOR EACH ROW
  EXECUTE FUNCTION internal.fn_guard_refund_mutation();

CREATE TRIGGER trg_refunds_no_truncate
  BEFORE TRUNCATE ON public.refunds
  FOR EACH STATEMENT
  EXECUTE FUNCTION internal.fn_refuse_record_truncate();

COMMENT ON COLUMN "public"."refunds"."failure_reason" IS 'Stripe failure_reason, set only while status is failed.';

COMMENT ON COLUMN "public"."refunds"."recorded_seq" IS 'Insertion order, assigned by the database and never changed. An operation''s newest refund is the one with the highest recorded_seq, not the newest created_at: created_at is the inserting transaction''s start, so it can be older than an earlier insert''s, and it ties inside one transaction. Every writer of an operation''s refunds takes the operation lock first, so their inserts, and the values they draw, are serialized.';

COMMENT ON COLUMN "public"."refunds"."status" IS 'Projection of internal.refund_events: the to_status of the refund''s last event. Written only by internal.fn_append_refund_event.';

COMMENT ON COLUMN "public"."refunds"."stripe_payment_intent_id" IS 'The PaymentIntent the refund returns money from, as the writer validated it (for a cancellation, the frozen refund_request payment intent).';

COMMENT ON TABLE "public"."refunds" IS 'One row per Stripe refund of every path (docs/specs/money-core.md, "Refunds"). Kept forever as money history: the triggers refuse DELETE, TRUNCATE and any update but the status projection. At most one live (not failed or canceled) refund per owner. Retention: kept forever: money history.';

REVOKE ALL ON TABLE "public"."refunds" FROM "postgres";

GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE "public"."refunds" TO "postgres";

-- Only SECURITY DEFINER functions owned by postgres read or write refunds, as
-- shipment_cancellation_operations; clients read refund state through
-- fn_get_shipment_cancellation_summary.
REVOKE ALL ON TABLE "public"."refunds" FROM PUBLIC, "anon", "authenticated", "service_role";

-- The identity sequence of recorded_seq likewise: no role but its owner may draw from it or
-- setval it, since a value moved back would reorder an operation's refunds.
REVOKE ALL ON SEQUENCE "public"."refunds_recorded_seq_seq" FROM PUBLIC, "anon", "authenticated", "service_role";
