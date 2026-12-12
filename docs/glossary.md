# Glossary

Terms that a new developer or agent misreads, defined as the code uses them. Each entry links the document that owns the term. Where the code and this page disagree, the code wins.

## Orders, shipments, and products

- **Order**. One checkout by one buyer, paid with one Stripe PaymentIntent. An order can span several sellers. `orders.status` is derived from its shipments: the trigger `fn_shipments_status_trigger` recomputes it after every shipment change. Owner: [`docs/specs/shipments.md`](specs/shipments.md).
- **Shipment**. One product from one seller inside an order. Checkout rejects anything else with `ONE_PRODUCT_PER_SHIPMENT_REQUIRED`. The shipment, not the order, is the unit of fulfillment, cancellation, disputes, payouts, and audit. `shipments.status` uses the `order_status` enum, so the two tables share status names. Owner: [`docs/specs/shipments.md`](specs/shipments.md) and [Shipment states](architecture/state-shipments.md).
- **Delivered and completed**. A shipment is `delivered` when Envia tracking reports the delivery. It becomes `completed` when the buyer confirms it through `confirm-shipment-delivery`, or when `complete-delivered-shipments` finds it delivered 48 hours ago with no active dispute. Only a completed shipment can be released, and only a shipment that is not completed can be refunded or disputed. Owner: [Shipment states](architecture/state-shipments.md).
- **Verification**. The technical check of a listing before it is visible. The seller uploads proof to the `verification` bucket, and an admin records a `product_verifications` decision. Owner: [Product states](architecture/state-products.md).
- **Reservation**. A product in `reserved` status is held for a buyer during checkout. The pg_cron job `purge-expired-reservations` returns it to `verified` after 30 minutes. Owner: [Product states](architecture/state-products.md).
- **Dispute**. A buyer's claim against one shipment before it is completed, stored in `disputes` with a `dispute_status`. It can lead to a return and a refund. It never covers a whole multi-seller order. Owner: [Dispute states](architecture/state-disputes.md).

## Prices and fees

- **Seguro Selene**. The charge the buyer pays on top of the product price to cover the Stripe processing fee. It is not carrier insurance, and no column stores it. `grossUpDomesticMx` in `supabase/functions/_shared/stripe/stripe-fee-gross-up.ts` computes it at checkout from the subtotal. Owner: [`docs/specs/money-core.md`](specs/money-core.md) and [ADR 0004](adr/0004-ship-paquetexpress-ground-through-envia.md).
- **Insurance rate**. `system_settings.insurance_rate`, frozen as `publication_insurance_rate`. It is a seller-side rate inside the shipping reserve, not the buyer's Seguro Selene charge, although `docs/go-live.md` labels it "Seguro Selene". Owner: [ADR 0003](adr/0003-seller-pays-a-frozen-shipping-reserve.md).
- **Commission**. Selene's marketplace fee, paid by the seller. The rate is `system_settings.service_fee_pct`. Owner: [`docs/specs/money-core.md`](specs/money-core.md).
- **Shipping reserve**. The amount the seller pays for shipping: the quote, plus `shipping_buffer_cents`, plus `ceil(price_cents * insurance_rate)`. `validate_product_publication_economics` rejects any other amount. Owner: [ADR 0003](adr/0003-seller-pays-a-frozen-shipping-reserve.md).
- **Publication rates** (`publication_*`). The product columns that freeze the shipping reserve, commission rate, and insurance rate when the listing is published. A later change to `system_settings` never changes a published product. Owner: [ADR 0003](adr/0003-seller-pays-a-frozen-shipping-reserve.md).
- **`system_settings`**. The single row (`id = 1`) that holds the live rates, the shipping buffer, the return label fee, and the payout pause. Code never carries a default for these values. Owner: [`docs/go-live.md`](go-live.md), section 3.

## Payouts

- **Transfer and payout**. Two different Stripe objects. A Transfer moves one shipment's net amount from Selene's platform balance to the seller's connected account. A Payout moves money from the connected account to the seller's bank. Owner: [`docs/specs/payout-operating-model.md`](specs/payout-operating-model.md), "Single-Modal Funds Path".
- **Transfer group**. `orders.stripe_transfer_group`, set as the PaymentIntent's `transfer_group` at checkout. Every Transfer for that order's shipments uses it. Owner: [`docs/specs/payout-operating-model.md`](specs/payout-operating-model.md).
- **Held payout**. A completed shipment whose Transfer has not started, so its funds stay in Selene's platform balance. Payouts are manual, so every completed shipment is held until an admin releases it. `held-payout-seller-notices` tells the seller when their Stripe account blocks the release. Owner: [`docs/specs/payout-operating-model.md`](specs/payout-operating-model.md).
- **Overdue held payout**. A held payout of 30 days or more whose seller account Stripe rejected. `refund-overdue-payout` lets an admin refund its buyer. It is the only refund of a completed shipment. Owner: [`supabase/functions/refund-overdue-payout/README.md`](../supabase/functions/refund-overdue-payout/README.md).
- **Release**. An admin's decision, through `release-connect-payout`, to pay one seller's completed shipments. A release starts payout processing. It does not mean the money reached the bank. It covers each shipment's full amount or nothing. Owner: [`docs/specs/payout-operating-model.md`](specs/payout-operating-model.md).
- **Payout run**. One `connect_payout_runs` row: one release for one seller, with its shipments, amount, `release_stage`, Stripe payout, and retries. Owner: [Payout run states](architecture/state-payout-runs.md) and [`docs/specs/connect-payout-reconciliation.md`](specs/connect-payout-reconciliation.md).
- **Release stage**. `connect_payout_runs.release_stage`, Selene's own stage of a run, such as `release_accepted`, `transfer_created`, or `awaiting_connected_balance`. It is separate from the Stripe payout status. Owner: [`docs/specs/payout-operating-model.md`](specs/payout-operating-model.md), "Selene Aggregate Release Stages".
- **Payout pause**. The emergency stop for outgoing money: `system_settings.payouts_paused`, set by `fn_admin_set_payouts_pause`. While it is on, no new fence opens. Owner: [`docs/go-live.md`](go-live.md), section 13.

## Concurrency

- **Claim**. A lease that gives one worker or admin ownership of a row for a limited time, stored as a token and an expiry (`claim_token` and `claim_expires_at`, or `payout_claim_token` and `payout_claim_expires_at`). The `fn_claim_*` functions take it. A call with an old token fails with `STALE_CLAIM`. It is not an insurance claim.
- **Fence**. A marker written in its own transaction before a Stripe create call, such as `fn_begin_payout_create_fence` or `transfer_started_at` from `fn_begin_shipment_transfer`. A retry that finds the marker knows the call may have run, so it reconciles with Stripe instead of calling again. Owner: [`docs/formal/shipment-transfer-cancellation/README.md`](formal/shipment-transfer-cancellation/README.md).

## Workflow

- **Feature document**. One `odd/tasks/<feature>.md` per feature, with `## Specs` (the maintainer's words, quoted), `## Tasks`, and `## Log`. Owner: the root [`AGENTS.md`](../AGENTS.md), "How we work".
- **Roadmap**. A GitHub issue that orders several items across sessions or worktrees. It is not a repository file. Owner: [`docs/roadmaps.md`](roadmaps.md).
- **Finding and Idea**. GitHub issues for a bug or an idea outside the current task, opened with `bun run issue:new`. A vulnerability is never a Finding. Owner: [`docs/findings.md`](findings.md).
- **Control**. Anything that stops a wrong change or a wrong caller: a required CI check, the ruleset, a Git hook, RLS, a grant, an auth or role check, a signature check. Owner: the root [`AGENTS.md`](../AGENTS.md), "Ask first".
- **Control path**. A path listed in `CONTROL_PATHS` in `scripts/ci/controls-guard.ts`. A pull request that changes one waits for the maintainer's `maintainer-approved` label. Owner: [`docs/worktrees.md`](worktrees.md).
- **Critical pull request**. A pull request that changes a path in `CRITICAL_PATHS` in `scripts/ci/coderabbit-gate.ts`. The `coderabbit-gate` check fails until CodeRabbit reviews it. Owner: [`docs/worktrees.md`](worktrees.md).
- **Delicate pull request**. A pull request that touches money, SQL or migrations, RLS or grants, auth, webhooks, or cron. It merges only after the `pr-reviewer` subagent returns "merge". Delicate and critical are separate lists. Owner: the root [`AGENTS.md`](../AGENTS.md), "Ask first", and [ADR 0009](adr/0009-agents-merge-their-own-pull-requests.md).
