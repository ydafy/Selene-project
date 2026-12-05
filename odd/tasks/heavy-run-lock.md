# Heavy run lock

A shared lock for heavy local runs across sessions and worktrees (#835), so sessions stop ordering native review STARTs, e2e runs and full test runs by message.
Branch: `chore/heavy-run-lock`. Worktree: `C:/dev/School-portal-worktrees/heavy-lock`.

## Specs

- S1 (#835): "A shared lock that sessions take before a heavy local run and that others can read, instead of announcing each run by message." The heavy runs are a native review START, e2e (`bun run test:e2e`, `bun run test:e2e:local`), the full `bun test` (the pre-push hook included) and `bun run test:db`.
- S2 (#835): "the pre-push hook and the scripts that start these runs print who holds it and wait or warn, and a stale entry expires." The lock lives in the main checkout's Git common directory, so every worktree of the clone reads the same lock. It records the label, worktree, branch, process id, start time and lease end.
- S3 (maintainer, 2026-12-04, approved plan): "lock con `mkdir` atómico, heartbeat y chequeo de PID, wrapper `heavy -- <cmd>`, y el `pre-push` espera con timeout. Para el START nativo, una regla en `AGENTS.md`, porque no lo lanzamos nosotros."
  - The lock is taken with an atomic `mkdir` (works on Windows; `flock` does not exist there).
  - A lease that the holder renews (heartbeat), not a fixed expiry: a long e2e run keeps it, a crashed holder loses it within about two minutes.
  - `bun run heavy run <label> <command...>` waits for the lock, runs the command, and releases the lock in `finally` and on SIGINT or SIGTERM. Its exit code is the command's.
  - `bun run heavy take <label>` and `bun run heavy release` hold the lock around a run the script cannot wrap: a native review START, which the agent harness starts.
  - The pre-push hook waits for the lock with a time limit and never waits forever.
  - A run in the worktree that already holds the lock proceeds without waiting for itself.
- S4 (maintainer, 2026-12-04): "Sí, en la próxima ocasión real" (try two native reviews, START one at a time). The lock covers a native review START, not the review after it. Whether two reviews can run together after their STARTs is tested at the next real occasion; until then `docs/worktrees.md` keeps one review at a time.
- S5: `docs/worktrees.md` ("Docker while other sessions work in parallel") tells agents to use the lock for the heavy runs of S1 instead of messaging; messaging stays for a third stack and for merges. `docs/decision-log.md` records the decision.

## Tasks

- T1 | S1-S3 | worker mx9nla0g-2-55km | `scripts/dev/heavy-lock.ts`, its tests, the `heavy` script in `package.json` | Commit: see L5
- T2 | S2-S5 | inline | `.husky/pre-push` and its test, `test:e2e`, `test:e2e:local` and `test:db` scripts, `docs/worktrees.md`, `docs/decision-log.md`, one sentence in `AGENTS.md` | Commit: see L6 (control change: own commit, native review)

Forecast: T1 about 400 changed lines, T2 about 80. T1 landed at 787 (451 script, 335 tests): one behavior with its tests, not split further.

## Log

- L1 (2026-12-04, maintainer): "OKey master sobre klo de bun test --changed=<ref> me suena increible [...] Sobre lo que coemntaste de 837, meparece tamebin perfecto el plan, l quiero aplicar. UN detalle mas. Sobre la reviews de gentle- actualmnete hacemos una y nunca 2 o tres en paralelo proque se supone que se satura [...] en conlucion solicionesmos los dos issues pero con el plan que comentaste aqui".
- L2 (2026-12-04, maintainer decisions): "Lista blanca + --changed + guards fijos"; "#835 primero, después #837, dos PRs"; "Sí, en la próxima ocasión real".
- L3 (research, 2026-12-04): the native review state in `.git/gentle-ai/review-transactions/v2/` holds 12 lineages next to one `LOCK`, so lineages coexist; no provider rule limits concurrent reviews. START fails on Windows under CPU load (gentle-shell#990, still open; `GENTLE_PI_CANDIDATE_WINDOWS_PROBE_TIMEOUT_MS=60000`). `proper-lockfile` uses `mkdir` plus an `mtime` heartbeat; its issue #122 shows a heartbeat racing a release, so a renewal checks the owner token before it writes.
- L4 (design, parent): a PID check is dropped from the plan. A lease renewed every 20 s with a 2-minute life covers a crashed holder, and `process.kill(pid, 0)` is not reliable across Windows sessions. A stale lock is removed and taken again; two sessions that remove the same stale lock at once is an accepted race (advisory lock, about three sessions).
- L5 (T1): worker RED 0 pass / 14 fail (stub exports), GREEN 14/0, 80 expect() calls; parent rerun with `scripts/guards` 153/0; lint (0 errors), typecheck, prettier pass. The test file carries a `// source-text:` marker because it reads `owner.json`. Accepted limits: two cleaners of one stale lock can race; `take` from the holding worktree neither extends the lease nor relabels it; on SIGINT or SIGTERM `run` does not wait for the child to exit. Commit: the commit that adds this line.
- L6 (T2): `scripts/dev/pre-push-hook.test.ts` RED 0/1 (expects the hook to run `bun test` through `heavy-lock.ts run pre-push`), GREEN 1/0 after the hook change; `scripts/guards` plus both script tests 154/0; prettier passes. `bun run test:e2e --list` runs Playwright through the lock on Windows (37 tests listed) and `bun run heavy status` prints `free` afterwards. CI runs `supabase test db` directly and `bun run test:e2e` through the lock, which has no contender there. `AGENTS.md` stays at 150 lines: the START rule is one sentence added to the worktrees bullet. Commit: the commit that adds this line.
- L7 (T2 review, 2026-12-04): independent verifier (gentle-ai-verify mx9o0gv8-3-ek3m) passed S1, S2, S4, S5 and S3 except the SIGINT/SIGTERM release (not testable on Windows); advisories A1 (PID check dropped, L4), A2 (`take` shows an exited pid), A3 (a same-worktree run does not renew a `take` lease). Native review of 68da0076 (lenses risk, resilience, reliability; escalated item 5): lineage review-b465eb1baa2bea84 approved and acknowledged. Advisory findings: R3-ci-e2e-lock-dependency (CI e2e now needs the lock; the verifier read the CI checkout as able to take it) and R3-scripts-wiring-unproved (no automated test of the three wrapped scripts; the verifier ran `supabase --version` and `test:e2e --list` through the wrapper). The verifier's two probes are added as tests: a run from another worktree waits and then runs, and a command that cannot start leaves the lock free (16/0). Commit: the commit that adds this line.
- L8: CodeRabbit CLI round 1 (full): 3 minor findings, all fixed. `readHolder` treats only ENOENT as a missing record and throws on any other read error, so an unreadable record never lets another worktree clear a live lock (RED 16/1 with an `owner.json` directory, GREEN 17/0). The CLI test fixtures clear an inherited `HEAVY_LOCK_SKIP`. The waiting-run test holds the first run on a gate file until the second prints that it waits, instead of a 4-second sleep. `scripts/guards` plus both script tests 157/0; eslint, prettier, typecheck pass. Commit: the commit that adds this line.
