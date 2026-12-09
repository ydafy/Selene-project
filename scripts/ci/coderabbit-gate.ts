// The `coderabbit-gate` required check (.github/workflows/coderabbit-gate.yml).
// A pull request that changes a critical path gets the `coderabbit` label, which
// is what makes CodeRabbit review it (.coderabbit.yaml), and passes only once a
// completed CodeRabbit review covers its current changes. Any other pull request
// passes at once.
//
// Usage:
//   bun scripts/ci/coderabbit-gate.ts --pr <number> --head <sha> --base <ref> [--dry-run]
//     Reads the pull request through gh (GH_REPO, GH_TOKEN) and git, adds the
//     label when it is missing (never with --dry-run), and decides. <ref> is the
//     base branch as git knows it, such as origin/main. Needs full history.
//   bun scripts/ci/coderabbit-gate.ts --input <state.json>
//     Decides from a saved GateState and changes nothing.
// Exit code 0 passes, 1 waits for a review, 2 is a usage or API error.

import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';

import { withoutGitVariables } from '../dev/git-env';

// Changing any of these paths makes a pull request critical (S1 of
// odd/tasks/coderabbit-critical-gate.md). Globs as Bun.Glob reads them.
export const CRITICAL_PATHS = [
  // Money, order state, database, auth and secrets.
  'supabase/**',
  // Agent and operating instructions.
  '**/AGENTS.md',
  '.agents/skills/envia-integration/**',
  '.agents/skills/selene-dependency-review/**',
  '.agents/skills/selene-engineering-principles/**',
  '.agents/skills/selene-maintenance-routine/**',
  '.agents/skills/selene-technical-writing/**',
  '.agents/skills/verify-selene/**',
  // Project subagents, such as the pre-merge reviewer (#953).
  '.pi/agents/**',
  'docs/go-live.md',
  'docs/findings.md',
  'docs/conventions.md',
  // Delivery and CI.
  '.github/**',
  '.coderabbit.yaml',
  '.husky/**',
  '**/package.json',
  'bun.lock',
  'bunfig.toml',
  'scripts/ci/**',
  'scripts/guards/**',
  // The pre-push guard .husky/pre-push runs, and the Git environment the hook
  // scripts and this gate use: a change to them can weaken a control (#821).
  'scripts/dev/review-local.ts',
  'scripts/dev/git-env.ts',
];

const LABEL = 'coderabbit';
const CODERABBIT_APP = 'coderabbitai';
// The first line of the summary of every check run whose review finished; a
// rate-limited run ends `neutral` and a skipped one `skipped`.
const REVIEW_COMPLETED = 'Result: Success - Review completed';
const NOT_CRITICAL = 'not a critical pull request: no CodeRabbit review needed';
// GitHub gives a pull request from a fork a read-only token.
const FORK_LABEL = `a pull request from a fork gets a read-only token: a maintainer adds the ${LABEL} label`;
const NOTHING_TO_REVIEW =
  'every change is in .coderabbit.yaml path_filters: nothing for CodeRabbit to review';
const USAGE = [
  'usage: bun scripts/ci/coderabbit-gate.ts --pr <number> --head <sha> --base <ref> [--dry-run]',
  '       bun scripts/ci/coderabbit-gate.ts --input <state.json>',
].join('\n');

const globs = CRITICAL_PATHS.map((pattern) => new Bun.Glob(pattern));

export function isCriticalPath(path: string): boolean {
  return globs.some((glob) => glob.match(path));
}

// A check run from `commits/<sha>/check-runs`, with the fields the gate reads.
export type CheckRun = {
  id: number;
  name: string;
  head_sha: string;
  status: string;
  conclusion: string | null;
  started_at?: string | null;
  app: { slug: string } | null;
  output: { title: string | null; summary: string | null };
};

// Whether the run's summary links pull request `pr`. The check runs of a
// commit hold the reviews of every pull request with that head, and the run's
// `pull_requests` field lists them all; only CodeRabbit's link in the summary
// tells them apart. No link, or no number, is another pull request.
export function linksPullRequest(run: CheckRun, pr: number | undefined) {
  if (pr === undefined) return false;
  const summary = run.output.summary ?? '';
  return [`/pull/${pr}?`, `/pull/${pr})`].some((link) =>
    summary.includes(link),
  );
}

export function isCompletedReview(run: CheckRun): boolean {
  return (
    run.app?.slug === CODERABBIT_APP &&
    run.name === 'CodeRabbit' &&
    run.status === 'completed' &&
    run.conclusion === 'success' &&
    (run.output.summary ?? '').startsWith(REVIEW_COMPLETED)
  );
}

export type GateState = {
  // The pull request's number; a review counts only when it links it.
  pr?: number;
  headSha: string;
  // Paths the pull request changes against its base, old and new names of a move.
  files: string[];
  labels: string[];
  // CodeRabbit check runs on the pull request's commits, newest first.
  checkRuns: CheckRun[];
  // patchIdAt() of the head and of each reviewed commit still in the history.
  patchIds: Record<string, string>;
  // When the pull request's base last changed: a new base branch, or a force
  // push to it. A review that started earlier may have read another diff.
  baseChangedAt?: string | null;
  // Reviewed commits whose merge base excluded a path in .coderabbit.yaml that
  // the base no longer excludes: their review may have skipped a path that
  // counts now.
  staleExcludes?: string[];
  // Completed review runs (ids) that the base took in part of the reviewed
  // commit's history after they started, or whose start is unknown: the
  // merge base moved, and the diff may hold a change the review never saw.
  absorbedReviews?: number[];
};

export type GateResult = {
  exitCode: 0 | 1;
  addLabel: boolean;
  lines: string[];
};

// The commits whose completed CodeRabbit review still covers the pull
// request, and why each other completed review does not.
export function coveringReviews(state: GateState): {
  reviewed: string[];
  notes: string[];
} {
  const changed = state.baseChangedAt ?? null;
  const reviewed = new Set<string>();
  const notes = new Map<string, string>();
  for (const run of state.checkRuns.filter(isCompletedReview)) {
    const sha = run.head_sha;
    if (!linksPullRequest(run, state.pr))
      notes.set(
        sha,
        `CodeRabbit's review on ${sha} does not link this pull request`,
      );
    else if (state.absorbedReviews?.includes(run.id))
      notes.set(
        sha,
        `CodeRabbit reviewed ${sha} before the base took in part of its history`,
      );
    else if (state.staleExcludes?.includes(sha))
      notes.set(
        sha,
        `CodeRabbit reviewed ${sha} under .coderabbit.yaml exclusions the base has since dropped`,
      );
    else if (
      changed !== null &&
      !(run.started_at && Date.parse(run.started_at) > Date.parse(changed))
    )
      notes.set(
        sha,
        `CodeRabbit reviewed ${sha} before the pull request's base changed at ${changed}`,
      );
    else reviewed.add(sha);
  }
  for (const sha of reviewed) notes.delete(sha);
  return { reviewed: [...reviewed], notes: [...notes.values()] };
}

export function decideGate(state: GateState): GateResult {
  const { headSha: head, patchIds } = state;
  if (!state.files.some(isCriticalPath))
    return { exitCode: 0, addLabel: false, lines: [NOT_CRITICAL] };

  const addLabel = !state.labels.includes(LABEL);
  const lines = addLabel ? [`label: add ${LABEL}`] : [];
  const pass = (line: string): GateResult => ({
    exitCode: 0,
    addLabel,
    lines: [...lines, line],
  });

  const headId = patchIds[head];
  if (headId === '') return pass(NOTHING_TO_REVIEW);
  const { reviewed, notes } = coveringReviews(state);
  if (reviewed.includes(head)) return pass(`CodeRabbit reviewed ${head}`);
  const same =
    headId === undefined
      ? undefined
      : reviewed.find((sha) => patchIds[sha] === headId);
  if (same)
    return pass(
      `CodeRabbit reviewed ${same}, and the pull request's changes are the same at ${head}`,
    );

  const latest = state.checkRuns.find((run) => run.head_sha === head);
  lines.push(...notes);
  // A queued or running review would be counted again by a new trigger.
  lines.push(
    latest && latest.conclusion === null
      ? `a CodeRabbit review of ${head} is in progress; re-run this check when it finishes`
      : `waiting for a CodeRabbit review of ${head}; comment \`@coderabbitai review\` when capacity returns`,
  );
  if (latest) {
    const title = latest.output.title ? ` (${latest.output.title})` : '';
    lines.push(
      `latest CodeRabbit run on ${head}: ${latest.conclusion ?? latest.status}${title}`,
    );
  }
  return { exitCode: 1, addLabel, lines };
}

// The paths CodeRabbit never reviews: the `!` entries of reviews.path_filters.
export function reviewExcludes(configText: string): string[] {
  const config = Bun.YAML.parse(configText) as {
    reviews?: { path_filters?: string[] };
  };
  return (config.reviews?.path_filters ?? [])
    .filter((filter) => filter.startsWith('!'))
    .map((filter) => filter.slice(1));
}

// The exclusions of the base branch's .coderabbit.yaml. Never the pull
// request's own copy: a pull request could exclude its own changes and pass
// unreviewed. A base without the file excludes nothing.
export function reviewExcludesAt(cwd: string, base: string): string[] {
  const config = spawn('git', cwd)(['show', `${base}:.coderabbit.yaml`]);
  return config.exitCode === 0 ? reviewExcludes(config.stdout) : [];
}

export type Exec = (args: string[]) => {
  exitCode: number;
  stdout: string;
  stderr: string;
};

// Hooks export GIT_DIR and friends (the pre-push hook runs `bun test`); git
// must use the repository at `cwd`.
const GIT_ENV = withoutGitVariables();

function spawn(command: string, cwd: string, stdin?: Uint8Array): Exec {
  return (args) => {
    const run = Bun.spawnSync([command, ...args], {
      cwd,
      env: GIT_ENV,
      stdin: stdin ?? 'ignore',
      stdout: 'pipe',
      stderr: 'pipe',
    });
    return {
      exitCode: run.exitCode,
      stdout: run.stdout.toString(),
      stderr: run.stderr.toString(),
    };
  };
}

function must(result: ReturnType<Exec>, what: string): string {
  if (result.exitCode !== 0)
    throw new Error(`${what} failed: ${result.stderr.trim()}`);
  return result.stdout;
}

// The stable patch id of the pull request's own diff at `sha`: from its merge
// base with `base` to `sha`, without the excluded paths. A merge of the base
// branch keeps it; any change to the pull request's diff changes it. The diff
// has no context lines, so a base change near the pull request's own lines
// keeps it too. Whitespace counts (`--verbatim`): an indentation change in
// YAML is a real change. An empty diff gives ''. A text diff shows nothing of a binary file's content, and
// older Git versions leave binary files out of the patch id, so the full blob
// ids of every binary change are hashed together with it.
export function patchIdAt(
  cwd: string,
  base: string,
  sha: string,
  excludes: string[],
): string {
  const git = spawn('git', cwd);
  const mergeBase = must(
    git(['merge-base', base, sha]),
    'git merge-base',
  ).trim();
  const pathspec = ['.', ...excludes.map((path) => `:(exclude,glob)${path}`)];
  const diff = Bun.spawnSync(
    [
      'git',
      'diff',
      '--no-color',
      '--no-ext-diff',
      '--no-renames',
      '-U0',
      mergeBase,
      sha,
      '--',
      ...pathspec,
    ],
    { cwd, env: GIT_ENV, stdout: 'pipe', stderr: 'pipe' },
  );
  if (diff.exitCode !== 0) throw new Error(`git diff failed: ${diff.stderr}`);
  // `--verbatim` implies `--stable`.
  const id = spawn('git', cwd, diff.stdout)(['patch-id', '--verbatim']);
  const textId = must(id, 'git patch-id').trim().split(/\s+/)[0] ?? '';
  const range = ['-z', '--no-renames', mergeBase, sha, '--', ...pathspec];
  // `--numstat` shows `-` added and deleted lines for a binary file.
  const binary = new Set(
    must(git(['diff', '--numstat', ...range]), 'git diff --numstat')
      .split('\0')
      .filter((entry) => entry.startsWith('-\t-\t'))
      .map((entry) => entry.slice(4)),
  );
  if (binary.size === 0) return textId;
  // `--raw -z` gives `:<mode> <mode> <old blob> <new blob> <status>`, then the path.
  const raw = must(
    git(['diff', '--raw', '--no-abbrev', ...range]),
    'git diff --raw',
  ).split('\0');
  const blobs: string[] = [];
  for (let i = 0; i + 1 < raw.length; i += 2) {
    const [, , oldBlob, newBlob] = raw[i].split(' ');
    if (binary.has(raw[i + 1]))
      blobs.push(`${raw[i + 1]} ${oldBlob} ${newBlob}`);
  }
  const hasher = new Bun.CryptoHasher('sha1');
  hasher.update([textId, ...blobs].join('\n'));
  return hasher.digest('hex');
}

// Adds the label to the pull request, creating it only when the API says the
// repository does not have it.
export function addReviewLabel(gh: Exec, repo: string, pr: number): void {
  const lookup = gh(['api', `repos/${repo}/labels/${LABEL}`]);
  if (lookup.exitCode !== 0) {
    if (!lookup.stderr.includes('HTTP 404'))
      throw new Error(
        `reading the ${LABEL} label failed: ${lookup.stderr.trim()}`,
      );
    const created = gh([
      'api',
      '-X',
      'POST',
      `repos/${repo}/labels`,
      '-f',
      `name=${LABEL}`,
      '-f',
      'color=ff570a',
      '-f',
      'description=CodeRabbit reviews this pull request (critical paths)',
    ]);
    // Another run may have created it in between.
    if (created.exitCode !== 0 && !created.stderr.includes('HTTP 422'))
      throw new Error(
        `creating the ${LABEL} label failed: ${created.stderr.trim()}`,
      );
  }
  must(
    gh([
      'api',
      '-X',
      'POST',
      `repos/${repo}/issues/${pr}/labels`,
      '-f',
      `labels[]=${LABEL}`,
    ]),
    `adding the ${LABEL} label`,
  );
}

function lines(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
}

// The paths the pull request changes against its base, old and new names of a
// move.
export function changedFiles(
  cwd: string,
  base: string,
  head: string,
): string[] {
  const git = spawn('git', cwd);
  const mergeBase = must(
    git(['merge-base', base, head]),
    'git merge-base',
  ).trim();
  // -z: without it Git quotes and escapes a path with non-ASCII bytes, which
  // then matches no critical glob.
  return must(
    git(['diff', '-z', '--name-only', '--no-renames', mergeBase, head]),
    'git diff',
  )
    .split('\0')
    .filter(Boolean);
}

// The pull request's changed paths and labels; enough to tell whether it is
// critical.
function readPullRequest(
  gh: Exec,
  cwd: string,
  repo: string,
  pr: number,
  head: string,
  base: string,
): GateState {
  const files = changedFiles(cwd, base, head);
  // A non-critical pull request needs no label and makes no API call.
  const labels = files.some(isCriticalPath)
    ? lines(
        must(
          gh([
            'api',
            '--paginate',
            `repos/${repo}/issues/${pr}/labels`,
            '--jq',
            '.[].name',
          ]),
          'reading labels',
        ),
      )
    : [];
  return { pr, headSha: head, files, labels, checkRuns: [], patchIds: {} };
}

// The newest base change of the pull request: a new base branch, or a force
// push to the base branch.
const BASE_CHANGES = `query($owner: String!, $name: String!, $pr: Int!) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $pr) {
      timelineItems(last: 1, itemTypes: [BASE_REF_CHANGED_EVENT, BASE_REF_FORCE_PUSHED_EVENT]) {
        nodes {
          ... on BaseRefChangedEvent { createdAt }
          ... on BaseRefForcePushedEvent { createdAt }
        }
      }
    }
  }
}`;

function readBaseChange(gh: Exec, repo: string, pr: number): string | null {
  const [owner, name] = repo.split('/');
  const at = must(
    gh([
      'api',
      'graphql',
      '-f',
      `query=${BASE_CHANGES}`,
      '-f',
      `owner=${owner}`,
      '-f',
      `name=${name}`,
      '-F',
      `pr=${pr}`,
      '--jq',
      '.data.repository.pullRequest.timelineItems.nodes[0].createdAt // ""',
    ]),
    'reading base changes',
  ).trim();
  return at === '' ? null : at;
}

// Adds the patch id of the head and, unless CodeRabbit has nothing to review,
// the CodeRabbit check runs: the head's first, and the other commits' only
// when no review covers the head. Then the patch ids of the other reviewed
// commits. Each read is one more chance of a transient API error.
function readReviews(
  gh: Exec,
  cwd: string,
  repo: string,
  pr: number,
  base: string,
  state: GateState,
): void {
  const git = spawn('git', cwd);
  const head = state.headSha;
  const excludes = reviewExcludesAt(cwd, base);
  state.patchIds[head] = patchIdAt(cwd, base, head, excludes);
  if (state.patchIds[head] === '') return;
  state.baseChangedAt = readBaseChange(gh, repo, pr);
  state.staleExcludes = [];
  state.absorbedReviews = [];
  const mergeBaseOf = (ref: string, sha: string) => {
    const found = git(['merge-base', ref, sha]);
    return found.exitCode === 0 ? found.stdout.trim() : null;
  };
  // An exclusion the base added since only narrows what needs a review, and a
  // dropped one matters only when it may match a path the commit changed.
  // CodeRabbit's glob dialect is not Git's, so a pattern counts as matching
  // when any reading matches: Git's glob, Bun's (with braces), Bun's on the
  // file name alone for a pattern without a folder. An extglob group Git
  // cannot read at all counts as matching unless the pattern's literal folder
  // (`docs/` in `docs/+(a|b)/**`) holds no changed path in any letter case. A
  // pattern with no literal folder, or one with an empty, `.` or `..` folder
  // name, counts as matching.
  const extglobMayMatch = (pattern: string, changed: string[]) => {
    const literal = pattern.split(/[*?[\]{}()!+@\\]/)[0];
    const prefix = literal.slice(0, literal.lastIndexOf('/') + 1);
    const folders = prefix.split('/').slice(0, -1);
    if (
      folders.length === 0 ||
      folders.some((f) => ['', '.', '..'].includes(f))
    )
      return true;
    const lower = prefix.toLowerCase();
    return changed.some((path) => path.toLowerCase().startsWith(lower));
  };
  const isStale = (sha: string) => {
    const mergeBase = must(
      git(['merge-base', base, sha]),
      'git merge-base',
    ).trim();
    const dropped = reviewExcludesAt(cwd, mergeBase).filter(
      (path) => !excludes.includes(path),
    );
    if (dropped.length === 0) return false;
    const changed = must(
      git(['diff', '-z', '--name-only', '--no-renames', mergeBase, sha]),
      'git diff --name-only',
    )
      .split('\0')
      .filter(Boolean);
    return dropped.some((pattern) => {
      if (/[()]/.test(pattern)) return extglobMayMatch(pattern, changed);
      const glob = new Bun.Glob(pattern);
      const byName = !pattern.includes('/');
      return (
        changed.some(
          (path) =>
            glob.match(path) ||
            (byName && glob.match(path.slice(path.lastIndexOf('/') + 1))),
        ) ||
        must(
          git([
            'diff',
            '-z',
            '--name-only',
            '--no-renames',
            mergeBase,
            sha,
            '--',
            `:(glob)${pattern}`,
          ]),
          'git diff --name-only',
        ) !== ''
      );
    });
  };
  // The review read the diff against the merge base the base had when it
  // started: that of T, the newest first-parent commit of the base committed
  // strictly before the start (dates in whole seconds). A base that took in
  // part of the reviewed history since has another merge base. No start
  // time, or no such T, is in doubt.
  const isAbsorbed = (run: CheckRun) => {
    const start = Date.parse(run.started_at ?? '');
    if (Number.isNaN(start)) return true;
    const before = Math.ceil(start / 1000) - 1;
    const then = git([
      'rev-list',
      '-1',
      '--first-parent',
      `--before=@${before}`,
      base,
    ]);
    const t = then.exitCode === 0 ? then.stdout.trim() : '';
    if (t === '') return true;
    const old = mergeBaseOf(t, run.head_sha);
    return old === null || old !== mergeBaseOf(base, run.head_sha);
  };
  // Records why the completed reviews of `sha` may not count, and its patch
  // id when they may.
  const inspect = (sha: string) => {
    const runs = state.checkRuns.filter(
      (run) => run.head_sha === sha && isCompletedReview(run),
    );
    if (runs.length === 0) return;
    // A commit dropped by a force push is no longer in the history.
    if (git(['cat-file', '-e', `${sha}^{commit}`]).exitCode !== 0) return;
    for (const run of runs)
      if (isAbsorbed(run)) state.absorbedReviews?.push(run.id);
    if (isStale(sha)) state.staleExcludes?.push(sha);
    else if (sha !== head)
      state.patchIds[sha] = patchIdAt(cwd, base, sha, excludes);
  };
  const readRuns = (sha: string) => {
    const runs = must(
      gh([
        'api',
        `repos/${repo}/commits/${sha}/check-runs?check_name=CodeRabbit&filter=all&per_page=100`,
      ]),
      `reading check runs of ${sha}`,
    );
    state.checkRuns.push(
      ...(JSON.parse(runs) as { check_runs: CheckRun[] }).check_runs,
    );
  };

  readRuns(head);
  inspect(head);
  if (coveringReviews(state).reviewed.includes(head)) return;

  const commits = lines(
    must(
      gh([
        'api',
        '--paginate',
        `repos/${repo}/pulls/${pr}/commits`,
        '--jq',
        '.[].sha',
      ]),
      'reading commits',
    ),
  ).reverse();
  // Newest first, until one covers the head's patch id.
  const headId = state.patchIds[head];
  for (const sha of commits) {
    if (sha === head) continue;
    readRuns(sha);
    inspect(sha);
    if (
      coveringReviews(state).reviewed.some(
        (reviewed) => state.patchIds[reviewed] === headId,
      )
    )
      return;
  }
}

export type LiveOptions = {
  repo: string;
  pr: number;
  head: string;
  base: string;
  dryRun: boolean;
};

export type LiveResult = {
  exitCode: 0 | 1 | 2;
  lines: string[];
  errors: string[];
};

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// The live gate: reads the pull request through `gh` and git in `cwd`, and
// decides. A critical pull request gets the label as soon as it is known to be
// critical, so a later read error does not delay CodeRabbit's review. A
// labelling failure keeps the decision lines; it fails with 2 only when the
// decision does not pass, because a covering review needs no label.
export function runLive(gh: Exec, cwd: string, opts: LiveOptions): LiveResult {
  const errors: string[] = [];
  try {
    const { repo, pr } = opts;
    const state = readPullRequest(gh, cwd, repo, pr, opts.head, opts.base);
    if (state.files.some(isCriticalPath)) {
      if (!state.labels.includes(LABEL) && !opts.dryRun) {
        try {
          addReviewLabel(gh, repo, pr);
        } catch (error) {
          errors.push(`labelling failed: ${message(error)}`);
          // GitHub's answer to a read-only token; a rate limit is also a 403.
          if (message(error).includes('Resource not accessible by integration'))
            errors.push(FORK_LABEL);
        }
      }
      readReviews(gh, cwd, repo, pr, opts.base, state);
    }
    const result = decideGate(state);
    return {
      exitCode:
        errors.length > 0 && result.exitCode !== 0 ? 2 : result.exitCode,
      lines: result.lines,
      errors,
    };
  } catch (error) {
    return { exitCode: 2, lines: [], errors: [...errors, message(error)] };
  }
}

function main(): number {
  let values: Record<string, string | boolean | undefined>;
  let positionals: string[];
  try {
    ({ values, positionals } = parseArgs({
      args: process.argv.slice(2),
      allowPositionals: true,
      options: {
        input: { type: 'string' },
        pr: { type: 'string' },
        head: { type: 'string' },
        base: { type: 'string' },
        'dry-run': { type: 'boolean' },
      },
    }));
  } catch {
    console.error(USAGE);
    return 2;
  }
  const { input, head, base } = values;
  if (
    typeof input === 'string' &&
    [values.pr, head, base].some((value) => value !== undefined)
  ) {
    console.error(
      `--input decides from a saved state and cannot be combined with --pr, --head or --base\n${USAGE}`,
    );
    return 2;
  }
  const live =
    typeof values.pr === 'string' &&
    typeof head === 'string' &&
    typeof base === 'string';
  if (positionals.length > 0 || (typeof input === 'string') === live) {
    console.error(USAGE);
    return 2;
  }
  if (typeof input !== 'string') {
    const repo = process.env.GH_REPO;
    const pr = Number(values.pr);
    if (!repo || !Number.isInteger(pr)) {
      console.error(`GH_REPO and a numeric --pr are required\n${USAGE}`);
      return 2;
    }
    const result = runLive(spawn('gh', process.cwd()), process.cwd(), {
      repo,
      pr,
      head: String(head),
      base: String(base),
      dryRun: values['dry-run'] === true,
    });
    for (const line of result.lines) console.log(line);
    for (const error of result.errors) console.error(error);
    return result.exitCode;
  }
  try {
    const result = decideGate(JSON.parse(readFileSync(input, 'utf8')));
    for (const line of result.lines) console.log(line);
    return result.exitCode;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 2;
  }
}

if (import.meta.main) process.exit(main());
