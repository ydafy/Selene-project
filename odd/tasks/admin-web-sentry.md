# admin-web Sentry (#828)

Roadmap #864, item 1. Branch `feat/admin-web-sentry-828`, worktree `admin-products-tests`.
admin-web reports its errors to its own Sentry project, following `docs/observability.md` and the mobile setup from #862.

## Specs

- S1 (#828, Done when): "A thrown error in admin-web reaches Sentry in its own project, production only, with no personal data, following `docs/observability.md`; the error boundary reports it." Amended by L3: "production only" becomes "staging and production, exact values, like mobile".
- S2 Environments (L3): reporting starts only when `VITE_SENTRY_DSN` is set and `VITE_SENTRY_ENVIRONMENT` is exactly `staging` or `production`. Any other value, or none, never reports. Local dev and Playwright never report.
- S3 No personal data (L1, "¿Qué no se debe mandar? (datos de usuario, emails, query strings, montos), y cómo se prueba."): `sendDefaultPii: false`; `beforeSend` drops `user` and `request`; console breadcrumbs are dropped; `fetch`, `xhr` and `navigation` breadcrumbs lose their query and fragment. No tracing, Session Replay or User Feedback. Unit tests prove it with fixtures that carry an email, a query string and an amount.
- S4 Error boundary: one boundary wraps every route, public and login included. It reports the error and shows the Sentry event id as the report id, never `error.message`.
- S5 Global handlers: unhandled errors and rejections are reported by the SDK defaults.
- S6 React Query (L3, "RPC con clasificador, sin Edge"): a global `QueryCache`/`MutationCache` `onError` reports an RPC error only when its HTTP status is 500 or more or its SQLSTATE class is `42`; domain errors (`P0001`, classes `22` and `23`), network failures and every Edge Function error are not reported. Unknown non-HTTP errors are reported. Fingerprints use the code, never the message.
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
T3: `edge-client.ts` keeps the status; `query-client.ts` classifier + test.
T4: `vite.config.ts` plugin, `@sentry/vite-plugin` dev dependency, docs.

## Log

- L1 (maintainer, 2026-12-06): "Tomá #828 (roadmap #864, ítem 1: "Sentry in admin-web"). [...] Antes de implementar, dale una segunda pasada al issue y decime qué opinás [...] ¿Proyecto de Sentry nuevo (selene-admin-web o similar)? [...] decime exactamente qué tengo que crear o cargar yo, paso a paso, y esperá a que lo haga. ¿Qué no se debe mandar? (datos de usuario, emails, query strings, montos), y cómo se prueba. ¿Qué capturamos además del error boundary: errores de React Query/RPC, unhandled rejections? Tené en cuenta la regla 4xx/5xx del contrato."
- L2 (evidence, 2026-12-06): admin-web has no staging and no official deploy; production deploy is #49. Four duplicate Vercel projects build previews. The only boundary wraps `layout.tsx`, so login and public routes have none, and it shows `error.message`. `invokeEdge` drops the HTTP status. #862 is merged.
- L3 (maintainer decisions, 2026-12-06): environments "staging y production, como mobile"; capture "RPC con clasificador, sin Edge"; source maps "Sí, mapas ocultos y borrados del build"; project "selene-admin-web ahora, -prod en el go-live".
- L4 (2026-12-06): `@sentry/react` and `@sentry/vite-plugin` 11.23.0 (2026-12-02, past the 3-day window). Edge Functions use `@sentry/deno` 11.8.0. `.gitignore` already ignores `.env.*`, so `apps/admin-web/.env.local` holds the DSN and token.
