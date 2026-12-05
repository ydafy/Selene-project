# Pre-push affected tests

The pre-push hook runs only the tests a push can affect when that is safe, and the full suite otherwise (#837). It also fixes the flaky pre-push case of #798.
Branch: `chore/pre-push-affected-tests`, stacked on `chore/heavy-run-lock` (#835). Worktree: `C:/dev/School-portal-worktrees/pre-push-affected`.

## Specs

- S1 (#837, maintainer 2026-12-04: "Lista blanca + --changed + guards fijos"): the pre-push hook runs the full `bun test` unless every file changed between the merge base with `origin/main` and `HEAD` is an ordinary `.ts` or `.tsx` file that was added or modified. Any other change runs the full suite: a deletion, a rename, a copy or a type change; a file that is not `.ts`/`.tsx` (SQL, Markdown, YAML, JSON, HTML, `bunfig.toml`, `bun.lock`); `package.json`; `tsconfig*.json`; the test preload `supabase/functions/_shared/__tests__/zod-runtime.bun.preload.ts`; a `*.config.ts`; anything under `supabase/`, `.husky/` or `.github/`. When the merge base cannot be found, the full suite runs.
- S2 (#837): in the affected mode the hook runs `bun test --changed=<merge base>` and then the tests that read files at run time, which `--changed` cannot see. A test reads files at run time when the detector of `scripts/guards/source-text-tests.ts` counts it (marked or not), so the list follows that guard and is never kept by hand.
- S3 (#837): the hook prints which mode ran and why (the first file that forced the full suite, or the merge base and counts in the affected mode). A failing test in either mode fails the push. CI keeps running the full suite as a required check.
- S4 (#837): `docs/worktrees.md`, "Merge while other sessions work in parallel", step 1: when the first CodeRabbit pull request review of a critical pull request has no finding that lets something past a control or breaks what the pull request changes, answer the other findings and do not request a second review.
- S5 (#798): `scripts/dev/codegraph-refresh.test.ts`, case "does nothing and stays silent when codegraph is not installed", gets an explicit timeout that fits a loaded Windows machine, as `scripts/dev/worktree-clean.cli.test.ts` does (#203).
- S6: `AGENTS.md` ("Commands"), `docs/worktrees.md` and `docs/decision-log.md` describe the new pre-push behavior.

## Tasks

- T1 | S1-S3, S5-S6 | worker mx9p4ome-4-uje2 | `scripts/dev/pre-push-tests.ts` and tests, `.husky/pre-push`, hook test, codegraph-refresh timeout, docs | Commit: see L5 (control change: own commit, native review)
- T2 | S4 | inline | `docs/worktrees.md` step 1 | Commit: see L6

## Log

- L1 (2026-12-04, maintainer): "OKey master sobre klo de bun test --changed=<ref> me suena increible, como dcide, ae que invetigar mas anets de ver si lo metemos, pero si todo esta bien, luz vrede para eso. Sobre lo que coemntaste de 837, meparece tamebin perfecto el plan, l quiero aplicar."
- L2 (2026-12-04, maintainer decisions): "Lista blanca + --changed + guards fijos"; "#835 primero, después #837, dos PRs"; #798 in the same PR: "si a 1 y 2 master, tines luz verde para los dos."
- L3 (research, 2026-12-04): Bun 1.4.5 locally and in CI (`packageManager`). `bun test --changed=origin/main` ran 0 tests in 0.27 s on a clean branch; `--changed=HEAD~5` (36 files changed) selected 2 test files in 31 s. oven-sh/bun#49350 (open) lists what `--changed` misses: preload and config edits, deleted or renamed files, files read through `node:fs`, `Bun.file` or `Bun.Glob`, computed imports. Hence S1's allowlist and S2's always-run set.
- L4 (design, parent): the hook's first command (`review-local.ts --pre-push`) reads Git's ref lines from stdin, so the test step compares `HEAD`, not the pushed refs. A push of a ref other than `HEAD` is tested by `HEAD`'s diff; CI's full suite covers it.
- L5 (T1, worker, 2026-12-04): RED: `bun test scripts/dev/pre-push-tests.test.ts scripts/dev/pre-push-hook.test.ts` gave 0 pass, 2 fail, 1 error (module `./pre-push-tests` missing; the hook still ran `bun test`). GREEN: the same command gave 13 pass, 0 fail. `bun test --changed=<ref>` exits 0 when it selects no test file ("no changed files, nothing to run" and "no test files are affected"), so the script treats only a non-zero exit as a failure. Commit: the commit that adds this line.
- L6 (T1 verification): independent verifier (gentle-ai-verify mx9pfgtz-5-ea11) passed S1, S2 (on its wording), S3, S5, S6 and reproduced F1: the guards in `scripts/guards/` scan the repository through helper modules, so the detector missed them and affected mode skipped them (a stray `scripts/stray.ts` passed the hook). Fixed before review: `alwaysRunTests` also returns every test in `scripts/guards/` (RED 13/1, GREEN 14/0; 136 always-run tests). The verifier's copy-parse probe is added. The decision log names a test that spawns another test file as a known gap (A1, `prepare-shipment-controls.mount.test.tsx`); CI's full suite covers it. `scripts/guards` plus both script tests 154/0; eslint, typecheck pass. Commit: 51207f05 (amended).
- L7 (T1 native review): the first lineage (review-00028c22b7ea87ef) stopped twice at admission because the risk reviewer saw `scripts/dev/pre-push-tests.test.ts` as a binary diff: a copy-parse probe held raw NUL bytes instead of `\0` escapes. Fixed in the amended commit; that lineage stays unconsumed on the old candidate. A new review of the amended T1 commit (risk, reliability, readability; escalated item 5), lineage review-e6dc90aa9679b5e2, was approved and acknowledged. Advisory findings: R3-001 (no end-to-end test of affected mode; added in the next commit), R3-002, R2-always-run-duplicated-constant, R2-full-suite-dirs-doc-drift, R2-parse-undefined-path.
- L8 (T2): S4 sentence added to `docs/worktrees.md` step 1. Commit: the commit that adds this line.
