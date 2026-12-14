# Payout terminal adapter and Edge type safety

Status: closed

## Objective

Keep a successful atomic terminal payout projection from being misclassified as failure and parked. Resolve the reported Edge Function TypeScript diagnostics in the affected payout functions without changing payout policy or unrelated behavior.

## Evidence and constraints

`fn_project_payout_run_terminal` returns TRUE and commits paid run/mapping/shipment state; `stripe-webhooks/index.ts` validates the result but does not return it, although `connect-payout-reconciliation.ts` requires `Promise<boolean>`. The falsey `undefined` causes a generic park after the successful SQL transaction; subsequent stage events can overwrite the visible failure reason. Supplied deployed SQL definitions match five current RPC bodies. The maintainer reports deploying the affected Edge Functions and a passing fresh ready-balance payout; the original local structural tests were not themselves runtime webhook tests. A separate read-only audit found append-ack and retry-gate defects; they are recorded for later, not authorized in this fix.

Preserve the dirty worktree and user-supplied SQL comparison files. No agent remote SQL, Edge deployment, data repair, Retry, second release, Case 2, or commit. The maintainer requested a deploy handoff only after local verification. The user explicitly prohibited commits, overriding normal work-unit commits.

## TDD and routing

Strict RED–GREEN–REFACTOR enabled by `openspec/config.yaml`; runner `bun test`. Route multi-file writing through one bounded `gentle-ai-worker`; independent command verification through `gentle-ai-verify`. Approximate authored change forecast: 100–220 diff lines; delivery strategy `ask-on-risk`, no commit/PR requested. Do not change tooling/configuration. `deno check` may expose pre-existing remote-import issues; report exact failures rather than bypassing them.

## Tasks

- [x] T1 Reproduce accepted terminal RPC returning true yet the real adapter resolves void, with focused observed RED. Do not substitute a mocked `markRunStatus` that returns true. Route: delegated writer. Evidence: new source-level adapter guard fails specifically on missing `return projected` (1 intended failure); existing reconciliation tests 74 pass. It is structural, not a runtime webhook execution.
- [x] T2 Make the terminal adapter fulfill its boolean contract and prove accepted, refused and RPC-error behavior with focused GREEN, retaining SQL atomicity and park semantics. Route: delegated writer. Evidence: `index.ts` returns verified `true` with explicit `Promise<boolean>`; structural adapter guard 1/1 and reconciliation tests 74/74 pass. Runtime webhook test/typecheck pending.
- [x] T3a Repair known type-only issues in resume-pending-payouts and the unrelated webhook checkout recovery `runtime_version` diagnostic with focused RED/GREEN; do not conflate them with paid reconciliation. Route: delegated writer. Evidence: 2 intended structural RED failures, GREEN resume 28/28 and webhook 75/75; maintainer reports the old editor diagnostics cleared. Deno typecheck remains deferred by user due missing `npm:@types/node`; new distinct diagnostics are T3b.
- [x] T3b Repair the now-located optional `retryRunId` at `release-connect-payout/release-connect-payout.ts:556`, nullable account actionability, and implicit-any Stripe balance/list callbacks in the release/resume entrypoints; retain runtime money safety and focused RED/GREEN. Route: delegated writer. Evidence: malformed explicit retry and null actionability RED 81 pass/2 intended fail, GREEN 83/83; Stripe callbacks annotated with SDK types. User deferred scoped Deno typecheck environment blocker.
- [x] T4 Independently verify focused tests, read back the changed source, and prepare the maintainer-only Edge deployment handoff. Route: independent verifier. Evidence: final focused 158 pass/0 fail; relevant broader Edge suites 202 pass/0 fail; Deno check explicitly deferred by user (previous attempts stopped at missing `npm:@types/node`); runtime deployment was later observed by maintainer (T5). Native review inspect could not isolate this candidate from the dirty worktree and blocked at intended-untracked selection; no START or review claim.
- [x] T5 Maintainer deploys affected Edge Functions and verifies a fresh controlled ready-balance payout without false reconciliation park. Owner: maintainer. Evidence: maintainer reports order `9c33593a-0e11-53ff-bd19-fbd6a53e4b63` / shipment `7fe9270f-500f-5a0b-82cc-17445c28abe3` dashboard success; read-only SQL returned run `a8be831c-2731-4b8e-8389-6aee16da1f1d` `paid/paid_observed`, mapping `paid`, matching `po_1UK8cmPFiXn3mvQJpLWkpaBC`, `paid_at` set, no failure reason or failed_at, 1 mapping/0 inconsistent, 4 event rows all observed_status paid/0 failed. No agent remote action. Follow-up read-only ledger query shows four distinct event IDs: two `payout.updated`, one `payout.paid`, one `payout.created`; all snapshots observed `paid`. Webhook logs reconciled the updates and paid, and recorded the late created event as evidence-only. Future late reversal remains unverified.

## Acceptance and checks

- Accepted terminal RPC result reaches reconciliation as `true`; failed/refused RPC never reports success.
- A focused RED test fails on the existing production adapter and passes after correction, including no false generic park after successful paid projection.
- Reported local Edge TypeScript diagnostics are resolved or their exact environmental baseline is documented without changing config.
- Focused payout webhook/worker/release tests pass; relevant broader suite is run if available, with the previously unknown `npm:zod@4.1.12` import failure reported distinctly.
- Provide maintainer handoff naming affected Edge Functions and no SQL if schema is unchanged. No commit or deployment by the agent.

## Progress

T1–T5 completed for the ready-balance Case 1 snapshot; maintainer reported manual deployment and supplied read-only SQL result confirming aggregate/mapping/payout identity consistency. Later reversal monitoring and separate recovery/retry defects remain outside this work. Latest T3b RED 81 pass/2 intended fail, GREEN 83/83. Independent final focused tests: 158 pass/0 fail; relevant broader Edge suites: 202 pass/0 fail. Three `deno check` attempts stopped before source diagnostics at missing `npm:@types/node`; user deferred that environment issue. Source-string guards and Bun tests are not a runtime webhook or TypeScript check. Native review inspect could not isolate the bounded candidate from the broad dirty worktree; no START. Separate checkout recovery `chargedAmountCents` type warning remains outside this payout fix. No commit or agent deployment.

## Maintainer deployment and verification

No SQL changes or `bun db:types` step. Maintainer reported deploying the affected `release-connect-payout`, `resume-pending-payouts`, and `stripe-webhooks` Edge Functions. No agent remote changes were made. The fresh ready-balance Case 1 SQL snapshot above confirms the current aggregate and mapping state; it does not prove future late failures cannot occur or that every event type was projected correctly. Prior parked runs are not repaired automatically. Retry remains blocked by the separately identified returned-funds gate defect. The separate webhook append-ack defect remains pending.
