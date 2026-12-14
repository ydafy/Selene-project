# Docs map, C4 containers, glossary and state diagrams (#937, #938, #939)

Status: active

Items 2-4 of roadmap #935: a map of `docs/`, one C4 containers diagram, a small glossary, and state diagrams for the shipment, payout run, product and dispute lifecycles. New documents link the existing ones and never restate them.
Branch: `docs/map-and-state-diagrams`. Worktree: `C:/dev/School-portal-worktrees/docs-map`.

## Specs

- S1 (#937). "Add `docs/README.md` (one line per document, without repeating the root `AGENTS.md` map), `docs/architecture/c4-containers.md` (one Mermaid flowchart: app, admin-web, Edge Functions, Postgres and cron, Stripe, Envia, Expo Push, Sentry, hCaptcha), and a small `docs/glossary.md`. Link existing docs; never restate them."
- S2 (#938). "One `stateDiagram-v2` per lifecycle plus a table of the function that performs each transition. Link `docs/formal/shipment-transfer-cancellation/` and `docs/specs/payout-operating-model.md` instead of repeating their mapping tables. Report transitions the code allows but the design forbids as Finding issues." Lifecycles: shipments and payout runs.
- S3 (#939). "Same format as item 3 for `product_status` and `dispute_status`. Check the guards and triggers on each transition; report mismatches as Finding issues."
- S4. Diagrams come from the code (enums in `packages/types/src/database.types.ts`, SQL functions and triggers under `supabase/schemas/`, Edge Functions), not from memory or older docs. The payout run diagram includes the emergency pause from #973.

## Tasks

- T1 [S1] `docs/README.md`, `docs/architecture/c4-containers.md`, `docs/glossary.md`. Route: worker. Commit: pending.
- T2 [S2, S4] `docs/architecture/state-shipments.md`, `docs/architecture/state-payout-runs.md`. Route: worker. Commit: pending.
- T3 [S3, S4] `docs/architecture/state-products.md`, `docs/architecture/state-disputes.md`. Route: worker with T2. Commit: pending.

## Log

- L1 (maintainer, 2026-12-11): chose to open this work in a new session ("Sí, prepará las 2 notas"), then, leaving for the day, asked the knowledge-base session to do it itself ("Sí, hacelas vos").
