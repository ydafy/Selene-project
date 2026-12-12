# coderabbit-cli-stamp: the pre-push hook requires a CodeRabbit CLI review of critical changes

Status: closed

The rule "run the CodeRabbit CLI before opening or updating a critical pull request" lived only in Markdown, and an agent skipped it on fix rounds (#808).
This feature records each completed CLI review against the exact diff it saw, and makes the pre-push hook refuse a critical push without one.

## Specs

- S1. `bun run review:local` reviews the current branch with the CodeRabbit CLI (`coderabbit review --agent --committed --base origin/main`) and, only when the CLI reports `{"type":"complete"}`, writes a stamp for the branch's diff fingerprint. The fingerprint is `patchIdAt(cwd, 'origin/main', HEAD, reviewExcludesAt(cwd, 'origin/main'))` from `scripts/ci/coderabbit-gate.ts`, so a merge of `main` into the branch keeps it and any change to the branch's own diff changes it. Stamps live in `<git common dir>/coderabbit-cli/`, shared by every worktree of the clone and never committed.
- S2. `review:local` refuses to run (exit 1, no CLI call) when tracked files have uncommitted changes, because the CLI also reviews the working copy and the stamp must match the committed diff. With an empty diff it says there is nothing to review (exit 0). When a stamp for the fingerprint already exists it says so and does not call the CLI (exit 0). When HEAD's fingerprint changed while the CLI ran, it writes no stamp (exit 1).
- S3. A CLI run that ends without `complete` (an `error` event such as a rate limit or a lost connection, a non-zero exit, or no `complete` line) writes no stamp and exits 1 with the CLI's error message. A missing `coderabbit` binary exits 1 and names the bypass (S5).
- S4. After a complete run, `review:local` prints each finding (severity, file and lines, title) and the count, writes the stamp even when there are findings, and exits 0. A fix changes the diff, so the next push needs another run.
- S5. The pre-push hook runs `bun scripts/dev/review-local.ts --pre-push` before `bun test`. For each pushed ref (Git's stdin lines `<local ref> <local sha> <remote ref> <remote sha>`), skipping deletions and pushes to `refs/heads/main`: when the branch changes no critical path (`isCriticalPath`, `changedFiles` against `origin/main`), it passes; otherwise it passes only when a stamp exists for the pushed commit's fingerprint. A refusal names the branch, up to five critical paths, a hint to run `git fetch origin main` when `origin/main` is behind (the paths come from a comparison with it), and the two ways out: `bun run review:local`, or `CODERABBIT_CLI_SKIP="<reason>" git push ...` when `coderabbit doctor` fails or the CLI quota is spent. With `CODERABBIT_CLI_SKIP` set to a non-blank reason, the check prints the reason and passes.
- S6. Docs: `docs/worktrees.md` step 1 and `docs/decision-log.md` (a new entry that extends "2026-12-01: Run the CodeRabbit CLI Before a Critical Pull Request") name `bun run review:local` and the hook.

## Tasks

- T1 (S1-S5) worker. `scripts/dev/review-local.ts`, its test, `review:local` in `package.json`, the line in `.husky/pre-push`. Risk: item 5 (a Git hook every session runs on every push). Commits: 99d78a05, CLI findings fixed in the next commit.
- T2 (S6) inline. Docs. Commit: a3f55314.
- T3 (S1-S6) inline. Full checks, a real `review:local` run and a refused and an allowed push in a scratch clone, CodeRabbit CLI, PR `Closes #808`.

## Log

- L1 (2026-12-02, maintainer): on the CLI skipped during #799's fix rounds: "siento que deve ser como lo que hacemos con los comandos para apgar el satck, ahi, los agnees unnca olvidan [...] siento que aghregar lineas a un md no creo que lo solucione". After research on how other teams enforce local reviews: "si hazlo"; then "si, hagamoslo aqui master, suena a cmabio chico, avientatela aqui".
- L2: Research: prismalens #301 (pre-push CodeRabbit gate, CLI evidence), yussieik/commit-bound-review (a review counts for one exact commit), Review-Gate. Their sharp edges kept here: bind to content, not a time window; a rate-limited run never counts; no shared log between concurrent runs; an explicit, printed bypass. This feature binds to the diff fingerprint the gate already uses, so `gh pr update-branch` needs no new run.
- L3: Out of scope (agent decision, Engram `decision/coderabbit-cli-evidence`): letting the CLI satisfy `coderabbit-gate` on fix rounds ("PR B"). With CodeRabbit Essentials (5 PR reviews per hour) the saving is small and it would loosen a CI control; revisit only if the review queue returns.
- L4: The first real `review:local` run (CLI 0.9.7) completed and wrote a stamp, confirming the `--agent` event format. Its findings: (1) the CLI also read working-copy edits: fixed with `--committed`; (2) a `complete` event can carry `status: "reviewskipped"`: only `review_completed` counts now; (3) whether `patchIdAt` ignores whitespace: it does not, it uses `git patch-id --verbatim`, so no change.
- L5: Independent verifier (gentle-ai-verify): S1-S6 met, 240 tests pass, the refusal blocks the push end to end through Husky. Residual risks: a stale `origin/main` makes a non-critical branch look critical (the refusal now says to fetch); critical changes that `.coderabbit.yaml` excludes (such as `bun.lock`) pass without a stamp, as in `coderabbit-gate`; any non-blank `CODERABBIT_CLI_SKIP` bypasses (S5). Its two regression tests (CRLF and several refs; a merge of main that edits the same critical file keeps the stamp) were added. A fingerprint weakness it found in the shared `patchIdAt` was reported to the maintainer privately.
