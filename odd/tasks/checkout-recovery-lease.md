# Checkout recovery worker: expiring lease (BL13)

Status: closed

Replace the global boolean `system_settings.checkout_recovery_running` with an expiring, holder-only lease, the pattern of `fn_acquire_auto_cancel_lease`.
Branch: `fix/checkout-recovery-lease`. Worktree: `C:/dev/School-portal-worktrees/checkout-recovery-lease`.

## Specs

S1. "el lock checkout_recovery_running del checkout-recovery-worker puede quedar trabado para siempre; evaluar el patrón de lease que expira (como fn_acquire_auto_cancel_lease)."
S2. Backlog BL13: "If that flag is a boolean lock like the old auto-cancel ones, a killed run leaves the worker skipping forever; check its runs and consider the expiring-lease pattern of `fn_acquire_auto_cancel_lease`."
S3. "test primero (RED, después GREEN); probalo en el stack local (Bruno o webhook firmado si toca Edge Functions); RDD assess; commit propio si toca plata, SQL o permisos"
S4. "Marcá el ítem DONE en el backlog, con evidencia, en el mismo PR."

## Tasks

- T1 [done] | S1-S3 | inline | SQL: `fn_acquire_checkout_recovery_lease()` / `fn_release_checkout_recovery_lease(uuid)`, service-only, TTL 600 s, acquire only while `checkout_recovery_enabled`; live harness `scripts/test-checkout-recovery-lease.ts`; Bruno per role. Own commit `47df951`.
- T2 [done] | S1, S3 | inline | Worker acquires the lease, releases it in `finally` without throwing (an unreleased lease expires). Commit `401e0d8`.
- T3 [done] | S1 | inline | Drop `checkout_recovery_running` (apply after T2 is deployed), seed and seed test. Commit with regenerated types (final commit of PR #26).
- T4 [done] | S4 | inline | Production handoff, verification, backlog DONE, PR #26.

## Log

- L1 — User request (2026-10-25): "Trabajá solo BL13 de odd/tasks/cross-module-backlog.md: el lock checkout_recovery_running del checkout-recovery-worker puede quedar trabado para siempre; evaluar el patrón de lease que expira (como fn_acquire_auto_cancel_lease). [...] test primero (RED, después GREEN); probalo en el stack local (Bruno o webhook firmado si toca Edge Functions); RDD assess; commit propio si toca plata, SQL o permisos; PR, CI y merge; borrá el worktree. Marcá el ítem DONE en el backlog, con evidencia, en el mismo PR."
- L2 — Confirmed on the remote project (Supabase MCP, 2026-10-26 ~00:30 UTC): `checkout_recovery_enabled = true`, `checkout_recovery_running = true` (row `updated_at` 2026-04-24), job `checkout-recovery-worker-every-5-minutes` (`*/5`) active, and every response in `net._http_response` retention is 200 `{"received":true,"skipped":true}` (72). So the worker has not processed anything since the flag stuck. No work is waiting today: 0 orders with `payment_processing = true`, 0 `checkout_recovery_shells`. No open PR or worktree touches it; not fixed on `main` (5cd0902).
- L3 — Same boolean-lock pattern in `release-funds` (`release_funds_running`) and `return-delivery-timeout` (`return_delivery_timeout_running`); both `false` on the remote today, and neither has a pg_cron job. Out of scope: Finding issue #25.
- L4 — T1 evidence: live harness RED (exit 1, `column "checkout_recovery_lease_id" does not exist`) -> GREEN 12/0 after `supabase db reset` (TTL 600 s, held, disabled grants nothing, expiry takeover, holder-only release, superseded holder, null id, grants and SECURITY DEFINER, anon/authenticated permission denied, body UNAUTHORIZED, 2 concurrent acquires one winner, 5 concurrent takeovers one winner). Bruno: 6 new requests (anon 401 42501, buyer 403 42501, service acquire, held, non-holder release false, holder release true); full collection 117/117.
- L5 — T2 evidence: unit tests RED (2 fail: missing `./lease.ts`, source still uses the boolean) -> GREEN 31/0; `deno check` clean; ESLint clean. Served worker against the local stack (worker JWT = local service role key, gitignored env file): free lease -> 200 `processed: 0`, lease freed; lease held by a live run -> 200 `skipped`; expired lease (killed run) -> 200 `processed: 0`, lease freed; legacy flag stuck `true` with the lease free (the production state) -> 200 `processed: 0`; recovery disabled -> 200 `skipped`. So once the new worker is deployed the remote resumes without resetting the flag by hand.
- L6 — T3 evidence: seed test RED -> GREEN; after `supabase db reset` with the DROP migration the column is gone (0 rows in `information_schema.columns`) and the harness still passes 12/0. Full `bun test` 3352/0. RDD assess (base `origin/main`, committed): risk medium, `reviewDue: false` (`under_budget`), no independent verifier. Risk: item 1 (migration drops a column), item 2 (SECURITY DEFINER grants), item 4 (concurrency).
- L7 — Production (maintainer applied migration 1, deployed `checkout-recovery-worker`, then applied the DROP; verified through the Supabase MCP): 00:50 UTC run `skipped`, 00:55 UTC (new worker, legacy flag still `true`) 200 `processed: 0`, lease free; grants: anon/authenticated cannot execute, service_role can; security advisors list nothing about the new functions. After the DROP the column is gone and the 01:00 UTC run answered 200 `processed: 0`, lease free. `bun run db:types` also picked up columns and functions deployed from the shipment-cancellations branch; only the checkout-recovery hunks are committed here.
