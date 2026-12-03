import { afterEach, describe, expect, it } from 'bun:test';
import {
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { scratchGit, scratchGitEnv, withoutGitVariables } from './git-env';

// source-text: reads the user's fake global config file to prove it stays unchanged.

const roots: string[] = [];
const saved = new Map<string, string | undefined>();

afterEach(() => {
  for (const [key, value] of saved) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  saved.clear();
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true });
});

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  roots.push(dir);
  return dir;
}

// The helpers read process.env when called, so setting a variable here is
// what a hook-exported one looks like to them.
function setEnv(key: string, value: string) {
  if (!saved.has(key)) saved.set(key, process.env[key]);
  process.env[key] = value;
}

// A repository the scratch commands must never touch, as the hook's own one.
function victimRepo(): { root: string; gitDir: string; head: string } {
  const root = tempDir('git-env-victim-');
  scratchGit(root, ['init', '-q']);
  scratchGit(root, ['commit', '-q', '--allow-empty', '-m', 'victim']);
  return {
    root,
    gitDir: join(root, '.git'),
    head: scratchGit(root, ['rev-parse', 'HEAD']),
  };
}

describe('withoutGitVariables', () => {
  it('drops every GIT_* variable, in any case, and keeps the rest', () => {
    expect(
      withoutGitVariables({
        GIT_DIR: '/repo/.git',
        GIT_INDEX_FILE: '/repo/.git/index',
        Git_Work_Tree: '/repo',
        GITHUB_TOKEN_NAME: 'kept',
        HOME: '/home/u',
        UNSET: undefined,
      }),
    ).toEqual({ GITHUB_TOKEN_NAME: 'kept', HOME: '/home/u' });
  });
});

describe('scratchGit under a hook environment', () => {
  it('works on its scratch repository, not on the GIT_DIR a hook exports', () => {
    const victim = victimRepo();
    setEnv('GIT_DIR', victim.gitDir);
    setEnv('GIT_INDEX_FILE', join(victim.gitDir, 'index'));
    setEnv('GIT_CONFIG_PARAMETERS', "'core.quotepath'='true'");

    const scratch = tempDir('git-env-scratch-');
    scratchGit(scratch, ['init', '-q']);
    scratchGit(scratch, ['commit', '-q', '--allow-empty', '-m', 'scratch']);

    expect(scratchGit(scratch, ['log', '--format=%s'])).toBe('scratch');
    expect(scratchGit(victim.root, ['rev-parse', 'HEAD'])).toBe(victim.head);
    expect(scratchGit(victim.root, ['config', '--local', 'core.bare'])).toBe(
      'false',
    );
    expect(() =>
      scratchGit(victim.root, ['config', '--local', 'core.quotepath']),
    ).toThrow();
  });
});

describe('scratchGitEnv', () => {
  it("ignores the user's global config and leaves that file unchanged", () => {
    const home = tempDir('git-env-home-');
    const userConfig = join(home, '.gitconfig');
    const userText =
      '[user]\n\tname = Leak\n\temail = leak@example.com\n[init]\n\tdefaultBranch = trunk\n[core]\n\tautocrlf = true\n';
    writeFileSync(userConfig, userText);
    setEnv('GIT_CONFIG_GLOBAL', userConfig);

    const scratch = tempDir('git-env-scratch-');
    scratchGit(scratch, ['init', '-q']);
    scratchGit(scratch, ['commit', '-q', '--allow-empty', '-m', 'x']);

    expect(scratchGit(scratch, ['log', '-1', '--format=%an <%ae>'])).toBe(
      'Scratch <scratch@example.com>',
    );
    expect(scratchGit(scratch, ['branch', '--show-current'])).toBe('main');
    expect(scratchGit(scratch, ['config', 'core.autocrlf'])).toBe('false');
    expect(scratchGit(scratch, ['config', 'commit.gpgsign'])).toBe('false');
    expect(readFileSync(userConfig, 'utf8')).toBe(userText);
  });

  // A new process, because this one already wrote the file on first use.
  it('rewrites a scratch config an earlier run changed', () => {
    const config = scratchGitEnv().GIT_CONFIG_GLOBAL;
    writeFileSync(config, '[user]\n\tname = Stale\n');
    const code = [
      `import { scratchGit } from ${JSON.stringify(join(import.meta.dir, 'git-env.ts'))};`,
      `console.log(scratchGit(process.argv[1], ['config', '--global', 'user.name']));`,
    ].join('\n');
    const child = Bun.spawnSync(['bun', '-e', code, tempDir('git-env-cwd-')], {
      env: withoutGitVariables(),
      stdout: 'pipe',
      stderr: 'pipe',
    });

    expect(child.exitCode, child.stderr.toString()).toBe(0);
    expect(child.stdout.toString()).toBe('Scratch\n');
    expect(readdirSync(join(config, '..'))).toEqual(['gitconfig']);
  });
});

describe('scratchGit failures', () => {
  it("throws with git's stderr", () => {
    const scratch = tempDir('git-env-scratch-');
    expect(() => scratchGit(scratch, ['rev-parse', 'HEAD'])).toThrow(
      /git rev-parse HEAD failed in .*not a git repository/,
    );
  });
});
