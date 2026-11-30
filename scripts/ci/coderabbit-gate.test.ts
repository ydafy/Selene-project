// source-text: reads the CodeRabbit check-run fixtures saved from the GitHub API, never source code.
import { afterEach, describe, expect, it } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  CRITICAL_PATHS,
  addReviewLabel,
  decideGate,
  isCriticalPath,
  isCompletedReview,
  patchIdAt,
  reviewExcludes,
  reviewExcludesAt,
  type CheckRun,
  type Exec,
  type GateState,
} from './coderabbit-gate';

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

// Heads of the fixture pull requests.
const HEAD_767 = 'a1feb7709d80d1ab121b288e421f49763465b773';
const HEAD_768 = '6ddab645fbc531196b4a80b5acb1c73d47279c00';
const HEAD_742 = 'a0b658e8680cb6818eab5f235acbe91807438154';
// A commit that `gh pr update-branch` would add on top of #742.
const MERGE_SHA = '1111111111111111111111111111111111111111';

const WAITING = (sha: string) =>
  `waiting for a CodeRabbit review of ${sha}; comment \`@coderabbitai review\` when capacity returns`;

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
    headSha: HEAD_742,
    files: ['supabase/config.toml'],
    labels: ['coderabbit'],
    checkRuns: [],
    patchIds: {},
    ...overrides,
  };
}

function runCli(input: GateState) {
  const file = join(tempDir('coderabbit-gate-'), 'state.json');
  writeFileSync(file, JSON.stringify(input));
  const run = Bun.spawnSync(['bun', SCRIPT, '--input', file], {
    stdout: 'pipe',
    stderr: 'pipe',
  });
  return {
    exitCode: run.exitCode,
    stdout: run.stdout.toString(),
    stderr: run.stderr.toString(),
  };
}

function trackedFiles(paths: string[]): string[] {
  const run = Bun.spawnSync(['git', 'ls-files', '--', ...paths], {
    cwd: REPO_ROOT,
    stdout: 'pipe',
  });
  return run.stdout.toString().split('\n').filter(Boolean).sort();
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
  ];

  for (const [category, paths] of Object.entries(critical)) {
    it(`marks ${category} as critical`, () => {
      expect(trackedFiles(paths)).toEqual([...paths].sort());
      expect(paths.filter((path) => !isCriticalPath(path))).toEqual([]);
    });
  }

  it('leaves screens, tests elsewhere, explanation docs and design/ out', () => {
    expect(trackedFiles(notCritical)).toEqual([...notCritical].sort());
    expect(notCritical.filter((path) => isCriticalPath(path))).toEqual([]);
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
      state({ headSha: HEAD_767, labels: [], checkRuns: RUNS['767'] }),
    );
    expect(result.addLabel).toBe(true);
    expect(result.exitCode).toBe(0);
  });

  it('passes when an earlier review has the same pull request diff', () => {
    expect(
      decideGate(
        state({
          headSha: MERGE_SHA,
          checkRuns: RUNS['742'],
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
      runCli(state({ headSha: HEAD_767, checkRuns: RUNS['767'] })),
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
          checkRuns: RUNS['742'],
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
          checkRuns: RUNS['742'],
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

describe('patchIdAt', () => {
  function git(cwd: string, ...args: string[]) {
    const run = Bun.spawnSync(
      ['git', '-c', 'user.name=t', '-c', 'user.email=t@t', ...args],
      { cwd, stdout: 'pipe', stderr: 'pipe' },
    );
    if (run.exitCode !== 0) throw new Error(run.stderr.toString());
    return run.stdout.toString().trim();
  }
  function commit(cwd: string, file: string, text: string, message: string) {
    writeFileSync(join(cwd, file), text);
    git(cwd, 'add', '-A');
    git(cwd, 'commit', '-q', '-m', message);
    return git(cwd, 'rev-parse', 'HEAD');
  }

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
