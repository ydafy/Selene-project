# Feature document lifecycle and living spec freshness (#940, #941, #942)

Status: active

Items 5-7 of roadmap #935. Feature documents get a status, specs say which code they describe, and a required check stops a pull request that changes that code without touching the spec. The weekly routine sweeps what is left.
Branch: `docs/spec-lifecycle-940`. Worktree: `C:/dev/School-portal-worktrees/knowledge-base`.

## Specs

- S1 (#940). Every `odd/tasks/*.md` document has a `Status: active` or `Status: closed` line right after its title. Documents stay where they are: the harness resume and the Engram mirrors find them by path. A guard test fails when a document lacks the line or has another value.
- S2 (#940). When a feature closes, its behavior changes are merged into the matching `docs/specs/` document, and its status becomes `closed`. The rule is written where the feature-document workflow is described (`docs/roadmaps.md`, "A large item gets a feature document").
- S3 (#941). Every `docs/specs/*.md` starts with front matter: `status` (`current` or `draft`), `verified` (a `YYYY-MM-DD` date) and `sources` (narrow globs of the files whose behavior the spec describes). A guard test fails when the front matter is missing or malformed, or when a `sources` glob matches no tracked file.
- S4 (#941). Maintainer decision 2026-12-11, design "A + C": a required check `spec-freshness` reads a pull request's changed paths from the API (like `controls-guard`, no git history). When a changed path matches a spec's `sources` and the pull request does not change that spec, it fails and names the spec and the paths; updating the spec, or only its `verified` date when behavior did not change, makes it pass. No change to how CI fetches history.
- S5 (#942). `docs/maintenance.md` and the `selene-maintenance-routine` skill gain a weekly step that lists specs whose sources have commits after their `verified` date (local, with git history) and fixes them or opens issues.

## Tasks

- T1 [S1, S2] status line on every feature document, guard test, rule in `docs/roadmaps.md`. Route: worker. Commit: 62704a5c (4 active, 129 closed).
- T2 [S3] front matter on the specs and its guard test. Route: worker. Commit: b3c62b98 (auth current, 6 specs draft; Finding #981).
- T3 [S4] `scripts/ci/spec-freshness.ts`, its tests and workflow. Route: worker, after T2. Commits: c4aba79f, 7904b336 (native review review-cc3c30f641d36a38; Finding #982).
- T4 [S5] weekly step in `docs/maintenance.md` and the skill, with the report mode of the T3 script. Route: worker. Commit: 5ca9e977.

## Log

- L1 (maintainer, 2026-12-11): "dejame decirte, osea los woktree actuales, a dejarlos en stanby, porque tienen trabajo andando pues, entonce mi prioridad ahora es lo que se hablo aqui, ocupo temirnar esto, para 1ue los demas woktrees o bueno los importanmtes que seria money core y el del panel [...] terminamos lo que esta planeado o lo del roadmap relaiconado a esto, y leugo le pedimos a los woktres que traigan main y ahi que ellos conitnuen"
- L2 (maintainer, 2026-12-11): chose design "A + C" for #941: a per-pull-request check (a changed source needs its spec touched) plus the weekly sweep; no CI history change.
