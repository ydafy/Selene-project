# Table retention (#450)

Status: closed

Item 12 of roadmap #644. Every table in `public` and `internal` states its growth class, and the tables that only grow get a batched purge job. Worktree `retention`, branch `feat/table-retention`. `notifications` waits for #652.

## Specs

- S1. Guard: every table in `public` and `internal` has a `Retention:` line in its `COMMENT ON TABLE`, one of `bounded`, `purged by <job>`, or `kept forever: <reason>`. A pgTAP test fails when a table lacks the line, and when a `purged by` names a job that is not in `cron.job` (or a named function, for the purges that run outside pg_cron). From #450: "A pgTAP test lists every table in `public` and `internal` with its growth class (bounded, purged by a named job, or kept forever with a reason), and it fails when a new table is missing from the list."
- S2. `internal.webhook_deliveries`: rows in state `processed` or `failed` with `received_at` older than 90 days are deleted in batches by an hourly pg_cron job. Rows in state `received` are never purged. `shipment_tracking_events.webhook_delivery_id` becomes `ON DELETE SET NULL`, so tracking events stay.
- S3. `public.webhook_dlq`: rows with `created_at` older than 90 days are deleted in batches, resolved or not (maintainer decision, L2).
- S4. `public.shipment_tracking_events`: events are kept 5 years after their shipment closes, then deleted in batches (maintainer decision, L2). The job exists now even though nothing reaches 5 years before 2031. "Closes" is a new `shipments.closed_at`, which a `BEFORE INSERT OR UPDATE OF status, closed_at` trigger sets when the status becomes `completed`, `cancelled` or `refunded` (L13, L14). Events are not purged while the shipment has an open dispute or an event received less than 5 years ago.
- S5. Each purge runs as `internal.fn_purge_<table>(p_limit)`: oldest first, `LIMIT p_limit`, `FOR UPDATE SKIP LOCKED`, a partial index on the cutoff column, and a pgTAP test for what is deleted, what stays, the exact cutoff boundary, and the batch limit.
- S6. Unchanged and documented: `push_deliveries` (30 days, `dispatch-push`), `internal.cron_http_requests` (1 day, `fn_track_cron_request`), `internal.ops_failures` (drained by `cron-watchdog`), `cron.job_run_details` (7 days). Kept forever with a reason: money, payout, dispute, audit, moderation and verification history, including the tables of #648 and #647. `system_logs` is marked as dropped by #641.
- S7. `docs/go-live.md` section 8 lists the new jobs and their retention.
- S8. Out of scope, for after #652 (tracked in #766): `notifications`. Delete soft-deleted rows 30 days after `deleted_at`, and read rows older than 180 days. Check first that the delete cascades to `push_deliveries` and that it frees the `source_event_key` dedup key, so no producer must re-emit an old key.

## Tasks

| ID  | Specs  | Route  | Est. lines       | Commit   |
| --- | ------ | ------ | ---------------- | -------- |
| T1  | S1, S6 | inline | ~250, no types   | 2f3885af |
| T2  | S2, S5 | worker | ~280 + ~15 types | d8afa8c6 |
| T3  | S3, S5 | worker | ~200 + types     | d7031dc0 |
| T4  | S4, S5 | inline | ~250 + ~5 types  | this one |
| T5  | S7     | inline | ~30              | this one |

PR 1: T1 and T2. PR 2: T3 and T5. PR 3: T4 (L17). Each SQL commit gets its native review before the next one lands on top of it.

## Log

- L1 (maintainer, 2026-11-28, verbatim):

  > Arrancamos #450, ítem 12 del roadmap #644: retención para las tablas que solo crecen. Corre en paralelo con #648 (ítem 4, núcleo de dinero), que sigue en otra sesión en el worktree money-core. #644 dice que los ítems 9 a 12 pueden ir en paralelo con 2 a 8.
  >
  > Antes de empezar:
  >
  > - Leé #450 y #644 completos, y `docs/roadmaps.md`.
  > - Leé en Engram el último resumen de sesión y buscá "retention" y "design target".
  > - Leé `docs/conventions.md` ("Design target"), `docs/go-live.md` y `supabase/schemas/_cluster/misc.sql` (los jobs de pg_cron que ya existen).
  > - Leé los issues abiertos que tocan estas tablas (`gh issue list --search retention`, `--search notifications`, `--search webhook_deliveries`) y los advisories en borrador, y decime cuáles cubre #450.
  >
  > Dónde trabajar:
  >
  > - Worktree nuevo según `docs/worktrees.md` (por ejemplo `retention`), con una rama nueva desde `origin/main`. Nunca toques el worktree money-core.
  > - Feature document nuevo: `odd/tasks/<feature>.md`, con su espejo en Engram.
  >
  > Cómo quiero que trabajes:
  >
  > - Primero investigá, comentamos y planeamos; recién después escribís código. Para cada tabla, armá una propuesta con:
  >   - qué filas se borran, cuánto tiempo se guardan y por qué;
  >   - qué necesidad legal o de disputas existe (por ejemplo, cuánto tiempo hay que conservar registros fiscales en México);
  >   - cuánto crece la tabla con el design target.
  >     Esa propuesta la apruebo yo antes del código.
  > - Fuera de alcance, y no se borran nunca: el historial de dinero (`refunds`, `internal.refund_events`, las tablas de cancelación que crea #648, el ledger que va a crear #647) y el historial que necesitan las disputas, los payouts y las auditorías.
  > - `notifications` queda fuera de este ítem por ahora: #652 (ítem 10) le cambia el modelo. Anotá en el plan qué le tocaría y dejalo para después de #652.
  > - Las decisiones técnicas las tomás vos y las anotás en el Log con su porqué. Las preguntas que necesiten mi opinión, juntas.
  > - Test primero: pgTAP para cada regla de borrado (qué se borra, qué se queda, que se borre por lotes). Verificá con lo que pide AGENTS.md para SQL (`bun run test:db`, schema check, Squawk) y con el skill `verify-selene`.
  > - Commits según la regla de AGENTS.md "Git": antes de escribir, listá en el feature document cada commit con sus líneas estimadas, contando las generadas (cada tabla nueva suma unas 100 líneas de tipos). Corré `git diff --cached --shortstat` antes de cada commit, y cada commit de SQL tiene su review nativa antes de que entre el siguiente. PRs de unas 400 líneas escritas.
  > - Arreglá dentro del PR cada hallazgo correcto de CodeRabbit; respondé y resolvé cada hilo.
  > - Si te apruebo el PR, mergealo vos.
  >
  > Coordinación con la sesión de #648:
  >
  > - Mirá quién está activo con `orchestrator_list`. Avisale antes de levantar Docker, de un START de review nativa, de `test:db`, Bruno o e2e, de un push y de un merge a main. Por #990 no se puede arrancar una review nativa mientras la otra sesión levanta un stack o corre tests: esperá a que termine.
  > - Migraciones: si main recibe una migración más nueva que la tuya, rebaseá y regenerala con un timestamp nuevo (`supabase/AGENTS.md`, paso 3).
  > - Si algo de #450 choca con lo que reescribe #648 (por ejemplo `shipment_tracking_events` o las tablas de cancelación), no lo resuelvas solo: avisame.
  >
  > Cosas técnicas que ya aprendimos:
  >
  > - Los subagentes necesitan `workspace_root` apuntando al worktree, y el handoff de cada worker repite las reglas de commits. Los exploradores no tienen shell: corré vos los `gh`.
  > - Los verificadores y workers no copian el worktree (gentle-shell#2986): todo se corre en el lugar, con timeouts de 600 s como máximo.
  > - El guard `scripts/guards/agent-instructions.test.ts` rechaza `ruta:línea` en los docs.
  > - `supabase test db <archivo>` en Windows no resuelve `\ir`: para correr un pgTAP suelto, incrustá el fixture en una copia temporal.
  > - No uses `sed -i` sobre el feature document; usá la herramienta de edición.
  > - Al abrir un Finding, buscá el roadmap dueño del área y nombralo.
  > - Antes de un START de review nativa, chequeá que `GENTLE_PI_CANDIDATE_WINDOWS_PROBE_TIMEOUT_MS` sea 60000.
  >
  > Al cerrar: actualizá Engram, la Bitácora del vault y el resumen de sesión.

- L2 (maintainer, 2026-11-28): approved the proposal. `webhook_dlq`: 90 days, resolved or not. `shipment_tracking_events`: 5 years after the shipment closes. Approved the rest: `webhook_deliveries` at 90 days with the FK set to `ON DELETE SET NULL`, the unchanged tables, the tables kept forever, and `notifications` after #652.
- L3 (evidence): CFF art. 30 keeps accounting records and their documents 5 years from the related tax return, or from the date a final ruling ends an appeal. Stripe retries a webhook for up to 3 days in live mode, allows a manual resend for up to 15 days, and serves full event payloads through the API for 30 days. Envia's webhook guide gives no retry window and asks for dedup on `X-Webhook-Id`. #648 (money-core) touches `refunds`, `refund_events` and `shipment_cancellation_operations`. It does not touch the tables purged here.
- L4 (decision): the growth class lives in each table's `COMMENT ON TABLE`, not in a list in the test. Why: each branch comments its own new tables, so parallel worktrees never edit one shared list, and a table author sees the rule next to the table. `product_verifications` already uses this convention.
- L5 (decision): `shipment_tracking_events.webhook_delivery_id` becomes `ON DELETE SET NULL`. Why: the tracking event is the evidence and the delivery row is transport. Today the FK, which is NO ACTION, would block the purge.
- L6 (decision): `webhook_deliveries` rows in state `received` are never purged. Why: a row stuck in `received` means a crashed handler, and it must stay visible.
- L7 (decision): one purge function per table, modeled on `fn_purge_push_deliveries`, instead of a generic purge. Why: each table has its own cutoff, state filter and index, and a generic function would take table names as input.
- L8 (decision, T1): the clause is the last sentence of the comment, in exactly one of three forms: `Retention: bounded[: <why>]`, `Retention: purged by <job or schema.function>[ <detail>]`, `Retention: kept forever: <reason>`. The guard is `supabase/tests/database/table_retention.test.sql`. It checks a `purged by` name against `cron.job`, or against `pg_proc` when the name is schema-qualified. Why: the three purges that run outside pg_cron (`push_deliveries`, `internal.cron_http_requests`, `internal.ops_failures`) name the function that deletes the rows. The guard also tests itself on a probe table. The older `Retention (#450):` wording on `product_verifications`, `product_verification_evidence` and `reports` is rewritten to the exact form.
- L9 (decision, T1): until a table's purge lands, its clause reads `kept forever: until its <n>-day purge lands (#450 T<n>)`. This applies to `webhook_deliveries` (T2), `webhook_dlq` (T3) and `shipment_tracking_events` (T4). `notifications` reads `kept forever: until #652 changes its model; its purge follows (#450 S8)`, and `system_logs` reads `kept forever: until #641 drops the table`. Why: the guard accepts only the three forms. Each of these tasks rewrites its clause to `purged by <job>`.
- L10 (evidence, review): native review approved T1 (2f3885af) and T2 (d8afa8c6). Advisories addressed in a test-only follow-up:
  - The reason-less `bounded` probe.
  - The purge-name pattern defined once.
  - Probes on throwaway objects instead of live names.
  - A behavioral proof that a purged delivery leaves its tracking event with `webhook_delivery_id` NULL.

  Advisories dismissed:
  - "No index on `shipment_tracking_events.webhook_delivery_id`": `shipment_tracking_events_webhook_delivery_id_idx` exists.
  - Locks from the validated FK re-add and the plain `CREATE INDEX`: both tables are small at the design target and pre-launch. `.squawk.toml` excludes the lock-duration rules for this reason.
  - SKIP LOCKED untested: it needs a second session. The pattern is the one `fn_purge_push_deliveries` already runs.

- L11 (evidence, PR 1): CodeRabbit found that `addresses` is not bounded: removed addresses are soft-deleted and stay while a shipment references them. 5ce40a92 reclassifies it as kept forever. The maintainer approved PR #763 (T1, T2, the test follow-up and the fix), and it merged to main as c484884c on 2026-11-29.
- L12 (decision, T3): the `webhook_dlq` purge filters on `created_at` alone (L2: resolved or not), so its index `webhook_dlq_created_at_idx` covers the whole column, not a partial range. The job `purge-webhook-dlq` runs hourly at minute 50 with a limit of 5000. Native review approved d7031dc0. Dismissed advisory: the migration revokes EXECUTE from PUBLIC only, while the schema file also revokes it from anon, authenticated and service_role. `db:schema:check` proves both paths reach the same grants, because pg-delta writes only what differs from the default privileges, and the pgTAP privilege assertion runs on the migrated database. T2's migration has the same shape.
- L13 (maintainer, 2026-11-29, verbatim, on what "closes" means for S4): "la verda quiero la opcion mas limpia y profesioanl posible al nivlel proyecto, entonces que opinas? la dos comentas que es la mas limpia, si si lo es, y vale la pena esperar, epseraos y aplciamos la 2, pero, si es minusculo la diferencia, escojo la 1". On the collision with #648: "T4 después de P13".
- L14 (decision, T4): option 2, a new nullable `shipments.closed_at`. A `BEFORE INSERT OR UPDATE OF status` trigger on `shipments` sets it when the status enters `completed`, `cancelled` or `refunded`, so no money function changes and no writer can forget it.
  - Why: the schema has no closing timestamp for `cancelled` or `refunded`, only `completed_at`. `closed_at` is a fact others can use too (admin, reports, the CFF count). The money rules already say a completed shipment never goes back.
  - The purge needs three conditions: `closed_at` is more than 5 years old, no event of the shipment was received in the last 5 years (late carrier activity, #648 P13), and the shipment has no dispute outside `resolved` or `rejected`.
  - T4 waits for #648 P13. P13 rewrites `fn_record_tracking_event` and adds late carrier activity on this table, and the maintainer asked not to resolve a collision with #648 alone (L1).
- L15 (evidence, 2026-11-29, from the #648 session): no #648 table has a foreign key to `shipment_tracking_events`. `public.shipment_late_carrier_activities` (#648 P7) copies the event data and references only `shipment_cancellation_operations(shipment_id)` and `profiles(id)`, both `ON DELETE RESTRICT`, so the purge does not touch it. P13, where `fn_record_tracking_event` writes that table, ships in #648 PR A4, several PRs from now. T4 changes neither `fn_record_tracking_event` nor any #648 table.
- L16 (decision, PR 2 CodeRabbit): T4 has no backfill of `closed_at`. Shipments already terminal when T4 deploys keep it NULL, and the purge never matches them. Why: the root AGENTS.md says existing rows are disposable test data and forbids backfills. Before go-live no real shipment exists, so every real shipment gets `closed_at` from the trigger. Precondition for T4: it deploys before go-live. If it ever deploys after real shipments exist, it needs a migration that sets `closed_at` for terminal shipments, using `greatest(completed_at, updated_at)`, the closing rule that `purge-old-evidence` already uses (`docs/go-live.md`, section 8).
- L17 (maintainer, 2026-11-29, verbatim answers after #764 merged): on when T4 runs, "Adelantarlo ahora (recomendado)"; on where, "Sesión nueva para T4 (recomendado)". This replaces the wait for #648 P13 in L14. Evidence from the #648 session (2026-11-29): no #648 commit A2 to A10 changes `shipments.sql`, its columns or triggers, or the `order_status` values. Writers keep setting the same terminal statuses through the existing RPCs, so the `closed_at` trigger fires as it would today. With L15 (no #648 foreign key to `shipment_tracking_events`), T4 does not collide with #648. T4 runs on branch `feat/table-retention-tracking` from `origin/main` (e520d68b) and closes #450; S8 stays tracked for after #652.
- L18 (decisions, T4):
  - The trigger `shipments_set_closed_at` runs `internal.fn_set_shipment_closed_at()`. It ignores the value a writer sends: entering a terminal status stamps `now()`, a move between terminal statuses (`cancelled` to `refunded`) keeps the first close, and leaving them clears it. Why: the close is the first time the shipment stopped moving, and no RPC can forget or forge it. The CHECK `shipments_closed_at_terminal_check` keeps `closed_at` NULL on open shipments, so a direct write cannot make an open shipment purgeable.
  - A dispute holds the events when it is not `resolved` or `rejected` and sits on the shipment, on the event (`dispute_id`), or on the shipment's order with no `shipment_id`. Why: `purge-old-evidence` already holds evidence for an order-level dispute, and the purge must not be looser than it.
  - The job `purge-shipment-tracking-events` runs daily at 04:20 UTC with a limit of 10000, oldest closed first. Why: at the design target (5,000 orders a month) about 170 shipments close a day; at about 15 events each, one run covers several days of closures.
  - Evidence: `shipment_tracking_events_purge.test.sql` (28 assertions) covers insert, update, terminal and non-terminal moves, the CHECK, the open dispute, the order-level dispute, the late event, the exact 5-year boundary and the batch limit.
- L19 (evidence and decision, T4 review): native review approved f12c13c7 (lineage review-bbbb4c4d8e52a3fa). Advisories fixed in `supabase/migrations/20261130003510_shipment_closed_at_guard.sql`:
  - R1-001 and R3-001: the trigger `shipments_set_closed_at` now fires `BEFORE INSERT OR UPDATE OF status, closed_at`. Why: an update that set `closed_at` alone on a terminal shipment skipped the trigger, and the CHECK allows a close there, so a writer could backdate the close and make the shipment's events purgeable at once. The function body is unchanged: on a terminal shipment it keeps the stored close, and on an open shipment it clears the value before the CHECK runs. The CHECK stays as a second guard.
  - R3-002: a new case asserts the exact boundary of the recent-event hold: a shipment closed 6 years ago with an event received exactly 5 years ago keeps all its events.
  - Evidence: `shipment_tracking_events_purge.test.sql` now has 32 assertions. The fixtures backdate `closed_at` with the trigger disabled inside the rolled-back test transaction. Before the fix, the direct-write cases and the trigger definition failed; the boundary case failed only with the hold temporarily changed to `>` on the local database. After `supabase db reset`, `bun run test:db` passes (101 files, 3625 tests), `bun run db:schema:check` passes, `bun run db:types` leaves the types unchanged, and Squawk finds 0 issues.
- L20 (2026-11-30): S8 is tracked in Idea #766 (belongs to #644, item #652), so closing #450 leaves the `notifications` purge recorded. #648 merged PR A2 (#765) as b2a944fd; its newest migration, 20261130001339, is older than T4's, so T4 keeps its timestamps.
