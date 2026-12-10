ALTER TABLE "public"."shipment_cancellation_operations"
  DROP CONSTRAINT "shipment_cancellation_operations_late_activity_ack_after_activi";

ALTER TABLE "public"."shipment_cancellation_operations"
  DROP CONSTRAINT "shipment_cancellation_operations_late_activity_ack_note_format";

ALTER TABLE "public"."shipment_cancellation_operations"
  DROP CONSTRAINT "shipment_cancellation_operations_late_activity_ack_recorded";

ALTER TABLE "public"."shipment_cancellation_operations"
  DROP CONSTRAINT "shipment_cancellation_operations_late_activity_after_start";

ALTER TABLE "public"."shipment_cancellation_operations"
  DROP CONSTRAINT "shipment_cancellation_operations_late_activity_recorded";

-- reason: test data only (L71 of #648); public.shipment_late_carrier_activities holds it and no function reads this column
-- squawk-ignore ban-drop-column
ALTER TABLE "public"."shipment_cancellation_operations" DROP COLUMN "late_carrier_activity_acknowledged_at";

-- reason: test data only (L71 of #648); public.shipment_late_carrier_activities holds it and no function reads this column
-- squawk-ignore ban-drop-column
ALTER TABLE "public"."shipment_cancellation_operations" DROP COLUMN "late_carrier_activity_acknowledged_by";

-- reason: test data only (L71 of #648); public.shipment_late_carrier_activities holds it and no function reads this column
-- squawk-ignore ban-drop-column
ALTER TABLE "public"."shipment_cancellation_operations" DROP COLUMN "late_carrier_activity_acknowledged_note";

-- reason: test data only (L71 of #648); public.shipment_late_carrier_activities holds it and no function reads this column
-- squawk-ignore ban-drop-column
ALTER TABLE "public"."shipment_cancellation_operations" DROP COLUMN "late_carrier_activity_at";

-- reason: test data only (L71 of #648); public.shipment_late_carrier_activities holds it and no function reads this column
-- squawk-ignore ban-drop-column
ALTER TABLE "public"."shipment_cancellation_operations" DROP COLUMN "late_carrier_activity_event_type";
