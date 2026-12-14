# Payout evidence acknowledgement and retry safety

Status: closed

## Objective

Close two independently identified payout safety defects without changing the verified ready-balance paid happy path: a failed event-evidence append must not be acknowledged to Stripe, and a child payout retry must require authoritative Stripe failure plus returned-funds evidence.

## Source evidence and constraints

`stripe-webhooks/connect-payout-reconciliation.ts` catches both pre-append payout-ID attachment and `appendEventEvidence` failures, parks the run, then returns `reconciliation_needed`; the webhook responds HTTP 200 even though no event row was saved and no replay consumer was found. `release-connect-payout/release-connect-payout.ts` currently accepts a DB parent with `status='failed'` alone. `fn_fail_payout_create_from_fence` can produce that status with no payout object, so no authoritative failed payout or reversal exists. Current specs require append-only event evidence and retry only after confirmed Stripe failure with returned funds. The old ready-balance Case 1 run was verified paid; no change or repair to it is authorized.

Preserve the dirty worktree, user-supplied SQL comparison files, and unrelated changes. No agent commit, deploy, remote SQL, secret/configuration changes, actual Retry, second release, Case 2, or mutation of historical runs. The maintainer deploys any Edge changes manually. Do not weaken financial policy to make the failed-create case retryable: block and surface it for a separate decision. No UI redesign in this work unit.

## TDD and routing

Strict TDD enabled by `openspec/config.yaml`, exact runner `bun test`. Delegate multi-file writing through one bounded `gentle-ai-worker` at a time and independent verification through `gentle-ai-verify`. Approximate authored diff forecast 160–330 lines; delivery strategy ask-on-risk, but no commit or PR authorized. Retain source-level RED/GREEN evidence and exact command outputs. `deno check` was previously blocked on missing `npm:@types/node`; user deferred fixing that environment. Broader suite previously had an unclassified `npm:zod@4.1.12` import failure; do not change tooling to hide it.

## Tasks

- [x] T1 Observe RED: pre-append attachment or append RPC failure cannot yield webhook success/HTTP 200, with safe parking if possible; retain duplicate-event and post-append projection-replay behavior. Route: delegated writer, test only. Evidence: `bun test supabase/functions/stripe-webhooks/connect-payout-reconciliation.test.ts`: 73 pass, 2 intended RED (both missing-evidence paths resolve instead of rejecting).
- [x] T2 Propagate either missing-evidence failure to the existing webhook non-2xx path with a focused GREEN, preserving any safe park and event idempotency. Route: delegated writer; Edge source/test only. Evidence: `bun test supabase/functions/stripe-webhooks/connect-payout-reconciliation.test.ts supabase/functions/stripe-webhooks/connect-payout-terminal-adapter.test.ts`: 78 pass/0 fail; preserves original error if parking also fails. HTTP outer catch structurally routes rejection to non-2xx; no integral HTTP test yet.
- [x] T3 Observe RED: retry denied before child creation/Stripe create for missing payout ID, non-failed authoritative Stripe status, missing failure-balance transaction, or retrieval failure, while confirmed failed plus returned funds may continue. Route: delegated writer, tests only. Evidence: `bun test supabase/functions/release-connect-payout/release-connect-payout.test.ts`: 53 pass/6 intended RED (five unsafe authorizations plus missing authority retrieval on valid case).
- [x] T4 Gate child retry on server-derived connected account Stripe payout retrieval and returned-funds evidence with focused GREEN; no new transfer, no client amounts and no relaxation of retry idempotency. Route: delegated writer; release Edge source/test only. Evidence: `bun test supabase/functions/release-connect-payout/release-connect-payout.test.ts supabase/functions/stripe-webhooks/connect-payout-reconciliation.test.ts`: 140 pass/0 fail; also checks payout identity, integer cents and MXN currency.
- [x] T5a Close the verifier-found same-class adapter gap: malformed null/non-boolean append RPC data must not impersonate a duplicate or yield HTTP success without evidence. Observe focused RED then GREEN; source/test only. Evidence: adapter structural guard RED 1 pass/1 intended fail, GREEN 2 pass/0 fail; webhook focused 79 pass/0 fail. Exact false retains legitimate duplicate semantics.
- [x] T5b Repeat independent focused and relevant broader verification, structural readback of money boundaries, and maintainer-only deployment handoff. Route: independent verifier. Evidence: `bun test supabase/functions/release-connect-payout/release-connect-payout.test.ts supabase/functions/stripe-webhooks/connect-payout-reconciliation.test.ts supabase/functions/stripe-webhooks/connect-payout-terminal-adapter.test.ts`: 142 pass/0 fail; `bun test supabase/functions/release-connect-payout supabase/functions/stripe-webhooks supabase/functions/resume-pending-payouts`: 215 pass/0 fail. First verifier's malformed-result finding closed in T5a. The first post-T5a verifier attempt failed internally; a fresh independent run completed with these counts. Deno check intentionally deferred. Native review inspect blocked at intended-untracked selection and broad dirty tracked scope; no START.

## Acceptance criteria

- A webhook delivery without durable payout event evidence never receives an application-level success acknowledgement; transient append failure remains retryable by Stripe.
- A parent DB `failed` row alone cannot create or reuse authorization for a new payout. Only a server-retrieved matching Stripe Payout with `status='failed'` and a nonempty `failure_balance_transaction` permits a child creation; missing object/evidence or retrieval error fails closed before any child run or Stripe create.
- Existing paid happy path and append-before-projection/duplicate idempotency remain intact; focused RED then GREEN and independent verification are observed.
- No database migration expected unless investigation proves otherwise; any required SQL must follow the maintainer's manual deployment protocol.

## Progress

T1–T5b local work completed with final independent 142/142 focused and 215/215 broader Edge tests. HTTP/Stripe live checks and Deno typecheck not run; Deno previously blocked on missing `npm:@types/node` and deferred by user. Native review inspect found a broad dirty tracked scope and required intended-untracked selection; no isolated START, receipt, commit, deploy, SQL, actual Retry or payout was performed. Maintainer handoff: deploy `stripe-webhooks` and `release-connect-payout` Edge Functions (no new SQL, secrets, cron, webhook registration or generated types), then verify an isolated failed append returns non-2xx/Stripe retries and safe staged Retry on a fresh failed payout with returned funds. Run-not-found/payout-ID mismatch remain existing ignored HTTP 200 paths outside this fix. The historic Case 1 run remains untouched; Phase 2D E2Es/admin sign-off remain pending.
