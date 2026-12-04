# Observability contract

How Selene reports errors and decides who must look at them. Every Sentry change is checked against this file: #782, #620, #621, #685, #732, and #484. Each section says what is in place today and which issue delivers the rest. Decided with the maintainer on 2026-12-03 (`odd/tasks/sentry-observability.md`, T8).

The code is the source of truth for what runs today: `supabase/functions/_shared/sentry.ts`, `supabase/functions/cron-watchdog/`, and `supabase/functions/_shared/cancellation/cancellation-alerts.ts`.

## Every signal has one of three outputs

The three outputs follow Google SRE, "Monitoring Distributed Systems".

| Output | Meaning                  | Where it goes                                                                                       |
| ------ | ------------------------ | --------------------------------------------------------------------------------------------------- |
| Page   | Act now                  | Discord server for Selene, channel `#alerts-prod`. Push notifications are on for that channel only. |
| Ticket | Act within days          | A GitHub issue (`bun run issue:new`) and the weekly routine (`docs/maintenance.md`, Sentry step).   |
| Log    | Nobody needs to look now | Sentry events and Supabase logs.                                                                    |

Email is not an alert feed. The cron monitor also sends email, as a backup for its page.

Today: the Discord channel and the rules below are not set up. Which default Sentry alerts are active is unverified. Pending: launch steps in `docs/go-live.md`, "12. Verification".

## Sentry alert rules

The maintainer configures these rules in the Sentry dashboard. This list exists so the rules can be rebuilt. Every rule filters on environment `production`.

| Rule                                        | Output       |
| ------------------------------------------- | ------------ |
| A new issue is created                      | Page         |
| A resolved issue comes back (regression)    | Page         |
| One issue receives more than 50 events/hour | Page         |
| The cron monitor misses a check-in or fails | Page + email |

Everything else waits for the weekly routine.

Every page needs an action. If a page fires twice without anyone having to act, change the rule or stop the code from reporting that event.

Today: not configured. Pending: launch step in `docs/go-live.md`, "12. Verification".

## Only production reports

Production sets the `SENTRY_DSN` Edge Function secret (`docs/go-live.md`, "6. Edge Function secrets"). Local stacks and worktrees run without `SENTRY_DSN`. Without it `withSentry`, `reportMessage`, and `withMonitor` do nothing. `supabase/functions/.env.example` leaves `SENTRY_DSN` empty.

Today: the maintainer's local `supabase/functions/.env` carries the production DSN with `SENTRY_ENVIRONMENT=local`, so local runs report to the production project and open its cron monitor. Pending: #621 removes the local DSN and opens the cron monitor only in production.

## One Sentry project per app

| App            | Sentry project              | Status                                         |
| -------------- | --------------------------- | ---------------------------------------------- |
| Edge Functions | `selene-edge-functions`     | In place                                       |
| Mobile app     | `selene-mobile` (suggested) | Pending, #685. The project is not created yet. |
| Admin-web      | None                        | No reporting. Issue to be opened.              |

## 4xx is the client's fault, 5xx is the server's

- A 4xx answer means the client sent something wrong. It carries a stable error code (such as `CRON_UNAUTHORIZED`) and no internal text. Sentry does not report it.
- A 5xx answer means the server failed. `withSentry` reports every 5xx answer and every thrown error.
- A server fault answered with a 4xx is a bug, because Sentry never sees it.

Today: `withSentry` reports thrown errors and 5xx answers and ignores 2xx to 4xx. Pending: #484 moves server faults out of 4xx answers. It waits for roadmap #644, because it touches money functions.

## Group events by identifiers

Every `reportMessage` call passes a stable fingerprint made of identifiers: the function, the job, and a reason code. Never put free message text, ids of single rows, or timestamps in a fingerprint. For example, `cron-watchdog` uses `['cron-unhealthy', jobname, reason]` and `withSentry` uses `['edge-function-5xx', functionName, status]`.

Today: one exception. `supabase/functions/_shared/cancellation/cancellation-alerts.ts` puts its caller's message in the fingerprint. Every caller passes a fixed sentence, such as `'Refund processed but shipment cancel RPC failed'`, so grouping is stable, but rewording the sentence starts a new Sentry issue. New code passes a reason code instead.

Tags use one vocabulary. New code reuses these keys before it adds one:

| Key                                           | Set by                                        |
| --------------------------------------------- | --------------------------------------------- |
| `edge_function`                               | `withSentry` and most `reportMessage` calls   |
| `http.method`, `sb.region`, `sb.execution_id` | `withSentry`                                  |
| `cron.job`, `cron.reason`                     | `cron-watchdog`, unhealthy jobs               |
| `ops.source`, `ops.code`                      | `cron-watchdog`, `internal.ops_failures` rows |
| `shipment_id`, `refund_id`                    | The shipment cancellation reporter above      |

A few calls also set local keys: `code` (`dispatch-push`, `account-closure-cleanup`), `step` and `capped` (`account-closure-cleanup`).

## Report a lasting condition once

A condition that lasts is reported once when its state changes, not on every run.

Today: `cron-watchdog` reports every unhealthy job on every run (`supabase/functions/cron-watchdog/handler.ts`), so a job that stays failed or overdue sends one event every 15 minutes. Pending: #620.

## Keep personal data out

- `withSentry` initializes the SDK with `sendDefaultPii: false`. Its `beforeSend` drops `event.user` and `event.request`. `withSentry` never attaches bodies, headers, URLs, query strings, user ids, or emails. In place. One exception carries free data: `cron-watchdog` attaches the `context` of each `internal.ops_failures` row as an extra, so code that writes that row keeps personal data out of `context`.
- Sentry infers the client IP at ingest anyway. Turn on the organization setting **Prevent Storing of IP Addresses** and server-side data scrubbing. Pending: launch step in `docs/go-live.md`, "12. Verification", checked by the maintainer in the dashboard.

## Every deploy is a release

Every deploy creates a Sentry release named after the deployed commit, so a regression points at the deploy that caused it.

Today: events carry no release. Pending: #732.

## Correlate an event with its logs

`withSentry` tags each event with `sb.execution_id`, the id Supabase gives the function run. The target is to also return it in a response header and print it in the function logs, so a client report, a Sentry event, and a log line meet on one id.

Today: the Sentry tag only. Pending: issue to be opened.

## Triage a page

1. Read the Sentry issue: message, tags, and first and last event.
2. Read the Supabase logs around the event time through the Supabase MCP (`query_logs`).
3. Reproduce the failure on the local stack.
4. Fix it with a test, or open a Finding with `bun run issue:new`.

Agents read Sentry only through the read-only Sentry MCP. They never resolve, assign, or edit a Sentry issue (`AGENTS.md`, "External services").
