# Decision Log

Frozen after the 2026-12-09 entry, the last one. New decisions are records in [`docs/adr/`](adr/README.md) ([0001](adr/0001-record-decisions-as-adrs.md)). The entries below stay as history; a later record may replace one.

## 2025-10-18: Development Environment Setup

**Decision:** The project MUST reside outside of any cloud-synced folders (OneDrive, Dropbox, etc.).

**Context:** After extensive debugging of Metro errors (`Failed to get SHA-1`), it was determined that the root cause was interference between OneDrive's file sync system and the Metro watcher.

**Consequence:** Moving the project to a simple path like `C:\dev\` resolved all Metro resolution issues. This is a non-negotiable rule for developing this project on Windows.

## 2025-10-18: Installing Expo Dependencies in a Monorepo

**Decision:** All `expo install` (or `bun expo install`) commands MUST be executed from within the application's workspace directory (e.g., `apps/frontend`), not from the Monorepo root.

**Context:** It was observed that when executing `bun expo install <package>` from the root, the package was incorrectly added to the root `package.json` instead of the frontend workspace's `package.json`. This caused native autolinking failures during the EAS prebuild, resulting in "Cannot find native module" errors.

**Consequence:** The standard workflow for adding an Expo dependency to the frontend will be:

1. `cd apps/frontend`
2. `bun expo install <package-name>`

## 2025-11-09: Workspace Dependency Location

**Decision:** Shared and frontend dependencies (`zustand`, `react-query`, etc.) will remain in the `package.json` file in the monorepo root.

**Context:** While the ideal practice is to isolate dependencies by workspace, the current configuration is stable after a complex initial setup. To prioritize the stability of the development environment, it was decided not to move these dependencies at this time.

**Consequence:** This simplifies version management for now. This decision will be reviewed in the future if a new workspace (e.g., a web app) that does not share these dependencies is added.

## 2026-01-27: Instability with Bun, Expo, and EAS in a Monorepo

**Context** A monorepo with Bun as the package manager, Expo for the frontend, and EAS Build for Android.

The project was working correctly with:

- Node.js `22.13.1`
- Bun `1.3.11`
- Expo SDK `~54.0.13`

---

**Problem**

Unexpectedly:

- `bun run frontend` stopped working.

- `bun install` failed due to a `postinstall` error from **Supabase**.

- Expo did not detect the SDK version (`expo` apparently was not installed).

- EAS Build failed with:

bun install --frozen-lockfile exited with code 127

bunx: command not found

- Bun automatically updated to a different version, causing discrepancies between the local and CI versions.

---

**Causes**

- Version misalignment (local Bun ≠ Bun in EAS).

- Bun blocking `postinstall` scripts (Supabase).

- `prepare` script running `bunx husky` in CI.

- Different behavior between local environment and EAS.

--
**Decisions**

- Fix versions:
- Node `22.13.1`
- Bun `1.3.11`
- Keep Bun as package manager (do not migrate to npm/yarn).

- Avoid running Husky in CI.

- Align local environment with `apps/frontend/eas.json`.

--
**Result**

- `bun install` is stable again.

- `bun run frontend` works correctly.

- EAS Build no longer fails during the dependency phase.

- Local environment and CI are now synchronized.

## 2026-02-19: Nuclear Cleanup Strategy in Monorepo (Expo + Bun)

**Problem**

Intermittent errors in the project: - Cannot find module - Expo SDK not detected - App opens and closes on its own - Expo doctor reports duplicate native libraries - Metro launches but the app crashes - Duplicates within .bun files

**Context**

The combined use of: - Expo - Bun - Monorepo with workspaces - EAS Build

Can generate multiple internal instances of native modules.

Expo does NOT allow duplicates in native modules.

---

**Decision**

When structural errors or native duplicates exist or any type of **node modules errors**, apply Nuclear Cleanup.

---

**Nuclear Cleanup Procedure**

**Decaprited**

It was shown that using only `bun npm cache clean` and `bun pm cache rm` solves the entire problem. This section is not deleted because it may be useful if, for some reason, the cleaning with `bun` is not sufficient.

    From the monorepo root:

        rm -rf node_modules
        rm -rf bun.lock
        rm -rf apps/frontend/node_modules
        rm -rf apps/frontend/bun.lock
        rm -rf apps/frontend/.expo
        rm -rf apps/frontend/.expo-shared
        rm -rf apps/admin-web/node_modules
        rm -rf packages/types/node_modules
        rm -rf apps/backend/node_modules

        bun pm cache clean
        bun pm cache rm

        bun install.

**New way**

        bun pm cache clean
        bun pm cache rm

Only right this comands in the main root of the project and start de server whit 'bun run frontend --clear'

Validate status:

    cd apps/frontend

    bunx expo config --json

    bunx expo-doctor

    If it returns JSON + expo doctor without complaints = Healthy project.

    If the bunx expo config --json keep failing, do the Nuclear Cleanup Procedure, then restart the pc and then bun install. Some times the pc keeps cache files even if the Nuclear Cleanup has been done.

---

**Golden Rule**

Always install Expo dependencies from:

cd apps/frontend

bun expo install <package>

Avoid running the manual `bun install` command unnecessarily afterward in 'main'.

---

**Results**

Nuclear Cleanup has consistently resolved: - Version conflicts - Native duplicates - EAS failures - Undetected SDK - Unexpected app crashes

It is established as the standard procedure for structural inconsistencies.

## 2026-05-28: Admin-web User Lists Stay as Cards

**Decision:** The five card lists in `apps/admin-web/src/features/users/components/` (`UserReviewsList`, `UserReportsList`, `UserDisputesList`, `UserAddressesList`, `UserAdminHistory`) stay as cards and do not move to `DataTable<TData>`.

**Context:** The admin-web type-safety and TanStack Table migration (phase 2, PH2-REQ-015) asked which lists should become tables. These lists are not tabular data: reviews have an avatar, a star rating, and a comment block; reports are a feed with quoted reasons; disputes show per-user win or loss badges and role badges; addresses are multi-line documents with a default badge; the admin history holds two streams (audit log and notes) with different shapes. Table cells would flatten all of that. The migration still replaced their `any` types with typed interfaces or `Tables<...>` aliases.

**Consequence:** Move a list to `DataTable` on its own when it needs column sorting, server-side pagination, CSV export, or when cards get slow with more than about 100 items.

## 2026-10-20: Bun 1.4.2 Everywhere, Pinned in package.json

**Context:** The 2026-01-27 decision pinned Bun `1.3.11` in `apps/frontend/eas.json` and asked to keep the local environment aligned with it. Local development and CI had since moved to Bun `1.4.2`, which also wrote `bun.lock`, so EAS was the only place still on `1.3.11`.

**Decision:**

- Bun `1.4.2` is the single version: `packageManager` in the root `package.json` is the source of truth.
- CI (`oven-sh/setup-bun`) reads it from `package.json`; every `apps/frontend/eas.json` build profile sets `bun` and `node` explicitly.
- Node stays at `22.13.1` for EAS.
- When bumping Bun, change `packageManager` and the `apps/frontend/eas.json` profiles in the same commit, then run a development EAS build.

**Deno:** Edge Functions do not run on the local Deno CLI. `supabase functions serve` and deploys use the Supabase Edge Runtime, whose Deno major is declared in `supabase/config.toml` (`[edge_runtime] deno_version`). The local Deno CLI only serves the editor (LSP) and `deno check`, so its exact version is not pinned. On 2026-10-20 the runtime reported "supabase-edge-runtime-0.1.0 (compatible with Deno v2.1.4)" while the local CLI was 2.6.6: a local `deno check` can accept APIs the runtime lacks, so `supabase functions serve` is the real check.

## 2026-10-26: Commit the Supabase Stack Lock File

**Context:** Supabase CLI 2.122.0 writes `supabase/supabase.lock` in stack mode, pinning the image and digest of every local service, and adds its local files (`.link.json`, the lock lease) to `supabase/.gitignore`. The CLI release (supabase/cli#7195) says to commit the lock so every checkout and CI job runs the same builds whatever CLI version it has. The stack state saved by 2.121.0 could not be read by 2.122.0 and had to be deleted.

**Decision:**

- Commit `supabase/supabase.lock` and the CLI-maintained `supabase/.gitignore` entries. A later rewrite by `supabase start` goes in its own `chore` commit.
- The lock is unlinked (no `supabase link`): it pins the CLI's default builds, not the hosted project's versions.
- CI does not run the Supabase CLI today, so the frozen-lock behavior in CI does not apply yet.

## 2026-10-31: Node 24 LTS and Bun 1.4.4, Each With One Source of Truth

**Context:** Node `22.13.1` came from the 2026-01-27 decision. Its problem was misalignment: local Bun differed from EAS Bun. The fix was a fixed version written in `apps/frontend/eas.json`. Nothing tracked the pins afterwards. On 2026-10-31 EAS still built with Node `22.13.1` (January 2025, many security releases behind), local Node was `22.19.0`, and the repository had no Node file at all. `lint-staged` 17 needs Node `>=22.22.1`, so the stale pin started to block updates. Roadmap item #156, `odd/tasks/runtime-versions.md`.

**Decision:**

- Node `24.22.2` (LTS "Krypton", supported until 2028-04-30). `.nvmrc` is the source of truth. Bun `1.4.4`, with `packageManager` in the root `package.json` as the source of truth, as before.
- Every `apps/frontend/eas.json` profile repeats both versions, because EAS Build reads neither file. `scripts/guards/runtime-versions.test.ts` fails when a profile disagrees, so a bump cannot miss a copy.
- The dependency report workflow installs Node from `.nvmrc`. The other workflows run only Bun.
- Runtimes follow the update rule in `docs/dependencies.md`, "Keep Node and Bun current". This replaces "Node stays at `22.13.1` for EAS" from the 2026-10-20 entry.
- Node 26 became LTS on 2026-10-28. Move to it about three months later, near the Expo SDK 58 upgrade (#132).

## 2026-11-09: The `main` Ruleset Requires Up-to-Date Branches and Every CI Job

**Context:** The GitHub ruleset `main` already required a pull request and the `test` and `db-test` checks, with no bypass actors. It did not require a branch to be up to date with `main`. On 2026-11-09, #343 and #341 merged with CI runs that had never seen each other: #343 added a spec that used a DOM type, and #341 added a root type check without the DOM lib. `main` failed `bun run typecheck` until #347 fixed it.

**Decision:**

- The ruleset requires branches to be up to date before merging (`strict_required_status_checks_policy`).
- The required checks are every job in `.github/workflows/ci.yml`: `test`, `db-test`, `e2e`, and `commit-messages`. A new CI job is added to the ruleset when it lands.
- Pull requests still need no approving review, since the maintainer works alone.

**Consequence:** After a merge, an open pull request must be updated from `main` (`gh pr update-branch <N>`) and pass CI again before it can merge. With several parallel worktrees, merge one pull request at a time.

## 2026-11-09: Migrations Reach the Remote Through `supabase db push`

**Context:** Migrations were applied by hand in the SQL Editor, so the remote history listed 4 of 75 migrations and nothing showed which files were live. The Supabase GitHub integration failed on that gap on 2026-10-21 (`docs/go-live.md`, section 1). On 2026-11-09 (#301) the schema of a fresh `supabase db reset` was compared with the remote: every migration was already applied, and the only differences were privileges from archived pre-baseline migrations and a bucket deleted in the Dashboard.

**Decision:**

- The maintainer applies migrations with `supabase db push`, which records each version in the remote history. A file run in the SQL Editor also needs `supabase migration repair --status applied <version>`.
- The remote is the reference when a database rebuilt from migrations differs from it; the repository gets a migration that matches it (`20261109083744_local_privilege_parity`), and local tooling follows the remote privileges.
- `supabase/AGENTS.md`, "Schema drift check", is the check: the remote history must list every migration file, and `scripts/verify/schema-fingerprint.sql` must give the same rows locally and on the remote.

## 2026-11-10: The Agent Applies Migrations After the Maintainer's Green Light

**Context:** Since 2026-11-09 the maintainer ran `supabase db push` by hand after each merged migration. Each push was one more manual step for the maintainer, and the agent already had the commands, the dry run and the checks that follow. The root `AGENTS.md` already allowed applying a migration when the maintainer asks for that specific action.

**Decision (maintainer, 2026-11-10):**

- When a migration is merged, the agent asks for a green light naming each migration and what it changes, with the output of `supabase db push --dry-run --linked`.
- With the green light, the agent runs `supabase db push --linked` from the linked main checkout, then `bun run db:types` and the remote history check. The green light covers only the migrations it names; anything else in the dry run or the push stops the agent.
- First use: `20261111003504_checkout_recovery_reconciliation_state` (#383), applied 2026-11-10.
- Procedure: `supabase/AGENTS.md`, "When a change touches Supabase", steps 3 and 4. The entry above still holds: migrations reach the remote only through `supabase db push`.

## 2026-11-10: Database Types Come From the Local Database

**Context:** `bun run db:types` generated `packages/types/src/database.types.ts` from the remote project. The remote can hold work from an unmerged branch or miss an unapplied migration, so the committed types could disagree with `supabase/migrations/`, and nothing checked them (#304).

**Decision:**

- `bun run db:types` runs `scripts/dev/database-types.ts`: `supabase gen types typescript --local --schema public` after `supabase db reset`, formatted with the repository's Prettier and written only when generation succeeds. It does not reset the database itself, because a reset would delete local data and CI already catches stale types.
- The CI job `db-test` runs `bun run db:types:check`, which fails when the committed file differs from what the migrations generate.
- The types are generated with the migration and committed with it, before the push to the remote. This replaces "then `bun run db:types`" after the push in the 2026-11-10 entry above.

**Consequence:** The local generator is the `pgmeta` image pinned in `supabase/supabase.lock`, so a stack lock update can change the generated file; regenerate it in the same pull request. It is more precise than the remote one: generated columns are `never` on insert, NOT NULL JSON is `NonNullable<Json>`, and view columns take their nullability from the base tables.

## 2026-11-11: Client Grants Are Explicit Per Role

**Context:** The default privileges in `public` gave `anon` and `authenticated` every privilege on each new table and sequence, so only RLS protected 13 tables, and five functions kept EXECUTE for `PUBLIC` (#122, #305). The local database and the remote project had the same grants.

**Decision:**

- The `postgres` default privileges in `public` grant clients nothing on tables, sequences or functions; `service_role` keeps its defaults.
- Each table, view, sequence and function grants each client role exactly what the code uses today: the app and admin-web calls, and what RLS and storage policies evaluated for that role read or call. Calls that were already denied stay denied (#66, #178).
- `supabase/tests/database/client_grants.test.sql` and `supabase/tests/database/function_grants.test.sql` pin the exact lists, not upper bounds, so adding or removing a client grant is a deliberate change to the schema file and the test.

**Consequence:** A new table is invisible to clients until its file grants something, which is also the Supabase default for new projects since 2026-10-30. Some anon grants exist only because guests can reach signed-in flows (#434); they go when those flows are guarded.

## 2026-11-11: Client Supabase Key Variables Name the Publishable Key

**Context:** Supabase retires the legacy `anon` and `service_role` keys at the end of 2026 (#337). The apps read their key from `EXPO_PUBLIC_SUPABASE_ANON_KEY` and `VITE_SUPABASE_ANON_KEY`, and supabase-js accepts the new `sb_publishable_...` key in the same place.

**Decision:** The apps read `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (Expo app) and `VITE_SUPABASE_PUBLISHABLE_KEY` (admin-web). No code reads the old names, and there is no fallback to them.

**Consequence:** The name says which key a client holds. An environment that still sets only the old name fails at startup, as a missing key does, instead of running on the anon key until the legacy keys are disabled. Every local `.env`, EAS environment and admin-web build env must set the new name (`docs/go-live.md`, "Moving an existing project to the new API keys").

## 2026-11-11: products_public Stays a SECURITY DEFINER View

**Context:** The Supabase security advisor reports `security_definer_view` (ERROR) on `public.products_public`, the view that buyers and guests read listings through (`supabase/migrations/20261024023415_products_public_view.sql`). The usual fix is `security_invoker = true`, so the view runs with the caller's rights and RLS on `products` applies (#306, `odd/tasks/internal-schema.md`, S7).

**Decision (maintainer, 2026-11-11):** `products_public` keeps running with its owner's rights. The advisor ERROR is an accepted finding in `docs/maintenance.md`.

**Reason:** A `security_invoker` view needs a row policy on `products` that lets every caller read public listings. Column grants are per role, not per row, and `authenticated` needs table-level SELECT on `products` so owners can read their own listings. With that row policy, any signed-in user could read the hidden columns of a public listing (`origin_zip`, the `verification_data` paths, the `publication_*` economics) straight from `products`. The view keeps those columns out because it lists only the columns a buyer needs, and `security_barrier` stops a caller's filter from running before its row predicate.

**Consequence:** A new `products` column stays hidden until someone adds it to the view. Revisit this entry if the view gains a column that only the owner should see.

## 2026-11-12: Supabase CLI v3 and a Lock That Follows the Hosted Project

**Context:** Supabase CLI 3.1.0 replaces `--linked`, `--project-ref` and `--db-url` with `--remote` (`--remote` alone is the linked project, `--remote=<ref|url>` one target), runs database commands against the local stack by default (`--local` is deprecated), and asks before it changes a hosted project. An agent never gets that prompt, so the command fails unless it passes `--yes`. Every entry in the committed `supabase/supabase.lock` has the `linked` specifier, so `supabase stack update` from the linked main checkout pins the hosted versions (Storage v1.94.2, Postgres build 17.11.0.018). #353 asked what to do when `supabase link` rewrites the lock with those versions.

**Decision:**

- The CLI is 3.1.0 on the machine and in CI. Commands that reach the hosted project end with `--remote`.
- An agent passes `--yes` only to the exact command the maintainer's green light names. A dry run never gets `--yes`.
- The lock follows the hosted project's service versions. This supersedes "The lock is unlinked" in the 2026-10-26 entry. `supabase stack update`, run from the main checkout after `supabase stack outdated`, is the only way to change it, in its own `chore` commit. This closes #353.

**Consequence:** Local stacks run the service builds the remote runs. A lock update that moves the Postgres build makes older local stacks refuse to start: each worktree runs the `supabase stack destroy --stack-id <id>` that the error prints, then `supabase start` and `supabase db reset` (`supabase/AGENTS.md`, "Local stack").

## 2026-11-13: Seller Accounts Use Stripe Accounts v2 Only for Creation and Onboarding

**Context:** Seller onboarding created v1 Express accounts with `card_payments`, which Selene never uses: it charges on the platform and sends separate transfers (#330). Stripe Accounts v2 offers a `recipient` configuration for that model. A sandbox spike, recorded in a comment on #330, showed that a v2 `recipient` account in Mexico with Selene as fee and loss collector works. The same account starts with automatic daily payouts, and `POST /v1/balance_settings` switches it to manual. Its v1 `account.updated` events carry `payouts_enabled`, `requirements`, `external_accounts` and `settings.payouts.schedule`.

**Decision (maintainer, option B in #330):**

- `create-connect-account` creates seller accounts with `POST /v2/core/accounts` (`recipient`, Express dashboard, no `card_payments`) and mints onboarding links with `POST /v2/core/account_links`.
- Every other call stays on the v1 endpoints, which Stripe supports for v2 accounts: account retrieval, external accounts, transfers, payouts and the v1 webhook events.
- Moving to v2 thin events was judged overengineering for the MVP.
- Two layers keep automatic payouts off. `create-connect-account` sets manual payouts through `POST /v1/balance_settings` on every call. `fn_commit_connect_account_refresh` blocks payouts to an account whose payout schedule is not `manual` (`payouts_schedule_not_manual`).

**Consequence:** A seller's account requests no `card_payments`, so `charges_enabled` says nothing about readiness (sandbox: false before onboarding, true after it). Onboarding is `complete` when payouts are enabled and the `transfers` capability is active. The migration and `stripe-webhooks` deploy together (`docs/go-live.md`, "7. Edge Functions"). The Connect webhook endpoint needs no new event type.

## 2026-11-15: CodeRabbit Reviews Every Pull Request Before It Merges

**Context:** CodeRabbit (`.coderabbit.yaml`, #595) is a required check in the `main` ruleset since #601, after an auto-merge landed #599 before CodeRabbit finished. CodeRabbit auto-reviews only pull requests whose base is the default branch, so in the stacked chain #603-#610 only #603 got a review; the others reported the `CodeRabbit` check as `skipped`. GitHub counts a skipped required check as passing, and by default a review that stops on an error ends as neutral, which also passes.

**Decision:**

- `reviews.auto_review.base_branches: ['.*']`: CodeRabbit reviews pull requests on any base branch, so each layer of a stack is reviewed against the layer below it.
- `reviews.fail_commit_status: true`: a review that errors fails the required check. A rate-limited review still passes; check that CodeRabbit reviewed the current head commit, and if it did not, comment `@coderabbitai review` once capacity returns.
- Before merging, wait for CodeRabbit to post its review and read its comments (`gh api repos/ydafy/Selene-project/pulls/<N>/comments`, and `issues/<N>/comments` for the summary). Never set `gh pr merge --auto` before it reports. If it stalls or skipped a pull request, comment `@coderabbitai review`.

**Consequence:** CodeRabbit reads `.coderabbit.yaml` from the pull request's branch, so a stacked branch created before this change skips every push until it is rebased onto a `main` that has it. Until then, comment `@coderabbitai review` after each push. If CodeRabbit is down, merges wait for it.

## 2026-11-16: Design for 50k Users and 5k Orders a Month

**Context:** Reviews kept judging the schema against today's data, which makes almost any design look fine, or against no stated volume, which makes almost any design look unscalable. The maintainer wants Selene built so that a year of organic growth needs no schema rewrite, without designing for millions. No number was written down, so we estimated what "it went well" means for Selene:

- Mexico has about 72.6 million video game players ([The CIU, 2025](https://www.theciu.com/publicaciones-2/2025/9/1/dadelgamer2025-mercado-de-videojuegos-en-mxico)), and 40-50% of them play on a PC or laptop ([IFT, first half of 2025](https://somosaudiencias.ift.org.mx/archivos/1_Videojuegos_1S2025.pdf)). The Mexican gaming PC market was about USD 481 million in 2024 ([Grand View Research](https://www.grandviewresearch.com/horizon/outlook/gaming-pc-market/mexico)).
- The five largest Mexican Facebook groups for buying and selling PC hardware, listed by the maintainer with Google's AI search, have about 187,000 members in total (60k, 76k, 22k, 9k, and 20k). Members overlap across groups, so we read this as 90,000-120,000 people. The same source estimated 130-245 closed sales a day, with low confidence (25-35%). Sales close in private messages and many posts are not sales, so we use 40-100 a day, about 1,200-3,000 a month.
- Jawa ([jawa.gg/trust](https://www.jawa.gg/trust)), a US marketplace for used PC hardware that also holds the payment until delivery, reports 60,000+ completed orders and 60,000+ members since 2021, and its first USD 1 million month in December 2024.

If Selene does well and grows organically, we expect 20,000-60,000 registered users and 150-3,000 orders a month in its second or third year.

**Decision:**

- Design for 50,000 registered users, 5,000 orders a month, peaks of 500 orders a day, and 100,000 active listings: about the whole volume of those five groups, with margin. `docs/conventions.md`, "Design target", holds the numbers, what meeting them means, and the rule for when to build something: cheap now and expensive later (live data migration, lost history, money in flight) is built now.
- At this volume Postgres is not the limit. "Scalable" for Selene means operable without manual work and never migrating live money data.
- The target is stated once, in `docs/conventions.md`, which CodeRabbit loads. `AGENTS.md`, `supabase/AGENTS.md`, the `selene-engineering-principles` skill (principle 11 and the design red flags), and the pull request template point to it.

**Consequence:** The data model review of 2026-11-16 is judged against this target. A ledger of money movements, refund and verification history, notifications stored as events, and retention for every growing table become pre-launch work instead of later ideas. A seeded load test at the target volume replaces estimates for query and cron performance.

## 2026-11-17: Merge With Auto-Merge After CodeRabbit Reports

**Context:** On 2026-11-17 three sessions had pull requests open at once (#673, #675, #676). Because `main` requires branches to be up to date, each merge put the others behind, and every pull request waited for someone to update and merge it by hand. GitHub's merge queue, which batches and orders merges, exists only for repositories owned by an organization; this repository belongs to a personal account. A workflow that updates open pull requests by itself would need a personal token or a GitHub App, because an update pushed with the default Actions token starts no CI.

**Decision (maintainer, 2026-11-17):**

- Keep the up-to-date requirement: with several sessions adding migrations in parallel, two pull requests that pass alone can break `main` together.
- Each session turns on auto-merge (`gh pr merge <N> --auto --merge`) once CodeRabbit has reviewed its last commit and the comments are handled, updates its pull request once with `gh pr update-branch <N>` when it falls behind, and tells the other sessions when it merges. Steps: `docs/worktrees.md`, "Merge while other sessions work in parallel".

**Consequence:** CI runs again on each pull request after every merge (about 2 minutes; free for a public repository), but no merge waits for a person. "Merge one pull request at a time" from 2026-11-09 still holds; auto-merge only removes the wait.

## 2026-11-17: Unresolved Review Threads Block the Merge

**Context:** The 2026-11-15 rule says to read CodeRabbit's comments before setting `gh pr merge --auto`, but nothing enforced it. On #681 an agent set `--auto` before CodeRabbit reported (#601, second occurrence). The required `CodeRabbit` check then passed with a valid finding, because the check means the review finished, not that it found nothing. The pull request would have merged with that bug if another session had not pointed out the rule.

**Decision:** The `main` ruleset requires conversation resolution before merging (`required_review_thread_resolution: true`). Every unresolved review thread, from CodeRabbit or a person, blocks the merge, auto-merge included. Resolve a thread after fixing it or after replying with the reason it does not apply.

**Consequence:** Auto-merge can no longer land a pull request over an unresolved review thread. Findings that create no thread still pass: those in a review body (such as outside-diff findings), and a rate-limited or skipped review. So the 2026-11-15 rule to confirm that CodeRabbit reviewed the head commit and to read its review bodies stays.

## 2026-11-17: Workflows Are Linted in CI; gitleaks Is Not Added

**Context:** #629 (roadmap #623, item 6) proposed actionlint, zizmor and gitleaks in CI. A calibration run on `main` found real findings for the first two. actionlint 1.7.12 with shellcheck reported one (SC2035 in `.github/workflows/ci.yml`). zizmor 1.32.0 reported 11: `issues: write` granted to every job of `.github/workflows/dependency-report.yml`, and 10 checkout steps that left the job token in the checkout's Git config. gitleaks 8.30.1 found only false positives and keystore passwords already retired. This repository is public, so CI runs only after a push has already published a leaked key. GitHub secret scanning covers the whole history for free, and push protection, which is on, is the only layer that stops a key before it is public. None of 18 reference repositories runs gitleaks; zizmor runs in CI at vercel/vercel, supabase/supabase, astral-sh/uv, python/cpython and grafana.

**Decision (maintainer, 2026-11-17):**

- A new CI job, `repo-checks`, runs actionlint and zizmor on `.github/workflows/`. Both are release binaries pinned by version and sha256 (`docs/dependencies.md`, "Keep the workflow linters current").
- The calibration findings were fixed, not accepted: `issues: write` moved to the `report` job, and every checkout sets `persist-credentials: false`. No finding is accepted: there is no exceptions file and no `# zizmor: ignore` comment. A later exception uses that inline comment with its reason (`docs/dependencies.md`).
- gitleaks is not added. Secret scanning and push protection cover what it would.
- `repo-checks` joins the required checks of the `main` ruleset; the maintainer adds it. This extends the 2026-11-09 entry, which requires every job in `.github/workflows/ci.yml`.

**Consequence:** A workflow change that adds a risky pattern fails CI on its pull request. A layer that catches nothing real in its first 2-3 months is removed, as the roadmap rule for new test layers says. The weekly report does not track the two binaries yet (#687).

## 2026-11-26: Staging Deploys From CI on Every Merge to `main`

**Context:** Migrations reached staging through `supabase db push` run by the agent after a green light (2026-11-10), and Edge Functions were deployed by hand. On 2026-11-26 the staging migrations matched the repository, but many functions had been deployed on 2026-11-12 and 2026-11-13 from a worktree or `/tmp` paths, before `supabase/functions/_shared/` changed, so staging did not run the code of `main`. The Supabase GitHub integration was still installed, although `docs/go-live.md` said it had been disconnected. Supabase's "Managing Environments" guide deploys from GitHub Actions with `supabase link` and `supabase db push`, rather than from a local machine (#314).

**Decision (maintainer, 2026-11-26):**

- `.github/workflows/deploy-staging.yml` deploys staging with no manual approval. `.github/workflows/ci.yml` calls it as its last job (`deploy-staging`) on a push to `main`, after every other job passed, so it deploys the commit CI checked. Its runs on `main` are no longer cancelled by a newer push, so a deploy never stops midway, and a run for a commit behind the head of `main` skips the deploy. It writes the migration dry run to the run's summary, runs `supabase db push --remote --yes`, deploys every function, and fails on drift (`scripts/ci/staging-drift.ts`). It never passes `--prune` and never runs `supabase config push`.
- The caller job passes `secrets: inherit`: without it the environment secrets reach the called job empty (actions/runner#4453), which failed the first deploy on 2026-11-27. The repository keeps no secrets of its own, so only the `staging` environment's secrets reach the job.
- The credentials live in the GitHub environment `staging`, which accepts deployments from `main` only: a personal access token scoped to staging, the staging database password, and the project ref. One deploy runs at a time.
- A manual run of an earlier commit of `main` rolls functions back and pushes no migration. A bad migration is fixed with a new one.
- A pull request that adds a secret, Vault value, webhook, or Dashboard setting applies it on staging before the merge.
- The Supabase GitHub integration is disconnected. The workflow is the only deploy path, and agents never deploy by hand.
- A reusable workflow called from `.github/workflows/ci.yml` replaces a `workflow_run` trigger. zizmor reports `workflow_run` as `dangerous-triggers`, because a pull request from a fork can reach a job that holds secrets. With `workflow_call`, pull requests never reach the deploy job, and no finding needs an exception.
- Production gets its own environment `production` at go-live, with required reviewers and its own scoped token, password, and ref (`docs/go-live.md`, "Staging and production").

**Consequence:** Staging runs exactly what `main` holds, and the run's summary records each deploy. This replaces the 2026-11-10 entry for staging: the agent no longer asks for a green light to push a merged migration. A vulnerability fix is still deployed by hand from the advisory's fork (`docs/findings.md`, "Report a vulnerability").

## 2026-11-27: Weekly Dependency Workflows Run on Sunday

**Context:** `.github/workflows/dependency-audit.yml` and `.github/workflows/dependency-report.yml` were scheduled for Monday 14:17 and 14:47 UTC (08:17 and 08:47 in Mexico City). From 2026-10-26 to 2026-11-23 GitHub started every scheduled primary run of the audit 5 to 12 hours late, between 13:46 and 19:42 Mexico City time on Monday. The report's primaries were as late (19:54 on 2026-11-23), and its 2026-11-02 primary was dropped. A routine that ran before them found no run and started both by hand, and the late scheduled run then emailed a second time (2026-11-16, #718).

**Decision (maintainer, 2026-11-27):** All four crons move to Sunday at the same UTC times: the primaries at 14:17 and 14:47, the backups at 20:23 and 20:53. The backup check (`scripts/ci/scheduled-backup.ts`) is unchanged.

**Consequence:** With the delays seen so far, the report arrives by Sunday night or early Monday, before the routine. The routine checks for a scheduled run since Sunday and starts a missing one by hand.

## 2026-11-29: CodeRabbit Reviews Only Critical Pull Requests

**Context:** CodeRabbit was set up on 2026-11-15 (#595) inside a 14-day Advanced trial that nobody had noticed. The trial ended on 2026-11-29. The repository then fell to CodeRabbit's free open-source plan (https://docs.coderabbit.ai/management/plans and `/management/rate-limits`, read on 2026-11-29):

- A public repository with fewer than 10 stars gets no automatic reviews. Every review needs `@coderabbitai review`.
- PR reviews are limited to 1 to 10 per developer per rolling hour, depending on star count. Every pull request here comes from the same GitHub account, so all sessions share one counter.
- Every review that runs counts against that limit. Here only `@coderabbitai review` starts one: a push or an update-branch starts a review only while automatic reviews are on, and they are off under 10 stars and in `.coderabbit.yaml`.
- A rate-limited or skipped review passes CodeRabbit's check by design, on every plan.

The trial had hidden these limits: 81 pull requests opened between 2026-11-15 and 2026-11-29, 18 of them (20,465 changed lines) on 2026-11-16 alone. On #768 the required `CodeRabbit` check showed `skipping` and counted as passing, so any pull request could merge with no review at all (#769).

The repository is public because CodeRabbit's free plan reviews public repositories only. On a private repository it writes summaries, and reviews need a paid plan. GitHub Actions minutes are also free for public repositories.

**Decision (maintainer, 2026-11-29):**

- CodeRabbit reviews only critical pull requests: those that change a path listed in `CRITICAL_PATHS` in `scripts/ci/coderabbit-gate.ts`. That covers all of `supabase/`, every `AGENTS.md`, Selene's own skills, `docs/go-live.md`, `docs/findings.md`, `docs/conventions.md`, `.github/`, `.coderabbit.yaml`, the Git hooks, `package.json` files, `bun.lock`, `bunfig.toml`, `scripts/ci/` and `scripts/guards/`. A Markdown file that agents or the maintainer follow is as critical as money code.
- `.coderabbit.yaml` turns automatic reviews off and reviews a pull request only when it has the label `coderabbit`. It sets `auto_pause_after_reviewed_commits: 1`, so after the first review a fix needs one `@coderabbitai review`.
- The workflow `coderabbit-gate` adds the label to every critical pull request. Its check `coderabbit-gate` replaces `CodeRabbit` in the required checks of `main`. It fails a critical pull request until a completed CodeRabbit review covers its current changes. A base-branch merge such as `gh pr update-branch` needs no new review, because the gate compares the pull request's own diff. A non-critical pull request passes at once.
- CI and the native review still check every pull request. CodeRabbit adds a second reviewer where a mistake costs the most.
- CodeRabbit should read its configuration from `main` (**Configuration source**: Custom, `main`), so a pull request cannot change which files its own review covers. On 2026-11-29 the CodeRabbit web app refused the change: "Only your CodeRabbit organization admins can change the configuration source". The maintainer owns the account, so their role on the **Subscription** page is the first thing to check. Until the change is made, the source stays **Auto**. A pull request's own `.coderabbit.yaml` then applies to its review, which is the same known limit as the one below.
- A change only to `path_filters` exclusions, such as a `bun.lock`-only pull request, passes the gate with no CodeRabbit review. `bun audit` and the dependency routine cover lockfiles.
- Known limit: a pull request runs its own copy of the workflow and the gate script, so a pull request that edits them can make the check pass. Both paths are critical, so the native review and the maintainer see every change to them. Closing this needs a workflow that runs from `main` and posts the result, which costs more than the risk for a repository where only the maintainer and the maintainer's agents open pull requests.

**Consequence:** This supersedes the CodeRabbit parts of "2026-11-15: CodeRabbit Reviews Every Pull Request Before It Merges" and "2026-11-17: Merge With Auto-Merge After CodeRabbit Reports". The rule to read every review body before merging still holds, as does "2026-11-17: Unresolved Review Threads Block the Merge". When several sessions finish critical pull requests at once, they wait for capacity; `@coderabbitai rate limit` shows when the next review is available. A paid plan (Essentials, USD 24 per developer per month, billed yearly) raises the limit but keeps the gate, because a rate-limited review still passes CodeRabbit's own check.

## 2026-12-01: Run the CodeRabbit CLI Before a Critical Pull Request

**Context:** A CodeRabbit review on a pull request costs about one hour of capacity shared by every session (see "2026-11-29: CodeRabbit Reviews Only Critical Pull Requests"). On #776 each round of findings needed a new pull request review. The CodeRabbit CLI reviews a local branch with a separate allowance of 3 reviews per hour on the free and OSS plans (5 on Essentials), per https://docs.coderabbit.ai/management/plans, read on 2026-12-01. The docs list the CLI apart from pull request reviews but do not say whether the two share capacity. It runs natively on Windows x64 (https://docs.coderabbit.ai/cli/windows.md).

**Decision (maintainer, 2026-12-01):** Adopt it now (#769, S7). Before opening or updating a critical pull request, run `coderabbit review --agent --base main` in the worktree, in the background (a review takes 7 to 30 minutes or more), and fix what it finds that holds up. The pull request still gets its CodeRabbit review and the `coderabbit-gate` check.

**Consequence:** Fewer findings reach the pull request, so fewer pull request reviews are spent on them. The maintainer installs the CLI once per machine (`irm https://cli.coderabbit.ai/install.ps1 | iex`, then `coderabbit auth login` and `coderabbit doctor`). Where `coderabbit doctor` fails, sessions skip this step and say so.

## 2026-12-02: The Pre-Push Hook Requires a CodeRabbit CLI Review

**Context:** "2026-12-01: Run the CodeRabbit CLI Before a Critical Pull Request" was a written rule. On #799 an agent ran the CLI before opening the pull request but not before pushing two fix rounds, and the second pull request review found what the CLI would have caught first (#808). Each pull request review costs capacity that every session shares. Other teams that let agents write code bind a review to the exact change and enforce it in a Git hook (prismalens #301, yussieik/commit-bound-review).

**Decision (maintainer, 2026-12-02):** `bun run review:local` runs the CLI on the committed branch and, only when the review completes, records the branch's diff fingerprint (the patch id `coderabbit-gate` already uses) under the clone's Git directory. The pre-push hook refuses a push that changes a critical path when that fingerprint has no record. `CODERABBIT_CLI_SKIP="<reason>"` bypasses the check when `coderabbit doctor` fails or the CLI quota is spent; the hook prints the reason. The CLI does not replace the pull request review: the first review of every critical pull request, and every fix round, still goes through `coderabbit-gate`.

**Consequence:** An agent can no longer forget the CLI on a fix round. A merge of `main` into the branch keeps the fingerprint, so `gh pr update-branch` needs no new run; any change to the branch's own diff needs one. The check is a barrier for honest agents, not a lock: the bypass exists, and the record is a local file.

## 2026-12-03: CodeRabbit Essentials Raises the Review Quota

**Context:** On the free open-source plan, all sessions shared one counter of pull request reviews per rolling hour, and the CLI had its own allowance of 3 reviews per hour ("2026-11-29: CodeRabbit Reviews Only Critical Pull Requests", "2026-12-01: Run the CodeRabbit CLI Before a Critical Pull Request"). Sessions that finished critical pull requests at the same time waited for capacity.

**Decision (maintainer, 2026-12-03):** The maintainer paid for CodeRabbit Essentials on 2026-12-03, month to month. Essentials gives 5 pull request reviews per hour and 5 CLI reviews per hour. Every session of the same account shares both counters.

**Consequence:** This supersedes only the quota figures of earlier entries:

- In "2026-11-29: CodeRabbit Reviews Only Critical Pull Requests", the bullet "PR reviews are limited to 1 to 10 per developer per rolling hour, depending on star count" and the sentence "A paid plan (Essentials, USD 24 per developer per month, billed yearly) raises the limit but keeps the gate".
- In "2026-12-01: Run the CodeRabbit CLI Before a Critical Pull Request", the phrases "costs about one hour of capacity" and "3 reviews per hour on the free and OSS plans".

The rules stay. Only critical pull requests get a CodeRabbit review, the CLI runs before a critical push, the pre-push hook requires its record ("2026-12-02: The Pre-Push Hook Requires a CodeRabbit CLI Review"), and `coderabbit-gate` stays required. Sessions still share the quota, so they rarely need to wait, and `@coderabbitai rate limit` still shows when the next review is available. It is not yet confirmed whether Essentials reviews private repositories. Confirm it before the repository goes private (`docs/go-live.md`, "Status").

## 2026-12-03: The CodeRabbit Round Cap Also Counts CLI Rounds

**Context:** `docs/worktrees.md` capped CodeRabbit pull request reviews: after the second one, only findings that let something past a control or break what the pull request changes get fixed. CLI rounds had no cap, and the rule "run it again whenever the diff changes" made every fix commit cost a new full CLI review. On #818 a small test helper needed four CLI rounds of about five minutes each, and the fourth hit the quota. One round came from a fix that introduced its own problem. Another flagged a line that two earlier rounds had passed: a whole-branch review is not deterministic, so repeated rounds do not converge. Practitioner guides on AI review loops cap them at the first review plus two fix rounds, with a severity threshold. CodeRabbit's own pull request reviews are incremental by default (https://docs.coderabbit.ai/configuration/guides/reduce-noise).

**Decision (maintainer, 2026-12-03):** The cap counts CLI rounds too, per branch. After the second `bun run review:local` review, fix only the findings the cap allows, open a follow-up issue for the others that hold up, and push with `CODERABBIT_CLI_SKIP="CLI round cap: <what the fix changes>"`. The pull request review still covers the fix (`docs/worktrees.md`, "Merge while other sessions work in parallel", step 1).

**Consequence:** A branch spends at most two CLI reviews before its pull request review takes over. The bypass prints its reason in the push output, so the round cap shows up next to the other bypasses.

**Incremental CLI review (maintainer, 2026-12-03):** `bun run review:local` reviews only the commits since the branch's last reviewed commit, like CodeRabbit's pull request reviews. It passes `--base-commit <head of that record>` to the CLI instead of `--base origin/main` and still records the whole branch diff, so the pre-push hook is unchanged. A merge commit since that record, no record for an earlier commit of the branch, or `--full` gives the full review, and `review:local` prints which one ran and why. Each record stores its round, and from round 3 `review:local` points to the round cap. A fix round then reviews only the fix, which takes less time and quota and is less likely to raise a finding on a line an earlier round passed. The trade-off is that a fix round does not see how the fix interacts with code outside its commits. The pull request review and `--full` still cover that.

## 2026-12-04: Heavy Local Runs Take a Shared Lock

**Context:** Parallel sessions ordered their heavy local runs by message: a native review START, e2e, `test:db`, the harness groups and the full `bun test`. A native review START fails with a timeout on Windows when another heavy run is going on (gentle-shell#990). On 2026-12-03 three sessions exchanged about 15 messages only to order pushes, a START and e2e runs, and a missed message meant a failed START or a flaky e2e run (#835).

**Decision (maintainer, 2026-12-04):** `scripts/dev/heavy-lock.ts` keeps one advisory lock in the main checkout's Git directory, so every worktree of the clone reads it. `mkdir` takes it atomically on Windows too. `bun run heavy run <label> <command>` waits for the lock, runs the command, and releases the lock when the command ends. Only `run` renews its lease: every 20 seconds it extends a 2-minute lease, so a long e2e run keeps the lock and a crashed session frees it. `test:e2e`, `test:e2e:local`, `test:db`, `verify:harnesses` and the pre-push hook run through it. A native review START is started by the agent harness, so the agent runs `bun run heavy take` before it and `bun run heavy release` after it. `take` holds a fixed lease (15 minutes by default, `--ttl` up to 60) that nothing renews, and `bun run heavy release` removes only a `take`. A run in the worktree that holds the lock waits like any other, so the agent runs `bun run heavy release` as soon as START returns, before it pushes. An earlier version let a run from the holding worktree start without waiting and handed the lock over to it. Every review round found new races in that hand-over, so it was removed. The lock covers START, not the review that follows. Running two reviews whose STARTs did not overlap is tried at the next real occasion (`odd/tasks/heavy-run-lock.md`, S4). Messages stay for a third stack and for merges.

**Consequence:** A heavy run waits for the others on its own and prints who holds the lock. The lock is advisory: `HEAVY_LOCK_SKIP="<reason>"` bypasses it, a run started outside the wrappers does not take it, and two sessions that clear the same stale lock at the same moment can both start. It orders honest sessions on one machine; it is not a guarantee.

## 2026-12-04: The Pre-Push Hook Runs the Affected Tests

**Context:** The pre-push hook ran the full `bun test` on every push, under the heavy run lock ("2026-12-04: Heavy Local Runs Take a Shared Lock"). The full suite is a long CPU-bound run. It holds the lock while it runs, and a slow case on a loaded Windows machine can fail it (#798). Bun 1.4.5 has `bun test --changed=<ref>`, which runs only the test files whose import graph reaches a file changed since `<ref>`. oven-sh/bun#49350 (open) lists what it misses: preload and config edits, deleted or renamed files, files read through `node:fs`, `Bun.file` or `Bun.Glob`, and computed imports (#837).

**Decision (maintainer, 2026-12-04):** The hook runs `scripts/dev/pre-push-tests.ts`. It compares the merge base with `origin/main` and `HEAD`. When every changed file is an ordinary `.ts` or `.tsx` file that was added or modified, it runs `bun test --changed=<merge base>`, then every test that reads files at run time. That list comes from the detector of `scripts/guards/source-text-tests.ts`, so nobody keeps it by hand. Every test in `scripts/guards/` runs too, because those guards scan the repository through helper modules the detector cannot see. Anything else runs the full suite: a deletion, a rename, a copy, a file that is not `.ts` or `.tsx`, the test preload, a `*.config.ts` file, a file under `supabase/`, `.husky/` or `.github/`, or a missing merge base. The script prints which mode ran and why.

**Consequence:** A push that changes only application or script code runs a few test files instead of the whole suite, and holds the heavy run lock for less time. A gap in `--changed` that the allowlist and the detector do not cover, such as a computed import, a test that lists files with `Bun.Glob`, or a test that spawns another test file it does not import, can let a broken test through the hook. CI keeps the full suite as a required check, so such a test still fails the pull request.

## 2026-12-07: A Fresh Session Runs pr-review-discipline Before a Merge

**Context:** Before a merge, CI says whether the checks pass, CodeRabbit and the native review report findings, and none of them hands the maintainer a decision package. The maintainer merges code an agent wrote and cannot always judge it in depth. The vendor skill `pr-review-discipline` (decode2/pr-review-discipline) runs a six-fold evaluation (problem-solution fit, over-engineering, side-effects, user QoL, shrinkability, test value) and returns costed reasons for and against. Its test-value check flags ritual tests, which test-first rules can produce. Its two optional gates (issue approval, community pull requests) do not apply to a single-maintainer repository without `status:approved`, and the skill skips them on its own. Its own activation contract loads it before every push; that adds a step to each push and decides nothing (#920).

**Decision (maintainer, 2026-12-07):** Install the skill as a vendor skill pinned in `skills-lock.json`. Before a pull request merges, whoever merges it, auto-merge included, runs the skill in a fresh session or subagent that did not write the code and gives the maintainer its verdict package. The skill loads only for that review, not on every push (`AGENTS.md`, "Ask first"; `docs/worktrees.md`, "Merge while other sessions work in parallel", step 2). A reviewer that did not write the code avoids a writer judging its own diff.

**Consequence:** Every pull request costs one more subagent run before auto-merge, trivial ones included. The skill is the only review step that asks whether each test proves a real case and whether the diff is at its smallest shape. `AGENTS.md` wins over the skill where they differ.

## 2026-12-09: pr-review-discipline Runs Only on Delicate Pull Requests

**Context:** This entry amends "2026-12-07: A Fresh Session Runs pr-review-discipline Before a Merge". The first trial ran on #934: 58 lines, tests only, already proven by RED and GREEN runs, CI, and CodeRabbit. The reviewer took 20 tool calls and returned a six-part report. One finding was new and useful (#946, CI never runs pgTAP without the seed). The rest repeated evidence that already existed. On a low-risk pull request the review costs far more than it finds, and every session paid that cost on every merge. The only read-only agent with `bash`, `jd-judge-a`, also carried a Judgment Day prompt that conflicts with the skill's output (#948).

**Decision (maintainer, 2026-12-09):** Run the review only before merging a delicate pull request: one that changes money, SQL or migrations, RLS or grants, auth, webhooks or cron, CI or another control (a required check, a Git hook), or a security rule in agent instructions. Other pull requests merge on CI, CodeRabbit when its gate asks, and the native review when due. The review runs in the project's read-only `pr-reviewer` subagent (`.pi/agents/pr-reviewer.md`), which carries no other review persona and returns a short form: verdict, findings table, reasons for and against, and follow-ups (`AGENTS.md`, "Ask first"; `docs/worktrees.md`, "Merge while other sessions work in parallel", step 2).

**Consequence:** Pull requests that are not delicate, such as docs-only, tests-only, and small UI changes, no longer wait for a subagent run before auto-merge. Their test value and diff size go unchecked by the skill, so a ritual test or extra weight in them can reach `main`; CI remains the check there, with CodeRabbit when a pull request touches a critical path and the native review when it is due. `.pi/agents/` becomes a Markdown home (`scripts/guards/markdown-placement.ts`, `docs/conventions.md`), because gentle-pi loads project subagents from there (it also reads two other folders; `.agents/` already holds the skills).
