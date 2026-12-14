# Worktree sweep

Status: closed

`worktree:clean` removes every stale Supabase stack of this repository with no extra command (#824), fixes the `--stale-stacks` warnings of #511, and adds a rule for finding related issues before starting one.
Branch: `chore/worktree-sweep`. Worktree: `C:/dev/School-portal-worktrees/worktree-sweep`.

## Specs

- S1 (#824): "when a worktree or a branch is finished, everything that belongs to it is deleted (folder, branch, stacks, stack data), with no extra command to remember." `worktree:clean <name>` plans and, with `--yes`, destroys the stale stacks of every worktree of this repository, not only the stacks of the removed worktree.
- S2 (#511): fix the four `scripts/dev/worktree-clean.ts` warnings: `running` relies on `owner === "reachable"` only; an unmerged branch is reported before a running stack; undecodable stacks run one `docker ps` each; `branchState` treats a branch that exists only on the remote as deleted. The e2e helper and wording warnings of #511 stay open.
- S3 (maintainer, 2026-12-03): "delegar --orphans a supabase stack prune". Stacks whose worktree folder is gone are destroyed by the Supabase CLI (`supabase stack destroy`, which also removes volumes), not by deleting their folder; the repository scope stays.
- S4: the routine runs the full plan instead of `--orphans`; `docs/worktrees.md` and `docs/maintenance.md` say so. #772 (open the session from the worktree folder) rides along.
- S5 (maintainer, 2026-12-03): before starting an issue, an agent looks for related open issues it could solve in the same session and proposes bundling them; `AGENTS.md:117` stops citing `gh issue list --search`, which returns issues of other repositories.

## Tasks

- T1 | S1-S3 | worker mx86r7g4-2-llu3 | `worktree-clean.ts` and its tests | Commit: see L5
- T2 | S4 | inline | docs/worktrees.md, docs/maintenance.md (with T1) | Commit: see L5
- T3 | S5 | inline | AGENTS.md, docs/findings.md | Commit: see L6

## Log

- L1 (2026-12-03, maintainer): "master auditoriemos el issue #824, dime que opinas y como lo atcamos o que propones en general al comando que limpia los woktree [...] investigar en intternet que hacen los equipos pros [...] queria saber si tu o los agnetes tienen una instrucion o algo que inevtiguen si ae issues realacionados [...]"
- L2 (2026-12-03, maintainer decisions): "#824: Eso + delegar --orphans a supabase stack prune"; "Regla primos: Sí, en el mismo PR"; "candidate-views: Reportar upstream a gentle-ai".
- L4 (T1 design, parent): one stack pass serves every mode.
  - `planStaleStacks` takes `folderExists(path)`. Keep-rule order: current branch of a listed worktree → running (`running: stop it first`) → project folder gone (stale, `worktree folder deleted`, whatever the branch) → no branch recorded → branch state. Scope stays `orphanScopes`.
  - Running (#511 bullets 1 and 3): one `docker ps --format '{{.Label "com.supabase.stack"}}'` call gives the set of running stack ids; a stack is running when the CLI owner is `reachable` OR its id is in that set. When Docker does not answer, every stack counts as running (kept). Exported pure helper, unit tested. Undecodable stacks use the same set (no per-stack `docker ps`).
  - Branch state (#511 bullet 4): exported pure `classifyBranch(local, remote)` where each is `'merged' | 'unmerged' | null` (null = ref absent): local wins, then `refs/remotes/origin/<branch>`, else `missing`.
  - `--orphans` is removed (parseArgs rejects it; usage line updated); `findOrphanStacks`, `cleanOrphans`, `findStacksForRoot` and `CleanInput.stackDirs` go away. Stacks of a removed or leftover worktree are destroyed by the stack pass with `supabase stack destroy --stack <id> --yes` (undecodable ones: folder delete), not by deleting folders; `finishLeftover`'s per-folder docker check goes away (the running rule covers it).
  - `planWorktreeClean`/`planLeftover` replace the `delete Supabase stack data` steps with one last step: `destroy the stale Supabase stacks of this repository, this worktree's included (listed below)`.
  - `worktree:clean <name>` without `--yes`: prints its steps, then the stack plan computed as if the target were gone (target dropped from the worktree list, its folder counted as missing). If `supabase stack list` fails, print a warning, not a blocker. With `--yes`: after the removal, prune and `fetch --prune`, recompute the stack plan for real and destroy the stale ones; failures join `problems` (exit 1, `finished with problems`). Same after a leftover removal.
  - `--stale-stacks [--yes]` keeps working and now also covers stacks of deleted worktree folders.
- L3: `supabase stack prune` (CLI 3.4.0) destroys stacks of every project on the machine whose folder is gone. To keep the repository scope, the command reads `supabase stack list` and runs `supabase stack destroy` only for stacks under the main checkout or `<main>-worktrees`.
- L5 (T1, T2): worker RED 14 pass / 5 fail (missing `classifyBranch` export; four CLI cases), GREEN 58/0; parent rerun with the agent-instructions guard 85/0; lint, typecheck, format:check pass. The `docker ps` template uses a Go raw string (backticks) because Bun refuses a double quote in a `.cmd` shim's arguments. A stack kept because it runs after a leftover removal exits 0 (a kept stack is not a failure). Real read-only `--stale-stacks` plan from the main checkout on 2026-12-03: 11 stale stacks (10 of `money-core`, 1 of the main checkout), 3 kept. Commit: the commit that adds this line.
- L6 (T3): the agent-instructions guard passes; `gh api search/issues -f q=...` returns 404 (the field makes it a POST), so the docs use `gh issue list -R`. Upstream: occurrence comment on gentle-ai#4003 for the 39 leftover candidate views. Commit: the commit that adds this line.
- L7: CodeRabbit CLI round 1 (2 minor findings) fixed: a listed worktree whose folder is gone no longer protects its stack (RED 40/1, GREEN); the findings.md commands pass `--limit 200` (gh stops at 30). Commit: the commit that adds this line.
- L8: CodeRabbit CLI round 2 (--full, because #826 breaks the incremental round on an unpushed branch): 5 findings. Fixed the major one: the plan showed the removed worktree's own running stack as kept although --yes stops it first (RED 17/1, GREEN 59/0). Not fixed under the round cap (none lets something past a control): prune remote refs before classifying (a stale remote ref only keeps a stack), recheck running before deleting undecodable folders, two docs wording notes. Commit: the commit that adds this line.
- L9: CodeRabbit PR review 1 (8b6ceb89): fixed a project nested inside the main checkout counting as ours (RED 41/1, GREEN 87/0), the cross-reference command prints html_url, odd/tasks/agent-instructions.md names the new heading; the branch-switch race is documented as an accepted limit; the out-of-scope check is answered (the maintainer chose one PR, L2). Commit: the commit that adds this line.
