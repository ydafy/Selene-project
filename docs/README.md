# Documentation map

One line per document under `docs/`, grouped by what you need it for. The root [`AGENTS.md`](../AGENTS.md) maps the code folders ("Map") and says where each kind of truth lives ("Where truth lives"). Read it first. This page does not repeat it.

## Start here

- [Glossary](glossary.md): what does a Selene term mean in the code, and which document owns it?
- [C4 containers](architecture/c4-containers.md): which apps, Supabase services, and external systems make up Selene, and what flows between them?

## Lifecycles

- [Shipment states](architecture/state-shipments.md): which statuses can a shipment move through, and which function moves it?
- [Payout run states](architecture/state-payout-runs.md): which release stages and statuses can a payout run move through, including the emergency pause?
- [Product states](architecture/state-products.md): how does a listing move from verification to sold, hidden, or in dispute?
- [Dispute states](architecture/state-disputes.md): how does a dispute move from open to resolved or rejected, including the return?

## Specs

- [Money core design](specs/money-core.md): how are money movements, refunds, cancellations, and order and shipment statuses modeled?
- [Multi-seller shipment architecture](specs/shipments.md): how does one order split into shipments, and what does each shipment own?
- [Shipment cancellation coordination](specs/shipment-cancellation-coordination.md): how does a shipment cancellation coordinate the database, the Stripe refund, and the Envia label?
- [Payout operating model](specs/payout-operating-model.md): how do seller funds move from the platform balance to the seller's bank, and what does a release mean?
- [Connect payout reconciliation](specs/connect-payout-reconciliation.md): how does a payout run reach an observed outcome and recover from partial failures?
- [Payments operational workbench](specs/admin-payments-workbench.md): how does an admin release payouts, handle failures, and investigate on the admin-web `/payments` route?
- [Auth](specs/auth.md): how do identity, account states, sign-in, account closure, and CAPTCHA work, and which object enforces each rule?

## Formal models

- [Shipment transfer vs shipment cancellation](formal/shipment-transfer-cancellation/README.md): how does TLC prove that a shipment's transfer and its cancellation refund exclude each other, and which code each action maps to? The model is `ShipmentTransferCancel.tla`, and its bounds are in `ShipmentTransferCancel.cfg`.

## Decisions

- [Architecture decision records](adr/README.md): when do you write an ADR, and how?
- [ADR template](adr/template.md): which sections does a new ADR have?
- [0001. Record decisions as one file each](adr/0001-record-decisions-as-adrs.md): why do decisions live in `docs/adr/` instead of the decision log?
- [0002. The repository holds the rules; Engram holds the learning](adr/0002-repository-holds-rules-engram-holds-memory.md): what belongs in the repository and what belongs in Engram?
- [0003. Charge the seller a shipping reserve frozen at publication](adr/0003-seller-pays-a-frozen-shipping-reserve.md): how is the seller's shipping cost fixed before a buyer exists?
- [0004. Ship with Paquetexpress ground through Envia](adr/0004-ship-paquetexpress-ground-through-envia.md): which carrier and service does Selene use, and why is there no carrier coverage promise?
- [0005. Explain the seller's payout in words](adr/0005-explain-seller-payout-in-words.md): how does the sell form present what the seller receives?
- [0006. Triage review findings by truth and consequence](adr/0006-triage-review-findings-by-truth-and-consequence.md): which review findings do you fix, and which do you answer?
- [0007. Answer legacy-row findings as not applicable](adr/0007-answer-legacy-row-findings-as-not-applicable.md): what do you do with a finding about old test rows?
- [0008. Scope admin-web 1.0 as an inbox](adr/0008-scope-admin-web-1-0-as-an-inbox.md): what does admin-web 1.0 include, and for whom?
- [0009. Agents merge their own pull requests](adr/0009-agents-merge-their-own-pull-requests.md): when may an agent push, open, and merge a pull request without the maintainer?
- [Decision log](decision-log.md): what was decided before 2026-12-10? The file is frozen, and new decisions are ADRs.

## Ways of working

- [Conventions for new code](conventions.md): where does a new file go, how is it named, and what volume must it carry?
- [Findings and ideas](findings.md): how do you record a bug, gap, idea, or vulnerability outside the current task?
- [Roadmaps](roadmaps.md): when do you need a roadmap issue, and how do you run one?
- [Worktrees](worktrees.md): what does a new worktree get, how do you merge while other sessions work, and how do you remove it?
- [Agent skills](skills.md): where do skills come from, and how do you update them?
- [Dependencies](dependencies.md): when and how do you update a dependency?
- [Maintenance routine](maintenance.md): what does the weekly and monthly review check?

## Operations

- [Go-live runbook](go-live.md): what must the production Supabase project, Stripe, Envia, and the app builds have before launch?
- [Observability contract](observability.md): what reports to Sentry, and who must look at it?
- [Disposable PostgreSQL tests](postgres-test-harness.md): how do you run real PostgreSQL and locking checks without the full Supabase stack?
- [Export deployed auth catalogs](runbooks/auth-deployed-inventory.md): how does the maintainer collect the deployed auth grants and policies?
- [Deterministic checkout UUID cutover](runbooks/checkout-deterministic-uuid-cutover.md): how was the sandbox moved to UUID v5 checkout identifiers?
- [Deployed confirmation evidence harness](runbooks/confirm-shipment-delivery-deployed-check.md): how does the maintainer check a deployed `confirm-shipment-delivery` function?
- [Deployed notification inventory](runbooks/notification-deployed-inventory.md): how does the maintainer collect the deployed notification catalog?
