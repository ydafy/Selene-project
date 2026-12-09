# Keep dispute admin notes internal

Advisory GHSA-qfcv-x88q-rmvc (private fork). `public.disputes.admin_notes` holds internal admin text and Stripe refund ids, and today the dispute's buyer and seller can select it. This feature keeps the column for admins only. Work stays in the advisory fork until the maintainer deploys it (`docs/findings.md`, "Report a vulnerability").

## Specs

- S1. A buyer, a seller, or any other non-admin `authenticated` user who selects `disputes.admin_notes` through PostgREST gets a permission error (42501). Every other `disputes` column they can read today stays readable under the same RLS policy.
- S2. An admin reads the notes only through an admin-only `SECURITY DEFINER` RPC that checks `is_admin()`, with `EXECUTE` revoked from `PUBLIC` and `anon`. A non-admin call is refused.
- S3. The admin-web dispute detail still shows the notes ("Sentencia de Mediación"), read through the RPC; its `disputes` select names its columns.
- S4. The app's `disputes` embeds name their columns, and their types exclude `admin_notes`.
- S5. pgTAP proves S1 and S2 (RED before the fix); `client_grants.test.sql` lists the new column grants; every existing check passes.
- S6. Nothing outside this fork describes the issue until it is deployed.

## Tasks

- [x] T1 (S1, S2, S5): column grants, the admin RPC, pgTAP, declarative migration, types. Route: worker. Commit: SQL layer.
- [ ] T2 (S3, S4): admin-web and app selects and types, with tests. Route: worker. Commit: client layer.
- [ ] T3 (S5): run every `ci.yml` check and the `AGENTS.md` checks locally on this branch.
- [ ] T4: maintainer deploys from this branch; then merge from the advisory and close it.

## Log

- L1. Maintainer (2026-12-09): "Ahora, en el fork privado". Found by the independent verifier of roadmap item #936. Map (read-only explorer): every writer is `SECURITY DEFINER` SQL; Edge Functions and Bruno read as service role and name columns; realtime publishes only `products`; the only clear-text reader is admin-web `use-dispute-detail.ts:14` (`select('*', ...)`) shown at `dispute-detail-screen.tsx:202`; the app embeds `disputes(*)` in `use-orders.ts` (206, 207, 236, 258) and `use-shipments.ts` (149, 189); `client_grants.test.sql:43` lists the table-level grant. Chosen fix: column grants (option A); an admin-only notes table (option B) would overlap the money-core plan to stop writing refund ids there (`docs/specs/money-core.md:376`).
- L2. T1 done (worker, 2026-12-08). `disputes.sql` grants `authenticated` SELECT on every column except `admin_notes` (table-level grant removed); new `fn_get_dispute_admin_notes(uuid)` (SECURITY DEFINER, `search_path ''`, STABLE) raises `UNAUTHORIZED_ADMIN_ONLY` (42501) unless `is_admin()`, returns NULL for a dispute without notes and raises `DISPUTE_NOT_FOUND` (P0002) for a missing one; EXECUTE for `authenticated` and `service_role` only. Migration `supabase/migrations/20261209032729_dispute_admin_notes.sql` (declarative sync, reviewed: table REVOKE, the function and its grants, per-column REVOKE/GRANT, nothing else). New `dispute_admin_notes.test.sql` (16 checks); `client_grants.test.sql` lists the 22 column grants instead of the table grant; `function_grants.test.sql` lists the new EXECUTE (surface approved by the parent). RED (`bun run test:db` before the fix): `dispute_admin_notes.test.sql` failed 13/16 (buyer, seller and admin read `admin_notes` with no exception; the RPC did not exist, 42883); every other file passed. GREEN after `supabase db reset`: `bun run test:db` 134 files, 4470 tests, PASS; `db:schema:check`, `db:types:check`, `db:advisors:check` (1 accepted finding, nothing new) and `db:lint:migrations` (0 issues) pass. `git diff --shortstat` (code, excluding this file): 7 files changed, 345 insertions(+), 2 deletions(-). Not run: Bruno per-role calls (step 2 of `supabase/AGENTS.md`).
