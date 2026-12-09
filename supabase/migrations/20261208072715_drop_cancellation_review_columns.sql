ALTER TABLE "public"."shipment_cancellation_operations"
  DROP CONSTRAINT "shipment_cancellation_operations_review_note_format";

ALTER TABLE "public"."shipment_cancellation_operations"
  DROP CONSTRAINT "shipment_cancellation_operations_review_reason_check";

ALTER TABLE "public"."shipment_cancellation_operations"
  DROP CONSTRAINT "shipment_cancellation_operations_review_recorded";

ALTER TABLE "public"."shipment_cancellation_operations"
  DROP CONSTRAINT "shipment_cancellation_operations_review_resolution_after_requir";

ALTER TABLE "public"."shipment_cancellation_operations"
  DROP CONSTRAINT "shipment_cancellation_operations_review_resolution_check";

ALTER TABLE "public"."shipment_cancellation_operations"
  DROP CONSTRAINT "shipment_cancellation_operations_review_resolution_recorded";

-- reason: test data only (L71 of #648); public.shipment_cancellation_reviews holds it and no function reads this column
-- squawk-ignore ban-drop-column
ALTER TABLE "public"."shipment_cancellation_operations" DROP COLUMN "review_reason";

-- reason: test data only (L71 of #648); public.shipment_cancellation_reviews holds it and no function reads this column
-- squawk-ignore ban-drop-column
ALTER TABLE "public"."shipment_cancellation_operations" DROP COLUMN "review_required_at";

-- reason: test data only (L71 of #648); public.shipment_cancellation_reviews holds it and no function reads this column
-- squawk-ignore ban-drop-column
ALTER TABLE "public"."shipment_cancellation_operations" DROP COLUMN "review_resolution_note";

-- reason: test data only (L71 of #648); public.shipment_cancellation_reviews holds it and no function reads this column
-- squawk-ignore ban-drop-column
ALTER TABLE "public"."shipment_cancellation_operations" DROP COLUMN "review_resolution";

-- reason: test data only (L71 of #648); public.shipment_cancellation_reviews holds it and no function reads this column
-- squawk-ignore ban-drop-column
ALTER TABLE "public"."shipment_cancellation_operations" DROP COLUMN "review_resolved_at";

-- reason: test data only (L71 of #648); public.shipment_cancellation_reviews holds it and no function reads this column
-- squawk-ignore ban-drop-column
ALTER TABLE "public"."shipment_cancellation_operations" DROP COLUMN "review_resolved_by";
