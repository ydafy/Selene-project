# Go-live runbook

How to build the production Supabase project from this repository. Keep this file current: whenever a change adds a secret, bucket, webhook, or Dashboard setting, add it here in the same commit. Cron jobs are declared in `supabase/schemas/_cluster/misc.sql` (section 8); a new job's Vault secret goes in section 5.

Inventory below was read from project `acoiclkeymgtlwcxilun` through the read-only Supabase MCP on 2026-10-18.

## Status

The repository rebuilds the database schema: its migrations start with the baseline `supabase/migrations/20261020100000_remote_schema_baseline.sql`, verified on 2026-10-20 to match the development project (functions, policies, triggers, columns, indexes, constraints, enums, views and grants). Pre-baseline history lives in `supabase/migrations/archive/` and is never applied.

Open launch dependencies: every issue in the GitHub milestone [`Go-live`](https://github.com/ydafy/Selene-project/milestone/1) (`docs/findings.md`, "Go-live"), plus any unfixed private security advisory. The ones below also change how this runbook is applied:

- Emergency stop for outgoing money (#777). Any admin pauses every release and automatic payout to sellers from admin-web, and buyer refunds keep working. Read "13. Emergency pause for outgoing money" before launch, so whoever is on call knows where the control is. Nice-to-have, not required for launch: `create-connect-payment` reading `is_maintenance` on the server.
- Repository visibility and the CodeRabbit plan. The repository is public because CodeRabbit's free plan reviews public repositories only (`docs/decision-log.md`, "2026-11-29: CodeRabbit Reviews Only Critical Pull Requests"). On a private repository the free plan writes summaries and no reviews, so the required `coderabbit-gate` check would block every critical pull request, and no fix to money, SQL or CI could merge. CodeRabbit Essentials is paid since 2026-12-03 (`docs/decision-log.md`, "2026-12-03: CodeRabbit Essentials Raises the Review Quota"). It is not yet confirmed whether Essentials reviews private repositories. Confirm it before the repository becomes private. If the repository becomes private before or after launch, make sure the paid plan reviews private repositories first, or change the gate in the same step.
- Fee-free period for launch sellers (#64). The commission (`system_settings.service_fee_pct`) is global and frozen into each product at publication, so the app cannot waive it for invited sellers' first sales. Do not set the global rate to 0 as a workaround: every product published while it is 0 keeps 0 permanently.

## 1. Project

1. Create a new organization on the Pro plan for production, and keep only the production project in it. Supabase bills per organization. Pro costs USD 25 a month and includes USD 10 of compute credits, which cover one Micro project. Every other project in the organization adds its own compute (two Micro projects cost USD 35 a month). The current project (`acoiclkeymgtlwcxilun`) stays in its Free organization as staging ("Staging and production" below). Decided with the maintainer on 2026-11-26 (#313). It replaces the 2026-11-08 option of launching on Free with an off-site dump. Free does not fit production: it gives 500 MB of database and 1 GB of Storage (the `evidence` bucket accepts 50 MiB videos), pauses a project after a week of low activity, keeps no backups, and has no leaked password protection or session controls. Prices read on 2026-11-26 from https://supabase.com/pricing.
   - Backups: Pro keeps a daily database backup for 7 days. Database backups do not include Storage objects, only their metadata (https://supabase.com/docs/guides/platform/backups). Selene launches without a separate Storage backup. Deleting a project also deletes its backups, so never delete the production project to start over.
   - Point-in-time recovery: not at launch. It costs USD 100 a month for 7 days, and turning it on replaces the daily backups. Add it at the first of: real payments flowing every week, or any data incident.
   - Spend cap: keep it on (the Pro default). It does not cover compute or point-in-time recovery. When usage nears a quota, decide whether to turn it off before the cap restricts the project.
2. Create the project in the target region and organization. The region cannot change later.
3. Record the new project ref and update the Supabase MCP URL.
4. Use the new API keys from day one: `sb_publishable_...` in the apps (`EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` in the EAS environments, `VITE_SUPABASE_PUBLISHABLE_KEY` in the admin-web build env) and `sb_secret_...` in server components, and keep the legacy `anon`/`service_role` JWT keys disabled. The legacy `service_role` key of the development project was exposed on 2026-10-19 (it was embedded in a Dashboard-created trigger); never reuse it or copy any key from that project.
5. Do not connect the Supabase GitHub integration to either project. A GitHub Actions workflow is the only deploy path: `.github/workflows/deploy-staging.yml` for staging, and the production workflow below ("Staging and production"). The integration was connected to the development project on 2026-10-21. Its first run failed with `column "refund_id" ... already exists`, because two migrations had been applied by hand and were missing from the remote history. On 2026-11-26 its GitHub app still posted the "Supabase Preview" check on pull requests, so disconnect it before the first CI deploy (#314).

### Staging and production

After go-live Selene has two remote projects. Each has its own keys, Vault secrets, Edge Function secrets, webhooks, and Dashboard settings. Never copy a value from one to the other.

- Staging: the current project `acoiclkeymgtlwcxilun`, Free organization, Stripe sandbox, and Envia sandbox. Its rows are test data. The agents' Supabase MCP and the worktree `.env` files point only at staging.
- Production: the new project of step 1, Stripe live, and real users. Nobody changes it by hand. The schema changes only through migrations from `main`, and Dashboard settings follow this runbook.

A change reaches staging and then production in this order:

1. A pull request that adds a secret, Vault value, webhook, or Dashboard setting applies it on staging before the merge. The migration or function that needs it deploys on the merge, so the setting must already exist.
2. Merge the pull request. After CI passes on `main`, `.github/workflows/deploy-staging.yml` deploys that commit to staging: the migration dry run in the run's summary, `supabase db push --remote --yes`, every Edge Function (section 7), and the drift check. Test on staging.
3. If staging shows a defect, fix it in a new branch and pull request. Never fix staging or production in the Dashboard.
4. Deploy the same commit of `main` to production, with production's own secret values. Apply the pull request's manual steps there first.
5. Deploy in the order database, then Edge Functions, then the app release. Installed apps update days later, so the database and functions must keep working with the previous app version. Add the new shape first, and drop the old one in a later release.

Supabase does not roll back migrations. Fix a bad migration with a new one. The daily backup is the last resort. To roll back functions, run the deploy workflow by hand with an earlier commit of `main` (`supabase/functions/AGENTS.md`, "Deploy and drift check").

At go-live, add the production deploy before the first production push:

1. Create a GitHub environment `production` with required reviewers, so every production deploy waits for an approval. Allow deployments from `main` only.
2. Store production's own secrets in that environment: a Supabase personal access token scoped to the production project only, the production database password, and the production project ref. Never reuse staging's token or password. Give the token exactly the permissions staging's deploy token proved on 2026-11-27: Project Settings, API Keys, and API Key Secrets at Read; Edge Functions at Read-write; and the database pooling config at Read. The last one is easy to miss. GitHub runners have no IPv6, so `supabase link` must save the pooler connection, which it reads with that permission. Without it, `link` still succeeds, and the dry run fails with "IPv6 is not supported on your current network".
3. Store the secrets as environment secrets, not repository secrets. The caller job passes `secrets: inherit`, because environment secrets reach a reusable workflow empty otherwise (actions/runner#4453).
4. Add a production deploy workflow that reuses the staging steps and references only the `production` environment. It deploys a commit of `main` that staging already runs.
5. Create a second Sentry Organization Auth Token for production and store it as `SENTRY_AUTH_TOKEN` in the `production` environment. Never reuse staging's token: staging's `SENTRY_AUTH_TOKEN` has been set since 2026-12-07. In the production workflow, run the "Record the Sentry release" step with `--environment production` and `--project` set to the production Edge Functions project (`docs/observability.md`, "Every deploy is a release"). The name of that project is still to be decided at go-live; the suggested name is `selene-edge-functions-prod`. You create the project in "12. Verification", in the step that creates the production Sentry project.

Once production holds real users, the root `AGENTS.md` rule that Supabase rows are disposable test data applies only to staging. Update that rule in the same pull request that records the production project ref: every migration on production must preserve existing rows.

### Account and organization

Apply these now on the current organization, and again when you create the production organization.

1. Every member of a Supabase organization turns on multi-factor authentication on their Supabase account (Account > Security, TOTP). Each member stores the 10 recovery codes outside the phone that holds the authenticator.
2. On the production organization, turn on MFA enforcement for members (Organization settings, Pro and above). A member without MFA then loses access to the organization.
3. Every member of the GitHub repository `ydafy/Selene-project` turns on GitHub two-factor authentication. A GitHub sign-in to Supabase relies on it.
4. Add only people who deploy or operate the database as organization members. Admin-web admins need no Supabase account: they sign in to the admin-web with their Selene account (#191 adds their second factor). Roles: Owner for people who manage billing and members, Developer for people who only deploy. Read-only roles need the Team plan.
5. Give the production organization at least two Owners, so losing one account does not lock Selene out of billing and settings (production checklist, https://supabase.com/docs/guides/security/production-checklist).

### Database and Data API settings

Set these in the production project's Dashboard before the first `supabase db push` (section 3). The Supabase documentation linked below was read on 2026-11-26.

- SSL enforcement: on (Database Settings > SSL Configuration > **Enforce SSL on incoming connections**). It applies to direct Postgres and pooler connections. The HTTP APIs always use TLS. Turning it on closes existing connections without SSL, so turn it on before anything connects. Use `sslmode=verify-full` for any direct connection (https://supabase.com/docs/guides/platform/ssl-enforcement).
- Network restrictions: off. They limit only direct Postgres and pooler connections, not the Data API, Auth, or Storage. The maintainer's IP address changes, and the CI deploy of #314 would run from changing runner addresses. Revisit if a database password leaks or deploys run from a fixed address (https://supabase.com/docs/guides/platform/network-restrictions).
- Data API exposed schemas: `public` only. `anon` and `authenticated` have no USAGE on `internal` (`supabase/AGENTS.md`, "Declarative schema"), and the Data API must not expose it either. No client uses GraphQL, so leave `graphql_public` and the `pg_graphql` extension off.
- **Automatically expose new tables**: off (the default for new projects since 2026-05-30). Every table gets explicit grants in its schema file (`supabase/schemas/public/default_privileges.sql` gives clients nothing by default), so a missing grant fails with `42501` instead of exposing a table by accident (https://supabase.com/changelog/45329-breaking-change-tables-not-exposed-to-data-and-graphql-api-automatically).
- Data API max rows: keep the default, 1000. A query that needs more rows must page through them.

### Moving an existing project to the new API keys

Supabase retires the legacy `anon` and `service_role` keys and the legacy JWT secret at the end of 2026. Move a project in this order; the development project finished every step on 2026-11-12 (#337):

1. Create a publishable key and a secret key (Settings > API Keys). Done.
2. Edge Functions on `SUPABASE_SECRET_KEYS`. Done (#398).
3. Cron jobs without Supabase keys. Done (#397, section 8).
4. `verify_jwt = false` for every function. Done (#399).
5. Set `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` and `VITE_SUPABASE_PUBLISHABLE_KEY` to the publishable key in the local `.env` files, the EAS environment variables, and the deployed admin-web's build env. The apps no longer read `EXPO_PUBLIC_SUPABASE_ANON_KEY` or `VITE_SUPABASE_ANON_KEY`, and fail at startup without the new name.
6. Rebuild and install the app, and redeploy the admin-web. An installed development build still carries the anon key and stops working once step 8 disables it.
7. In Settings > API Keys, check the "last used" time of the legacy keys: nothing should have used them since steps 5 and 6.
8. Disable the legacy API keys (Settings > API Keys). It is reversible: re-enable them if a client breaks.
9. JWT signing keys (Settings > JWT Keys): run "Migrate JWT secret", which imports the legacy secret and creates an ES256 standby key, then "Rotate keys".
10. Wait at least the access-token expiry plus 15 minutes (1 h 15 min with the default 1 h expiry), so no valid token is signed with the legacy secret.
11. Revoke the legacy JWT secret. It must come after step 8: revoking it while the legacy API keys are enabled breaks them (https://supabase.com/docs/guides/auth/signing-keys).

### Domain

Selene has no domain yet. Code uses the placeholder `selene.example` (`.example` is reserved by RFC 2606 and never resolves) from one constant: `SELENE_DOMAIN` in `packages/types/src/domain.ts` (`SELENE_WEB_URL` derives from it). The same file holds `SELENE_SUPPORT_EMAIL` (`soporte@<domain>`), `ACCOUNT_DELETION_PATH` (`/eliminar-cuenta`), `PRIVACY_PATH` (`/privacidad`), `TERMS_PATH` (`/terminos`) and the derived `ACCOUNT_DELETION_URL`, `PRIVACY_URL` and `TERMS_URL`. The mobile app's terms and privacy links (Settings > Legales and the register terms link) read `TERMS_URL` and `PRIVACY_URL` directly; no env var overrides them. Several modules need the domain; any new code that needs it imports that constant instead of writing a domain.

When the real domain is registered:

1. Change `SELENE_DOMAIN` in `packages/types/src/domain.ts` and update its test.
2. Settings outside code, which do not read the constant: custom SMTP sender and DNS records (section 10), Auth Site URL and redirect URLs (section 10), and any public page URL registered in the app stores (Google Play account deletion).
3. Set the real Selene URL in the Edge Function secret `SELENE_CONNECT_BUSINESS_URL` before go-live (section 6).

## 2. Extensions

`pg_cron`, `pg_net`, `pgcrypto`, `uuid-ossp`, `supabase_vault`, `wrappers`, `pg_stat_statements`, `hypopg`, `index_advisor`.

Never store secrets in schema objects (trigger arguments, foreign server options, function bodies). They appear in every schema dump. Read them from Vault at runtime.

Install `pg_net` in the `extensions` schema, not `public` (security advisor `extension_in_public`).

## 3. Database

1. Link the new project. Before the first deploy, create the Vault secrets (section 5) and set the Edge Function secrets (section 6). Then run the first deploy through the production deploy workflow ("Staging and production"). It runs `supabase db push --remote`, which applies the baseline and every later migration in version order, records them in the remote migration history, and creates the cron jobs (section 8). Then it deploys the functions (section 7). Until the function step finishes, the HTTP cron jobs call functions that do not exist yet and fail. The window lasts as long as the function step, which the run shows. A new project has no users, so accept that window. After the run, check that the next runs of each job answer 2xx (section 8, "HTTP job results").
2. Run `get_advisors` (security and performance) and resolve new findings.
3. Run the schema drift check (`supabase/AGENTS.md`, "Schema drift check"). The types need no step: `bun run db:types` generates them from the local database, and CI checks them against the migrations.

## 4. Storage buckets

| Bucket         | Public | Size limit | Allowed types                                    | Object paths                                                            |
| -------------- | ------ | ---------- | ------------------------------------------------ | ----------------------------------------------------------------------- |
| `Avatars`      | yes    | 2 MiB      | JPEG, PNG, WebP, HEIC, HEIF                      | `<user_id>/avatar.<ext>`                                                |
| `products`     | yes    | 10 MiB     | JPEG, PNG, WebP, HEIC, HEIF                      | `<seller_id>/<file>`                                                    |
| `evidence`     | no     | 50 MiB     | JPEG, PNG, WebP, HEIC, HEIF, MP4, QuickTime, M4V | `disputes`, `returns` or `shipments` `/<order_id>/<uploader_id>/<file>` |
| `verification` | no     | 10 MiB     | JPEG, PNG, WebP, HEIC, HEIF                      | `<product_id>/<proof>_<timestamp>.<ext>`                                |

Bucket settings and policies on `storage.objects` come from migrations: `supabase/migrations/20261109020901_storage_bucket_access.sql` sets the limits of `Avatars`, `products` and `evidence`, and `supabase/migrations/20261116015453_verification_bucket_limits.sql` those of `verification`. `supabase/tests/database/storage_access.test.sql` pins every bucket.

## 5. Vault secrets

The cron jobs in `supabase/schemas/_cluster/misc.sql` read these names on every run, so create all of them before `supabase db push` creates the jobs (section 8). A job whose secret is missing fails or gets 401 on every run. Create each one in the SQL Editor with `select vault.create_secret('<value>', '<name>');`. Values differ per project; never copy them from another environment.

| Name                                       | Value                                                                                          |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------- |
| `project_url`                              | The project URL, `https://<project-ref>.supabase.co`, with no trailing slash                   |
| `account_closure_cleanup_cron_secret`      | Same value as the `CRON_SECRET` function secret                                                |
| `auto_cancel_orders_cron_secret`           | Same value as `CRON_SECRET` (sent by `auto-cancel-orders-job` and `auto-cancel-preparing-job`) |
| `complete_delivered_shipments_cron_secret` | Same value as `CRON_SECRET`                                                                    |
| `cron_watchdog_cron_secret`                | Same value as `CRON_SECRET`                                                                    |
| `dispatch_push_cron_secret`                | Same value as `CRON_SECRET`                                                                    |
| `purge_old_evidence_cron_secret`           | Same value as `CRON_SECRET`                                                                    |
| `resume_pending_payouts_cron_secret`       | Same value as `CRON_SECRET`                                                                    |
| `checkout_recovery_worker_cron_secret`     | Same value as `CRON_SECRET`                                                                    |
| `reconcile_stripe_fees_cron_secret`        | Same value as `CRON_SECRET`                                                                    |
| `track_shipments_cron_secret`              | Same value as the `TRACK_SHIPMENTS_CRON_SECRET` function secret                                |

The development project's service-role JWT was once stored in `cron.job` (the retired `track-shipments-every-6-hours` job sent it), where anyone with database owner access could read it. It was replaced, not revoked. Revoking it is part of moving to Supabase's per-key API keys before go-live (section 1, step 4). No cron job sends a Supabase API key or JWT, so Vault holds no anon or service-role value.

## 6. Edge Function secrets

`CRON_SECRET`, `STRIPE_SECRET_KEY`, `STRIPE_PUBLISHABLE_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_CONNECT_WEBHOOK_SECRET`, `ENVIA_MODE`, `ENVIA_API_KEY_PROD`, `ENVIA_API_URL_PROD`, `ENVIA_WEBHOOK_SECRET_PROD`, `ENVIA_API_KEY_SANDBOX`, `ENVIA_API_URL_SANDBOX`, `ENVIA_WEBHOOK_SECRET_SANDBOX`, `SENTRY_DSN` (required; without it Sentry reporting and the `cron-watchdog` monitor are silently off; only deployed projects set it, `docs/observability.md`; set it in the order of section 12 step 6, so no production event arrives before the rules that page it), `SENTRY_ENVIRONMENT` (required with `SENTRY_DSN`: `production` here, `staging` on staging. With a missing or other value the functions log one error and do not report), `SENTRY_CRON_MONITOR` (`on` opens the `cron-watchdog` Cron Monitor; any other value, or none, leaves it closed. Staging sets `on` until go-live. At go-live set it here and remove it from staging, in the order of section 12 step 6). `TRACK_SHIPMENTS_CRON_SECRET` and `TRACK_SHIPMENTS_POLLING_ENABLED` (`true` turns Envia polling on; see "8. Cron jobs"). `EXPO_ACCESS_TOKEN` (required by `dispatch-push`; see "7. Edge Functions").

`ADMIN_WEB_ORIGINS` (required by the functions the admin-web calls): the comma-separated exact origins of the deployed admin-web, with scheme and no trailing slash or path (`https://<admin-web host>`). Without it those functions send no CORS headers and every admin-web screen that calls them fails in the browser. Set it before deploying a function that uses `serveAdminWeb` (`supabase/functions/AGENTS.md`, "CORS"), and never add `localhost` origins in production.

`SUPABASE_URL` and `SUPABASE_SECRET_KEYS` are injected by Supabase. The functions build their privileged client with the `default` secret key from `SUPABASE_SECRET_KEYS` and never read the legacy `SUPABASE_SERVICE_ROLE_KEY` or `SUPABASE_ANON_KEY`. Supabase injects `SUPABASE_SECRET_KEYS` only once the project has publishable and secret keys, so create them (step 1.4) before deploying the functions; without them every function that needs the database answers 500.

`SELENE_CONNECT_BUSINESS_URL` (required by `create-connect-account`): Selene's public HTTPS URL, sent to Stripe as the business URL of every new seller account. Set the real Selene URL before go-live. Stripe rejects placeholder URLs such as `example.com` or `selene.example`, so the sandbox also needs a real-looking HTTPS URL. Without it, or with a URL that is not HTTPS, the function answers 500 `MISSING_SERVER_CONFIG` and creates nothing.

Production uses live Stripe keys and `ENVIA_MODE` set to production.

## 7. Edge Functions

Functions deploy only from `main`, through the deploy workflow ("Staging and production"), never from a worktree or an unmerged branch: the deployed code must match the repository. Each run deploys every function with `supabase functions deploy --use-api --yes`. The deployed set must be exactly the directories in `supabase/functions/`, except `supabase/functions/_shared/` and `supabase/functions/__tests__/`. Every function is deployed with `verify_jwt = false` from `supabase/config.toml` and authenticates its caller in code (#399); the CLI applies the flags. The workflow never passes `--prune`, so remove a retired function with `supabase functions delete <name>`, as the notes below say. Its drift check (`scripts/ci/staging-drift.ts`) fails the run when the deployed set differs from the repository (`supabase/functions/AGENTS.md`, "Deploy and drift check").

The notes below say which migration a function needs first. The workflow pushes every pending migration before it deploys the functions, so a merge keeps that order by itself. The opposite order does not happen by itself: when a migration creates a cron job that calls a new function, merge the function in one pull request and the cron job in a later one. In the same pull request, the job would call a missing function until the deploy step finishes.

`create-payment-intent` was retired (replaced by `create-connect-payment`; it no longer exists in the repository). Its deployed copy was deleted from the development project on 2026-10-25, so a project still listing it is out of date: remove it with `supabase functions delete create-payment-intent`.

`track-returns` and `return-delivery-timeout` were removed from the repository: no cron job or client called them, and the `return-delivery-timeout` cron job runs `fn_cron_return_delivery_timeout()` directly. Return tracking is rebuilt in #266. A project still listing either function is out of date: remove them with `supabase functions delete track-returns` and `supabase functions delete return-delivery-timeout`.

`resolve-shipment-refund` is called by admins with their own session: it verifies the session with `auth.getUser` and checks `profiles_private.role = 'admin'` itself. It needs no new secret. Apply `supabase/migrations/20261022013846_shipment_cancellation_refund_resolution.sql` (new resolution columns, service-only `fn_resolve_shipment_cancellation_refund`, `fn_cancel_shipment` accepting an admin-resolved refund) before deploying it.

`list-shipment-refund-problems` is the admin read of unresolved refund problems (GET, returns `{ problems }`). Like `resolve-shipment-refund` it verifies the session and checks `profiles_private.role = 'admin'` itself. It needs no new secret. Apply `supabase/migrations/20261022223302_shipment_refund_problems.sql` (service-only `fn_list_shipment_refund_problems`) before deploying it.

`delete-account` closes an account in one SQL transaction (`fn_close_account`) and then removes the Stripe customer, the Stripe Connect account and Storage files. `account-closure-cleanup` is its cron retry for closures whose cleanup failed or never ran: it runs without a user session, is authenticated by the `x-cron-secret` header against `CRON_SECRET`, and keeps `verify_jwt = false` (declared in `supabase/config.toml`). Apply `supabase/migrations/20261023043220_account_closure.sql` and then `supabase/migrations/20261023052842_account_closure_cleanup.sql` (service-only `fn_claim_account_closures` and `fn_record_closure_attempt`), then deploy both functions. The retry stops after 24 attempts per closure and lists those closures in its response and in an `ERROR` log (`Account closure cleanup gave up`, with the user ids) on every run; an admin reads `internal.account_closures.last_error` (SQL editor; the table is not exposed through the Data API) for those users and finishes the failed step by hand. Apply `supabase/migrations/20261023043220_account_closure.sql` before shipping a mobile build from this change: the app selects `profiles.deleted_at` in its order and review queries, which fail on a database without that column.

`dispatch-push` delivers queued push notifications through the Expo Push API every minute: it claims up to 5 batches of 100 rows from `push_deliveries`, sends each batch right after its claim, records the tickets, checks receipts 15 minutes after sending (a `DeviceNotRegistered` receipt disables the token) and deletes finished rows older than 30 days. It is authenticated by the `x-cron-secret` header against `CRON_SECRET` and keeps `verify_jwt = false` (declared in `supabase/config.toml`). It needs the function secret `EXPO_ACCESS_TOKEN`; without it every run answers 500 `MISSING_SERVER_CONFIG` and claims nothing. Create an access token on expo.dev (https://expo.dev/settings/access-tokens) with the account that owns the project, set it with `supabase secrets set EXPO_ACCESS_TOKEN=<value>`, then turn on "Enhanced Security for Push Notifications" on the same Access tokens page of the account settings (not the project settings), so Expo rejects a push request without the token with `UNAUTHORIZED`. Give the production project its own token: the development token sits in `supabase/functions/.env` of every worktree, and revoking it after a leak must not stop production pushes. Do these steps in this order before the `supabase db push` that creates `dispatch-push-every-minute` (section 8): set `EXPO_ACCESS_TOKEN`, create the Vault secret `dispatch_push_cron_secret` (section 5), and deploy `dispatch-push`. The function's tables come from `supabase/migrations/20261030014104_push_outbox.sql` and `supabase/migrations/20261030025554_push_receipts_and_purge.sql`. Nothing calls the function before its cron job exists, so deploying it before the push that applies them is safe. Expo credential errors (`InvalidCredentials`, `MismatchSenderId`, `UNAUTHORIZED`) are reported to Sentry.

`list-shipment-operation-reviews` and `resolve-shipment-operation-review` serve the admin "Envios" section: the first lists preparing-timeout cancellations waiting for a carrier review (GET or POST, returns `{ reviews }`), the second records the admin decision (`refund_approved` or `closed_no_refund` with a required note, POST). Like the refund pair they verify the session and check `profiles_private.role = 'admin'` themselves, and they need no new secret. Apply `supabase/migrations/20261024020649_shipment_cancellation_carrier_review.sql` (service-only `fn_list_shipment_cancellation_reviews` and `fn_resolve_shipment_cancellation_review`) before deploying them. The decision moves no money: an approved refund starts on the next `auto-cancel-preparing` run.

`list-shipment-late-carrier-activity` and `acknowledge-shipment-late-carrier-activity` serve the second bucket of the admin "Envios" section: the first lists carrier activity recorded after a cancellation refund started (GET or POST, returns `{ late_carrier_activity }`), the second marks one case reviewed (POST, required note, idempotent). Like the review pair they verify the session and check `profiles_private.role = 'admin'` themselves, and they need no new secret. Apply the B5 migrations in this order before deploying them: `supabase/migrations/20261027020000_shipment_cancellation_summary.sql` (participant read `fn_get_shipment_cancellation_summary`), `supabase/migrations/20261027030000_drop_fn_cancel_order.sql`, `supabase/migrations/20261027040000_shipment_tracking_during_cancellation.sql` (tracking and delivery confirmation do not advance a shipment whose cancellation refund has started; the cancellation completes and the carrier activity is listed for an admin) and `supabase/migrations/20261027050000_shipment_late_carrier_activity_acknowledge.sql` (service-only acknowledge function). Then deploy `confirm-shipment-delivery` and `complete-delivered-shipments`, which answer or skip with `SHIPMENT_CANCELLATION_OPERATION_ACTIVE` for such a shipment. Acknowledging moves no money.

`list-shipment-label-reconciliations` and `resolve-shipment-label-reconciliation` serve the third bucket of the admin "Envios" section, for paid shipments whose label outcome is unproven (the answer to the label request was lost, or an attempt expired): the first lists them (GET or POST, returns `{ label_reconciliations }`), the second records the admin's decision after checking the Envia panel (POST, required note): `label_found` with tracking number, label URL, Envia shipment id and cost in integer cents, which continues the shipment as generated, or `no_label`, which releases it to `unclaimed` so the seller can generate again, a cancellation can claim it and `auto-cancel-orders` can refund it after the deadline. A shipment that is no longer stuck answers 409 `ALREADY_RESOLVED` and nothing changes. Like the others they verify the session and check `profiles_private.role = 'admin'` themselves, and they need no new secret. Apply `supabase/migrations/20261028234144_shipment_label_reconciliation.sql` (the migration from the B6.1a PR) before deploying them; the functions call `fn_list_shipment_label_reconciliations` and `fn_resolve_shipment_label_reconciliation`, and `resolve` needs the print format and size in `system_settings` (`LABEL_SETTINGS_MISSING` otherwise). Resolving moves no money and calls neither Stripe nor Envia.

`get-admin-attention-counts` is the admin read behind the admin-web home inbox (#867, GET or POST, returns `{ queues }`: a count and the oldest timestamp per queue, never amounts). Like the others it verifies the session and requires an active admin itself (`profiles_private.role = 'admin'` and an active `status`). It reads the service-only `fn_list_shipment_*` functions and `fn_get_admin_payout_queue` with the secret key, and `admin_product_queue_view` and `admin_disputes_monitor_view` with the caller's session through the injected `SUPABASE_PUBLISHABLE_KEYS`; it needs no migration and no new secret. After the deploy, check on staging that the runtime injects `SUPABASE_PUBLISHABLE_KEYS`: without it the `verify` and `disputes` queues answer `SOURCE_FAILED`. A source that fails answers its queue with `SOURCE_FAILED` (or `SOURCE_TIMEOUT` past 10 s) and is reported to Sentry (`supabase/functions/get-admin-attention-counts/README.md`).

`create-connect-account` creates each seller's connected account with Stripe Accounts v2: the `recipient` configuration with the Express dashboard, Selene as fee and loss collector, and no `card_payments`. A new account is created as an `individual` with `SELENE_CONNECT_BUSINESS_URL` and a product description (#550), so the hosted form does not ask the seller for a business type or website; existing accounts keep what they have. It mints the onboarding link with a v2 Account Link. On every call it sets manual payouts with `POST /v1/balance_settings` before it mints the link. If that call fails, the function answers 500 `MANUAL_PAYOUTS_FAILED`, and the next call repairs the same account. Onboarding is `complete` when payouts are enabled and the `transfers` capability is active; `charges_enabled` is not required. That rule lives in `supabase/functions/_shared/stripe/connect-status.ts`, so deploy `create-connect-account`, `refresh-connect-account-status` and `create-connect-payment` with this change. Apply `supabase/migrations/20261113054019_connect_account_payout_schedule_gate.sql` and deploy `stripe-webhooks` right after it, as one step. The migration adds the required `p_payout_schedule_interval` to `fn_commit_connect_account_refresh`. Between the two, every account refresh fails and stays pending, payouts to that account stay blocked, and Stripe retries the event. Afterwards an account whose payout schedule is not `manual` blocks payouts with `payouts_schedule_not_manual`.

`refund-overdue-payout` lets an admin refund the buyer of an overdue held payout when Stripe rejected the seller's account (#549, POST `{ shipment_id }`; the server computes the amount). Like the refund pair it verifies the session and checks `profiles_private.role` and `status` itself; it uses the existing `STRIPE_SECRET_KEY` and needs no new secret, cron or webhook (it relies on the `refund.updated` and `refund.failed` events `stripe-webhooks` already receives). Apply `supabase/migrations/20261115234100_payout_overdue_hold_notes.sql`, `supabase/migrations/20261115234200_overdue_payout_refund.sql` and `supabase/migrations/20261115234300_overdue_refund_manual_resolution.sql` in that order before deploying it: they add the overdue flag, the claim and completion RPCs, the `admin_overdue_payout` source the refund webhook completes, and the manual resolution of a failed refund. Contract: `supabase/functions/refund-overdue-payout/README.md`.

Deploy the seven functions that now answer `AUTH_REQUIRED` for a token that is not a signed-in user (`cancel-order`, `create-dispute`, `create-return-intent`, `generate-return-label`, `generate-shipping-label`, `resolve-dispute`, `resolve-dispute-refund`) together with the app release. The app accepts the old and the new text, so the order does not break either side.

`dynamic-api` (display name `get-shipping-quote-seller`) has no source in this repository and no caller (0 calls in 24 hours on 2026-11-10). A project still listing it is out of date: remove it with `supabase functions delete dynamic-api`.

## 8. Cron jobs

The pg_cron jobs are code. `supabase/schemas/_cluster/misc.sql` declares every job as a `cron.schedule_in_database(...)` call, and `supabase db schema declarative generate` writes that file. `supabase db push` (section 3) creates each job, or updates it by name if it already exists. Never schedule, change, or unschedule a job by hand in the SQL Editor. The repository would then no longer describe the project.

Before the push that creates the jobs:

1. Create the Vault secrets of section 5. Every HTTP job reads its URL and credentials from Vault by name on each run.
2. Set the Edge Function secrets of section 6.
3. Deploy the functions (section 7).

To change a job, edit its call in `supabase/schemas/_cluster/misc.sql` and run `supabase db schema declarative sync`, as `supabase/AGENTS.md`, "Declarative schema", describes. `bun test scripts/guards/` runs `scripts/guards/cron-jobs.ts`. It fails when a job calls a function that has no directory in `supabase/functions/`, uses a schedule `cron-watchdog` cannot monitor, or repeats a name. `supabase/tests/database/cron_jobs.test.sql` fails when a job holds a literal secret instead of a Vault read, or sends a Supabase API key or JWT.

The schema file does not say these facts:

- Schedules. `cron-watchdog` supports only `*/N`, `M * * * *`, `M */N * * *`, and `M H * * *`, and reports any other shape as unsupported. A job that runs every minute is written `*/1 * * * *`, because `* * * * *` would be reported.
- Timeouts. `auto-cancel-preparing-job`, `cron-watchdog-every-15-minutes`, `dispatch-push-every-minute`, and `purge-old-evidence` set `timeout_milliseconds` because their functions can run longer than the `pg_net` default of 5 seconds. Without it the real HTTP status never reaches `net._http_response` (the default cut the first `cron-watchdog` run). `auto-cancel-preparing` reads fresh tracking and cancels the label with Envia before each refund.
- HTTP job results. An HTTP job records `succeeded` in `cron.job_run_details` once `pg_net` queues the request, whatever the function answers. Each HTTP job also records its `pg_net` request id under its job name (`internal.fn_track_cron_request`, table `internal.cron_http_requests`, kept 1 day), so `fn_cron_health()` returns the HTTP outcome: `last_http_status` is the status code of the newest response, and `last_http_failed_at`, `last_http_error` and `last_http_failed_request_id` describe the newest failed one (`HTTP <code>` for 4xx and 5xx, `timed out`, or the `pg_net` error message, such as a DNS or connection failure). `http_failures_unreported` counts the failed calls since the newest failure Sentry accepted. `pg_net` keeps responses for 6 hours (`pg_net.ttl`). `cron-watchdog` reports each failure as one `http-failed` message, which states how many failed calls it stands for. It checks the failure's age on every run: a failure that Sentry has not accepted is sent again on each run until it is 60 minutes old, and then dropped (`docs/observability.md`, "Report a lasting condition once"). Every function a job calls still needs `withSentry` to report its own errors with detail.
- `cron-watchdog`. It reads `fn_cron_health()` and reports failed, http-failed, overdue, or unsupported-schedule jobs to Sentry, one message per job with fingerprint `cron-unhealthy`, job name, and reason. An `http-failed` message carries the job name, `last_http_error` (with URLs removed), and the failure time. After the health report it also reports `internal.ops_failures` (failures a cron, trigger or RPC caught and continued past). `fn_ops_failures_sync` folds the rows of one source, code and subject into one failure in `internal.ops_failure_watch` and deletes them. It returns up to 25 failures that are new, or whose last report is 24 hours old while rows keep coming (the rest wait for the next run). The watchdog reports each one to Sentry as one error event `ops failure: <source> <code>`, with `(<n> occurrences since the last report)` when it stands for more than one row. The event has tags `ops.source` and `ops.code`, extras `subject`, `failure_count`, `first_seen_at`, `last_seen_at` and the newest `context`, and fingerprint `ops-failure`, source and code. The fingerprint keeps a repeating failure in one Sentry issue; the report state keeps it to one event a day (#913). The watchdog records through `fn_ops_failures_mark_reported` only the failures whose events Sentry answered with a 2xx. Events go out 10 at a time, and each group waits up to 2 seconds for Sentry to answer; after a group with an unacknowledged event the run stops sending. A 429, a 5xx, an event the SDK dropped, or no answer leaves the failure unrecorded, so the next run reports it again. Reporting being off (no `SENTRY_DSN`, or a `SENTRY_ENVIRONMENT` other than `staging` or `production`) does the same. A sync or mark error is reported to Sentry and does not fail the health report. Sentry creates the `cron-watchdog` Cron Monitor on its first check-in (free plan: 1 monitor). The function checks in only when `SENTRY_CRON_MONITOR` is `on`. Before deploying a change to the function, run `bun scripts/verify/test-cron-health.ts` against the local stack (6 cases; every case rolls back).
- `track-shipments`. The two lanes (`track-shipments-preparing`, `track-shipments-shipped`) send `Authorization: Bearer <TRACK_SHIPMENTS_CRON_SECRET>`, with no JWT and no `x-cron-secret` (`verify_jwt = false`). Each lane has its own lease, so starting in the same minute is safe. Polling runs only when the function secret `TRACK_SHIPMENTS_POLLING_ENABLED` is `true`. Any other value answers `200 {"skipped": true, "reason": "disabled"}` without touching the database or Envia. Leave the flag unset at first, and check that the runs answer `200` with `"reason": "disabled"` (Edge Function logs for `track-shipments`). Then run `supabase secrets set TRACK_SHIPMENTS_POLLING_ENABLED=true`. The next runs report `processed` and `recorded` counts per lane. To roll back, unset the flag; the runs keep answering `disabled`.
- `auto-cancel-orders` and `auto-cancel-preparing`. Both reject a caller without the `x-cron-secret` header (401 `UNAUTHORIZED`, compared against `CRON_SECRET`); with `verify_jwt = false` the gateway checks no JWT. Both jobs send the Vault secret `auto_cancel_orders_cron_secret`. `auto-cancel-preparing-job` runs at minute 30, so it never overlaps `auto-cancel-orders-job`. On every run `auto-cancel-orders` first calls `fn_notify_label_deadline_reminders`, which reminds the seller of each paid shipment without a label that the run would cancel within 12 hours. On a database without `supabase/migrations/20261101040000_shipment_label_deadline_notification.sql` that call fails and the run logs `Label deadline reminders failed` as an `ERROR` every hour. The cancellations still run.
- `purge-cron-run-details`. pg_cron never trims `cron.job_run_details` (2026-10-26: 86,638 rows since February, about 2,000 more a day), so this job keeps 7 days. It deletes finished runs only. A run in progress has no `end_time`.
- `purge-webhook-deliveries` and `purge-webhook-dlq` (#450). These two jobs run hourly, at minute 40 and minute 50, and need no secret: each calls a SQL function as `postgres` (`internal.fn_purge_webhook_deliveries(5000)` and `internal.fn_purge_webhook_dlq(5000)`). Each run deletes at most 5000 rows, oldest first.
  - `internal.webhook_deliveries` keeps 90 days of `processed` and `failed` deliveries. A delivery still `received` (a handler that crashed) is never purged, so it stays visible. A purged delivery leaves its tracking event, with `webhook_delivery_id` set to NULL.
  - `public.webhook_dlq` keeps 90 days, resolved or not. This is longer than Stripe's 30-day window for reading a full event payload through the API.
- `purge-shipment-tracking-events` (#450). Runs daily at `20 4 * * *` and needs no secret: it calls `internal.fn_purge_shipment_tracking_events(10000)` as `postgres`. It deletes the tracking events of shipments whose `shipments.closed_at` is more than 5 years old (CFF art. 30), oldest closed first, at most 10000 per run. A shipment keeps every event while it has an event received in the last 5 years or a dispute that is not `resolved` or `rejected` (on the shipment, on the event, or on its order). The trigger `shipments_set_closed_at` sets `closed_at` when a shipment enters `completed`, `cancelled` or `refunded`. Shipments that closed before this job deployed have no `closed_at` and are never purged; this is safe only because it deploys before go-live (`odd/tasks/table-retention.md`, L16).
- Retention of every table. Each table in `public` and `internal` ends its `COMMENT ON TABLE` with `Retention: bounded`, `Retention: purged by <job or function>`, or `Retention: kept forever: <reason>`. `supabase/tests/database/table_retention.test.sql` fails when a table lacks the clause, or names a job or function that does not exist. Read a table's class with `select obj_description('public.<table>'::regclass, 'pg_class');`.
- `purge-old-evidence`. Runs daily at `0 9 * * *` (09:00 UTC, 03:00 in Mexico City) and calls the Edge Function `purge-old-evidence` with a 120-second timeout. The function deletes the evidence of an order (bucket `evidence`, section 4) 120 days after the order closed, through the Storage API, because Supabase blocks deleting `storage.objects` from SQL. An order closed when every shipment is `completed`, `cancelled` or `refunded`, at the latest `greatest(completed_at, updated_at)` of its shipments (a refund after completion keeps `completed_at` and moves `updated_at`, so the refund date counts); any dispute of the order that is not `resolved` or `rejected` holds its evidence. Each run lists up to 50 orders with `fn_list_evidence_purge_candidates`, removes their objects in pages of 100, then calls `fn_mark_evidence_purged`, which sets `orders.evidence_purged_at` only once no object of the order remains. An order that fails stays unmarked and is retried on the next run, and each distinct failure is reported to Sentry once per run with the first order id and a count. The evidence paths in `disputes` and `shipments` stay as history. A marked order refuses new uploads to `evidence` and moves of an object into its folder (policies `evidence_insert_order_participant` and `evidence_update_order_participant`, `supabase/migrations/20261116060334_evidence_writes_refuse_purged_orders.sql`), so no object appears after its purge. It answers `{orders, removed, marked, failed}`, is authenticated by the `x-cron-secret` header against `CRON_SECRET` and keeps `verify_jwt = false`; its job sends the Vault secret `purge_old_evidence_cron_secret` (section 5). The previous job of the same name deleted rows from `storage.objects` directly and failed every night; `supabase/migrations/20261110235701_cron_jobs.sql` unschedules it where it exists, and `supabase/migrations/20261116040003_purge_old_evidence_cron_job.sql` schedules the new one. Before that push, create `purge_old_evidence_cron_secret` (section 5) and deploy the function.

### Moving an existing project's cron jobs off API-key JWTs

The development project's cron jobs sent the anon JWT, or a service-role JWT for `checkout-recovery-worker` and `reconcile-stripe-fees`, until `supabase/migrations/20261111005002_cron_jobs_cron_secret_only.sql` (#397). Move a project that still has those jobs in this order:

1. Create the Vault secrets `checkout_recovery_worker_cron_secret` and `reconcile_stripe_fees_cron_secret`, each with the value of `CRON_SECRET` (section 5).
2. From `main`, deploy the five functions whose `verify_jwt` changed to `false`: `checkout-recovery-worker`, `reconcile-stripe-fees`, `complete-delivered-shipments`, `auto-cancel-orders`, and `auto-cancel-preparing` (this includes both workers).
3. Right after, run `supabase db push --remote`. Between steps 2 and 3 the two worker jobs are rejected with 401, for at most one 5-minute run each. Both workers lease their work and are retry-safe, and the other jobs already send `x-cron-secret`.
4. After the next runs, check that no job is rejected: `select status_code, count(*) from net._http_response where created > now() - interval '15 minutes' group by status_code;` shows no `401`. `cron.job_run_details` shows `succeeded` even for a 401 (see "HTTP job results").
5. Delete the old Vault secrets with `delete from vault.secrets where name in ('project_anon_jwt', 'checkout_recovery_worker_service_role_key', 'stripe_fee_worker_service_role_jwt', 'checkout_recovery_worker_url', 'stripe_fee_worker_project_url');` and unset the old function secrets with `supabase secrets unset CHECKOUT_RECOVERY_SERVICE_ROLE_JWT STRIPE_FEE_RECONCILIATION_WORKER_SECRET`.

## 9. External webhooks

- Stripe (live mode): platform and Connect endpoints → `stripe-webhooks`; copy each signing secret into `STRIPE_WEBHOOK_SECRET` and `STRIPE_CONNECT_WEBHOOK_SECRET`. Each endpoint has its own secret, unlike the single local `stripe listen` secret. Create one platform endpoint and one Connect endpoint, each with `api_version` equal to `STRIPE_API_VERSION` (`supabase/functions/_shared/stripe/api-version.ts`), because snapshot event payloads follow the endpoint version, not the SDK. The Dashboard offers only the latest version, so create them with the Stripe CLI: `stripe webhook_endpoints create -d api_version=<STRIPE_API_VERSION> -d url=<stripe-webhooks URL> -d "enabled_events[]=<event>" ...`, adding `-d connect=true` for the Connect endpoint. Subscribe each endpoint to the events listed below. When `STRIPE_API_VERSION` moves, recreate the endpoints (`docs/dependencies.md`, "Keep the Stripe SDK and API version together").
  - Platform events: `payment_intent.succeeded`, `payment_intent.payment_failed`, `payment_intent.canceled`, `refund.updated`, `refund.failed`.
  - The refund events complete a shipment cancellation whose refund settles asynchronously, and flag a refund that failed (buyer notification plus a Sentry CRITICAL). Subscribe the platform endpoint to both, and apply `supabase/migrations/20261022005940_shipment_cancellation_refund_events.sql` (new service-only `fn_apply_shipment_cancellation_refund_event`, new `shipment.refund_failed` notification kind) before deploying `stripe-webhooks`.
  - Connect events: `account.updated`, `account.external_account.created`, `account.external_account.updated`, `account.external_account.deleted`, `payout.created`, `payout.updated`, `payout.paid`, `payout.failed`, `payout.canceled`.
  - Seller accounts created with Accounts v2 still emit the v1 `account.updated` event, so the Connect endpoint needs no new event type for them.
  - `scripts/dev/stripe-listen.test.ts` checks this list against `STRIPE_WEBHOOK_EVENTS` in `scripts/dev/stripe-listen.ts`.
- Stripe Account Links return/refresh URLs → `connect-onboarding-return`.
- Stripe payment methods: the checkout and return-shipping PaymentIntents send `allowed_payment_method_types: ['card']` (#567), so the Dashboard configuration cannot add OXXO or bank transfers to them; Apple Pay and Google Pay are card payments and Link is not offered. OXXO payments cannot be refunded through Stripe and Mexico bank transfers refund asynchronously, so every refund path assumes a card, and the admin refund of an overdue held payout (#549) refuses any charge that is not `card`. Adding a method is a code change that must first teach every refund path to handle it. In the go-live pass, check on an iOS and an Android device that the checkout still shows Apple Pay and Google Pay.
- Envia tracking webhook → `envia-webhook`; secret into `ENVIA_WEBHOOK_SECRET_PROD`.

## 10. Auth (Dashboard)

- Deployed Auth settings (project `acoiclkeymgtlwcxilun`, recorded 2026-10-22, updated 2026-10-23 after auth block 4). `supabase/config.toml` mirrors them for the local stack, except "Require current password when updating", which has no config key:
  - Email provider on; confirm email on; secure email change on; secure password change off; require current password when updating on (the app sends `current_password`, commit 3c4a941; recovery sessions are exempt, so forgot-password keeps working).
  - Google provider: "Skip nonce check" off. Revisit when iOS ships: the current native library may need it there.
  - Minimum password length 8; no password composition requirements; leaked password protection off (Pro plan only).
  - Email OTP length 6; email OTP expiry 900 s; minimum interval per user 60 s.
  - Rate limits: emails 2 per hour (built-in mailer), SMS 30, token refreshes 150, token verifications 30, anonymous users 30, sign-ups and sign-ins 30, Web3 30.
  - Provider linking: Supabase automatic linking by verified email (a Google sign-in whose verified email matches an existing user links to that user); manual linking (`linkIdentity`) disabled and unused.
- Pending Auth items:
  - Enable leaked password protection once the project is on the Pro plan.
  - Sessions and tokens, decided 2026-11-26 (#313). Every value is the Supabase default (https://supabase.com/docs/guides/auth/sessions): JWT expiry 3600 s, refresh token rotation on, reuse interval 10 s, and reuse detection on. Leave **Time-box user sessions**, **Inactivity timeout**, and **Single session per user** off (Pro). Mobile users expect to stay signed in, and these settings apply to every user, not only to admins. Admin accounts get their second factor from #191. A shorter JWT expiry adds token refreshes against the `token_refresh` rate limit of 150 and gains little.
  - Phone provider and SMS: off, with no test phone numbers. Selene signs in by email and Google only.
  - Enable CAPTCHA (hCaptcha) before launch, in this order, because turning it on first rejects every sign-up and sign-in: (1) set `EXPO_PUBLIC_HCAPTCHA_SITE_KEY` (the real hCaptcha site key, never the test key) in the EAS/production env, and the same site key as `VITE_HCAPTCHA_SITE_KEY` in the admin-web build env (Vite inlines it at build time; empty means no widget and no token); (2) ship the mobile build (new native dependencies `react-native-webview` and `@hcaptcha/react-native-hcaptcha`); (3) deploy the admin-web build with `VITE_HCAPTCHA_SITE_KEY` set (login sends `captchaToken`); (4) then enable CAPTCHA in the Dashboard (Authentication > Attack Protection: provider hCaptcha, the hCaptcha secret). Token senders: mobile `signUp`, `signInWithPassword`, `resend` (verify code), `resetPasswordForEmail` (forgot password and reset resend), the delete-account re-sign-in, and the admin-web login. Exempt on the server: Google `signInWithIdToken`, `verifyOtp`, session refresh and `updateUser`. A switch to Turnstile replaces only the provider component (mobile `apps/frontend/src/features/auth/components/captcha-provider.tsx`, admin-web `apps/admin-web/src/features/auth/hooks/use-captcha.tsx`), the site keys and the Dashboard secret.
- URLs, provider and templates (recorded 2026-10-26 from the Dashboard, auth T6a):
  - Site URL: `http://localhost:5173` (the local admin-web). Production: the public web URL (`SELENE_WEB_URL`, section 1 "Domain").
  - Redirect URLs: `selene://`, `selene://auth-verified`, `http://localhost:5173/**`, `selene://profile/settings`. The app needs `selene://profile/settings` (email-change confirmation, `EMAIL_REDIRECT_URL`); `selene://auth-verified` is not used by any code and can be removed. Production: replace `http://localhost:5173/**` with the deployed admin-web URL.
  - Google: one Client ID (`332992495631-gnackhq8269n8v4k7e12sefsfs0cj5ep.apps.googleusercontent.com`, the web client the app sends as `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID`); "Skip nonce check" off. Add the iOS client ID when iOS ships.
  - Email templates: "Confirm signup" and "Reset password" send the 6-digit `{{ .Token }}` (the app asks for the code); "Change email address" sends `{{ .ConfirmationURL }}` (the app confirms by link through `selene://profile/settings`); "Reauthentication" uses `{{ .Token }}` but the app never calls it (password changes send `current_password`). The branded Spanish versions live in `supabase/templates/` (`confirmation.html`, `recovery.html`, `email_change.html`, `reauthentication.html`); the Dashboard still holds the unstyled defaults until they are pasted. With custom SMTP configured, paste each file into Authentication > Emails > Templates with its subject (the `subject` in the commented `[auth.email.template.*]` blocks of `supabase/config.toml`), then send one test mail per template and check the code or link renders. Do not use `supabase config push` against the remote. Locally the experimental stack cannot serve them (see the comment in `supabase/config.toml`).
- Public pages (admin-web, no sign-in; routes outside `ProtectedRoute`): `/eliminar-cuenta`, `/privacidad` and `/terminos`. They ship with the admin-web deployment (issue #49). Once deployed:
  - Google Play account-deletion URL (Play Console, Data safety): `ACCOUNT_DELETION_URL`.
  - Mobile env: `EXPO_PUBLIC_SUPPORT_EMAIL` = `SELENE_SUPPORT_EMAIL` (`apps/frontend/.env.example`). The terms and privacy links need no env var.
  - Mobile env: set `EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY` to the live `pk_live_...` key in the production EAS env. Google Pay in the add-card sheet runs in production only with a live key (`apps/frontend/src/features/checkout/logic/stripe-mode.ts`). Any other key keeps it in test mode.
  - Go-live blocker (maintainer): `/privacidad` and `/terminos` are only summaries of decided rules (data handling; marketplace, Seguro Selene, payouts, refunds and disputes, suspension and ban). The full privacy notice (legal text, company identity, ARCO procedure) and the full terms need legal review and must not be presented as complete until they exist; the register checkbox already links to `/terminos`. The support mailbox must exist and receive mail before the Play submission.
- Custom SMTP is required before the first real user. The built-in Supabase mailer only delivers to members of the project's organization (other addresses fail with "Email address not authorized"), has a low hourly limit and no delivery guarantee, so signup codes would never reach real users. Configure Resend (or another SMTP provider) under Authentication > Emails > SMTP Settings: verify the sending domain with SPF and DKIM (and DMARC), use a dedicated From address such as `no-reply@<auth domain>`, and disable link tracking. No app code changes are needed.
- After enabling custom SMTP, raise "Rate limit for sending emails" under Authentication > Rate Limits (it starts at 30 per hour) to the expected signup volume.
- Auth switch-on order. Run it once at go-live, top to bottom; the bullets above hold the details. Each step names its check. The Supabase MCP is read-only and cannot read Dashboard Auth settings, so a step without an MCP check ends with a Dashboard readback recorded in "Production Auth settings" (step 10) with its date.
  1. Domain: change `SELENE_DOMAIN` (section 1, "Domain") and its test, then build the app and admin-web from that commit. Check: `bun test packages/types`; the app's Settings > Legales opens `TERMS_URL` and `PRIVACY_URL` on the real domain.
  2. Sending domain: verify it in Resend with SPF, DKIM and DMARC. Check: Resend shows the domain as verified; `nslookup -type=TXT <domain>` returns the SPF and DMARC records.
  3. Custom SMTP: Authentication > Emails > SMTP Settings, From `no-reply@<domain>`, link tracking off. Check: sign up with an address outside the Supabase organization; the code arrives, and the auth logs (Supabase MCP `query_logs`) show the `/signup` request with no "Email address not authorized" error.
  4. Email templates: paste each file from `supabase/templates/` with its subject. Check: one test mail per template (sign-up code, reset code, email-change link from the app); the code or link renders.
  5. Email rate limit: raise it to the expected volume. Check: Dashboard readback; mirror the value in `supabase/config.toml` `[auth.rate_limit] email_sent`.
  6. Site URL and redirect URLs: Site URL = `SELENE_WEB_URL`; keep `selene://` and `selene://profile/settings`, add the deployed admin-web URL, remove `http://localhost:5173/**` and `selene://auth-verified` (#49). Check: an email change confirmed from the link lands in the app's Settings; Dashboard readback.
  7. CAPTCHA, in the four-step order of "Enable CAPTCHA" above (site keys in both builds, ship both, then the Dashboard switch with the hCaptcha secret). Check: after the switch, the auth logs show `/signup` and `/token?grant_type=password` answering 200 from the new builds and no `captcha_failed` burst; mirror it in `supabase/config.toml` `[auth.captcha]`. The local stack already runs CAPTCHA with hCaptcha's public test secret, and Bruno sends the test token (`captchaToken` in `bruno/environments/local.bru`); the Dashboard keeps the real secret.
  8. Leaked password protection (Pro plan): Authentication > Attack Protection. Check: Supabase MCP `get_advisors` (security) no longer reports `auth_leaked_password_protection`.
  9. Sessions and tokens: check that the values in "Pending Auth items" are set, and that the phone provider is off. Check: Dashboard readback.
  10. Close: Supabase MCP `get_advisors` (security) shows no Auth finding. Record the production project ref, its Auth values, and the date in a new "Production Auth settings" list next to "Deployed Auth settings". Keep "Deployed Auth settings" as the staging inventory.

## 11. Mobile app signing

- Android: the keystore committed before 2026-10-20 (`apps/frontend/credentials/android/keystore.jks`) is public in Git history and must never sign a build. Let EAS generate and hold the upload keystore (`bunx eas-cli credentials` in `apps/frontend`, Android, build credentials), and enroll in Play App Signing on the first upload.
- Google Sign-In: register the SHA-1 of the EAS keystore (and of the Play App Signing key once it exists) on the Android OAuth client used by `@react-native-google-signin/google-signin` in `apps/frontend/app.json`.
- Signing files stay out of the repository: `apps/frontend/credentials.json` and `apps/frontend/credentials/` are gitignored.

### Push credentials

- Android push goes through Firebase Cloud Messaging. The Firebase project is the Google Cloud project that holds the Google Sign-In OAuth clients, with the Android app `com.selene.marketplace`.
- FCM V1 key: in Firebase, Project settings > Service accounts > Generate new private key; upload the JSON on expo.dev (project `selene` > Credentials > Android > `com.selene.marketplace` > FCM V1 service account key), then delete the downloaded file. Expo uses it to send to FCM; it never goes in the repository or in Supabase.
- `apps/frontend/google-services.json` stays out of the repository (gitignored). EAS provides it as the file variable `GOOGLE_SERVICES_JSON`, which `apps/frontend/app.config.ts` reads: `bunx eas-cli env:set --name GOOGLE_SERVICES_JSON --type file --visibility sensitive --value ./google-services.json --environment development --environment preview --environment production`, run in `apps/frontend`. Local builds read `apps/frontend/google-services.json`. Without the file the Android prebuild fails, so a local `expo run:android` needs a copy of it in `apps/frontend/`; `bun run worktree:env` copies only the `.env` files, so a new worktree does not get it.
- iOS needs the Apple Developer Program. Register the device and run `bunx eas-cli build --profile development --platform ios`, accepting the push key prompt. The first iOS build also moves Stripe to Swift Package Manager (the Stripe plugin in `apps/frontend/app.json` sets `"disableSPM": true` until then) and checks the other iOS-only items in #217.
- Check: a push sent by `dispatch-push` reaches a production build, and its ticket and receipt in `push_deliveries` are `ok`.

### Crash reporting (Sentry)

The app reports crashes and render errors to Sentry only from `preview` (environment `staging`) and `production` builds (`docs/observability.md`, "Only deployed projects report, each under its own environment"). `apps/frontend/eas.json` sets `EXPO_PUBLIC_SENTRY_ENVIRONMENT` per profile; the rest lives in the EAS environments, run in `apps/frontend`:

- Staging: create the Sentry project `selene-mobile` (platform React Native, organization `selene-ze`). Set its DSN as `EXPO_PUBLIC_SENTRY_DSN` in the EAS `preview` environment (`bunx eas-cli@27 env:set --name EXPO_PUBLIC_SENTRY_DSN --visibility plaintext --environment preview`; a DSN is public; `@27` until #860 moves the `cli.version` range). EAS builds never read the local `.env`, so the `preview` environment also needs every `EXPO_PUBLIC_*` value the app reads, with `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` from staging; without them the app closes at launch. Create a Sentry organization auth token with the release scope and set it as `SENTRY_AUTH_TOKEN` (`--visibility sensitive`) in the `preview` and `production` environments; the `@sentry/react-native/expo` plugin uses it to upload source maps during the build. Never put the token in the repository.
- Production: create a separate project (suggested `selene-mobile-prod`), for the same reason as the Edge Functions, and set its DSN in the EAS `production` environment. The plugin in `apps/frontend/app.json` names `selene-mobile`, so make the production build upload its source maps to the production project (`SENTRY_PROJECT` in the EAS `production` environment) and check on the first production build that its events show a readable stack trace. Connect its Issue Stream to the production issue rules ("12. Verification", Sentry step 2).
- Check: a test crash from a `preview` build appears in Sentry with environment `staging`, a readable stack trace, and no user or request data; the error screen shows its event id as the report id.

The admin-web reports render errors, unhandled errors and the RPC faults `docs/observability.md` lists, only from builds whose build env sets `VITE_SENTRY_ENVIRONMENT` to `staging` or `production`:

- Staging: the Sentry project `selene-admin-web` (platform React, organization `selene-ze`), connected to the issue rules. The admin-web has no staging deployment, so a staging check runs a local production build: put `VITE_SENTRY_DSN` and `SENTRY_AUTH_TOKEN` in the worktree's admin-web local env file (never the environment), then run `VITE_SENTRY_ENVIRONMENT=staging bunx vite build` and `bunx vite preview` in `apps/admin-web`. With `SENTRY_AUTH_TOKEN` the build uploads hidden source maps and deletes them from the build output; without it the build makes no source maps and uploads nothing.
- Production (#49): create `selene-admin-web-prod` and connect it to the production issue rules ("12. Verification", Sentry step 2). In the deployment's production build env set `VITE_SENTRY_DSN` to its DSN, `VITE_SENTRY_ENVIRONMENT=production`, `SENTRY_PROJECT=selene-admin-web-prod`, and `SENTRY_AUTH_TOKEN` as a sensitive variable. Preview deployments set no `VITE_SENTRY_ENVIRONMENT`.
- Check: an error from the production build appears in `selene-admin-web-prod` with environment `production`, a readable stack trace, and no user or request data; the site serves no `.map` file; the error screen shows its event id as the report id.

## 12. Verification

1. `get_advisors` security and performance: no new findings.
2. A real end-to-end purchase, label, delivery, and payout with live keys and a small amount.
   - Before public launch, hand in one real low-risk label at a Paquetexpress branch, and record the branch receipt and the first tracking event. Sandbox tests check the label payload, not whether a branch admits the package, so real shipping is not ready for release until both are recorded ([0004](adr/0004-ship-paquetexpress-ground-through-envia.md)).
3. One manual pass of the main journeys in the app and admin-web (purchase, cancellation with refund, notifications, admin Payments "Necesita atención"). It looks for what automated checks cannot see: confusing copy, layout, real-device behavior. Logic is already covered by the automated checks in `AGENTS.md`, "Verifying a change".
   Auth journeys in that pass, on a real device unless noted:
   - Sign up with email, receive the 6-digit code, verify. Sign in with Google: the first time, then again.
   - Forgot password: the code arrives and the new password works. Change the password in Settings: it asks for the current one.
   - Change the email and confirm from both inboxes. The link opens Settings.
   - Edit only the description of a verified listing: it saves and stays on sale. Change its price: the re-price dialog shows and the listing goes to review.
   - Delete an account: the re-sign-in step, the "what is deleted and what is kept" copy, and other users then see "Usuario eliminado".
   - A suspended account sees the suspension notice; a banned account sees only the blocked-account screen with its reason.
   - Admin-web: log in with the CAPTCHA; a non-admin account is refused.
4. The first Android release build, on a physical device: `bun run build:release:android` (EAS `preview` profile). Since Expo SDK 58, release builds shrink and optimize the code with R8, and development builds do not, so this is the first build that runs it. Check that the app starts, Google Sign-In (its library ships no R8 rules), a Stripe payment with card and Google Pay, and a push notification received and tapped. A crash such as `ClassNotFoundException` in `adb logcat` needs a keep rule through `expo-build-properties` (`odd/tasks/expo-sdk-58.md` L26).
5. Every cron job shows successful runs in `cron.job_run_details`.
6. Sentry follows the contract in `docs/observability.md`:
   - Production Edge Functions report to their own Sentry project, not the staging one (`docs/observability.md`, "Only deployed projects report, each under its own environment"). Set it up in this order:
     1. Confirm that the `deploy-staging` run for the #621 merge commit succeeded. A staging `cron-watchdog` deployed before that commit opens the monitor on any DSN and ignores `SENTRY_CRON_MONITOR`, so a staging check-in could take the only monitor slot of the free plan before production does. Remove `SENTRY_CRON_MONITOR` from the staging Edge Function secrets, so staging stops checking in. Then delete the staging `cron-watchdog` monitor in Sentry. The free plan allows one monitor for the whole organization.
     2. Create the production Sentry project with the three issue rules of "Sentry alert rules" filtered on `production`, and send a test alert.
     3. Set the production `SENTRY_DSN`, `SENTRY_ENVIRONMENT=production`, and `SENTRY_CRON_MONITOR=on`. From here the three issue rules page.
     4. Within 15 minutes the first production check-in creates the `cron-watchdog` monitor. Then create the fourth rule (cron monitor missed or failed) on it. Until then a stopped cron job pages only if it makes a function fail.
   - Pages reach the maintainer's phone: on the free plan, a mail filter moves Sentry alert email to its own label with push notifications on for that label only; on the Team plan, the Discord channel `#alerts-prod`. A test alert reaches it.
   - In the Sentry organization settings, **Prevent Storing of IP Addresses**, **Data Scrubber** and **Use Default Scrubbers** are on.
   - No local env file (`supabase/functions/.env` in the main checkout and every worktree) sets `SENTRY_DSN` (#621).
   - The error quota covers production (`docs/observability.md`, "Keep within the error quota"). Production and staging share the free plan's 5,000 errors a month, and the free plan has no per-key rate limit to keep staging small. Read the last 30 days of errors per environment with the Sentry MCP (`search_errors`, fields `environment` and `count()`, period `30d`). Also read the errors accepted so far in the current billing period and the date of the next reset (**Stats > Usage**). Decide with the maintainer before launch when staging alone uses more than about half the quota, or when the quota left does not cover the expected production volume until the reset: reduce what staging reports, or move to the Team plan (US$29 a month, 50,000 errors, pay-as-you-go above that). **Organization Settings > Spike Protection** shows every project on, the production projects included.

## 13. Emergency pause for outgoing money

Use the pause when a bug, a fraud pattern, or a wrong amount could send money to sellers. It stops the two functions that create Stripe transfers and payouts (#777):

- `release-connect-payout` refuses every release, retry and replay before it reads a run or calls Stripe. It answers `{ success: false, code: 'payouts_paused' }`, and admin-web shows "Los pagos a vendedores están pausados".
- `resume-pending-payouts` claims no awaiting-balance run, so it creates no payout. It still reconciles runs left in `payout_create_in_progress` with `payouts.list`, which never creates a payout.

Checkout, cancellations, buyer refunds and webhooks keep working. That includes `cancel-order`, the auto-cancel crons, `refund-overdue-payout`, `resolve-dispute`, `resolve-dispute-refund` and `resolve-shipment-refund`. `supabase/functions/_shared/__tests__/payout-pause-coverage.test.ts` fails if any other function starts creating transfers or payouts.

### Turn the pause on

Any active admin can turn the pause on. Every change records its author in `admin_audit_logs` (`PAYOUTS_PAUSED` or `PAYOUTS_RESUMED`).

1. In admin-web, open **Finanzas y Dispersión**.
2. In the **Pausa de pagos a vendedores** panel, select **Pausar pagos**.
3. Write the reason (up to 500 characters) and select **Confirmar pausa**.
4. Check that the panel shows **Pagos a vendedores pausados** with the reason, your user and the time.

A release or a `resume-pending-payouts` run that read the pause as off before you turned it on still stops before its next Stripe transfer or payout: the database step right before each one reads the pause and refuses. Only a Stripe call already sent, or whose database step finished, when the pause took effect finishes, and the pause does not cancel a payout that Stripe already created. Wait 5 minutes for the next `resume-pending-payouts` run, then look at **En proceso** for payouts that left before the pause. Each paused run logs `Payouts are paused: no further awaiting-balance run was claimed`, with the number of runs it claimed before the pause, in the `resume-pending-payouts` logs.

A release stopped this way answers `payouts_paused`. If all its transfers had left, its run waits in **En proceso** and `resume-pending-payouts` creates the payout after you turn the pause off. If it stopped before a transfer, its run stays in **En proceso** with that shipment not transferred, the same state any refused transfer leaves, and only the same release sent again finishes it.

### Turn the pause off

Fix or rule out the cause first. In the same panel, select **Reanudar pagos**, then **Confirmar: reanudar**. The next `resume-pending-payouts` run, within 5 minutes, sends the payouts that waited.

### When admin-web is down

This is the only change to production by hand that this runbook allows. Turn the pause on in the production project's SQL Editor, with the `profiles.id` of an active admin:

```sql
update public.system_settings
set payouts_paused = true,
    payouts_paused_reason = '<your name>: <reason>',
    payouts_paused_at = now(),
    payouts_paused_by = '<admin profiles.id>'
where id = 1;
```

This statement writes no audit row. When admin-web is back, an admin turns the pause off from the panel, which records the resume. If admin-web is still down when the cause is fixed, turn the pause off in the SQL Editor. The CHECK needs the three details cleared in the same statement:

```sql
update public.system_settings
set payouts_paused = false,
    payouts_paused_reason = null,
    payouts_paused_at = null,
    payouts_paused_by = null
where id = 1;
```

This statement writes no audit row either. Write who resumed payouts, when and why in the incident notes. If the `system_settings` row is missing, both functions treat payouts as paused (#930).

### Stop a cron job or a webhook through a deploy

The pause covers the money that leaves Selene. To stop anything else, ship the change through a pull request. The deploy workflow applies it after CI passes (section 1, "Staging and production"). Never unschedule a job in the SQL Editor (section 8).

- A cron job: write a migration with `supabase migration new pause_<job>` that runs `select cron.unschedule('<job>');`. Then run `supabase db reset`, `supabase db schema declarative generate --overwrite` and `bun run db:schema:check`, so `supabase/schemas/_cluster/misc.sql` drops the job (`supabase/AGENTS.md`, "Declarative schema"). To bring the job back, revert that pull request with a new migration that schedules it again.
- A webhook: `stripe-webhooks` and `envia-webhook` create no transfer or payout, so the pause does not need them stopped. If one handler must stop, change it in a pull request to answer 503 for that event type. Stripe retries a failed delivery for up to three days, so the event is processed after you revert the change.
