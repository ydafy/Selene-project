// Runs the CodeRabbit CLI on the current branch and, when the review completes,
// stamps the branch's diff fingerprint in `<git common dir>/coderabbit-cli/`.
// With --pre-push (first line of .husky/pre-push) it refuses a push that
// changes a critical path without a stamp for the pushed diff, because the
// rule "run the CLI before a critical pull request" alone was skipped (#808).
//
// Usage:
//   bun run review:local           review HEAD against origin/main and stamp it
//   bun scripts/dev/review-local.ts --pre-push   check Git's pushed refs (stdin)
// CODERABBIT_CLI_SKIP="<reason>" skips the pre-push check and prints the reason.

import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import {
  changedFiles,
  isCriticalPath,
  patchIdAt,
  reviewExcludesAt,
} from '../ci/coderabbit-gate';

export type CliResult = { exitCode: number; stdout: string; stderr: string };

export type Deps = {
  cwd: string;
  // Runs `coderabbit <args>` in `cwd`; throws when the binary cannot start.
  runCli: (args: string[], cwd: string) => CliResult;
  // Git's pre-push lines; read only with --pre-push.
  stdin: () => string;
  env: Record<string, string | undefined>;
  out: (line: string) => void;
  err: (line: string) => void;
  now?: () => Date;
};

const BASE = 'origin/main';
// --committed: the stamp is for the committed diff, so the CLI must not read
// working-copy edits.
const CLI_ARGS = ['review', '--agent', '--committed', '--base', BASE];
// The CLI also ends with `complete` when it skipped the review (for example
// `reviewskipped` when nothing in its scope changed); only this status counts.
const REVIEW_COMPLETED = 'review_completed';
const ZERO_SHA = /^0+$/;
const MAX_LISTED = 5;
const PREFIX = 'review-local:';
const BYPASS = [
  'If `coderabbit doctor` fails or the CLI quota is spent, push with:',
  '  CODERABBIT_CLI_SKIP="<reason>" git push ...',
];
// changedFiles compares with the local origin/main: a stale one counts main's
// newer critical files as the branch's.
const STALE_BASE =
  'The paths come from a comparison with origin/main; if it is behind, run `git fetch origin main` and push again.';
const USAGE = 'usage: bun scripts/dev/review-local.ts [--pre-push]';

// Hooks export GIT_DIR and friends (#775): git must use the repository at cwd.
const GIT_ENV: Record<string, string> = {};
for (const [key, value] of Object.entries(process.env))
  if (value !== undefined && !key.startsWith('GIT_')) GIT_ENV[key] = value;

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
  return run.stdout.toString().trim();
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function fingerprintOf(cwd: string, sha: string): string {
  return patchIdAt(cwd, BASE, sha, reviewExcludesAt(cwd, BASE));
}

function stampPath(cwd: string, fingerprint: string): string {
  const common = resolve(cwd, git(cwd, ['rev-parse', '--git-common-dir']));
  return join(common, 'coderabbit-cli', `${fingerprint}.json`);
}

type Finding = {
  severity?: string;
  title?: string;
  fileName?: string;
  startLine?: number;
  endLine?: number;
};

type CliEvent = Finding & {
  type?: string;
  message?: string;
  status?: string;
};

// The CLI's `--agent` output: one JSON event per line, among plain text lines
// such as tips, which are ignored.
function parseEvents(stdout: string): CliEvent[] {
  const events: CliEvent[] = [];
  for (const line of stdout.split('\n')) {
    const text = line.trim();
    if (!text.startsWith('{')) continue;
    try {
      const event = JSON.parse(text) as unknown;
      if (event && typeof event === 'object') events.push(event as CliEvent);
    } catch {
      // Not an event.
    }
  }
  return events;
}

function formatFinding(finding: Finding): string {
  const { startLine: start, endLine: end } = finding;
  const lines =
    start === undefined
      ? ''
      : end === undefined || end === start
        ? `:${start}`
        : `:${start}-${end}`;
  return `[${finding.severity ?? 'unknown'}] ${finding.fileName ?? '?'}${lines} ${finding.title ?? ''}`.trimEnd();
}

function review(deps: Deps): number {
  const { cwd, out, err } = deps;
  if (git(cwd, ['status', '--porcelain', '--untracked-files=no']) !== '') {
    err(
      `${PREFIX} tracked files have uncommitted changes; commit them first, because the CodeRabbit CLI also reviews the working copy and the stamp must match the committed diff`,
    );
    return 1;
  }
  const head = git(cwd, ['rev-parse', 'HEAD']);
  const fingerprint = fingerprintOf(cwd, head);
  if (fingerprint === '') {
    out(`${PREFIX} no changes against ${BASE}: nothing to review`);
    return 0;
  }
  const stamp = stampPath(cwd, fingerprint);
  if (existsSync(stamp)) {
    out(
      `${PREFIX} the diff of ${head} (${fingerprint}) already has a CodeRabbit CLI review`,
    );
    return 0;
  }

  out(
    `${PREFIX} running coderabbit ${CLI_ARGS.join(' ')} on ${head} (${fingerprint})`,
  );
  let result: CliResult;
  try {
    result = deps.runCli(CLI_ARGS, cwd);
  } catch (error) {
    err(`${PREFIX} coderabbit could not start (${message(error)})`);
    BYPASS.forEach((line) => err(line));
    return 1;
  }
  const events = parseEvents(result.stdout);
  const completed = events.some((event) => event.type === 'complete');
  if (!completed || result.exitCode !== 0) {
    for (const event of events)
      if (event.type === 'error')
        err(`coderabbit: ${event.message ?? 'unknown error'}`);
    const stderr = result.stderr.trim();
    if (stderr !== '') err(`coderabbit: ${stderr}`);
    if (result.exitCode !== 0)
      err(`${PREFIX} coderabbit exited with code ${result.exitCode}`);
    err(
      `${PREFIX} the CodeRabbit CLI review did not complete; no stamp written`,
    );
    return 1;
  }
  const status = events.find((event) => event.type === 'complete')?.status;
  if (status !== REVIEW_COMPLETED) {
    err(
      `${PREFIX} the CodeRabbit CLI ended with status "${String(status)}", not "${REVIEW_COMPLETED}"; no stamp written`,
    );
    return 1;
  }

  const findings = events.filter((event) => event.type === 'finding');
  findings.forEach((finding) => out(formatFinding(finding)));
  out(
    `${PREFIX} ${findings.length} finding${findings.length === 1 ? '' : 's'}`,
  );

  // The CLI read the working copy as it was while it ran; a stamp counts only
  // for the diff it saw.
  const after = git(cwd, ['rev-parse', 'HEAD']);
  if (after !== head && fingerprintOf(cwd, after) !== fingerprint) {
    err(
      `${PREFIX} HEAD changed while the CLI ran (${head} -> ${after}); no stamp written, run it again`,
    );
    return 1;
  }
  mkdirSync(join(stamp, '..'), { recursive: true });
  writeFileSync(
    stamp,
    `${JSON.stringify(
      {
        fingerprint,
        findings: findings.length,
        reviewedAt: (deps.now?.() ?? new Date()).toISOString(),
        head,
      },
      null,
      2,
    )}\n`,
  );
  out(`${PREFIX} stamp written for ${fingerprint}`);
  return 0;
}

function prePush(deps: Deps): number {
  const { cwd, out, err } = deps;
  const skip = deps.env.CODERABBIT_CLI_SKIP?.trim();
  if (skip) {
    out(`${PREFIX} CODERABBIT_CLI_SKIP: ${skip}; CodeRabbit CLI check skipped`);
    return 0;
  }
  let refused = false;
  try {
    for (const line of deps.stdin().split('\n')) {
      const [localRef, localSha, remoteRef] = line.trim().split(/\s+/);
      if (!localRef || !localSha || !remoteRef) continue;
      if (ZERO_SHA.test(localSha) || remoteRef === 'refs/heads/main') continue;
      const branch = localRef.replace(/^refs\/heads\//, '');
      const critical = changedFiles(cwd, BASE, localSha).filter(isCriticalPath);
      if (critical.length === 0) {
        out(`${PREFIX} ${branch}: no critical path changed`);
        continue;
      }
      const fingerprint = fingerprintOf(cwd, localSha);
      if (fingerprint === '') {
        out(`${PREFIX} ${branch}: nothing for CodeRabbit to review`);
        continue;
      }
      if (existsSync(stampPath(cwd, fingerprint))) {
        out(
          `${PREFIX} ${branch}: CodeRabbit CLI reviewed this diff (${fingerprint})`,
        );
        continue;
      }
      refused = true;
      err(
        `${PREFIX} ${branch} changes critical paths without a CodeRabbit CLI review of its diff (${fingerprint}):`,
      );
      critical.slice(0, MAX_LISTED).forEach((path) => err(`  ${path}`));
      if (critical.length > MAX_LISTED)
        err(`  and ${critical.length - MAX_LISTED} more`);
      err('Review it with:');
      err('  bun run review:local');
      err(STALE_BASE);
      BYPASS.forEach((bypass) => err(bypass));
    }
  } catch (error) {
    err(`${PREFIX} ${message(error)}`);
    BYPASS.forEach((line) => err(line));
    return 1;
  }
  return refused ? 1 : 0;
}

export function main(argv: string[], deps: Deps): number {
  if (argv.length === 1 && argv[0] === '--pre-push') return prePush(deps);
  if (argv.length > 0) {
    deps.err(USAGE);
    return 2;
  }
  try {
    return review(deps);
  } catch (error) {
    deps.err(`${PREFIX} ${message(error)}`);
    return 1;
  }
}

if (import.meta.main) {
  const argv = process.argv.slice(2);
  const stdin = argv.includes('--pre-push') ? await Bun.stdin.text() : '';
  const code = main(argv, {
    cwd: process.cwd(),
    runCli: (args, cwd) => {
      const run = Bun.spawnSync(['coderabbit', ...args], {
        cwd,
        env: GIT_ENV,
        stdin: 'ignore',
        stdout: 'pipe',
        stderr: 'pipe',
      });
      return {
        exitCode: run.exitCode,
        stdout: run.stdout.toString(),
        stderr: run.stderr.toString(),
      };
    },
    stdin: () => stdin,
    env: process.env,
    out: (line) => console.log(line),
    err: (line) => console.error(line),
  });
  process.exit(code);
}
