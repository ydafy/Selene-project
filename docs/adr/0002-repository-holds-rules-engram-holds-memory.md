# 0002. The repository holds the rules; Engram holds the learning

- Status: Accepted
- Date: 2026-12-08
- Issue: #936

## Context

`AGENTS.md` sent agents to Engram for "what was decided before, and why", and some rules lived only there. Engram is curated by the agent: what it stores is not reviewed in a pull request, does not change when a commit is reverted or a branch differs, and is found by search, which can miss. CI, other harnesses, code review tools, and new contributors cannot read it. An audit of the 1,108 Engram decisions, architecture notes, conventions, and patterns of 2026-12-08 (#936; `engram export --project selene-project`, scope `project`) found most rules already written in the repository, about fifteen rules only in memory, and about sixty memories that contradict current rules.

## Decision

- A rule that people, CI, or agents must follow or audit lives in the repository: an `AGENTS.md`, `docs/conventions.md`, a `docs/specs/` document, a skill we own, or a record in `docs/adr/`.
- Engram is the agent's memory: how a decision was reached, root causes, gotchas, session continuity, and the maintainer's preferences. When a memory leads to a rule, the rule is written in the repository and the memory points to the file.
- When a memory and the repository disagree, the repository wins, and the memory is marked "SUPERSEDED by <file>".

## Alternatives considered

- **Engram as the source of truth, the repository as a summary.** Rules would stay unreviewed and invisible outside one harness.
- **Repository only, no agent memory.** Agents would lose the history and context that make sessions continuous.
- **`engram sync` chunks committed to the repository.** They are compressed JSON that a reviewer cannot read in a diff, and the sync does not filter personal notes.

## Consequences

- A session that settles a rule writes it in the repository in the same change, and saves the learning to Engram with a pointer.
- Research behind it: OpenAI, "Harness engineering" (2026-02); GitHub Copilot Memory documentation (rules in reviewed files, memory for accumulated detail); Thoughtworks Technology Radar vol. 35 (2026-11).
