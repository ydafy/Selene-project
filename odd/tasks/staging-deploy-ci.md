# Deploy staging from CI

Status: closed

Roadmap #299 item 15, issue #314. Branch `ci/staging-deploy` from `origin/main` 8fb64c65, worktree supabase-health.
Staging is the current project `acoiclkeymgtlwcxilun`. Production is a new project created at go-live (#313, PR #730). This feature deploys only staging; production's gated deploy is documented for go-live.

## Specs

- S1. Issue #314 scope: "A GitHub Actions job on merge to `main`, behind a protected environment with manual approval: `supabase link`, `supabase db push`, `supabase functions deploy`, with the pinned CLI." Done when: "A merge to `main` deploys exactly what the repository holds, and nothing is deployed by hand." For staging the maintainer chose "Solo, tras el CI verde (Recomendado)" (L5), and "Workflow reutilizable llamado desde ci.yml (Recomendado)" (L6): `ci.yml` calls the reusable `deploy-staging.yml` as its last job on a push to `main`, after every other job passed, with no manual approval and no `workflow_run` trigger. Runs of `ci.yml` on `main` are never cancelled midway. The environment `staging` accepts deployments from `main` only. Manual approval applies to production, at go-live.
- S2. Every run deploys every function in `supabase/functions/` (maintainer: "Todas (Recomendado)", L3), so a `_shared` change reaches every function. It never passes `--prune` and never runs `supabase config push`.
- S3. Each run writes its migration dry run to the job summary before `supabase db push --remote --yes`. After the deploy, a check fails the run when the remote migration versions differ from the files in `supabase/migrations/`, or the deployed function slugs differ from the function directories (excluding `_shared` and `__tests__`). The comparison logic has unit tests.
- S4. The workflow also runs by hand (`workflow_dispatch`) for a chosen commit of `main`, which redeploys an earlier commit's functions (rollback). A bad migration is fixed with a new migration, never reverted by the workflow.
- S5. Credentials: a Supabase personal access token scoped to the staging project only, the staging database password, and the project ref, stored as secrets of the GitHub environment `staging`. Only the deploy job references that environment. One deploy runs at a time (`concurrency`). The CLI version matches the pin in `ci.yml`. Actions are pinned by SHA, `permissions` stay minimal, and checkout does not persist credentials.
- S6. Docs: the root `AGENTS.md` rule on deploys, `supabase/AGENTS.md` (who pushes migrations, drift check), `supabase/functions/AGENTS.md` ("Deploy and drift check"), `docs/go-live.md` ("Staging and production", section 1 step 5 on the Supabase GitHub integration, section 7, and the production environment with approval at go-live), and `docs/decision-log.md`. New rule: a pull request that adds a secret, Vault value, webhook, or Dashboard setting applies it on staging before the merge.
- S7. Maintainer steps: disconnect the Supabase GitHub integration (maintainer: "Desconectarla (Recomendado)", L3); create the scoped token, the environment `staging`, and its secrets. The first run brings all 44 deployed functions up to `main`.
- S8. Marking each deploy as a Sentry release is out of scope: an Idea issue records it.

## Tasks

- T1. S3: drift comparison script and its unit tests. Route: worker. Commit: a512c412.
- T2. S1, S2, S4, S5, S6: workflow `deploy-staging.yml` and the docs. Route: worker. Risk: items 2 and 5 (credentials, deploy). Own commit. Commit: 61a7e3d5, then the verify fixes in the next commit.
- T3. S7: maintainer setup, first run, readback through the Supabase MCP. Route: inline, with the maintainer. Commit: fix `60bc298f` and `6f5fef01` (PR #737), docs on this branch. First green deploy: run 46081387428 (L11).
- T4. S8: Idea issue #732. Route: inline. Commit: none.

## Log

- L1. User request (2026-11-26): "okey master pregunta quieres seguir con lo ultimo del roadmaop aqui? siento que no ae muchod e conetxto en la window, no se que opines?creo que el siguiente issue no es tanto trabajo, que opinas?" Then: "a okey, si dale master, recuerda que tienes libertad absoluta para opinar de algo, incluso cambios de 360 si es que es necesario."
- L2. Evidence (2026-11-26): staging has 143 migrations, matching the repository up to `20261126005538`. It has 44 functions, matching the 44 directories. Many functions were deployed on 2026-11-12 and 2026-11-13 from the worktree `repo-hygiene` or from `/tmp` paths, before `_shared/sentry.ts` (2026-11-17) and `_shared/cancellation/shipment-cancellation.ts` (2026-11-15) changed, so staging does not run `main`'s code. The "Supabase Preview" check comes from the Supabase GitHub app ("This git branch is not associated with any Supabase Branch"), so the integration is still installed, although `docs/go-live.md` says it was disconnected on 2026-10-21. The repository has no Actions secrets. GitHub lists Vercel environments for four admin-web projects.
- L3. Maintainer decisions: integration "Desconectarla (Recomendado)"; trigger "Tras el CI verde de main + tu aprobación (Recomendado)"; functions "Todas (Recomendado)".
- L4. Research (2026-11-26): Supabase's "Managing Environments" guide uses two projects and GitHub Actions, "rather than deploying from your local machine", with `supabase link` and `supabase db push --yes --remote`, a scoped personal access token, and no approval step. Trunk-based teams promote the same commit from staging to production, with approval on production through GitHub environments.
- L5. Maintainer: staging "Solo, tras el CI verde (Recomendado)" (replaces the approval choice in L3); plan "Sí, empezá".
- L6. The parent's readback of T2 added a guard for fork repositories and skipped runs for a commit behind the head of `main`. zizmor reports `workflow_run` as `dangerous-triggers`, so the parent proposed a reusable workflow called from `ci.yml` instead. Maintainer: "Workflow reutilizable llamado desde ci.yml (Recomendado)". That is also the maintainer's approval for the `ci.yml` change: a final `deploy-staging` job, and `cancel-in-progress` only for pull requests.
- L7. Independent verification of `61a7e3d5` (2026-11-26) found 2 blockers.
  - B1: a rollback to a commit without `scripts/ci/staging-drift.ts` always failed. The drift check now comes from `origin/main`.
  - B2: `docs/go-live.md` said a merge keeps every needed order. A function and the cron job that calls it now go in separate pull requests.
  - Non-blocking fixes: a fork guard on the caller job; `docs/findings.md` cites step 4 only; the production bootstrap pushes through the production workflow. Tests added: 3 fail-closed CLI cases and 2 workflow-text guards.
  - Accepted: a manual run at the head of `main` deploys without waiting for CI (write access only, `main` only). Pending runs can be replaced by newer ones (GitHub concurrency).
  - Recorded as Ideas: #733 (missing settings) and #734 (second developer).
- L8. Native review `review-03fca9c4fddc5b18` approved commits `61a7e3d5` and `29ff153b`, with 4 advisory findings. Follow-up commit:
  - R1: the drift check runs without the Supabase credentials.
  - R3: the caller job uses `!github.event.repository.fork` instead of the repository name.
  - R3 and R4: a skipped deploy emits a run warning, so staging that falls behind `main` (the newer commit's CI failed) is visible on the run.
- L9. PR #735 `repo-checks`: zizmor 1.32.0 `self-repository` asks for `uses: $/...` in `ci.yml`, which actionlint 1.7.12 (latest) rejects. Maintainer: "Sí, ignorarlo con su motivo (Recomendado)". An inline `# zizmor: ignore[self-repository]` with its reason, to drop once actionlint supports `$/`.
- L10. First deploy after #735 (run 45943002968, 2026-11-27) failed at `supabase link` twice with the three secrets empty, although they are set as `staging` environment secrets. Cause: a reusable workflow's environment secrets arrive empty unless the caller passes `secrets: inherit` (actions/runner#4453). Nothing reached staging. Maintainer: "Sí, aprobado (Recomendado)" for `secrets: inherit` on the caller job, with a zizmor `secrets-inherit` ignore and its reason. Branch `fix/staging-deploy-inherit`.
- L11. After #737 (`a08038a9`), the credentials reached the job, and `supabase link` passed. The dry run failed with "IPv6 is not supported on your current network". The scoped token lacked the database pooling config Read permission, so `link` saved no pooler connection. The maintainer added it, and the rerun of run 46081387428 passed every step (2026-11-27 23:49 UTC). The run reported "Remote database is up to date": #729's migrations were already applied. It deployed all 44 functions and printed "staging-drift: 147 migrations and 44 functions match the repository." The Supabase MCP readback confirmed 147 migrations up to `20261127020430`, equal to `main`. All 44 functions carry the same `updated_at` from this run, with `verify_jwt` false. Every `pg_net` response since the deploy is 200 (7 calls), and the Edge Function logs show 6 requests, all 200. The Sentry MCP was not available in this session, so Sentry was not checked. `docs/go-live.md` now lists the token's full permissions for production.
