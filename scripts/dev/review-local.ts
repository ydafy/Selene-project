// Runs the CodeRabbit CLI on the current branch and, when the review completes,
// stamps the branch's diff fingerprint in `<git common dir>/coderabbit-cli/`.
// With --pre-push (first line of .husky/pre-push) it refuses a push that
// changes a critical path without a stamp for the pushed diff, because the
// rule "run the CLI before a critical pull request" alone was skipped (#808).
//
// When a stamp exists for an earlier commit of the branch, the review covers
// only the commits since that stamp's head (`--base-commit`), and the stamp
// counts the round. The CLI reads that commit from the remote, so a stamp
// head that is not on origin yet gets a full review instead (#826).
//
// The CLI round cap in docs/worktrees.md is enforced here (#962): from round
// 3, review:local calls no CLI and exits 1, and the pre-push refusal of a
// branch with two rounds names the CODERABBIT_CLI_SKIP push instead of
// another review:local.
//
// Usage:
//   bun run review:local           review HEAD and stamp it (incremental when it can)
//   bun run review:local --full    review HEAD against origin/main and stamp it
//   bun scripts/dev/review-local.ts --pre-push   check Git's pushed refs (stdin)
// CODERABBIT_CLI_SKIP="<reason>" skips the pre-push check and prints the reason.

import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';

import {
  changedFiles,
  isCriticalPath,
  patchIdAt,
  reviewExcludesAt,
} from '../ci/coderabbit-gate';
import { withoutGitVariables } from './git-env';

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
const NO_REFS_HINT =
  'Git sends no refs when it would reject every ref (non-fast-forward, an existing tag) or has nothing new to push; `git push --dry-run --no-verify ...` shows its own answer.';
const USAGE = 'usage: bun scripts/dev/review-local.ts [--pre-push | --full]';
// From this round on, review:local runs no CLI review: agents that followed
// a reminder still ran rounds 3 to 5 and spent the shared quota (#962).
const ROUND_CAP_FROM = 3;
const ROUND_CAP = (round: number) => [
  `${PREFIX} CLI round ${round} of this branch is past the round cap of ${ROUND_CAP_FROM - 1} (docs/worktrees.md, "Merge while other sessions work in parallel", step 1); fix only findings that let something past a control or break the change, then push with:`,
  `  CODERABBIT_CLI_SKIP="CLI round cap: round ${round}: <what the fix changes>" git push`,
];

// Hooks export GIT_DIR and friends (#775): git must use the repository at cwd.
const GIT_ENV = withoutGitVariables();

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

function gitLines(cwd: string, args: string[]): string[] {
  return git(cwd, args)
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function fingerprintOf(cwd: string, sha: string): string {
  return patchIdAt(cwd, BASE, sha, reviewExcludesAt(cwd, BASE));
}

function stampDir(cwd: string): string {
  const common = resolve(cwd, git(cwd, ['rev-parse', '--git-common-dir']));
  return join(common, 'coderabbit-cli');
}

function stampPath(cwd: string, fingerprint: string): string {
  return join(stampDir(cwd), `${fingerprint}.json`);
}

// A stamp counts only when it parses and names the fingerprint it is filed
// under: a truncated or foreign file does not let a push through (#809).
// Both hasStamp and priorStamp read stamps through this check.
type Stamp = { fingerprint: string; head?: unknown; round?: unknown };

function validStamp(path: string, fingerprint: string): Stamp | undefined {
  if (!existsSync(path)) return undefined;
  try {
    const stamp = JSON.parse(readFileSync(path, 'utf8')) as unknown;
    return !!stamp &&
      typeof stamp === 'object' &&
      (stamp as { fingerprint?: unknown }).fingerprint === fingerprint
      ? (stamp as Stamp)
      : undefined;
  } catch {
    return undefined;
  }
}

function hasStamp(cwd: string, fingerprint: string): boolean {
  return validStamp(stampPath(cwd, fingerprint), fingerprint) !== undefined;
}

type PriorStamp = { head: string; round: number; distance: number };

// The stamp of a commit of this branch with the fewest commits to HEAD: its
// head is HEAD or an ancestor of HEAD and not of origin/main, which is the
// set `git rev-list HEAD ^origin/main` lists (one spawn instead of two
// `merge-base --is-ancestor` per stamp). A stamp for HEAD itself (origin/main
// moved and changed the fingerprint) counts for the round, and review() runs
// the full review instead of a review of zero commits. On equal distance the
// higher round wins, so readdir order does not change the round. A stamp
// counts only when validStamp accepts it for its file name: a truncated,
// foreign or hand-made file is neither a base nor a round. Stamps with no
// head are skipped, and those written before `round` existed count as
// round 1.
function priorStamp(cwd: string, head: string): PriorStamp | undefined {
  const dir = stampDir(cwd);
  if (!existsSync(dir)) return undefined;
  const branch = new Set(gitLines(cwd, ['rev-list', head, `^${BASE}`]));
  let best: PriorStamp | undefined;
  for (const name of readdirSync(dir)) {
    if (!name.endsWith('.json')) continue;
    const stamp = validStamp(join(dir, name), name.slice(0, -'.json'.length));
    if (!stamp) continue;
    const { head: stampHead, round } = stamp;
    if (typeof stampHead !== 'string' || !branch.has(stampHead)) continue;
    const distance =
      stampHead === head
        ? 0
        : Number(git(cwd, ['rev-list', '--count', `${stampHead}..${head}`]));
    const stampRound =
      Number.isInteger(round) && (round as number) > 0 ? (round as number) : 1;
    if (
      best &&
      (best.distance < distance ||
        (best.distance === distance && best.round >= stampRound))
    )
      continue;
    best = { head: stampHead, round: stampRound, distance };
  }
  return best;
}

type Finding = {
  severity?: string;
  title?: string;
  // The full text of the finding, as the CLI reports it (Markdown).
  comment?: string;
  // Before CLI 0.9.0 a finding with fix instructions carries no comment.
  codegenInstructions?: string;
  fileName?: string;
  startLine?: number;
  endLine?: number;
};

type CliEvent = Finding & {
  type?: string;
  message?: string;
  status?: string;
  outcome?: string;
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

function findingText(finding: Finding): string[] {
  const comment = finding.comment?.trim();
  if (comment) return [comment];
  const instructions = finding.codegenInstructions?.trim();
  if (instructions) return ['Fix instructions from the CLI:', '', instructions];
  return ['(no detail in the CLI output)'];
}

function review(deps: Deps, full: boolean): number {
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
  // --full reviews again and overwrites the stamp (atomically, below).
  if (!full && hasStamp(cwd, fingerprint)) {
    out(
      `${PREFIX} the diff of ${head} (${fingerprint}) already has a CodeRabbit CLI review`,
    );
    return 0;
  }

  const prior = priorStamp(cwd, head);
  const round = prior ? prior.round + 1 : 1;
  if (round >= ROUND_CAP_FROM) {
    ROUND_CAP(round).forEach((line) => err(line));
    return 1;
  }
  const merges = prior
    ? gitLines(cwd, ['rev-list', '--merges', `${prior.head}..${head}`])
    : [];
  // The CLI reads --base-commit from the remote: a stamp head that was never
  // pushed (the pre-push hook refused the first push) fails the review (#826).
  // Remote-tracking refs are as fresh as the last fetch or push, which is
  // enough: a push updates them.
  const pushed =
    prior !== undefined &&
    gitLines(cwd, ['branch', '-r', '--contains', prior.head]).length > 0;
  const baseCommit =
    prior && prior.head !== head && merges.length === 0 && pushed && !full
      ? prior.head
      : undefined;
  if (baseCommit !== undefined)
    out(
      `${PREFIX} incremental review (round ${round}) of the commits since ${baseCommit}`,
    );
  else
    out(
      `${PREFIX} full review (round ${round}): ${
        full
          ? '--full was passed'
          : !prior
            ? 'no usable stamp from an earlier commit of this branch'
            : prior.head === head
              ? 'the fingerprint changed but HEAD did not (base moved)'
              : merges.length > 0
                ? `merge commit since ${prior.head}`
                : `${prior.head} is not on origin yet, and the CLI compares only with a pushed commit`
      }`,
    );
  const args =
    baseCommit === undefined
      ? CLI_ARGS
      : ['review', '--agent', '--committed', '--base-commit', baseCommit];

  out(
    `${PREFIX} running coderabbit ${args.join(' ')} on ${head} (${fingerprint})`,
  );
  let result: CliResult;
  try {
    result = deps.runCli(args, cwd);
  } catch (error) {
    err(`${PREFIX} coderabbit could not start (${message(error)})`);
    BYPASS.forEach((line) => err(line));
    return 1;
  }
  const events = parseEvents(result.stdout);
  const complete = events.find((event) => event.type === 'complete');
  // The CLI can end with status review_completed and outcome failed, for
  // example when it cannot read the --base-commit from the remote (#826).
  const failed = complete?.outcome === 'failed';
  if (!complete || failed || result.exitCode !== 0) {
    for (const event of events)
      if (event.type === 'error')
        err(`coderabbit: ${event.message ?? 'unknown error'}`);
    if (failed && complete.message) err(`coderabbit: ${complete.message}`);
    const stderr = result.stderr.trim();
    if (stderr !== '') err(`coderabbit: ${stderr}`);
    if (result.exitCode !== 0)
      err(`${PREFIX} coderabbit exited with code ${result.exitCode}`);
    err(
      `${PREFIX} the CodeRabbit CLI review did not complete; no stamp written`,
    );
    return 1;
  }
  const status = complete.status;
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
  // The one-line summaries above are often not enough to act on or to answer
  // a finding, and the CLI output is gone after the run (#834). The file ends
  // in .md, so priorStamp never reads it as a stamp.
  const details = stamp.replace(/\.json$/, '.findings.md');
  // A new review of the same diff replaces the old text, or removes it.
  if (findings.length === 0) rmSync(details, { force: true });
  else {
    // Write and rename, like the stamp: an interrupted --full keeps the old
    // text instead of a truncated file.
    const partialDetails = `${details}.${process.pid}.tmp`;
    writeFileSync(
      partialDetails,
      [
        `# CodeRabbit CLI findings for ${head} (${fingerprint})`,
        '',
        ...findings.flatMap((finding) => [
          `## ${formatFinding(finding)}`,
          '',
          ...findingText(finding),
          '',
        ]),
      ].join('\n'),
    );
    renameSync(partialDetails, details);
    out(`${PREFIX} full text of the findings: ${details}`);
  }
  // Write and rename, so an interrupted write never leaves a partial stamp
  // (#809). The temporary name does not end in .json, so priorStamp skips it.
  const partial = `${stamp}.${process.pid}.tmp`;
  writeFileSync(
    partial,
    `${JSON.stringify(
      {
        fingerprint,
        findings: findings.length,
        reviewedAt: (deps.now?.() ?? new Date()).toISOString(),
        head,
        mode: baseCommit === undefined ? 'full' : 'incremental',
        ...(baseCommit === undefined ? {} : { baseCommit }),
        round,
      },
      null,
      2,
    )}\n`,
  );
  renameSync(partial, stamp);
  out(`${PREFIX} stamp written for ${fingerprint}`);
  return 0;
}

// Git runs pre-push with no ref lines when nothing is new ("Everything
// up-to-date"). That is the only case where empty stdin passes: HEAD must
// already be on its push branch, or on its upstream when `push.default=simple`
// leaves no push branch because the names differ. Otherwise the check cannot
// see what is pushed, so it refuses instead of passing in silence (#842).
function noRefs(deps: Deps): number {
  const { cwd, out, err } = deps;
  const head = git(cwd, ['rev-parse', 'HEAD']);
  let pushBranch: string | undefined;
  for (const ref of ['@{push}', '@{upstream}']) {
    try {
      if (git(cwd, ['rev-parse', '--verify', '--quiet', ref]) === head) {
        pushBranch = git(cwd, ['rev-parse', '--abbrev-ref', ref]);
        break;
      }
    } catch {
      // No such branch (a new branch, a detached HEAD): try the next one.
    }
  }
  if (pushBranch !== undefined) {
    out(
      `${PREFIX} git sent no refs; HEAD is already on ${pushBranch}, so nothing is pushed`,
    );
    return 0;
  }
  err(
    `${PREFIX} git sent no refs to check, and HEAD is not on its push branch; the CodeRabbit CLI check cannot see what is pushed`,
  );
  // Git also sends no refs when it rejects every ref (non-fast-forward, a
  // tag that exists), and this refusal then hides Git's own message.
  err(NO_REFS_HINT);
  BYPASS.forEach((line) => err(line));
  return 1;
}

// Every ref Git sends prints one line, so a pass is never silent (#842).
function prePush(deps: Deps): number {
  const { cwd, out, err } = deps;
  const skip = deps.env.CODERABBIT_CLI_SKIP?.trim();
  if (skip) {
    out(`${PREFIX} CODERABBIT_CLI_SKIP: ${skip}; CodeRabbit CLI check skipped`);
    return 0;
  }
  let refused = false;
  let refs = 0;
  try {
    for (const line of deps.stdin().split('\n')) {
      const [localRef, localSha, remoteRef] = line.trim().split(/\s+/);
      if (!localRef || !localSha || !remoteRef) continue;
      refs += 1;
      const branch = localRef.replace(/^refs\/heads\//, '');
      if (ZERO_SHA.test(localSha)) {
        out(`${PREFIX} ${remoteRef}: deletion, nothing to review`);
        continue;
      }
      if (remoteRef === 'refs/heads/main') {
        out(`${PREFIX} ${branch}: push to main, not checked here`);
        continue;
      }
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
      if (hasStamp(cwd, fingerprint)) {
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
      // The next review:local would be refused by the cap (#962).
      const round = (priorStamp(cwd, localSha)?.round ?? 0) + 1;
      if (round >= ROUND_CAP_FROM) ROUND_CAP(round).forEach((cap) => err(cap));
      else {
        err('Review it with:');
        err('  bun run review:local');
      }
      err(STALE_BASE);
      BYPASS.forEach((bypass) => err(bypass));
    }
    if (refs === 0) return noRefs(deps);
  } catch (error) {
    err(`${PREFIX} ${message(error)}`);
    BYPASS.forEach((line) => err(line));
    return 1;
  }
  return refused ? 1 : 0;
}

export function main(argv: string[], deps: Deps): number {
  if (argv.length === 1 && argv[0] === '--pre-push') return prePush(deps);
  const full = argv.length === 1 && argv[0] === '--full';
  if (argv.length > 0 && !full) {
    deps.err(USAGE);
    return 2;
  }
  try {
    return review(deps, full);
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
