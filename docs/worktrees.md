# Worktrees: start and clean up

Features are developed in parallel worktrees under `C:/dev/School-portal-worktrees/`. This page says what a worktree leaves behind and how to remove it when the work is done.

Open the agent session (Gentle Shell) from the worktree folder you work in, not from the main checkout: skills, `odd/tasks/` documents and subagent roots resolve from the folder the session starts in.

## What a new worktree gets

The Git hooks set up a worktree on their own:

- `post-checkout` copies the gitignored env files from the main checkout (`scripts/dev/worktree-env.ts`) when `git worktree add` creates it. In an existing worktree, run `bun run worktree:env`: it copies only the files the worktree lacks (`--force` overwrites all three, local-only settings included). It then prints each variable name that an env file lacks from its `.example`, or has and the `.example` does not list, never the values. A name listed after a rename means the worktree kept an old copy: rename that variable in the worktree's file, taking its value from the main checkout. Copy the whole file again only when the worktree has no local-only settings in it, because the copy replaces them.
- `post-checkout`, `post-merge`, `post-commit`, and `post-rewrite` keep the local CodeGraph index current (`scripts/dev/codegraph-refresh.sh`): the first one builds `.codegraph/` in the background, and the next ones sync only the changed files. The CodeGraph MCP server watches files only while an agent session runs in that folder, so this is what keeps the index current in the other worktrees. It does nothing when `codegraph` is not installed. Uncommitted edits reach the index at the next commit or checkout; run `codegraph sync` to catch them up earlier.

## What a worktree leaves behind

| Item                                                                                                              | Where                                          | Removed by deleting the folder?                                   |
| ----------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- | ----------------------------------------------------------------- |
| Worktree folder (`node_modules`, `.env` copies, `.local/`, `.codegraph/`, `bruno/.env`, `verification-evidence/`) | `C:/dev/School-portal-worktrees/<name>`        | Yes                                                               |
| Worktree registration                                                                                             | `.git/worktrees/<name>` in the main checkout   | No: needs `git worktree prune`                                    |
| Local branch                                                                                                      | main checkout                                  | No                                                                |
| Remote branch                                                                                                     | GitHub                                         | Yes, on merge: the repository deletes head branches automatically |
| Local Supabase stack (stack mode creates one per worktree and branch)                                             | `~/.supabase/stacks/<hash>`, Docker containers | No                                                                |

Stack mode keeps one stack per worktree and branch, so a worktree that stays alive also keeps the stacks of every branch it had before. Every run of `worktree:clean` lists those stacks too, and destroys them with `--yes` ([below](#stale-stacks)).

## Clean up a finished worktree

From the main checkout (`C:/dev/School-portal`), never from inside the worktree:

```bash
bun run worktree:clean <folder name or path>        # prints the plan, changes nothing
bun run worktree:clean <folder name or path> --yes  # runs it
```

In order, it stops the worktree's Supabase stack, stops its CodeGraph daemon, removes the worktree, prunes the registration, deletes the local branch with `git branch -D` after checking that the branch is merged into `origin/main` (`-d` would also compare it against its upstream, which can lag behind), prunes remote-tracking branches, and then destroys every [stale stack](#stale-stacks) of this repository, the removed worktree's stacks included, with `supabase stack destroy` (which also removes their Docker volumes). The plan lists those stacks computed as if the worktree were already gone; if `supabase stack list` fails, the plan says so in a warning and the removal still runs.

It refuses, and changes nothing, when:

- the worktree has uncommitted changes or untracked files (line-ending-only differences do not count);
- its `HEAD` is not in `origin/main`: an unmerged branch, or commits on a detached `HEAD`;
- git cannot read the worktree's status (it never assumes a worktree is clean);
- the target is the main checkout or the worktree the command runs in;
- the path is not a worktree of this repository;
- the arguments mix a worktree with `--stale-stacks`, or include an unknown flag (`--orphans` is gone: `--stale-stacks` covers stacks of deleted worktree folders).

The CodeGraph daemon (its lock file `daemon.pid` lives in `.codegraph/`) is stopped because it outlives the terminal and the agent session that started it: on Windows it keeps the index database in `.codegraph/` open for up to five minutes after its last client leaves, which is why a removal used to work only after waiting or restarting the machine. The command stops it only after the daemon answers on its socket with the pid in the lock file, so a stale lock file never kills an unrelated process that reused the pid.

Git removes the worktree with `core.longpaths` on, because `node_modules` holds paths longer than 260 characters. Deleting `node_modules` prints nothing for a few minutes on Windows, so the command announces it first: do not interrupt it (an interrupted run leaves a half-deleted folder that the same command finishes on a rerun). If `git worktree remove` still fails, the command deletes the folder itself (the worktree already passed every check above). If Windows keeps the folder locked (an open terminal, editor, agent session or Docker Desktop), the command stops: close what holds it and run the same command again.

Git drops the registration even when it cannot delete the folder, so before this fix a rerun answered `is not a worktree of this repository`. Now a rerun recognizes the leftover: a folder whose `.git` file points to a missing `.git/worktrees/<name>` of this repository, or a folder the command marked before deleting it. Before every delete the command writes a marker in a `worktree-clean-pending` folder inside the main checkout's git directory and removes it once the folder is gone, because the delete can remove the folder's `.git` file before the rest (an interrupted run then leaves a folder with no `.git` file at all). Its plan warns that git can no longer check the folder for uncommitted work, then it stops the CodeGraph daemon, deletes the folder, prunes, and destroys the stale stacks. It keeps a stack whose containers still run (or when Docker cannot answer), because `supabase stop` cannot run without the worktree: stop or destroy it with `supabase stack destroy --stack <id> --yes`. A folder whose `.git` file points anywhere else, or one that contains the main checkout or a registered worktree, is still refused. If a later step fails (deleting the branch or a stack folder), the command names it, ends with `finished with problems` and exits with code 1. A `supabase stop` that could not run is reported as a warning: a worktree without a running stack is the normal case.

## Stale stacks

```bash
bun run worktree:clean --stale-stacks        # lists every stack of this repository and whether it is stale
bun run worktree:clean --stale-stacks --yes  # destroys the stale ones
```

Run it from the main checkout when no worktree is ready to remove; `worktree:clean <folder name>` runs the same pass. It reads `supabase stack list` and only considers stacks of this repository: projects whose root is the main checkout or a folder under `<main checkout>-worktrees` (for example `C:/dev/School-portal-worktrees`). Stacks of other projects on the same machine are never listed. It checks each stack in this order and stops at the first rule that applies:

1. The stack of the branch a worktree (or the main checkout) has checked out now: kept, unless that worktree's folder is gone.
2. A running stack: kept ("running: stop it first"). A stack runs when the CLI reports its owner as `reachable` or `docker ps` shows a container with its `com.supabase.stack` label. When Docker does not answer, every stack counts as running.
3. Its worktree folder no longer exists: stale, whatever its branch.
4. No recorded branch: kept.
5. Its branch is merged into `origin/main`, or exists neither locally nor on `origin`: stale. A branch that exists only on `origin` is judged by the remote branch, so a stack of unmerged work pushed from another machine is kept.

It prints the reason for every stack it keeps. It reads the checked-out branches once, before it destroys anything, so a session that switches a worktree to a merged branch while the command runs can lose that branch's stopped stack; `supabase db reset` rebuilds it.

The Supabase CLI has `supabase stack prune` for stacks whose folder is gone, but it destroys them for every project on the machine, so this command does not call it. With `--yes` it runs `supabase stack destroy --stack <id> --yes` for each stale stack. Stacks written by an older CLI that `supabase stack list` cannot decode get their own section: their branch comes from `state.json`, the same rules apply, a stack with running Docker containers is kept, and a stale one is deleted as a folder, because the CLI cannot read it. A stack that fails to go is named, and the command exits with code 1.

## Docker while other sessions work in parallel

Measured on 2026-11-18 on the maintainer's machine (Ryzen 6 cores, 32 GB; Docker's WSL VM gets about 15.4 GB): with two stacks running, one of them during `supabase db reset` and `bun run test:db`, the VM used 4.5 GB and had 10.8 GB available (`wsl -d docker-desktop -e free -m`). `docker stats` showed only about 400 MB, because it counts containers and not the VM's own memory, so read the VM instead. Services other than the database sleep when idle, so a stack nobody calls costs little.

- Without asking: `supabase start`, `supabase db reset`, `bun run test:db`, `functions:serve`, `stripe:listen` and Bruno, while at most two stacks run. Run `supabase stop` when your checks are done.
- Heavy runs take the shared heavy run lock instead of a message (#835). They are a native review START, e2e (`bun run test:e2e`, `test:e2e:local`), `bun run test:db`, a harness group (`bun run verify:harnesses`), and the full `bun test`. START fails with a timeout on Windows when one of the others is going on in another session (gentle-shell#990), and the others are long CPU-bound runs. The lock lives in the main checkout's Git directory, so every worktree sees it:
  - `bun run test:e2e`, `test:e2e:local`, `test:db`, `verify:harnesses` and the pre-push hook take it on their own. They wait while another run holds it, print who holds it, and give up after 30 minutes. A run in the worktree that holds the lock waits too. The pre-push hook runs `scripts/dev/pre-push-tests.ts` under the lock. It runs the full `bun test` only when the push changes something other than an added or modified `.ts` or `.tsx` file, and otherwise the tests the push can affect. It prints which mode ran and why (`docs/decision-log.md`, "2026-12-04: The Pre-Push Hook Runs the Affected Tests").
  - Run the full `bun test` by hand as `bun run heavy run "bun test" bun test`.
  - Before a native review START, run `bun run heavy take "native review START"`. Run `bun run heavy release` as soon as START returns, before you push: the pre-push hook of the same worktree waits for that `take` too. The review after START does not hold the lock. If `take` names another holder, wait and run it again. Start one review at a time until two reviews whose STARTs did not overlap have been tried (odd/tasks/heavy-run-lock.md, S4).
  - `bun run heavy status` shows who holds the lock and until when. A run renews its lease every 20 seconds, so a crashed session frees the lock within 2 minutes. A `take` holds a fixed lease of 15 minutes (`--ttl <minutes>`, at most 60) that nothing renews. `bun run heavy release` removes only a `take` of your worktree. A run releases the lock itself when its command ends.
  - `HEAVY_LOCK_SKIP="<reason>"` runs a wrapped command without the lock and prints the reason. Use it only when the lock itself is broken.
- Message the other sessions first, and wait for their answer, before a third stack and before a merge (next section). Message them again when you finish.

## Merge while other sessions work in parallel

`main` requires a branch to be up to date before it merges (`docs/decision-log.md`, "2026-11-17: Merge With Auto-Merge After CodeRabbit Reports"), so every merge puts the other open pull requests behind and their CI runs again. GitHub's merge queue would do this for us, but it only exists for repositories owned by an organization. Each session does it by hand, in this order:

1. On a critical pull request, run `bun run review:local` in the background first: it runs the CodeRabbit CLI on the committed branch and records the reviewed diff, and the pre-push hook refuses a critical push without that record. The hook prints one line for each ref it checks; when Git sends it no refs, it passes only if `HEAD` is already on its push branch or upstream ("Everything up-to-date") and refuses otherwise (#842). Git also sends no refs when it would reject the push (non-fast-forward, a tag that exists): `git push --dry-run --no-verify` then shows Git's own answer. `review:local` prints one line per finding and keeps the full text of each one in the file it names (`<fingerprint>.findings.md` next to the record): read it before you fix or answer a finding (`docs/decision-log.md`, "2026-12-02: The Pre-Push Hook Requires a CodeRabbit CLI Review"). When the branch already has a record for an earlier commit, it reviews only the commits since that commit, and from the third round it points to the CLI round cap below. After a merge commit, when that earlier commit is not on `origin` yet (the CLI compares only with a pushed commit, so the second round before a branch's first push is a full one, #826), or with `bun run review:local --full`, it reviews the whole diff against `origin/main`. Commit first (it refuses to run with uncommitted tracked changes), and push only after it finishes: the record is written when the review completes. Run it again whenever the diff against `origin/main` changes, such as after a new commit or when a stacked pull request moves to `main`, until the CLI round cap below applies. When `coderabbit doctor` fails or the CLI quota is spent, push with `CODERABBIT_CLI_SKIP="<reason>" git push`. `coderabbit usage --agent` shows how many CLI reviews are left in the current hour. Before a pull request that changes `.coderabbit.yaml`, run `coderabbit config validate .coderabbit.yaml --agent` (no login needed). The file uses the V2 schema (it has no `version` key), so V3 fields such as `reviews.behavior.*` do not belong in it. Push and open the pull request when it is ready to merge: CodeRabbit reviews are limited to 5 pull request reviews and 5 CLI reviews per hour, shared by every session (`docs/decision-log.md`, "2026-12-03: CodeRabbit Essentials Raises the Review Quota"). Wait for CI. If the pull request changes a critical path, the `coderabbit-gate` check adds the label `coderabbit` and stays red until CodeRabbit has reviewed your last change. While the repository has fewer than 10 stars the label starts no review: once it is on, comment `@coderabbitai review`. On a pull request from a fork CI cannot add the label; ask a maintainer to add it, then comment. When the gate says "nothing for CodeRabbit to review", every change is in a `.coderabbit.yaml` exclusion (such as `bun.lock`): request no review and go to step 2. On a pull request stacked on another one that has not merged, request the review only after the lower one merges and yours targets `main`: the gate refuses a review made before the base changed, so an earlier review would be spent for nothing. When CodeRabbit answers "Review rate limited", comment `@coderabbitai rate limit` to see when capacity returns, then `@coderabbitai review` once. A non-critical pull request gets no CodeRabbit review; go to step 2. Read the whole review: the review bodies hold the summary and the findings outside the diff, the inline comments hold the rest.

   ```bash
   gh api --paginate repos/ydafy/Selene-project/pulls/<N>/reviews
   gh api --paginate repos/ydafy/Selene-project/pulls/<N>/comments
   gh api --paginate repos/ydafy/Selene-project/issues/<N>/comments
   ```

   Fix or answer each finding and resolve its thread; an unresolved thread blocks the merge, auto-merge included (`docs/decision-log.md`, "2026-11-17: Unresolved Review Threads Block the Merge"). If the first review of a critical pull request has no finding that lets something past a control (security, money, the `coderabbit-gate` check) or breaks what the pull request changes, do not push fixes for it: answer each finding in its thread, open a follow-up issue for the ones that hold up, and merge. Any new commit needs another review before `coderabbit-gate` passes (#837). A fix is a new commit. On a critical pull request, run `bun run review:local` on the fix before you push it, then comment `@coderabbitai review` after pushing, wait for that review, and repeat this step. After the second CodeRabbit review of a pull request, fix only findings that let something past a control (security, money, the `coderabbit-gate` check) or that break what the pull request changes, such as a crash it introduces; answer the others in their threads, open a follow-up issue for the ones that hold up, and merge. The same cap applies to CLI rounds, counted per branch: after the second `bun run review:local` review, fix only those findings, open a follow-up issue for the others that hold up, and push the fix with `CODERABBIT_CLI_SKIP="CLI round cap: <what the fix changes>"` instead of a third CLI review. CodeRabbit labels each finding `critical`, `major`, `minor`, `trivial`, `info` or `none`. Treat the label as a hint, not as the cap's test: a `major` that only makes a test depend on the Git version lets nothing past a control. When a finding does not apply, say why in its thread: CodeRabbit stores the answer as a learning and applies it to later reviews of the repository (https://docs.coderabbit.ai/knowledge-base/learnings), so the same finding stops coming back on every pull request. The pull request review still covers the fix. A full CLI round reviews the whole branch again and can raise a finding on a line an earlier round passed, so rounds past the cap cost time and quota without converging (#818).

2. Turn on auto-merge: `gh pr merge <N> --auto --merge`. The pull request merges by itself when every required check is green, `coderabbit-gate` included. On a critical pull request that CodeRabbit reviews, turn it on only after you read that review: the gate checks that a review exists, not what it found. On a delicate pull request, as `AGENTS.md` defines it in "Ask first", turn it on only after the `pr-review-discipline` review in the `pr-reviewer` subagent (`.pi/agents/pr-reviewer.md`) and the maintainer's decision on its verdict. Other pull requests skip that review.
3. When another pull request merges first, yours shows `BEHIND`. Run `gh pr update-branch <N>` once; CI runs again and auto-merge finishes. CodeRabbit does not review that merge commit. When `coderabbit-gate` still passes, the pull request's own changes did not change and no new review is needed. When it fails, for example because the base took in part of the reviewed history, such as a revert the review never saw, turn auto-merge off first (`gh pr merge <N> --disable-auto`), then comment `@coderabbitai review` and read the new review as in step 1. Otherwise the pull request merges as soon as the gate passes, before anyone reads findings that sit in the review body rather than in a thread. Turn auto-merge on again (step 2) once the review is handled.
4. After yours merges, message the sessions that have open pull requests, so they run step 3.

A push of yours does not turn auto-merge off, so GitHub could merge before you read the new review. Before you push again after step 2, run `gh pr merge <N> --disable-auto`, then go back to step 1.

## Is any context lost?

No. The history of a feature lives in its merged PR, its commits, its `odd/tasks/<feature>.md` document, its GitHub issues and Engram. The folder, the local branch and the stack data are working copies: the branch is in `main`, and the stack data is local test data that `supabase db reset` rebuilds. The one exception is `verification-evidence/` (gitignored): the plan warns when it has files, so copy it first if a PR or audit needs it.

Do not clean a worktree while its PR is open, its branch is unmerged, or you plan to resume it soon (a new stack takes a while on the first `supabase start`).
