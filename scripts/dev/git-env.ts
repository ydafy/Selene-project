// Environments for running git on a repository other than the one a Git hook
// belongs to (#775).
//
// Git exports GIT_DIR, GIT_INDEX_FILE and friends to its hooks (githooks(5)),
// and the pre-push hook runs `bun test`. A git command that inherits them acts
// on the hook's repository, whatever its cwd: `git init` in a scratch folder
// then writes core.bare=true into the real repository's shared config.
//
// Always pass one of these environments explicitly. Bun.spawn and
// Bun.spawnSync without `env` use the environment the process started with,
// so deleting a variable from process.env does not reach them.
//
// To reproduce a hook failure by hand, set GIT_DIR to a path that does not
// exist, never to a real git directory.

import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

type Env = Record<string, string | undefined>;

// The inherited environment without any GIT_* variable, so git finds the
// repository from its cwd. For scripts that run inside a hook and must work
// on the repository at their cwd; they keep the user's own Git config.
export function withoutGitVariables(
  env: Env = process.env,
): Record<string, string> {
  const clean: Record<string, string> = {};
  for (const [key, value] of Object.entries(env))
    if (value !== undefined && !key.toUpperCase().startsWith('GIT_'))
      clean[key] = value;
  return clean;
}

// The global config every scratch repository gets, whatever the machine has:
// a fixed identity and branch name, no signing, no line-ending conversion and
// no hooks. It is the global level, so a test can still override a value with
// `git config` in its repository or with `git -c`.
const SCRATCH_GLOBAL_CONFIG = `[user]
	name = Scratch
	email = scratch@example.com
[init]
	defaultBranch = main
[commit]
	gpgsign = false
[tag]
	gpgsign = false
[core]
	autocrlf = false
	hooksPath = no-hooks
`;

// One fixed file in this checkout's node_modules/.cache (gitignored), not in
// the temp folder: a predictable path in a shared /tmp would let another user
// on the machine plant a config (core.hooksPath, core.fsmonitor) that runs
// code. Nothing accumulates there (`bun test` fires no exit event to clean
// up). Every scratch command in the checkout reads it: a test must not run
// `git config --global` or write the file; it sets the value in its scratch
// repository or passes `-c` instead.
const GLOBAL_CONFIG = join(
  import.meta.dir,
  '..',
  '..',
  'node_modules',
  '.cache',
  'selene-scratch-git',
  'gitconfig',
);

// Writes the scratch config at `path` when it is missing or differs, so a
// stray change from an earlier run does not last. Write and rename: a reader
// never sees a partial file. Only when needed: renaming over a file another
// git process has open fails on Windows.
export function ensureScratchGlobalConfig(path: string): void {
  let current: string | undefined;
  try {
    current = readFileSync(path, 'utf8');
  } catch {
    current = undefined;
  }
  if (current === SCRATCH_GLOBAL_CONFIG) return;
  mkdirSync(dirname(path), { recursive: true });
  const partial = `${path}.${process.pid}`;
  writeFileSync(partial, SCRATCH_GLOBAL_CONFIG);
  renameSync(partial, path);
}

let globalConfigChecked = false;
function scratchGlobalConfig(): string {
  if (!globalConfigChecked) {
    ensureScratchGlobalConfig(GLOBAL_CONFIG);
    globalConfigChecked = true;
  }
  return GLOBAL_CONFIG;
}

// The environment for tests that run git in a scratch repository: no inherited
// GIT_* variable and no system or global Git config, so the test acts only on
// its scratch repository and behaves the same on every machine. `extra` adds
// variables on top, such as GIT_AUTHOR_DATE or a HOME for the test.
export function scratchGitEnv(
  extra: Record<string, string> = {},
): Record<string, string> {
  return {
    ...withoutGitVariables(),
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: scratchGlobalConfig(),
    ...extra,
  };
}

// Runs git in `cwd` with scratchGitEnv(extra) and returns its stdout without
// the trailing newline. Throws with git's stderr when git fails.
export function scratchGit(
  cwd: string,
  args: string[],
  extra: Record<string, string> = {},
): string {
  const run = Bun.spawnSync(['git', ...args], {
    cwd,
    env: scratchGitEnv(extra),
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
  });
  if (run.exitCode !== 0)
    throw new Error(
      `git ${args.join(' ')} failed in ${cwd}: ${run.stderr.toString().trim()}`,
    );
  return run.stdout.toString().trimEnd();
}
