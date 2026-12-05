import { afterEach, describe, expect, it } from 'bun:test';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';

import { scratchGit, withoutGitVariables } from './git-env';

// Runs .husky/pre-push with a fake `bun` first on PATH; the fake prints its
// arguments and every GIT_* variable it received.

const HOOK = resolve(import.meta.dir, '..', '..', '.husky', 'pre-push');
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

function runHook(hookVariables: Record<string, string>) {
  const bin = tempDir('pre-push-bin-');
  const fake = join(bin, 'bun');
  writeFileSync(
    fake,
    '#!/bin/sh\necho "bun $*"\nenv | grep "^GIT_" | sort\nexit 0\n',
  );
  chmodSync(fake, 0o755);

  const env = withoutGitVariables();
  let path = '';
  for (const key of Object.keys(env))
    if (key.toUpperCase() === 'PATH') {
      path = env[key];
      delete env[key];
    }
  env.PATH = `${bin}${delimiter}${path}`;

  const cwd = tempDir('pre-push-repo-');
  scratchGit(cwd, ['init', '-q']);
  const run = Bun.spawnSync(['sh', HOOK], {
    cwd,
    env: { ...env, ...hookVariables },
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
  });
  return {
    exitCode: run.exitCode,
    stdout: run.stdout.toString(),
    stderr: run.stderr.toString(),
  };
}

describe('.husky/pre-push', () => {
  // Git exports these to its hooks; a test that runs git in a scratch
  // repository would act on the pushing repository instead (#775).
  it('runs the pre-push tests under the heavy run lock without the repository variables Git exports to hooks', () => {
    const result = runHook({
      GIT_DIR: '/nonexistent/.git',
      GIT_INDEX_FILE: '/nonexistent/.git/index',
      GIT_WORK_TREE: '/nonexistent',
      GIT_COMMON_DIR: '/nonexistent/.git',
      GIT_PREFIX: 'sub/',
      GIT_CONFIG_PARAMETERS: "'core.quotepath'='true'",
    });

    expect(result).toEqual({
      exitCode: 0,
      stdout: [
        'bun scripts/dev/review-local.ts --pre-push',
        'GIT_COMMON_DIR=/nonexistent/.git',
        "GIT_CONFIG_PARAMETERS='core.quotepath'='true'",
        'GIT_DIR=/nonexistent/.git',
        'GIT_INDEX_FILE=/nonexistent/.git/index',
        'GIT_PREFIX=sub/',
        'GIT_WORK_TREE=/nonexistent',
        // The tests wait for the shared heavy run lock (#835) and run the
        // affected tests or the full suite (#837).
        'bun scripts/dev/heavy-lock.ts run pre-push bun scripts/dev/pre-push-tests.ts',
        '',
      ].join('\n'),
      stderr: '',
    });
  });
});
