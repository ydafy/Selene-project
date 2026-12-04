# Findings and ideas

How to record a bug, gap, idea, or vulnerability that is not part of the task you are doing. `AGENTS.md`, "Findings outside the current work", states the rule: do not fix it, record it and continue. This page is the procedure.

## Before you start an issue or a module

Read the open issues and the draft Security Advisories related to the work, and say which ones it covers. Related means any of:

- the issues the body of your issue names, and the ones that name it (its timeline);
- the open issues with the same `area:*` label;
- the open issues that name the same files, scripts, or commands, found by searching for each of them.

```bash
gh issue view <N> -R ydafy/Selene-project --comments
gh api --paginate repos/ydafy/Selene-project/issues/<N>/timeline --jq '.[] | select(.event == "cross-referenced") | .source.issue.html_url'
gh issue list -R ydafy/Selene-project --label area:<area> --limit 200
gh issue list -R ydafy/Selene-project --search "<file, script, or command>" --limit 200
gh api --paginate "repos/ydafy/Selene-project/security-advisories?state=draft"
```

Pass `-R ydafy/Selene-project`: without it, `gh` can resolve another repository and return its issues. Pass `--limit`: `gh issue list` stops at 30 issues by default and does not say it cut the list.

When an open issue changes the same code as your work, propose bundling it in the same branch, with the reason and its rough size; the maintainer decides. A fix that would turn into a dangerous one once your change lands (for example a warning in code you are about to automate) is a strong candidate. Do not bundle an issue only because it is in the same area.

## Record a finding

A finding is a bug or gap that is not part of the task. Open a GitHub issue without asking first.

1. Search open and closed issues for a duplicate (`--dry-run` in "Open an issue" lists the closest ones).
2. Search for the open roadmap that owns it, as "Link an issue to its roadmap" below says.
3. Open the issue with `bun run issue:new finding`, as "Open an issue" below says.
4. Write it so the maintainer understands it without the code open, and fill "Done when" with the check or behavior that proves the fix.
5. Pick the priority and area options of the form. `.github/workflows/issue-labels.yml` sets the `priority:*` and `area:*` labels from the `### Priority` and `### Area` headings of the body, so change a priority by editing the body, not the label.
6. Decide whether it blocks the launch ("Go-live" below).
7. Cite the issue number in the feature's `## Log`.

## Go-live

The GitHub milestone `Go-live` holds the issues Selene must not launch with. Every other open issue is real and stays open, but it ships and gets fixed after launch. Decide once, when the issue is opened, and change the decision only when new evidence arrives.

An issue blocks the launch when it is a money, data loss, security, or privacy defect, however rare. Otherwise answer three questions:

1. What happens if a real user hits it: lost money or trust, or an annoyance?
2. Can it change after launch with a deploy, or does it get expensive once real users and data exist (data model, money format, onboarding scheme)?
3. Would we see it (Sentry, an alert, an admin view) and fix it fast, or would it fail silently?

It blocks when the answer is serious harm, expensive to change later, or silent. A broken main journey (publish, buy, ship, get paid, report a problem) and a legal or app store requirement also block. Never add an issue to get it noticed.

When it blocks, set the milestone (`gh issue edit <N> --milestone Go-live`) and comment `Go-live: blocks launch.` with the rule and a one-line reason. When it does not, say so in your report to the maintainer. A private advisory never goes in the milestone; it blocks the launch until it is fixed.

## Record an idea

An idea is a feature, tool, or process worth doing later, in the short, medium, or long term. It is not a defect. Record it when it comes up, whether you found it in the work or discussed it with the maintainer, so no session loses it.

1. Search open and closed issues for a duplicate (`--dry-run` in "Open an issue" lists the closest ones).
2. Search for the open roadmap that owns it, as "Link an issue to its roadmap" below says.
3. Open the issue with `bun run issue:new idea`, as "Open an issue" below says.
4. Fill "When to revisit".
5. Tell the maintainer the issue number.
6. Cite the issue number in the feature's `## Log`.

An idea blocks the launch only when it fixes something that meets the "Go-live" rule; decide it the same way.

Do not keep backlog lists in `odd/tasks/`.

## Open an issue

Open Findings, Ideas, and agent mistakes with `bun run issue:new`, never with `gh issue create` and a body written by hand. Hand-written bodies drifted from the forms, and the labeler could not label them (#797).

1. Read the form in `.github/ISSUE_TEMPLATE/<form>.yml`: `finding`, `idea`, or `agent-mistake`.
2. Write the answers to a JSON file outside the repository, keyed by each field's `id`. A dropdown answer is one option, copied exactly. Leave out an optional field you have nothing for.

   ```json
   {
     "what": "The problem in plain words.",
     "where": "supabase/schemas/public/functions/fn_example.sql:12",
     "impact": "Who is affected and what breaks.",
     "done-when": "The check that proves the fix.",
     "priority": "Medium (edge case or degraded experience)",
     "area": "Database",
     "found-while": "odd/tasks/<feature>.md"
   }
   ```

3. Check it with `--dry-run`. It prints the title, labels, and body without creating anything, then lists up to five open and closed issues whose titles have the summary's words. If one of them already covers it, comment there instead of opening a new one. The list only warns, because GitHub search is fuzzy: also search with other words when the summary is unusual.

   ```bash
   bun run issue:new finding --title "<short summary>" --answers <file> --dry-run
   ```

4. Run the same command without `--dry-run`. It prints the new issue's URL.

The command adds the form's title prefix (`[Finding] `) and labels, and writes one `### <label>` heading per field, in form order. Before calling `gh`, it refuses a missing required answer, a field the form does not have, a dropdown answer that is not exactly one option (it lists the valid options), and a line that starts with `###` and a space in a free-text field, which the labeler would read as another section. A field the form renders as a code block, such as a Finding's Evidence, keeps such lines. If `gh` fails, check the issue list before you run it again, so you do not open the issue twice.

If a Finding's body later loses a `### Priority` or `### Area` answer (an edit by hand), the labeler leaves that label group unchanged and comments once on the issue with the valid options. Fix the body, and the labeler runs again on the edit.

## Link an issue to its roadmap

A Finding or an Idea that belongs to an open roadmap and does not name it gets fixed alone, or stays loose in the backlog. On 2026-11-27, #749 and #750 broke rules that the disputes roadmap #261 already stated, and the links were added by hand afterwards.

1. List the open roadmaps. Their parent issues have titles that start with `[Idea] Roadmap:`, and most have no `area:*` label, so search by title and keep only the parents:

   ```bash
   gh issue list --state open --search '"Roadmap:" in:title' --limit 200 --json number,title \
     --jq '.[] | select(.title | startswith("[Idea] Roadmap:")) | "\(.number) \(.title)"'
   ```

2. For a roadmap whose goal covers the issue, read its items and find the one whose rule the issue breaks or whose work would fix it:

   ```bash
   gh api --paginate repos/ydafy/Selene-project/issues/<parent>/sub_issues --jq '.[] | "\(.number) \(.state) \(.title)"'
   ```

3. If a roadmap owns the issue, add a line to its body: `Belongs to #<parent>, item #<item>`, or `Belongs to #<parent>` when no item owns it.
4. After you open the issue, comment on the item that owns it, or on the parent when no item does: the issue number and the rule it breaks. A session that works on the item reads its comments first (`docs/roadmaps.md`).

Never attach a Finding or an Idea as a sub-issue of the roadmap. It is not a roadmap item (`docs/roadmaps.md`), and it would count in the parent's progress.

## Record a repeated agent mistake

An agent mistake is something the maintainer corrected that no check, test, or type catches. Record it without asking first. The record is how `selene-engineering-principles` ("Encode repeated mistakes in structure") knows that a mistake happened twice. Record only mistakes the maintainer corrected, not what you noticed and fixed yourself.

1. Search the open issues for the same mistake: `gh issue list --label agent-mistake --search <topic>`.
2. If none matches, open one with `bun run issue:new agent-mistake`, as "Open an issue" below says: what the agent did, what the maintainer expected, and the evidence (a commit, a feature's `## Log` entry, or the session date).
3. If one matches, the mistake happened twice. Comment on that issue with the new evidence. Then propose a fix to the maintainer at the highest level that works: architecture, types, a guard or lint, a behavior test, and a rule in `AGENTS.md` or a skill only last.
4. The PR that adds the fix says `Closes #N`.

The issue is the only record of the occurrences. Do not copy it to Engram. When the fix lands, Engram records the decision like any other decision.

## Report a vulnerability

A vulnerability affects auth, permissions, secrets, money integrity, or data exposure. This repository is public, so while the vulnerability is unfixed, never describe it in an issue, a PR, a commit message, or any file in the repository.

1. Tell the maintainer in the session.
2. Draft a private Security Advisory (`SECURITY.md`).
3. Fix it in a pull request against `main` in the advisory's temporary private fork, not in a PR on this repository: the repository is public, and so are its pull requests and CodeRabbit's comments on them. GitHub runs no status checks and no branch protection in that fork, so run locally on the fork's branch every check that `.github/workflows/ci.yml` runs, plus the checks from `AGENTS.md`, "Verifying a change".
4. Bring the fork's branch up to date with the current `main` and rerun the checks, so the deploy does not roll back newer production code. Then deploy from that branch before merging, in the main checkout with the fork's branch checked out: migrations through `supabase/AGENTS.md`, "When a change touches Supabase", step 4, and Edge Functions by the maintainer. This is the only exception to deploying from `main`. Merging first would publish the patch while production is still vulnerable, and longer if the deploy fails.
5. Right after the maintainer confirms the deploy, merge that pull request into `main` from the advisory ("Merge pull request(s)") so `main` matches production again, then close the advisory yourself. Do not publish it.

```bash
gh api -X PATCH repos/ydafy/Selene-project/security-advisories/<GHSA-id> -f state=closed
```

## Close an issue

A PR that fixes an issue says `Closes #N`. Close an issue by hand only with the maintainer's decision.
