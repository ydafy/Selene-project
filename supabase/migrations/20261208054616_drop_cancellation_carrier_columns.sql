ALTER TABLE "public"."shipment_cancellation_operations"
  DROP CONSTRAINT "shipment_cancellation_operat_carrier_cancellation_outcome_check";

ALTER TABLE "public"."shipment_cancellation_operations"
  DROP CONSTRAINT "shipment_cancellation_operations_carrier_balance_date";

ALTER TABLE "public"."shipment_cancellation_operations"
  DROP CONSTRAINT "shipment_cancellation_operations_carrier_balance_no_loss";

ALTER TABLE "public"."shipment_cancellation_operations"
  DROP CONSTRAINT "shipment_cancellation_operations_carrier_outcome_recorded";

-- reason: test data only (L71 of #648); public.shipment_carrier_cancellations holds it and no function reads this column
-- squawk-ignore ban-drop-column
ALTER TABLE "public"."shipment_cancellation_operations" DROP COLUMN "carrier_balance_returned_at";

-- reason: test data only (L71 of #648); public.shipment_carrier_cancellations holds it and no function reads this column
-- squawk-ignore ban-drop-column
ALTER TABLE "public"."shipment_cancellation_operations" DROP COLUMN "carrier_balance_returned";

-- reason: test data only (L71 of #648); public.shipment_carrier_cancellations holds it and no function reads this column
-- squawk-ignore ban-drop-column
ALTER TABLE "public"."shipment_cancellation_operations" DROP COLUMN "carrier_cancellation_outcome";

-- reason: test data only (L71 of #648); public.shipment_carrier_cancellations holds it and no function reads this column
-- squawk-ignore ban-drop-column
ALTER TABLE "public"."shipment_cancellation_operations" DROP COLUMN "carrier_cancellation_recorded_at";
