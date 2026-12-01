# Refund and cancellation history (#648)

Roadmap #644, item 4, the first code item of the money core. Implements the records part of the approved design `docs/specs/money-core.md` (#742, #753). Worktree `money-core`. The first build is on the local branch `refund-history-reference` (L11); the rebuild starts at `feat/refund-history-a1` from `origin/main` (L14).

## Specs

Quoted from #648 and from the maintainer's request (L1). The design sections they point to are the specification of each item; this list does not repeat them.

- **S1**: "`public.refunds` + `internal.refund_events` + `internal.fn_append_refund_event`, y los escritores de reembolsos de cancelación."
- **S2**: "Tablas hijas: carrier cancellation, reviews, late carrier activity, escalations, resolutions, con sus escritores y lectores."
- **S3**: "`internal.payment_recoveries`, los argumentos nuevos de `fn_finalize_checkout_recovery` y `fn_record_dispute_refund`, `fn_record_checkout_recovery_refund`, y la valla del reembolso de disputa (`fn_start_dispute_refund`)."
- **S4**: "El drop de columnas, el routing de eventos de reembolso en `stripe-webhooks`, `resolve-dispute-refund` y `checkout-recovery-worker`."
- **S5**: "Las filas de la tabla de mapeo TLC y el harness `scripts/verify/test-shipment-lifecycle-model.ts`."
- **S6**: "Las pérdidas (loss columns) NO se tocan en #648: las elimina #647."
- **S7**: "**Done when** each refund attempt and review is its own row, the compensation state exists once, and the cancellation and checkout recovery tests pass."
- **S8**: "El diseño está aprobado: si al implementar algo no cierra, no lo cambies en silencio; anotalo y avisame al final."
- **S9**: "Test primero. Verificá con lo que pide AGENTS.md para dinero y SQL: pgTAP (`bun run test:db`), Bruno contra el stack local, el loop local de pagos con Stripe, y TLC más el harness."
- **S10**: "Antes de cada PR: pasada propia de casos borde (montos en 0, reintentos, datos desconocidos, correcciones, concurrencia y orden de locks) y `assess` con el ítem correspondiente cuando el commit toca dinero."
- **S11**: "Commits de unas 400 líneas contando los generados; el SQL en commits propios, aparte de las Edge Functions y la UI."

## Tasks

Two PRs, each one consistent on its own, because `deploy-staging` deploys `main` after every merge (L3).

PR A, the cancellation records (SQL, tests, TLC; no Edge Function changes, because every cancellation RPC keeps its signature and response fields):

- [x] T1 S1, S7, S9: `public.refunds`, `internal.refund_events`, `internal.fn_append_refund_event`, the cancellation refund writers and the readers of the refund columns. Route: `gentle-ai-worker` (L4). Commits: 78ec534a, b67536c3, e45ddfdd. Checked by the worker (L5), reviewed by the parent (L7).
- [x] T2 S2, S7, S9: carrier cancellation, review, late carrier activity, escalation and resolution tables with their writers and readers. Route: `gentle-ai-worker`. Commits: 6ab6472b, 7de208f0, 74d11f7d (L8).
- [x] T3 S4, S6: drop the moved columns of `shipment_cancellation_operations` (losses stay). Route: `gentle-ai-worker`, in the T2 commits (L4, L8).
- [x] T4 S5: TLC mapping rows, "Synced against" line, the harness, and a TLC run. Route: `gentle-ai-worker`. Commit: 306d224d (L8).
- [ ] T4b S9: the local e2e specs and the `verify-selene` feature note that still read dropped columns, then the remaining checks: `bun run test:e2e:local`, Bruno `bun run api:test` on the local stack, and the weekly harness group. Route: `gentle-ai-worker` (L8). Commits: f120643d, d9d06d9d, a69f9d1d, and the reset gotcha in the `verify-selene` skill (L9).
- [x] T5a S10, S11: plan the rebuild of PR A as small commits from `origin/main` (L11): list every commit with its functions and estimated changed lines in this document, then the chained PRs they form. Route: inline. Plan below; ordering rules in L14.

  Estimates count every changed line: generated (the `declarative sync` migration rewrites each touched function in full, so it is about the length of the function files; `packages/types/src/database.types.ts`) plus authored (schema files, pgTAP, harnesses, e2e). Each commit is measured with `git diff --cached --shortstat` before it is made, and gets its native review before the next one lands.

  Records (new tables and helpers; no existing function changes):

  | ID  | Commit                                                                                                                                   | Est. lines |
  | --- | ---------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
  | P1  | `refund_status` and `refund_purpose` enums, `public.refunds`, `internal.fn_guard_refund_mutation`, records and grant tests               | 330        |
  | P2  | `internal.refund_events`, `internal.fn_prevent_refund_event_mutation`, a statement trigger that refuses `TRUNCATE` (L12), tests          | 300        |
  | P3  | `internal.fn_append_refund_event` and `refund_append_event.test.sql` (one function and its test; over 400 because the test is 213 lines) | 480        |
  | P4  | `shipment_refund_escalations`, `shipment_refund_resolutions`, `internal.fn_prevent_shipment_refund_resolution_mutation`, tests           | 380        |
  | P5  | `shipment_cancellation_reviews`, `internal.fn_guard_shipment_cancellation_review_mutation`, tests                                        | 300        |
  | P6  | `shipment_carrier_cancellations`, `internal.fn_assert_shipment_carrier_balance`, tests                                                   | 300        |
  | P7  | `shipment_late_carrier_activities`, tests                                                                                                | 250        |

  Writers write both (each writer writes the old operation columns and the new table):

  | ID  | Commit                                                                                                                                                           | Est. lines |
  | --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
  | P8  | `fn_record_shipment_cancellation_refund`: `p_stripe_event_id`, `p_stripe_created`, `internal.fn_append_refund_event`; a resolved operation appends nothing (L12) | 320        |
  | P9  | `fn_apply_shipment_cancellation_refund_event`, same arguments; `refund_records_edge_cases.test.sql` (L12)                                                        | 420        |
  | P10 | Escalation and resolution: `fn_escalate_shipment_cancellation`, `fn_resolve_shipment_cancellation_refund`                                                        | 380        |
  | P11 | Carrier: `fn_record_shipment_carrier_cancellation`, with `internal.fn_assert_shipment_carrier_balance`                                                           | 260        |
  | P12 | Reviews: `fn_mark_shipment_cancellation_review`, `fn_resolve_shipment_cancellation_review`, with `internal.fn_assert_shipment_carrier_balance`                   | 350        |
  | P13 | Late activity: `fn_record_tracking_event`, `fn_acknowledge_shipment_late_carrier_activity`                                                                       | 400        |

  Readers read the new tables (each reader is rewritten once, in its final form):

  | ID  | Commit                                                                                                            | Est. lines |
  | --- | ----------------------------------------------------------------------------------------------------------------- | ---------- |
  | P14 | `fn_close_account`                                                                                                | 330        |
  | P15 | `fn_cancel_shipment`, `fn_complete_overdue_payout_refund`                                                         | 420        |
  | P16 | `fn_claim_overdue_payout_refund`, `fn_start_shipment_cancellation_refund`                                         | 320        |
  | P17 | `fn_claim_shipment_cancellation`, `fn_get_shipment_carrier_cancellation`, `fn_list_shipment_cancellation_reviews` | 330        |
  | P18 | `fn_get_shipment_cancellation_summary`, `fn_get_shipment_cancellation_recovery`, `fn_lease_overdue_refund_replay` | 300        |
  | P19 | `fn_list_shipment_refund_problems`, `fn_list_shipment_late_carrier_activity`                                      | 250        |
  | P20 | Harnesses and local e2e specs of refunds, escalations and resolutions read the new tables (test only)             | 250        |
  | P21 | Harnesses and local e2e specs of carrier, review and late activity read the new tables (test only)                | 250        |

  Old columns dropped (the writers stop writing them; pgTAP fixtures that insert them move in the same commit):

  | ID  | Commit                                                                                                                      | Est. lines |
  | --- | --------------------------------------------------------------------------------------------------------------------------- | ---------- |
  | P22 | The four refund columns, their unique index, CHECKs and `refund_resolution_status`; P8 and P9 writers in final form         | 350        |
  | P23 | Escalation and resolution columns; P10 writers in final form                                                                | 300        |
  | P24 | Carrier cancellation columns and the carrier balance CHECKs; P11 writer in final form                                       | 200        |
  | P25 | Review columns; P12 writers in final form                                                                                   | 250        |
  | P26 | Late activity columns and `late_activity_after_start`; P13 writers in final form                                            | 250        |
  | P27 | Two-session lock-order harness in `scripts/verify/` and its `run-harnesses.ts` entry (L12, test only)                       | 150        |
  | P28 | TLC mapping rows and "Synced against" line, `scripts/verify/test-shipment-lifecycle-model.ts`, `verify-selene` notes (docs) | 60         |

  About 8,500 changed lines in 28 commits, more than the 8,158 of the first build, because each writer is rewritten twice (L14). Stacked PRs to `main` of about 400 authored lines each (L15): A1 P1-P3, A2 P4-P7, A3 P8-P9, A4 P10-P13, A5 P14-P16, A6 P17-P19, A7 P20-P21, A8 P22-P23, A9 P24-P26, A10 P27-P28. A PR boundary moves when the measured authored lines say so.

- [ ] T5 S10: PR A as chained PRs: rebuild each commit, native review before the next, edge-case pass, CodeRabbit, merge after approval. Route: inline and `gentle-ai-worker` per commit.

PR B, checkout recovery and dispute refunds (SQL, then Edge Functions):

- [ ] T6 S3, S7: `internal.payment_recoveries` and its writers, `fn_finalize_checkout_recovery` and `fn_record_checkout_recovery_refund`. Route: inline. Commit: pending.
- [ ] T7 S3: `fn_record_dispute_refund` new arguments and `fn_start_dispute_refund` with the dispute fence. Route: inline. Commit: pending.
- [ ] T8 S4: `stripe-webhooks` refund routing by owner, `resolve-dispute-refund`, `checkout-recovery-worker`, the shared recovery refund helper. Route: inline. Commit: pending.
- [ ] T9 S4: drop the compensation columns of `orders` and `internal.checkout_recovery_shells`, and the refund id columns that move to `refunds`. Route: inline. Commit: pending.
- [ ] T10 S10: PR B, as T5. Route: inline.

## Log

- **L1** (2026-11-28, maintainer, verbatim):

  > Arrancamos #648, ítem 4 del roadmap #644: historial de reembolsos y cancelaciones.
  > Es el primero de los ítems de código del núcleo de dinero. El orden aprobado es
  > #648 → #647 → #649 → #574 → #639 → #650. El diseño ya está aprobado y mergeado
  > (#742 y #753, `docs/specs/money-core.md`), y #646 está cerrado.
  >
  > Antes de empezar:
  >
  > - Leé en Engram `odd/money-core-design/tasks` y el último resumen de sesión.
  > - Leé `docs/specs/money-core.md` completo. Para #648 importan sobre todo:
  >   "Refund and cancellation records", "Code path changes" (las filas de #648, el
  >   routing del webhook, los registros de reembolso de disputa y de recuperación,
  >   "Edge cases of the new paths"), "Effect on the TLC model" e "Implementation order"
  >   (los cortes sugeridos para #648). El diseño está aprobado: si al implementar algo
  >   no cierra, no lo cambies en silencio; anotalo y avisame al final.
  > - Leé `docs/specs/shipment-cancellation-coordination.md`: sus reglas (un solo
  >   subsistema de reembolsos, el lock del envío primero, la valla `external_started_at`,
  >   la recuperación en tres pasos) siguen vigentes.
  > - Leé los issues abiertos que tocan el módulo (`gh issue list --search refund`,
  >   `--search cancellation`) y los advisories en borrador, y decime cuáles cubre #648.
  >
  > Dónde trabajar:
  >
  > - Worktree C:/dev/School-portal-worktrees/money-core (limpio). Rama nueva desde main:
  >   git fetch && git switch -c feat/refund-cancellation-history origin/main
  > - Feature document nuevo: `odd/tasks/refund-cancellation-history.md`, con su espejo
  >   en Engram.
  >
  > Qué incluye #648 (detalle en la spec):
  >
  > - `public.refunds` + `internal.refund_events` + `internal.fn_append_refund_event`,
  >   y los escritores de reembolsos de cancelación.
  > - Tablas hijas: carrier cancellation, reviews, late carrier activity, escalations,
  >   resolutions, con sus escritores y lectores.
  > - `internal.payment_recoveries`, los argumentos nuevos de `fn_finalize_checkout_recovery`
  >   y `fn_record_dispute_refund`, `fn_record_checkout_recovery_refund`, y la valla del
  >   reembolso de disputa (`fn_start_dispute_refund`).
  > - El drop de columnas, el routing de eventos de reembolso en `stripe-webhooks`,
  >   `resolve-dispute-refund` y `checkout-recovery-worker`.
  > - Las filas de la tabla de mapeo TLC y el harness
  >   `scripts/verify/test-shipment-lifecycle-model.ts`.
  > - Las pérdidas (loss columns) NO se tocan en #648: las elimina #647.
  >
  > Cómo quiero que trabajes:
  >
  > - Vos decidís cómo dividir y si algo queda para otra sesión. Avisame tu predicción.
  >   Commits de unas 400 líneas contando los generados; el SQL en commits propios,
  >   aparte de las Edge Functions y la UI.
  > - Las decisiones técnicas las tomás vos y las anotás en el Log con su porqué.
  >   Las preguntas que necesiten mi opinión, juntas al final.
  > - Test primero. Verificá con lo que pide AGENTS.md para dinero y SQL: pgTAP
  >   (`bun run test:db`), Bruno contra el stack local, el loop local de pagos con Stripe,
  >   y TLC más el harness. Usá el skill `verify-selene`.
  > - Antes de cada PR: pasada propia de casos borde (montos en 0, reintentos, datos
  >   desconocidos, correcciones, concurrencia y orden de locks) y `assess` con el ítem
  >   correspondiente cuando el commit toca dinero.
  > - Arreglá dentro del PR cada hallazgo correcto de CodeRabbit; respondé y resolvé
  >   cada hilo. Si aparecen hallazgos del módulo de disputas que no sean parte de #648,
  >   no los parches: anotalos en el roadmap #261 con su ítem (#263, #264, ...) y
  >   resolvé el hilo (regla L22 de `odd/tasks/money-core-design.md`).
  > - Si te apruebo el PR, mergealo vos.
  >
  > Coordinación con otras sesiones:
  >
  > - Mirá quién está activo con `orchestrator_list`.
  > - Avisá antes de Docker, un START de review nativo, un pre-push o un merge a main,
  >   y acordá el orden de merges.
  > - deploy-staging falló dos veces el 28/11 con 502 de Supabase. Otra sesión abrió
  >   `ci/deploy-retry`: si sigue abierto, preguntá su estado antes de mergear.
  >
  > Cosas técnicas que ya aprendimos:
  >
  > - Los subagentes necesitan `workspace_root` apuntando al worktree. Los exploradores
  >   no tienen shell: corré vos los `gh`.
  > - El guard `scripts/guards/agent-instructions.test.ts` rechaza `ruta:línea` en docs
  >   y exige que todo token con barra entre backticks sea una ruta que existe.
  > - `supabase test db <archivo>` en Windows no resuelve `\ir`: para un pgTAP suelto,
  >   incrustá el fixture en una copia temporal.
  > - No uses `sed -i` con patrones complejos sobre el documento de la feature: una vez
  >   lo vació. Usá la herramienta de edición.
  > - Al abrir un Finding, buscá también el roadmap dueño del área y nombralo (#752).
  > - Antes de un START de review nativo, chequeá que
  >   `GENTLE_PI_CANDIDATE_WINDOWS_PROBE_TIMEOUT_MS` sea 60000 y que no corra un stack,
  >   Bruno, test:db ni e2e.
  >
  > Al cerrar: actualizá Engram, la Bitácora del vault y el resumen de sesión.

- **L2** (2026-11-28, issues this work covers): #749 (dispute refund failures never recorded) is fixed by T7 and T8, except its manual repayment, which belongs to #262. #659 (the record RPC accepts `succeeded` to `failed` after cancellation without a notice) is in the rewritten function but the design does not change that rule, so it stays open. #617 (recovery reads at most 1000 refunds) is not fixed in the cancellation callers, but the new `charge_already_refunded` lookup of `resolve-dispute-refund` pages through every refund so it does not repeat it. #741 (dispute refund amount) is not covered: #648 stores the amount and keeps today's basis. Related and not covered: #402, #589, #101, #616. No draft advisory is covered.
- **L3** (2026-11-28, decision): two PRs instead of one. `deploy-staging` deploys `main` after every merge, so a merged PR must never leave an RPC whose Edge Function caller still passes the old arguments. PR A changes only cancellation SQL whose RPC signatures and response fields stay the same, so no Edge Function changes with it. PR B carries every signature change (`fn_record_dispute_refund`, `fn_finalize_checkout_recovery`, `fn_upsert_checkout_recovery_shell`) together with its callers. `ci/deploy-retry` merged as #756 before this work started.
- **L4** (2026-11-28, decisions for T1 and T2, technical):
  - Each lifecycle's old columns are dropped in the task that moves them (refund columns in T1, the rest in T2), not in a later drop slice. PL/pgSQL bodies are not checked against columns when they are created, so a reader missed by grep would read `NULL` from a kept dead column and pass silently; with the column gone it fails its test. T3 then only checks that the operation has its 12 kept columns plus `label_cost_loss_cents` (S6).
  - A CHECK that crosses lifecycles (`refund_resolution_status`, `carrier_balance_consistent`, `carrier_balance_no_loss`, `late_activity_after_start`) moves into its writer under the operation lock in the task that splits its columns, as the design says.
  - `public.refunds.payment_recovery_id` and the `checkout_recovery` owner rule of its CHECK are added in T6 with `internal.payment_recoveries`; the `refund_purpose` enum has all four values from T1.
  - `fn_record_shipment_cancellation_refund` and `fn_apply_shipment_cancellation_refund_event` gain `p_stripe_event_id text DEFAULT NULL` and `p_stripe_created timestamptz DEFAULT NULL` in T1. Existing callers keep working with named arguments, and T8 only has to pass them from the webhook. The design says each RPC passes the event id to `internal.fn_append_refund_event` but does not fix the signature.
  - Context backstop reached (153k tokens) before T1, so T1 and T2 go to `gentle-ai-worker` one after the other; they rewrite the same functions, so they are not independent.
- **L5** (2026-11-28, T1 worker evidence, not yet reviewed by the parent): three local commits, nothing pushed. 78ec534a (634 lines): enums `refund_status` and `refund_purpose`, `public.refunds`, `internal.refund_events`, guard triggers, `refund_records.test.sql` (35). b67536c3 (478 lines): `internal.fn_append_refund_event`, `refund_append_event.test.sql` (39). e45ddfdd (1863 lines, 1226 of them the generated migration): both cancellation writers gain `p_stripe_event_id` and `p_stripe_created`; `fn_cancel_shipment`, `fn_complete_overdue_payout_refund`, `fn_resolve_shipment_cancellation_refund`, `fn_lease_overdue_refund_replay`, `fn_close_account`, `fn_list_shipment_refund_problems`, `fn_get_shipment_cancellation_summary`, `fn_get_shipment_cancellation_recovery`, `fn_list_shipment_late_carrier_activity` read `refunds`; the four refund columns, their unique index and CHECKs are dropped; 10 pgTAP files and 8 harnesses rewritten. RED observed for each commit. GREEN: `bun run test:db` 97 files, 3555 tests; `db:schema:check` matches; Squawk 0 issues; typecheck and lint 0 errors; `bun test scripts/verify scripts/guards` 195 pass; the changed harnesses pass on the local stack, the lifecycle model harness catches mutants M1 to M4. Not run: `scripts/verify/test-shipment-cancellation-coordination.ts` (needs `db:test:up`), Bruno (no request reads a dropped column).
  - `fn_append_refund_event(p_stripe_refund_id, p_stripe_payment_intent_id, p_amount_cents, p_purpose, p_status, p_recorded_by, p_shipment_id, p_cancellation_operation_id, p_dispute_id, p_failure_reason, p_stripe_event_id, p_stripe_created)` with OUT `refund_id`, `status`, `failure_reason`, `status_updated_at`, `changed`; SECURITY INVOKER, executable only by `postgres`. T6 adds `p_payment_recovery_id DEFAULT NULL`.
  - Gaps to report to the maintainer (S8): the half of the `refund_resolution_status` CHECK that refused a refund on an operation already resolved without one is now `REFUND_RESOLUTION_STATUS` (SQLSTATE 23514) raised by the writer; new error codes `REFUND_IDENTITY_MISMATCH`, `REFUND_EVENT_MISMATCH`, `REFUND_PURPOSE_MISMATCH`, `INVALID_RECORDED_BY`, `INVALID_REFUND_PURPOSE`, `INVALID_STRIPE_EVENT_ID`; a repeated Stripe event id appends nothing even if its status would move the refund; `REFUND_ID_ALREADY_LINKED` now checks refunds of every purpose; `status_updated_at` is the recording time, `stripe_created` lives on the event; readers take the operation's newest refund, exact while `REFUND_ID_MISMATCH` keeps one per operation.
  - Native review risk: e45ddfdd is 1863 lines and cannot split without breaking its tests. If native review stops with `lens_context_budget_exceeded`, review it as its own candidate or ask the maintainer.
- **L6** (2026-11-28, maintainer): "master cunado puedas porfa paras, osea no interrumpas nada, nomas cuando veas la posibilidad de p[arar, paras y me avisas, ya que me ire a dormir." Stopped after T1. The local stack is stopped. Next: parent review of the T1 diff (review focus in L5), then T2 by a worker, then T3, T4, T5. The maintainer's limit for a session is about 30% of the context window.
- **L7** (2026-11-28, maintainer resumed: "master buen dia, te interrumpi, mala mia, puedes conntinuar."): branch updated from `main` (#757). Parent review of T1: `internal.fn_append_refund_event` follows the status machine table, dedupes event ids, checks identity and purpose against the operation source; `public.refunds` CHECKs and partial unique indexes match the design; `fn_record_shipment_cancellation_refund` keeps the frozen-request checks and `REFUND_ID_MISMATCH` under the shipment then operation lock; the migration drops the old overloads and the four columns with Squawk reasons. No change needed. T2, T3 and T4 go to one worker in sequence (context backstop at 20%), each its own commit.
- **L8** (2026-11-28, T2 to T4 worker evidence): 6ab6472b carrier cancellations and reviews (2149 lines, migration 1048), 7de208f0 late carrier activity (700), 74d11f7d escalations and resolutions (1991, migration 1297), 306d224d TLC mapping rows. The operation keeps its 12 columns plus `label_cost_loss_cents` (checked on the local database). New internal helpers: `fn_guard_shipment_cancellation_review_mutation`, `fn_prevent_shipment_refund_resolution_mutation`, `fn_assert_shipment_carrier_balance`. Checks: `bun run test:db` 100 files, 3629 tests; schema check matches; Squawk 0 issues; typecheck and lint 0 errors; `bun test scripts/verify scripts/guards` 195 pass; `bun scripts/verify/run-harnesses.ts --group pr` 16 passed; lifecycle model harness catches M1 to M4; TLC "No error has been found", 7,734,450 distinct states, depth 31, 9 invariants and 2 properties. RED observed for each new records pgTAP file.
  - Gaps to report (S8): the cross-lifecycle CHECKs are enforced only by the writers, through `internal.fn_assert_shipment_carrier_balance` (raises `CARRIER_BALANCE_CONSISTENT` or `CARRIER_BALANCE_NO_LOSS`, SQLSTATE 23514); several CHECK failures became `NOT NULL` failures (23502); child foreign keys use `ON DELETE RESTRICT`, which the design does not name; `fn_record_tracking_event` now locks the operation row on every scan of a shipment with an operation (order stays shipment, then operation); the resolution's `refund_id` is the operation's newest refund at resolve time.
  - Left over and in scope (T4b): the local e2e specs for carrier reviews, late carrier activity, refund problems and overdue payouts still select dropped columns, and their cleanup `DELETE` of operations is now refused by the child foreign keys and final-row triggers; the `verify-selene` feature note for admin refund problems names `refund_resolved_*`. Native review risk: two commits near 2000 lines.
- **L9** (2026-11-28, T4b evidence): the local e2e specs read the new tables; cleanup deletes carrier, late activity and escalation rows and their operation, and keeps an operation that has a refund, review or resolution (their triggers refuse `DELETE`), so every `bun run test:e2e:local` needs `supabase db reset` first and a rerun without it fails with `E2E_FIXTURE_LEFTOVER`; the `verify-selene` skill now says so. `scripts/verify/test-shipment-transfer-coordination.ts` loads the new carrier and review tables. Results: `test:e2e:local` 8 passed; Bruno `api:test` 765 of 766 tests, the one failure is `functions/cron-health-service-role`, unrelated and already Finding #671 (commented); weekly harness group 6 passed; lint and typecheck 0 errors; `format:check` clean; `bun test scripts/guards` 139 pass.
- **L10** (2026-11-28, `assess` on `origin/main..HEAD`, item 1 escalated): risk high, review due, independent verifier required, 90 paths, 8,158 changed lines (about 4,650 generated: migrations and `packages/types/src/database.types.ts`; about 3,500 authored). Agent mistake: the work was planned as tasks instead of commits with their estimated size, and worker commits of 1,863, 2,149 and 1,991 lines were stacked on unreviewed SQL commits, against the process decided in #573 on 2026-11-14 (commented there). Native review cannot take those candidates; part of the cause is Gentleman-Programming/gentle-ai#4880 (generated files count in the lens budget), part is the commit plan.
- **L11** (2026-11-28, maintainer decision, after asking whether the 400-line rule was his or Gentle's: it is Gentle's, and the repository only repeats it): "A: rehacerlo en commits chicos (lo que recomienda Gentle)". PR A is rebuilt from `origin/main` as small commits, each with its native review before the next one lands, delivered as chained PRs. The current history stays on the local branch `refund-history-reference` (8077812b) as the reference: its final code passed every check in L5, L8 and L9 and is what the rebuild must reach. Rules for the rebuild: the feature document lists each planned commit with its estimated changed lines (generated files included) before it is written; `git diff --cached --shortstat` before every commit; one migration per small group of functions; while a lifecycle is moving, its writers write both the old columns and the new table so every commit passes its tests, and the old columns are dropped last; no commit lands on top of an unreviewed SQL commit; the handoff of every worker repeats these rules.
- **L12** (2026-11-28, independent verifier `gentle-ai-verify` on the reference code 8077812b, in place, no copy): no blockers. `db:schema:check` matches; `test:db` 100 files, 3629 tests; `run-harnesses.ts --group pr` 16 passed; typecheck 0 errors; guards 139 pass. Verdicts: S1, S2, S5, S6 pass; S7 pass for the cancellation side; S8 partial; S9 partial; S11 fail (L10, L11). Its probes confirmed the lock order (a two-session probe: a second writer waits on `shipments` and ends `completed` with 1 refund and 2 events), the frozen request checks, `unchanged`/`after_resolution` on resolved operations, and that no RPC changed its response keys or `RETURNS` clause. The rebuild must also do:
  - Run the local Stripe payments loop (`supabase/functions/AGENTS.md`, "Local payments loop"), because `stripe-webhooks` calls the rewritten `fn_apply_shipment_cancellation_refund_event`; nobody ran it (S9). Also rerun Bruno, `test:e2e:local` and TLC on the rebuilt code.
  - Design gap to fix, not to keep: a direct `fn_record_shipment_cancellation_refund` call on an operation escalated and resolved without a refund raises `REFUND_RESOLUTION_STATUS`, while the design says a report on a resolved operation appends nothing ("Refund status machine"). Make it return `changed: false` and append nothing, as the apply path returns `after_resolution`.
  - Cheap hardening: `internal.refund_events` refuses `TRUNCATE` too (a statement trigger), as the ledger design does.
  - Logged as accepted: carrier cancellation and late activity rows are written once only by their writers (the design asks for no trigger); `p_stripe_event_id` is passed by no caller until T8.
  - Add the verifier's edge-case test as `supabase/tests/database/refund_records_edge_cases.test.sql` (watch it fail first where it can) and a two-session lock-order harness in `scripts/verify/` (a holds the record call open; b's apply and escalate fail with `55P03` on `shipments`; after a commits, b ends `completed` with 1 refund and 2 events). Draft of the test, not yet run:

    ```sql
    -- Edge cases of cancellation refund records (#648): redelivered events, corrections,
    -- foreign event or refund ids, a 0 amount, and an escalated operation resolved without a refund.
    begin;
    select plan(9);
    \ir ../fixtures/money.psql
    select pg_temp.money_user(94001); select pg_temp.money_user(94002); select pg_temp.money_user(94003, 'admin');
    select pg_temp.money_shipment(94201, 94101, 94001, 94002, 'paid');
    select pg_temp.money_shipment(94202, 94102, 94001, 94002, 'paid');
    select pg_temp.money_shipment(94203, 94103, 94001, 94002, 'paid');
    create function pg_temp.start_cancel(p_n integer) returns void language plpgsql as $$
    declare v_ship public.shipments%rowtype; v_buyer uuid; v_claim jsonb;
    begin
      select * into v_ship from public.shipments where id = pg_temp.mu(p_n);
      select buyer_id into v_buyer from public.orders where id = v_ship.order_id;
      v_claim := public.fn_claim_shipment_cancellation(v_ship.id, v_ship.order_id, v_buyer, 'buyer', 'Changed my mind');
      perform public.fn_start_shipment_cancellation_refund(v_ship.id, (v_claim->>'claim_token')::uuid,
        jsonb_build_object('payment_intent', v_ship.stripe_payment_intent_id, 'amount', 11000, 'reason', 'requested_by_customer',
          'metadata', jsonb_build_object('shipment_id', v_ship.id::text, 'order_id', v_ship.order_id::text,
            'caller_role', 'buyer', 'reason', 'Changed my mind', 'seguro_share_cents', 500)), 0);
    end $$;
    create function pg_temp.ev(p_n int, p_refund text, p_status text, p_evt text, p_amount bigint default 11000)
    returns jsonb language sql as $$
      select public.fn_apply_shipment_cancellation_refund_event(pg_temp.mu(p_n), p_refund,
        (select stripe_payment_intent_id from public.shipments where id = pg_temp.mu(p_n)), p_amount, p_status,
        case when p_status = 'failed' then 'expired_or_canceled_card' end, p_evt, null) $$;
    create function pg_temp.events(p_n int) returns bigint language sql as $$
      select count(*) from internal.refund_events e join public.refunds r on r.id = e.refund_id
      where r.cancellation_operation_id = pg_temp.mu(p_n) $$;
    select set_config('request.jwt.claims', '{"role": "service_role"}', true);
    select pg_temp.start_cancel(94101); select pg_temp.start_cancel(94102); select pg_temp.start_cancel(94103);

    select pg_temp.ev(94101, 're_e1', 'succeeded', 'evt_e1');
    select is(pg_temp.ev(94101, 're_e1', 'succeeded', 'evt_e1')->>'outcome' || ':' || pg_temp.events(94101),
      'unchanged:1', 'a redelivered event appends nothing');
    select is(pg_temp.ev(94101, 're_e1', 'failed', 'evt_e2')->>'outcome'
        || ':' || (select status::text from public.shipments where id = pg_temp.mu(94101)) || ':' || pg_temp.events(94101),
      'failed_after_cancellation:cancelled:2', 'succeeded to failed after cancellation appends one event and keeps the shipment cancelled');
    select pg_temp.ev(94101, 're_e1', 'failed', 'evt_e2');
    select is((select count(*) from public.notifications where event_kind = 'shipment.refund_failed'
        and event_payload->>'shipment_id' = pg_temp.mu(94101)::text), 1::bigint, 'a redelivered failure adds no second notice');
    select is(pg_temp.ev(94101, 're_e1', 'succeeded', 'evt_e3')->>'refund_status' || ':' || pg_temp.events(94101),
      'failed:2', 'a backward report after failed appends nothing');
    select throws_ok($$select pg_temp.ev(94102, 're_e2', 'pending', 'evt_e1')$$, 'P0001', 'REFUND_EVENT_MISMATCH',
      'an event id of another refund is refused');
    select is((select count(*) from public.refunds where cancellation_operation_id = pg_temp.mu(94102)), 0::bigint,
      'the refused event left no refund row');
    select throws_ok($$select pg_temp.ev(94102, 're_e1', 'pending', null)$$, 'P0001', 'REFUND_ID_ALREADY_LINKED',
      'a refund of another operation is refused');
    select throws_ok($$select pg_temp.ev(94102, 're_e3', 'pending', null, 0)$$, 'P0001', 'REFUND_AMOUNT_MISMATCH',
      'a 0 amount never matches the frozen request');
    select public.fn_escalate_shipment_cancellation(pg_temp.mu(94103), 'refund_not_found');
    select public.fn_resolve_shipment_cancellation_refund(pg_temp.mu(94103), pg_temp.mu(94003), 'SPEI-1');
    select is(pg_temp.ev(94103, 're_e4', 'succeeded', 'evt_e4')->>'outcome'
        || ':' || (select count(*) from public.refunds where cancellation_operation_id = pg_temp.mu(94103)),
      'after_resolution:0', 'an event after a resolution without a refund records nothing');
    select * from finish();
    rollback;
    ```

  - The verifier's probe left fixture rows in this worktree's local database: run `supabase db reset` before the next local run.
- **L13** (2026-11-28, maintainer): the `AGENTS.md` rule that prevents L10 (plan commit sizes in the feature document, review each money or SQL commit before the next lands) goes to another session through #573; the decision is commented there. Session stopped here near the 30% context limit. Next session: T5a, then T5 (L11, L12), from `refund-history-reference`.
- **L14** (2026-11-28, T5a decisions, technical): `origin/main` at #760, which added the `AGENTS.md` rule of L13 (#573): no commit lands on a money or SQL commit before its native review; if the review cannot run, the next unit stays uncommitted; if it fails, report and ask. The rebuild starts at `feat/refund-history-a1` from that commit, with this document taken from `refund-history-reference`.
  - Order: records, then writers write both, then readers, then drops. A writer is rewritten twice (writing both, then final at its drop) and a reader once, in its final form. Moving one lifecycle at a time, as the first build did, would rewrite the functions that touch several lifecycles (`fn_cancel_shipment`, `fn_close_account`, `fn_complete_overdue_payout_refund` and others) once per lifecycle.
  - A writer that reads another lifecycle reads its new table when that lifecycle's writers already write both, and its old columns otherwise. Refunds move before escalations and resolutions because a resolution stores the operation's newest refund id (L8), which needs `public.refunds` filled: P8 and P9 read resolutions from the old columns, P10 reads refunds from the new table. At the drops the same order holds: P22 drops the refund columns (after P21 nobody reads them), and P22 puts P8 and P9 in final form, reading resolutions from the new table that P10 fills. Carrier cancellations move before reviews (P11, P12) for the same reason.
  - A CHECK that crosses lifecycles is dropped with the first of its columns, so its writer check must exist by then: `fn_record_shipment_carrier_cancellation` calls `internal.fn_assert_shipment_carrier_balance` from P11, `fn_resolve_shipment_cancellation_review` from P12, and `fn_complete_overdue_payout_refund` from P15, before P24 drops the carrier balance CHECKs. P22 drops `refund_resolution_status`; P8 and P9 already enforce it.
  - Harnesses and local e2e specs that only read the moved data switch in P20 and P21, while both copies exist, so the drop commits stay small. pgTAP fixtures that insert old columns change with their drop.
  - Rejected: a trigger on the new tables that fills the old columns, so each writer is rewritten only once. Writers that read each other's lifecycles (P8, P9, P10; P11, P12) would need sync in both directions, and the trigger would be one more money path to test and then delete.
  - Native review: P3 (480), P9 (420) and P15 (420) are over 400; each is one behavior with its tests. If native review stops one with `lens_context_budget_exceeded`, split it there and update this table.
  - Prediction: about 28 native reviews, four to six sessions at the 30% context limit. PR B (T6 to T10) gets the same plan before its first commit.
- **L16** (2026-11-28, P1): commit f7ce4156, 472 changed lines (223 generated: the types of a new table are about 100 lines, which the T5a estimates left out; P2, P4 to P7 grow by that much). RED: `refund_records.test.sql` could not find `public.refunds`. GREEN: `test:db` 96 files, 3501 tests; schema check matches; Squawk 0 issues; typecheck and lint 0 errors. Native review (risk, reliability; item 1 escalated) approved, lineage `review-89d0f311e8ccf8ad`, with three advisories that P2 takes: `TRUNCATE` is refused on `public.refunds` too, not only on `internal.refund_events` (the table is kept forever); the one-live-refund-per-dispute assertions select by `pg_temp.mu()` and check the affected row count instead of a fixed dispute UUID; and positive cases for the allowed projection updates (`status`, `failure_reason` on a failed refund, `status_updated_at`).
- **L17** (2026-11-28, P2): commit c54118a8, 258 changed lines (no generated types: `refund_events` is in `internal`). Adds `internal.fn_refuse_refund_truncate` and a `BEFORE TRUNCATE` statement trigger on `public.refunds` and `internal.refund_events` (L12, L16); the P1 advisories are in `refund_records.test.sql`. A reference RLS assertion sorted `string_agg` by a constant and now sorts by table name. The refunds `TRUNCATE` test uses `CASCADE`, because the `refund_events` foreign key stops a plain `TRUNCATE` before the trigger runs. RED: 4 files failed on the missing table. GREEN: `test:db` 96 files, 3515 tests; dropping both triggers fails tests 39 and 40. Native review (risk, reliability; item 1) approved with no findings, lineage `review-cf14f3c7cd9226ee`.
- **L20** (2026-11-28, P4 and stop point): PR A1 is #762; CI green, CodeRabbit "No actionable comments", waiting for the maintainer's approval. P4 is commit 7485e96b on `feat/refund-history-a2` (PR A2, stacked on A1), 399 changed lines (102 generated). Its three schema files are identical to the reference, and no existing column or function changed. RED: four files failed on the missing tables. GREEN: `test:db` 98 files, 3580 tests. Native review (risk, reliability; item 1) approved, lineage `review-0927837320551399`, with two advisories for the next commit (P4b, before P5):
  - `shipment_refund_escalations` and `shipment_refund_resolutions` also refuse `TRUNCATE`, like `refunds` and `refund_events`. Decision: every kept-forever cancellation record table refuses `TRUNCATE`; P5, P6 and P7 add the same trigger to the review, carrier and late activity tables. `internal.fn_refuse_refund_truncate` already names the table in its message; P4b decides whether a neutral name such as `internal.fn_refuse_record_truncate` reads better, while nothing else uses it yet.
  - `string_agg(... order by 1)` orders by a constant. The reference repeats it in `shipment_refund_escalation_records.test.sql` (fix in P4b) and `shipment_carrier_review_records.test.sql` (fix in P5 or P6): sort by the relation name. Every worker handoff says to check for it.
  - Assertions that P4 deferred, because they need writers or readers: `shipment_cancellation_refund_resolution`, `shipment_cancellation_refund_problems`, `overdue_payout_refund`, `overdue_refund_hardening`, and fixtures in `account_closure_blockers` and `shipment_cancellation_summary` (P10, P14 to P19).
  - Each branch of the chain gets its own local stack (stack mode is per branch): `feat/refund-history-a2` needed `supabase start`. The a1 and a2 stacks of money-core are both running; stop a1 after #762 merges.
  - The machine is shared with #450 (L18): announce to that session before any stack, `test:db`, full `bun test` (pre-push) or review START, and wait for its "done".
- **L21** (2026-11-28, P4b): commit 90ff3df5, 103 changed lines (no generated types). `internal.fn_refuse_refund_truncate` is now `internal.fn_refuse_record_truncate`, a neutral name for every kept-forever cancellation record table, because nothing outside the chain uses it yet; the migration drops the old function and recreates the `refunds` and `refund_events` triggers on the new one. `shipment_refund_escalations` and `shipment_refund_resolutions` get the same `BEFORE TRUNCATE` trigger, and `shipment_refund_escalation_records.test.sql` sorts its `string_agg` by relation name. RED: the two new `TRUNCATE` tests and the renamed grant test failed. GREEN: `db reset`, schema check matches, Squawk 0 issues, `test:db` 98 files, 3582 tests. Native review (risk, reliability; item 1) approved, lineage `review-e7c79890b3bb6e0e`, one advisory not taken: the migration revokes `EXECUTE` only from `PUBLIC` while the schema file also names `anon`, `authenticated` and `service_role`; the default privileges grant those roles nothing, `function_grants.test.sql` pins it, and the migration is what `declarative sync` generates, as in P2. Second look at the issue for the maintainer: report the S8 gaps with PR A3 instead of at the end; `shipment_refund_escalations` has no `UPDATE` or `DELETE` guard although it is history (the local e2e cleanup deletes it, L9), to check against the design in P10.
- **L23** (2026-11-28, P5): commit 8009802c, 364 changed lines (77 generated), by `gentle-ai-worker`; the parent staged and committed it (worker rules forbid git). `public.shipment_cancellation_reviews` and `internal.fn_guard_shipment_cancellation_review_mutation` as in the reference, plus the `TRUNCATE` trigger; `shipment_carrier_review_records.test.sql` holds the review part only, and P6 adds the carrier part. RED: 4 files failed on the missing table and function. GREEN: `test:db` 99 files, 3605 tests; schema check matches; Squawk 0 issues; typecheck 0 errors. Native review (risk, reliability; item 1) approved, lineage `review-0967e2b5b1e987a9`, two advisories: the same `PUBLIC`-only revoke as L21 (not taken, same reason); and the guard lets an open review change `shipment_id`, `reason`, `required_at` or `id`, although a review is history. Decision: take it in P5b, the guard allows an open review only to be resolved (the four resolution columns from NULL), with a test.
- **L24** (2026-11-28, updates after #763 and P5b): A1 merged `main` (7a49e800); 8c97cf2a renames its three migrations to 20261129030100-030300 and adds `20261129030625_refund_records_retention.sql` (the `Retention:` clause on `refunds` and `refund_events`); native review (risk, reliability; item 5) approved with no findings, lineage `review-700c544095e950e2`; pushed, pre-push `bun test` 5672 pass. A2 merged A1 (b5724cc6); f4eb16a3 renames P4, P4b and P5 to 20261129030700-030900 and adds `20261129031500_cancellation_records_retention.sql` for the escalation, resolution and review tables; `test:db` 101 files, 3630 tests; review approved with no findings, lineage `review-1b6b6c06445a4a16`. P5b is 96ba230d, 54 changed lines: the review guard lets an open review change only its four resolution columns (L23). RED: 4 new tests failed (3 later tests failed with them, because the review moved to another operation). GREEN: `test:db` 3634 tests. Review (risk, reliability; item 1) approved, lineage `review-78cb27c19b2f9bd8`, one advisory not taken: compare the whole row minus the resolution columns instead of naming four columns. The table has exactly those eight columns, and the named comparison reads more clearly; a column added later must also be added to the guard.
- **L25** (2026-11-28, #762 merged, P6, pause): the maintainer approved #762; merged as d9f0c8aa, `main` CI and `deploy-staging` passed, and the Supabase MCP shows `public.refunds`, `internal.refund_events`, both functions and both `TRUNCATE` triggers on the remote project (the rename to `fn_refuse_record_truncate` arrives with A2). #764 (#450) moved its migration to 20261129033258, after A1 and before P6, so A2 renumbers P4 to P5b again if #764 merges first. P6 is 77fe859d, 368 changed lines (33 generated), by `gentle-ai-worker`, committed by the parent: `public.shipment_carrier_cancellations` with the `TRUNCATE` trigger and `Retention:` clause, `internal.fn_assert_shipment_carrier_balance` identical to the reference, and `shipment_carrier_balance_assert.test.sql` calling the helper directly (11 tests), because nothing calls it until P11. RED: 5 files failed on the missing table and function. GREEN: `test:db` 102 files, 3656 tests; schema check matches; Squawk 0 issues; typecheck 0 errors. Native review (risk, reliability; item 1) approved, lineage `review-6794c99b2459c19a`, two advisories for the next session (P6b, before P7):
  - The carrier table says written once and kept forever but has no `UPDATE` or `DELETE` guard; L12 accepted that (the design asks for no trigger), and the local e2e cleanup deletes carrier and escalation rows (L9). Decide together with the escalation table (L21): a write-once guard on both, with the e2e cleanup changed to keep those rows, or keep L12 and say so in the comments.
  - 'the recorded time defaults to now' only checks NOT NULL; compare `recorded_at` with the transaction start and `clock_timestamp()`.
    Next: P6b, P7, update A2 from `main`, push, PR A2. The a1 stack can be stopped (A1 merged).
- **L26** (2026-11-29, maintainer decision, a change to the approved design under S8): "Agregar la guarda". P6b adds a row trigger that refuses `UPDATE` and `DELETE` on `shipment_carrier_cancellations` and `shipment_refund_escalations` (one guard function or one per table, the writer's choice), with pgTAP, and fixes the `recorded_at` default test (L25). This replaces the L12 acceptance for those two tables; `shipment_late_carrier_activities` (P7) gets the same decision applied to it: only its acknowledgement columns may change, once. The local e2e specs that P20 and P21 switch to the new tables keep those rows instead of deleting them, as they already do for refunds, reviews and resolutions (L9). The maintainer also chose a new session for P6b, P7 and PR A2, because this one is near the 30% context limit.
- **L27** (2026-11-29, #450 status): #764 merged as e520d68b with `20261129033258_webhook_dlq_purge.sql`, so updating A2 from `main` renumbers P4 to P6 (20261129030700-033300) after it. #450 T4 starts now: `shipments.closed_at`, a `BEFORE INSERT OR UPDATE OF status` trigger on `public.shipments`, and a purge of `shipment_tracking_events`; it does not touch `fn_record_tracking_event` or any #648 table. Told #450 that no #648 commit changes `shipments.sql` or the shipment status values (checked against the reference diff); writers keep setting `shipments.status` through the same RPCs, so its trigger fires as today.
- **L28** (2026-11-29, P6b and P7): P6b is d5a996d0, 94 changed lines (no generated types): `internal.fn_refuse_record_change`, one neutral row trigger function for both tables, refuses `UPDATE` and `DELETE` on `shipment_carrier_cancellations` and `shipment_refund_escalations` (L26), with two refusal tests per table; the `recorded_at` test and the same weak `escalated_at` test now check the value lies between the transaction start and `clock_timestamp()`. RED: the four refusal tests and the function count in `function_grants.test.sql` failed. GREEN: `test:db` 102 files, 3660 tests; schema check matches; Squawk 0 issues. Native review (risk, reliability; item 1) approved, lineage `review-98e7717e37fe6c79`, three advisories not taken: the `PUBLIC`-only revoke (same reason as L21); and the `DELETE` trigger would also fire on a cascade delete from a parent, but both foreign keys are `ON DELETE RESTRICT`, so no cascade reaches these rows. P7 is 76d49503, 345 changed lines (generated types included): `public.shipment_late_carrier_activities` as in the reference, plus the `TRUNCATE` trigger, the `Retention:` clause and `internal.fn_guard_shipment_late_carrier_activity_mutation`, which refuses `DELETE` and lets an unacknowledged row change only its three acknowledgement columns, once (L26); 8 new tests. RED: the test file failed on the missing table and the function count. GREEN: `test:db` 103 files, 3684 tests; schema check matches; Squawk 0 issues; typecheck 0 errors. Native review (risk, reliability; item 1) approved, lineage `review-ee51780a111edcaf`, one advisory not taken (the `PUBLIC`-only revoke again). The #450 session did not answer before either START; no other stack or `bun` process was running, so both STARTs went ahead with a message to it.
- **L29** (2026-11-29, A2 updated from `main`): merged `origin/main` with #764 (019a602b); e41e3423 renames P4 to P6 to 20261129033400-033900 after `20261129033258_webhook_dlq_purge.sql`, contents unchanged (the worker compared md5 hashes); P6b and P7 keep 20261130001041 and 20261130001339. `db reset`, schema check, `test:db` 104 files, 3696 tests, Squawk 0 issues in 8 files, types unchanged. Native review (risk, reliability; item 5) approved, lineage `review-07adabe08a5d5621`, one advisory: a database that already applied the old versions would run the renamed ones again. Not applicable: the Supabase MCP lists no A2 version on the remote (the newest is 20261129033258). The new #450 session (T4, branch `feat/table-retention-tracking`) waits for this push; its migration goes after 20261130001339 if A2 merges first, otherwise A2 renumbers after it.
- **L30** (2026-11-29, A2 merged and deployed): the maintainer merged #765 as b2a944fd. `main` CI and `deploy-staging` passed; the deploy dry run listed exactly the 8 A2 migrations, and the remote `schema_migrations` has 20261129033400 to 20261130001339. The #450 T4 migration (20261130002533) is newer than A2, so nothing renumbers. A3 (P8 and P9) starts on `feat/refund-history-a3` from `origin/main` b2a944fd.
- **L31** (2026-11-29, P8): merged `origin/main` with #767 (ab28bfea, the #450 migrations 20261130002533 and 20261130003510). P8 is a01553ff, 342 changed lines (233 authored, 109 generated), migration `20261130010417_cancellation_refund_records_both.sql`. `fn_record_shipment_cancellation_refund` writes both: the old refund columns as before and `public.refunds`/`internal.refund_events` through `internal.fn_append_refund_event`. It gains `p_stripe_event_id` and `p_stripe_created` (defaulted; the migration drops the 6-argument overload, so positional and named callers resolve to the new one; response keys and `RETURNS` unchanged). The old transition rule decides whether the append runs, and the old columns change only when the append reports `changed`, so a redelivered event id changes neither copy. L12 gap fixed: a resolved operation returns `changed: false` and appends nothing after the same validations. RED: the new `shipment_cancellation_refund_record_history.test.sql` failed 24 of 24, and a mutant (old body, new signature) failed 8 of its tests plus the `refund_resolution_status` CHECK (the L12 gap). GREEN after the merge: `db reset`, `test:db` 106 files, 3753 tests; schema and types checks match; Squawk 0 issues; typecheck 0 errors; `bun test scripts/verify scripts/guards` 195 pass; refund events, refund status, lifecycle model (M1 to M4) and tracking-during-cancellation harnesses pass. Native review (risk, reliability; item 1) approved, lineage `review-6ad2a849b2cc1dd7`, two advisories not taken: the event order in the tests cannot tie, because `refund_events.recorded_at` defaults to `clock_timestamp()`; and no backfill for operations already refunding, because existing rows are disposable test data (AGENTS.md), and the append accepts a first event from `NULL`. Worker notes for S8 (until P22's final form): `REFUND_ID_MISMATCH` and `REFUND_ID_ALREADY_LINKED` still read the old columns; a report that changes nothing but carries another refund's event id returns `changed: false` instead of `REFUND_EVENT_MISMATCH`; on a resolved operation without a refund the response `refund_id` is null, a value the design does not specify.
- **L32** (2026-11-29, P9): P9 is 47ee5b07, 439 changed lines (273 authored, 166 generated), migration `20261130011934_cancellation_refund_events_both.sql`. `fn_apply_shipment_cancellation_refund_event` gains the same two defaulted arguments and passes them to the record call; the migration drops the 6-argument overload and grants execute to `service_role` and `postgres` only; nothing else in the function changes. New `shipment_cancellation_refund_apply_history.test.sql` (18 tests) and `refund_records_edge_cases.test.sql` (12 tests, the L12 draft plus write-both checks; no case waits for P22); the V7 check of `test-shipment-cancellation-refund-events.ts` names the new signature. RED: both files failed every test on the missing signature, and a mutant passing `NULL` for the event failed apply-history tests 5, 8-10, 12-14 and edge-case tests 6-8, 10. GREEN: `test:db` 108 files, 3783 tests; schema, types and Squawk clean; typecheck 0 errors; guards 195 pass; refund events 22, refund status 22, lifecycle model (M1 to M4), tracking during cancellation 27, refund resolution 19 and refund problems 7 pass. Native review (risk, reliability; item 1) approved, lineage `review-8bba60ee1db5b21a`, no advisories. `stripe-webhooks` and `refund-overdue-payout` still call both RPCs with six named arguments; the defaults resolve them, which Bruno and the local Stripe loop must prove before the PR. P9 is over the 400-line estimate, as planned (L14). `main` merged again for #768 (docs only). A3 = P8 and P9, 783 authored lines with the docs, over the ~400 target of L15 because P9 alone is 273.
- **L33** (2026-11-29, maintainer decision under S8): "null, lo guardado". When `fn_record_shipment_cancellation_refund` gets a report on an operation resolved without a refund, its response keeps `refund_id: null` (the stored value), not the caller's `p_refund_id`. P22 adds this to `docs/specs/money-core.md`, "Refund status machine".
- **L34** (2026-11-29, A3 verification): an independent `gentle-ai-verify` run on 0be4dbc6 (in place) passed `test:db` (108 files, 3783 tests) and Bruno (765 of 766; only `cron-health`, #671), found no money outcome against "Refund status machine", and found two blockers caused by P8. B1: probe P2 of `test-shipment-cancellation-refund-resolution.probes.ts` pins the public functions that read `refund_resolved_at`, and P8 added one; CI runs that harness group. B2: the `afterAll` cleanup of `refund-problems` and `late-carrier-activity` in `e2e/admin-web-local/` deleted the operation, which `refunds_cancellation_operation_id_fkey` now refuses. Fix (worker, this commit): the P2 list names `fn_record_shipment_cancellation_refund`; `local-stack.ts` gets `deleteCancellationOperations` and `fixtureLeftover` (`E2E_FIXTURE_LEFTOVER`) from the reference, reduced to `public.refunds`, the only new table a writer fills so far; both specs keep an operation with a refund, its shipment and order; `late-carrier-activity` moves its ids to `e2e5…` because `dispute-packing-photos` uses the same order id; `verify-selene` says every `test:e2e:local` needs `supabase db reset` first; and the verifier's probes are pinned as `refund_records_verifier_probes.test.sql` (7 tests, passed as written; test 6 expects `REFUND_IDENTITY_MISMATCH` until P22). Plan correction: the e2e cleanup of a table moves in the PR whose writer starts filling it, not in P20 and P21, so P10 to P13 each bring the `deleteCancellationOperations` part for their table. Checks: `test:db` 109 files, 3790 tests; harness group `pr` 16 passed; typecheck and lint 0 errors; prettier clean; `test:e2e:local` 8 passed. Stripe loop: the first run got 400 `invalid_signature` on every webhook; the maintainer fixed the webhook secret, and the next run still got 400 because `functions:serve` exits after a minute and the stack's lazy runtime had read the env file at `supabase start` (commented on #771). After `supabase stop`, `supabase start` and `db reset`, Bruno `stripe-sandbox` passed 33 of 34 requests, 41 of 42 tests, every one of the 28 webhooks answered 200, and both refund copies agree (2 of 2 operations; `overdue_payout` events have no event id because no caller passes it until T8). The one failure, `connect-account-onboarding-link` 401, is outside A3 (no change under `supabase/functions/` or `bruno/`): Finding #773. Also: #648 reopened after #762's `Closes #648` (#770); A3 says `Part of #648`.
- **L35** (2026-11-30, maintainer decision on the S8 report of PR A3): approved. The deviations of L5, L8, L26 and L33, and the notes that hold "until P22" (L31), are written into `docs/specs/money-core.md` in P28, so the design describes the code that ships.
- **L36** (2026-11-30, A3 merged and deployed): the maintainer approved #774 and it merged as eba63d13 (CodeRabbit: no actionable comments up to fefb7534). `main` CI, `deploy-staging` included, passed; the Supabase MCP shows 20261130010417 and 20261130011934 in the remote `schema_migrations`, and `fn_record_shipment_cancellation_refund` and `fn_apply_shipment_cancellation_refund_event` exist once each, with the 8-argument signature. A4 (P10 to P13) starts on `feat/refund-history-a4` from `origin/main` fe60ce8f (#776 added the `coderabbit-gate` check: a PR touching `supabase/**` stays red until CodeRabbit reviews it). Each of P10 to P13 brings the `deleteCancellationOperations` part for the table its writer starts filling (L34).
- **L22** (2026-11-28, #450 status): PR #763 (the `Retention:` guard, `supabase/tests/database/table_retention.test.sql`) merged to `main` as c484884c, before #762. #762 and every later A branch, when updated from `main`, add `Retention: kept forever: money history.` as the last sentence of each new #648 table comment, or `db-test` fails. `main` also has migrations up to 20261129024724, newer than every #648 migration before P4b, so the chain renumbers its migrations after it, keeping their order: the branch is updated by merging `main` (no force push), and one commit per branch renames the migrations and adds the generated comment migration.
- **L19** (2026-11-28, P3): commit b6dc6d91, 478 changed lines; function, test and migration identical to the reference. RED: `refund_append_event.test.sql` 39 of 39 failed on the missing function. GREEN: `test:db` 97 files, 3554 tests. Native review (risk, resilience, reliability; item 1) approved, lineage `review-efa98fd974f165ea`, with two test advisories fixed in the next commit: a `string_agg ... order by 1` that ordered nothing (now by refund id), and no case for `INVALID_REFUND_PURPOSE` and `INVALID_STRIPE_EVENT_ID` (`test:db` 3556). PR A1 is P1 to P3 plus these doc and test commits.
- **L18** (2026-11-28, coordination with #450, worktree `retention`): #450 adds a pgTAP guard that every table in `public` and `internal` has a `Retention:` line in its `COMMENT ON TABLE`. Whichever branch merges second adds the line to the other's new tables; for `refunds`, `internal.refund_events` and the cancellation tables of #648 it is `Retention: kept forever: money history`, at the end of the comment (the existing "Kept forever" wording does not satisfy the guard). Both sessions announce stacks, `test:db`, e2e, a full `bun test` and native review STARTs to each other (#990).
- **L15** (2026-11-28, maintainer decision): "~400 líneas escritas por PR". Stacked PRs to `main`, two to four commits each; generated lines do not count for the PR size because each commit already has its native review. Each PR can merge alone: while writers write both, every commit leaves the database consistent for `deploy-staging`.
