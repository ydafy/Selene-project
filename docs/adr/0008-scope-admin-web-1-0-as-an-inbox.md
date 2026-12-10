# 0008. Scope admin-web 1.0 as an inbox for three operators

- Status: Accepted
- Date: 2026-12-05
- Issue: #578

## Context

The admin-web home was a board of business numbers that were wrong. It hardcoded "6%", summed `service_fee_amount_cents` as the commission, and added up unpaginated rows in the browser. Three people operate admin-web: the maintainer and two partners who are not technical ([`DESIGN.md`](../../DESIGN.md), "Admin users"). The scope comment on #578 sized admin-web for one operator, and the maintainer corrected it the same day. Roadmap #864 limits money-core reads to RPCs, Edge Functions, and views. The Usuarios, Productos, and Disputas screens still read tables such as `orders`, `order_items`, `disputes`, and `profiles_private` directly, and #870 reviews the Usuarios reads.

## Decision

- The home is the **Necesita atención** inbox. It shows one count per queue, each linking to its queue, and no amounts. `get-admin-attention-counts` returns the counts.
- Business metrics (GMV, commission, average order value) wait for a page built on the ledger (#647). Until then, read them in the Stripe Dashboard.
- Maker-checker approvals, impersonation, granular roles, and queue assignment stay out until one of these triggers happens:
  - Someone asks who changed what, and the audit feed (`admin_audit_logs`) cannot answer.
  - A partner should see only part of the data.
- For refunds, cancellations, payouts, and shipments, admin-web reads only RPCs, Edge Functions, and views, such as `fn_list_shipment_refund_problems`, `fn_list_shipment_cancellation_reviews`, `fn_list_shipment_late_carrier_activity`, and `fn_get_admin_payout_queue`. It never reads columns of `shipment_cancellation_operations`, which #648 drops.

## Alternatives considered

- **Keep the home as a board of business numbers.** The numbers did not match Stripe, and none of them led to an action.
- **Size admin-web for one operator.** Two more people use it, so who did what has to stay visible.

## Consequences

- Every number on the home maps to an action an admin takes today.
- The money-core tables can change without breaking admin-web, as long as the RPCs and views keep their shape.
- Adding a role or an approval step needs one of the triggers above and a record that replaces this one.
