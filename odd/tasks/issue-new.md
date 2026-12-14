# issue-new: create issues through a validating command

Status: closed

Agents keep opening Finding, Idea and agent-mistake issues with freehand bodies, so the labeler cannot label them (#797).
This feature adds `bun run issue:new`, which builds the body from the issue form and refuses invalid answers before `gh issue create`.

## Specs

- S1. `bun run issue:new <form>` reads `.github/ISSUE_TEMPLATE/<form>.yml` and an answers JSON file keyed by field `id`. It refuses, before calling `gh`, a missing or blank required answer, an unknown field id, and a dropdown answer that is not exactly one of the form's options (the error lists the options). It renders `### <label>` for every answer field in form order, `_No response_` for an empty optional field, fences a `render:` field, and creates the issue with the form's title prefix and labels. `--dry-run` prints the title, labels and body without calling `gh`.
- S2. The Finding form gets an optional "Done when" field: the check or behavior that proves the finding is fixed.
- S3. A new `agent-mistake` form: what the agent did, what the maintainer expected, evidence (required); why no check caught it, proposed fix (optional); title prefix `[Agent mistake] `, label `agent-mistake`.
- S4. `docs/findings.md` and `AGENTS.md` point Findings, Ideas and agent mistakes to `bun run issue:new`, instead of the `gentle-ai-issue-creation` skill and a hand-copied body skeleton. The labeler test checks that a Finding rendered by `issue:new` gets its `priority:*` and `area:*` labels.
- S6. `--dry-run` also lists up to five open and closed issues whose titles have the summary's words, as possible duplicates. It only warns: it never blocks, and a failed search still prints the preview.
- S5. #790, #795 and #796 use the Finding form headings and carry `priority:*` and `area:*` labels.

## Tasks

- T1 (S5) inline. Rewrite the three bodies, plus Idea #793 (same freehand headings). Done 2026-12-01; #790, #795, #796 got `priority:*` and `area:*`.
- T2 (S1) inline. `scripts/dev/issue-new.ts`, its test, `issue:new` in `package.json`. Commit: 95b3c872 (584 lines, past the ~400 slice: the test is about half).
- T3 (S2, S3) inline. Finding "Done when" field, `agent-mistake.yml`. Commit: 2fada567.
- T4 (S4) inline. `docs/findings.md`, `AGENTS.md`, `scripts/ci/label-finding.test.ts`. Commit: 000c168d. CodeRabbit CLI finding (`--title --dry-run` swallowed the flag) fixed in f48e9647.
- T6 (S6) inline. Duplicate list in `--dry-run`, docs step. Commit: this one.
- T5 (S1-S6) inline. Full checks, dry runs against the real forms, labels of #790/#795/#796, PR `Closes #797`.

## Log

- L1 (2026-12-01, maintainer): "master , ya van varios issues segun yo que git hub acction pone un comentario, ejempplo el 796, dime, que opinas?" Then: "investiga mas a fodno todo este tema de issue creation de nuestro repo"; after research on how teams create issues for coding agents, chose "Plan completo": script `issue:new` that validates before creating plus a guard test; `agent-mistake` form; optional "Done when" field in Finding; docs pointing to the script; fix #790/#795/#796; issue, feature document and a small PR.
- L2: Research: arXiv 2512.21426 (self-contained, scoped issues with expected behavior merge more often); GitHub Agentic Workflows "safe outputs" (the agent emits structured output, a separate step validates and creates the issue). Out of scope as overengineering for a solo repository: AI triage in CI, an issue linter, issue types (#514 tracks them).
- L3: Tracking issue #797 (`agent-mistake`).
- L4: The three other sessions (coderabbit-gate, #648, #652) confirmed no overlap. CodeRabbit PR review slot reserved after #792 (~01:02 UTC); run the CodeRabbit CLI before pushing.
- L5 (maintainer, on "No evita duplicados"): "si sumalo ya que, dale master, suna a quick win". Added as S6/T6.
- L6: The first push failed in pre-push: `codegraph-refresh.test.ts` timed out (unrelated, passes alone). Recorded as #798, the first issue opened with `issue:new`.
- L7: Maintainer moved #800 ahead of #799 in the CodeRabbit queue. The PR review (02:15 UTC) found that a free-text `### Priority` line would add a second section the labeler reads; fixed in 6eef1495 (refused, fenced fields kept).
