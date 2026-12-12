# Admin restore refuses listings of non-active sellers (#880)

Status: closed

`fn_admin_restore_product` restores a hidden listing without checking its seller's account. Follow-up of #866 (`odd/tasks/admin-products-tests.md`).
Branch: `fix/admin-restore-account-880`. Worktree: `C:/dev/School-portal-worktrees/admin-products-tests`.

## Specs

- S1 (#880): "Restore refuses a listing whose seller account is not active (or the decision says why it may), with a pgTAP test, and the screen shows the refusal in Spanish."
- S2 (maintainer, 2026-12-07): "Rechazar: primero reactiva la cuenta" — a `suspended` seller is refused like a `banned` one (closed accounts are `banned`); the admin lifts the suspension first. A refused restore leaves the listing and the audit log unchanged.
- S3 (maintainer, 2026-12-07): "Solo el mensaje de error en español" — the Productos screen adds no new reads; the refusal shows as a plain Spanish toast.

## Tasks

- T1 | S1, S2 | inline | `supabase/schemas/public/functions/fn_admin_restore_product.sql`, one migration, `supabase/tests/database/admin_products.test.sql` | Commit: see L4 (SQL: own commit, native review)
- T2 | S3 | inline | `apps/admin-web/src/features/products/logic/product-action-errors.ts` and its test | Commit: see L6

## Log

- L1 (2026-12-07, maintainer): "okey dale, arranca con 880 master. Igual, echale un segundo vistaso antes de empezar."
- L2 (2026-12-07, second look, explorer): the issue's "becomes buyable" is wrong: `fn_reserve_products` refuses suspended and banned sellers. Real impact: a restored listing shows in `products_public` (no seller check) and can be approved by `fn_resolve_product_verdict` (no seller check). Account status lives in `profiles_private.status` (`active`, `suspended`, `banned`); `fn_close_account` leaves the account `banned` with `status_reason = 'account_closed'`; a suspension lift restores only rows with `deleted_at IS NULL` and a hold, so a restored soft-deleted row of a suspended seller would stay visible and untouched by the lift.
- L3 (2026-12-07, maintainer decisions): suspended "Rechazar: primero reactiva la cuenta (recomendado)"; UI "Solo el mensaje de error en español (recomendado)".
- L4 (2026-12-07, T1 evidence): `admin_products.test.sql` gains 7 assertions (56): sellers 05 (suspended) and 06 (banned, as closure leaves it) each with a listing hidden by an admin while active. RED: tests 25-29 failed (no exception; both listings restored to `verified`; 2 extra audit rows). Fix: restore reads `profiles_private.status` of the seller in the same `FOR UPDATE OF p` select and raises `SELLER_ACCOUNT_NOT_ACTIVE` unless it is `active` (a missing row counts as not active), after the not-hidden check. Migration `supabase/migrations/20261207044227_admin_restore_seller_active.sql` (only `CREATE OR REPLACE`). GREEN: `bun run test:db` 122 files, 4216 tests, PASS; `db:types:check` and `db:schema:check` match; squawk 0 issues.
- L5 (2026-12-07, T1 native review, lineage `review-1b3c8e565c5b75a8`, lenses risk and reliability): approved. Advisory suggestions, not applied: (a) the seller status is read without a row lock, so a restore that overlaps an uncommitted suspension of the same seller could still go through; it needs two admins acting on the same seller at the same moment, which the design target ("sized for a few operators") does not justify guarding; (b) the missing-`profiles_private` branch has no test; it is unreachable because the auth trigger always creates the row.
- L6 (2026-12-07, T2): `productActionErrorMessage` maps `SELLER_ACCOUNT_NOT_ACTIVE` to "La cuenta del vendedor está suspendida o cerrada. Si está suspendida, reactívala en Usuarios y vuelve a restaurar; si está cerrada o baneada, el producto no se puede restaurar." (Usuarios offers `reactivate` through `shared/lib/account-status-actions.ts`). RED: 5 pass, 1 fail; GREEN: `bun test apps/admin-web` 484 pass; lint 0 errors; typecheck, format, knip clean. No e2e change: the mocked Productos spec already drives a refused action to its toast, and the mapping is pinned by the unit test.
- L7 (2026-12-07, CodeRabbit CLI round 1 on the branch): one minor finding, the same as L5 (a): restore read the seller status in the statement that locked only the listing, so a suspension committing meanwhile could slip past. Two reviewers raised it and the fix is small, so it is applied after all: restore reads `seller_id`, locks the seller's `profiles_private` row `FOR SHARE`, then locks the listing `FOR UPDATE` (the order a suspension uses: `fn_admin_update_user_status` locks `profiles_private` `FOR UPDATE`, then updates listings). Migration `supabase/migrations/20261207045310_admin_restore_lock_seller.sql`. A single pgTAP session cannot race a suspension, so a structural assertion pins the lock order (57); RED 56 pass, 1 fail; GREEN `bun run test:db` 122 files, 4217 tests, PASS; types and schema match; squawk 0 issues.
- L8 (2026-12-07, lock-order native review, lineage `review-459bac451b179a79`, lenses risk and resilience): approved. Advisory suggestion, not applied: `seller_id` is read before the locks; no path reassigns it (the owner policies require `seller_id = auth.uid()`, and no RPC changes it).
