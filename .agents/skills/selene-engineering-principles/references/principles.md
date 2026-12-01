# Selene engineering principles

Adapted from pstack (backnotprop/pstack, MIT). Judgment only: AGENTS.md, ODD, TDD, RDD, and Git rules always win.

## 1. Make operations idempotent (highest priority)

For every state-mutating step ask: what if it runs twice? What if the previous run crashed at each point?

- Derive the step from current state, compare with the goal, apply only the difference. Do not replay a recorded plan.
- Leftovers (locks, claimed jobs, half-written rows) must be recognizable as stale by the next run. Prefer expiring leases over boolean locks (`fn_acquire_cron_lease` is the model; see BL13 for a boolean lock that can stick).
- Selene hot spots: `stripe-webhooks` event handling (Stripe redelivers), pg_cron HTTP jobs (retries and overlapping ticks), refunds, payout release (full shipment amount or nothing), label purchase with Envia.
- Test: run the step twice, then crash between steps and rerun. Assert the same end state and no duplicate money movement (one refund, one transfer, one label).

## 2. Model the domain

- Use state machines or discriminated unions instead of scattered booleans (`is_paid`, `is_cancelled`, `is_refunded` drifting apart).
- One module owns one body of domain knowledge (shipment lifecycle, dispute handling, payout runs), not load / validate / save stages spread across files.
- Use generated types: `Tables<'orders'>`, `Enums<'order_status'>` from `packages/types`. Never invent table, column, or enum names.
- Do not force an abstraction on clear local code.

## 3. Boundary discipline

- Validate and parse at boundaries: Edge Function request bodies, Stripe event payloads, Envia responses, env vars, rows read with untyped clients. Convert into domain types there.
- Inside the boundary, trust the types. Do not re-validate the same data in every layer.
- Business logic lives in pure functions (for example the helpers in `supabase/functions/_shared/` or `supabase/functions/create-connect-payment/fee-calculator.ts`) that the handler shell calls. The shell does I/O, auth, and logging.
- Do not re-export wire types (Stripe or Envia shapes) as your domain types.

## 4. Type-system discipline (TypeScript)

- `unknown` for anything external.
- Schema first: zod (already used here), infer the type from it, before hand-written guards.
- No `as` except after validation. Prefer `satisfies`.
- Brand ids that share a primitive but mean different things (`ShipmentId` vs `OrderId`).
- Exhaustive switch: `const _exhaustive: never = x` in the default branch.
- Derive from `packages/types/src/database.types.ts` with `Pick` / `Omit` before declaring a new interface.
- Money stays integer cents at application boundaries.

## 5. Test behavior, not implementation

- Assert what users of the code observe: return values, errors callers branch on, rows written, requests sent to Stripe or Envia, emitted notifications.
- Judge a test with two imagined edits: break the behavior (the test must fail); restructure internals (the test must pass).
- Derive expected values from the requirement, not from running the code.
- Pair every "never charges / never refunds" assertion with a case where the charge or refund does happen.
- Never weaken or delete an existing test to get green; propose a rewrite instead.

## 6. Fix root causes

- Reproduce first. Ask "why" until you reach the first wrong decision.
- Instrument instead of guessing.
- A guard is a fix only when the guarded state is legitimate. Guarding against an impossible state hides the bug that created it.
- Fails only after a restart? Suspect persisted state (rows, leases, cached config).
- Fix every instance of the same pattern within task scope.
- If the root cause was hard to find, propose a cheap always-on signal (log, Sentry tag, cron-watchdog check).

## 7. Attack the premise

After two fixes that share one premise fail the same check, write the premise as one sentence and test it directly before a third fix. Example premise: "the webhook handler runs once per event."

## 8. Bug-fix sequence

1. Reproduce on the matching surface.
   - Production report: Sentry MCP first, then Supabase logs (read-only), then reproduce on the local stack.
   - Edge Functions and RPCs: Bruno. admin-web: Playwright. Pure logic: `bun test`.
   - Ask the human only with a specific reason the tools cannot reach it.
2. Narrow the cause by eliminating hypotheses with runtime evidence.
3. Write the failing test first and observe RED.
4. Fix, then rerun the same repro. "Inconclusive" or a different surface is not a pass.

Report: what broke, root cause, fix, verification with RED then GREEN output.

## 9. Sketch before code

For work crossing a module or function boundary, single agent only:

1. Write the caller's usage first.
2. Write types and signatures.
3. Screen them against `design-red-flags.md`.
4. Implement.

Deviations from the sketch are signal. Scrap the sketch when the same workaround shape repeats, types need escape hatches, or callers must know internals. Sketches are working notes, never committed as `not implemented` stubs in production paths.

## 10. Encode repeated mistakes in structure

When an agent repeats a mistake the maintainer already corrected, make the mistake impossible instead of adding another prompt rule. Nothing fails when an agent skips a rule in `AGENTS.md`.

A mistake qualifies once it happened twice. Keep the evidence (the two commits, review comments, or corrections) in an `agent-mistake` issue (`docs/findings.md`, "Record a repeated agent mistake"). Do not add guards for mistakes that have not happened.

Fix it at the highest level that works:

1. Architecture: one owner per piece of state, one supported way per task, and no dead code an agent could copy.
2. Types: the bad state does not compile.
3. Lint or a guard test whose error names the file or function to use instead. `apps/frontend/src/shared/theme/no-hardcoded-colors.test.ts` and `scripts/ci/dependency-audit-exceptions.test.ts` are this level.
4. A behavior test.
5. A rule in `AGENTS.md` or a skill, only for judgment calls no check can make.

Prove the new check fails on the real past mistake before you keep it. A new ESLint rule, Git hook, or CI step changes configuration, which needs the maintainer's approval first (`AGENTS.md`, "Ask first"). Once a check enforces a rule, remove the rule's text from `AGENTS.md`.

## 11. Build for the design target

Selene is designed for the volume in `docs/conventions.md`, "Design target", not for today's data. Before you add a table, a job, a money record, or a place that stores history, answer three questions:

1. How does it grow at the target, and which job deletes its rows, or why are they kept forever?
2. Does any write overwrite a fact someone will need later (a refund attempt, a verification decision, a status change)? Append a row instead.
3. Would changing it later mean migrating live money data or losing history? Then decide it now, following the rule in "Design target".

Say the answers in the PR's "Risk" section. Do not add capacity beyond the target without a measurement that needs it.

## 12. Name the other states before the specs are final

This section is ours, not adapted from pstack.

Tests prove what the specs say. A state that no spec names gets no test, so nothing fails when the code mishandles it. In the escape analysis of roadmap #623, 7 of the 10 code bugs that review found after every test passed were states or inputs that no spec named.

Before you mark the `## Specs` of a feature with state final, list the states and inputs the feature can meet. For each one, name the `S#` that covers it, add a spec, or write in `## Log` why it cannot happen. Ask at least:

1. A related row or account does not exist yet: the seller has no Stripe account, the shipment has no label (PR #603).
2. A step failed after an earlier step succeeded: the refund succeeded and the next step failed, or Stripe reversed something already recorded (PR #606).
3. The rule covers one shipment: what happens to the other shipments of the same order, payout run, or batch (PR #604)?
4. The webhook or cron run arrives twice, late, out of order, or while another run holds the lease.
5. The external API paginates or truncates a list, a file exceeds a limit, or a field is missing (PR #607, PR #615).
6. The input comes in another letter case, with extra spaces, or as an id of another kind (PR #607).
7. The platform loses state: a sequence or queue resets, or an unlogged table is empty after a crash (PR #615).
8. Every screen and query that lists the entity shows the new state as itself, not as a neighbor state (PR #610).

Skip the questions that clearly do not apply, and do not write an answer to each one in the feature document. Record in `## Log` only the states you added or ruled out.

## 13. List the ways past a control before you build it

This section is ours, not adapted from pstack.

A control is code whose job is to stop something: a required CI check, an RLS policy, a grant, an auth or role check, a webhook signature check, a money guard. Its specs say what it lets through and what it blocks. They rarely say how it can be skipped, so the tests, the verifier and the native review confirm the written behavior and nobody looks for a way past it. On #776 (the `coderabbit-gate` check, #769) all three passed the gate, and CodeRabbit then found six ways for a pull request to pass without a covering review in two rounds. When the verifier was finally asked to find one, it found another in its first run.

Before the `## Specs` of a control are final:

1. Add a spec that lists the known ways past it, each with a test that proves it is blocked. Ask at least: the input changes after the check passed; the check ran against another target than the one that merges or executes (another base, another pull request, another user or row); two readers of the same rule disagree (Git's and another tool's glob, a case-insensitive comparison); a missing field, a parse failure or an API error.
2. Give the verifier, besides the per-`S#` verdicts, the brief to find any case where the control lets through what it should block, against the candidate and as a regression against the base.
3. Never leave a finding that fails open as an advisory for later: fix it in the work unit, or open an issue with its priority and say so in the feature document. A way past a control that affects auth, permissions, secrets, money integrity, or data exposure is a vulnerability (`docs/findings.md`, "Report a vulnerability"): while it is unfixed, it never goes into an issue, a pull request or the feature document; tell the maintainer and draft a private Security Advisory.
