# CodeRabbit CLI fix rounds: round cap and incremental review

Status: closed

Branch `ci/coderabbit-cli-rounds`, worktree `C:/dev/School-portal-worktrees/coderabbit-cli-rounds`.
On #818 an agent needed four CodeRabbit CLI rounds for a small change: the round cap in `docs/worktrees.md` covers only pull request reviews, and every CLI round re-reviews the whole branch diff.

## Specs

- S1. The round cap that `docs/worktrees.md` step 1 applies after the second CodeRabbit review of a pull request also applies to CodeRabbit CLI rounds. After the second CLI review of a branch, fix only findings that let something past a control (security, money, the `coderabbit-gate` check) or that break what the branch changes. Answer the others in the pull request or open a follow-up issue for the ones that hold up, then push with `CODERABBIT_CLI_SKIP="<reason>"`, naming the cap. The pull request review still runs.
- S2. `docs/worktrees.md` no longer contradicts itself: the sentence "Run it again whenever the diff against `origin/main` changes" states the S1 exception.
- S3. `bun run review:local` reviews only the changes since the last reviewed commit when the branch already has a stamp for an earlier commit:
  - A stamp is usable when its `head` is an ancestor of HEAD and not an ancestor of `origin/main`.
  - When several are usable, it picks the one with the fewest commits to HEAD.
  - It runs `coderabbit review --agent --committed --base-commit <that head>` instead of `--base origin/main`.
  - On success it writes the stamp for the full branch fingerprint, as today.
- S4. `review:local` falls back to the full review (`--base origin/main`), and says why in one line, when:
  - no stamp is usable;
  - the commits since the stamp's head include a merge commit;
  - `--full` is passed.
- S5. The stamp records `mode` (`full` or `incremental`), `baseCommit` (incremental only) and `round`. `round` is 1 for a full review with no usable stamp, and the usable stamp's round + 1 otherwise. From round 3 on, `review:local` runs no CLI review: it prints the round cap and the `CODERABBIT_CLI_SKIP` push command, and exits 1 (#962).
- S6. Existing behavior holds:
  - an existing stamp for the current fingerprint still short-circuits;
  - the pre-push check, the `CODERABBIT_CLI_SKIP` bypass, the `review_completed` status rule and the HEAD-moved check are unchanged;
  - a stamp written before this change (no `mode` or `round`) counts as `full`, round 1.
- S7. `docs/decision-log.md` records the decision, and `docs/worktrees.md` step 1 describes the incremental review and `--full`.
- S9 (#789): neither `coderabbit-review` nor `coderabbit-config` is adopted. `docs/worktrees.md` step 1 lists the CLI severity values (`critical`, `major`, `minor`, `trivial`, `info`, `none`) and says the label is a hint, not the round cap's test (a `major` on #818 only made a test depend on the Git version), `coderabbit usage --agent` to check the CLI quota, and `coderabbit config validate .coderabbit.yaml --agent` (no login) before a pull request that changes `.coderabbit.yaml`, which is V2 (no `version`), so V3 fields such as `reviews.behavior.*` do not belong in it. Both commands work with CLI 0.9.7 (checked 2026-12-03).
- S8 (#809): "A test runs `review:local` in one linked worktree (`git worktree add`) and `--pre-push` in another and the push passes; the stamp is written to a temporary file and renamed, or the check reads the stamp and requires its `fingerprint` field to match."

## Tasks

- T1 [S1, S2] docs-only round cap for CLI rounds, plus a decision-log entry. Route: inline. Commit: 21a1be90.
- T2 [S3-S7] incremental review in `scripts/dev/review-local.ts` with tests and docs. Route: gentle-ai-worker (context backstop). Control change: own commit and a native review. Commit: 922be537 (RED observed by the parent: 15 fail on the old code, 27 pass).
- T3 [S8] #809: atomic stamp write and a cross-worktree test. Route: the same worker, after T2. Commit: 7364cf8d (RED: 3 fail before the fix; the cross-worktree pin fails with `--git-dir`).
- T4 [S9] #789: copy the useful facts from CodeRabbit's skills into our docs; no skill is adopted. Route: inline, after T3. Commit: 3f4bcb00.
- T5 [S5] native review advisories (round kept when the base moves; ties pick the higher round). Route: the same worker. Commit: 38bb8958 (RED: 2 fail before the fix).
- T6 [S9] CodeRabbit learnings line in `docs/worktrees.md`, from the #648 session's feedback (L5). Route: inline. Commit: this docs commit.

## Log

- L1 (2026-12-03, maintainer, choosing between options): "1 y 2 ahora". Option 1 was "Extiendo el tope de 2 rondas a la CLI en docs (PR chico)". Option 2 was "review incremental en review-local.ts y el pre-push (toca un control: commit propio y review nativa)".
- L2 (maintainer, earlier in the session): "si se me hizo ecesivo que te gastaras 4 revisiones del cli en un cambio entre comillas facil".
- L4 (2026-12-03, maintainer): "aprovecha y lee los issues y a intentar meterlos de una vez aqui. Los que toquen coderabbit". #809 joins this branch. The gate findings (#786, #781, #779) are on `ci/coderabbit-gate-followups`.
- L5 (2026-12-03, the #648 session, at the maintainer's request): CLI runs are not deterministic (the same diff gave 2 findings, then 7), a docs-only fix costs a full run, and the same finding came back from native review, the CLI and the pull request. Its proposal to exempt docs-only changes from the stamp is not adopted: AGENTS.md and the security rules are Markdown too, and the incremental review makes such a run small.
- L3 (evidence): `coderabbit review --help` lists `--base-commit <commit>   Git base commit on current branch for comparison` and `--agent --gate major`. CodeRabbit's pull request reviews are incremental by default (https://docs.coderabbit.ai/configuration/guides/reduce-noise). The cap today is in `docs/worktrees.md` step 1 and covers only pull request reviews.
