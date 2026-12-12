// source-text: reads the CodeRabbit check-run fixtures saved from the GitHub API, never source code.
import { afterEach, describe, expect, it, setDefaultTimeout } from 'bun:test';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { scratchGit, scratchGitEnv, withoutGitVariables } from '../dev/git-env';

import {
  CRITICAL_PATHS,
  addReviewLabel,
  changedFiles,
  decideGate,
  isCriticalPath,
  linksPullRequest,
  isCompletedReview,
  patchIdAt,
  reviewExcludes,
  reviewExcludesAt,
  runLive,
  type CheckRun,
  type Exec,
  type GateState,
} from './coderabbit-gate';

// Many cases run real git commands, which take seconds on a loaded Windows
// machine (#795); bun's 5 s default made the pre-push fail at random.
setDefaultTimeout(30_000);

const SCRIPT = join(import.meta.dir, 'coderabbit-gate.ts');
const REPO_ROOT = join(import.meta.dir, '..', '..');

// Check runs of the CodeRabbit app on every commit of four real pull requests
// (`commits/<sha>/check-runs?check_name=CodeRabbit&filter=all`), newest first,
// with the summary cut to its first line.
const RUNS: Record<string, CheckRun[]> = JSON.parse(
  readFileSync(
    join(import.meta.dir, 'fixtures', 'coderabbit-gate', 'check-runs.json'),
    'utf8',
  ),
);

// A check run whose summary goes on past its first line, with the CodeRabbit
// link to pull request `pr`, as a real review's summary does.
function linked(run: CheckRun, pr = 7, end = '?utm_source=github'): CheckRun {
  const [first] = (run.output.summary ?? '').split('\n');
  return {
    ...run,
    output: {
      ...run.output,
      summary: `${first}\n\n[Review details](https://app.coderabbit.ai/github/o/r/pull/${pr}${end})`,
    },
  };
}

// The fixture runs as pull request 7 would see them.
const RUNS7: Record<string, CheckRun[]> = Object.fromEntries(
  Object.entries(RUNS).map(([pr, runs]) => [
    pr,
    runs.map((run) => linked(run)),
  ]),
);

// Heads of the fixture pull requests.
const HEAD_767 = 'a1feb7709d80d1ab121b288e421f49763465b773';
const HEAD_768 = '6ddab645fbc531196b4a80b5acb1c73d47279c00';
const HEAD_742 = 'a0b658e8680cb6818eab5f235acbe91807438154';
// A commit that `gh pr update-branch` would add on top of #742.
const MERGE_SHA = '1111111111111111111111111111111111111111';

const WAITING = (sha: string) =>
  `waiting for a CodeRabbit review of ${sha}; comment \`@coderabbitai review\` when capacity returns`;
const IN_PROGRESS = (sha: string) =>
  `a CodeRabbit review of ${sha} is in progress; re-run this check when it finishes`;
const FORK_LABEL =
  'a pull request from a fork gets a read-only token: a maintainer adds the coderabbit label';

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true });
});

function tempDir(prefix: string): string {
  const root = mkdtempSync(join(tmpdir(), prefix));
  roots.push(root);
  return root;
}

function state(overrides: Partial<GateState>): GateState {
  return {
    pr: 7,
    headSha: HEAD_742,
    files: ['supabase/config.toml'],
    labels: ['coderabbit'],
    checkRuns: [],
    patchIds: {},
    ...overrides,
  };
}

function runCli(input: GateState, extra: string[] = []) {
  const file = join(tempDir('coderabbit-gate-'), 'state.json');
  writeFileSync(file, JSON.stringify(input));
  const run = Bun.spawnSync(['bun', SCRIPT, '--input', file, ...extra], {
    stdout: 'pipe',
    stderr: 'pipe',
  });
  return {
    exitCode: run.exitCode,
    stdout: run.stdout.toString(),
    stderr: run.stderr.toString(),
  };
}

// Without the GIT_* variables a hook exports (#775) and the user's Git config.
const CLEAN_ENV = scratchGitEnv();

// Reads the real repository, so it keeps the user's Git config (safe.directory).
function trackedFiles(paths: string[]): string[] {
  const run = Bun.spawnSync(['git', 'ls-files', '--', ...paths], {
    cwd: REPO_ROOT,
    env: withoutGitVariables(),
    stdout: 'pipe',
  });
  return run.stdout.toString().split('\n').filter(Boolean).sort();
}

// Every scratch commit has this date unless a test gives another, so
// `git rev-list --before` answers the same on every run.
const COMMIT_DATE = '2026-11-29T09:00:00Z';

// Runs git with the commit dates set to `date`.
function gitAt(date: string, cwd: string, ...args: string[]) {
  return scratchGit(cwd, args, {
    GIT_AUTHOR_DATE: date,
    GIT_COMMITTER_DATE: date,
  }).trim();
}

function git(cwd: string, ...args: string[]) {
  return gitAt(COMMIT_DATE, cwd, ...args);
}

function commit(
  cwd: string,
  file: string,
  content: string | Uint8Array,
  message: string,
  date = COMMIT_DATE,
) {
  mkdirSync(dirname(join(cwd, file)), { recursive: true });
  writeFileSync(join(cwd, file), content);
  gitAt(date, cwd, 'add', '-A');
  gitAt(date, cwd, 'commit', '-q', '-m', message);
  return git(cwd, 'rev-parse', 'HEAD');
}

// A repository whose `feature` branch changes `file` against `main`.
function featureRepo(file: string): { cwd: string; head: string } {
  const cwd = tempDir('coderabbit-gate-git-');
  git(cwd, 'init', '-q', '-b', 'main');
  // Git's default, whatever the machine's global configuration says.
  git(cwd, 'config', 'core.quotePath', 'true');
  commit(cwd, 'base.txt', 'base\n', 'base');
  git(cwd, 'checkout', '-q', '-b', 'feature');
  return { cwd, head: commit(cwd, file, 'change\n', 'feature') };
}

describe('critical paths (S1)', () => {
  const critical = {
    'money, order state, database, auth and secrets': [
      'supabase/config.toml',
      'supabase/functions/auto-cancel-orders/index.ts',
      'supabase/functions/_shared/stripe/api-version.ts',
      'supabase/functions/_shared/stripe/connect-status.test.ts',
      'supabase/migrations/20261130003510_shipment_closed_at_guard.sql',
      'supabase/schemas/_cluster/extensions/hypopg.sql',
    ],
    'agent and operating instructions': [
      'AGENTS.md',
      'apps/frontend/AGENTS.md',
      'supabase/functions/AGENTS.md',
      '.agents/skills/envia-integration/SKILL.md',
      '.agents/skills/selene-dependency-review/SKILL.md',
      '.agents/skills/selene-engineering-principles/SKILL.md',
      '.agents/skills/selene-maintenance-routine/SKILL.md',
      '.agents/skills/selene-technical-writing/SKILL.md',
      '.agents/skills/verify-selene/SKILL.md',
      '.pi/agents/pr-reviewer.md',
      'docs/go-live.md',
      'docs/findings.md',
      'docs/conventions.md',
    ],
    'delivery and CI': [
      '.github/workflows/ci.yml',
      '.github/pull_request_template.md',
      '.coderabbit.yaml',
      '.husky/pre-push',
      'package.json',
      'apps/frontend/package.json',
      'packages/types/package.json',
      'bun.lock',
      'bunfig.toml',
      'scripts/ci/check-commit-msg.ts',
      'scripts/guards/script-paths.ts',
      // The pre-push guard .husky/pre-push runs, and the Git environment the
      // hook scripts and the gate use (#821).
      'scripts/dev/review-local.ts',
      'scripts/dev/git-env.ts',
    ],
  };
  const notCritical = [
    'apps/frontend/src/app/(auth)/forgotPassword.tsx',
    'apps/frontend/src/shared/theme/index.ts',
    'apps/frontend/src/features/cart/hooks/use-cart-validation.test.tsx',
    'docs/decision-log.md',
    'odd/tasks/coderabbit-critical-gate.md',
    'docs/specs/auth.md',
    'design/system.html',
    '.agents/skills/zod/SKILL.md',
    'scripts/dev/issue-new.ts',
    'scripts/dev/review-local.test.ts',
  ];

  for (const [category, paths] of Object.entries(critical)) {
    it(`marks ${category} as critical`, () => {
      expect(paths.filter((path) => !isCriticalPath(path))).toEqual([]);
    });
  }

  it('leaves screens, tests elsewhere, explanation docs and design/ out', () => {
    expect(notCritical.filter((path) => isCriticalPath(path))).toEqual([]);
  });

  it('names paths that exist in the repository', () => {
    const paths = ['.coderabbit.yaml', 'supabase/config.toml'];
    expect(trackedFiles(paths)).toEqual(paths);
  });

  it('is a list of exact globs', () => {
    expect(CRITICAL_PATHS).toContain('supabase/**');
    expect(CRITICAL_PATHS).toContain('**/AGENTS.md');
    expect(CRITICAL_PATHS).toContain('.github/**');
  });
});

describe('the CodeRabbit review signal (S4)', () => {
  it('counts only check runs whose review completed', () => {
    const verdicts = Object.values(RUNS)
      .flat()
      .map((run) => `${run.conclusion}: ${isCompletedReview(run)}`);
    expect([...new Set(verdicts)].sort()).toEqual([
      'neutral: false',
      'skipped: false',
      'success: true',
    ]);
  });

  it('refuses a success that does not come from the CodeRabbit app', () => {
    const [real] = RUNS['767'];
    expect(
      isCompletedReview({ ...real, app: { slug: 'github-actions' } }),
    ).toBe(false);
  });

  // Each case changes one field of a completed review, so dropping any one
  // condition of isCompletedReview fails it (#781).
  const [completed] = RUNS['767'];
  const cases: [string, Partial<CheckRun>][] = [
    ['another check name', { name: 'CodeRabbit (other)' }],
    ['a run still in progress', { status: 'in_progress' }],
    ['a conclusion other than success', { conclusion: 'neutral' }],
    [
      'a summary that does not start with the completed result',
      {
        output: {
          title: 'Finished',
          summary: 'Result: Skipped - Review completed',
        },
      },
    ],
    ['no summary', { output: { title: 'Finished', summary: null } }],
  ];
  it('counts the unchanged completed review', () => {
    expect(isCompletedReview(completed)).toBe(true);
  });
  for (const [name, change] of cases)
    it(`refuses ${name}`, () => {
      expect(isCompletedReview({ ...completed, ...change })).toBe(false);
    });

  // A real completed CodeRabbit check run of #776, whole, with its run id and
  // link scope replaced (#786).
  it('counts a real completed check run as it comes from the API', () => {
    const run: CheckRun = JSON.parse(
      readFileSync(
        join(
          import.meta.dir,
          'fixtures',
          'coderabbit-gate',
          'completed-review.json',
        ),
        'utf8',
      ),
    );
    expect(isCompletedReview(run)).toBe(true);
    expect(linksPullRequest(run, 776)).toBe(true);
    expect(linksPullRequest(run, 77)).toBe(false);
  });
});

describe('decideGate', () => {
  it('passes a non-critical pull request at once and never labels it', () => {
    expect(
      decideGate(state({ files: ['docs/decision-log.md'], labels: [] })),
    ).toEqual({
      exitCode: 0,
      addLabel: false,
      lines: ['not a critical pull request: no CodeRabbit review needed'],
    });
  });

  it('requests the label on a critical pull request without it', () => {
    const result = decideGate(
      state({ headSha: HEAD_767, labels: [], checkRuns: RUNS7['767'] }),
    );
    expect(result.addLabel).toBe(true);
    expect(result.exitCode).toBe(0);
  });

  it('passes when an earlier review has the same pull request diff', () => {
    expect(
      decideGate(
        state({
          headSha: MERGE_SHA,
          checkRuns: RUNS7['742'],
          patchIds: { [MERGE_SHA]: 'p1', [HEAD_742]: 'p1' },
        }),
      ),
    ).toEqual({
      exitCode: 0,
      addLabel: false,
      lines: [
        `CodeRabbit reviewed ${HEAD_742}, and the pull request's changes are the same at ${MERGE_SHA}`,
      ],
    });
  });
});

describe('a CodeRabbit run still in progress', () => {
  const [real] = RUNS['767'];
  for (const status of ['queued', 'in_progress']) {
    it(`says the ${status} review is running instead of asking for a new one`, () => {
      expect(
        decideGate(
          state({
            headSha: MERGE_SHA,
            checkRuns: [
              {
                ...real,
                head_sha: MERGE_SHA,
                status,
                conclusion: null,
                output: { title: null, summary: null },
              },
              ...RUNS7['742'],
            ],
            patchIds: { [MERGE_SHA]: 'p2', [HEAD_742]: 'p1' },
          }),
        ),
      ).toEqual({
        exitCode: 1,
        addLabel: false,
        lines: [
          IN_PROGRESS(MERGE_SHA),
          `latest CodeRabbit run on ${MERGE_SHA}: ${status}`,
        ],
      });
    });
  }

  it('still asks for a review when only an older commit has a run in progress', () => {
    expect(
      decideGate(
        state({
          headSha: MERGE_SHA,
          checkRuns: [
            {
              ...real,
              head_sha: HEAD_742,
              status: 'in_progress',
              conclusion: null,
            },
          ],
        }),
      ).lines,
    ).toEqual([WAITING(MERGE_SHA)]);
  });
});

describe('coderabbit-gate CLI', () => {
  it('passes a non-critical pull request', () => {
    expect(
      runCli(state({ files: ['apps/frontend/src/shared/theme/index.ts'] })),
    ).toEqual({
      exitCode: 0,
      stdout: 'not a critical pull request: no CodeRabbit review needed\n',
      stderr: '',
    });
  });

  it('fails a critical pull request with no review and asks for the label', () => {
    expect(runCli(state({ headSha: HEAD_742, labels: [] }))).toEqual({
      exitCode: 1,
      stdout: `label: add coderabbit\n${WAITING(HEAD_742)}\n`,
      stderr: '',
    });
  });

  it('fails when CodeRabbit only posted a rate-limit or skip notice (#768)', () => {
    expect(
      runCli(
        state({
          headSha: HEAD_768,
          checkRuns: RUNS['768'],
          patchIds: { [HEAD_768]: 'p1' },
        }),
      ),
    ).toEqual({
      exitCode: 1,
      stdout: `${WAITING(HEAD_768)}\nlatest CodeRabbit run on ${HEAD_768}: skipped (Review skipped: manual review required for this OSS repository)\n`,
      stderr: '',
    });
  });

  it('passes a review of the head commit with no findings (#767)', () => {
    expect(
      runCli(state({ headSha: HEAD_767, checkRuns: RUNS7['767'] })),
    ).toEqual({
      exitCode: 0,
      stdout: `CodeRabbit reviewed ${HEAD_767}\n`,
      stderr: '',
    });
  });

  it('passes a review of an older commit when the pull request diff is unchanged', () => {
    expect(
      runCli(
        state({
          headSha: MERGE_SHA,
          checkRuns: RUNS7['742'],
          patchIds: { [MERGE_SHA]: 'p1', [HEAD_742]: 'p1' },
        }),
      ),
    ).toEqual({
      exitCode: 0,
      stdout: `CodeRabbit reviewed ${HEAD_742}, and the pull request's changes are the same at ${MERGE_SHA}\n`,
      stderr: '',
    });
  });

  it('fails a review of an older commit when the pull request diff changed', () => {
    expect(
      runCli(
        state({
          headSha: MERGE_SHA,
          checkRuns: RUNS7['742'],
          patchIds: { [MERGE_SHA]: 'p2', [HEAD_742]: 'p1' },
        }),
      ),
    ).toEqual({
      exitCode: 1,
      stdout: `${WAITING(MERGE_SHA)}\n`,
      stderr: '',
    });
  });

  it('passes when every change is excluded from CodeRabbit reviews', () => {
    expect(
      runCli(
        state({
          headSha: MERGE_SHA,
          files: ['bun.lock'],
          patchIds: { [MERGE_SHA]: '' },
        }),
      ),
    ).toEqual({
      exitCode: 0,
      stdout:
        'every change is in .coderabbit.yaml path_filters: nothing for CodeRabbit to review\n',
      stderr: '',
    });
  });

  for (const option of ['--pr', '--head', '--base']) {
    it(`rejects --input together with ${option}`, () => {
      expect(runCli(state({}), [option, '7'])).toEqual({
        exitCode: 2,
        stdout: '',
        stderr:
          '--input decides from a saved state and cannot be combined with --pr, --head or --base\n' +
          'usage: bun scripts/ci/coderabbit-gate.ts --pr <number> --head <sha> --base <ref> [--dry-run]\n' +
          '       bun scripts/ci/coderabbit-gate.ts --input <state.json>\n',
      });
    });
  }

  it('rejects unknown arguments', () => {
    const run = Bun.spawnSync(['bun', SCRIPT, '--bogus'], {
      stdout: 'pipe',
      stderr: 'pipe',
    });
    expect(run.exitCode).toBe(2);
    expect(run.stderr.toString()).toContain('usage:');
  });
});

describe('addReviewLabel', () => {
  function fakeGh(labelLookup: { exitCode: number; stderr: string }) {
    const calls: string[] = [];
    const gh: Exec = (args) => {
      calls.push(args.join(' '));
      if (args.includes('repos/o/r/labels/coderabbit'))
        return {
          exitCode: labelLookup.exitCode,
          stdout: '',
          stderr: labelLookup.stderr,
        };
      return { exitCode: 0, stdout: '', stderr: '' };
    };
    return { gh, calls };
  }

  it('adds the existing label without creating it', () => {
    const { gh, calls } = fakeGh({ exitCode: 0, stderr: '' });
    addReviewLabel(gh, 'o/r', 7);
    expect(calls).toEqual([
      'api repos/o/r/labels/coderabbit',
      'api -X POST repos/o/r/issues/7/labels -f labels[]=coderabbit',
    ]);
  });

  it('creates the label only when the API says it is missing', () => {
    const { gh, calls } = fakeGh({
      exitCode: 1,
      stderr: 'gh: Not Found (HTTP 404)',
    });
    addReviewLabel(gh, 'o/r', 7);
    expect(calls).toEqual([
      'api repos/o/r/labels/coderabbit',
      'api -X POST repos/o/r/labels -f name=coderabbit -f color=ff570a -f description=CodeRabbit reviews this pull request (critical paths)',
      'api -X POST repos/o/r/issues/7/labels -f labels[]=coderabbit',
    ]);
  });

  it('stops on any other API error', () => {
    const { gh, calls } = fakeGh({
      exitCode: 1,
      stderr: 'gh: Resource not accessible by integration (HTTP 403)',
    });
    expect(() => addReviewLabel(gh, 'o/r', 7)).toThrow('HTTP 403');
    expect(calls).toEqual(['api repos/o/r/labels/coderabbit']);
  });
});

describe('reviewExcludes', () => {
  it('reads the negative path_filters of .coderabbit.yaml', () => {
    expect(
      reviewExcludes(
        "reviews:\n  path_filters:\n    - '!bun.lock'\n    - 'src/**'\n    - '!design/**'\n",
      ),
    ).toEqual(['bun.lock', 'design/**']);
  });
});

describe('changedFiles', () => {
  // The pre-push hook runs `bun test` with GIT_DIR set to the real repository.
  it('ignores GIT_DIR from a hook environment', () => {
    const { cwd, head } = featureRepo('supabase/config.toml');
    const code = [
      `import { changedFiles, patchIdAt } from ${JSON.stringify(SCRIPT)};`,
      // `bun -e` puts the first extra argument at argv[1].
      `const [cwd, head] = process.argv.slice(1);`,
      `console.log(JSON.stringify(changedFiles(cwd, 'main', head)));`,
      `console.log(patchIdAt(cwd, 'main', head, []) !== '');`,
    ].join('\n');
    const run = Bun.spawnSync(['bun', '-e', code, cwd, head], {
      env: { ...CLEAN_ENV, GIT_DIR: '/nonexistent' },
      stdout: 'pipe',
      stderr: 'pipe',
    });
    expect(run.stderr.toString()).toBe('');
    expect(run.stdout.toString()).toBe('["supabase/config.toml"]\ntrue\n');
  });

  it('lists a non-ASCII path as it is, so it still matches a critical glob', () => {
    const { cwd, head } = featureRepo('supabase/migrations/función.sql');
    const files = changedFiles(cwd, 'main', head);
    expect(files).toEqual(['supabase/migrations/función.sql']);
    expect(files.some(isCriticalPath)).toBe(true);
  });

  it('lists every plain path of the pull request', () => {
    const { cwd } = featureRepo('supabase/config.toml');
    const head = commit(cwd, 'docs/a b.md', 'x\n', 'second');
    expect(changedFiles(cwd, 'main', head)).toEqual([
      'docs/a b.md',
      'supabase/config.toml',
    ]);
  });

  it('lists a path with a tab or a newline as it is', () => {
    const { cwd } = featureRepo('base2.txt');
    const paths = ['supabase/new\nline.sql', 'supabase/tab\tname.sql'];
    const blob = Bun.spawnSync(['git', 'hash-object', '-w', '--stdin'], {
      cwd,
      env: CLEAN_ENV,
      stdin: new TextEncoder().encode('x\n'),
      stdout: 'pipe',
    })
      .stdout.toString()
      .trim();
    for (const path of paths)
      git(
        cwd,
        '-c',
        'core.protectNTFS=false',
        'update-index',
        '--add',
        '--cacheinfo',
        `100644,${blob},${path}`,
      );
    git(cwd, 'commit', '-q', '-m', 'odd names');
    const files = changedFiles(cwd, 'main', 'HEAD');
    expect(files).toEqual(['base2.txt', ...paths]);
    expect(
      files.filter((file) => file !== 'base2.txt').every(isCriticalPath),
    ).toBe(true);
    expect(files.some(isCriticalPath)).toBe(true);
  });
});

describe('runLive', () => {
  // Answers the gh calls the live gate makes and records them in order.
  function fakeGh(
    head: string,
    labelPost: { exitCode: number; stderr: string },
  ) {
    const calls: string[] = [];
    const ok = (stdout: string) => ({ exitCode: 0, stdout, stderr: '' });
    const gh: Exec = (args) => {
      const call = args.join(' ');
      calls.push(call);
      if (call === 'api --paginate repos/o/r/issues/7/labels --jq .[].name')
        return ok('');
      if (call === 'api repos/o/r/labels/coderabbit') return ok('{}');
      if (call.startsWith('api -X POST repos/o/r/issues/7/labels'))
        return { ...labelPost, stdout: '' };
      if (call.startsWith('api graphql')) return ok('');
      if (call === 'api --paginate repos/o/r/pulls/7/commits --jq .[].sha')
        return ok(`${head}\n`);
      if (call.startsWith(`api repos/o/r/commits/${head}/check-runs`))
        return ok('{"check_runs":[]}');
      return { exitCode: 1, stdout: '', stderr: `unexpected call: ${call}` };
    };
    return { gh, calls };
  }
  const options = (head: string, dryRun = false) => ({
    repo: 'o/r',
    pr: 7,
    head,
    base: 'main',
    dryRun,
  });

  it('adds the label before it reads the commits of a critical pull request', () => {
    const { cwd, head } = featureRepo('supabase/config.toml');
    const { gh, calls } = fakeGh(head, { exitCode: 0, stderr: '' });
    expect(runLive(gh, cwd, options(head))).toEqual({
      exitCode: 1,
      lines: ['label: add coderabbit', WAITING(head)],
      errors: [],
    });
    const labelled = calls.findIndex((call) =>
      call.startsWith('api -X POST repos/o/r/issues/7/labels'),
    );
    const commits = calls.findIndex((call) =>
      call.includes('/pulls/7/commits'),
    );
    expect(labelled).toBeGreaterThan(-1);
    expect(labelled).toBeLessThan(commits);
  });

  it('prints the decision and fails with 2 when labelling fails', () => {
    const { cwd, head } = featureRepo('supabase/config.toml');
    const { gh, calls } = fakeGh(head, {
      exitCode: 1,
      stderr: 'gh: Resource not accessible by integration (HTTP 403)',
    });
    const result = runLive(gh, cwd, options(head));
    expect(result.exitCode).toBe(2);
    expect(result.lines).toEqual(['label: add coderabbit', WAITING(head)]);
    expect(result.errors).toEqual([
      'labelling failed: adding the coderabbit label failed: gh: Resource not accessible by integration (HTTP 403)',
      FORK_LABEL,
    ]);
    expect(calls.some((call) => call.includes('/check-runs'))).toBe(true);
  });

  it('never labels with --dry-run', () => {
    const { cwd, head } = featureRepo('supabase/config.toml');
    const { gh, calls } = fakeGh(head, { exitCode: 0, stderr: '' });
    expect(runLive(gh, cwd, options(head, true)).exitCode).toBe(1);
    expect(calls.filter((call) => call.includes('labels/coderabbit'))).toEqual(
      [],
    );
    expect(calls.filter((call) => call.includes('-X POST'))).toEqual([]);
  });

  it('never labels a non-critical pull request', () => {
    const { cwd, head } = featureRepo('docs/decision-log.md');
    const { gh, calls } = fakeGh(head, { exitCode: 0, stderr: '' });
    expect(runLive(gh, cwd, options(head))).toEqual({
      exitCode: 0,
      lines: ['not a critical pull request: no CodeRabbit review needed'],
      errors: [],
    });
    // G4: not even the labels are read.
    expect(calls).toEqual([]);
  });
});

describe('patchIdAt', () => {
  it('gives a binary-only change an id that follows its content and survives a base merge', () => {
    const cwd = tempDir('coderabbit-gate-git-');
    git(cwd, 'init', '-q', '-b', 'main');
    commit(cwd, 'base.txt', 'base\n', 'base');
    git(cwd, 'checkout', '-q', '-b', 'feature');
    const reviewed = commit(
      cwd,
      'supabase/seed.bin',
      new Uint8Array([0, 1, 2, 3]),
      'binary',
    );
    git(cwd, 'checkout', '-q', 'main');
    commit(cwd, 'other.txt', 'other\n', 'main moves');
    git(cwd, 'checkout', '-q', 'feature');
    git(cwd, 'merge', '-q', '--no-edit', 'main');
    const merged = git(cwd, 'rev-parse', 'HEAD');
    const changed = commit(
      cwd,
      'supabase/seed.bin',
      new Uint8Array([0, 1, 2, 4]),
      'other binary',
    );

    const id = (sha: string) => patchIdAt(cwd, 'main', sha, ['bun.lock']);
    expect(id(reviewed)).not.toBe('');
    expect(id(merged)).toBe(id(reviewed));
    expect(id(changed)).not.toBe('');
    expect(id(changed)).not.toBe(id(reviewed));
  });

  it('ignores a binary change in an excluded path', () => {
    const cwd = tempDir('coderabbit-gate-git-');
    git(cwd, 'init', '-q', '-b', 'main');
    commit(cwd, 'base.txt', 'base\n', 'base');
    git(cwd, 'checkout', '-q', '-b', 'feature');
    const head = commit(cwd, 'bun.lockb', new Uint8Array([0, 9]), 'lockfile');
    expect(patchIdAt(cwd, 'main', head, ['bun.lockb'])).toBe('');
  });

  it('keeps the id across a base-branch merge and changes it on a new change', () => {
    const cwd = tempDir('coderabbit-gate-git-');
    git(cwd, 'init', '-q', '-b', 'main');
    commit(cwd, 'base.txt', 'base\n', 'base');
    git(cwd, 'checkout', '-q', '-b', 'feature');
    const reviewed = commit(cwd, 'feature.txt', 'one\n', 'feature');
    git(cwd, 'checkout', '-q', 'main');
    commit(cwd, 'other.txt', 'other\n', 'main moves');
    git(cwd, 'checkout', '-q', 'feature');
    git(cwd, 'merge', '-q', '--no-edit', 'main');
    const merged = git(cwd, 'rev-parse', 'HEAD');
    const generated = commit(cwd, 'bun.lock', 'lock\n', 'lockfile only');
    const changed = commit(cwd, 'feature.txt', 'two\n', 'real change');

    const id = (sha: string) => patchIdAt(cwd, 'main', sha, ['bun.lock']);
    expect(id(reviewed)).not.toBe('');
    expect(id(merged)).toBe(id(reviewed));
    expect(id(generated)).toBe(id(reviewed));
    expect(id(changed)).not.toBe(id(reviewed));
    expect(patchIdAt(cwd, 'main', 'main', [])).toBe('');
  });

  it('keeps the id when the base changes a line near the pull request change', () => {
    const cwd = tempDir('coderabbit-gate-git-');
    git(cwd, 'init', '-q', '-b', 'main');
    const lines = (changes: Record<number, string>) =>
      Array.from({ length: 9 }, (_, i) => changes[i + 1] ?? `line ${i + 1}`)
        .map((line) => `${line}\n`)
        .join('');
    commit(cwd, 'shared.txt', lines({}), 'base');
    git(cwd, 'checkout', '-q', '-b', 'feature');
    const reviewed = commit(cwd, 'shared.txt', lines({ 3: 'pr' }), 'feature');
    git(cwd, 'checkout', '-q', 'main');
    commit(cwd, 'shared.txt', lines({ 5: 'base' }), 'main moves nearby');
    git(cwd, 'checkout', '-q', 'feature');
    git(cwd, 'merge', '-q', '--no-edit', 'main');
    const merged = git(cwd, 'rev-parse', 'HEAD');
    expect(git(cwd, 'show', 'HEAD:shared.txt')).toBe(
      lines({ 3: 'pr', 5: 'base' }).trim(),
    );
    const changed = commit(
      cwd,
      'shared.txt',
      lines({ 3: 'pr again', 5: 'base' }),
      'real change',
    );

    const id = (sha: string) => patchIdAt(cwd, 'main', sha, []);
    expect(id(reviewed)).not.toBe('');
    expect(id(merged)).toBe(id(reviewed));
    expect(id(changed)).not.toBe(id(reviewed));
  });

  it('gives a mode-only change and an empty new file a non-empty id', () => {
    const cwd = tempDir('coderabbit-gate-git-');
    git(cwd, 'init', '-q', '-b', 'main');
    // The mode changes only in the index. With Linux's default core.fileMode
    // true the working file then looks modified and the next checkout fails.
    git(cwd, 'config', 'core.fileMode', 'false');
    commit(cwd, 'supabase/run.sh', 'echo\n', 'base');
    git(cwd, 'checkout', '-q', '-b', 'feature');
    git(cwd, 'update-index', '--chmod=+x', 'supabase/run.sh');
    git(cwd, 'commit', '-q', '-m', 'mode only');
    const modeOnly = git(cwd, 'rev-parse', 'HEAD');
    git(cwd, 'checkout', '-q', '-b', 'empty', 'main');
    const empty = commit(cwd, 'supabase/migrations/x.sql', '', 'empty file');

    expect(patchIdAt(cwd, 'main', modeOnly, [])).not.toBe('');
    expect(patchIdAt(cwd, 'main', empty, [])).not.toBe('');
  });

  it('takes the exclusions from the base branch, not from the pull request', () => {
    const cwd = tempDir('coderabbit-gate-git-');
    git(cwd, 'init', '-q', '-b', 'main');
    commit(cwd, 'base.txt', 'base\n', 'no config yet');
    commit(
      cwd,
      '.coderabbit.yaml',
      "reviews:\n  path_filters:\n    - '!bun.lock'\n",
      'base config',
    );
    git(cwd, 'checkout', '-q', '-b', 'feature');
    commit(cwd, 'feature.txt', 'one\n', 'feature');
    const head = commit(
      cwd,
      '.coderabbit.yaml',
      "reviews:\n  path_filters:\n    - '!**'\n",
      'exclude everything',
    );

    const excludes = reviewExcludesAt(cwd, 'main');
    expect(excludes).toEqual(['bun.lock']);
    expect(patchIdAt(cwd, 'main', head, excludes)).not.toBe('');
    expect(reviewExcludesAt(cwd, 'main~1')).toEqual([]);
  });
});

describe('the rerun-gate job', () => {
  const WORKFLOW = join(
    REPO_ROOT,
    '.github',
    'workflows',
    'coderabbit-gate.yml',
  );
  const workflow = Bun.YAML.parse(readFileSync(WORKFLOW, 'utf8')) as {
    jobs: Record<string, { steps: { name?: string; run?: string }[] }>;
  };
  const script = workflow.jobs['rerun-gate'].steps.find(
    (step) => step.name === 'Re-run the gate',
  )?.run;

  // A re-run of an earlier head's gate must not cancel the gate of a newer
  // head of the same pull request (CodeRabbit review of #823).
  it("keys the gate's concurrency group by pull request and head commit", () => {
    const gate = (
      workflow.jobs as Record<string, { concurrency?: { group?: string } }>
    )['coderabbit-gate'];
    expect(gate.concurrency?.group).toBe(
      'coderabbit-gate-${{ github.event.pull_request.number }}-${{ github.event.pull_request.head.sha }}',
    );
  });

  // Runs the step with a gh function that lists three open pull requests on
  // the commit, gives each a failed gate run, and records every call. The
  // re-runs named in `failing` fail.
  function rerun(failing: string[], readsStdin = false) {
    const calls = join(tempDir('coderabbit-gate-rerun-'), 'calls').replaceAll(
      '\\',
      '/',
    );
    const fake = `gh() {
  echo "gh $*" >> "$CALLS"
  case "$*" in
    "api repos/o/r/commits/abc/pulls "*) printf '1 h1\\n2 h2\\n3 h3\\n' ;;
    *"head_sha=h1&"*) ${readsStdin ? 'cat > /dev/null; ' : ''}echo 101 ;;
    *"head_sha=h2&"*) echo 102 ;;
    *"head_sha=h3&"*) echo 103 ;;
    "run rerun "*)
      for id in ${failing.join(' ')}; do
        if [[ "$3" == "$id" ]]; then echo "run $id cannot be re-run" >&2; return 1; fi
      done ;;
    *) echo "unexpected call: $*" >&2; return 1 ;;
  esac
}
# coreutils timeout would run the real gh: pass the command to the fake.
timeout() { shift; "$@"; }
`;
    const run = Bun.spawnSync(['bash', '-c', fake + script], {
      env: { ...process.env, CALLS: calls, GH_REPO: 'o/r', CHECK_SHA: 'abc' },
      stdout: 'pipe',
      stderr: 'pipe',
    });
    const reruns = readFileSync(calls, 'utf8')
      .split('\n')
      .filter((call) => call.startsWith('gh run rerun'));
    return { exitCode: run.exitCode, reruns };
  }

  it('re-runs the gate of every open pull request on the commit', () => {
    expect(script).toBeString();
    expect(rerun([])).toEqual({
      exitCode: 0,
      reruns: [
        'gh run rerun 101 --repo o/r',
        'gh run rerun 102 --repo o/r',
        'gh run rerun 103 --repo o/r',
      ],
    });
  });

  it('keeps going when one re-run fails, then fails the job', () => {
    const result = rerun(['101']);
    expect(result.reruns).toEqual([
      'gh run rerun 101 --repo o/r',
      'gh run rerun 102 --repo o/r',
      'gh run rerun 103 --repo o/r',
    ]);
    expect(result.exitCode).not.toBe(0);
  });

  it('keeps the pull request list when a gh call reads stdin', () => {
    expect(rerun([], true)).toEqual({
      exitCode: 0,
      reruns: [
        'gh run rerun 101 --repo o/r',
        'gh run rerun 102 --repo o/r',
        'gh run rerun 103 --repo o/r',
      ],
    });
  });

  // One open pull request whose latest gate run 101 is in state `before` when
  // the job starts, and in state `after` once `gh run watch` returns (#779).
  type GateRun = 'running' | 'failure' | 'success';
  function rerunAfterWait(before: GateRun, after: GateRun) {
    const calls = join(tempDir('coderabbit-gate-rerun-'), 'calls').replaceAll(
      '\\',
      '/',
    );
    const fake = `gh() {
  echo "gh $*" >> "$CALLS"
  local state=${before}
  [[ -f "$CALLS.watched" ]] && state=${after}
  case "$*" in
    "api repos/o/r/commits/abc/pulls "*) printf '1 h1\\n' ;;
    *'workflow_runs[0]'*)
      case $state in running) echo "running 101" ;; failure) echo 101 ;; esac ;;
    *'.status != "completed"'*) [[ $state == running ]] && echo 101; true ;;
    *'.status == "completed"'*) [[ $state == failure ]] && echo 101; true ;;
    "run watch 101 "*) touch "$CALLS.watched" ;;
    "run rerun 101 "*) ;;
    *) echo "unexpected call: $*" >&2; return 1 ;;
  esac
}
# coreutils timeout cannot run a shell function: pass the command through.
timeout() { shift; "$@"; }
`;
    const run = Bun.spawnSync(['bash', '-c', fake + script], {
      env: { ...process.env, CALLS: calls, GH_REPO: 'o/r', CHECK_SHA: 'abc' },
      stdout: 'pipe',
      stderr: 'pipe',
    });
    const runCalls = readFileSync(calls, 'utf8')
      .split('\n')
      .filter((call) => call.startsWith('gh run'));
    return {
      exitCode: run.exitCode,
      runCalls,
      stdout: run.stdout.toString(),
      stderr: run.stderr.toString(),
    };
  }
  const WATCH = 'gh run watch 101 --repo o/r --interval 10';

  it('waits for a running gate run, then re-runs it when it failed', () => {
    expect(rerunAfterWait('running', 'failure')).toMatchObject({
      exitCode: 0,
      runCalls: [WATCH, 'gh run rerun 101 --repo o/r'],
      stderr: '',
    });
  });

  it('waits for a running gate run and leaves it when it passed', () => {
    expect(rerunAfterWait('running', 'success')).toMatchObject({
      exitCode: 0,
      runCalls: [WATCH],
      stderr: '',
    });
  });

  it('fails the job when the gate run is still running after the wait', () => {
    const result = rerunAfterWait('running', 'running');
    expect(result.exitCode).not.toBe(0);
    expect(result.runCalls).toEqual([WATCH]);
    expect(result.stdout).toContain(
      '::error::coderabbit-gate run 101 of #1 is still running; re-run it when it finishes',
    );
  });

  it('neither waits nor re-runs when the latest gate run passed', () => {
    expect(rerunAfterWait('success', 'success')).toMatchObject({
      exitCode: 0,
      runCalls: [],
      stderr: '',
    });
  });

  it('re-runs a failed gate run without waiting', () => {
    expect(rerunAfterWait('failure', 'failure')).toMatchObject({
      exitCode: 0,
      runCalls: ['gh run rerun 101 --repo o/r'],
      stderr: '',
    });
  });

  // Two open pull requests, each with a running gate run. #2's run 102 fails
  // while the job waits, so the job re-runs it. #1's run 101 meets `fault`
  // (R3-002, R4-001 of the native review). `timeout` records its limit and
  // runs the command, or stops it with 124 when `fault` is `timeout`.
  type Fault =
    | 'unfinished read'
    | 'snapshot read'
    | 'watch fails'
    | 'timeout'
    | 'no time left';
  function waitFault(fault: Fault) {
    const calls = join(tempDir('coderabbit-gate-rerun-'), 'calls').replaceAll(
      '\\',
      '/',
    );
    const fake = `gh() {
  echo "gh $*" >> "$CALLS"
  case "$*" in
    "api repos/o/r/commits/abc/pulls "*) printf '1 h1\\n2 h2\\n' ;;
    *"head_sha=h1&"*)
      # The first read of #1's runs comes before the wait, the second after it.
      local n=1
      [[ -f "$CALLS.read" ]] && n=2
      touch "$CALLS.read"
      [[ "$FAULT" == "unfinished read" && $n == 1 ]] && return 1
      [[ "$FAULT" == "snapshot read" && $n == 2 ]] && return 1
      case "$*" in
        *'workflow_runs[0]'*) echo "running 101" ;;
        *'.status != "completed"'*) echo 101 ;;
      esac ;;
    *"head_sha=h2&"*'workflow_runs[0]'*)
      if [[ -f "$CALLS.102" ]]; then echo 102; else echo "running 102"; fi ;;
    *"head_sha=h2&"*'.status != "completed"'*) [[ -f "$CALLS.102" ]] || echo 102 ;;
    *"head_sha=h2&"*'.status == "completed"'*) [[ -f "$CALLS.102" ]] && echo 102; true ;;
    "run watch 101 "*) [[ "$FAULT" == "watch fails" ]] && return 1; true ;;
    "run watch 102 "*) touch "$CALLS.102" ;;
    "run rerun 102 "*) ;;
    *) echo "unexpected call: $*" >&2; return 1 ;;
  esac
}
timeout() {
  echo "timeout $1" >> "$CALLS"
  [[ "$FAULT" == timeout && "$3 $4" == "run watch" && "$5" == 101 ]] && return 124
  shift; "$@"
}
`;
    const run = Bun.spawnSync(['bash', '-c', fake + script], {
      env: {
        ...process.env,
        CALLS: calls,
        FAULT: fault,
        GH_REPO: 'o/r',
        CHECK_SHA: 'abc',
        ...(fault === 'no time left' ? { WAIT_ALL: '0' } : {}),
      },
      stdout: 'pipe',
      stderr: 'pipe',
    });
    return {
      exitCode: run.exitCode,
      calls: readFileSync(calls, 'utf8')
        .split('\n')
        .filter((call) => /^(gh run|timeout)/.test(call)),
      errors: run.stdout
        .toString()
        .split('\n')
        .filter((line) => line.startsWith('::error::')),
    };
  }
  const STILL_RUNNING =
    '::error::coderabbit-gate run 101 of #1 is still running; re-run it when it finishes';
  const READ_FAILED = '::error::reading the coderabbit-gate runs of #1 failed';
  const SECOND = [
    'timeout 360',
    'gh run watch 102 --repo o/r --interval 10',
    'gh run rerun 102 --repo o/r',
  ];
  const WATCH_101 = [
    'timeout 360',
    'gh run watch 101 --repo o/r --interval 10',
  ];

  for (const [fault, calls, error] of [
    ['unfinished read', [], READ_FAILED],
    ['snapshot read', WATCH_101, READ_FAILED],
    ['watch fails', WATCH_101, STILL_RUNNING],
    ['timeout', ['timeout 360'], STILL_RUNNING],
  ] as [Fault, string[], string][]) {
    it(`fails the job on a ${fault} for one pull request and goes on to the next`, () => {
      expect(waitFault(fault)).toEqual({
        exitCode: 1,
        calls: [...calls, ...SECOND],
        errors: [error],
      });
    });
  }

  it('stops waiting once the time for all waits is spent, with an error for each pull request', () => {
    expect(waitFault('no time left')).toEqual({
      exitCode: 1,
      calls: [],
      errors: [
        STILL_RUNNING,
        '::error::coderabbit-gate run 102 of #2 is still running; re-run it when it finishes',
      ],
    });
  });

  // Gate run 101 is running when the job starts, and finishes with a failure
  // after the first `flip` reads that follow the wait. Whenever it finishes,
  // the step either re-runs it or says it is still running; it is never left
  // red in silence (CodeRabbit CLI review, round 1).
  function race(flip: number) {
    const calls = join(tempDir('coderabbit-gate-rerun-'), 'calls').replaceAll(
      '\\',
      '/',
    );
    const fake = `gh() {
  echo "gh $*" >> "$CALLS"
  local n=0 state=running
  if [[ -f "$CALLS.watched" ]]; then
    n=$(cat "$CALLS.reads" 2>/dev/null || echo 0)
    ((n >= FLIP)) && state=failure
  fi
  case "$*" in
    "api repos/o/r/commits/abc/pulls "*) printf '1 h1\\n' ;;
    "run watch 101 "*) touch "$CALLS.watched" ;;
    "run rerun 101 "*) ;;
    *"head_sha=h1&"*)
      [[ -f "$CALLS.watched" ]] && echo $((n + 1)) > "$CALLS.reads"
      case "$*" in
        *'workflow_runs[0]'*)
          if [[ $state == running ]]; then echo "running 101"; else echo 101; fi ;;
        *'.status != "completed"'*) [[ $state == running ]] && echo 101; true ;;
        *'.status == "completed"'*) [[ $state == failure ]] && echo 101; true ;;
      esac ;;
    *) echo "unexpected call: $*" >&2; return 1 ;;
  esac
}
timeout() { shift; "$@"; }
`;
    const run = Bun.spawnSync(['bash', '-c', fake + script], {
      env: {
        ...process.env,
        CALLS: calls,
        FLIP: String(flip),
        GH_REPO: 'o/r',
        CHECK_SHA: 'abc',
      },
      stdout: 'pipe',
      stderr: 'pipe',
    });
    return {
      exitCode: run.exitCode,
      reruns: readFileSync(calls, 'utf8')
        .split('\n')
        .filter((call) => call.startsWith('gh run rerun')),
      errors: run.stdout
        .toString()
        .split('\n')
        .filter((line) => line.startsWith('::error::')),
    };
  }

  it('re-runs a gate run whose status after the wait is a failure', () => {
    expect(race(0)).toEqual({
      exitCode: 0,
      reruns: ['gh run rerun 101 --repo o/r'],
      errors: [],
    });
  });

  for (const flip of [1, 2])
    it(`reports a gate run that finishes after ${flip} read(s) past the wait`, () => {
      expect(race(flip)).toEqual({
        exitCode: 1,
        reruns: [],
        errors: [STILL_RUNNING],
      });
    });

  // The step's jq filters, run with the real jq on saved API responses (#781).
  // `gh api --jq` prints strings raw, as `jq -r` does. Without jq the tests
  // skip locally and fail in CI, whose ubuntu runners ship it.
  describe('jq filters', () => {
    const JQ = Bun.which('jq');
    const skip = !JQ && !process.env.CI;
    const quoted = [...(script ?? '').matchAll(/'([^']*)'/g)].map(
      ([, text]) => text,
    );
    const filter = (start: string) =>
      quoted.find((text) => text.startsWith(start));
    const OPEN = filter('.[] | select(.state == "open")');
    const UNFINISHED = filter(
      '.workflow_runs[] | select(.status != "completed")',
    );
    const LATEST = filter('.workflow_runs[0]');
    function jq(text: string | undefined, fixture: string): string[] {
      if (!JQ)
        throw new Error(
          'jq is not on PATH: the rerun-gate jq filter tests need it in CI',
        );
      if (text === undefined)
        throw new Error('the filter is not in coderabbit-gate.yml');
      const run = Bun.spawnSync(
        [
          JQ,
          '-r',
          text,
          join(import.meta.dir, 'fixtures', 'coderabbit-gate', fixture),
        ],
        { stdout: 'pipe', stderr: 'pipe' },
      );
      expect(run.stderr.toString()).toBe('');
      expect(run.exitCode).toBe(0);
      return run.stdout.toString().split(/\r?\n/).filter(Boolean);
    }

    it('finds every filter in the workflow', () => {
      expect({ OPEN, UNFINISHED, LATEST }).toEqual({
        OPEN: '.[] | select(.state == "open") | "\\(.number) \\(.head.sha)"',
        UNFINISHED: '.workflow_runs[] | select(.status != "completed") | .id',
        LATEST:
          '.workflow_runs[0] // empty | if .status != "completed" then "running \\(.id)" elif .conclusion != "success" then "\\(.id)" else empty end',
      });
    });

    it.skipIf(skip)('lists the open pull requests with their heads', () => {
      expect(jq(OPEN, 'commit-pulls.json')).toEqual([
        `11 ${'1'.repeat(40)}`,
        `13 ${'3'.repeat(40)}`,
      ]);
    });

    it.skipIf(skip)('picks the gate runs still queued or running', () => {
      expect(jq(UNFINISHED, 'gate-runs.json')).toEqual(['201', '202']);
    });

    // Each fixture's first run is the latest; the one after it must not count.
    for (const [fixture, expected] of [
      ['gate-run-latest-failure.json', ['203']],
      ['gate-run-latest-in-progress.json', ['running 201']],
      ['gate-run-latest-success.json', []],
      ['gate-run-none.json', []],
    ] as [string, string[]][])
      it.skipIf(skip)(`reads the latest gate run of ${fixture}`, () => {
        expect(jq(LATEST, fixture)).toEqual(expected);
      });
  });
});

// Findings of CodeRabbit's review of #776 (odd/tasks/coderabbit-critical-gate.md, L13).
describe('a review that no longer covers the pull request', () => {
  const [review] = RUNS7['767'];
  const done = (sha: string, startedAt: string | null): CheckRun => ({
    ...review,
    head_sha: sha,
    started_at: startedAt,
  });
  const BEFORE = '2026-11-29T10:00:00Z';
  const CHANGED = '2026-11-29T11:00:00Z';
  const AFTER = '2026-11-29T12:00:00Z';
  const STALE_BASE = (sha: string) =>
    `CodeRabbit reviewed ${sha} before the pull request's base changed at ${CHANGED}`;

  it('refuses a review of the head that started before the base changed', () => {
    expect(
      decideGate(
        state({
          headSha: HEAD_767,
          checkRuns: [done(HEAD_767, BEFORE)],
          baseChangedAt: CHANGED,
        }),
      ),
    ).toEqual({
      exitCode: 1,
      addLabel: false,
      lines: [
        STALE_BASE(HEAD_767),
        WAITING(HEAD_767),
        `latest CodeRabbit run on ${HEAD_767}: success (Finished)`,
      ],
    });
  });

  it('refuses a review without a start time once the base changed', () => {
    const result = decideGate(
      state({
        headSha: HEAD_767,
        checkRuns: [done(HEAD_767, null)],
        baseChangedAt: CHANGED,
      }),
    );
    expect(result.exitCode).toBe(1);
  });

  // A review that started before the change read the old diff, even when it
  // finished after it.
  for (const [name, startedAt, changedAt] of [
    [
      'a review that started before the change and finished after it',
      BEFORE,
      CHANGED,
    ],
    ['an unparseable start time', 'garbage', CHANGED],
    ['a start at the change time', CHANGED, CHANGED],
    ['an unparseable change time', AFTER, 'garbage'],
  ]) {
    it(`refuses ${name}`, () => {
      const run = { ...done(HEAD_767, startedAt), completed_at: AFTER };
      expect(
        decideGate(
          state({
            headSha: HEAD_767,
            checkRuns: [run],
            baseChangedAt: changedAt,
          }),
        ).exitCode,
      ).toBe(1);
    });
  }

  it('refuses an equal patch id whose review started before the base changed', () => {
    const result = decideGate(
      state({
        headSha: MERGE_SHA,
        checkRuns: [done(HEAD_742, BEFORE)],
        patchIds: { [MERGE_SHA]: 'p1', [HEAD_742]: 'p1' },
        baseChangedAt: CHANGED,
      }),
    );
    expect(result.exitCode).toBe(1);
    expect(result.lines).toEqual([STALE_BASE(HEAD_742), WAITING(MERGE_SHA)]);
  });

  it('passes a review that started after the base changed', () => {
    expect(
      decideGate(
        state({
          headSha: HEAD_767,
          checkRuns: [done(HEAD_767, AFTER)],
          baseChangedAt: CHANGED,
        }),
      ).lines,
    ).toEqual([`CodeRabbit reviewed ${HEAD_767}`]);
  });

  it('refuses a review made under other exclusions than the base has now', () => {
    expect(
      decideGate(
        state({
          headSha: MERGE_SHA,
          checkRuns: RUNS7['742'],
          patchIds: { [MERGE_SHA]: 'p1', [HEAD_742]: 'p1' },
          staleExcludes: [HEAD_742],
        }),
      ),
    ).toEqual({
      exitCode: 1,
      addLabel: false,
      lines: [
        `CodeRabbit reviewed ${HEAD_742} under .coderabbit.yaml exclusions the base has since dropped`,
        WAITING(MERGE_SHA),
      ],
    });
  });

  it('changes the patch id on a whitespace-only change', () => {
    const cwd = tempDir('coderabbit-gate-git-');
    git(cwd, 'init', '-q', '-b', 'main');
    commit(cwd, 'base.txt', 'base\n', 'base');
    git(cwd, 'checkout', '-q', '-b', 'feature');
    const reviewed = commit(cwd, 'supabase/x.yaml', 'a:\n  b: 1\n', 'yaml');
    const indented = commit(cwd, 'supabase/x.yaml', 'a:\n    b: 1\n', 'indent');
    expect(patchIdAt(cwd, 'main', indented, [])).not.toBe(
      patchIdAt(cwd, 'main', reviewed, []),
    );
  });
});

describe('runLive reading the review history', () => {
  const [review] = RUNS7['767'];
  const done = (sha: string, startedAt = '2026-11-29T10:00:00Z'): CheckRun => ({
    ...review,
    head_sha: sha,
    started_at: startedAt,
  });
  // Answers the gh calls of the live gate; a missing commit list or check-run
  // entry fails like a transient API error. Records every call.
  function liveGh(opts: {
    labels?: string;
    commits?: string[];
    runs?: Record<string, CheckRun[]>;
    baseChangedAt?: string;
    labelPost?: { exitCode: number; stderr: string };
  }) {
    const calls: string[] = [];
    const ok = (stdout: string) => ({ exitCode: 0, stdout, stderr: '' });
    const fail = (call: string) => ({
      exitCode: 1,
      stdout: '',
      stderr: `gh: HTTP 502 on ${call}`,
    });
    const gh: Exec = (args) => {
      const call = args.join(' ');
      calls.push(call);
      if (call === 'api --paginate repos/o/r/issues/7/labels --jq .[].name')
        return ok(opts.labels ?? 'coderabbit\n');
      if (call === 'api repos/o/r/labels/coderabbit') return ok('{}');
      if (call.startsWith('api -X POST repos/o/r/issues/7/labels'))
        return {
          stdout: '',
          ...(opts.labelPost ?? { exitCode: 0, stderr: '' }),
        };
      if (call.startsWith('api graphql')) return ok(opts.baseChangedAt ?? '');
      if (call === 'api --paginate repos/o/r/pulls/7/commits --jq .[].sha')
        return opts.commits ? ok(opts.commits.join('\n')) : fail(call);
      const sha = /commits\/([0-9a-f]+)\/check-runs/.exec(call)?.[1];
      if (sha && opts.runs?.[sha])
        return ok(JSON.stringify({ check_runs: opts.runs[sha] }));
      return fail(call);
    };
    return { gh, calls };
  }
  const options = (head: string) => ({
    repo: 'o/r',
    pr: 7,
    head,
    base: 'main',
    dryRun: false,
  });
  const config = (excludes: string[]) =>
    excludes.length === 0
      ? 'reviews:\n  path_filters: []\n'
      : `reviews:\n  path_filters:\n${excludes.map((path) => `    - '!${path}'\n`).join('')}`;

  it('passes an excluded-only change without reading the review history', () => {
    const cwd = tempDir('coderabbit-gate-git-');
    git(cwd, 'init', '-q', '-b', 'main');
    commit(cwd, '.coderabbit.yaml', config(['bun.lock']), 'config');
    git(cwd, 'checkout', '-q', '-b', 'feature');
    const head = commit(cwd, 'bun.lock', 'lock\n', 'lockfile only');
    const { gh, calls } = liveGh({});
    expect(runLive(gh, cwd, options(head))).toEqual({
      exitCode: 0,
      lines: [
        'every change is in .coderabbit.yaml path_filters: nothing for CodeRabbit to review',
      ],
      errors: [],
    });
    expect(calls.some((call) => call.includes('/pulls/7/commits'))).toBe(false);
  });

  it('stops reading once the head has a covering review', () => {
    const { cwd, head } = featureRepo('supabase/config.toml');
    const { gh, calls } = liveGh({ runs: { [head]: [done(head)] } });
    expect(runLive(gh, cwd, options(head))).toEqual({
      exitCode: 0,
      lines: [`CodeRabbit reviewed ${head}`],
      errors: [],
    });
    expect(calls.some((call) => call.includes('/pulls/7/commits'))).toBe(false);
  });

  it('refuses a review of the head that started before the base changed', () => {
    const { cwd, head } = featureRepo('supabase/config.toml');
    const { gh } = liveGh({
      commits: [head],
      runs: { [head]: [done(head)] },
      baseChangedAt: '2026-11-29T11:00:00Z',
    });
    const result = runLive(gh, cwd, options(head));
    expect(result.exitCode).toBe(1);
    expect(result.lines).toContain(WAITING(head));
  });

  it('refuses an earlier review once the base drops an exclusion it relied on', () => {
    const cwd = tempDir('coderabbit-gate-git-');
    git(cwd, 'init', '-q', '-b', 'main');
    commit(cwd, '.coderabbit.yaml', config(['gen.txt']), 'config');
    git(cwd, 'checkout', '-q', '-b', 'feature');
    commit(cwd, 'gen.txt', 'generated\n', 'generated');
    const reviewed = commit(cwd, 'supabase/a.sql', 'select 1;\n', 'sql');
    git(cwd, 'checkout', '-q', 'main');
    commit(cwd, '.coderabbit.yaml', config([]), 'review everything');
    git(cwd, 'checkout', '-q', 'feature');
    git(cwd, 'merge', '-q', '--no-edit', 'main');
    const head = git(cwd, 'rev-parse', 'HEAD');
    const { gh } = liveGh({
      commits: [reviewed, head],
      runs: { [head]: [], [reviewed]: [done(reviewed)] },
    });
    expect(runLive(gh, cwd, options(head))).toEqual({
      exitCode: 1,
      lines: [
        `CodeRabbit reviewed ${reviewed} under .coderabbit.yaml exclusions the base has since dropped`,
        WAITING(head),
      ],
      errors: [],
    });
  });

  it('refuses a review of the head once the base drops an exclusion it relied on', () => {
    const cwd = tempDir('coderabbit-gate-git-');
    git(cwd, 'init', '-q', '-b', 'main');
    commit(cwd, '.coderabbit.yaml', config(['gen.txt']), 'config');
    git(cwd, 'checkout', '-q', '-b', 'feature');
    commit(cwd, 'gen.txt', 'generated\n', 'generated');
    const head = commit(cwd, 'supabase/a.sql', 'select 1;\n', 'sql');
    git(cwd, 'checkout', '-q', 'main');
    commit(cwd, '.coderabbit.yaml', config([]), 'review everything');
    git(cwd, 'checkout', '-q', 'feature');
    const { gh } = liveGh({ commits: [head], runs: { [head]: [done(head)] } });
    const result = runLive(gh, cwd, options(head));
    expect(result.exitCode).toBe(1);
    expect(result.lines[0]).toBe(
      `CodeRabbit reviewed ${head} under .coderabbit.yaml exclusions the base has since dropped`,
    );
  });

  it('keeps an earlier review when the base only adds an exclusion', () => {
    const cwd = tempDir('coderabbit-gate-git-');
    git(cwd, 'init', '-q', '-b', 'main');
    commit(cwd, '.coderabbit.yaml', config(['gen.txt']), 'config');
    git(cwd, 'checkout', '-q', '-b', 'feature');
    const reviewed = commit(cwd, 'supabase/a.sql', 'select 1;\n', 'sql');
    git(cwd, 'checkout', '-q', 'main');
    commit(cwd, '.coderabbit.yaml', config(['gen.txt', 'x.lock']), 'more');
    git(cwd, 'checkout', '-q', 'feature');
    git(cwd, 'merge', '-q', '--no-edit', 'main');
    const head = git(cwd, 'rev-parse', 'HEAD');
    const { gh } = liveGh({
      commits: [reviewed, head],
      runs: { [head]: [], [reviewed]: [done(reviewed)] },
    });
    expect(runLive(gh, cwd, options(head))).toEqual({
      exitCode: 0,
      lines: [
        `CodeRabbit reviewed ${reviewed}, and the pull request's changes are the same at ${head}`,
      ],
      errors: [],
    });
  });

  it('fails with 2 and no fork hint when labelling fails with another 403 and no review covers the head', () => {
    const { cwd, head } = featureRepo('supabase/config.toml');
    const { gh } = liveGh({
      labels: '',
      commits: [head],
      runs: { [head]: [] },
      labelPost: {
        exitCode: 1,
        stderr: 'gh: You have exceeded a secondary rate limit (HTTP 403)',
      },
    });
    const result = runLive(gh, cwd, options(head));
    expect(result.exitCode).toBe(2);
    expect(result.errors).toEqual([
      'labelling failed: adding the coderabbit label failed: gh: You have exceeded a secondary rate limit (HTTP 403)',
    ]);
  });

  it('keeps a passing decision when a fork pull request cannot be labelled', () => {
    const { cwd, head } = featureRepo('supabase/config.toml');
    const { gh } = liveGh({
      labels: '',
      runs: { [head]: [done(head)] },
      labelPost: {
        exitCode: 1,
        stderr: 'gh: Resource not accessible by integration (HTTP 403)',
      },
    });
    expect(runLive(gh, cwd, options(head))).toEqual({
      exitCode: 0,
      lines: ['label: add coderabbit', `CodeRabbit reviewed ${head}`],
      errors: [
        'labelling failed: adding the coderabbit label failed: gh: Resource not accessible by integration (HTTP 403)',
        FORK_LABEL,
      ],
    });
  });

  // Findings of CodeRabbit's second review of #776 (L15).
  describe('when the base takes in part of the reviewed history (G1)', () => {
    const REVIEWED_AT = '2026-11-29T10:00:00Z';
    const LATER = '2026-11-29T11:00:00Z';
    const ABSORBED = (sha: string) =>
      `CodeRabbit reviewed ${sha} before the base took in part of its history`;
    // main: base. feature: A changes supabase/x.toml; B reverts it and adds
    // supabase/y.sql. The review of B saw only y.sql.
    function sharedHistory() {
      const cwd = tempDir('coderabbit-gate-git-');
      git(cwd, 'init', '-q', '-b', 'main');
      commit(cwd, 'supabase/x.toml', 'mode = 1\n', 'base');
      git(cwd, 'checkout', '-q', '-b', 'feature');
      const a = commit(cwd, 'supabase/x.toml', 'mode = 2\n', 'A: set');
      writeFileSync(join(cwd, 'supabase', 'x.toml'), 'mode = 1\n');
      const b = commit(cwd, 'supabase/y.sql', 'select 1;\n', 'B: revert, add');
      return { cwd, a, b };
    }
    // Another pull request with commit A merges into main after the review.
    function mergeIntoMain(cwd: string, sha: string) {
      git(cwd, 'checkout', '-q', 'main');
      gitAt(LATER, cwd, 'merge', '-q', '--no-ff', '--no-edit', sha);
      git(cwd, 'checkout', '-q', 'feature');
    }
    function mergeMain(cwd: string) {
      gitAt(LATER, cwd, 'merge', '-q', '--no-edit', 'main');
      return git(cwd, 'rev-parse', 'HEAD');
    }

    it('refuses a review of the head once the base merged part of its history', () => {
      const { cwd, a, b } = sharedHistory();
      mergeIntoMain(cwd, a);
      // The pull request's diff now holds the revert the review never saw.
      expect(changedFiles(cwd, 'main', b)).toEqual([
        'supabase/x.toml',
        'supabase/y.sql',
      ]);
      const { gh } = liveGh({
        commits: [a, b],
        runs: { [b]: [done(b, REVIEWED_AT)], [a]: [] },
      });
      expect(runLive(gh, cwd, options(b))).toEqual({
        exitCode: 1,
        lines: [
          ABSORBED(b),
          WAITING(b),
          `latest CodeRabbit run on ${b}: success (Finished)`,
        ],
        errors: [],
      });
    });

    it('refuses an earlier review with the same patch id once the base merged part of its history', () => {
      const { cwd, a, b } = sharedHistory();
      mergeIntoMain(cwd, a);
      const head = mergeMain(cwd);
      expect(patchIdAt(cwd, 'main', head, [])).toBe(
        patchIdAt(cwd, 'main', b, []),
      );
      const { gh } = liveGh({
        commits: [a, b, head],
        runs: { [head]: [], [b]: [done(b, REVIEWED_AT)], [a]: [] },
      });
      expect(runLive(gh, cwd, options(head))).toEqual({
        exitCode: 1,
        lines: [ABSORBED(b), WAITING(head)],
        errors: [],
      });
    });

    it('keeps the review when the base only gains an unrelated commit', () => {
      const { cwd, a, b } = sharedHistory();
      git(cwd, 'checkout', '-q', 'main');
      commit(cwd, 'other.txt', 'other\n', 'unrelated', LATER);
      git(cwd, 'checkout', '-q', 'feature');
      const atHead = liveGh({ runs: { [b]: [done(b, REVIEWED_AT)] } });
      expect(runLive(atHead.gh, cwd, options(b))).toEqual({
        exitCode: 0,
        lines: [`CodeRabbit reviewed ${b}`],
        errors: [],
      });
      const head = mergeMain(cwd);
      const merged = liveGh({
        commits: [a, b, head],
        runs: { [head]: [], [b]: [done(b, REVIEWED_AT)], [a]: [] },
      });
      expect(runLive(merged.gh, cwd, options(head))).toEqual({
        exitCode: 0,
        lines: [
          `CodeRabbit reviewed ${b}, and the pull request's changes are the same at ${head}`,
        ],
        errors: [],
      });
    });

    it('refuses a review with no start time', () => {
      const { cwd, head } = featureRepo('supabase/config.toml');
      const { gh } = liveGh({
        commits: [head],
        runs: { [head]: [{ ...done(head), started_at: null }] },
      });
      const result = runLive(gh, cwd, options(head));
      expect(result.exitCode).toBe(1);
      expect(result.lines.slice(0, 2)).toEqual([ABSORBED(head), WAITING(head)]);
    });

    it('refuses a review that started before the base had any commit', () => {
      const { cwd, head } = featureRepo('supabase/config.toml');
      const { gh } = liveGh({
        commits: [head],
        runs: { [head]: [done(head, '2026-11-28T00:00:00Z')] },
      });
      const result = runLive(gh, cwd, options(head));
      expect(result.exitCode).toBe(1);
      expect(result.lines.slice(0, 2)).toEqual([ABSORBED(head), WAITING(head)]);
    });
  });

  it('refuses a review of the head made for another pull request (G2)', () => {
    const { cwd, head } = featureRepo('supabase/config.toml');
    const { gh } = liveGh({
      commits: [head],
      runs: { [head]: [linked(done(head), 8)] },
    });
    expect(runLive(gh, cwd, options(head))).toEqual({
      exitCode: 1,
      lines: [
        `CodeRabbit's review on ${head} does not link this pull request`,
        WAITING(head),
        `latest CodeRabbit run on ${head}: success (Finished)`,
      ],
      errors: [],
    });
  });

  // A pull request whose base dropped an exclusion: `reviewed` changed only
  // supabase/a.sql, after `before` changed `extra` (or nothing).
  function droppedExclusion(exclude: string, extra?: string) {
    const cwd = tempDir('coderabbit-gate-git-');
    git(cwd, 'init', '-q', '-b', 'main');
    commit(cwd, '.coderabbit.yaml', config([exclude]), 'config');
    git(cwd, 'checkout', '-q', '-b', 'feature');
    if (extra) commit(cwd, extra, 'generated\n', 'generated');
    const reviewed = commit(cwd, 'supabase/a.sql', 'select 1;\n', 'sql');
    git(cwd, 'checkout', '-q', 'main');
    commit(cwd, '.coderabbit.yaml', config([]), 'review everything');
    git(cwd, 'checkout', '-q', 'feature');
    git(cwd, 'merge', '-q', '--no-edit', 'main');
    return { cwd, reviewed, head: git(cwd, 'rev-parse', 'HEAD') };
  }

  it('keeps a review when the dropped exclusion matches nothing it changed (G3)', () => {
    const { cwd, reviewed, head } = droppedExclusion('gen.txt');
    const { gh } = liveGh({
      commits: [reviewed, head],
      runs: { [head]: [], [reviewed]: [done(reviewed)] },
    });
    expect(runLive(gh, cwd, options(head))).toEqual({
      exitCode: 0,
      lines: [
        `CodeRabbit reviewed ${reviewed}, and the pull request's changes are the same at ${head}`,
      ],
      errors: [],
    });
  });

  it('refuses a review when a dropped glob exclusion matches a path it changed (G3)', () => {
    const { cwd, reviewed, head } = droppedExclusion(
      'gen/**',
      'gen/deep/x.txt',
    );
    const { gh } = liveGh({
      commits: [reviewed, head],
      runs: { [head]: [], [reviewed]: [done(reviewed)] },
    });
    expect(runLive(gh, cwd, options(head))).toEqual({
      exitCode: 1,
      lines: [
        `CodeRabbit reviewed ${reviewed} under .coderabbit.yaml exclusions the base has since dropped`,
        WAITING(head),
      ],
      errors: [],
    });
  });

  // Git's glob has no brace expansion, CodeRabbit's has: the gate reads the
  // pattern with braces too.
  // CodeRabbit may match a pattern without a folder by file name anywhere.
  it('refuses a review when a dropped file-name pattern matches a nested path', () => {
    const { cwd, reviewed, head } = droppedExclusion('*.txt', 'gen/a.txt');
    const { gh } = liveGh({
      commits: [reviewed, head],
      runs: { [head]: [], [reviewed]: [done(reviewed)] },
    });
    expect(runLive(gh, cwd, options(head)).lines).toEqual([
      `CodeRabbit reviewed ${reviewed} under .coderabbit.yaml exclusions the base has since dropped`,
      WAITING(head),
    ]);
  });

  // An extglob group Git cannot read: the gate checks its literal folder
  // before it calls the review stale (#786).
  it('keeps a review when a dropped extglob exclusion has a literal folder no changed path is in', () => {
    const { cwd, reviewed, head } = droppedExclusion('docs/+(a|b)/**');
    const { gh } = liveGh({
      commits: [reviewed, head],
      runs: { [head]: [], [reviewed]: [done(reviewed)] },
    });
    expect(runLive(gh, cwd, options(head))).toEqual({
      exitCode: 0,
      lines: [
        `CodeRabbit reviewed ${reviewed}, and the pull request's changes are the same at ${head}`,
      ],
      errors: [],
    });
  });

  for (const [exclude, extra] of [
    ['gen/+(a|b)/**', 'gen/c/x.txt'],
    ['gen/+(a|b)/**', 'Gen/a/x.txt'],
    ['+(a|b).txt', 'other.txt'],
    ['/docs/+(a|b)/**', 'other.txt'],
    ['docs/../gen/+(a|b)/**', 'other.txt'],
  ]) {
    it(`refuses a review for the dropped extglob exclusion ${exclude} when ${extra} changed`, () => {
      const { cwd, reviewed, head } = droppedExclusion(exclude, extra);
      const { gh } = liveGh({
        commits: [reviewed, head],
        runs: { [head]: [], [reviewed]: [done(reviewed)] },
      });
      expect(runLive(gh, cwd, options(head)).lines).toEqual([
        `CodeRabbit reviewed ${reviewed} under .coderabbit.yaml exclusions the base has since dropped`,
        WAITING(head),
      ]);
    });
  }

  it('keeps reading older commits when the newer review does not cover the head (G5)', () => {
    const cwd = tempDir('coderabbit-gate-git-');
    git(cwd, 'init', '-q', '-b', 'main');
    commit(cwd, 'base.txt', 'base\n', 'base');
    git(cwd, 'checkout', '-q', '-b', 'feature');
    const first = commit(cwd, 'supabase/a.sql', 'select 1;\n', 'first');
    const second = commit(cwd, 'supabase/a.sql', 'select 2;\n', 'second');
    git(cwd, 'checkout', '-q', 'feature');
    const { gh, calls } = liveGh({
      commits: [first, second],
      runs: { [second]: [linked(done(second), 8)], [first]: [] },
    });
    expect(runLive(gh, cwd, options(second)).exitCode).toBe(1);
    expect(calls.some((call) => call.includes(`commits/${first}/`))).toBe(true);
  });

  it('refuses a review when a dropped brace pattern matches a path it changed', () => {
    const { cwd, reviewed, head } = droppedExclusion(
      'gen/*.{txt,md}',
      'gen/a.txt',
    );
    const { gh } = liveGh({
      commits: [reviewed, head],
      runs: { [head]: [], [reviewed]: [done(reviewed)] },
    });
    expect(runLive(gh, cwd, options(head)).lines).toEqual([
      `CodeRabbit reviewed ${reviewed} under .coderabbit.yaml exclusions the base has since dropped`,
      WAITING(head),
    ]);
  });

  it('stops reading older commits once one covers the head (G5)', () => {
    const cwd = tempDir('coderabbit-gate-git-');
    git(cwd, 'init', '-q', '-b', 'main');
    commit(cwd, 'base.txt', 'base\n', 'base');
    git(cwd, 'checkout', '-q', '-b', 'feature');
    const first = commit(cwd, 'supabase/a.sql', 'select 1;\n', 'first');
    const second = commit(cwd, 'supabase/a.sql', 'select 2;\n', 'second');
    git(cwd, 'checkout', '-q', 'main');
    commit(cwd, 'other.txt', 'other\n', 'main moves');
    git(cwd, 'checkout', '-q', 'feature');
    git(cwd, 'merge', '-q', '--no-edit', 'main');
    const head = git(cwd, 'rev-parse', 'HEAD');
    // No answer for `first`: reading it would fail like an API error.
    const { gh, calls } = liveGh({
      commits: [first, second, head],
      runs: { [head]: [], [second]: [done(second)] },
    });
    expect(runLive(gh, cwd, options(head))).toEqual({
      exitCode: 0,
      lines: [
        `CodeRabbit reviewed ${second}, and the pull request's changes are the same at ${head}`,
      ],
      errors: [],
    });
    expect(calls.some((call) => call.includes(`commits/${first}/`))).toBe(
      false,
    );
  });
});

describe('a review for this pull request (G2)', () => {
  // The link shape of a real completed CodeRabbit run on #776.
  it('reads the pull request from the real CodeRabbit link', () => {
    const [review] = RUNS['767'];
    const real = (n: number): CheckRun => ({
      ...review,
      output: {
        ...review.output,
        summary: `Result: Success - Review completed\nCodeRabbit Review: [Open CodeRabbit Review](https://app.coderabbit.ai/change-stack/ydafy/Selene-project/pull/${n}?scope=abc)`,
      },
    });
    expect(linksPullRequest(real(776), 776)).toBe(true);
    expect(linksPullRequest(real(776), 77)).toBe(false);
    expect(linksPullRequest(real(776), 7760)).toBe(false);
    expect(linksPullRequest(real(1776), 776)).toBe(false);
  });

  const [review] = RUNS['767'];
  const OTHER = `CodeRabbit's review on ${HEAD_767} does not link this pull request`;
  const decide = (runs: CheckRun[]) =>
    decideGate(state({ headSha: HEAD_767, checkRuns: runs }));

  it('counts a summary that links this pull request with a query or a closing parenthesis', () => {
    for (const end of ['?utm_source=github', ''])
      expect(decide([linked(review, 7, end)]).lines).toEqual([
        `CodeRabbit reviewed ${HEAD_767}`,
      ]);
  });

  it('refuses a summary that links another pull request', () => {
    for (const pr of [8, 70, 17])
      expect(decide([linked(review, pr)])).toEqual({
        exitCode: 1,
        addLabel: false,
        lines: [
          OTHER,
          WAITING(HEAD_767),
          `latest CodeRabbit run on ${HEAD_767}: success (Finished)`,
        ],
      });
  });

  it('refuses a summary without the link', () => {
    expect(decide([review]).lines[0]).toBe(OTHER);
  });

  it('refuses every review when the pull request number is unknown', () => {
    expect(
      decideGate(
        state({
          pr: undefined,
          headSha: HEAD_767,
          checkRuns: [linked(review)],
        }),
      ).exitCode,
    ).toBe(1);
  });

  it('counts the review for this pull request next to one for another', () => {
    expect(
      decide([linked(review, 8), { ...linked(review), id: 2 }]).lines,
    ).toEqual([`CodeRabbit reviewed ${HEAD_767}`]);
  });
});

describe('a review the base took history from (G1)', () => {
  it('refuses the review it names, with the reason', () => {
    const [review] = RUNS7['767'];
    expect(
      decideGate(
        state({
          headSha: HEAD_767,
          checkRuns: [review],
          absorbedReviews: [review.id],
        }),
      ).lines,
    ).toEqual([
      `CodeRabbit reviewed ${HEAD_767} before the base took in part of its history`,
      WAITING(HEAD_767),
      `latest CodeRabbit run on ${HEAD_767}: success (Finished)`,
    ]);
  });
});
