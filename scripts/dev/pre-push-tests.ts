// Runs the tests a push can affect, or the full suite when that is not safe
// (#837). The last line of .husky/pre-push runs it under the heavy run lock.
//
// The affected mode runs `bun test --changed=<merge base>`, then every test
// that reads files at run time, which `--changed` cannot see. It applies only
// when every file changed between the merge base with origin/main and HEAD is
// an ordinary .ts or .tsx file that was added or modified. Anything else runs
// the full `bun test`: oven-sh/bun#49350 lists what `--changed` misses
// (preload and config edits, deleted or renamed files, files read at run
// time). The script compares HEAD, not the pushed refs: review-local.ts reads
// Git's ref lines from stdin first. CI keeps running the full suite.
//
// Usage: bun scripts/dev/pre-push-tests.ts

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { readsFilesAtRunTime } from '../guards/source-text-tests';
import { withoutGitVariables } from './git-env';

export type Change = { status: string; path: string };
export type Plan =
  { mode: 'full'; reason: string } | { mode: 'affected'; base: string };

const BASE_REF = 'origin/main';
const PREFIX = '[pre-push tests]';
const PRELOAD =
  'supabase/functions/_shared/__tests__/zod-runtime.bun.preload.ts';
const FULL_SUITE_DIRS = ['supabase/', '.husky/', '.github/'];
const SOURCE_FILE = /\.tsx?$/;
const CONFIG_FILE = /\.config\.ts$/;
const STATUS_REASONS: Record<string, string> = {
  D: 'was deleted',
  R: 'was renamed',
  C: 'was copied',
  T: 'changed type',
};

// Hooks export GIT_DIR and friends (#775): git must use the repository at cwd.
const GIT_ENV = withoutGitVariables();

// Why `change` forces the full suite, or undefined when `--changed` covers it.
function fullSuiteReason({ status, path }: Change): string | undefined {
  const kind = status.charAt(0);
  if (kind !== 'A' && kind !== 'M')
    return `${path} ${STATUS_REASONS[kind] ?? `has status ${status}`}`;
  if (path === PRELOAD) return `${path} is the test preload`;
  const dir = FULL_SUITE_DIRS.find((prefix) => path.startsWith(prefix));
  if (dir) return `${path} is under ${dir}`;
  if (!SOURCE_FILE.test(path)) return `${path} is not a .ts or .tsx file`;
  if (CONFIG_FILE.test(path)) return `${path} is a config file`;
  return undefined;
}

export function planTests(changes: Change[], base: string | undefined): Plan {
  if (base === undefined)
    return { mode: 'full', reason: `no merge base with ${BASE_REF}` };
  for (const change of changes) {
    const reason = fullSuiteReason(change);
    if (reason !== undefined) return { mode: 'full', reason };
  }
  return { mode: 'affected', base };
}

// `git diff --name-status -z` output. A rename or a copy lists the old path,
// then the new one; the change keeps the new one.
export function parseNameStatus(output: string): Change[] {
  const fields = output.split('\0').filter((field) => field !== '');
  const changes: Change[] = [];
  for (let i = 0; i < fields.length;) {
    const status = fields[i];
    const paths = /^[RC]/.test(status) ? 2 : 1;
    changes.push({ status, path: fields[i + paths] });
    i += paths + 1;
  }
  return changes;
}

function git(cwd: string, args: string[]): string {
  const run = Bun.spawnSync(['git', ...args], {
    cwd,
    env: GIT_ENV,
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
  });
  if (run.exitCode !== 0)
    throw new Error(`git ${args[0]} failed: ${run.stderr.toString().trim()}`);
  return run.stdout.toString();
}

// The tracked tests the source-text guard counts as reading files, marked or
// not, so the list follows that guard, plus every test in scripts/guards/:
// those scan the repository through helper modules the detector cannot see.
export function alwaysRunTests(cwd: string): string[] {
  return git(cwd, ['ls-files', '-z', '--', '*.test.ts', '*.test.tsx'])
    .split('\0')
    .filter(
      (path) =>
        path !== '' &&
        // A tracked test deleted in the working tree has nothing to run.
        existsSync(join(cwd, path)) &&
        (path.startsWith('scripts/guards/') ||
          readsFilesAtRunTime(path, readFileSync(join(cwd, path), 'utf8'))),
    );
}

// A run killed by a signal has no exit code; it fails the push.
export function exitCodeOf(code: number | null): number {
  return code ?? 1;
}

function bunTest(cwd: string, args: string[]): number {
  return exitCodeOf(
    Bun.spawnSync(['bun', 'test', ...args], {
      cwd,
      env: GIT_ENV,
      stdio: ['inherit', 'inherit', 'inherit'],
    }).exitCode,
  );
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

type Selection =
  | { mode: 'full'; reason: string }
  | { mode: 'affected'; base: string; changes: number; always: string[] };

// Any git failure gives the full suite, with the failure as the reason.
function select(cwd: string): Selection {
  let base: string;
  try {
    base = git(cwd, ['merge-base', 'HEAD', BASE_REF]).trim();
  } catch (error) {
    return {
      mode: 'full',
      reason: `no merge base with ${BASE_REF} (${message(error)})`,
    };
  }
  try {
    const changes = parseNameStatus(
      git(cwd, [
        'diff',
        '--name-status',
        '-M',
        '-C',
        '--find-copies-harder',
        '-z',
        base,
        'HEAD',
      ]),
    );
    const plan = planTests(changes, base);
    if (plan.mode === 'full') return plan;
    return {
      ...plan,
      changes: changes.length,
      always: alwaysRunTests(cwd),
    };
  } catch (error) {
    return { mode: 'full', reason: message(error) };
  }
}

export function main(cwd: string): number {
  const plan = select(cwd);
  if (plan.mode === 'full') {
    console.log(`${PREFIX} full suite: ${plan.reason}`);
    return bunTest(cwd, []);
  }
  const { always, changes } = plan;
  console.log(
    `${PREFIX} affected tests: ${changes} changed files since ${plan.base}; bun test --changed=${plan.base}, then ${always.length} tests that read files at run time`,
  );
  const changed = bunTest(cwd, [`--changed=${plan.base}`]);
  // `./` makes each argument a path, not a name filter.
  const read =
    always.length === 0
      ? 0
      : bunTest(
          cwd,
          always.map((path) => `./${path}`),
        );
  return changed !== 0 || read !== 0 ? 1 : 0;
}

if (import.meta.main) process.exit(main(process.cwd()));
