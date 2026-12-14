# coderabbit-gate follow-ups: #786, #781, #779

Status: closed

Branch `ci/coderabbit-gate-followups`, worktree `C:/dev/School-portal-worktrees/coderabbit-gate-followups`.
This branch closes the open findings on the `coderabbit-gate` required check (`scripts/ci/coderabbit-gate.ts`, `.github/workflows/coderabbit-gate.yml`). Each spec quotes its issue.

## Specs

- S1 (#786, docs): "`docs/worktrees.md` step 3 says `coderabbit-gate` still passes after `gh pr update-branch`. Since #776 the gate refuses a review when the base took in part of the reviewed history, for example a revert the review never saw. The step should say that no new review is needed only when the gate still passes, and otherwise to request and read a new one."
- S2 (#786, docs): "S3 in `odd/tasks/coderabbit-critical-gate.md` says CI always labels a critical pull request. A pull request from a fork gets a read-only token, so a maintainer adds the label (as `docs/worktrees.md` already says)."
- S3 (#786, code): "`isStale` in `scripts/ci/coderabbit-gate.ts` marks a review stale for any dropped exclusion with an extglob group (`+(a|b)`), even when its literal folder prefix (`docs/`) cannot match any changed path. Check the literal prefix before falling back to "stale"."
- S4 (#786, test): "`scripts/ci/coderabbit-gate.test.ts`: keep one sanitized, complete summary of a real completed CodeRabbit check run in the fixtures, and pass it unchanged through `isCompletedReview` and `linksPullRequest`."
- S5 (#781): "`isCompletedReview` in `scripts/ci/coderabbit-gate.ts`: no test varies only the check-run summary or only its name, so dropping one of those conditions passes the suite." Add tests that each fail when one condition is dropped.
- S6 (#781): "The jq filters of the `rerun-gate` job in `.github/workflows/coderabbit-gate.yml`: the tests fake `gh`, so the filters that pick the pull requests and their latest gate run never run." Run the filters with real `jq` on saved API responses.
- S7 (#779): "When CodeRabbit finishes its review while a `coderabbit-gate` run is still running, that run decides from check runs it read before the review finished, and fails. The `rerun-gate` job re-runs only a gate run whose status is `completed`, so it skips the running one." Fix: "wait in `rerun-gate` for the running gate to finish before deciding whether to re-run it, or read the head's check runs again just before the gate exits." The maintainer approved the CI workflow change (2026-12-03).
- S8: existing gate behavior holds. Every existing test passes unchanged. The gate still fails closed. No change makes a review count that does not count today, except S3's narrower staleness for exclusions whose literal prefix matches no changed path.
- S9 (found on #821): `scripts/dev/review-local.ts` (the CodeRabbit CLI guard `.husky/pre-push` runs) and `scripts/dev/git-env.ts` (the Git environment of the hook scripts) are critical paths in `CRITICAL_PATHS`. A pull request that changes them needs a CodeRabbit review. Other `scripts/dev/` files, and `review-local.test.ts`, stay non-critical.

## Tasks

- T1 [S1, S2] docs. Route: gentle-ai-worker. Commit: e6b1c501.
- T2 [S3, S4, S5, S6] gate code and tests. Route: gentle-ai-worker. Control change: own commit and a native review. Commits: 3062cee7 (S3-S5; RED observed for S3, S5 proven by removing each condition), e931f001 (S6; jq tests skip locally without jq and fail in CI without it).
- T3 [S7] rerun-gate workflow. Route: gentle-ai-worker. CI change, approved: own commit and a native review. Commit: 992be127 (RED: 3 of 5 new tests failed before the change).
- T4 [S9] add the pre-push guard and git-env to `CRITICAL_PATHS`. Route: inline. Control change: native review and an independent verifier (assess, item 2). Commit: dae5c5d8 (RED: `marks delivery and CI as critical` failed before the change).
- T5 bounded rerun-gate wait (native review advisories R4-001, R3-001, R3-002). Route: gentle-ai-worker. Commit: 7ea31a37.

## Log

- L1 (2026-12-03, maintainer): "aprovecha y lee los issues y a intentar meterlos de una vez aqui. Los que toquen coderabbit"
- L2 (2026-12-03, maintainer answers):
  - #779 "Sí, cambiá el workflow".
  - #785 "Cerrarlo como riesgo aceptado (recomendado)". Closed as not planned.
  - #789 "Sí, evaluá y traé lo útil (recomendado)". Handled separately.
- L3: the CLI-side work (#809, round cap, incremental review) is on branch `ci/coderabbit-cli-rounds` (`odd/tasks/coderabbit-cli-rounds.md`). This branch does not touch `scripts/dev/review-local.ts`.
- L4 (2026-12-03): the gate called #821 "not a critical pull request" although it changed the pre-push guard `scripts/dev/review-local.ts`. `.husky/**` was critical, and the script it runs was not.
