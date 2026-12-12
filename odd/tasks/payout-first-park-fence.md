# Guard payout progress conflict parking

Status: closed

## Objective

Prevent a stale payout-progress rejection from parking a newer complete, same-payout paid projection, without hiding a genuine mismatch, incomplete paid state, or late paid-to-failed reversal. Preserve immutable event evidence and the terminal/shipments atomic RPC.

## Evidence and uncertainty

Fresh sandbox run `acd3e0e3-8fb1-4673-bb89-d501a4ec7e6e` has observed Stripe paid, local paid mapping and shipment payout ID, but is parked `reconciliation_needed/action_required` with `PAYOUT_STAGE_PROJECTION_CONFLICT`. Its exact first rejected RPC state is not in retained logs; four same-second event receipts alone cannot establish this race as its specific cause. A source-level race exists between stage-RPC refusal and the subsequent run-ID-only park, which may overwrite a later paid projection. A complete paid run already held by the stage RPC would return TRUE under the latest migration; this task fences the remaining cross-RPC gap rather than weakening the stage/terminal guards.

## Boundaries

No SQL remote execution, Edge deployment, secrets, cron, Stripe mutation, generated-type edit/regeneration before maintainer confirms deployment, repair of parked runs, Retry, second release, Case 2, dashboard redesign, or commit without maintainer request. Preserve all unrelated worktree changes. A sandbox E2E remains pending.

## TDD, routing, checks

Strict TDD from `openspec/config.yaml`, runner `bun test`. Delegate RED/test and multi-file writer; independent verify afterwards. Forecast ~250-400 authored changed lines plus mirrored canonical SQL. The repository's broader suite previously failed on an unrelated-looking `npm:zod@4.1.12` import with unknown baseline; do not change tooling to bypass it.

## Tasks

- [x] T1 Prove RED delayed-park-after-paid and negative real-conflict behavior. Focused `bun test supabase/functions/stripe-webhooks/connect-payout-reconciliation.test.ts supabase/migrations/__tests__/connect_payout_stage_fencing.test.ts`: 104 pass, 4 intended RED (missing stage-specific decision on superseded paid, incomplete/different payout refusal, missing new additive guarded-park migration). Existing DB-error escalation and paid→failed tests pass. T2 must implement the decision and SQL; T1 changed tests only.
- [x] T2 Add an additive stage-specific, identity-bound atomic park decision and narrow webhook handling, with safe operational diagnostics; keep SQL canonical source matched. Initial 111/111 focused tests exposed two review blockers: a payout-ID mismatch was not durably parked and a decision error could invoke the unfenced park. RED 111 pass/2 fail, then GREEN 113/113 after locking the mismatch park and propagating decision errors for webhook retry. A duplicate-progress regression required the follow-up additive stage override below. Final focused validation 117 pass, 0 fail.
- [ ] T3 Independent focused verification passed (117 tests, 633 assertions). Manual SQL/Edge handoff is prepared below; PostgreSQL runtime checks, remote application, generated types, broader suite and fresh E2E remain pending, so T3 is not checked off.

## Independent verifier follow-up

- [x] Add an additive `20260923030000_idempotent_payout_progress_regression.sql` stage override: under the same run lock, a healthy same-payout `payout_in_transit` run with cleared claims treats replayed `payout.created` as a side-effect-free TRUE. Keep paid completeness, identity, terminal refusal and guarded conflict parking intact. Canonical operational SQL ends with the byte-identical override.
- [x] Strict RED for the SQL-text assertion only: focused command yielded 113 pass, 1 intended failure (new migration absent). GREEN then yielded 114 pass, 0 fail. Subsequent handler-level sequence model covers first created, in-transit update, and replay of the same created event ID; claimed and action-required refusals route to guarded parking. The model was added after SQL GREEN and has no observed pre-SQL behavioral RED. Focused validation after it: 117 pass, 0 fail. Neither mocked handler behavior nor SQL-text assertions execute Postgres.
- [ ] Maintainer applies the new SQL through Dashboard after prior ordered migrations, then verifies duplicate created delivery after in-transit preserves stage/version/status and one evidence row. No remote changes or commit authorized here.

## Maintainer-only deployment handoff

1. Confirm the previously applied `20260923000000_idempotent_connect_payout_terminal_projection.sql` and `20260923010000_late_payout_progress_after_paid.sql` remain installed. Apply `supabase/migrations/20260923020000_guard_payout_stage_conflict_park.sql` first, then `supabase/migrations/20260923030000_idempotent_payout_progress_regression.sql` through the Supabase Dashboard. `supabase/queries/payments/connect_payout_stage_fencing.sql` is the canonical copy, not a second migration to execute. Stop on SQL error; no agent applies remote changes.
2. After maintainer confirms SQL application, run `bun db:types`; verify `fn_decide_rejected_payout_stage_park` has run/payout/stage/reason inputs and text return. Then deploy only the affected `stripe-webhooks` Edge Function. No new secrets, cron jobs, or webhook subscription changes are introduced; retain the signed Connect payout subscription.
3. Verify service_role-only EXECUTE for the new RPC, genuine mismatch persisted as Action required without changing payout ID, complete same-payout paid remains paid after delayed stage refusal, and duplicate `payout.created` after in-transit leaves stage/version unchanged with one append-only evidence row. Observe a fresh controlled sandbox Case 1; this does not repair already-parked runs. Existing run recovery requires a separate maintainer decision. Do not Retry, re-release, or advance Case 2 until Case 1 is confirmed.

## Verification and commit

Independent focused `bun test supabase/functions/stripe-webhooks/connect-payout-reconciliation.test.ts supabase/migrations/__tests__/connect_payout_stage_fencing.test.ts`: 117 pass, 0 fail, 633 assertions. Static SQL guards and modeled webhook tests do not execute PostgreSQL or establish this live run's first failure; source-level stale-park race is fixed but retrospectively unproven. Broader suite previously failed on the `npm:zod@4.1.12` import with unknown baseline; it was not rerun or worked around. No remote deployment, generated type edit or commit was performed in this work unit.
