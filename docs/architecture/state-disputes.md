# Dispute status lifecycle

A dispute (`public.disputes`, at most one per shipment) moves through `disputes.status`, typed `public.dispute_status`, from the buyer's report to `resolved`. This page is read from the SQL functions, triggers, and cron jobs under `supabase/schemas/` and the Edge Functions under `supabase/functions/`. The rules the disputes redesign will apply are in #261. This page describes the code as it is.

## Diagram

```mermaid
stateDiagram-v2
  state "under_review" as under_review
  state "rejected" as rejected

  [*] --> open: fn_open_shipment_dispute
  open --> waiting_return: fn_resolve_dispute_to_buyer_as_admin
  open --> resolved: fn_resolve_dispute_to_seller_as_admin
  waiting_return --> resolved: seller verdict, fn_record_dispute_refund, timeout crons
  waiting_return --> return_shipped: fn_log_return_payment, generate-return-label
  open --> return_shipped: fn_log_return_payment
  resolved --> return_shipped: fn_log_return_payment
  return_delivered --> resolved: seller verdict, fn_record_dispute_refund, fn_cron_return_delivery_timeout
  return_delivered --> open: fn_seller_submit_return_evidence
  resolved --> [*]
  note right of rejected
    under_review and rejected are never written (#988)
  end note
  note right of return_delivered
    No caller reaches return_delivered (#985)
  end note
```

"seller verdict" is `fn_resolve_dispute_to_seller_as_admin`. "timeout crons" are `fn_cron_dispute_payout_timeout` and `fn_cron_dispute_shipping_timeout`. The edges from `open` and `resolved` to `return_shipped` exist because `fn_log_return_payment` has no status guard (#986).

Three triggers run on a dispute insert: `notify_dispute_opened` (seller notice), `set_product_in_dispute` (see [Product status lifecycle](state-products.md)), and `tr_on_dispute_opened` (sets `orders.status` to `dispute`). The shipment effects of each verdict are in [Shipment status lifecycle](state-shipments.md).

## Transitions

| From                                                         | To                 | Performed by                                                                                                                                                                                                                                    | Guard                                                                                                                                                                                                                                                                                               |
| ------------------------------------------------------------ | ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| (none)                                                       | `open`             | `fn_open_shipment_dispute` (`supabase/schemas/public/functions/fn_open_shipment_dispute.sql`), called by `create-dispute` (`supabase/functions/create-dispute/handler.ts`)                                                                      | Service role. The shipment belongs to the order and the order to the buyer. Shipment status `shipped` or `delivered`, and a `delivered` one within 48 hours of `delivered_at`. No started cancellation refund. No dispute on the shipment yet, also enforced by `disputes_shipment_id_key`.         |
| `open`, `under_review`                                       | `waiting_return`   | `fn_resolve_dispute_to_buyer_as_admin` (`supabase/schemas/public/functions/fn_resolve_dispute_to_buyer_as_admin.sql`), called by `resolve-dispute` (`supabase/functions/resolve-dispute/verdict-rpc.ts`)                                        | Service role grant. `p_admin_id` has `profiles_private.role = 'admin'`. Dispute row locked. Sets `resolution_type = 'buyer'`.                                                                                                                                                                       |
| `open`, `under_review`, `waiting_return`, `return_delivered` | `resolved`         | `fn_resolve_dispute_to_seller_as_admin` (`supabase/schemas/public/functions/fn_resolve_dispute_to_seller_as_admin.sql`), called by `resolve-dispute`                                                                                            | Same admin check. Sets `resolution_type = 'seller'` and completes the shipment without checking its status (#263).                                                                                                                                                                                  |
| `waiting_return`, `return_delivered`                         | `resolved`         | `fn_record_dispute_refund` (`supabase/schemas/public/functions/fn_record_dispute_refund.sql`), called by `resolve-dispute-refund` (`supabase/functions/resolve-dispute-refund/index.ts`) after the Stripe refund                                | Edge Function: the caller is an admin or the dispute's seller, and the dispute status is `waiting_return` or `return_delivered`. SQL: service role, a Stripe payment intent, the same dispute statuses, shipment `shipped` or `delivered`. Sets the shipment to `refunded` in the same transaction. |
| `waiting_return`                                             | `resolved`         | `fn_cron_dispute_payout_timeout` (`supabase/schemas/public/functions/fn_cron_dispute_payout_timeout.sql`), cron `dispute-payout-timeout-job` (`supabase/schemas/_cluster/misc.sql`)                                                             | `return_payout_status = 'pending'` and `updated_at` older than 48 hours. The shipment has a Stripe payment intent. Sets `resolution_type = 'buyer_wins_timeout'`. No refund runs.                                                                                                                   |
| `waiting_return`                                             | `resolved`         | `fn_cron_dispute_shipping_timeout` (`supabase/schemas/public/functions/fn_cron_dispute_shipping_timeout.sql`), cron `dispute-shipping-timeout-job`                                                                                              | `return_payout_status = 'paid'`, no return tracking number, `updated_at` older than 48 hours. Sets `seller_wins_timeout` and calls `fn_release_shipment_funds`. No dispute matches today (#750).                                                                                                    |
| `waiting_return`                                             | `return_shipped`   | `generate-return-label` (`supabase/functions/generate-return-label/handler.ts`), direct update                                                                                                                                                  | Caller is the buyer. Status `waiting_return`, `return_payout_status = 'paid'`, no return tracking number, all read before the Envia call. The write has no status condition (#987). The read never passes today (#750).                                                                             |
| Any status                                                   | `return_shipped`   | `fn_log_return_payment` (`supabase/schemas/public/functions/fn_log_return_payment.sql`), called by `stripe-webhooks` on a `payment_intent.succeeded` with metadata `type = 'return_shipping'` (`supabase/functions/stripe-webhooks/handler.ts`) | Service role. Only that the dispute exists (#986). `fn_seller_initiate_return_label` checks `waiting_return` when `create-return-intent` creates the payment, not when it succeeds.                                                                                                                 |
| `waiting_return`, `return_shipped`                           | `return_delivered` | `fn_mark_return_delivered` (`supabase/schemas/public/functions/fn_mark_return_delivered.sql`)                                                                                                                                                   | Service role, dispute row locked, the dispute, order, and shipment belong together. Nothing calls this function (#985), so the diagram leaves the edge out.                                                                                                                                         |
| `return_delivered`                                           | `open`             | `fn_seller_submit_return_evidence` (`supabase/schemas/public/functions/fn_seller_submit_return_evidence.sql`), called by the app (`apps/frontend/src/features/orders/hooks/use-order-actions.ts`)                                               | Granted to `authenticated`. The caller is the dispute's seller. Status `return_delivered`. At least one image and a video, every path under the order and the seller.                                                                                                                               |
| `return_delivered`                                           | `resolved`         | `fn_cron_return_delivery_timeout` (`supabase/schemas/public/functions/fn_cron_return_delivery_timeout.sql`), cron `return-delivery-timeout`                                                                                                     | `return_delivered_at` older than 48 hours and a Stripe payment intent on the shipment. Sets `buyer_wins_timeout`. No refund runs.                                                                                                                                                                   |

The session-based `fn_resolve_dispute_to_buyer` and `fn_resolve_dispute_to_seller` have the same status guards as their `_as_admin` versions but are granted to `service_role` only and read the caller from the JWT, so no call succeeds (#692).

## Known gaps

- `fn_mark_return_delivered` has no caller, so no dispute reaches `return_delivered`: #985.
- `fn_log_return_payment` moves a dispute in any status to `return_shipped`: #986.
- `generate-return-label` writes `return_shipped` without a status condition: #987.
- `under_review` and `rejected` are never written: #988.
- The return shipping timeout never matches a dispute whose label payment was logged: #750.
- A dispute opens on a `shipped` shipment, before the carrier confirms delivery, against the rule in #261: #265.
- A verdict for the seller completes a shipment that was never delivered, and the timeout crons resolve for the buyer without a refund: #263.
- The session-based verdict functions can never succeed: #692.
