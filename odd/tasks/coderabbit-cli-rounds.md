# CodeRabbit CLI fix rounds: round cap and incremental review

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
- S5. The stamp records `mode` (`full` or `incremental`), `baseCommit` (incremental only) and `round`. `round` is 1 for a full review with no usable stamp, and the usable stamp's round + 1 otherwise. From round 3 on, `review:local` prints one line pointing to the round cap in `docs/worktrees.md`.
- S6. Existing behavior holds:
  - an existing stamp for the current fingerprint still short-circuits;
  - the pre-push check, the `CODERABBIT_CLI_SKIP` bypass, the `review_completed` status rule and the HEAD-moved check are unchanged;
  - a stamp written before this change (no `mode` or `round`) counts as `full`, round 1.
- S7. `docs/decision-log.md` records the decision, and `docs/worktrees.md` step 1 describes the incremental review and `--full`.

## Tasks

- T1 [S1, S2] docs-only round cap for CLI rounds. Route: inline. Commit: 59bdf9f0.
- T2 [S3-S7] incremental review in `scripts/dev/review-local.ts` with tests and docs. Route: inline (the parent had context left). Control change: own commit and a native review. Commit: 16009bdf.

## Log

- L1 (2026-12-03, maintainer, choosing between options): "1 y 2 ahora". Option 1 was "Extiendo el tope de 2 rondas a la CLI en docs (PR chico)". Option 2 was "review incremental en review-local.ts y el pre-push (toca un control: commit propio y review nativa)".
- L2 (maintainer, earlier in the session): "si se me hizo ecesivo que te gastaras 4 revisiones del cli en un cambio entre comillas facil".
- L3 (evidence): `coderabbit review --help` lists `--base-commit <commit>   Git base commit on current branch for comparison` and `--agent --gate major`. CodeRabbit's pull request reviews are incremental by default (https://docs.coderabbit.ai/configuration/guides/reduce-noise). The cap today is in `docs/worktrees.md` step 1 and covers only pull request reviews.
