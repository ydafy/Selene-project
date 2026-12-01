# Notification events, phase 1 (#652)

Roadmap #644, item 10, phase 1 of the plan in the #652 comment of 2026-11-30. Worktree `notifications`, branch `feat/notification-events` from `origin/main`. Runs beside #648 (worktree `money-core`); money and dispute writers stay untouched.

Status: approved 2026-11-30 (L3); implementation in progress.

## Specs

- S1. "la app y el push renderizan desde event_kind y event_payload con i18n en inglés y español"
- S2. "una sola lista de tipos de evento" (replaces the `event_kind` CHECK plus `push_event_policy` duplication, #652)
- S3. "solo los escritores que no son de dinero pasan a "solo evento"": `fn_notify_product_available`, `fn_notify_product_interest`, `fn_resolve_product_verdict`, `fn_notify_label_deadline_reminders`, `fn_notify_shipment_milestone`, `internal.fn_notify_held_payouts` (#652 comment, phase 1).
- S4. "no toques sus funciones de dinero ni de disputas" (phase 2 writers: `fn_cancel_shipment`, `fn_apply_shipment_cancellation_refund_event`, `fn_complete_overdue_payout_refund`, `fn_complete_shipment_transfer`, `fn_create_shipments_from_single_payment`, `fn_record_dispute_refund`, `fn_resolve_dispute_*`, `fn_mark_return_delivered`, `fn_seller_submit_return_evidence`, `fn_notify_dispute_opened`, the dispute and return timeout crons).
- S5. Done when (#652, for the whole item): "no SQL function writes notification text and every event renders in both languages". Phase 1 covers the S3 writers; `title` and `message` are dropped in phase 3, followed by #766.

## Tasks

One commit each, about 400 changed lines with generated files. SQL commits get their native review before the next commit lands.

- T1 (S2, S1) SQL: enum `notification_event_kind` replaces the `event_kind` CHECK; `push_event_policy.event_kind` uses it; `push_tokens.locale` (`en`/`es`); `notifications.title` nullable, required while `event_kind` is NULL; `db:types`. Est. ~350 lines. Commit: 2e633411 (809 authored lines with the generated migration and types; one slice, the migration cannot be split from its schema files).
- T2 (S3, S1) SQL: `fn_notify_product_available`, `fn_notify_product_interest`, `fn_resolve_product_verdict` write event-only, payload gains `product_name`, `note`, `next_step`; pgTAP updated. Est. ~400. Commit: pending.
- T3 (S3, S1) SQL: `fn_notify_label_deadline_reminders` (payload `hours_left`), `fn_notify_shipment_milestone` (payload with the report window), `internal.fn_notify_held_payouts` write event-only; pgTAP and Bruno updated. Est. ~400. Commit: pending.
- T4 (S1) Edge: shared en/es renderer (`packages/notifications`, after a deploy-bundle spike; fallback `_shared/` plus a parity test), `fn_claim_push_deliveries` returns `event_payload` and `locale`, `dispatch-push` renders by kind and falls back to stored text for phase-2 kinds. Est. ~400. Commit: pending.
- T5 (S1, S2) App: resolvers for the 9 phase-1 kinds in en/es, `catalogue` typed by `Enums<'notification_event_kind'>`, push token registration sends `locale`. Est. ~400. Commit: pending.

## Log

- L1. User request, 2026-11-30, verbatim:

  > Arrancamos #652 (ítem 10 del roadmap #644), fase 1 según el comentario del 2026-11-30 en #652: la app y el push renderizan desde event_kind y event_payload con i18n en inglés y español, una sola lista de tipos de evento, y solo los escritores que no son de dinero pasan a "solo evento". Corre en paralelo con #648 (worktree money-core): no toques sus funciones de dinero ni de disputas.
  >
  > Antes de empezar: leé #652 (con sus comentarios) y #644 completos, y docs/roadmaps.md. En Engram, buscá roadmap-644/notifications-652-phasing y el último resumen de sesión. Leé apps/frontend/AGENTS.md ("Strings") y supabase/AGENTS.md.
  >
  > Worktree nuevo según docs/worktrees.md (por ejemplo notifications), con una rama desde origin/main, y feature document odd/tasks/<feature>.md con su espejo en Engram. Primero investigá y proponé; el código va después de que yo apruebe.
  >
  > CORDINA CON LAS SEIONES ACTIVAS para no pizarnos en lo que sea.

- L2. Evidence, 2026-11-30 (read-only exploration):
  - `notifications.event_kind` CHECK lists 18 kinds (`supabase/schemas/public/tables/notifications.sql:16-31`); `title` is `NOT NULL`, `message` nullable. The kind list exists three times: the CHECK, `push_event_policy` rows (seeded by migrations), and the frontend `catalogue` in `apps/frontend/src/features/notifications/logic/notification-presentation.ts`.
  - Push: `dispatch-push` sends `title`/`message` from `fn_claim_push_deliveries`, which does not return `event_payload`. No locale is stored server-side; the app takes the device locale (`apps/frontend/src/shared/i18n/index.ts:67-68`).
  - App: `logic/notification-text.ts` already renders by kind with a fallback to stored text; only `shipment.payout_blocked` has a resolver.
  - Payload gaps for the S3 writers: product name (`product.*`), admin public note (verdict kinds), hours left (`shipment.label_deadline`), the status-dependent next step (`product.interest`), and the hardcoded "48 horas" (`shipment.delivered`).
  - Tests asserting the Spanish text: pgTAP (`product_notifications`, `product_verdict`, `shipment_milestones`, `shipment_label_generation`, `held_payout_notice`), Bruno (`bruno/push/*-read-notifications.bru`), `dispatch-push/handler.test.ts`.
  - Edge Functions already import types from `packages/types` (`supabase/functions/auto-cancel-orders/handler.ts:4`).
- L4. T1 design (parent, 2026-11-30):
  - New `supabase/schemas/public/types/notification_event_kind.sql`: enum with exactly the 18 kinds of the current `notifications_event_kind_catalogue_chk`, same order, with a COMMENT saying it is the one list of notification event kinds (#652).
  - `notifications`: `event_kind` becomes `public.notification_event_kind`; drop `notifications_event_kind_catalogue_chk`; `title` loses `NOT NULL`; new CHECK `notifications_untyped_title_chk`: `event_kind IS NOT NULL OR title IS NOT NULL` (legacy text rows keep their title; event rows may omit it).
  - `push_event_policy.event_kind` becomes the enum; its COMMENT says the kinds come from `notification_event_kind`.
  - `push_tokens.locale text NOT NULL DEFAULT 'en'` with CHECK `locale IN ('en','es')` (`en` matches the app fallback in `apps/frontend/src/shared/i18n/index.ts`).
  - `fn_register_push_token(p_token text, p_platform text, p_locale text)`: required third parameter, checked after the platform, raises `INVALID_PUSH_LOCALE` for NULL or anything but `en`/`es`; the upsert writes `locale` (also on conflict). Grants, COMMENT and `function_grants.test.sql` move to `(text, text, text)`.
  - Text values that reach the enum column through a variable need a cast: `fn_notify_shipment_milestone` (`p_event_kind text`, keep the signature, cast when inserting) and `fn_resolve_product_verdict` (`v_event_kind` declared as the enum). `fn_claim_push_deliveries` keeps `event_kind text` in its RETURNS TABLE and casts `n.event_kind::text`. The money writers insert literals and must keep working unchanged (S4); `bun run test:db` proves it.
  - App: `apps/frontend/src/features/notifications/lib/push-registration.ts` passes `p_locale` (`i18n.language === 'es' ? 'es' : 'en'`) so typecheck stays green; re-registering on a locale change is T5.
  - Tests: `notification_rules.test.sql` (unknown kind now fails with `22P02`; column types are the enum; event row without title accepted; untyped row without title refused with `23514`), `push_tokens.test.sql` (every call gets the third argument; locale stored and updated by re-registration; `INVALID_PUSH_LOCALE` for `fr` and NULL; table CHECK refuses `fr`; default `en`), and any other pgTAP or bun test that pins the old CHECK or signature.
- L5. Coordination with #648 (session money-core, 2026-11-30): #648 adds or changes no `event_kind`, no `push_event_policy` row, none of the S3 writers, and no frontend or i18n file. Shared call site: #648 rewrites `fn_record_tracking_event`, which calls `fn_notify_shipment_milestone(uuid, text)`; keep that signature unchanged.
- L6. T1 progress (2026-11-30): worker wrote schema, migration `20261201014714_notification_event_kind_enum.sql` (drops and recreates `trg_notifications_enqueue_push` around the type change: Postgres refuses 0A000 otherwise), tests, types. RED `bun run test:db`: 3 files failing. Parent then: Squawk ignores only cover the next line, so each ignored statement is on one line (lint 0 issues); 14 Bruno requests send `p_locale`; `scripts/dev/routine-accepted-findings.ts` pins the 3-argument signature; harness V8 (`scripts/verify/test-shipment-cancellation-refund-events.ts`) reads the enum; frontend `title ?? ''` fallback and two typed test fixtures. Green so far: `db reset`, `db:schema:check`, `db:lint:migrations`, `typecheck`, `lint` (0 errors), `format:check`, `bun test apps/frontend/src/features/notifications scripts/dev`. Then, after the #648 review: `bun run test:db` PASS (109 files, 3800 tests; test files cast `event_kind::text`, unknown kind now 22P02); harness V8 PASS (22/22); full Bruno 765/766 (the one failure, `functions/cron-health-service-role`, already fails on main: #671; `push/milestones-read-policy` now expects enum order). Committed as 2e633411; native review approved (lineage review-9cb09f9130dc934c, lenses risk and reliability). Advisory findings: (a) `push-registration.ts` maps only an exact `es` to `es` and no test pins it: `i18n.language` comes from `languageCode` (bare code), and T5 adds the test with the locale re-registration; (b) the 2-argument RPC is dropped without an overload: by design, pre-launch, no installed app (root AGENTS.md: no compatibility paths).
- L7. T2 design (parent, 2026-11-30). "Event-only" means the writer inserts `title` and `message` as NULL and puts every value the text needs in `event_payload`, frozen at event time like the text was. `type`, `action_path`, `event_kind`, `source_event_key` and `recipient_role` stay exactly as today (`action_path` keeps its status-dependent value in `product.interest`).
  - `fn_notify_product_available` (`product.available`): payload `product_id`, `product_name`, `recipient_role`.
  - `fn_notify_product_interest` (`product.interest`): payload `product_id`, `product_name`, `milestone`, `next_step` (`send_evidence` for `pending_verification`, `in_review` for `in_review`, `activate_payments` for verified with payments not ready, JSON null when today's text adds no follow-up), `recipient_role`.
  - `fn_resolve_product_verdict` (`product.rejected`, `product.approved_with_note`, `product.approved`): payload `product_id`, `product_name`, `note` (rejected: trimmed note or JSON null when blank, the app shows its own "not specified" text; approved_with_note: the note; approved: no `note` key), `recipient_role`.
  - Tests first: the pgTAP files that pin these writers assert `title IS NULL`, `message IS NULL` and the exact payload for every branch (milestone 1 vs N, each `next_step`, blank and non-blank rejection note), and that push delivery still enqueues. Bruno requests that read these notices assert the payload instead of the Spanish text.
- L3. Maintainer decisions, 2026-11-30: "Enum Postgres + tipos generados" for the one list of kinds; "push_tokens.locale por dispositivo" for the push language; plan of 5 commits approved ("Sí, con lo elegido arriba").
