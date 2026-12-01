CREATE TYPE "public"."notification_event_kind" AS ENUM (
  'order.payment_confirmed',
  'shipment.cancelled',
  'shipment.refund_failed',
  'dispute.opened',
  'dispute.verdict',
  'product.approved',
  'product.approved_with_note',
  'product.rejected',
  'return.seller_evidence_submitted',
  'return.delivered',
  'product.available',
  'product.interest',
  'shipment.in_transit',
  'shipment.delivered',
  'shipment.funds_released',
  'shipment.refunded',
  'shipment.label_deadline',
  'shipment.payout_blocked'
);

COMMENT ON TYPE "public"."notification_event_kind" IS 'The one list of notification event kinds (#652): notifications.event_kind and push_event_policy.event_kind use it. To add a kind, add a value here.';
