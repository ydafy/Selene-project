# 0006. Triage review findings by truth and consequence

- Status: Accepted
- Date: 2026-11-30
- Issue: #776

## Context

CodeRabbit and native review read diffs, and they can be wrong or miss context. A finding's severity label is the reviewer's opinion. The `main` ruleset requires every review thread to be resolved, not every finding to be fixed, and a reasoned reply resolves a thread. Each fix costs tests, a native review, another CodeRabbit review, and CI. [`docs/worktrees.md`](../worktrees.md), "Merge while other sessions work in parallel", step 1, already caps the review rounds and says to explain in its thread a finding that does not apply. This record adds how to judge each finding, from either reviewer, in any round.

## Decision

- Verify each finding with a test or a reproduction. If you cannot show it, reply in its thread with the reason and resolve the thread.
- Fix a true finding that fails open (it lets something unreviewed or unsafe through) now, even when it is labeled minor.
- Answer a finding that conflicts with an accepted decision with a reply that names the decision. Do not change the code unless the maintainer reopens the decision.
- Move a true finding that fails closed (it only adds friction) and costs a lot to fix to a follow-up issue, linked in its thread. A finding that shows the change stops an existing workflow, such as rejecting a valid purchase, is not friction: fix it before the merge, whatever it costs.
- Fix a cheap minor finding now. After the round cap in `docs/worktrees.md`, the cap wins, and a cheap minor finding goes to a follow-up issue too.
- Open each non-blocking advisory note of a native review as a Finding issue ([`docs/findings.md`](../findings.md)), and cite the issue in the feature's `## Log`.

## Alternatives considered

- **Triage by the reviewer's severity label.** A `major` can be false, and a `minor` can let something past a control.

## Consequences

- More threads close with a reply instead of a commit, so pull requests stay mergeable.
- Advisory notes are tracked in issues, where they get a priority and an owner.
