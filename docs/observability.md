# Observability contract

How Selene reports errors and decides who must look at them. Every Sentry change is checked against this file: #782, #620, #621, #685, #732, #901, and #484. Each section says what is in place today and which issue delivers the rest. Decided with the maintainer on 2026-12-03 (`odd/tasks/sentry-observability.md`, T8).

The code is the source of truth for what runs today: `supabase/functions/_shared/sentry.ts`, `supabase/functions/cron-watchdog/`, and `supabase/functions/_shared/cancellation/cancellation-alerts.ts`.

## Every signal has one of three outputs

The three outputs follow Google SRE, "Monitoring Distributed Systems".

| Output | Meaning                  | Where it goes                                                                                      |
| ------ | ------------------------ | -------------------------------------------------------------------------------------------------- |
| Page   | Act now                  | Sentry alert email, filtered to its own mail label with push notifications on for that label only. |
| Ticket | Act within days          | A GitHub issue (`bun run issue:new`) and the weekly routine (`docs/maintenance.md`, Sentry step).  |
| Log    | Nobody needs to look now | Sentry events and Supabase logs.                                                                   |

Email is not an alert feed: only the three rules below, which cover four trigger rows, send mail, and a mail filter moves them out of the inbox into the paging label. On the free Developer plan Sentry notifies by email only; Discord and Slack require the Team plan ("Requires Team Plan or above", checked 2026-12-03). When Selene moves to Team, pages go to the Discord server for Selene, channel `#alerts-prod`, already created, and the cron monitor keeps email as its backup.

Today: the rules below are in place on staging (2026-12-04; mobile connected 2026-12-06, admin-web 2026-12-07). The mail filter was verified on 2026-12-07: **Send Test Notification** on each of the three rules reached the paging label `Sentry-alertas` with a push notification on the phone. Sentry sends alert mail from `noreply@md.getsentry.com`, with the subject `<issue short id> - <issue title>`, such as `SELENE-ADMIN-WEB-3 - Test Issue`. The filter keys on the sender, because the subject changes with every issue. Pending: launch steps in `docs/go-live.md`, "12. Verification".

## Sentry alert rules

The maintainer configures these rules in the Sentry dashboard. This list exists so the rules can be rebuilt. Every rule filters on one environment: `staging` until go-live, `production` after (see the next section). Sentry's default rule "Send a notification for high priority issues" filters on no environment; it is replaced by these.

| Rule                                         | Output       |
| -------------------------------------------- | ------------ |
| A new issue is created                       | Page         |
| A resolved issue comes back (regression)     | Page         |
| One issue receives more than 100 events/hour | Page         |
| The cron monitor misses a check-in or fails  | Page + email |

In Sentry, the first three rows are two rules, `Page: new or regressed issue` and `Page: high volume`, each connected to the Issue Streams of `selene-edge-functions`, `selene-mobile` and `selene-admin-web`, so one rule covers every app. The volume rule sends at most one email per hour. The fourth row is `Page: cron monitor`, on `selene-edge-functions` only. Every rule emails the maintainer.

**Send Test Notification** on a rule proves that its mail reaches the paging label: delivery and the mail filter. It does not prove when the rule fires. Run it on every paging rule after any change to a rule or to the mail filter. The monthly routine runs it too (`docs/maintenance.md`, "G. Slow-moving risks", Sentry).

Everything else waits for the weekly routine.

Every page needs an action. If a page fires twice without anyone having to act, change the rule or stop the code from reporting that event.

Today: configured on `staging`. Pending: the switch to `production` at go-live, `docs/go-live.md`, "12. Verification".

## Only deployed projects report, each under its own environment

Only deployed projects set the `SENTRY_DSN` Edge Function secret (`docs/go-live.md`, "6. Edge Function secrets"), and each one also sets `SENTRY_ENVIRONMENT` to its own name: `staging` for the current project `acoiclkeymgtlwcxilun`, `production` for the project created at go-live. Local stacks and worktrees run without `SENTRY_DSN`. Without it `withSentry`, `reportMessage`, and `withMonitor` do nothing. `supabase/functions/.env.example` leaves `SENTRY_DSN` empty.

`supabase/functions/_shared/sentry.ts` reports only when `SENTRY_DSN` is set and `SENTRY_ENVIRONMENT` is exactly `staging` or `production`. A missing `SENTRY_ENVIRONMENT` is never read as `production`. With a DSN and a missing or other environment, such as `local` or a typo, each function process logs one error that names the problem and then runs as without a DSN. A local stack keeps `SENTRY_ENVIRONMENT=local`, so it does not report even when its env file carries the DSN. The gate reads only these two variables and cannot tell a local runtime apart, so never set `staging` or `production` in a local env file.

The `cron-watchdog` Cron Monitor opens only when reporting is on and the project also sets the `SENTRY_CRON_MONITOR` Edge Function secret to exactly `on`. Any other value, or none, runs the watchdog without check-ins. Staging sets `SENTRY_CRON_MONITOR=on` until go-live. At go-live production sets it and staging removes it.

Until go-live, staging is the only deployed project, so the alert rules filter on `staging`. At go-live they switch to `production`, and staging events go to the weekly routine only.

Production does not share a Sentry project with staging. Sentry groups events into issues per project, so in a shared project an issue first seen on staging would absorb the first production event of the same fault: "A new issue is created" would not fire, and the regression rule would not fire while the issue stays unresolved. At go-live, production Edge Functions report to their own project (see the next section), and the first production event of each issue group creates a new issue and pages. A group is what the fingerprint says ("Group events by identifiers"): `withSentry` groups 5xx answers by function and status, so two different faults that both answer 500 in one function share one issue, and the second pages only through the volume rule. The one cron monitor the free plan allows (for the whole organization) moves to production at the same time: staging stops checking in when it removes `SENTRY_CRON_MONITOR`, and the order of the go-live steps is in `docs/go-live.md`, "12. Verification", step 6.

The mobile app follows the same rule. `apps/frontend/src/shared/lib/sentry.ts` initializes `@sentry/react-native` only when `EXPO_PUBLIC_SENTRY_DSN` is set and `EXPO_PUBLIC_SENTRY_ENVIRONMENT` is exactly `staging` or `production`; otherwise the app runs without reporting. `apps/frontend/eas.json` sets the environment per build profile: `preview` builds report as `staging`, `production` builds as `production`, and development builds set none, so they never report. The DSN comes from the EAS environment of each profile.

The admin-web follows it too. `apps/admin-web/src/shared/lib/sentry.ts` initializes `@sentry/react` only when `VITE_SENTRY_DSN` is set and `VITE_SENTRY_ENVIRONMENT` is exactly `staging` or `production`. Vite inlines both at build time. A worktree's local env file may hold the DSN but never the environment, so the Vite dev server, Playwright and local builds never report; a build reports only when its build env sets the environment. The admin-web has no staging deployment: a staging check is a local production build run with `VITE_SENTRY_ENVIRONMENT=staging` (`docs/go-live.md`, "Crash reporting (Sentry)"). The production deployment sets `production` (#49).

Staging events sent before 2026-12-03 are tagged `production` (SELENE-EDGE-FUNCTIONS-32/33/34). Staging set no `SENTRY_ENVIRONMENT` then, and the code fell back to `production` until #621 removed the fallback. The maintainer set `SENTRY_ENVIRONMENT=staging` on staging on 2026-12-03.

## One Sentry project per app

| App                        | Sentry project                           | Status                                   |
| -------------------------- | ---------------------------------------- | ---------------------------------------- |
| Edge Functions, staging    | `selene-edge-functions`                  | In place                                 |
| Edge Functions, production | `selene-edge-functions-prod` (suggested) | Created at go-live (`docs/go-live.md`).  |
| Mobile app, staging        | `selene-mobile`                          | Project and alert rules in place (#685). |
| Mobile app, production     | `selene-mobile-prod` (suggested)         | Created at go-live (`docs/go-live.md`).  |
| Admin-web, staging         | `selene-admin-web`                       | Project and alert rules in place (#828). |
| Admin-web, production      | `selene-admin-web-prod` (suggested)      | Created at go-live (`docs/go-live.md`).  |

## 4xx is the client's fault, 5xx is the server's

- A 4xx answer means the client sent something wrong. It carries a stable error code (such as `CRON_UNAUTHORIZED`) and no internal text. Sentry does not report it.
- A 5xx answer means the server failed. `withSentry` reports every 5xx answer and every thrown error.
- A server fault answered with a 4xx is a bug, because Sentry never sees it.

The admin-web applies the same rule on the client (`apps/admin-web/src/shared/lib/query-error-reporting.ts`). It never reports an Edge Function error: `withSentry` already reports the 5xx, and a 4xx is the client's. Postgres has no Sentry of its own, so the admin-web reports an RPC or table error when PostgREST would answer it with a 5xx, or when it is our bug even though PostgREST answers a 4xx: SQLSTATE class `42` (a missing grant, a function or column that does not exist) and PostgREST schema cache codes (`PGRST2xx`), plus the other PostgREST codes it answers with a 500 (`PGRST111`, `PGRST112`, `PGRST121`, `PGRST300`). Domain errors (`P0001`, classes `22` and `23`), expired sessions and network failures are not reported. The event is a new `RpcError` named after the code and the query, grouped by `['rpc', code, query]`, without the message or details, which can carry row values.

Today: `withSentry` reports thrown errors and 5xx answers and ignores 2xx to 4xx. Pending: #484 moves server faults out of 4xx answers. It waits for roadmap #644, because it touches money functions.

## Group events by identifiers

Every `reportMessage` call passes a stable fingerprint made of identifiers: the function, the job, and a reason code. Never put free message text, ids of single rows, or timestamps in a fingerprint. For example, `cron-watchdog` uses `['cron-unhealthy', jobname, reason]` and `withSentry` uses `['edge-function-5xx', functionName, status]`.

Today: one exception. `supabase/functions/_shared/cancellation/cancellation-alerts.ts` puts its caller's message in the fingerprint. Every caller passes a fixed sentence, such as `'Refund processed but shipment cancel RPC failed'`, so grouping is stable, but rewording the sentence starts a new Sentry issue. New code passes a reason code instead.

Tags use one vocabulary. New code reuses these keys before it adds one:

| Key                                           | Set by                                      |
| --------------------------------------------- | ------------------------------------------- |
| `edge_function`                               | `withSentry` and most `reportMessage` calls |
| `http.method`, `sb.region`, `sb.execution_id` | `withSentry`                                |
| `cron.job`, `cron.reason`                     | `cron-watchdog`, unhealthy jobs             |
| `ops.source`, `ops.code`                      | `cron-watchdog`, `internal.ops_failures`    |
| `shipment_id`, `refund_id`                    | The shipment cancellation reporter above    |

A few calls also set local keys: `code` (`dispatch-push`, `account-closure-cleanup`), `step` and `capped` (`account-closure-cleanup`).

## Report a lasting condition once

A condition that lasts is reported once when its state changes, not on every run, and again once a day while it lasts. A recovery is logged, not reported. A report counts as sent only when Sentry accepted it, so a report that failed to send comes back on the next run.

Today: `cron-watchdog` keeps one row per active cron job in `internal.cron_job_watch` (#620). The row holds the job's pg_cron `jobid`, the condition the watchdog observes now (its reason and since when), and when Sentry accepted a report of that condition. A job unscheduled and scheduled again under the same name, as a schedule change in `supabase/schemas/_cluster/misc.sql` does, gets a new `jobid`. `fn_cron_watch_sync` treats it as a new job: its grace starts again and no recovery is logged (#852). A job that never ran is not overdue until twice its interval plus 5 minutes after the watchdog first saw it, the same threshold as a job that ran.

`fn_cron_watch_sync` returns each `failed`, `overdue` or `unsupported-schedule` condition that Sentry has not accepted yet, or accepted 24 hours ago or more. A changed reason is a new condition, reported until Sentry accepts it (#853). `fn_cron_watch_mark_reported` records a report only while the job still has the condition the report described, so a late mark from an overlapping run changes nothing (#851). When a mark records fewer reports than Sentry accepted, the watchdog logs it.

Each `pg_net` HTTP failure (`http-failed`) goes through the same row (#858). The watchdog names a failure by its `pg_net` request id and time, and `fn_cron_watch_mark_reported` records it after Sentry accepts it; from then on the sync does not report it again. Two runs that overlap may both send a failure before either marks it. When more than one call failed since the last report, the message ends with `(N failed calls since the last report)`. A failure is reported only while it is younger than 60 minutes, checked on every run: one that Sentry rejected is retried on each run until then (at least 3 more tries, since a run normally sees it under 15 minutes old), and dropped after that.

If the sync fails, the watchdog reports every unhealthy job directly, `http-failed` included, except a job that never ran and that the watchdog has not seen yet: it stays silent until a sync succeeds. Two cases repeat on every run: a jobname shared by two active pg_cron jobs, which stays out of the sync, and the sync failure itself. The deploy that adds `jobid` (#852) empties the table, so every job's grace restarts and each lasting condition is reported once more.

## Keep within the error quota

The free Developer plan accepts 5,000 errors a month for the whole organization `selene-ze`, shared by every project: about 166 a day. It sells no extra volume. Once the quota is used up, Sentry drops every new error until the monthly reset, so a noisy reporter blinds every project for the rest of the month. The Sentry MCP shows the drops: `find_dropped_events` with dataset `errors` lists them as outcome `rate_limited`, reason `error_usage_exceeded`.

The quota is kept by the code, not by the dashboard. Two rules above do it:

- Only deployed projects report. A local stack never reports.
- A lasting condition is reported once, and again once a day while it lasts.
- A failure that repeats is reported once, and again once a day with a count. `cron-watchdog` folds `internal.ops_failures` rows of the same source, code and subject (the first of `shipment_id`, `dispute_id`, `order_id`, `seller_id`, `product_id`, `target_id` in their context) into one failure (`fn_ops_failures_sync`, #913). A failure is reported when it is first seen. While rows keep coming, it is reported again 24 hours after the last report, with the number of rows since then. A failure that sent no row for a day after its last report is forgotten, so a later row is reported at once. An hourly writer that fails for the same shipment sends 1 event a day, not 24.

Grouping by identifiers keeps the issue list readable, but it saves no quota: every event counts, whatever issue it joins.

Before a new reporter merges, count its worst case per day. A reporter that can fire on every request or every cron run must report a lasting condition once, like `cron-watchdog`.

The free plan adds two protections, both on without setup:

- Spike protection, per project (**Organization Settings > Spike Protection**). It drops events when a project's volume jumps far above its recent baseline. It does not catch steady noise, because the baseline follows it within days.
- Quota emails. Sentry emails the owner at 80% of the monthly quota and when it is used up. The used-up email reached the maintainer on 2026-12-03.

These tools need the Business plan, so Selene does not use them: per-key (DSN) rate limits, inbound filters by error message or release, and **Delete and discard future events** (Sentry docs, "Manage Your Error Quota"). Ignoring or resolving an issue saves no quota: its new events still count.

Today: since #621 and #858, staging sends about 50 to 115 errors a day (2026-12-05 to 2026-12-07; read it with `search_errors`, fields `environment` and `count()`, period `7d`). The history is in `odd/tasks/sentry-observability.md`, L47 and L48. Pending: #902 adds the dropped events to the weekly routine. At go-live, production shares this quota with staging (`docs/go-live.md`, "12. Verification", Sentry step).

## Keep personal data out

- `withSentry` initializes the SDK with `sendDefaultPii: false`. Its `beforeSend` drops `event.user` and `event.request`. `withSentry` never attaches bodies, headers, URLs, query strings, user ids, or emails. In place. One exception carries free data: `cron-watchdog` attaches the `context` of each `internal.ops_failures` row as an extra, so code that writes that row keeps personal data out of `context`.
- The mobile app initializes the SDK with `sendDefaultPii: false`, and its `beforeSend` drops `event.user` and `event.request`, and its `beforeBreadcrumb` drops console breadcrumbs and cuts the query from request URLs, where Supabase filters carry row ids and search text (`apps/frontend/src/shared/lib/sentry.ts`). Native HTTP breadcrumbs from iOS and Android bypass `beforeBreadcrumb`; the device proof (T17) checks what they carry. In place.
- The admin-web applies the same three rules (`apps/admin-web/src/shared/lib/sentry.ts`), and also cuts the query and fragment from navigation breadcrumbs, where screen searches can carry an email. Click and input breadcrumbs keep only their category: the SDK builds their message from element attributes such as `aria-label`, which screens fill with seller names. Its `beforeSend` also drops every `extra`: the SDK only puts copies there, such as the `__serialized__` copy of a non-Error exception or the arguments of a wrapped event listener, which include the clicked element and its `aria-label`. It runs unhandled promise rejections (a `mutateAsync` without a catch) through the same RPC rule as React Query, so a raw PostgREST error never reaches Sentry with its details, and a rejection React Query already reported is not sent twice. It masks emails, uuids and runs of 7 or more digits (a phone) in error messages; a name in free text cannot be detected, so code never puts personal data in an `Error` message. Request and navigation breadcrumbs also lose uuids in the path (`/users/:id`) and the object path of Storage URLs, which starts with the uploader's user id. An unhandled rejection of a plain `Error` is dropped, like a plain `Error` in React Query: admin-web code uses them for domain messages. It never shows the error message to the operator: the error screen shows the event id. It runs no tracing, Session Replay or User Feedback. In place.
- Sentry infers the client IP at ingest anyway. Turn on the setting **Prevent Storing of IP Addresses**, and keep **Data Scrubber** and **Use Default Scrubbers** on (Settings, Security & Privacy). Advanced Data Scrubbing rules are not needed. In place since 2026-12-03 (organization setting); `docs/go-live.md`, "12. Verification", checks it again at launch.

## Every deploy is a release

Every deploy creates a Sentry release named after the deployed commit, so a regression points at the deploy that caused it.

- The release is `selene-edge-functions@<commit sha>`. Sentry release names are global per organization, so the prefix keeps them apart from the mobile app's `com.selene.marketplace@<version>+<build>`.
- `supabase/functions/_shared/release.ts` is committed with `RELEASE` undefined, and `scripts/guards/sentry-release-placeholder.test.ts` fails if a commit gives it a value. Right before the function deploy, `.github/workflows/deploy-staging.yml` overwrites the file with the commit it deploys, and `withSentry` passes that value to Sentry as `release`. Without a value, events carry no release. No Edge Function secret is involved.
- After the deploy, the workflow runs `scripts/ci/sentry-release.ts`. The script creates the release in the project `selene-edge-functions`, finalizes it (`dateReleased`), and records a deploy for the environment `staging`, limited to that project so a commit shared with production does not add a staging deploy to the production project. A rollback run records the release of the older commit it deployed. The script needs the `SENTRY_AUTH_TOKEN` secret of the GitHub environment, an Organization Auth Token.
- A release that already exists keeps its `dateReleased`. The script finalizes it only when it has none, as after an earlier run that created it and then failed, or when Sentry's answer cannot be parsed. Every run records a deploy, so a rerun or a rollback to a commit already deployed adds another deploy to the same release. This is by design: each deploy record is one deploy that happened.
- The step never fails the deploy. A missing token, an HTTP error, or a timeout leaves one line in the run summary, and the deploy run stays green.
- Every event also carries the tag `deno_deployment_id` when the runtime sets `DENO_DEPLOYMENT_ID` (`<project ref>_<function id>_<version>`). It names the code version of one function, so it tells a rollback apart from the deploy it replaced, even when both carry the same release.

When you fix an issue, resolve it with **Resolved in next release** in Sentry. Sentry then reopens it as a regression only when it happens again in a later release, not in events that the old release still sends.

Today: in place on staging since #732. Production gets its own token and project at go-live (`docs/go-live.md`, "Staging and production"). Suspect commits, which need the Sentry GitHub integration, are not set up. The admin-web creates no release yet: its events carry none, and its source map upload is named `selene-admin-web@<commit sha>` only so it never takes a bare commit SHA (#828).

## Correlate an event with its logs

`withSentry` tags each event with `sb.execution_id`, the id Supabase gives the function run. The target is to also return it in a response header and print it in the function logs, so a client report, a Sentry event, and a log line meet on one id.

Today: the Sentry tag only. Pending: #829.

## Triage a page

1. Read the Sentry issue: message, tags, and first and last event.
2. Read the Supabase logs around the event time through the Supabase MCP (`query_logs`).
3. Reproduce the failure on the local stack.
4. Fix it with a test, or open a Finding with `bun run issue:new`. An unfixed vulnerability never goes in an issue: tell the maintainer and draft a private Security Advisory (`docs/findings.md`, "Report a vulnerability").

Agents read Sentry only through the read-only Sentry MCP. They never resolve, assign, or edit a Sentry issue (`AGENTS.md`, "External services").
