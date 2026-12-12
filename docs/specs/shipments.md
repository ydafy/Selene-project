---
status: draft
verified: 2026-12-09
sources:
  - 'supabase/schemas/public/tables/shipments.sql'
  - 'supabase/schemas/public/functions/fn_cancel_shipment.sql'
  - 'supabase/schemas/public/functions/fn_confirm_shipment_delivery.sql'
  - 'supabase/schemas/public/functions/fn_create_shipments_from_single_payment.sql'
  - 'supabase/schemas/public/functions/fn_cron_dispute_payout_timeout.sql'
  - 'supabase/schemas/public/functions/fn_cron_dispute_shipping_timeout.sql'
  - 'supabase/schemas/public/functions/fn_cron_return_delivery_timeout.sql'
  - 'supabase/schemas/public/functions/fn_mark_return_delivered.sql'
  - 'supabase/schemas/public/functions/fn_mark_shipment_delivered.sql'
  - 'supabase/schemas/public/functions/fn_record_dispute_refund.sql'
  - 'supabase/schemas/public/functions/fn_record_tracking_event.sql'
  - 'supabase/schemas/public/functions/fn_release_shipment_funds.sql'
  - 'supabase/functions/_shared/envia/envia-tracking.ts'
  - 'supabase/functions/_shared/envia/envia-webhook-verify.ts'
  - 'supabase/functions/_shared/cancellation/refund-basis.ts'
  - 'supabase/functions/auto-cancel-orders/**'
  - 'supabase/functions/auto-cancel-preparing/**'
  - 'supabase/functions/cancel-order/**'
  - 'supabase/functions/complete-delivered-shipments/**'
  - 'supabase/functions/envia-webhook/**'
  - 'supabase/functions/generate-shipping-label/**'
  - 'supabase/functions/get-shipping-quote/**'
  - 'supabase/functions/resolve-dispute-refund/**'
  - 'supabase/functions/stripe-webhooks/handler.ts'
  - 'supabase/functions/track-shipments/**'
  - 'apps/frontend/src/app/profile/orders/\[id\].tsx'
  - 'apps/frontend/src/app/profile/orders/summary/\[id\].tsx'
  - 'apps/frontend/src/features/orders/components/order-action-card.tsx'
  - 'apps/frontend/src/features/orders/components/order-shipment-card.tsx'
  - 'apps/frontend/src/features/orders/hooks/use-cancellation-settings.ts'
  - 'apps/frontend/src/features/orders/hooks/use-order-actions.ts'
  - 'apps/frontend/src/features/orders/hooks/use-shipments.ts'
  - 'apps/frontend/src/features/orders/logic/cancellation-settings.ts'
---

# Spec: Multi-Seller Shipment Architecture

> **Source of Truth** — generated from SDD `complete-shipment-migration` (archived 2026-05-29)

---

## Overview

Shipments are the central entity for multi-seller orders. Each order can have N shipments, one per purchased product (checkout rejects anything else with `ONE_PRODUCT_PER_SHIPMENT_REQUIRED`). Every shipment has its own tracking, label, carrier, and dispute lifecycle. The order status is **derived** from its shipments via `fn_shipments_status_trigger`.

## Requirements

### Requirement: Shipment-Scoped Dispute and Report Context

The system MUST preserve `shipment_id` through order/report navigation and dispute creation flows for multi-seller safety.

#### Scenario: Buyer opens dispute from shipment context

- GIVEN an order with multiple seller shipments
- WHEN buyer starts dispute/report from a shipment action
- THEN the request includes `order_id` and `shipment_id`

#### Scenario: Missing shipment context

- GIVEN dispute/report request contains only `order_id`
- WHEN validation executes
- THEN the system SHALL reject the request as invalid context

### Requirement: Seller Resolution Uses Shipment Ownership

The system MUST derive dispute seller context from `shipments.seller_id` for the provided `shipment_id` and MUST NOT infer seller from `order.items[0]`.

#### Scenario: Correct seller is selected in multi-seller order

- GIVEN one order containing shipments from seller A and seller B
- WHEN a dispute is created for seller B shipment
- THEN seller B is recorded as dispute seller

#### Scenario: Shipment does not belong to order

- GIVEN `shipment_id` does not belong to the provided `order_id`
- WHEN dispute creation is requested
- THEN the system SHALL reject creation and MUST NOT persist dispute data

### Requirement: Verified Review Identity Contract

The system MUST preserve shipment-safe review identity as `(reviewer_id, shipment_id, product_id)`. A valid verified-purchase attribution MUST reference a product that belongs to the shipment being reviewed.

#### Scenario: Shipment-safe identity for a completed purchase

- GIVEN a buyer completed delivery for a shipment item
- WHEN a review is created for that item
- THEN review identity is represented by `(reviewer_id, shipment_id, product_id)`
- AND verified attribution is tied to that shipment-product linkage

#### Scenario: Invalid or missing linkage

- GIVEN a review record lacks valid shipment-product linkage
- WHEN profile trust badges are evaluated
- THEN the record MUST NOT be treated as a verified purchase

### Requirement: Public-Profile Dependency and Eligibility Guard

Shipment-level `canReview` remains the eligibility source for buyer review flows. Until the separate orders/multi-seller review-creation fix is complete, consumers SHOULD treat this identity contract as the target dependency and MUST NOT introduce fallback attribution logic that can mis-assign seller trust signals.

#### Scenario: Current dependency state

- GIVEN the orders/multi-seller creation fix is not yet complete
- WHEN a capability documents verified-purchase behavior
- THEN it references shipment-level `canReview` and the target identity tuple as the contract-safe dependency

#### Scenario: Unsafe fallback attempt

- GIVEN an implementation attempts order-first fallback attribution
- WHEN shipment-safe linkage cannot be proven
- THEN the behavior is rejected for verified-purchase trust signaling

### Requirement: V1 Shipment-Scoped Identity vs V2 Per-Product Reviews

The current V1 implementation ships ONE review per shipment, scoped to the shipment's first product (`currentShipment.items[0].product_id`). This is intentionally narrower than the long-term V2 contract, which will allow ONE review per product within a shipment. Both versions MUST preserve the `(reviewer_id, shipment_id, product_id)` identity tuple and MUST NOT fall back to `order.items[0]` attribution, which is the multi-seller mis-assignment bug.

#### Scenario: V1 single review per shipment

- GIVEN a completed shipment with one or more products
- WHEN the buyer submits a review from the order detail
- THEN the review is scoped to `currentShipment.id` and `currentShipment.items[0].product_id`
- AND only ONE review may be created per shipment for that buyer

#### Scenario: V2 one review per product within a shipment

- GIVEN the per-product review expansion is delivered
- WHEN a shipment contains multiple products
- THEN the buyer may submit one review per `(shipment_id, product_id)` pair
- AND the verified-purchase badge continues to require the full identity tuple

#### Scenario: No order-first fallback

- GIVEN any review-creation flow (V1 or V2)
- WHEN shipment-safe product identity is unavailable
- THEN the implementation MUST NOT substitute `order.items[0]` and MUST leave `shipment_id`/`product_id` null

## Acceptance Criteria

- `openDispute` contract includes `shipment_id`.
- Report and dispute routes reject missing/invalid shipment scope.
- Dispute seller mapping is shipment-based, not order-first-item based.
- Shipments capture the platform `stripe_payment_intent_id` and `stripe_transfer_id`.
- Allocation correlation fields are present before marking the shipment `paid`.
- `stripe_transfer_id` is written exactly once during admin release.
- Manual cancellation is shipment-scoped with explicit `shipmentId`.
- Buyer/seller cancellation eligibility limited to own `paid` shipments.
- `preparing` cancellation remains cron-only via `preparing_expiration_hours` timeout.
- Stripe refunds use per-shipment explicit amount, idempotency key, and caller-role metadata.
- `system_settings.is_maintenance` gates the manual cancel endpoint.
- SLA cancellation/preparing timers read from live `system_settings` values.
- Auto-cancel crons use shared buyer-paid refund basis excluding seller-paid shipping.
- Seller-paid shipping excluded from refund calculations; refund capped at remaining refundable amount.

### Requirement: Shipment Records Stripe Settlement References

The system MUST persist Stripe settlement references on each shipment for single-charge multi-seller checkout and future refund/dispute/release flows.

#### Scenario: Shipment created from platform payment success

- GIVEN a successful single-charge PaymentIntent for an order with two sellers
- WHEN shipments are created
- THEN each shipment stores the platform `stripe_payment_intent_id`
- AND `stripe_transfer_id` remains null until the admin release creates the transfer

#### Scenario: Shipment receives transfer on manual release

- GIVEN a completed shipment without `stripe_transfer_id`
- WHEN admin release creates the seller transfer
- THEN the shipment stores the returned `stripe_transfer_id`
- AND the transfer is grouped under the order-level `transfer_group`

### Requirement: Shipments Expose Allocation Correlation Fields

The system MUST store per-shipment allocation fields that correlate the shipment to the order-level charge and seller settlement.

#### Scenario: Shipment allocation is persisted at payment success

- GIVEN shipments are created from a single-charge order
- WHEN allocation is computed
- THEN each shipment stores `shipping_cost_cents` and links to order_items with `commission_amount_cents`, `shipping_amount_cents`, `shipping_payer`, and `net_payout_cents`
- AND the shipment transitions to `paid` only after allocation persistence succeeds

### Requirement: Manual Cancellation is Shipment-Scoped

The Edge Function `cancel-order` is a legacy name. Manual cancellation MUST be shipment-scoped and MUST NOT be whole-order.

#### Scenario: Buyer cancels from shipment detail

- GIVEN a `paid` shipment at `/profile/orders/[id]?shipment_id=shp_123`
- WHEN the buyer confirms cancellation
- THEN the payload includes `orderId` and `shipmentId`
- AND only the referenced shipment is cancelled and refunded

#### Scenario: Missing shipment scope

- GIVEN a manual request with `orderId` but no `shipmentId`
- WHEN the backend validates
- THEN it rejects with 422 and performs no cancellation or refund

### Requirement: Manual Cancellation Eligibility

The system MUST allow buyer manual cancellation only for `paid` shipments. The system MUST allow seller manual cancellation only for the seller's own `paid` shipment. `preparing` cancellation MUST remain cron-only by `preparing_expiration_hours` timeout.

#### Scenario: Paid shipment cancels

- GIVEN a shipment with `status='paid'`
- WHEN the buyer triggers manual cancel
- THEN the shipment is cancelled and a partial refund is issued

#### Scenario: Non-cancelable shipment states

- GIVEN a shipment in `preparing`, `shipped`, `delivered`, `completed`, or dispute/refunded state
- WHEN the buyer triggers manual cancel
- THEN the request is rejected and routed to dispute/support

#### Scenario: Seller cancels own paid shipment

- GIVEN a seller views their own `paid` shipment
- WHEN the seller confirms cancellation
- THEN the shipment is cancelled and refunded

#### Scenario: Seller attempts cancel on non-owned or non-paid shipment

- GIVEN a seller views a shipment they do not own, or a shipment not in `paid`
- WHEN the seller attempts to trigger cancel
- THEN the CTA is hidden and any direct request is rejected

### Requirement: Stripe Shipment Refund Safety

The system MUST issue Stripe refunds shipment-only with explicit partial amount equal to the shipment subtotal plus that shipment's proportional share of the grossed-up buyer-paid fee, and MUST persist the platform's proportional share of `orders.actual_stripe_fee_cents` as `orders.cancellation_loss_cents`. It MUST block or alert if `stripe_transfer_id` exists. Refund metadata MUST include `shipment_id`, `order_id`, caller role, reason, and `seguro_share_cents`.
(Previously: refund amount used the legacy ungrossed buyer-paid fee and did not persist Stripe loss.)

#### Scenario: Partial refund amount

- GIVEN a `paid` shipment
- WHEN the refund is created
- THEN the amount equals the shipment subtotal plus its proportional share of the grossed-up buyer-paid fee
- AND it never includes seller-paid shipping
- AND a single-shipment cancellation equals the original charge amount
- AND `cancellation_loss_cents` is set to the proportional actual fee share when available
- AND the idempotency key is `cancel_shipment_{shipmentId}`

#### Scenario: Remaining refundable cap

- GIVEN a payment with a known remaining refundable amount
- WHEN the computed refund would exceed that cap
- THEN the endpoint rejects before Stripe is called with a clear refund-cap error

#### Scenario: Transfer already exists

- GIVEN a shipment with `stripe_transfer_id IS NOT NULL`
- WHEN cancellation is requested
- THEN the system logs a CRITICAL alert and refuses the refund

#### Scenario: Refund metadata

- GIVEN a valid shipment cancellation refund
- WHEN the refund is created
- THEN metadata includes `shipment_id`, `order_id`, caller role, reason, and `seguro_share_cents`

### Requirement: Emergency Maintenance Stop

The system MUST block the manual cancellation endpoint when `system_settings.is_maintenance` is true, before any mutation.

#### Scenario: Maintenance mode

- GIVEN `system_settings.is_maintenance = true`
- WHEN a buyer submits a manual cancellation request
- THEN the endpoint returns a maintenance error and performs no mutation

### Requirement: Settings-Driven SLA Copy

SLA notices MUST read `order_expiration_hours` and `preparing_expiration_hours` from `system_settings` via `useSystemConfig`; only fallback values may be hardcoded. The unboxing/video notice MUST remain visible when eligible.

#### Scenario: SLA timer uses live settings

- GIVEN the buyer views the order detail SLA notice
- WHEN `useSystemConfig` returns configured hours
- THEN the notice uses those values

#### Scenario: Unboxing notice remains

- GIVEN the buyer is eligible for the unboxing/video safety notice
- WHEN the SLA notice is rendered
- THEN the unboxing notice remains visible and is not replaced

### Requirement: Shipment-Scoped Cron Regression

The `auto-cancel-orders` and `auto-cancel-preparing` crons MUST remain shipment-scoped, continue using `order_expiration_hours` and `preparing_expiration_hours`, and MUST compute refund amount from the grossed-up buyer-paid fee while persisting cancellation loss when reconciled.
(Previously: cron refund amount was computed from the legacy fee and did not persist loss.)

#### Scenario: Cron processes one shipment

- GIVEN a multi-shipment order where one shipment times out
- WHEN the cron runs
- THEN only the timed-out shipment is cancelled and refunded
- AND the refund amount uses the grossed-up buyer-paid fee
- AND `cancellation_loss_cents` is set when the actual fee is reconciled

## ADDED Requirements

### Requirement: Cancellation Loss Persistence

The system MUST compute and persist `orders.cancellation_loss_cents` as the cancelling shipment's proportional share of `orders.actual_stripe_fee_cents`. If `actual_stripe_fee_cents` is NULL, the loss MUST be NULL.

#### Scenario: Reconciled actual fee

- GIVEN an order with two equal shipments and `actual_stripe_fee_cents` of 20,000
- WHEN one shipment is cancelled
- THEN `cancellation_loss_cents` is set to 10,000

#### Scenario: Unreconciled actual fee

- GIVEN an order with `actual_stripe_fee_cents` NULL
- WHEN a shipment is cancelled
- THEN `cancellation_loss_cents` is NULL
- AND the buyer refund is still issued in full

### Requirement: Cancellation Verification

Tests MUST verify frontend scope wiring, backend unsafe state rejection, Stripe refund behavior, settings-driven SLA copy, and no cross-shipment mutation.

#### Scenario: Unsafe state rejection

- GIVEN a request to cancel a `shipped` shipment
- WHEN the backend validates
- THEN it returns 422 and makes no Stripe refund

## Core Design

### Order ↔ Shipment Relationship

- One `order` → N `shipments` (one per purchased product/listing)
- Each `order_item` belongs to exactly one distinct `shipment`
- Order status is computed: lowest-priority exception → highest-progress shipment
  - Priority: `dispute > refunded > cancelled > refunded_cancelled`
  - Progress: `paid < preparing < shipped < delivered`
  - All completed → `completed`

### Shipment Status Flow

```
paid → preparing → shipped → delivered → completed
         ↓           ↓
      cancelled   refunded / dispute
```

### Shipment Data Model

```typescript
interface Shipment {
  id: string;
  order_id: string;
  seller_id: string;
  status:
    | 'paid'
    | 'preparing'
    | 'shipped'
    | 'delivered'
    | 'completed'
    | 'cancelled'
    | 'refunded';
  tracking_number: string | null;
  label_url: string | null;
  carrier: string | null;
  origin_address: Json;
  envia_shipment_id: string | null;
  delivered_at: timestamp | null;
  created_at: timestamp;
  updated_at: timestamp;
}
```

---

## RLS Policies (shipments)

| Policy                                  | Operation | Condition                                                                                             |
| --------------------------------------- | --------- | ----------------------------------------------------------------------------------------------------- |
| `shipments_select_participant_or_admin` | SELECT    | `seller_id = (select auth.uid())`, or the order's `buyer_id` via a subquery, or `(select is_admin())` |
| `shipments_insert_block`                | INSERT    | `false`                                                                                               |
| `shipments_delete_block`                | DELETE    | `false`                                                                                               |

Clients hold only SELECT on `shipments` (`supabase/tests/database/client_grants.test.sql`); every write goes through Edge Functions and RPCs with server credentials.

---

## Edge Functions

### get-shipping-quote

Accepts:

```typescript
{
  items: Array<{ originZip: string; packageId: string; price: number; sellerId: string }>;
  destinationZip?: string;
}
```

Returns:

```typescript
{
  rates: Record<string, ShippingOption[] | null>;
}
// key = sellerId, null = Envia API failed for that origin
```

- Rates one package per product shipment using that shipment's origin, immutable buyer destination, dimensions, and declared value.
- Accepts only exactly one Paquetexpress ground MXN option; no cheapest-rate or carrier/service fallback is permitted.
- Partial failure model: a failed product shipment rate does not authorize label generation for that shipment or any other shipment.

### generate-shipping-label

Accepts:

```typescript
{ shipmentId: string; originAddress: AddressObject; shippingEvidence: { images: string[] } }
```

The seller calls it from the Prepare screen (`/profile/orders/prepare/[id]`). Checkout never buys a label.

Validates:

- Shipment exists and `status = 'paid'`
- `tracking_number IS NULL`
- Caller is the shipment's seller (`shipment.seller_id = auth.uid()`); an admin cannot generate the label
- Anti-fraud: the seller's active shipments stay below a limit from `system_settings`. A seller with fewer than `novice_completed_threshold` completed shipments gets `novice_active_limit`; any other seller gets `trusted_active_limit`. Reaching the limit returns 429.
- Exact Envia rate evidence exists or is persisted before generation, and is solely Paquetexpress ground in MXN

Updates atomically: `shipments.status = 'preparing'`, `tracking_number`, `label_url`, `carrier`, accepted quote evidence, immutable input hash, and non-negative integer `label_provider_cost_cents`

### envia-webhook

Envia sends a signed `tracking.simple` webhook for each carrier event. The webhook is the main tracking path. `track-shipments` only reconciles events the webhook missed. The function runs with `verify_jwt = false`.

- `verifyEnviaWebhook` (`supabase/functions/_shared/envia/envia-webhook-verify.ts`) checks `X-Webhook-Signature`, a `v1=` HMAC-SHA256 of `${timestamp}.${event}.${rawBody}`. The secret is `ENVIA_WEBHOOK_SECRET_PROD` or `ENVIA_WEBHOOK_SECRET_SANDBOX`, as `ENVIA_MODE` selects. A missing or wrong signature, or an `X-Webhook-Timestamp` more than 5 minutes from now, gets 401 `INVALID_SIGNATURE`.
- An event other than `tracking.simple`, or a request without `X-Webhook-Id`, gets 400 `INVALID_WEBHOOK_EVENT`.
- `fn_claim_envia_webhook_delivery` claims the delivery by `X-Webhook-Id` and the SHA-256 of the body. A repeated delivery gets 200 and is not processed again. The same id with a different body gets 409 `DELIVERY_PAYLOAD_CONFLICT`.
- A new delivery gets 200 at once, and the function records the event in the background. The tracking number must match exactly one shipment `tracking_number` or one dispute `return_tracking_number`. Otherwise `fn_mark_webhook_delivery` marks the delivery `failed`.

### track-shipments

Polling reconciliation in two lanes. The cron jobs `track-shipments-preparing` (every 5 minutes) and `track-shipments-shipped` (every 15 minutes) send `{ "lane": "preparing" }` or `{ "lane": "shipped" }` with `Authorization: Bearer <TRACK_SHIPMENTS_CRON_SECRET>` (`supabase/schemas/_cluster/misc.sql`). `docs/go-live.md` covers deployment and the `TRACK_SHIPMENTS_POLLING_ENABLED` flag.

- Each lane takes its own lease from `fn_acquire_cron_lease` (`track_shipments_preparing` or `track_shipments_shipped`, 300 seconds). If another run holds the lease, the run answers 200 with `"reason": "busy"` and does nothing. The handler releases the lease when it ends. The lease of a crashed run expires.
- A run selects up to 50 shipments in the lane's status that have a `tracking_number` and a `last_tracked_at` that is null or older than the lane interval, oldest first. It asks the Envia `generaltrack/` endpoint for all of them in one request.
- It records each observed event through `fn_record_tracking_event`. It sets `last_tracked_at` on a shipment when every event of that shipment was recorded or Envia returned nothing for it. An Envia or RPC failure leaves the shipment due for the next run.
- A run stops at 90 seconds with 504 `TRACKING_DEADLINE_EXCEEDED`.
- Polling reads only shipment tracking numbers. Events of a return label arrive only through `envia-webhook`.

Return tracking has no Edge Function; it is rebuilt in #266.

### Tracking events and shipment status

Both paths map the Envia status with `normalizeEnviaTrackingStatus` (`supabase/functions/_shared/envia/envia-tracking.ts`) and call `fn_record_tracking_event`. That function appends the event to `shipment_tracking_events` once, keyed by shipment, dispute, raw status, `event_at`, and location. Then it applies these rules:

- Generating the label sets only `preparing`. The first carrier scan (Envia `Shipped`, `Picked Up`, `Out for Delivery`, or `Out for Pickup`) moves a `preparing` shipment to `shipped` and sets `shipped_at` to the carrier's `event_at`.
- `Delivered` moves a `shipped` shipment to `delivered` and sets `delivered_at` to the carrier's `event_at`.
- Every other event changes no status. This includes the events mapped to `exception` (such as `Lost`, `Damaged`, `Address error`, and delivery attempts), returned events, and every event of a return label.
- After a cancellation refund has started, no event changes the status. The first scan that would have moved the shipment goes to `shipment_late_carrier_activities` for an admin ([money-core](money-core.md#carrier-cancellation-review-and-late-carrier-activity)).

No job times out a `shipped` shipment. Nothing alerts on an exception event today.

### cancel-order

Manual cancellation entry point. Legacy name preserved for deployed compatibility; behavior is shipment-scoped.

Accepts:

- `orderId: string`
- `shipmentId: string` (required — missing scope rejected with 422)
- `reason?: string`

Auth & validation:

- Rejects when `system_settings.is_maintenance` is true (503)
- Buyer-only: JWT `auth.uid()` must match `order.buyer_id` (403)
- Seller-only: JWT `auth.uid()` must match `shipment.seller_id` (403)
- Shipment must belong to the provided order (422)
- Shipment status must be `paid`; `preparing` is cron-only (422)
- `stripe_transfer_id IS NOT NULL` logs CRITICAL and refuses refund

Refund:

- Amount: `SUM(price_at_purchase_cents)` from shipment items + proportional buyer-paid fee share, excluding seller-paid shipping
- Capped against `charge.amount - charge.amount_refunded` when charge is available
- Idempotency key: `cancel_shipment_{shipmentId}`
- Metadata: `{ shipment_id, order_id, caller_role, reason }`
- No cancellation refund sets `reverse_transfer`. A manual cancellation needs a `paid` shipment and `auto-cancel-preparing` cancels `preparing` ones, while Selene creates a Transfer only for a `completed` shipment.

DB mutation: calls `fn_cancel_shipment(p_shipment_id, p_cancelled_by_role : 'buyer' | 'seller', p_reason)` using a service-role Supabase client after Edge Function actor validation and refund sequencing.

---

## Stripe Integration

Checkout runs in `create-connect-payment`: it reserves the products, builds one shipment per product, and puts the allocation in the PaymentIntent metadata (`docs/specs/money-core.md`; the seller pays shipping, ADR 0003).

### stripe-webhooks

On `payment_intent.succeeded`, the single-modal flow creates the order, one shipment per product and the order items through `fn_create_shipments_from_single_payment`. The old `app_name` branch and `fn_create_order_from_payment` were removed (expo-push-notifications T6a): every shipment is a Connect shipment.

When a paid PaymentIntent cannot become an order, `compensateRecoveryShell` refunds the full charge. `stripe-webhooks` and `checkout-recovery-worker` both run it. It sets `reverse_transfer` only when the charge has a destination transfer (`charge.transfer`), so Stripe takes the transferred amount back from the connected account.

---

## Dispute Resolution (shipment-level)

### resolve-dispute-refund

Input: `{ disputeId: string }`

Auth: admin OR `dispute.seller_id === auth.uid()`

Flow:

1. Validate `dispute.status IN ('return_delivered', 'waiting_return')`
2. Refuse with 422 when the shipment is missing, is not shipped or delivered, or has no `stripe_payment_intent_id`; this happens before any call to Stripe
3. Stripe refund of the shipment amount, idempotency key `refund_dispute_<disputeId>`. It sets `reverse_transfer`, although a `shipped` or `delivered` shipment has no Transfer to reverse ([money-core](money-core.md#entry-kinds))
4. Call `fn_record_dispute_refund` to mark the shipment refunded and resolve the dispute

`fn_complete_shipment_refund` was removed (expo-push-notifications T6a).

### fn_release_shipment_funds

Marks a shipment `completed`; it moves no money. A completed shipment becomes payable from the admin payout queue, where an admin releases the funds through Stripe Connect. Service role only. It refuses, with `success = false`, a shipment that does not exist (`SHIPMENT_NOT_FOUND`), has no Stripe payment intent (`SHIPMENT_NOT_CONNECT`), is not `delivered` (`SHIPMENT_NOT_DELIVERED`), has a dispute that is not `resolved` or `rejected` (`SHIPMENT_IN_ACTIVE_DISPUTE`), or has no `delivered_at` or was delivered less than 48 hours ago (`GRACE_PERIOD_ACTIVE`). On success it returns `success = true` with `SHIPMENT_COMPLETED`.

---

## Crons

### fn_cron_dispute_payout_timeout

- Marks dispute as `resolved` (buyer didn't pay return label in 48h)
- Connect shipment (`stripe_payment_intent_id IS NOT NULL`): resolves the dispute for the buyer and notifies both parties
- Shipment without a payment intent: records a `SHIPMENT_NOT_CONNECT` row in `internal.ops_failures` and leaves the dispute for manual intervention
- Fallback: resolves a dispute without `shipment_id` for the buyer

### fn_cron_dispute_shipping_timeout

- Marks dispute as `resolved` (buyer didn't ship return in 48h)
- Resolves the dispute for the seller, then calls `fn_release_shipment_funds(shipment_id)`; when the release is refused, the resolution is rolled back, a `RELEASE_REFUSED` row goes to `internal.ops_failures`, and the next run retries
- Dispute without `shipment_id`: records a `DISPUTE_WITHOUT_SHIPMENT` row in `internal.ops_failures` and leaves the dispute for manual intervention

### fn_cron_return_delivery_timeout

- Marks dispute as `resolved` if return not delivered within 10 days
- Connect shipment: resolves the dispute for the buyer, refund pending in `resolve-dispute-refund`
- Shipment without a payment intent: records a `SHIPMENT_NOT_CONNECT` row in `internal.ops_failures`, counts it in `total_errors` and leaves the dispute for manual intervention

### complete-delivered-shipments

- Runs every 5 minutes. It completes, through `fn_confirm_shipment_delivery`, up to 100 `delivered` shipments that have a payment intent, no buyer confirmation, no active dispute, and a `delivered_at` at least 48 hours old (`AUTO_COMPLETION_DELAY_MS`), oldest first.
- Completion moves no money. The funds stay held until an admin releases the payout ([payout-operating-model](payout-operating-model.md#requirement-safety-first-manual-release-after-shipment-completion)).

### auto-cancel-orders

- Cancels shipments where no tracking label was created within `order_expiration_hours` (default 48h)
- Uses shared `computeShipmentRefundAmountCents` from `supabase/functions/_shared/cancellation/refund-basis.ts` for buyer-paid refund amount
- Refund excludes seller-paid shipping; caps against actual charge when available
- Calls `fn_cancel_shipment(p_shipment_id, 'system', ...)` via service-role client for atomic rollback

### auto-cancel-preparing

- Cancels shipments in `preparing` without carrier scan after `preparing_expiration_hours` (default 72h)
- Uses shared `computeShipmentRefundAmountCents` from `supabase/functions/_shared/cancellation/refund-basis.ts` for buyer-paid refund amount
- Refund excludes seller-paid shipping; caps against actual charge when available
- Calls `fn_cancel_shipment(p_shipment_id, 'system', ...)` via service-role client for atomic rollback

### track-shipments

- Two lanes, `track-shipments-preparing` and `track-shipments-shipped` ([track-shipments](#track-shipments))

---

## Frontend Types

```typescript
export interface EnrichedShipment extends Tables<'shipments'> {
  items: (Tables<'order_items'> & { product: Product })[];
  seller: Pick<Profile, 'id' | 'name' | 'avatar_url'> | null;
  dispute: Dispute | null;
  isBuyer: boolean;
  isSeller: boolean;
  permissions: {
    canGenerateLabel: boolean; // seller + status='paid' + no tracking
    canConfirmDelivery: boolean; // buyer + status in ('shipped','delivered')
    canCancel: boolean; // (isBuyer || isSeller) && status='paid'
    canReport: boolean; // buyer + dispute window
    canPayReturn: boolean; // seller + dispute.return_payout_status='pending'
    canUploadReturnEvidence: boolean; // buyer + dispute.status='waiting_return'
    canReview: boolean; // buyer + completed + no review
    showTracking: boolean; // tracking_number not null
    showDeliveredBanner: boolean; // seller + status='delivered'
  };
}
```

### Screens

- `/profile/orders/summary/[id]` — Multi-seller order overview, lists `OrderShipmentCard` per shipment
- `/profile/orders/[id]?shipmentId=` — Order detail with optional shipment filter
- `OrderActionCard` accepts optional `shipment: EnrichedShipment` prop

### Delivered Shipment Review UI

- For the selected dispute-free `delivered` shipment, the seller sees a short delivery status message; the buyer sees instructions to check the correct product and test that it works before confirming.
- Both roles see a separately labeled 48-hour review countdown anchored to that shipment's `delivered_at`, never the order's timestamp. The seller label describes remaining review time; the buyer label describes time to report a problem. Missing or invalid delivery timestamps do not produce a countdown.
- When the countdown expires while the shipment is still `delivered`, hide the countdown and show neutral wording that the review window ended and the purchase awaits a status update. Do not claim funds are processing or have arrived.
- The buyer confirmation dialog states that confirming completes the purchase and tells buyers with an incorrect or non-working product not to confirm and to report a problem. Its actions are explicit confirmation and return labels. Existing confirmation and dispute permissions are unchanged.
- Seller payment help is available for both `delivered` and `completed` dispute-free shipments and reuses `SellerPaymentExplanation`. Purchase completion, Selene's payment release, and bank arrival remain distinct; payout wording follows `payout-operating-model`.
- Maintain equivalent Spanish and English translations. This UI does not change completion jobs, payout operations, or financial authorization.

### Hooks

- `useShipments(orderId)` — fetches shipments with items/products/seller/dispute joins; computes `permissions.canCancel` as `(isBuyer || isSellerOwnShipment) && status === 'paid'`
- `useOrderActions` — `generateLabel({ shipmentId })`, `confirmDelivery({ shipmentId })`, `cancelOrder({ shipmentId })` overloads
- `useCancellationSettings` — exposes `orderExpirationHours`/`preparingExpirationHours` from `useSystemConfig` with 48/72 fallbacks

### Removed Dead Code

- `return_shipped` status (does not exist in enum)
- `confirmReturnReceipt` mutation
- `canConfirmReturnReceipt` permission
- `fn_confirm_return_receipt` SQL function

---

## Deprecated / Removed

### Dropped from orders table

`tracking_number`, `label_url`, `last_tracked_at`, `shipping_evidence`, `origin_address` — now in shipments.

### Dropped functions

| Function                       | Replaced by                                       |
| ------------------------------ | ------------------------------------------------- |
| `fn_mark_as_delivered`         | `fn_mark_shipment_delivered`                      |
| `fn_mark_return_as_delivered`  | `fn_mark_return_delivered`                        |
| `fn_release_order_funds`       | `fn_release_shipment_funds`                       |
| `fn_complete_dispute_refund`   | `fn_record_dispute_refund`                        |
| `fn_complete_shipment_refund`  | `fn_record_dispute_refund` (Connect refunds only) |
| `fn_create_order_from_payment` | `fn_create_shipments_from_single_payment`         |
| `fn_confirm_return_receipt`    | `fn_seller_confirm_return_shipment`               |

---

## Rollback Plan

1. **Edge Functions**: `supabase functions deploy <name>` to previous version. Old paths untouched.
2. **SQL**: Old functions kept as fallback for pre-migration disputes. Cron references updated point-by-point.
3. **Frontend**: `/profile/orders/summary/[id]` is additive. Old `/profile/orders/[id]` unchanged. `useShipments` returns empty for no shipments.
4. **Column drop**: Columns preserved in `shipments` (backfilled). Can be re-added from backup before Fase 9.3.

---

## Dependencies

1. Fases 1-4 executed in production (shipments table must exist with data)
2. `fn_mark_shipment_delivered`, `fn_record_dispute_refund`, `fn_release_shipment_funds` deployed
3. Envia.com API keys in Supabase secrets
4. Stripe webhook secret configured

## Success Criteria

- [x] All 4 Edge Functions (Fase 5) deploy and produce correct multi-seller output
- [x] Stripe checkout creates 1 order + N shipments for N distinct sellers
- [x] Frontend shows multi-seller summary page when order has >1 seller
- [x] `resolve-dispute-refund` accepts authenticated sellers (not just admins)
- [x] Dispute crons operate at shipment-level without breaking existing disputes
- [x] Shipments RLS restricts reads to buyer/seller/admin
- [x] No `fn_confirm_return_receipt` references remain in codebase
- [x] `tracking_number`, `label_url` columns dropped from `orders`
- [x] `return_shipped` dead code removed from `apps/frontend/src/features/orders/hooks/use-orders.ts`
- [x] `confirmReturnReceipt` dead mutation removed from `apps/frontend/src/features/orders/hooks/use-order-actions.ts`
