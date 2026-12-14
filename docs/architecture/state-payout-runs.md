# Payout run status lifecycle

A payout run (`public.connect_payout_runs`) is one admin-approved Stripe payout to one seller for a batch of completed shipments, and its `status` column records where that payout stands. `status` is `text` with the `connect_payout_runs_status_check` constraint: `pending_reconciliation`, `paid`, `failed`, `canceled`, `reconciliation_needed`. This page is read from the SQL functions under `supabase/schemas/` and the Edge Functions under `supabase/functions/`.

`status` is not the release stage. The finer `release_stage` column (`ready` through `action_required`) and the Stripe payout states are specified in the [payout operating model](../specs/payout-operating-model.md), and webhook reconciliation in [Connect payout reconciliation](../specs/connect-payout-reconciliation.md). The race between a shipment transfer and a cancellation is modelled in [Shipment transfer vs shipment cancellation (TLA+)](../formal/shipment-transfer-cancellation/README.md), "Code mapping". This page does not repeat their tables.

## Diagram

```mermaid
stateDiagram-v2
  [*] --> pending_reconciliation: release-connect-payout createRun
  note right of pending_reconciliation
    Emergency pause (system_settings.payouts_paused)
    blocks createRun, fn_claim_awaiting_balance_payout_run,
    fn_begin_payout_create_fence, fn_begin_manual_payout_create_fence
    and fn_begin_shipment_transfer, so no new run starts
    and no run gets a new Stripe payout or transfer
  end note
  pending_reconciliation --> reconciliation_needed: park or abort
  reconciliation_needed --> pending_reconciliation: fn_commit_connect_account_refresh
  pending_reconciliation --> paid: fn_project_payout_run_terminal
  pending_reconciliation --> failed: fn_project_payout_run_terminal, fn_fail_payout_create_from_fence
  pending_reconciliation --> canceled: fn_project_payout_run_terminal, fn_complete_overdue_payout_refund
  reconciliation_needed --> paid: fn_project_payout_run_terminal
  reconciliation_needed --> failed: fn_project_payout_run_terminal
  reconciliation_needed --> canceled: fn_project_payout_run_terminal, fn_complete_overdue_payout_refund
  paid --> failed: fn_project_payout_run_terminal
  failed --> pending_reconciliation: fn_atomic_payout_resume_mapping
  paid --> reconciliation_needed: webhook park
  failed --> reconciliation_needed: webhook park
  canceled --> reconciliation_needed: webhook park
```

"park or abort" is any of `fn_park_payout_run_from_fence`, `fn_block_payout_run_for_account_actionability`, `fn_commit_connect_account_refresh`, `fn_abort_payout_create_to_action_required`, `fn_mark_payout_run_sync_failed`, `fn_mark_payout_run_reconciliation_needed`, and `fn_decide_rejected_payout_stage_park`. "webhook park" is `fn_mark_payout_run_reconciliation_needed` or `fn_decide_rejected_payout_stage_park`. The table names the guard of each one.

## Transitions

All the SQL functions below are `SECURITY DEFINER`, granted to `service_role` only, and live in `supabase/schemas/public/functions/<name>.sql`.

| From                                                   | To                           | Performed by                                                                                                                                                                                                                  | Guard                                                                                                                                                                                                                                                                                         |
| ------------------------------------------------------ | ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| (none)                                                 | `pending_reconciliation`     | `release-connect-payout`, `createRun` insert with `release_stage = 'release_accepted'` (`supabase/functions/release-connect-payout/handler.ts`, `supabase/functions/release-connect-payout/release-connect-payout.ts`)        | Caller's `profiles_private.role` is `admin`. `isPayoutsPaused()` is false, read before any run lookup or write (fails closed). Unique `idempotency_key` reuses an existing run. A retry run sets `retry_of_run_id`, and `idx_connect_payout_runs_one_retry_per_parent` allows one per parent. |
| `pending_reconciliation`                               | `reconciliation_needed`      | `fn_park_payout_run_from_fence`, called by `release-connect-payout`                                                                                                                                                           | Stage `payout_create_in_progress`, expected stage version, no executor claim, no Stripe payout id, status `pending_reconciliation`, and the seller account is refresh-pending or not actionable. An actionable account requeues to `awaiting_connected_balance` with the status unchanged.    |
| `pending_reconciliation`                               | `reconciliation_needed`      | `fn_block_payout_run_for_account_actionability`, called by `resume-pending-payouts` (`supabase/functions/resume-pending-payouts/handler.ts`)                                                                                  | Live claim token and lease, expected stage version, no Stripe payout id, stage `awaiting_connected_balance` or `payout_create_in_progress`, and the account is missing, refresh-pending, or not actionable.                                                                                   |
| `pending_reconciliation`                               | `reconciliation_needed`      | `fn_commit_connect_account_refresh`, called by `stripe-webhooks` on a Connect account update (`supabase/functions/stripe-webhooks/handler.ts`)                                                                                | Account refresh generation and event match. Account not actionable. Run has no Stripe payout id, its reason is not already `account_not_actionable`, and its stage is `release_accepted`, `transfer_created`, `awaiting_connected_balance`, or NULL.                                          |
| `pending_reconciliation`                               | `reconciliation_needed`      | `fn_abort_payout_create_to_action_required`, called by `release-connect-payout` and `resume-pending-payouts` (`supabase/functions/resume-pending-payouts/reconciliation-adapter.ts`)                                          | Stage `payout_create_in_progress`, expected stage version, and the claim token when one is passed. Used when the Stripe payout create outcome cannot be matched to one payout.                                                                                                                |
| `pending_reconciliation`                               | `reconciliation_needed`      | `fn_mark_payout_run_sync_failed`, called by `release-connect-payout`                                                                                                                                                          | Status not `paid`, `failed`, or `canceled`. Attaches the Stripe payout id when absent and keeps the stage.                                                                                                                                                                                    |
| `pending_reconciliation`, `paid`, `failed`, `canceled` | `reconciliation_needed`      | `fn_mark_payout_run_reconciliation_needed`, called by `stripe-webhooks` when a payout event conflicts with the run                                                                                                            | No status guard, by design: the handler comment says a genuine conflict may park a terminal run. Skips only a repeat with the same reason. Keeps `paid_at` and `failed_at`.                                                                                                                   |
| `pending_reconciliation`, `paid`, `failed`, `canceled` | `reconciliation_needed`      | `fn_decide_rejected_payout_stage_park`, called by `stripe-webhooks` when `fn_project_payout_run_stage` refuses a `payout_pending` or `payout_in_transit` event                                                                | Parks unless the run is a complete `paid` or `failed` projection of the same payout. A different payout id parks with `PAYOUT_STAGE_PAYOUT_ID_MISMATCH`. Conditional on the stage version read under the row lock.                                                                            |
| `reconciliation_needed`                                | `pending_reconciliation`     | `fn_commit_connect_account_refresh`, called by `stripe-webhooks`                                                                                                                                                              | Account now actionable. Run has `action_required_reason = 'account_not_actionable'`, stage `action_required`, and no Stripe payout id. Sets stage `awaiting_connected_balance`. Every other park waits for an admin.                                                                          |
| `pending_reconciliation`, `reconciliation_needed`      | `paid`, `failed`, `canceled` | `fn_project_payout_run_terminal`, called by `stripe-webhooks` through `markConnectPayoutRunStatus` on `payout.paid`, `payout.failed`, `payout.canceled` (`supabase/functions/stripe-webhooks/connect-payout-adapters.ts`)     | The run's `stripe_payout_id` equals the event's payout. Status not already terminal. Sets the matching stage (`paid_observed`, `payout_failed`, `payout_canceled`), moves the shipment mappings, and sets or clears `shipments.stripe_payout_id`.                                             |
| `paid`                                                 | `failed`                     | `fn_project_payout_run_terminal`, same caller                                                                                                                                                                                 | Late `paid` to `failed` reversal: the failure's `occurred_at` is not earlier than `paid_at`. `paid` is never written over `failed` or `canceled`.                                                                                                                                             |
| `pending_reconciliation`                               | `failed`                     | `fn_fail_payout_create_from_fence`, called by `release-connect-payout` and `resume-pending-payouts`                                                                                                                           | Stripe rejected the payout create. Stage `payout_create_in_progress`, expected stage version, claim token when passed, no Stripe payout id.                                                                                                                                                   |
| `pending_reconciliation`, `reconciliation_needed`      | `canceled`                   | `fn_complete_overdue_payout_refund`, through `fn_apply_shipment_cancellation_refund_event` (from `refund-overdue-payout` and `stripe-webhooks`) or `fn_resolve_shipment_cancellation_refund` (from `resolve-shipment-refund`) | An overdue payout refund (#549) refunded the run's last open shipment, the mapping never started a transfer, and the run has no Stripe payout id. A run that still holds other shipments stays `reconciliation_needed` with reason `overdue_payout_refunded`.                                 |
| `failed`                                               | `pending_reconciliation`     | `fn_atomic_payout_resume_mapping` in `retry` mode without a parent, called by `release-connect-payout` (`supabase/functions/release-connect-payout/atomic-resume-adapter.ts`)                                                 | Only a failed run that never reached Stripe: no Stripe payout id, no `payout_create_attempted_at`, stage NULL or `payout_failed`, no retry child. Every mapped shipment is `completed`, belongs to the seller, and is not active in another run. A failed payout is retried as a child run.   |

### Emergency pause

`fn_admin_set_payouts_pause` (#777, merged in #973) lets an active admin set `system_settings.payouts_paused` with a reason, and lift it with the `payouts_paused_at` they confirmed. The pause changes no run status. It refuses new work at these points, and a missing settings row counts as paused:

- `release-connect-payout` reads it before any run lookup or write and answers `PAYOUTS_PAUSED`.
- `resume-pending-payouts` reads it before each claim and stops claiming.
- `fn_claim_awaiting_balance_payout_run` returns no run.
- `fn_begin_payout_create_fence`, `fn_begin_manual_payout_create_fence`, and `fn_begin_shipment_transfer` raise `PAYOUTS_PAUSED` under a `FOR SHARE` lock on the settings row.

A Stripe call whose fence committed before the pause still runs, and its webhook still moves the run to `paid`, `failed`, or `canceled`.

## Known gaps

None found. The transitions above match the payout operating model and the run comments, including the late `paid` to `failed` reversal and parking a terminal run on a webhook conflict.
