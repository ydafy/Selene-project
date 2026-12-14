# C4 containers

The containers that make up Selene and the external systems they talk to, at C4 level 2. Each edge says what flows along it. The code is the source of truth. Each container below names the files the diagram was read from and the document that describes it.

```mermaid
flowchart LR
  user(["Buyer or seller"])
  operator(["Admin operator"])

  subgraph selene["Selene"]
    app["Expo app<br/>apps/frontend<br/>React Native"]
    web["admin-web<br/>apps/admin-web<br/>React + Vite"]
    subgraph supa["Supabase project"]
      auth["Supabase Auth"]
      storage["Supabase Storage<br/>buckets Avatars, products, verification, evidence"]
      realtime["Supabase Realtime"]
      fn["Edge Functions<br/>supabase/functions, Deno"]
      db[("Postgres<br/>RLS, RPCs, pg_cron, pg_net, Vault")]
    end
  end

  stripe["Stripe<br/>Connect"]
  envia["Envia"]
  expo["Expo Push API"]
  sentry["Sentry"]
  hcaptcha["hCaptcha"]
  google["Google Sign-In"]

  user -->|"browses, buys, sells"| app
  operator -->|"verifies listings, releases payouts, resolves cases"| web

  app -->|"email or Google ID token, captcha token"| auth
  web -->|"admin sign-in, captcha token"| auth
  app -->|"table reads and RPCs under RLS"| db
  web -->|"admin reads and RPCs"| db
  app -->|"checkout, labels, disputes, account actions"| fn
  web -->|"releases, refunds, resolutions"| fn
  app -->|"avatar, product, verification, and evidence uploads"| storage
  web -->|"signed URLs for verification and evidence files, avatars"| storage
  realtime -->|"private notification broadcasts"| app

  db -->|"pg_cron jobs call functions over pg_net with a cron secret"| fn
  fn -->|"service RPCs with the secret key"| db
  fn -->|"evidence purge, account closure cleanup"| storage

  app -->|"card entry in the PaymentSheet"| stripe
  fn -->|"PaymentIntents, refunds, Transfers, Payouts, connected accounts"| stripe
  stripe -->|"platform and Connect webhooks, Account Link return"| fn
  fn -->|"quotes, labels, tracking, label cancellation"| envia
  envia -->|"tracking webhook"| fn
  fn -->|"push messages and receipt checks"| expo
  expo -->|"push notifications"| app

  app -->|"Google sign-in"| google
  app -->|"captcha challenge"| hcaptcha
  web -->|"captcha challenge"| hcaptcha
  auth -->|"verifies captcha tokens"| hcaptcha

  app -->|"errors"| sentry
  web -->|"errors"| sentry
  fn -->|"errors, cron health"| sentry
```

## Containers

- **Expo app** (`apps/frontend`). The buyer and seller app. It uses `@supabase/supabase-js` for Auth, tables, RPCs, Storage, and Realtime, `@stripe/stripe-react-native` for card entry, `@hcaptcha/react-native-hcaptcha`, `@react-native-google-signin/google-signin`, `@sentry/react-native`, and `expo-notifications`. Read [`apps/frontend/AGENTS.md`](../../apps/frontend/AGENTS.md).
- **admin-web** (`apps/admin-web`). The operators' inbox. It uses `@supabase/supabase-js`, `@sentry/react`, and the hCaptcha widget (`apps/admin-web/src/features/auth/hooks/use-captcha.tsx`). Read [ADR 0008](../adr/0008-scope-admin-web-1-0-as-an-inbox.md) and [`DESIGN.md`](../../DESIGN.md).
- **Edge Functions** (`supabase/functions`). Every privileged money, shipping, and notification action, plus the webhook receivers `stripe-webhooks` and `envia-webhook`. Shared clients live in `supabase/functions/_shared/`. Read [`supabase/functions/AGENTS.md`](../../supabase/functions/AGENTS.md).
- **Postgres**. The declarative schema in `supabase/schemas/`, with RLS on every table and narrowly granted RPCs. `supabase/schemas/_cluster/misc.sql` declares the pg_cron jobs. Some jobs call a SQL function directly. The others post to an Edge Function through `pg_net`, with the URL and secret read from Vault. Read [`supabase/AGENTS.md`](../../supabase/AGENTS.md) and [`docs/go-live.md`](../go-live.md), section 8.
- **Supabase Auth**. Email with a confirmation code and Google sign-in, with hCaptcha on the guarded endpoints. Roles live in `profiles_private.role`. Read [`docs/specs/auth.md`](../specs/auth.md).
- **Supabase Storage**. The buckets `Avatars`, `products`, `verification`, and `evidence`. Read [`docs/go-live.md`](../go-live.md), section 4.
- **Supabase Realtime**. `fn_broadcast_notification_changes` sends a private broadcast per user, and `apps/frontend/src/features/notifications/components/notification-watcher.tsx` listens to it.

## External systems

- **Stripe Connect**. One PaymentIntent per order, a Transfer per shipment, and manual Payouts to the seller's bank. Code: `supabase/functions/_shared/stripe/`. Read [`docs/specs/payout-operating-model.md`](../specs/payout-operating-model.md) and [`docs/go-live.md`](../go-live.md), section 9.
- **Envia**. Shipping quotes, labels, tracking, and label cancellation with Paquetexpress. Code: `supabase/functions/_shared/envia/`. Read [ADR 0004](../adr/0004-ship-paquetexpress-ground-through-envia.md) and [`docs/specs/shipments.md`](../specs/shipments.md).
- **Expo Push API**. `dispatch-push` sends queued notifications and checks their receipts (`supabase/functions/dispatch-push/expo.ts`). The app registers its token with `fn_register_push_token`.
- **Sentry**. One project per app: Edge Functions through `supabase/functions/_shared/sentry.ts`, the app, and admin-web. `cron-watchdog` reports unhealthy pg_cron jobs. Read [`docs/observability.md`](../observability.md).
- **hCaptcha**. The app and admin-web get a token from the widget, and Supabase Auth verifies it. Read [`docs/specs/auth.md`](../specs/auth.md), "CAPTCHA".
- **Google Sign-In**. The app gets a Google ID token and passes it to `supabase.auth.signInWithIdToken`.

Supabase Auth sends email through its built-in mailer today. Custom SMTP is a go-live step ([`docs/go-live.md`](../go-live.md), section 10).
