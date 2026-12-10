# 0009. Agents merge their own pull requests

- Status: Accepted
- Date: 2026-12-10
- Issue: #935

## Context

`AGENTS.md` let an agent push, open a pull request, or merge only when the maintainer asked, and a delicate pull request needed the maintainer to read the `pr-review-discipline` verdict first. With several sessions in parallel, every merge waited for the maintainer, while the checks that decide whether a change is safe already run on their own: the `main` ruleset requires a pull request, every CI job on an up-to-date branch, `coderabbit-gate` on critical paths, and no unresolved review thread (`docs/decision-log.md`, 2026-11-09 and 2026-11-17).

## Decision

- An agent pushes its branch and opens its pull request without asking, except a vulnerability fix, which goes through the advisory's private fork (`docs/findings.md`, "Report a vulnerability"). It merges the pull request itself (auto-merge included, `docs/worktrees.md` step 2) once CI passes, CodeRabbit has reviewed when its gate asks, the native review has passed when due, and, for a delicate pull request (money, SQL or migrations, RLS or grants, auth, webhooks or cron, or a control), the `pr-reviewer` subagent returned "merge". "Merge after changes" means fix and review again; "do not merge" goes to the maintainer.
- The maintainer still approves before the merge of a pull request that changes a control (CI, the ruleset, a Git hook, a required check, a security rule in agent instructions) or fixes a vulnerability. An agent never loosens its own guardrails.
- Before merging, the agent tells the other sessions and waits for its turn; pull requests with migrations merge one at a time, the oldest timestamp first.

## Alternatives considered

- **Keep the maintainer's approval on every merge.** Every merge waits for a person who adds no check the ruleset does not already run.
- **Let agents merge everything, controls included.** An agent could merge a change that weakens the checks that review it.

## Consequences

- Merges no longer wait for the maintainer, except for controls, vulnerability fixes, and a "do not merge" verdict.
- A merge to `main` deploys to staging only; production is deployed separately at go-live (`docs/go-live.md`).
- Replaces the rule in `AGENTS.md`, "Ask first", that an agent pushes, opens a pull request, or merges only when asked, and the maintainer's decision on the `pr-reviewer` verdict in `docs/decision-log.md`, "2026-12-09: pr-review-discipline Runs Only on Delicate Pull Requests"; which pull requests get `pr-reviewer` stays as that entry says.
