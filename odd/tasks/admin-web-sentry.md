# admin-web Sentry (#828)

Roadmap #864, item 1. Branch `feat/admin-web-sentry-828`, worktree `admin-products-tests`.
admin-web reports its errors to its own Sentry project, following `docs/observability.md` and the mobile setup from #862.

## Specs

- S1 (#828, Done when): "A thrown error in admin-web reaches Sentry in its own project, production only, with no personal data, following `docs/observability.md`; the error boundary reports it." Amended by L3: "production only" becomes "staging and production, exact values, like mobile".
- S2 Environments (L3): reporting starts only when `VITE_SENTRY_DSN` is set and `VITE_SENTRY_ENVIRONMENT` is exactly `staging` or `production`. Any other value, or none, never reports. Local dev and Playwright never report.
- S3 No personal data (L1, "¿Qué no se debe mandar? (datos de usuario, emails, query strings, montos), y cómo se prueba."): `sendDefaultPii: false`; `beforeSend` drops `user` and `request`; console breadcrumbs are dropped; `fetch`, `xhr` and `navigation` breadcrumbs lose their query and fragment. No tracing, Session Replay or User Feedback. Unit tests prove it with fixtures that carry an email, a query string and an amount.
- S4 Error boundary: one boundary wraps every route, public and login included. It reports the error and shows the Sentry event id as the report id, never `error.message`.
- S5 Global handlers: unhandled errors and rejections are reported by the SDK defaults.
- S6 React Query (L3, "RPC con clasificador, sin Edge"; refined by L5): a global `QueryCache`/`MutationCache` `onError` reports an RPC or table error when its SQLSTATE is class `42`, a PostgREST `PGRST0xx`, `PGRST2xx` or `PGRSTX` code, a class PostgREST answers with a 5xx, or a `P0` code other than `P0001`. It sends a new `RpcError` built from the code and the query key name only. Domain errors (`P0001`, classes `22`, `23`, `28`), network failures, every Edge Function error and plain `Error`s are not reported; programming errors (`TypeError`, `RangeError`, `ReferenceError`, `SyntaxError`) are.
- S7 Source maps (L3): `@sentry/vite-plugin` uploads hidden source maps when `SENTRY_AUTH_TOKEN` is set and deletes the `.map` files from `dist/` after upload. Without the token the build still passes and uploads nothing.
- S8 Project (L3): Sentry project `selene-admin-web` now; `selene-admin-web-prod` at go-live (#49).
- S9 Proof: a local production build with `VITE_SENTRY_ENVIRONMENT=staging` sends a test error that shows up in `selene-admin-web` with environment `staging`, a readable stack trace, and no `user`, `request` or query strings.
- S10 Docs: `docs/observability.md` admin-web row, `docs/go-live.md`, env example names with empty values.

## Tasks

| ID  | Specs      | Route                                           | Commit |
| --- | ---------- | ----------------------------------------------- | ------ |
| T1  | S2, S3, S5 | inline                                          |        |
| T2  | S4         | inline                                          |        |
| T3  | S6         | inline                                          |        |
| T4  | S7, S10    | inline                                          |        |
| T5  | S8, S9     | inline, waits on maintainer Sentry setup        |        |
| T6  | S1         | inline: comments on #828 and #49, PR when asked |        |

T1: `apps/admin-web/src/shared/lib/sentry.ts` + test, `@sentry/react` dependency, init in `main.tsx`.
T2: `error-boundary.tsx` reports and shows the event id; `app.tsx` wraps `<Routes>`.
T3: `query-error-reporting.ts` classifier + test, wired in `query-client.ts`. `edge-client.ts` is unchanged (L5).
T4: `vite.config.ts` plugin, `@sentry/vite-plugin` dev dependency, docs.

## Log

- L1 (maintainer, 2026-12-06): "Tomá #828 (roadmap #864, ítem 1: "Sentry in admin-web"). [...] Antes de implementar, dale una segunda pasada al issue y decime qué opinás [...] ¿Proyecto de Sentry nuevo (selene-admin-web o similar)? [...] decime exactamente qué tengo que crear o cargar yo, paso a paso, y esperá a que lo haga. ¿Qué no se debe mandar? (datos de usuario, emails, query strings, montos), y cómo se prueba. ¿Qué capturamos además del error boundary: errores de React Query/RPC, unhandled rejections? Tené en cuenta la regla 4xx/5xx del contrato."
- L2 (evidence, 2026-12-06): admin-web has no staging and no official deploy; production deploy is #49. Four duplicate Vercel projects build previews. The only boundary wraps `layout.tsx`, so login and public routes have none, and it shows `error.message`. `invokeEdge` drops the HTTP status. #862 is merged.
- L3 (maintainer decisions, 2026-12-06): environments "staging y production, como mobile"; capture "RPC con clasificador, sin Edge"; source maps "Sí, mapas ocultos y borrados del build"; project "selene-admin-web ahora, -prod en el go-live".
- L4 (2026-12-06): `@sentry/react` and `@sentry/vite-plugin` 11.23.0 (2026-12-02, past the 3-day window). Edge Functions use `@sentry/deno` 11.8.0. `.gitignore` already ignores `.env.*`, so `apps/admin-web/.env.local` holds the DSN and token.
- L5 (evidence, 2026-12-06): supabase-js 2.119 returns RPC errors as plain objects `{ message, details, hint, code }` (not `Error` instances), and a network failure as the same shape with `code: ''`; PostgREST gives no HTTP status on the thrown error, so S6 classifies by SQLSTATE. Hooks also throw plain `Error`s for domain and validation messages (`payments-screen.tsx`, `use-connect-payout-release-queue.ts`), and `invokeEdge` throws a plain `Error`, so plain `Error`s are never reported and `edge-client.ts` needs no change. `bun audit --audit-level=high` fails on main for cross-spawn and ws (#878); `@sentry/react` adds neither.
- L6 (2026-12-06): commit 54f16a7b holds T1 and T2 (484 authored lines, past the 400 slice because the module and the boundary share the dependency and knip rejects the module alone).
- L7 (2026-12-06): T4 adds `@sentry/vite-plugin` 11.23.0 (it pulls `@sentry/cli` 3.8.0; `bun audit` still lists only the #878 advisories). A test of the `vite.config.ts` helper was dropped: knip's admin-web entry covers only `src/**/*.test.*`, and widening it changes CI config. A plain build without the token was checked instead (no `.map` in `dist/assets`). The admin-web `.env.example` could not be edited: the agent safety policy blocks reading env files, so the maintainer adds `VITE_SENTRY_DSN=` and `VITE_SENTRY_ENVIRONMENT=` there.
- L8 (sentry-observability session, 2026-12-06): no code overlap; both branches edit `docs/observability.md` and `docs/go-live.md` in different sections, and whoever merges second rebases. Release names are global per org: if admin-web ever creates releases (#732), name them `selene-admin-web@<sha>`. Today the plugin creates none (`release.create`, `finalize` and `inject` are false).
- L9 (independent verify, 2026-12-06): S2, S3, S5, S7, S10 met; S4 and S6 partial. Finding 1: an unhandled `mutateAsync` rejection (`product-management-screen.tsx:272`, `seller-onboarding-screen.tsx:156`) reaches Sentry through the SDK's global handler with the raw PostgREST object in `extra.__serialized__`, bypassing S6. Fixed in `beforeSend` (`filterEvent`): it drops `__serialized__` and runs unhandled rejections through `classifyQueryError`. Finding 2: class `09` added to the server fault classes. The docs claimed the project and alert rules were in place before T5; reworded to pending. Correction to L7: `@sentry/vite-plugin` pulls `sentry@0.50.0`, not `@sentry/cli` (already there through `@sentry/react-native`).
- L10 (native review `review-94a00a1edce1020a`, 2026-12-07): approved over `53afa132..07374ad0` (risk, resilience, reliability; item 5 escalated), authority burned. Six non-blocking findings. Applied: R3-001/R4-001, one RPC fault reported twice (MutationCache and the unhandled rejection) with two fingerprints, now dropped through a `WeakSet` of reported errors; R3-003, linked causes put the rejection mechanism after the first value, now every value is checked; R1-001, emails in boundary and global-handler messages, now masked as `[email]`; R3-004, a `query-client.test.ts` drives a real query and mutation through the caches. Accepted: R3-002, an unhandled rejection of a plain `Error` is dropped, by the S6 rule that plain `Error`s are domain messages. The root boundary wrap in `app.tsx` stays covered by typecheck and the T5 proof only.
