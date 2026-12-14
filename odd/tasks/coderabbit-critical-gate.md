# CodeRabbit only on critical pull requests (#769)

Status: closed

CodeRabbit's 14-day Advanced trial ended on 2026-11-29. The repository is now on the free open-source plan: no automatic reviews under 10 stars, and about one manual review per hour per GitHub identity. This feature reviews only critical pull requests, and blocks their merge until CodeRabbit has actually reviewed them. Worktree `coderabbit-gate`, branch `ci/coderabbit-critical-gate`. Closes #769.

## Specs

- S1. A pull request is critical when it changes at least one of the paths in this list. The list is kept in one file, in the repository, with a test.
  - Money, order state, database, auth and secrets: all of `supabase/**`. Edge Functions, schemas, migrations, RLS, grants, Vault and `config.toml` all live there, and almost every function touches money or order state. Splitting the folder further would cost more than the reviews it saves.
  - Agent and operating instructions: every `AGENTS.md`, `.agents/skills/` skills owned by Selene (`envia-integration`, `selene-dependency-review`, `selene-engineering-principles`, `selene-maintenance-routine`, `selene-technical-writing`, `verify-selene`), `docs/go-live.md`, `docs/findings.md`, `docs/conventions.md`.
  - Delivery and CI: `.github/**`, `.coderabbit.yaml`, Git hooks, `package.json` files, `bun.lock`, `bunfig.toml`, `scripts/ci/**`, `scripts/guards/**`.
  - Everything else is not critical: frontend screens and styles without money logic, tests outside the paths above, explanation docs (`docs/decision-log.md`, `odd/tasks/`, `docs/specs/`), and `design/`.

  From L3: "ojo, no tiene que ver nada si es de dinero o no, ya que un cambio de .md puede ser igual de critico que de dinero." From L5: "lo de dejarlo solo para temas cirticos me gusta mas, como dices, lo que toque dinero o no se quqe oteras cosas puedan entrar o se calsifiquen como criticas en el mundo del dev."

- S2. CodeRabbit reviews a pull request only when it carries the label `coderabbit`. `.coderabbit.yaml` turns automatic reviews off and uses that label as the trigger, so the consumption does not change if the repository later passes 10 stars. `auto_pause_after_reviewed_commits: 1` stops automatic reviews of later pushes. A fix is then reviewed with one `@coderabbitai review`.
- S3. CI adds the label `coderabbit` to a critical pull request on its own. No agent has to remember it. A pull request from a fork gets a read-only token, so CI cannot label it: a maintainer adds the label (`docs/worktrees.md`). A non-critical pull request never gets the label from CI.
- S4. A required check blocks the merge of a critical pull request until CodeRabbit has completed a real review that covers the pull request's current changes.
  - A rate-limited, skipped, failed or pending CodeRabbit run does not count, even when CodeRabbit's own check is green.
  - Base-branch merges do not need a new review. That covers `gh pr update-branch`, and any later commit after which the pull request's own diff against its base is unchanged.
  - A non-critical pull request passes the check at once.
  - A critical pull request whose changes are all in `.coderabbit.yaml` `path_filters` exclusions (read from the base branch), such as a `bun.lock`-only change, passes, because CodeRabbit has nothing to review (L11).
  - When the check fails, its message says why and what to do next ("waiting for a CodeRabbit review of <sha>; comment `@coderabbitai review` when capacity returns").
- S5. The new check replaces `CodeRabbit` in the required checks of the `main` ruleset (id 26177300). The other required checks stay. The maintainer approves the ruleset change before it is applied (L6).
- S6. Docs say the new rule:
  - `docs/decision-log.md` gets a new entry that supersedes the 2026-11-15 and 2026-11-17 CodeRabbit rules, with the reason (trial ended, free OSS limits) and the measured numbers from L2.
  - `docs/worktrees.md` merge steps say how to wait for, trigger, and read the review of a critical pull request.
  - `docs/findings.md:144` stops saying that CodeRabbit reviews every PR.
  - The decision-log entry also records why the repository is public: CodeRabbit's free plan reviews public repositories only, and private ones need a paid plan (L1, L2).
- S7. After the must-haves, show the maintainer the local CodeRabbit CLI option (separate quota, 3 reviews per hour) so they decide whether to adopt it now or record it. From L7: "me gustaria verlo cunado terminemos los musthave para evr si lo metemos de una o lo anotamos o lo que sea."

## Tasks

| ID  | Specs | Route  | Est. lines | Commit                             |
| --- | ----- | ------ | ---------- | ---------------------------------- |
| T1  | S1-S4 | worker | ~300       |                                    |
| T2  | S6    | inline | ~60        |                                    |
| T3  | S5    | parent | 0 (API)    | ruleset 26177300, 2026-12-01 (L17) |
| T4  | S7    | parent | 0          | docs/control-change-rule (L18)     |
| T5  | S4    | worker | ~250       |                                    |

T1 and T5 change CI (high-risk item 5): each gets its own commit, an independent verifier, and its native review before T2 lands on top of it. T3 runs after the pull request merges, because the ruleset must not require a check that `main` does not run yet.

## Log

- L1 (maintainer, 2026-11-29, verbatim): "se supone que era gratis para repos abiertos, por eso se tomo la decicion de dejar el rpeo abierto, ya que vovlerlo provado es donde se paga el plan, lo cual se tomo como un nice-to-have en un futuro y primero probar la herramienta, pero en ninsgun momento cunado se hice el setup de coderabbit se comento que tamebin habia limite de uso de sta herramienta, por eso siempre que hacia un pr psaba el ci code rabbit, incluso para las cosas mas minimas, y ojo, no tiene que ver nada si es de dinero o no, ya que un cambio de .md puede ser igual de critico que de dinero."
- L2 (evidence, 2026-11-29):
  - On #768, CodeRabbit posted "This repository does not receive automatic reviews because it has fewer than 10 stars". A manual `@coderabbitai review` then answered "Review limit reached".
  - The maintainer's CodeRabbit billing page shows "Advanced, Cancelled, 1 seat, No cost, Cancelled on 29 Nov 2026". That is the 14-day trial for new organizations. CodeRabbit was set up on 2026-11-15 (#595).
  - From https://docs.coderabbit.ai/management/plans and `/management/rate-limits`:
    - The OSS plan gives 1 to 10 PR reviews per developer per hour, depending on star count.
    - Repositories under 10 stars get manual triggers only.
    - A review is counted per push, per `@coderabbitai review`, and per update-branch.
    - A rate-limited check passes by design.
    - CLI reviews have their own limit of 3 per hour.
    - The private-repository free plan gives summaries only.
  - PRs since 2026-11-15: 81. The busiest day was 2026-11-16, with 18 PRs and 20,465 lines, all reviewed during the trial.
  - Community precedents for a gate that refuses a rate-limit stub: `jaylfc/taOS` `.github/workflows/bot-review-gate.yml` (33 PRs merged in one week with only a rate-limit notice), and prismalens/prismalens#301.
- L3 (maintainer, 2026-11-29, verbatim): "ojo, no tiene que ver nada si es de dinero o no, ya que un cambio de .md puede ser igual de critico que de dinero."
- L4 (maintainer, 2026-11-29, verbatim): "Advanced Cancelled Seats 1 seat Manage seats Current monthly cost No cost Cancelled on 29 Nov 2026, enotnces tiene sentido."
- L5 (maintainer, 2026-11-29, verbatim): "ahora lo de dejarlo solo para temas cirticos me gusta mas, como dices, lo que toque dinero o no se quqe oteras cosas puedan entrar o se calsifiquen como criticas en el mundo del dev."
- L6 (maintainer, 2026-11-29, verbatim, approving the must-haves: the critical-PR gate, automatic labelling with the label trigger, and `auto_pause_after_reviewed_commits: 1`): "okey me gusta master. [...] Me gusta todo master dale, continuemos." The critical path list of S1 was presented before this approval and accepted with it.
- L7 (maintainer, 2026-11-29, verbatim): "latabla que mandaste me gusta hasta el piunto 'CLI local antes de abrir PRs críticos', lo pusiste como nice-to-have, pero me gustaria verlo cunado terminemos los musthave para evr si lo metemos de una o lo anotamos o lo que sea. Sobre pagar Essentials, lo mas seguro es que lo hagamos, recuerda que estamos dispuestos a invertir asi que lo hablo con mis soscios pero lo mass seguro es que lo pagemos, pero bueno, a nefocarnos en hoy."
- L8 (decision, 2026-11-29): Paying for CodeRabbit Essentials is likely but outside this feature. The gate in S4 is still needed on a paid plan, because a rate-limited run passes CodeRabbit's check on every plan.
- L9 (evidence, 2026-11-29): the native reviews and the independent verifier found the following.
  - Review of `9e397b7b`: approved after one correction (`deb452c0`, the exclusions are read from the base branch).
  - Review of `d0b311b6`: escalated. Its finding claimed the gate script was missing, but the script is in the base. Reported on gentle-ai#6231.
  - Advisory findings were fixed in `41009d02`.
  - The verifier passed S1-S4 and confirmed from https://docs.coderabbit.ai/pr-reviews/when-reviews-run that "A positive entry in `labels` starts a review even when `enabled` is `false`". With fewer than 10 stars that review still needs a manual `@coderabbitai review`.
- L10 (maintainer decisions, 2026-11-29):
  - F1 is accepted and documented: a pull request runs its own copy of the workflow and the gate script, so editing them can make the gate pass. Those paths are critical, so the native review and the maintainer see every change to them.
  - F2: the maintainer sets CodeRabbit's **Configuration source** to **Custom: `main`** (https://docs.coderabbit.ai/configuration/branch), so a pull request cannot change the configuration of its own review.
  - F3 is accepted. See L11.
- L11 (decision, 2026-11-29): a change only to `path_filters` exclusions, such as `bun.lock`, needs no CodeRabbit review. `bun audit` in CI and the dependency routine already cover lockfiles.
- L12 (evidence, 2026-11-29):
  - Fresh native review of the whole range `415e9a3d..c459ad44` (lineage review-4029efb43cc12477): approved. Its advisory findings: R1 (whitespace) and R4-002 (fork 403) are fixed (L14); R3-001 and R4-001 (a gate run still running when CodeRabbit finishes) are #779; R3-002 and R3-003 (untested rerun-gate jq filters and `isCompletedReview` conditions) are #781.
  - F2: the CodeRabbit web app refused to change Configuration source with "Only your CodeRabbit organization admins can change the configuration source". Per https://docs.coderabbit.ai/management/roles, roles are set at initial account setup and are shown on the **Subscription** page. Next step: the maintainer checks their role there. If it is Member, ask support to restore Admin. If it is Admin, report a bug. Support is the in-app widget (profile, bottom left, **Contact Support**) or Discord for free users.
- L13 (maintainer, 2026-11-30, verbatim): "CodeRabbit dejó 11 comentarios en el #776 (review sobre de9eec3c). Para cada uno: 1. Verificalo contra el código con un test o una reproducción. Si no se demuestra, respondé en su hilo por qué y resolvelo. 2. Si es real, corregí primero los que fallan hacia lo inseguro (dejan pasar un PR sin review), sin importar si dicen Major o Minor. Después, los rápidos. Lo que falle hacia lo seguro y lleve mucho trabajo va a un issue de seguimiento, con respuesta en el hilo. 3. El comentario sobre ediciones idénticas en lugares distintos (gate.ts:230) choca con la decisión F4 (-U0, L9-L10): respondé con ese motivo y no lo corrijas sin preguntarme."
- L14 (triage of the 11 comments, 2026-11-30). Each finding was reproduced with a failing test before its fix.
  - Fail open, fixed: a review that started before the pull request's base changed (new base branch or force push, read from the GraphQL timeline) no longer counts (`gate.ts:121`). `git patch-id --verbatim` replaces `--stable`, so a whitespace-only change needs a new review (`gate.ts:239`, L12 R1). A reviewed commit whose merge base excluded a path that the base no longer excludes no longer counts; an exclusion the base adds keeps the review (`gate.ts:404`).
  - Fail safe and quick, fixed: the head's patch id is computed before any review history, so an excluded-only change passes without API reads (`gate.ts:383`). The head's check runs are read first, and the other commits only when no review covers the head (`gate.ts:396`). A labelling failure no longer fails a passing decision, and GitHub's read-only token error ("Resource not accessible by integration") says a maintainer adds the label (workflow line 38, L12 R4-002).
  - Docs, fixed: `docs/worktrees.md` says to comment `@coderabbitai review` once the label is on; `docs/decision-log.md` says only a review that runs counts against the limit.
  - Answered, not changed: identical edits moved to another place keep the patch id because of `-U0`, chosen so base edits near the pull request's lines need no new review (`gate.ts:230`). The auto-merge step depends on T3, which runs right after this pull request merges (`docs/worktrees.md:97`).
  - Follow-up issue: a gate run still running when CodeRabbit finishes is never re-run (workflow line 95, L12 R3-001 and R4-001). It fails closed.
  - Commits `709ee02b` and `ca76872b`. Native reviews approved both (lineages review-db21d25cf4c1a85e and review-416f14405eb0d863); the second applies three advisory findings of the first and the verifier's A1 (a review that started before a base change and finished after it). The independent verifier passed V1-V6 on `709ee02b`.
- L15 (CodeRabbit's second review of #776, on `b9f76ef6`, 2026-12-01): the gate passed and CI was green, with 9 inline comments and 1 outside the diff. The maintainer chose, verbatim: "Una vuelta más y mergear" (fix what fails open and the quick ones, one native review, one more `@coderabbitai review`; what comes back and does not fail open goes to issues, then merge). T5 covers the gate changes:
  - G1 (fail open, `gate.ts:159` and `gate.ts:509`): the base can take in part of a reviewed commit's history after the review, for example a merge into `main` of a pull request that shares commits with this one. The merge base then moves forward, and the recomputed diff can include a change the review never saw (a revert inside the pull request). A completed review of commit X that started at time S no longer counts when `git merge-base <T> X` differs from `git merge-base <base> X`, where T is the newest first-parent commit of the base committed before S (`git rev-list -1 --first-parent --before=<S> <base>`). With no such T, or no start time, the review does not count. A retarget or force push stays covered by `baseChangedAt`.
  - G2 (fail open, `gate.ts:469`): two pull requests can share a head commit with different bases, and the check runs of that commit hold both reviews. A completed review counts only when its summary links this pull request (`/pull/<number>?` or `/pull/<number>)` in the CodeRabbit link of the summary). A summary without that link does not count. The check run's `pull_requests` field does not tell them apart, because GitHub lists every pull request with that head.
  - G3 (fail safe, `gate.ts:463`): a dropped exclusion makes a review stale only when it matches a path in the reviewed commit's diff against its merge base, matched by Git itself (`git diff --name-only <merge base> <sha> -- ':(glob)<pattern>'`).
  - G4 (fail safe, `gate.ts:395`): the labels are read only for a critical pull request; a non-critical pull request makes no API call.
  - G5 (fail safe, `gate.ts:500`): older commits are read newest first, and the reading stops as soon as one of them has a review that covers the head's patch id.
  - Answered, not changed: more than 100 CodeRabbit check runs on one commit (outside the diff, `gate.ts:469`) does not happen and fails closed. Docs (`docs/worktrees.md:87`, an excluded-only change and fork pull requests) and the backlog in L12 (`odd/tasks`, line 79) are fixed inline.
- L16 (T5 evidence, 2026-12-01): G1-G5 in `2763936b` (native review review-a5e687cee0736e25 approved). The verifier passed G1, G2, G4 and G5 and failed G3: Git's glob read a dropped `gen/*.{txt,md}` or `*.txt` exclusion as matching nothing, so a review CodeRabbit had limited stayed valid. `b8fe1ea8` treats a dropped exclusion as matching when Git's glob, Bun's glob (braces), or a file-name match for a pattern without a folder matches a changed path, and any extglob group as matching (native review review-4e38a556dbcaff12 approved; its test-gap advisories are on #781).
- L17 (T3 evidence, 2026-12-01): #776 merged as `fe60ce8f` with every check green and every review thread resolved. The third CodeRabbit review's findings went to #785 (files CodeRabbit skips by default, accepted like L11 by the maintainer: "Aceptarlo como L11, issue y mergear") and #786 (fail-safe follow-ups). With the maintainer's approval ("Sí, aplicalo apenas mergee"), ruleset 26177300 now requires `coderabbit-gate` (GitHub Actions, 15368) instead of `CodeRabbit` (347564); `test`, `db-test`, `e2e`, `commit-messages` and `repo-checks` are unchanged, read back from the API after the change.
- L18 (T4, maintainer, 2026-12-01, verbatim choice): "Adoptarlo ahora". Recorded in `docs/decision-log.md`, "2026-12-01: Run the CodeRabbit CLI Before a Critical Pull Request", and step 1 of `docs/worktrees.md`. The maintainer installs and signs in to the CLI. In the same pull request, §13 of `selene-engineering-principles` asks for the ways past a control before its specs are final, after the maintainer approved it ("has eso porfa. las dos cosas"); the Gentle side is Gentleman-Programming/gentle-ai#6362.
