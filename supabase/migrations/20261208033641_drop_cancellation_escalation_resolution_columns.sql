ALTER TABLE "public"."shipment_cancellation_operations"
  DROP CONSTRAINT "shipment_cancellation_operatio_recovery_escalation_reason_check";

ALTER TABLE "public"."shipment_cancellation_operations"
  DROP CONSTRAINT "shipment_cancellation_operations_escalation_recorded";

ALTER TABLE "public"."shipment_cancellation_operations"
  DROP CONSTRAINT "shipment_cancellation_operations_refund_resolution_recorded";

ALTER TABLE "public"."shipment_cancellation_operations"
  DROP CONSTRAINT "shipment_cancellation_operations_refund_resolution_reference";

-- reason: test data only (L71 of #648); public.shipment_refund_escalations holds it and no function reads this column
-- squawk-ignore ban-drop-column
ALTER TABLE "public"."shipment_cancellation_operations" DROP COLUMN "recovery_escalated_at";

-- reason: test data only (L71 of #648); public.shipment_refund_escalations holds it and no function reads this column
-- squawk-ignore ban-drop-column
ALTER TABLE "public"."shipment_cancellation_operations" DROP COLUMN "recovery_escalation_reason";

-- reason: test data only (L71 of #648); public.shipment_refund_resolutions holds it and no function reads this column
-- squawk-ignore ban-drop-column
ALTER TABLE "public"."shipment_cancellation_operations" DROP COLUMN "refund_resolution_reference";

-- reason: test data only (L71 of #648); public.shipment_refund_resolutions holds it and no function reads this column
-- squawk-ignore ban-drop-column
ALTER TABLE "public"."shipment_cancellation_operations" DROP COLUMN "refund_resolved_at";

-- reason: test data only (L71 of #648); public.shipment_refund_resolutions holds it and no function reads this column
-- squawk-ignore ban-drop-column
ALTER TABLE "public"."shipment_cancellation_operations" DROP COLUMN "refund_resolved_by";
