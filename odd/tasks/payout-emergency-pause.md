# Emergency pause for outgoing money (#777)

Roadmap #864, item 7 (phase A, runs in parallel with the money core #644). Branch `feat/payout-emergency-pause`, worktree `payout-pause`. The pause is a gate at the entry of the two functions that send money to sellers. It does not read or validate amounts, runs or stages, which #644 redesigns.

## Specs

- S1. Issue #777: "a separate pause that every outgoing-money function above reads on every call, while buyer refunds and cancellations keep working". Scope decided in L3: only `release-connect-payout` (Stripe transfer and payout) and `resume-pending-payouts` (Stripe payout) send money to sellers. `refund-overdue-payout` and `resolve-dispute-refund` refund the buyer, and `resolve-dispute` and `resolve-shipment-refund` move no money; all four keep working while the pause is on.
- S2. Storage. `system_settings` gets `payouts_paused` (boolean, NOT NULL, default false), `payouts_paused_reason` (text), `payouts_paused_at` (timestamptz) and `payouts_paused_by` (uuid, references `profiles`). A CHECK makes the three details all set while paused and all null while not paused. `anon` and `authenticated` get no grant on the new columns.
- S3. Where and who (L4, maintainer answers): "Botón en admin-web con RPC auditada" and "Cualquier admin". Any admin turns the pause on or off from admin-web through an admin-only RPC. Turning it on needs a reason (non-blank after trimming, at most 500 characters). Each change writes one `admin_audit_logs` row with its author; asking for the state it already has changes nothing and writes no row. A non-admin or anonymous caller is refused and nothing changes. A second admin-only RPC returns the current state for admin-web.
- S4. Fail closed. When the `system_settings` row is missing or cannot be read, the payout functions treat the pause as on and send no money.
- S5. `release-connect-payout`, while paused: after the admin check and before any run lookup, run write or Stripe call, it answers 200 with `{ success: false, code: 'payouts_paused', error: 'PAYOUTS_PAUSED' }` for every request mode (new release, replay, retry). No run row is written and Stripe is not called. A non-admin still gets 403.
- S6. `resume-pending-payouts`, while paused: it claims no awaiting-balance run and creates no payout. It still reconciles runs fenced in `payout_create_in_progress` (`payouts.list`, never a create). It reads the flag before each claim, and its response says `paused: true`.
- S7. admin-web, Pagos: a control shows whether payouts are paused, with the reason, the author and the date, and lets an admin pause (with a reason) or resume. A release refused because of the pause shows a Spanish message that says payouts are paused.
- S8. Ways past the control (principles §13), each blocked by a test or documented:
  - a request or cron tick that read the flag as off before it was turned on finishes the run it already started; no new run starts after. Documented in the runbook (wait, then check).
  - a new code path that calls Stripe `transfers.create` or `payouts.create` outside the two gated functions: a guard test fails.
  - a missing row or a failed read: S4.
  - a cached flag: the flag is read on every request and before every claim; a test flips it between two claims.
  - a caller other than an admin, or a direct write by a client: S2 and S3.
- S9. Runbook in `docs/go-live.md`: who turns the pause on (any admin), where (admin-web, Pagos), how to check it took effect, how to turn it off, the SQL Editor fallback when admin-web is down, and how to pause each cron job and webhook through a deploy. The "Open launch dependencies" bullet is replaced by a pointer to that section, with the corrected function list.
- S10. Out of scope (issue #777): `create-connect-payment` reading `is_maintenance` on the server.

## Tasks

- T1. S2, S3, S4 (missing row in SQL). SQL inline. `feat(db)`: pause columns, CHECK, the two admin RPCs, pgTAP per role, grants tests, types. Own commit, native review escalated (item 2). Estimate about 400 lines with the generated migration and types.
- T2. S4, S5, S8. Edge Functions inline. `feat(functions)`: shared pause reader, gate in `release-connect-payout`, response type, guard test for Stripe money calls. About 250 lines. Own commit, native review.
- T3. S4, S6, S8. Edge Functions inline. `feat(functions)`: gate in `resume-pending-payouts`. About 200 lines. Own commit, native review.
- T4. S7. admin-web inline. `feat(admin-web)`: pause control in Pagos, paused release message, tests, Playwright spec. About 350 lines.
- T5. S9. Docs. `docs(go-live)`: runbook section, corrected bullet, Bruno requests for the paused paths.

## Log

- L1. 2026-12-08, maintainer: "master arrancamos con el issue #777, como simepre, dale una segunda revisada, dime que opinas, inevstiga en internet como este issue o de este tipo de issue lo resuelven ellos o solo devs tamebien, yme traes tu veredicto y opinion antes de empezar. Recuerda checar si ae issues relacionados a este abiertos."
- L2. Review evidence (explore handoff): only `release-connect-payout/handler.ts:310` (`transfers.create`), `:400` and `resume-pending-payouts/handler.ts:353` (`payouts.create`) send money to sellers. `refund-overdue-payout` refunds the buyer through `runShipmentCancellation`; `resolve-dispute-refund` refunds the buyer with `reverse_transfer: true`; `resolve-dispute` and `resolve-shipment-refund` only call RPCs. Stripe's per-account payout pause is not available with Accounts v2 and is per account, so the gate lives in our code. Related: #930 (production gets no `system_settings` row; with S4 no payout runs until it is fixed), #524 (same function, kept separate), #929 (adds `supabase/tests/fixtures/settings.psql`; update it when merging `main`).
- L3. 2026-12-08, maintainer: "a si sime cierra master, luz verde entonces." Approves the plan: only the two payout functions, a missing row means paused, the runbook. The gate does not take the current payout model as correct; #647 rewrites the amount checks inside both functions and must keep the gate before any Stripe create (a comment on #647 says so).
- L4. 2026-12-08, maintainer answers: where: "Botón en admin-web con RPC auditada (recomendado)"; who: "Cualquier admin (recomendado)". Reason: `docs/go-live.md` says nobody changes production by hand, so the SQL Editor is only the fallback when admin-web is down.
- L5. States (principles §12). Added: missing settings row (S4); a run fenced in `payout_create_in_progress` when the pause turns on (S6, reconciliation keeps running); a release in flight when the pause turns on (S8, documented). Ruled out: `held-payout-seller-notices` keeps running, because it only notifies sellers of held payouts and sends no money.
- L6. T1 independent verify (gentle-ai-verify): S2 met, S4 (SQL) met, S3 unmet: `btrim()` strips spaces only, so a reason of tabs or newlines passed as non-blank. Fixed with a whitespace regex trim and a pgTAP case (`E'\t\n '`) before the native review. Advisories kept: an admin who paused and then closed their account leaves the pause pointing at the anonymized profile, which any other admin can resume; a repeated pause or a resume with a reason drops that reason, and admin-web shows the stored one.
