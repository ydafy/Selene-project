// source-text: the affected-mode fixtures write a scratch test that names readFileSync, so the detector sees its text; this file reads no source.
import { afterEach, describe, expect, it } from 'bun:test';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';

import { scratchGit, scratchGitEnv } from './git-env';
import {
  alwaysRunTests,
  exitCodeOf,
  parseNameStatus,
  planTests,
} from './pre-push-tests';

const ROOT = resolve(import.meta.dir, '..', '..');
const SCRIPT = join(import.meta.dir, 'pre-push-tests.ts');
const BASE = 'abc123';
// Spawning git and bun takes seconds on a loaded Windows machine (#203).
const SPAWN_TIMEOUT_MS = 30_000;

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true });
});

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  roots.push(dir);
  return dir;
}

function full(status: string, path: string) {
  return planTests(
    [
      { status: 'M', path: 'apps/frontend/src/a.ts' },
      { status, path },
    ],
    BASE,
  );
}

describe('planTests', () => {
  it('runs the affected tests when every change adds or modifies a .ts or .tsx file', () => {
    expect(
      planTests(
        [
          { status: 'M', path: 'apps/frontend/src/orders/order-card.tsx' },
          { status: 'A', path: 'scripts/dev/new-tool.ts' },
          { status: 'M', path: 'packages/types/src/types.ts' },
        ],
        BASE,
      ),
    ).toEqual({ mode: 'affected', base: BASE });
  });

  it('runs the affected tests when nothing changed', () => {
    expect(planTests([], BASE)).toEqual({ mode: 'affected', base: BASE });
  });

  it('runs the full suite when the merge base is missing', () => {
    expect(planTests([], undefined)).toEqual({
      mode: 'full',
      reason: 'no merge base with origin/main',
    });
  });

  it('runs the full suite for a deletion, a rename, a copy or a type change', () => {
    expect(full('D', 'scripts/dev/old.ts')).toEqual({
      mode: 'full',
      reason: 'scripts/dev/old.ts was deleted',
    });
    expect(full('R100', 'scripts/dev/new.ts')).toEqual({
      mode: 'full',
      reason: 'scripts/dev/new.ts was renamed',
    });
    expect(full('C75', 'scripts/dev/copy.ts')).toEqual({
      mode: 'full',
      reason: 'scripts/dev/copy.ts was copied',
    });
    expect(full('T', 'scripts/dev/link.ts')).toEqual({
      mode: 'full',
      reason: 'scripts/dev/link.ts changed type',
    });
  });

  it('runs the full suite for a file that is not .ts or .tsx', () => {
    for (const path of [
      'apps/frontend/schema.sql',
      'docs/worktrees.md',
      'package.json',
      'apps/admin-web/tsconfig.app.json',
      'bun.lock',
      'bunfig.toml',
    ])
      expect(full('M', path)).toEqual({
        mode: 'full',
        reason: `${path} is not a .ts or .tsx file`,
      });
  });

  it('runs the full suite for the test preload', () => {
    const path =
      'supabase/functions/_shared/__tests__/zod-runtime.bun.preload.ts';
    expect(full('M', path)).toEqual({
      mode: 'full',
      reason: `${path} is the test preload`,
    });
  });

  it('runs the full suite for a *.config.ts file', () => {
    expect(full('M', 'apps/admin-web/vite.config.ts')).toEqual({
      mode: 'full',
      reason: 'apps/admin-web/vite.config.ts is a config file',
    });
  });

  it('runs the full suite for a file under supabase/, .husky/ or .github/', () => {
    expect(full('A', 'supabase/functions/payouts/index.ts')).toEqual({
      mode: 'full',
      reason: 'supabase/functions/payouts/index.ts is under supabase/',
    });
    expect(full('M', '.husky/pre-push')).toEqual({
      mode: 'full',
      reason: '.husky/pre-push is under .husky/',
    });
    expect(full('M', '.github/scripts/a.ts')).toEqual({
      mode: 'full',
      reason: '.github/scripts/a.ts is under .github/',
    });
  });

  it('names the first file that forces the full suite', () => {
    expect(
      planTests(
        [
          { status: 'M', path: 'docs/a.md' },
          { status: 'D', path: 'scripts/b.ts' },
        ],
        BASE,
      ),
    ).toEqual({ mode: 'full', reason: 'docs/a.md is not a .ts or .tsx file' });
  });
});

describe('parseNameStatus', () => {
  it('reads a copy with its new path', () => {
    expect(parseNameStatus('C75\0x.ts\0y.ts\0M\0z.ts\0')).toEqual([
      { status: 'C75', path: 'y.ts' },
      { status: 'M', path: 'z.ts' },
    ]);
  });

  it('reads `git diff --name-status -z` output, with the new path of a rename', () => {
    expect(
      parseNameStatus('M\0a.ts\0R100\0old.ts\0new.ts\0A\0dir/b c.tsx\0'),
    ).toEqual([
      { status: 'M', path: 'a.ts' },
      { status: 'R100', path: 'new.ts' },
      { status: 'A', path: 'dir/b c.tsx' },
    ]);
  });
});

describe('alwaysRunTests', () => {
  it('lists the tests the source-text guard counts as reading files, and no other', () => {
    const tests = alwaysRunTests(ROOT);
    expect(tests).toContain('apps/frontend/frontend-import-boundaries.test.ts');
    expect(tests).not.toContain('scripts/dev/pre-push-hook.test.ts');
  });

  // A tracked test deleted in the working tree is skipped, not read.
  it('skips tracked tests that no longer exist in the working tree', () => {
    const cwd = tempDir('pre-push-tests-deleted-');
    scratchGit(cwd, ['init', '-q']);
    mkdirSync(join(cwd, 'scripts', 'guards'), { recursive: true });
    writeFileSync(
      join(cwd, 'read.test.ts'),
      "import { readFileSync } from 'node:fs';\nreadFileSync('a.ts', 'utf8');\n",
    );
    writeFileSync(join(cwd, 'scripts', 'guards', 'g.test.ts'), '');
    scratchGit(cwd, ['add', '.']);
    scratchGit(cwd, ['commit', '-q', '-m', 'base']);
    rmSync(join(cwd, 'read.test.ts'));
    rmSync(join(cwd, 'scripts', 'guards', 'g.test.ts'));
    expect(alwaysRunTests(cwd)).toEqual([]);
  });
});

describe('pre-push-tests.ts', () => {
  function fakeBun(): Record<string, string> {
    const bin = tempDir('pre-push-tests-bin-');
    // POSIX shells find `bun`; Bun.spawn on Windows finds `bun.cmd`.
    const posix = join(bin, 'bun');
    writeFileSync(posix, '#!/bin/sh\necho "fake bun $*"\nexit 0\n');
    chmodSync(posix, 0o755);
    writeFileSync(join(bin, 'bun.cmd'), '@echo fake bun %*\r\n@exit /b 0\r\n');

    const env = scratchGitEnv();
    let path = '';
    for (const key of Object.keys(env))
      if (key.toUpperCase() === 'PATH') {
        path = env[key];
        delete env[key];
      }
    env.PATH = `${bin}${delimiter}${path}`;
    return env;
  }

  it(
    'runs the full suite and says why when a Markdown file changed',
    () => {
      const cwd = tempDir('pre-push-tests-repo-');
      scratchGit(cwd, ['init', '-q']);
      writeFileSync(join(cwd, 'a.ts'), 'export const a = 1;\n');
      scratchGit(cwd, ['add', '.']);
      scratchGit(cwd, ['commit', '-q', '-m', 'base']);
      scratchGit(cwd, [
        'update-ref',
        'refs/remotes/origin/main',
        scratchGit(cwd, ['rev-parse', 'HEAD']),
      ]);
      mkdirSync(join(cwd, 'docs'));
      writeFileSync(join(cwd, 'docs', 'notes.md'), '# Notes\n');
      scratchGit(cwd, ['add', '.']);
      scratchGit(cwd, ['commit', '-q', '-m', 'docs']);

      const run = Bun.spawnSync([process.execPath, SCRIPT], {
        cwd,
        env: fakeBun(),
        stdin: 'ignore',
        stdout: 'pipe',
        stderr: 'pipe',
      });

      expect({
        exitCode: run.exitCode,
        stdout: run.stdout.toString().replace(/\r\n/g, '\n'),
        stderr: run.stderr.toString(),
      }).toEqual({
        exitCode: 0,
        stdout: [
          '[pre-push tests] full suite: docs/notes.md is not a .ts or .tsx file',
          'fake bun test',
          '',
        ].join('\n'),
        stderr: '',
      });
    },
    SPAWN_TIMEOUT_MS,
  );

  // A fake bun whose exit code depends on which of the two runs it is.
  function exitCodeBun(changedExit: number, readExit: number) {
    const bin = tempDir('pre-push-tests-bin2-');
    const posix = join(bin, 'bun');
    writeFileSync(
      posix,
      `#!/bin/sh\necho "fake bun $*"\ncase "$2" in --changed=*) exit ${changedExit};; esac\nexit ${readExit}\n`,
    );
    chmodSync(posix, 0o755);
    writeFileSync(
      join(bin, 'bun.cmd'),
      `@echo fake bun %*\r\n@echo %2| findstr /b /c:"--changed" >nul && exit /b ${changedExit}\r\n@exit /b ${readExit}\r\n`,
    );
    const env = scratchGitEnv();
    let path = '';
    for (const key of Object.keys(env))
      if (key.toUpperCase() === 'PATH') {
        path = env[key];
        delete env[key];
      }
    env.PATH = `${bin}${delimiter}${path}`;
    return env;
  }

  // S2-S3: affected mode runs --changed, then the file-reading tests, and a
  // failure in either run fails the push.
  for (const [changedExit, readExit, expected] of [
    [0, 0, 0],
    [1, 0, 1],
    [0, 1, 1],
  ] as const)
    it(
      `affected mode exits ${expected} when --changed exits ${changedExit} and the file-reading tests exit ${readExit}`,
      () => {
        const cwd = tempDir('pre-push-tests-affected-');
        scratchGit(cwd, ['init', '-q']);
        writeFileSync(join(cwd, 'a.ts'), 'export const a = 1;\n');
        writeFileSync(
          join(cwd, 'read.test.ts'),
          "import { readFileSync } from 'node:fs';\nreadFileSync('a.ts', 'utf8');\n",
        );
        scratchGit(cwd, ['add', '.']);
        scratchGit(cwd, ['commit', '-q', '-m', 'base']);
        const base = scratchGit(cwd, ['rev-parse', 'HEAD']);
        scratchGit(cwd, ['update-ref', 'refs/remotes/origin/main', base]);
        writeFileSync(join(cwd, 'a.ts'), 'export const a = 2;\n');
        scratchGit(cwd, ['commit', '-q', '-am', 'change a']);

        const run = Bun.spawnSync([process.execPath, SCRIPT], {
          cwd,
          env: exitCodeBun(changedExit, readExit),
          stdin: 'ignore',
          stdout: 'pipe',
          stderr: 'pipe',
        });
        const out = run.stdout.toString();
        expect(run.exitCode).toBe(expected);
        expect(out).toContain(
          `[pre-push tests] affected tests: 1 changed files since ${base}`,
        );
        expect(out).toContain(`fake bun test --changed=${base}`);
        expect(out).toContain('fake bun test ./read.test.ts');
      },
      SPAWN_TIMEOUT_MS,
    );
});

// The guards in scripts/guards/ scan the repository through helper modules, so
// the source-text detector does not see them; they always run.
describe('alwaysRunTests and the repository guards', () => {
  it('always runs every test in scripts/guards/', () => {
    expect(alwaysRunTests(ROOT)).toEqual(
      expect.arrayContaining([
        'scripts/guards/script-folders.test.ts',
        'scripts/guards/test-placement.test.ts',
        'scripts/guards/verify-harness-lists.test.ts',
        'scripts/guards/script-paths.test.ts',
      ]),
    );
  });
});

// A test run killed by a signal has no exit code; it must fail the push.
describe('exitCodeOf', () => {
  it('turns a missing exit code into a failure and keeps the others', () => {
    expect(exitCodeOf(null)).toBe(1);
    expect(exitCodeOf(0)).toBe(0);
    expect(exitCodeOf(3)).toBe(3);
  });
});
