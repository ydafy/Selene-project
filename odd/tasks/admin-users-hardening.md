# Harden Usuarios, PR 1 (#870)

Roadmap #864, item 10. PR 1 covers the Usuarios reads that do not touch orders, shipments or disputes. PR 2 (after #649) covers reads 3 and 9-13 of `use-user-detail.ts`. Branch `feat/admin-users-870`.

## Specs

- S1. "las lecturas directas de Usuarios que NO tocan pedidos ni envíos (perfil, cuenta, profiles_private, verificación, reportes): revisar grants y RLS por rol en el stack local". The PR 1 sources are `admin_user_directory_view`, `addresses`, `products`, `admin_user_notes`, `admin_audit_logs`, `reports`, `reviews`, `profiles_private` and `seller_trust_stats`. Each one gets a pgTAP test that proves what anon, a non-admin authenticated user, the row owner where it applies, and an admin can read.
- S2. "mover detrás de una RPC lo que no debería ser lectura directa". Maintainer decision (2026-12-07, "si a todo"): no new RPC. Reads stay direct, select explicit columns instead of `*`, and are proven per role. A read moves behind an RPC only if its per-role test fails.
- S3. "tests de la búsqueda y de cada pestaña que sigue". The list search, the status filter, the sort and the pagination in `use-users.ts` have tests, and so does every kept tab of the user detail (Resumen, Finanzas, Seguridad) for the PR 1 reads.
- S4. "Sin features nuevas."
- S5. Finanzas stays, without the raw Stripe account ID (maintainer decision 2a). The onboarding status, phone and addresses stay.
- S6. Bundle #912: the home counts refresh after a user suspension or reactivation from Usuarios.
- S7. `admin_user_notes`: one policy per operation instead of `FOR ALL`; the INSERT policy has `WITH CHECK (admin_id = auth.uid())` so an admin cannot write a note under another admin's name.
- S8. A failed read in the user detail is visible in its section; it is never turned into an empty list or a zero (today `safeQuery` hides errors as "0 reportes" or "sin direcciones").
- S9. The search text is escaped before it reaches the PostgREST `.or(...ilike...)` filter: `,` `.` `:` `(` `)` `"` `\` `%` and `_` match literally.
- S11. "me gusta ese filtro master, digo, suena a un cambio chico, mas no se que opines. Si aplicarlo require mucho mas cmbios, los quitamos, si no, agregalo". The "Más ventas" sort and the rank badge on each user card in the list work: `admin_user_directory_view` exposes `sold_count`, `verified_count` and `processed_count` (from `seller_trust_stats`, 0 when the user has no listings, null for a non-admin), proven per role.
- S10. Out of scope for PR 1: reads 3, 9, 10, 11, 12 and 13 (orders, order_items, disputes) stay as they are until PR 2.

## Tasks

- T1. S7. SQL writer. `fix(db)`: split the `admin_user_notes` policies, WITH CHECK, pgTAP. Own commit, native review escalated (item 2). Commit: pending.
- T2. S1, S2. SQL writer. `test(db)`: per-role read tests for the PR 1 sources. Commit: pending.
- T3. S3, S9. Frontend writer. `fix(admin-web)`: escape the user search, tests for search, filter, sort and pagination. Commit: pending.
- T4. S2, S3, S4, S5, S8. Frontend writer. `refactor(admin-web)`: PR 1 reads in `use-user-detail.ts` with explicit columns, visible errors, inventory count, bounded reviews; Finanzas without the raw Stripe ID; tests. Commit: pending.
- T5. S6. Frontend writer. `fix(admin-web)`: refresh home counts after a suspension (#912). Commit: pending.
- T7. S11. SQL writer. `fix(db)`: seller counts in `admin_user_directory_view`, per-role test, types; admin-web test that "Más ventas" orders by `sold_count` and the card shows the rank. Commit: pending.
- T6. S3. Frontend writer. `test(e2e)`: Playwright spec for the kept tabs and the search. Commit: pending.

## Log

- L1. User request (2026-12-07): "Tomá #870 (roadmap #864, ítem 10: "Harden Usuarios: prove its reads, test it, freeze it"). Worktree: C:/dev/School-portal-worktrees/admin-users-870, rama feat/admin-users-870 (ya creada desde origin/main, dependencias instaladas). Decisión mía del 2026-12-08: #870 dice "Can start: after #649", así que lo partimos en dos PRs del mismo issue. - PR 1 (ahora): las lecturas directas de Usuarios que NO tocan pedidos ni envíos (perfil, cuenta, profiles_private, verificación, reportes): revisar grants y RLS por rol en el stack local, mover detrás de una RPC lo que no debería ser lectura directa, y tests de la búsqueda y de cada pestaña que sigue. Sin features nuevas. Si una pestaña no pasa la barra a un costo razonable, proponé quitarla y esperá mi decisión. - PR 2 (después de #649): las lecturas de pedidos y envíos. Antes de implementar, dale una segunda pasada al issue (#870, #864 y su comentario de tiers del 2026-12-05) y a features/users/hooks/use-user-detail.ts (las 13 lecturas), y decime qué lecturas van en cada PR, qué cambiarías y si necesitás una decisión mía. Revisá los issues abiertos del área admin-web que toquen Usuarios. Hay sesiones en paralelo (money-core #648, sentry-observability): avisales qué archivos vas a tocar antes de escribir. Contexto: Sentry en admin-web ya está en main (#906): un error nuevo en una RPC de Usuarios con SQLSTATE 42 se reporta a selene-admin-web."
- L2. Second pass: `use-user-detail.ts` has 15 reads, not 13. `admin-web/src/features/verify/components/verification-detail.tsx:65` inserts into `admin_user_notes` directly, and the `FOR ALL` policy does not force `admin_id = auth.uid()`. The search in `use-users.ts` interpolates raw text into `.or()`. `safeQuery` turns errors into empty fallbacks. Research: Supabase docs prefer `security invoker`, one policy per operation, pgTAP per role; PostgREST reserved characters must be quoted.
- L3. Maintainer (2026-12-07): "si a todo master, dale." Decisions: 1a no new RPC, reads proven per role; 2a keep Finanzas without the raw Stripe ID; 3a bundle #912; 4a fix the notes policy in PR 1 in its own commit with native review.
- L4. Finding from T3: "Más ventas" orders by `sold_count`, which `admin_user_directory_view` never had (PostgREST 42703), and `UserCard` reads `sold_count`, `verified_count`, `processed_count` from it, so every card shows the lowest rank. The review average comes from `profiles.average_rating` (kept by `internal.fn_refresh_seller_stats`), no new SQL.
- L5. Maintainer (2026-12-07): "a ya enetndi, me gusta ese filtro master, digo, suena a un cambio chico, mas no se que opines. Si aplicarlo require mucho mas cmbios, los quitamos, si no, agregalo". Cost measured: one view change (join `seller_trust_stats`, three columns), one migration, types, one pgTAP test, about 100 lines. Decision: add it (T7).
