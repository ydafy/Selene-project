# Shipment status lifecycle

A shipment (`public.shipments`, one seller and one product) moves through `shipments.status`, typed `public.order_status`, from checkout to `completed`, `cancelled`, or `refunded`. This page is read from the SQL functions under `supabase/schemas/` and the Edge Functions under `supabase/functions/`. The order status is derived from its shipments by the `trg_shipments_status` trigger (`fn_shipments_status_trigger`, `internal.fn_derive_order_status`) and is not covered here.

Related documents:

- [Shipments specification](../specs/shipments.md) for labels, tracking events, and delivery.
- [Shipment transfer vs shipment cancellation (TLA+)](../formal/shipment-transfer-cancellation/README.md), "Code mapping", for the race between a payout transfer and a cancellation or overdue refund.
- [Shipment cancellation coordination](../specs/shipment-cancellation-coordination.md) for the refund-first cancellation operation.

## Diagram

```mermaid
stateDiagram-v2
  state "pending" as pending
  state "dispute" as dispute
  note right of dispute
    pending and dispute are order_status values
    that no code writes on a shipment
  end note

  [*] --> preparing: fn_create_shipments_from_single_payment
  preparing --> paid: fn_create_shipments_from_single_payment
  paid --> preparing: fn_finalize_shipment_label, fn_reconcile_shipment_label
  preparing --> shipped: fn_record_tracking_event
  shipped --> delivered: fn_record_tracking_event
  delivered --> completed: fn_confirm_shipment_delivery, fn_release_shipment_funds
  shipped --> completed: fn_resolve_dispute_to_seller_as_admin
  delivered --> completed: fn_resolve_dispute_to_seller_as_admin
  paid --> cancelled: fn_cancel_shipment
  preparing --> cancelled: fn_cancel_shipment
  shipped --> refunded: fn_record_dispute_refund
  delivered --> refunded: fn_record_dispute_refund
  completed --> refunded: fn_complete_overdue_payout_refund
  completed --> [*]
  cancelled --> [*]
  refunded --> [*]
```

`shipments_set_closed_at` (`internal.fn_set_shipment_closed_at`) stamps `closed_at` when a shipment enters `completed`, `cancelled`, or `refunded`. The `shipments_closed_at_terminal_check` constraint refuses a `closed_at` on any other status.

## Transitions

| From                   | To          | Performed by                                                                                                                                                                                                                                                                                                                                                                             | Guard                                                                                                                                                                                                                                                                                                   |
| ---------------------- | ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| (none)                 | `preparing` | `fn_create_shipments_from_single_payment` (`supabase/schemas/public/functions/fn_create_shipments_from_single_payment.sql`), called by `stripe-webhooks` on `payment_intent.succeeded` (`supabase/functions/stripe-webhooks/handler.ts`)                                                                                                                                                 | Every product of the seller row is `reserved`, else `PRODUCT_NOT_RESERVED`. The insert uses a deterministic shipment id with `ON CONFLICT (id) DO NOTHING`.                                                                                                                                             |
| `preparing`            | `paid`      | `fn_create_shipments_from_single_payment`, in the same transaction as the insert                                                                                                                                                                                                                                                                                                         | Runs after the shipment's `order_items` are written and its products set to `sold`. `WHERE status = 'preparing'`.                                                                                                                                                                                       |
| `paid`                 | `preparing` | `fn_finalize_shipment_label` (`supabase/schemas/public/functions/fn_finalize_shipment_label.sql`), called by `generate-shipping-label` (`supabase/functions/generate-shipping-label/handler.ts`)                                                                                                                                                                                         | Service role. `WHERE status = 'paid' AND label_generation_state = 'generation_sent' AND claim_token = p_claim_token`. Envia result must be Paquetexpress Ground.                                                                                                                                        |
| `paid`                 | `preparing` | `fn_reconcile_shipment_label` (`supabase/schemas/public/functions/fn_reconcile_shipment_label.sql`) through `fn_resolve_shipment_label_reconciliation`, called by `resolve-shipment-label-reconciliation` (`supabase/functions/resolve-shipment-label-reconciliation/handler.ts`)                                                                                                        | Service role and an active admin actor. `internal.fn_shipment_label_is_stuck`: status `paid` and label `orphan_pending`, or `claimed` or `generation_sent` with an expired claim.                                                                                                                       |
| `preparing`            | `shipped`   | `fn_record_tracking_event` (`supabase/schemas/public/functions/fn_record_tracking_event.sql`), called by `envia-webhook` (`supabase/functions/envia-webhook/index.ts`), `track-shipments` (`supabase/functions/track-shipments/dependencies.ts`), and the carrier gate of `auto-cancel-preparing` (`supabase/functions/_shared/cancellation/preparing-carrier-gate.ts`)                  | Service role. The event is new (deduplicated), is not a return event (`p_dispute_id IS NULL`), the transition is `shipped`, and no cancellation refund has started (`shipment_cancellation_operations.external_started_at IS NULL`).                                                                    |
| `shipped`              | `delivered` | `fn_record_tracking_event`, same callers                                                                                                                                                                                                                                                                                                                                                 | Same as above with transition `delivered`. A `delivered` event on a `preparing` shipment changes nothing.                                                                                                                                                                                               |
| `delivered`            | `completed` | `fn_confirm_shipment_delivery` (`supabase/schemas/public/functions/fn_confirm_shipment_delivery.sql`), called by `confirm-shipment-delivery` (buyer, `supabase/functions/confirm-shipment-delivery/handler.ts`) and `complete-delivered-shipments` (cron, `supabase/functions/complete-delivered-shipments/handler.ts`)                                                                  | Service role. Status `delivered`. No dispute outside `resolved` and `rejected`. No started cancellation refund. A Stripe payment intent on the shipment. Buyer source: the actor is the buyer. Auto source: no buyer confirmation and `delivered_at` at least 48 hours ago. Idempotency key per source. |
| `delivered`            | `completed` | `fn_release_shipment_funds` (`supabase/schemas/public/functions/fn_release_shipment_funds.sql`), called only by `fn_cron_dispute_shipping_timeout` (cron `dispute-shipping-timeout-job`)                                                                                                                                                                                                 | Status `delivered`, a Stripe payment intent, no dispute outside `resolved` and `rejected`, `delivered_at` at least 48 hours ago.                                                                                                                                                                        |
| `shipped`, `delivered` | `completed` | `fn_resolve_dispute_to_seller_as_admin` (`supabase/schemas/public/functions/fn_resolve_dispute_to_seller_as_admin.sql`), called by `resolve-dispute` (`supabase/functions/resolve-dispute/verdict-rpc.ts`)                                                                                                                                                                               | Admin actor and dispute status `open`, `under_review`, `waiting_return`, or `return_delivered`. The shipment status is not checked (#263). A dispute only opens on a `shipped` or `delivered` shipment.                                                                                                 |
| `paid`, `preparing`    | `cancelled` | `fn_cancel_shipment` (`supabase/schemas/public/functions/fn_cancel_shipment.sql`), called by `cancel-order`, `auto-cancel-orders`, `auto-cancel-preparing` (`supabase/functions/*/handler.ts`), by `fn_apply_shipment_cancellation_refund_event` (from `stripe-webhooks` and `refund-overdue-payout`), and by `fn_resolve_shipment_cancellation_refund` (from `resolve-shipment-refund`) | Service role. Status `paid` or `preparing`. One of the operation's `refunds` rows is `succeeded`, or an admin recorded a manual repayment in `shipment_refund_resolutions`. Releases the shipment's products through `fn_release_listings`.                                                             |
| `shipped`, `delivered` | `refunded`  | `fn_record_dispute_refund` (`supabase/schemas/public/functions/fn_record_dispute_refund.sql`), called by `resolve-dispute-refund` (`supabase/functions/resolve-dispute-refund/index.ts`) after the Stripe refund                                                                                                                                                                         | Service role. A Stripe payment intent. Dispute status `waiting_return` or `return_delivered`. Shipment status `shipped` or `delivered`. Sets the dispute to `resolved` in the same transaction.                                                                                                         |
| `completed`            | `refunded`  | `fn_complete_overdue_payout_refund` (`supabase/schemas/public/functions/fn_complete_overdue_payout_refund.sql`), called by `fn_apply_shipment_cancellation_refund_event` (from `refund-overdue-payout` and `stripe-webhooks`) and `fn_resolve_shipment_cancellation_refund` (from `resolve-shipment-refund`)                                                                             | Service role. A started `admin_overdue_payout` operation. The refund `succeeded`, or every refund failed and an admin recorded a manual repayment. Status `completed`. The overdue refund rules are in `supabase/functions/refund-overdue-payout/README.md`.                                            |

## Known gaps

- `pending` and `dispute` are never written on a shipment, because `shipments.status` reuses `order_status`: #649.
- `fn_mark_shipment_delivered` moves `preparing` or `shipped` to `delivered`, but nothing calls it: #991.
- A `delivered` event before the first shipping scan is not applied later: #956.
- A dispute verdict for the seller completes a shipment that was never delivered: #263.
