# Sentry releases for Edge Functions

Status: closed

Each Edge Function deploy becomes a Sentry release named after the deployed commit, with a deploy record for its environment, so Sentry shows which deploy an error first appeared in (#732).
Follows `odd/tasks/sentry-observability.md` (S11 ended with PR #890).

## Specs

- S1: "si queda tiempo, #732 (releases)." Plan approved with "Me gusta tu plan master" and "estoy de acuerdo con el plan master" (L1, L2):
  - The commit reaches the functions through a module that CI writes before `supabase functions deploy`: `supabase/functions/_shared/release.ts`, committed as `export const RELEASE = undefined`, never committed with a value. `_shared/sentry.ts` passes it as `release` to `init`. No `SENTRY_RELEASE` secret.
  - Release name `selene-edge-functions@<commit sha>` (Sentry release names are global per organization; the mobile app uses `com.selene.marketplace@<version>+<build>`).
  - Each event also carries the tag `deno_deployment_id` from `DENO_DEPLOYMENT_ID` when the runtime sets it (per-function code version, distinguishes a rollback).
  - After a successful deploy, CI creates the release, finalizes it (`dateReleased`) and records a deploy with the environment, through the Sentry API with `curl`-equivalent HTTP calls and the `SENTRY_AUTH_TOKEN` secret of the GitHub environment; no new third-party action. On a rollback run it records the release of the commit it redeployed.
  - The release step never fails the deploy: a missing token or a Sentry error leaves a line in the run summary.
  - `docs/go-live.md` gets the production step: a second Organization Auth Token set as `SENTRY_AUTH_TOKEN` in the production environment, and the production project name.
  - Suspect commits (GitHub integration in Sentry) stay out; recorded as an Idea.

## Tasks

- [x] T1 (S1, L3, dd80eebb): `_shared/release.ts` placeholder, `sentry.ts` passes `release` and the `deno_deployment_id` tag; a guard test that the committed `release.ts` exports `undefined`. Tests first.
- [x] T2 (S1, L3, 0604367c): `scripts/ci/sentry-release.ts` (create, finalize, deploy; injected fetch; token missing or HTTP error: summary line, exit code the workflow ignores) with tests; `deploy-staging.yml` steps: write `release.ts` before the function deploy, run the script after it (`continue-on-error`). actionlint and zizmor clean.
- [x] T3 (S1, L3): docs: `docs/observability.md` (releases; remove "Pending: #732"), `docs/go-live.md` (production token and project), `supabase/functions/AGENTS.md` if it lists `_shared` modules; Idea issue for suspect commits.

## Log

- L1 (2026-12-07): User request: "seguimos con sentry. arranquemos por #858 (el watchdog reporta doble cada falla de pg_net) y fijate si #852 y #853 tocan el mismo código para hacerlos juntos. si queda tiempo, #732 (releases)." Explorer map: `deploy-staging.yml` is the only deploy workflow (job `deploy`, environment `staging`, function deploy through `scripts/ci/retry-transient.ts`, rollback by `workflow_dispatch` with an older ref); `_shared/sentry.ts` inits `@sentry/deno` 11.8.0 with no `release`; `scripts/ci/staging-drift.ts` compares only function slugs and migration versions. Supabase exposes `DENO_DEPLOYMENT_ID` (`{project_ref}_{function_id}_{version}`), not the commit. Research: Vercel and Cloudflare inject the release at build time (bundler plugin, `CF_VERSION_METADATA`); Sentry's sequence is create, set commits, finalize, deploy; "resolved in next release" reopens a regression in a later release.
- L2 (2026-12-07): Maintainer approved the plan with the finalize step and the `DENO_DEPLOYMENT_ID` tag. The maintainer created a Sentry Organization Auth Token and set `SENTRY_AUTH_TOKEN` in the GitHub `staging` environment (checked with `gh secret list --env staging`, 2026-12-07T04:48:15Z). The organization's URL is `selene-ze.sentry.io`; the API base defaults to `https://sentry.io` and can be overridden with `SENTRY_URL`.
- L3 (2026-12-07): T1-T3 by a worker, tests first. RED: `sentry.test.ts` plus the guard 3 failing and 1 error (no release, no tag, no module); `sentry-release.test.ts` module missing. GREEN: 58 and 11 pass; `bun test supabase/functions` 2963 pass, `bun test scripts/guards scripts/ci` 500 pass, lint 0 errors, typecheck, `deno check --frozen ./*/index.ts`, prettier on touched files. Not run locally: actionlint and zizmor (not installed; CI repo-checks runs them). The `deno_deployment_id` tag is set in all three capture paths (`withSentry`, `reportMessage`, `reportMessagesDelivered`), since S1 says each event. On a rollback the release step takes `scripts/ci/sentry-release.ts` from `origin/main`, as the function deploy does with `retry-transient.ts`. Not checked: whether a `208` on create adds a second project to an existing release (production reusing a commit name); go-live does not claim it. Idea #892 opened for suspect commits. Commits: dd80eebb (T1), 0604367c (T2), docs (T3).
- L4 (2026-12-07): Native review `review-9a87ab0af770d8be` (risk, resilience, readability, reliability) approved T1-T3 with advisories, all taken in 4961902b and e7dd363c by a worker, tests first (RED 1 of 17, GREEN 17; with guards 214 pass): finalize only a new or unfinalized release (a rerun or rollback keeps the release date and adds a deploy record); one summary line for any failure of the release step outside the script (ERR trap) or a usage error; CLI entrypoint tests through `Bun.spawn`; a named status-text cap and one `isSuccess` helper; `docs/go-live.md` says the production project is decided at go-live. The same commit fixes the cron-watchdog "HTTP job results" bullet that CodeRabbit flagged on PR #890 (retried on each run until 60 minutes old). Native review `review-e9bfbe3b7944b734` (resilience, reliability) approved those two commits with no finding. Branch rebased on main after PR #890 merged (d2792b56).
