CREATE TABLE "public"."shipment_cancellation_operations" (
  "shipment_id"                      uuid                     NOT NULL,
  "order_id"                         uuid                     NOT NULL,
  "operation_key"                    text                     GENERATED ALWAYS AS (('cancel_shipment_'::text || (shipment_id)::text)) STORED,
  "source"                           text                     NOT NULL,
  "actor_id"                         uuid,
  "reason"                           text                     NOT NULL,
  "claim_token"                      uuid                     NOT NULL,
  "claim_expires_at"                 timestamp with time zone NOT NULL,
  "external_started_at"              timestamp with time zone,
  "created_at"                       timestamp with time zone NOT NULL DEFAULT now(),
  "refund_request"                   jsonb,
  "cancellation_loss_cents"          bigint,
  "label_cost_loss_cents"            bigint,
  "late_carrier_activity_at"         timestamp with time zone,
  CONSTRAINT "shipment_cancellation_operations_cancellation_loss_cents_check" CHECK ((cancellation_loss_cents >= 0)),
  CONSTRAINT "shipment_cancellation_operations_check" CHECK ((((source = ANY (ARRAY['buyer'::text, 'seller'::text, 'admin_overdue_payout'::text])) AND (actor_id IS
    NOT NULL)) OR ((source = ANY (ARRAY['paid_timeout'::text, 'preparing_timeout'::text])) AND (actor_id IS NULL)))),
  CONSTRAINT "shipment_cancellation_operations_label_cost_loss_cents_check" CHECK ((label_cost_loss_cents >= 0)),
  CONSTRAINT "shipment_cancellation_operations_late_activity_after_start" CHECK (((late_carrier_activity_at IS NULL) OR (external_started_at IS NOT NULL))),
  CONSTRAINT "shipment_cancellation_operations_order_id_fkey" FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE RESTRICT,
  CONSTRAINT "shipment_cancellation_operations_pkey" PRIMARY KEY (shipment_id),
  CONSTRAINT "shipment_cancellation_operations_reason_check" CHECK ((length(btrim(reason)) > 0)),
  CONSTRAINT "shipment_cancellation_operations_source_check" CHECK ((source = ANY (ARRAY['buyer'::text, 'seller'::text, 'paid_timeout'::text, 'preparing_timeout'::text, 'admin_overdue_payout'::text]))),
  CONSTRAINT "shipment_cancellation_operations_shipment_id_fkey" FOREIGN KEY (shipment_id) REFERENCES public.shipments(id) ON DELETE RESTRICT
);

ALTER TABLE "public"."shipment_cancellation_operations"
  ENABLE ROW LEVEL SECURITY;

ALTER TABLE "public"."shipment_cancellation_operations"
  ADD COLUMN "late_carrier_activity_event_type" public.shipment_tracking_event_type;

ALTER TABLE "public"."shipment_cancellation_operations"
  ADD COLUMN "late_carrier_activity_acknowledged_at" timestamp WITH time zone;

ALTER TABLE "public"."shipment_cancellation_operations"
  ADD COLUMN "late_carrier_activity_acknowledged_by" uuid;

ALTER TABLE "public"."shipment_cancellation_operations"
  ADD COLUMN "late_carrier_activity_acknowledged_note" text;

ALTER TABLE "public"."shipment_cancellation_operations"
  ADD CONSTRAINT "shipment_cancellation_operations_late_activity_ack_after_activi" CHECK (((late_carrier_activity_acknowledged_at IS NULL) OR (late_carrier_activity_at IS
    NOT NULL)));

ALTER TABLE "public"."shipment_cancellation_operations"
  ADD CONSTRAINT "shipment_cancellation_operations_late_activity_ack_note_format"
    CHECK
    (((late_carrier_activity_acknowledged_note IS NULL) OR ((late_carrier_activity_acknowledged_note = btrim(late_carrier_activity_acknowledged_note)) AND
    ((char_length(late_carrier_activity_acknowledged_note) >= 1) AND (char_length(late_carrier_activity_acknowledged_note) <= 200)))));

ALTER TABLE "public"."shipment_cancellation_operations"
  ADD CONSTRAINT "shipment_cancellation_operations_late_activity_ack_recorded"
    CHECK
    ((((late_carrier_activity_acknowledged_at IS NULL) = (late_carrier_activity_acknowledged_by IS NULL)) AND ((late_carrier_activity_acknowledged_at IS NULL) =
    (late_carrier_activity_acknowledged_note IS NULL))));

ALTER TABLE "public"."shipment_cancellation_operations"
  ADD CONSTRAINT "shipment_cancellation_operations_late_activity_recorded" CHECK (((late_carrier_activity_at IS NULL) = (late_carrier_activity_event_type IS NULL)));

CREATE INDEX shipment_cancellation_operations_order_id_idx ON public.shipment_cancellation_operations USING btree (order_id);

COMMENT ON COLUMN "public"."shipment_cancellation_operations"."cancellation_loss_cents" IS 'Frozen proportional actual Stripe fee loss for the later DB cancellation. NULL means reconciliation was unavailable, not zero.';

COMMENT ON COLUMN "public"."shipment_cancellation_operations"."external_started_at" IS 'Write-ahead fence set before a possible external call. Not proof of Stripe success. Once set, no claim or repeated start authorizes another call, regardless of lease expiry.';

COMMENT ON COLUMN "public"."shipment_cancellation_operations"."label_cost_loss_cents" IS 'Label cost Selene lost on this cancellation, in cents, computed by SQL: 0 when the balance was returned, shipments.label_provider_cost_cents when it was not. An admin_overdue_payout refund of a delivered shipment records shipments.label_provider_cost_cents when it completes (#549). NULL means unknown or label not cancelled, not zero. Separate from cancellation_loss_cents (Stripe fee loss) and from the buyer refund.';

COMMENT ON COLUMN "public"."shipment_cancellation_operations"."late_carrier_activity_acknowledged_at" IS 'When an admin acknowledged the carrier activity recorded after the refund started. Set once by fn_acknowledge_shipment_late_carrier_activity; NULL together with the by and note columns.';

COMMENT ON COLUMN "public"."shipment_cancellation_operations"."late_carrier_activity_acknowledged_by" IS 'Admin profile that acknowledged it. Kept together with late_carrier_activity_acknowledged_at.';

COMMENT ON COLUMN "public"."shipment_cancellation_operations"."late_carrier_activity_acknowledged_note" IS 'Admin-provided note, 1-200 characters, trimmed. Kept together with late_carrier_activity_acknowledged_at.';

COMMENT ON COLUMN "public"."shipment_cancellation_operations"."late_carrier_activity_at" IS 'When the first carrier scan that would have advanced the shipment arrived after the refund started. Set once by fn_record_tracking_event; NULL together with late_carrier_activity_event_type. The shipment status is not changed by the scan.';

COMMENT ON COLUMN "public"."shipment_cancellation_operations"."late_carrier_activity_event_type" IS 'Event type of that first scan. Kept together with late_carrier_activity_at.';

COMMENT ON COLUMN "public"."shipment_cancellation_operations"."refund_request" IS 'Exact server-reconstructed Stripe refund params, frozen atomically with external_started_at. Not a refund result; existing B1.1 fences are never reopened.';

COMMENT ON TABLE "public"."shipment_cancellation_operations" IS 'One durable cancellation identity per shipment. Claim/start RPCs own the fence; fn_record_shipment_cancellation_refund records the Stripe refund in public.refunds. TTL never clears external_started_at. Retention: kept forever: money history (CFF art. 30).';

REVOKE ALL ON TABLE "public"."shipment_cancellation_operations" FROM "postgres";

GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE "public"."shipment_cancellation_operations" TO "postgres";

REVOKE ALL ON TABLE "public"."shipment_cancellation_operations" FROM "anon", "authenticated", "service_role";
