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
];

const LABEL = 'coderabbit';
const CODERABBIT_APP = 'coderabbitai';
// The first line of the summary of every check run whose review finished; a
// rate-limited run ends `neutral` and a skipped one `skipped`.
const REVIEW_COMPLETED = 'Result: Success - Review completed';
const NOT_CRITICAL = 'not a critical pull request: no CodeRabbit review needed';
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
  app: { slug: string } | null;
  output: { title: string | null; summary: string | null };
};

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
  headSha: string;
  // Paths the pull request changes against its base, old and new names of a move.
  files: string[];
  labels: string[];
  // CodeRabbit check runs on the pull request's commits, newest first.
  checkRuns: CheckRun[];
  // patchIdAt() of the head and of each reviewed commit still in the history.
  patchIds: Record<string, string>;
};

export type GateResult = {
  exitCode: 0 | 1;
  addLabel: boolean;
  lines: string[];
};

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

  const reviewed = [
    ...new Set(
      state.checkRuns.filter(isCompletedReview).map((run) => run.head_sha),
    ),
  ];
  if (reviewed.includes(head)) return pass(`CodeRabbit reviewed ${head}`);
  const headId = patchIds[head];
  if (headId === '') return pass(NOTHING_TO_REVIEW);
  const same =
    headId === undefined
      ? undefined
      : reviewed.find((sha) => patchIds[sha] === headId);
  if (same)
    return pass(
      `CodeRabbit reviewed ${same}, and the pull request's changes are the same at ${head}`,
    );

  lines.push(
    `waiting for a CodeRabbit review of ${head}; comment \`@coderabbitai review\` when capacity returns`,
  );
  const latest = state.checkRuns.find((run) => run.head_sha === head);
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

function spawn(command: string, cwd: string, stdin?: Uint8Array): Exec {
  return (args) => {
    const run = Bun.spawnSync([command, ...args], {
      cwd,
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
// branch keeps it; any change to the pull request's diff changes it. An empty
// diff gives ''.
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
      mergeBase,
      sha,
      '--',
      ...pathspec,
    ],
    { cwd, stdout: 'pipe', stderr: 'pipe' },
  );
  if (diff.exitCode !== 0) throw new Error(`git diff failed: ${diff.stderr}`);
  const id = spawn('git', cwd, diff.stdout)(['patch-id', '--stable']);
  return must(id, 'git patch-id').trim().split(/\s+/)[0] ?? '';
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

function collectState(
  gh: Exec,
  cwd: string,
  repo: string,
  pr: number,
  head: string,
  base: string,
): GateState {
  const git = spawn('git', cwd);
  const mergeBase = must(
    git(['merge-base', base, head]),
    'git merge-base',
  ).trim();
  const files = lines(
    must(
      git(['diff', '--name-only', '--no-renames', mergeBase, head]),
      'git diff',
    ),
  );
  const labels = lines(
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
  );
  const state: GateState = {
    headSha: head,
    files,
    labels,
    checkRuns: [],
    patchIds: {},
  };
  if (!files.some(isCriticalPath)) return state;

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
  for (const sha of [head, ...commits.filter((sha) => sha !== head)]) {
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
  }
  const excludes = reviewExcludesAt(cwd, base);
  const reviewed = state.checkRuns
    .filter(isCompletedReview)
    .map((run) => run.head_sha);
  for (const sha of new Set([head, ...reviewed])) {
    // A commit dropped by a force push is no longer in the history.
    if (git(['cat-file', '-e', `${sha}^{commit}`]).exitCode !== 0) continue;
    state.patchIds[sha] = patchIdAt(cwd, base, sha, excludes);
  }
  return state;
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
  const live =
    typeof values.pr === 'string' &&
    typeof head === 'string' &&
    typeof base === 'string';
  if (positionals.length > 0 || (typeof input === 'string') === live) {
    console.error(USAGE);
    return 2;
  }
  try {
    let result: GateResult;
    if (typeof input === 'string') {
      result = decideGate(JSON.parse(readFileSync(input, 'utf8')));
    } else {
      const repo = process.env.GH_REPO;
      const pr = Number(values.pr);
      if (!repo || !Number.isInteger(pr)) {
        console.error(`GH_REPO and a numeric --pr are required\n${USAGE}`);
        return 2;
      }
      const gh = spawn('gh', process.cwd());
      result = decideGate(
        collectState(gh, process.cwd(), repo, pr, String(head), String(base)),
      );
      if (result.addLabel && !values['dry-run']) addReviewLabel(gh, repo, pr);
    }
    for (const line of result.lines) console.log(line);
    return result.exitCode;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 2;
  }
}

if (import.meta.main) process.exit(main());
