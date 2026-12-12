import { afterEach, describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  CONTROL_PATHS,
  decideGuard,
  isControlPath,
  runLive,
  type Exec,
  type GuardState,
} from './controls-guard';

const SCRIPT = join(import.meta.dir, 'controls-guard.ts');
const REPO_ROOT = join(import.meta.dir, '..', '..');

const NO_CONTROL = 'no control path changed: no maintainer approval needed\n';
const APPROVED =
  'changes a control path and has the maintainer-approved label\n';
const ASK = (pr: number) =>
  `waiting for the maintainer's approval: the maintainer reviews this pull request and runs \`gh pr edit ${pr} --add-label maintainer-approved\`\n`;

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true });
});

function runCli(args: string[]) {
  const run = Bun.spawnSync(['bun', SCRIPT, ...args], {
    stdout: 'pipe',
    stderr: 'pipe',
  });
  return {
    exitCode: run.exitCode,
    stdout: run.stdout.toString(),
    stderr: run.stderr.toString(),
  };
}

function decide(state: Partial<GuardState>) {
  const root = mkdtempSync(join(tmpdir(), 'controls-guard-'));
  roots.push(root);
  const file = join(root, 'state.json');
  writeFileSync(file, JSON.stringify({ pr: 7, labels: [], ...state }));
  return runCli(['--input', file]);
}

describe('control paths (S2)', () => {
  const controls = [
    '.github/workflows/ci.yml',
    '.github/CODEOWNERS',
    '.github/actions/setup/action.yml',
    '.husky/pre-push',
    'scripts/ci/coderabbit-gate.ts',
    'scripts/guards/agent-instructions.ts',
    'scripts/dev/review-local.ts',
    'scripts/dev/pre-push-tests.ts',
    '.coderabbit.yaml',
    'eslint.config.js',
    'eslint.config.test.ts',
    'tsconfig.json',
    'apps/admin-web/tsconfig.app.json',
    'packages/types/tsconfig.json',
    '.prettierrc.js',
    '.prettierignore',
    'apps/frontend/src/new-feature/.prettierrc.json',
    'apps/admin-web/eslint.config.js',
    'knip.jsonc',
    'bunfig.toml',
    'AGENTS.md',
    'apps/frontend/AGENTS.md',
    'supabase/functions/AGENTS.md',
    '.pi/agents/pr-reviewer.md',
    '.pi/settings.json',
  ];
  for (const path of controls)
    it(`matches ${path}`, () => expect(isControlPath(path)).toBe(true));

  const lookalikes = [
    'docs/github.md',
    'github/workflows/ci.yml',
    'scripts/cix.ts',
    'scripts/ci.ts',
    'scripts/dev/review-local.test.ts',
    'scripts/dev/pre-push-hook.test.ts',
    'scripts/dev/git-env.ts',
    'docs/AGENTS.md.bak',
    'docs/my-AGENTS.md',
    'apps/frontend/tsconfig-notes.md',
    'apps/frontend/src/eslint.config.ts.md',
    'package.json',
    'apps/frontend/package.json',
    'bun.lock',
    '.agents/skills/verify-selene/SKILL.md',
    '.agents/skills/zod/AGENTS.md',
    'supabase/config.toml',
  ];
  for (const path of lookalikes)
    it(`does not match ${path}`, () => expect(isControlPath(path)).toBe(false));

  it('lists only patterns that match a tracked file', () => {
    const run = Bun.spawnSync(['git', 'ls-files'], {
      cwd: REPO_ROOT,
      stdout: 'pipe',
    });
    const tracked = run.stdout.toString().split('\n').filter(Boolean);
    const unmatched = CONTROL_PATHS.filter(
      (pattern) => !tracked.some((path) => new Bun.Glob(pattern).match(path)),
    );
    expect(unmatched).toEqual([]);
  });
});

describe('decideGuard', () => {
  it('names each control path once, in order, and the label command', () => {
    expect(
      decideGuard({
        pr: 9,
        files: ['AGENTS.md', 'docs/a.md', '.husky/pre-push', 'AGENTS.md'],
        labels: ['coderabbit'],
      }),
    ).toEqual({
      exitCode: 1,
      lines: [
        'control path: AGENTS.md',
        'control path: .husky/pre-push',
        ASK(9).trimEnd(),
      ],
    });
  });
});

describe('controls-guard CLI (S1, S6)', () => {
  it('fails closed with 2 on a non-numeric --pr', () => {
    const run = runCli(['--pr', 'abc']);
    expect(run.exitCode).toBe(2);
    expect(run.stdout).toBe('');
    expect(run.stderr).toContain('GH_REPO and a numeric --pr are required');
  });

  it('fails closed with 2 on an unreadable --input state', () => {
    const root = mkdtempSync(join(tmpdir(), 'controls-guard-'));
    try {
      const file = join(root, 'state.json');
      writeFileSync(file, '{ not json');
      const run = runCli(['--input', file]);
      expect(run.exitCode).toBe(2);
      expect(run.stdout).toBe('');
      expect(run.stderr).not.toBe('');
      writeFileSync(file, JSON.stringify({ pr: 7, labels: [] }));
      const missing = runCli(['--input', file]);
      expect(missing.exitCode).toBe(2);
      expect(missing.stdout).toBe('');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('fails a control path without the label, naming the path and the label command', () => {
    expect(decide({ files: ['.github/workflows/ci.yml'] })).toEqual({
      exitCode: 1,
      stdout: `control path: .github/workflows/ci.yml\n${ASK(7)}`,
      stderr: '',
    });
  });

  it('passes a control path with the maintainer-approved label', () => {
    expect(
      decide({
        files: ['.github/workflows/ci.yml'],
        labels: ['coderabbit', 'maintainer-approved'],
      }),
    ).toEqual({ exitCode: 0, stdout: APPROVED, stderr: '' });
  });

  it('passes a pull request with no control path', () => {
    expect(
      decide({ files: ['apps/frontend/src/app/index.tsx', 'docs/github.md'] }),
    ).toEqual({ exitCode: 0, stdout: NO_CONTROL, stderr: '' });
  });

  it('passes a pull request with no changed file', () => {
    expect(decide({ files: [] })).toEqual({
      exitCode: 0,
      stdout: NO_CONTROL,
      stderr: '',
    });
  });

  it('lists only the control paths of a mixed pull request', () => {
    expect(
      decide({
        files: [
          'docs/worktrees.md',
          'scripts/ci/controls-guard.ts',
          'scripts/cix.ts',
          'apps/admin-web/tsconfig.json',
          'apps/frontend/src/app/index.tsx',
          '.pi/agents/pr-reviewer.md',
        ],
        labels: ['maintainer-approved-later'],
      }),
    ).toEqual({
      exitCode: 1,
      stdout:
        'control path: scripts/ci/controls-guard.ts\n' +
        'control path: apps/admin-web/tsconfig.json\n' +
        'control path: .pi/agents/pr-reviewer.md\n' +
        ASK(7),
      stderr: '',
    });
  });

  it('passes paths that only look like control paths', () => {
    expect(
      decide({
        files: ['docs/github.md', 'scripts/cix.ts', 'scripts/ci.ts'],
      }),
    ).toEqual({ exitCode: 0, stdout: NO_CONTROL, stderr: '' });
  });

  const USAGE =
    'usage: bun scripts/ci/controls-guard.ts --pr <number>\n' +
    '       bun scripts/ci/controls-guard.ts --input <state.json>\n';

  it('rejects an unknown option with the usage', () => {
    expect(runCli(['--bogus'])).toEqual({
      exitCode: 2,
      stdout: '',
      stderr: USAGE,
    });
  });

  it('rejects --input together with --pr', () => {
    expect(runCli(['--input', 'x.json', '--pr', '7'])).toEqual({
      exitCode: 2,
      stdout: '',
      stderr: USAGE,
    });
  });
});

describe('runLive', () => {
  // Answers the gh calls the live guard makes and records them in order.
  function fakeGh(pull: object, files: [string, string | null][]) {
    const calls: string[] = [];
    const ok = (stdout: string) => ({ exitCode: 0, stdout, stderr: '' });
    const gh: Exec = (args) => {
      const call = args.join(' ');
      calls.push(call);
      if (call === 'api repos/o/r/pulls/7') return ok(JSON.stringify(pull));
      if (
        call ===
        'api --paginate repos/o/r/pulls/7/files --jq .[] | [.filename, .previous_filename] | tojson'
      )
        return ok(files.map((file) => `${JSON.stringify(file)}\n`).join(''));
      return { exitCode: 1, stdout: '', stderr: `unexpected call: ${call}` };
    };
    return { gh, calls };
  }

  it('reads the files and labels through gh, and only reads', () => {
    const { gh, calls } = fakeGh(
      { changed_files: 2, labels: [{ name: 'coderabbit' }] },
      [
        ['docs/a.md', null],
        ['.husky/pre-push', '.husky/pre-commit'],
      ],
    );
    expect(runLive(gh, { repo: 'o/r', pr: 7 })).toEqual({
      exitCode: 1,
      lines: [
        'control path: .husky/pre-push',
        'control path: .husky/pre-commit',
        ASK(7).trimEnd(),
      ],
      errors: [],
    });
    expect(
      calls.every(
        (call) =>
          call.startsWith('api repos/') ||
          call.startsWith('api --paginate repos/'),
      ),
    ).toBe(true);
    expect(calls.some((call) => call.includes('-X'))).toBe(false);
  });

  it('counts the old name of a moved file', () => {
    const { gh } = fakeGh({ changed_files: 1, labels: [] }, [
      ['docs/ci-notes.md', 'scripts/ci/notes.md'],
    ]);
    expect(runLive(gh, { repo: 'o/r', pr: 7 }).lines).toEqual([
      'control path: scripts/ci/notes.md',
      ASK(7).trimEnd(),
    ]);
  });

  it('passes with the label', () => {
    const { gh } = fakeGh(
      { changed_files: 1, labels: [{ name: 'maintainer-approved' }] },
      [['bunfig.toml', null]],
    );
    expect(runLive(gh, { repo: 'o/r', pr: 7 })).toEqual({
      exitCode: 0,
      lines: [APPROVED.trimEnd()],
      errors: [],
    });
  });

  it('fails with 2 when the API lists fewer files than the pull request changes', () => {
    const { gh } = fakeGh({ changed_files: 3001, labels: [] }, [
      ['docs/a.md', null],
    ]);
    expect(runLive(gh, { repo: 'o/r', pr: 7 })).toEqual({
      exitCode: 2,
      lines: [],
      errors: [
        'the API listed 1 of the 3001 files the pull request changes; a maintainer checks it by hand',
      ],
    });
  });

  it('fails with 2 when gh fails', () => {
    const gh: Exec = () => ({
      exitCode: 1,
      stdout: '',
      stderr: 'HTTP 502\n',
    });
    expect(runLive(gh, { repo: 'o/r', pr: 7 })).toEqual({
      exitCode: 2,
      lines: [],
      errors: ['reading the pull request failed: HTTP 502'],
    });
  });
});
