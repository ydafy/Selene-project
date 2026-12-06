# Dependencies

When to update a dependency, how to do it without breaking the app, and when to leave it alone.
The commands run from the repository root. The Expo SDK procedure lives in `odd/tasks/expo-sdk-upgrade.md`.

## Treat each version change by its semver level

A version number reads `major.minor.patch`. The level tells you how much to trust the change.

| Level | Example            | What changes                      | How to treat it                                                                        |
| ----- | ------------------ | --------------------------------- | -------------------------------------------------------------------------------------- |
| Patch | 5.104.5 to 5.104.6 | Bug and security fixes only       | Update with the other in-range updates. Run the checks.                                |
| Minor | 5.104 to 5.105     | New features, backward compatible | Update with the other in-range updates. Read the release notes for deprecations.       |
| Major | 8.x to 9.x         | Breaking changes allowed          | One major per commit. Read the changelog first and fix every breaking change it lists. |

A package below `1.0.0` can break on a minor. Treat its minor like a major.

## Follow the cadence

- **Weekly, automatic.** The `Dependency audit` workflow (`.github/workflows/dependency-audit.yml`) runs `bun audit --audit-level=high` every Sunday. It fails on high or critical vulnerabilities.
- **Monthly, by hand.** Apply the report with "Run the dependency routine" below. It owns the steps for the in-range updates, the Expo-pinned fixes, and the majors. `bun outdated --filter @selene/frontend` and `bun outdated --filter admin-web` list the same packages without the report. Check Node and Bun too ("Keep Node and Bun current"), and update Docker Desktop ("Keep the Supabase CLI and Docker current"). The monthly routine in `docs/maintenance.md` checks Node, Bun, the Supabase CLI, and Docker with you ("G. Slow-moving risks"). It does not apply package updates.
- **Expo SDK, 4 to 8 weeks after a release.** Upgrade one SDK at a time, in its own worktree. Merge to `main` only when the whole upgrade passes. Follow `odd/tasks/expo-sdk-upgrade.md` and run its device checklist (L12, updated by L21) on a new development build.

**The weekly report does the looking for you.** The `Dependency report` workflow (`.github/workflows/dependency-report.yml`) runs every Sunday after the audit. It runs `bun scripts/ci/dependency-report.ts` and writes the result into one open issue, **Reporte de dependencias**, then comments a one-line summary so you get an email. The report lists safe updates, majors with changelog links, majors held back on purpose with the reason, the Expo SDK status, packages off the SDK, Expo-pinned packages with a newer major (they move with the SDK upgrade, not one by one; the pin list is `apps/frontend/node_modules/expo/bundledNativeModules.json`), the Node and Bun runtimes, the Supabase CLI, the Stripe API version against the pinned SDK, the GitHub Actions pins, and the audit. It never opens pull requests. Run the script locally for the same report, or start the workflow from the **Actions** tab.

GitHub can delay a scheduled run by hours or skip it, and a skipped audit sends no email, the same as a clean one. It has started the primary runs 5 to 12 hours late (`docs/decision-log.md`, 2026-11-27), so the crons are on Sunday, 14:17 and 14:47 UTC (08:17 and 08:47 in Mexico City), so the data is ready for the Monday routine. For a dropped run, each workflow has a backup cron: the audit at 20:23 UTC and the report at 20:53 UTC, about six hours after the primary crons. The first job of each workflow runs `bun scripts/ci/scheduled-backup.ts`. A run started by the backup cron does its work only when no other scheduled run of the same workflow started in the last 24 hours, whatever its conclusion, so a failed audit does not email twice. If the script cannot list the earlier runs, the backup runs anyway. The primary cron, a manual start, and the audit's push on `bun.lock` always run. If both crons were dropped and the weekly comment on the report issue has not arrived by Monday morning, start both workflows by hand, the audit first: `gh workflow run dependency-audit.yml`, then `gh workflow run dependency-report.yml`.

When you hold a major back, add it to `HELD_BACK` in `scripts/ci/dependency-report.ts` with its reason, and write the case in "When not to update" below. Remove the entry when the blocker is gone. `@types/node` is the exception: the report derives its hold from `.nvmrc`, so it needs no entry.

## Run the dependency routine

The maintainer starts this routine with "la rutina de dependencias" (also "rutina de dependencias" or "dependency routine"). The agent then applies the dependency report end to end. It does not ask about each package. It decides with the rules on this page and with the `selene-dependency-review` skill, pushes the branch, and opens the pull request. The maintainer decides the merge.

This routine is the one exception to the rule in `docs/maintenance.md` that nothing changes until the maintainer decides. The weekly routine (systems A to E) still only reports dependencies.

Run the steps in this order:

1. Post the plan. Check the open worktrees first (`docs/maintenance.md`, "Check the open worktrees before you act"): if an active branch also changes `bun.lock` or a `package.json`, wait for it or agree the order with the maintainer, because both lockfile changes would conflict. Read the latest report: run `bun scripts/ci/dependency-report.ts`, or read the **Reporte de dependencias** issue. Post one message to the maintainer that says what goes in, what stays held, and whether a development build will be needed because a native package changes. The message informs. Do not ask about each package.
2. Run the mechanical lane on one branch.
   1. Commit 1 updates every row under "Safe updates (patch and minor)".
   2. Commit 2 runs `npx expo install --fix` from `apps/frontend` for the rows under "Expo-pinned packages with a newer version in range".

   Never change an Expo-pinned package outside `npx expo install --fix`, except the exclusion listed in "Move Expo-pinned packages only with Expo". Never apply a held-back major. A held-back package still gets its patch and minor updates in commit 1.

3. Run the judgment lane. Review each major with `selene-dependency-review`. An Expo SDK upgrade is also reviewed there, but it keeps its own procedure (`odd/tasks/expo-sdk-upgrade.md`) and its own worktree.
   - If the recommendation is "update now", make one commit per major. Packages that must move together share one commit. Fix every breaking change the changelog lists.
   - If the recommendation is "wait", hold the major with its reason: add it to `HELD_BACK` in `scripts/ci/dependency-report.ts` and write the case in "When not to update". `@types/node` needs no entry: its hold follows `.nvmrc`.
4. Run the checks once over the whole branch. Run the full set every time. Judge each check by its exit code and read every error it prints: a check read through `tail` can hide errors above the cut.
   - `bun run format:check`
   - `bun run typecheck`
   - `bun run lint`
   - `bun run knip`
   - `bun audit --audit-level=high` exactly as `.github/workflows/dependency-audit.yml` runs it
   - `bun test`
   - `bun run --filter admin-web build`, when an `apps/admin-web` package moved

   Then run one independent verification over the whole commit range, not one per lane. Run native review only when its assess step says it is due.

5. Build once at the end, only when a native package changed. A native package is an Expo-pinned package, or a package with native code or a config plugin. The report does not mark them yet (#723), so check each changed package. Run `bun run dev:install`, then ask the maintainer to run "Smoke-test a development build after a native change" on the new build. That device check is the only step the maintainer does.
6. Push the branch and open the pull request. An Expo SDK upgrade gets its own pull request from its worktree. CI is the gate. The maintainer merges.

## Smoke-test a development build after a native change

Run this list on a new Android development build after any native dependency change, including an Expo SDK upgrade. The SDK procedure (`odd/tasks/expo-sdk-upgrade.md`) may add its own items.

- The app starts. The splash screen, fonts, and icons render.
- Navigate the tabs and open a product (router).
- Sign in with Google, then re-authenticate.
- Open the terms or the privacy policy in the in-app browser.
- Start Stripe Connect seller onboarding. The Stripe page opens, and returning from it lands back in the app.
- Play a product video and receive a notification, when possible.
- On iOS, run the same list once the Apple Developer Program is available (#217). Until then, say in the pull request that iOS is unproven.

When a changelog points at a flow that is not on the list, check that flow too. The Stripe Connect item came this way: `expo-web-browser` 58.0.8 changed how the browser tab opens with App Links.

## Keep Node and Bun current

Node and Bun run all the tooling: Expo CLI, EAS Build, ESLint, the Git hooks, and the scripts. Each release carries security fixes, and libraries raise their minimum runtime over time, so a stale runtime blocks other updates.

Each runtime has one source of truth:

| Runtime | Source of truth                    | Copies                                    |
| ------- | ---------------------------------- | ----------------------------------------- |
| Node    | `.nvmrc` (exact version)           | every profile in `apps/frontend/eas.json` |
| Bun     | `packageManager` in `package.json` | every profile in `apps/frontend/eas.json` |

The weekly report's **Runtimes** section applies these rules. It flags a newer patch of the pinned Node line (and says when it is a security release), a line that ends within six months, a new LTS line once it is about three months old, and a new Bun release once it is 3 days old.

CI reads Bun from `packageManager` through `oven-sh/setup-bun`. The dependency report workflow reads Node from `.nvmrc`. EAS Build reads neither, so `scripts/guards/runtime-versions.test.ts` fails when an `apps/frontend/eas.json` profile disagrees.

Follow these rules:

- **Node.** Use an LTS line (even major: 22, 24, 26). Take the latest patch of that line every month. Move to a new LTS line about three months after it becomes LTS (dates in the [Node.js release schedule](https://github.com/nodejs/Release)), and before the current line ends. Never use an odd major: it has no long-term support.
- **Bun.** Take the latest release every month. `bunfig.toml` keeps the 3-day minimum age for packages. Apply the same wait to Bun itself.

To change a runtime version:

1. Change the source of truth and every `apps/frontend/eas.json` profile in the same commit. Run `bun test scripts/guards/runtime-versions.test.ts`.
2. Switch your local runtime. For Node with nvm-windows, which does not read `.nvmrc`, run `nvm install <version>`, then `nvm use <version>`. For Bun, `bun upgrade` installs the latest release and takes no version. For an exact version on Windows, run `iex "& {$(irm https://bun.sh/install.ps1)} -Version <version>"` in PowerShell (https://bun.com/docs/installation). Check the result with `bun -v`. If it still shows the old version, another Bun comes first on `PATH` (for example one installed with Scoop): `where.exe bun` lists them; update that one with its own package manager, or remove it and add the installer's folder (`%USERPROFILE%\.bun\bin`) to `PATH`, then check `bun -v` again in a new terminal. Run either from any folder: they change the machine's Bun, not the repository.
3. Run the checks in "Update without breaking things", then a development EAS build.

## Keep GitHub Actions pinned

A workflow runs third-party actions with the job token. A tag such as `v4` can be moved to other code at any time, so every `uses:` in `.github/workflows/` points to a full commit SHA, with the exact release tag in a comment:

```yaml
- uses: actions/checkout@11d5960a326750d5838078e36cf38b85af677262 # v4.4.0
```

`scripts/ci/workflow-actions.test.ts` fails when a `uses:` has no SHA or no exact tag, or when two workflows pin the same action differently.

The weekly report's **GitHub Actions** section flags a new release once it is 3 days old, and a SHA that no longer matches the commit of its tag.

To change an action version:

1. Read its release notes. A new major gets its own commit.
2. Resolve the tag to its commit. The `commits` endpoint also resolves annotated tags, which `git/ref` returns as tag objects:

   ```bash
   gh api repos/<owner>/<action>/commits/<tag> --jq .sha
   ```

3. Replace the SHA and the comment in every workflow that uses the action, and run `bun test scripts/ci/workflow-actions.test.ts`. CI on the pull request runs `.github/workflows/ci.yml`. Start `.github/workflows/dependency-audit.yml` on the branch with `gh workflow run dependency-audit.yml --ref <branch>`. `.github/workflows/dependency-report.yml` also edits the report issue, and `.github/workflows/issue-labels.yml` runs only from `main`, so check those two after the merge.

## Keep the workflow linters current

The CI job `repo-checks` runs two linters on `.github/workflows/`:

- actionlint checks workflow syntax, expressions and job references, and runs shellcheck on every `run:` script.
- zizmor checks workflow security: token permissions, credentials left in the checkout, template injection, unpinned actions and other risky patterns.

Both are release binaries, not npm packages, so `bun outdated` never lists them, and the weekly report does not track them yet (#687). Their version and sha256 live in the `env:` of the `repo-checks` job in `.github/workflows/ci.yml`. The job checks each download with `sha256sum -c` before it runs it.

To change a version:

1. Read the release notes. Pick a release at least 3 days old, as `bunfig.toml` does for packages.
2. Take the sha256 of the linux amd64 archive. For actionlint it is the `actionlint_<version>_linux_amd64.tar.gz` line of `actionlint_<version>_checksums.txt` in the release. For zizmor it is the release asset digest:

   ```bash
   gh api repos/zizmorcore/zizmor/releases/tags/v<version> --jq '.assets[] | select(.name=="zizmor-x86_64-unknown-linux-gnu.tar.gz") | .digest'
   ```

3. Change the version and the sha256 in `.github/workflows/ci.yml`, run both tools locally on `.github/workflows/` (`actionlint`, and `zizmor .github/workflows` with `GH_TOKEN` set), and fix what they report before you push.

When either tool reports a finding, fix the workflow. There is no exceptions file, and each tool has its own way to keep a finding, always with the maintainer's decision and the reason in a comment on the line above:

- zizmor: an inline `# zizmor: ignore[<audit>]` comment on the flagged line. For a finding inside a multiline `run: |` script, put it on the `run: |` line: a comment inside the script is part of the shell text, and zizmor still reports the finding.
- actionlint: its own errors (syntax, expressions, job references) are always fixed. A shellcheck rule it reports can be kept with a `# shellcheck disable=<code>` line inside that `run:` script. A zizmor ignore comment does not hide an actionlint finding.

Nothing checks that an ignore or disable comment is still needed, so remove it when you change the line it covers.

## Keep the Supabase CLI and Docker current

The Supabase CLI and Docker Desktop run the local stack that every SQL, Edge Function and webhook check uses (`supabase/AGENTS.md`, "Local stack"). Neither is an npm dependency, so `bun outdated` never lists them.

### Supabase CLI

The source of truth is the `version:` of the Supabase setup-cli step in `.github/workflows/ci.yml` (job `db-test`). `.github/workflows/deploy-staging.yml` and `.github/workflows/verify-harnesses-weekly.yml` pin the same version. Your machine runs the same version, installed with Scoop. Check it with `supabase --version`. Run `scoop hold supabase` once, so `scoop update *` never moves the CLI to a new major behind your back.

The weekly report's **Supabase CLI** section compares the pin with the latest release on npm. It flags a release once it is 3 days old, links its release notes, and marks a new major. It fails when no setup-cli step pins an exact version, or when two steps pin different ones.

To change the CLI version:

1. Read the release notes. For a major, also read the migration guide the notes link, and do the upgrade in its own worktree and commit.
2. Search the repository for every command and flag the notes change: `git grep -n "supabase "`. Fix the scripts and docs in the same commit.
3. For a major, run `supabase stop` in every worktree first. A major can rename the local containers, and the old stack would keep running beside the new one.
4. Change the `version:` in every setup-cli step: `git grep -n "supabase/setup-cli" .github` lists them (`.github/workflows/ci.yml`, `.github/workflows/deploy-staging.yml`, and `.github/workflows/verify-harnesses-weekly.yml` today).
5. Install the same version locally: `scoop unhold supabase`, `scoop update supabase`, `scoop hold supabase`. If the latest release is newer than the one you pinned, run `scoop uninstall supabase` and `scoop install supabase@<version>` instead.
6. Run `supabase start`, `supabase db reset` and `bun run test:db`. CI's `db-test` job proves the pin on the pull request.

To go back to v2, run `scoop uninstall supabase` and `scoop install supabase-v2-stable`, and change the CI pin back in the same commit. That package installs the last v2 release, 2.122.1 (checked 2026-12-04 with `scoop info supabase-v2-stable`), not the 2.122.0 the repository pinned before v3: pin CI to the version it installs.

The CLI version does not move the local service builds. `supabase/supabase.lock` pins them, and `supabase stack update` updates it (`supabase/AGENTS.md`, "Local stack").

### Docker Desktop

The weekly report does not check Docker. It runs on GitHub's runner, which brings its own Docker and cannot see your machine.

Every month, with the in-range updates:

1. Open Docker Desktop, then **Settings** > **Software updates**. If an update is available, read its entry in the [Docker Desktop release notes](https://docs.docker.com/desktop/release-notes/). Install it once it is 3 days old.
2. In one worktree, run `supabase start` and `bun run test:db`. If the stack does not start, roll back to the previous version from the same release notes page and open a Finding issue (`docs/findings.md`).

## Keep the Stripe SDK and API version together

The Edge Functions call Stripe through one SDK pin and send one API version. The pin is the root `stripe` devDependency, and `supabase/functions/_shared/stripe/sdk.ts` holds the only `npm:stripe@<version>` specifier. `STRIPE_API_VERSION` lives in `supabase/functions/_shared/stripe/api-version.ts`. Each SDK major ships one API version, and `STRIPE_API_VERSION` is typed as that version (`Stripe.LatestApiVersion`), so `deno check` fails when the pin moves without it.

- **SDK minors and patches.** Take them with the other in-range updates. They keep the same API version.
- **A new Stripe API major (about twice a year).** Plan it as its own task. Read the breaking changes in the Stripe API changelog, then move the root pin, the SDK specifier, and `STRIPE_API_VERSION` together in one change. The `upgrade-stripe` skill covers the upgrade. It touches money paths, so run the local payments loop (`supabase/functions/AGENTS.md`, "Local payments loop"). Snapshot event payloads follow the API version of the account or endpoint that sends them, not the SDK, so the same change needs these steps outside the code:
  1. In the Stripe Dashboard, raise the sandbox account's default API version to the new `STRIPE_API_VERSION`. `stripe listen` forwards events in that version.
  2. Recreate the two sandbox webhook endpoints at the new version with the Stripe CLI: `stripe webhook_endpoints create -d api_version=<version> ...`, adding `-d connect=true` for the Connect endpoint. Subscribe each one to its events in `docs/go-live.md`, "9. External webhooks". The Dashboard creates endpoints only at the latest version, so use the CLI.
  3. Copy each new signing secret into `STRIPE_WEBHOOK_SECRET` and `STRIPE_CONNECT_WEBHOOK_SECRET`, then delete the old endpoints.
  4. At deploy time, repeat steps 2 and 3 for the live endpoints.

  If an endpoint is missed, `stripe-webhooks` still processes its events and reports each one to Sentry as an API version drift. A monthly version in the same release line (the part after the dot, such as `endive`) needs none of these steps.

The weekly report's **Stripe API version** section compares `STRIPE_API_VERSION` with the API version the installed `stripe` package ships and flags a mismatch. It fails when it cannot read either version, or when the installed SDK is not the pinned one.

## Keep EAS CLI on one major

The root scripts run EAS CLI through `bunx eas-cli` (for example `bun run dev:install`). It is not a dependency: EAS CLI warns when a project installs it, and Expo recommends running it with `npx`. `cli.version` in `apps/frontend/eas.json` limits it to one major (`^27.0.0`), so a new major stops EAS with a version error instead of changing behavior during a build.

When that happens, read the EAS CLI changelog (https://github.com/expo/eas-cli/blob/main/CHANGELOG.md) for the breaking changes, then raise the range in `apps/frontend/eas.json` in its own commit.

## Move Expo-pinned packages only with Expo

Each Expo SDK pins the versions of its native packages (`expo-*`, `react-native`, `react-native-reanimated`, and others, pinned in `apps/frontend/package.json`). Do not bump them with `bun update` or by editing `package.json`.

1. Run `npx expo install --fix` from `apps/frontend`, never from the root. Running it at the root breaks native autolinking.
2. Run `npx expo install --check` from `apps/frontend` to list packages that do not match the installed SDK.

One exception, listed in `expo.install.exclude` in `apps/frontend/package.json`, so `expo install` and `expo-doctor` skip it:

- `@stripe/stripe-react-native` 0.82.0 instead of the 0.81.0 that Expo SDK 58 pins (#861). With 0.81.0 every Android release build fails in `lintVitalAnalyzeRelease`, because it cannot resolve Google's private `play-services-tapandpay` (expo/expo#52642); 0.82.0 excludes it (stripe/stripe-react-native#2704). Bump it by editing `package.json`, read its changelog, and check a card and a Google Pay payment on a device. Remove the exclusion when an Expo SDK pins 0.82.0 or later; 0.84.0 and later drop the `disableSPM` option that `apps/frontend/app.json` sets. The weekly report still lists it under "Expo-pinned packages with a newer major"; that row does not apply while the exclusion stands.

## Check before you add a dependency

Answer these before running `bun add`. If an answer is bad, do not add the package.

1. Who maintains it? A single inactive maintainer is a risk.
2. When was the last release? A package with no release in a year probably does not follow React Native.
3. Does it support the New Architecture? Check its entry on reactnative.directory. The New Architecture is the only option in the current SDK.
4. Can we avoid it? A small helper in our code costs less than a dependency we must track.
5. Can we wrap it? Put it behind our own component or module, so replacing it changes one file. `AppImageViewer` in `apps/frontend` wraps the photo viewer this way.

## Update without breaking things

1. Start from a clean working tree on a feature branch.
2. Read the changelog of every major before you change it.
3. Change one major per commit. Update the in-range packages in a separate commit.
4. Run the checks from `AGENTS.md`, "Verifying a change":
   - `bun run lint`
   - `bun run typecheck`
   - `bun test`
   - `bun audit --audit-level=high` exactly as `.github/workflows/dependency-audit.yml` runs it, with its `--ignore` flags if it has any
   - A device check when the package is native (see the Expo SDK rule above), on a new development build from `bun run dev:install`. Run "Smoke-test a development build after a native change".
5. Commit only when every check passes.

`bunfig.toml` sets `minimumReleaseAge = 259200` (3 days). Bun refuses to install a version published less than 3 days ago. If an install fails for that reason, pick the previous version. Never change the setting.

## Fix one indirect package

An indirect package (one that only reaches us through another package, such as `node-forge` through `@expo/cli`) sometimes needs a fixed version right away, usually for an advisory. Deleting its line from `bun.lock` and running `bun install` also refreshes hundreds of unrelated in-range packages, which do not belong in a security change. Change only that package's entry instead:

1. Check that the fixed version fits the range the dependent declares (`bun pm why <name>` shows the range). If it does not, the fix waits for a release of the dependent, or becomes an exception (see "An override would be unsafe" below).
2. Read the fixed version's `integrity` from `https://registry.npmjs.org/<name>/<version>`.
3. In `bun.lock`, replace the version and the `sha512-...` hash on that package's line. Leave every other line alone.
4. Run `bun install --frozen-lockfile`. It fails if the lockfile is inconsistent.
5. Run the checks in "Update without breaking things". If the fix clears an advisory that has an `--ignore`, remove the flag and its comment from `.github/workflows/dependency-audit.yml`.

PR #147 (node-forge 1.4.0 to 1.4.2) followed these steps. The unrelated in-range updates go into the monthly update commit.

## When not to update

Updating is the default. Leave a package alone only for a reason you can write down, and write it down. This repository has three such cases.

### A tool we depend on excludes the new major

TypeScript 7.0 is `latest` on npm, but this repository stays on TypeScript 6.0.3 (`~6.0.3` in `package.json`, `apps/frontend/package.json`, and `apps/admin-web/package.json`). Two facts block the upgrade:

- TypeScript 7.0 ships no programmatic compiler API. The API arrives in 7.1.
- `typescript-eslint` 8.73.0, the latest release (checked 2026-11-25), declares the peer range `typescript >=4.8.4 <6.1.0`. It does not accept 7.

Without the API and without a compatible `typescript-eslint`, `bun run lint` would stop working. The evidence is in `odd/tasks/repo-hygiene.md`, L20 and L21.

The general rule: a major is blocked when a tool we depend on declares a peer range that excludes it. Check the peer ranges of the tools that load the package (`bun pm ls` and the tool's `package.json`). Wait for a release of that tool that accepts the new major, then upgrade.

### A types package runs ahead of the runtime

`@types/node` publishes a major for each Node release line, including lines newer than the one we run. The types must match the runtime, because newer types describe APIs that the pinned Node does not have. So the report holds back any `@types/node` major above the major of the Node version in `.nvmrc`; it appears under "Held back on purpose" instead of "Majors available".

The hold is derived, not a fixed entry in `HELD_BACK`. When `.nvmrc` moves to a new Node line (see "Keep Node and Bun current"), update `@types/node` to the same major in the same change. The report then lists any later major as available again without an edit to the script.

### An override would be unsafe

Sometimes the fixed version of an indirect package is outside the range its dependent declares, and forcing it with an override could break the build. For example, `decode-uri-component` 0.5.1 is ESM-only and outside the `^0.2.2` range of `query-string` 7, which `expo-router` used until SDK 58; an override could have broken the Metro bundle (issue #81, PR #92).

The audit has no accepted exceptions today: Expo SDK 58 removed the last two (`GHSA-qr28-fpjm-wq7f` for `decode-uri-component` and `GHSA-mrhx-c7xc-m3w5` for the zod 3 copy in `@expo/cli`). If you need one:

- `.github/workflows/dependency-audit.yml` passes `--ignore=<GHSA>` and states the reason in a comment. `scripts/ci/dependency-audit-exceptions.test.ts` fails if a flag has no reason.
- Add a guard test in that file that fails if the exception would also hide another copy of the package. bun ignores a GHSA for every copy.

The general rule: when an override is unsafe, accept the finding with a written reason in the workflow, add a guard test that limits what the exception hides, and review the exception on every Expo SDK upgrade. Drop the `--ignore` once a fixed version fits the dependent's range. Never add an `--ignore` without its reason in the workflow file.
