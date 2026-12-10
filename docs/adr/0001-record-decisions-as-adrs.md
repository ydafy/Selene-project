# 0001. Record decisions as one file each

- Status: Accepted
- Date: 2026-12-08
- Issue: #936

## Context

`docs/decision-log.md` held every decision in one file, 495 lines long by December 2026 (`wc -l docs/decision-log.md`). Several worktrees append to it in parallel, so entries collide in merges. A log entry has no status, so a replaced decision reads like a current one unless the reader finds the later entry, and entries never record the options that lost.

## Decision

Each new decision is an Architecture Decision Record in `docs/adr/`, one numbered file per decision, using [`template.md`](template.md): context, decision, alternatives considered, consequences, and a status that names the record that replaces it. `docs/decision-log.md` stays as frozen history, because many documents cite its sections.

## Alternatives considered

- **Keep appending to `docs/decision-log.md` with extra fields.** One file still collides across worktrees, and a status line inside a long log is easy to miss.
- **Keep decisions in Engram only.** Agent memory is not reviewed in a pull request, not versioned with the code, and invisible to CI, other harnesses, and new contributors ([0002](0002-repository-holds-rules-engram-holds-memory.md)).

## Consequences

- Each decision has one link, one status, and its own review diff.
- Readers check two places for history: `docs/adr/` first, then the frozen log.
- A record that changes a rule is committed with the change it governs.
