DROP INDEX "public"."shipment_cancellation_operations_refund_id_key";

ALTER TABLE "public"."shipment_cancellation_operations"
  DROP CONSTRAINT "shipment_cancellation_operations_refund_recorded";

ALTER TABLE "public"."shipment_cancellation_operations"
  DROP CONSTRAINT "shipment_cancellation_operations_refund_status_check";

-- reason: test data only (L71 of #648); public.refunds holds the refund and no function reads this column
-- squawk-ignore ban-drop-column
ALTER TABLE "public"."shipment_cancellation_operations" DROP COLUMN "refund_failure_reason";

-- reason: test data only (L71 of #648); public.refunds holds the refund and no function reads this column
-- squawk-ignore ban-drop-column
ALTER TABLE "public"."shipment_cancellation_operations" DROP COLUMN "refund_id";

-- reason: test data only (L71 of #648); public.refunds holds the refund and no function reads this column
-- squawk-ignore ban-drop-column
ALTER TABLE "public"."shipment_cancellation_operations" DROP COLUMN "refund_status_updated_at";

-- reason: test data only (L71 of #648); public.refunds holds the refund and no function reads this column
-- squawk-ignore ban-drop-column
ALTER TABLE "public"."shipment_cancellation_operations" DROP COLUMN "refund_status";

COMMENT ON TABLE "public"."shipment_cancellation_operations" IS 'One durable cancellation identity per shipment. Claim/start RPCs own the fence; fn_record_shipment_cancellation_refund records the Stripe refund in public.refunds. TTL never clears external_started_at. Retention: kept forever: money history (CFF art. 30).';
