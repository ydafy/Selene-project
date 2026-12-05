// An advisory lock for heavy local runs (native review START, e2e, the full
// `bun test`, `bun run test:db`) shared by every session and worktree of the
// clone (#835). It lives in `<git common dir>/heavy-run.lock/`: the atomic
// step is `mkdir` (it works on Windows, where flock does not exist), and
// `owner.json` inside it names the holder and its lease end. A holder that
// stops renewing its lease (a crashed run) loses the lock when it expires.
//
// Usage:
//   bun run heavy status                         who holds the lock, or "free"
//   bun run heavy run <label> [--wait <min>] [--] <command...>
//                                                wait (default 30 min, 0: no wait),
//                                                run the command, release
//   bun run heavy take <label> [--ttl <min>]     hold it for a run this script
//                                                cannot wrap (default 15, max 60)
//   bun run heavy release                        release this worktree's `take`
// A run in the worktree that holds the lock waits like any other.
// HEAVY_LOCK_SKIP="<reason>" makes `run` run the command without the lock.

import {
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';

import { withoutGitVariables } from './git-env';

export type Holder = {
  token: string;
  // A `run` renews its lease and releases itself; a `take` is released by hand.
  kind: 'run' | 'take';
  label: string;
  worktree: string;
  branch: string;
  pid: number;
  startedAt: string;
  expiresAt: string;
};

export type AcquireResult =
  // `holder` is undefined while another process is still writing owner.json.
  { status: 'acquired' | 'held'; holder?: Holder };

const PREFIX = '[heavy]';
const OWNER = 'owner.json';
// A lock dir without owner.json is being written by its taker for this long.
const GRACE_MS = 30_000;
const RUN_LEASE_MS = 2 * 60_000;
const RENEW_EVERY_MS = 20_000;
// After SIGINT or SIGTERM, the command gets this long before SIGKILL.
const SHUTDOWN_GRACE_MS = 30_000;
const POLL_MS = 5_000;
const DEFAULT_WAIT_MIN = 30;
const DEFAULT_TTL_MIN = 15;
const MAX_TTL_MIN = 60;
const USAGE = [
  `${PREFIX} usage: bun run heavy status`,
  `${PREFIX}        bun run heavy run <label> [--wait <minutes>] [--] <command...>`,
  `${PREFIX}        bun run heavy take <label> [--ttl <minutes>]  (max ${MAX_TTL_MIN})`,
  `${PREFIX}        bun run heavy release`,
];

// A record counts only when every field has its type: a truncated or
// hand-made file is no holder. Only a missing file (ENOENT) is absent; any
// other read error throws, so it never lets a live lock be cleared.
export function readHolder(lockDir: string): Holder | undefined {
  let text: string;
  try {
    text = readFileSync(join(lockDir, OWNER), 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
  try {
    const value = JSON.parse(text) as Record<string, unknown>;
    const strings = [
      'token',
      'label',
      'worktree',
      'branch',
      'startedAt',
      'expiresAt',
    ];
    if (
      strings.every((key) => typeof value[key] === 'string') &&
      typeof value.pid === 'number' &&
      (value.kind === 'run' || value.kind === 'take') &&
      !Number.isNaN(Date.parse(value.expiresAt as string))
    )
      return value as unknown as Holder;
  } catch {
    // Not JSON: no holder.
  }
  return undefined;
}

// Write and rename, so a reader never sees a partial record.
function writeHolder(lockDir: string, holder: Holder): void {
  const path = join(lockDir, OWNER);
  const partial = `${path}.${process.pid}.${holder.token}.tmp`;
  writeFileSync(partial, `${JSON.stringify(holder, null, 2)}\n`);
  renameSync(partial, path);
}

export function sameWorktree(a: string, b: string): boolean {
  const norm = (path: string) => {
    const full = resolve(path).replace(/\\/g, '/').replace(/\/+$/, '');
    return process.platform === 'win32' ? full.toLowerCase() : full;
  };
  return norm(a) === norm(b);
}

function isStale(lockDir: string, holder: Holder | undefined, now: Date) {
  if (holder) return Date.parse(holder.expiresAt) <= now.getTime();
  try {
    return now.getTime() - statSync(lockDir).mtimeMs >= GRACE_MS;
  } catch {
    return true;
  }
}

// One attempt, no waiting. `me` is the record to write; its expiresAt is
// replaced by now + leaseMs. A live holder blocks, whatever its worktree.
export function tryAcquire(options: {
  lockDir: string;
  me: Holder;
  now: Date;
  leaseMs: number;
}): AcquireResult {
  const { lockDir, me, now, leaseMs } = options;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      mkdirSync(lockDir);
      const holder = {
        ...me,
        startedAt: now.toISOString(),
        expiresAt: new Date(now.getTime() + leaseMs).toISOString(),
      };
      writeHolder(lockDir, holder);
      return { status: 'acquired', holder };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
    const holder = readHolder(lockDir);
    if (!isStale(lockDir, holder, now)) return { status: 'held', holder };
    rmSync(lockDir, { recursive: true, force: true });
  }
  return { status: 'held', holder: readHolder(lockDir) };
}

// Reads the record first and writes only while the token is still ours: a
// holder that lost the lock must not overwrite the new one (proper-lockfile #122).
export function renewLease(
  lockDir: string,
  token: string,
  now: Date,
  leaseMs: number,
): boolean {
  const holder = readHolder(lockDir);
  if (!holder || holder.token !== token) return false;
  writeHolder(lockDir, {
    ...holder,
    expiresAt: new Date(now.getTime() + leaseMs).toISOString(),
  });
  return true;
}

export function releaseByToken(lockDir: string, token: string): boolean {
  if (readHolder(lockDir)?.token !== token) return false;
  rmSync(lockDir, { recursive: true, force: true });
  return true;
}

type Child = {
  kill(signal: 'SIGINT' | 'SIGTERM' | 'SIGKILL'): void;
  exited: Promise<number>;
};

// On SIGINT or SIGTERM: forward the signal, wait for the command to end (it
// gets graceMs, then SIGKILL), and only then release the lock.
export async function shutdownChild(options: {
  child: Child;
  signal: 'SIGINT' | 'SIGTERM';
  graceMs: number;
  release: () => void;
}): Promise<void> {
  const { child, signal, graceMs, release } = options;
  child.kill(signal);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const ended = await Promise.race([
    child.exited.then(() => true),
    new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(false), graceMs);
    }),
  ]);
  clearTimeout(timer);
  if (!ended) {
    child.kill('SIGKILL');
    await child.exited;
  }
  release();
}

export function describeHolder(holder: Holder | undefined): string {
  if (!holder) return 'held by a process still writing its record';
  return `held by ${holder.label} in ${holder.worktree} (branch ${holder.branch}, pid ${holder.pid}), started ${holder.startedAt}, lease until ${holder.expiresAt}`;
}

// describeHolder, marked when the holder is this worktree. A `take` from this
// worktree also gets a hint, because only `bun run heavy release` ends it.
function describeFor(holder: Holder | undefined, worktree: string): string[] {
  const text = describeHolder(holder);
  if (!holder || !sameWorktree(holder.worktree, worktree)) return [text];
  if (holder.kind === 'run') return [`${text} (this worktree)`];
  return [
    `${text} (this worktree)`,
    'if its START has returned, run `bun run heavy release`',
  ];
}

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

function context(cwd: string, label: string, kind: Holder['kind']) {
  const common = resolve(cwd, git(cwd, ['rev-parse', '--git-common-dir']));
  let branch = '(unknown)';
  try {
    branch = git(cwd, ['rev-parse', '--abbrev-ref', 'HEAD']);
  } catch {
    // No commit yet.
  }
  const me: Holder = {
    token: crypto.randomUUID(),
    kind,
    label,
    worktree: git(cwd, ['rev-parse', '--show-toplevel']),
    branch,
    pid: process.pid,
    startedAt: '',
    expiresAt: '',
  };
  return { lockDir: join(common, 'heavy-run.lock'), me };
}

type Io = { out: (line: string) => void; err: (line: string) => void };

// A positive or zero number of minutes, or undefined when the value is not
// one. A long run of digits parses to Infinity, which is not a number of minutes.
function minutes(value: string | undefined): number | undefined {
  if (value === undefined || !/^\d+(\.\d+)?$/.test(value)) return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function usage(io: Io): number {
  USAGE.forEach((line) => io.err(line));
  return 2;
}

function status(cwd: string, io: Io): number {
  const { lockDir, me } = context(cwd, '', 'run');
  const holder = readHolder(lockDir);
  let exists = true;
  try {
    statSync(lockDir);
  } catch {
    exists = false;
  }
  if (!exists || isStale(lockDir, holder, new Date())) {
    io.out(`${PREFIX} free`);
    return 0;
  }
  describeFor(holder, me.worktree).forEach((line) =>
    io.out(`${PREFIX} ${line}`),
  );
  return 0;
}

function take(cwd: string, label: string, ttlMin: number, io: Io): number {
  const { lockDir, me } = context(cwd, label, 'take');
  const result = tryAcquire({
    lockDir,
    me,
    now: new Date(),
    leaseMs: ttlMin * 60_000,
  });
  if (result.status === 'held') {
    describeFor(result.holder, me.worktree).forEach((line) =>
      io.err(`${PREFIX} ${line}`),
    );
    io.err(`${PREFIX} not taken; check it with \`bun run heavy status\``);
    return 1;
  }
  io.out(
    `${PREFIX} lock taken: ${label} for ${ttlMin} min; release it with \`bun run heavy release\``,
  );
  return 0;
}

// Removes a `take` of this worktree. A `run` releases itself when its command
// ends, so `release` never removes one.
function release(cwd: string, io: Io): number {
  const { lockDir, me } = context(cwd, '', 'take');
  const holder = readHolder(lockDir);
  let exists = true;
  try {
    statSync(lockDir);
  } catch {
    exists = false;
  }
  if (!exists) {
    io.out(`${PREFIX} the lock was free`);
    return 0;
  }
  if (isStale(lockDir, holder, new Date())) {
    rmSync(lockDir, { recursive: true, force: true });
    io.out(`${PREFIX} the lock was free (removed a stale record)`);
    return 0;
  }
  if (!holder || !sameWorktree(holder.worktree, me.worktree)) {
    io.err(`${PREFIX} ${describeHolder(holder)}`);
    io.err(`${PREFIX} not released: only its own worktree releases it`);
    return 1;
  }
  if (holder.kind === 'run') {
    io.err(`${PREFIX} ${describeHolder(holder)}`);
    io.err(
      `${PREFIX} not released: a run releases the lock itself when its command ends`,
    );
    return 1;
  }
  releaseByToken(lockDir, holder.token);
  io.out(`${PREFIX} released`);
  return 0;
}

async function spawnInherited(command: string[]): Promise<number> {
  const child = Bun.spawn(command, {
    stdio: ['inherit', 'inherit', 'inherit'],
  });
  return await child.exited;
}

async function run(
  cwd: string,
  label: string,
  waitMin: number,
  command: string[],
  env: Record<string, string | undefined>,
  io: Io,
): Promise<number> {
  const skip = env.HEAVY_LOCK_SKIP?.trim();
  if (skip) {
    io.out(`${PREFIX} HEAVY_LOCK_SKIP: ${skip}; running without the lock`);
    return spawnInherited(command);
  }
  const { lockDir, me } = context(cwd, label, 'run');
  const deadline = Date.now() + waitMin * 60_000;
  let seen: string | undefined | null = null;
  for (;;) {
    const result = tryAcquire({
      lockDir,
      me,
      now: new Date(),
      leaseMs: RUN_LEASE_MS,
    });
    if (result.status === 'acquired') {
      io.out(`${PREFIX} lock taken: ${label}`);
      break;
    }
    const [holderLine, ...hints] = describeFor(result.holder, me.worktree);
    if (Date.now() >= deadline) {
      io.err(`${PREFIX} ${holderLine}`);
      hints.forEach((line) => io.err(`${PREFIX} ${line}`));
      io.err(
        `${PREFIX} ${waitMin === 0 ? 'not waiting (--wait 0)' : `gave up after ${waitMin} min`}; check it with \`bun run heavy status\``,
      );
      return 1;
    }
    if (result.holder?.token !== seen) {
      io.out(`${PREFIX} waiting up to ${waitMin} min; ${holderLine}`);
      hints.forEach((line) => io.out(`${PREFIX} ${line}`));
      seen = result.holder?.token;
    }
    await Bun.sleep(Math.min(POLL_MS, Math.max(0, deadline - Date.now())));
  }

  const timer = setInterval(() => {
    try {
      if (!renewLease(lockDir, me.token, new Date(), RUN_LEASE_MS)) {
        io.err(
          `${PREFIX} lease lost: another process took the lock; the run continues without it`,
        );
        clearInterval(timer);
      }
    } catch (error) {
      io.err(`${PREFIX} lease renewal failed, retrying: ${String(error)}`);
    }
  }, RENEW_EVERY_MS);
  // Releases once. A failed release is a warning: it must not replace the
  // command's exit code.
  let released = false;
  const releaseOnce = () => {
    clearInterval(timer);
    if (released) return;
    released = true;
    try {
      releaseByToken(lockDir, me.token);
    } catch (error) {
      io.err(
        `${PREFIX} warning: could not release the lock: ${String(error)}; check it with \`bun run heavy status\``,
      );
    }
  };
  let child: ReturnType<typeof Bun.spawn> | undefined;
  let stopping: Promise<number> | undefined;
  const onSignal = (signal: 'SIGINT' | 'SIGTERM', code: number) => () => {
    if (stopping) return;
    // The lease keeps being renewed until the command has ended.
    stopping = child
      ? shutdownChild({
          child,
          signal,
          graceMs: SHUTDOWN_GRACE_MS,
          release: releaseOnce,
        }).then(() => code)
      : Promise.resolve(code);
  };
  const onInt = onSignal('SIGINT', 130);
  const onTerm = onSignal('SIGTERM', 143);
  process.on('SIGINT', onInt);
  process.on('SIGTERM', onTerm);
  try {
    if (stopping) return await stopping;
    child = Bun.spawn(command, { stdio: ['inherit', 'inherit', 'inherit'] });
    const code = await child.exited;
    return stopping ? await stopping : code;
  } finally {
    process.off('SIGINT', onInt);
    process.off('SIGTERM', onTerm);
    releaseOnce();
  }
}

// Splits `<label> [--<option> <value>] [--] <command...>`: the first token
// after the label that is not the option starts the command, so options of
// the command are left alone, with or without `--` (bun run may strip it).
function parseLabeled(args: string[], option: string) {
  let label: string | undefined;
  let value: string | undefined;
  let i = 0;
  for (; i < args.length; i++) {
    if (args[i] === '--') {
      i++;
      break;
    }
    if (args[i] === option) {
      value = args[++i];
      if (value === undefined) return undefined;
    } else if (label === undefined) label = args[i];
    else break;
  }
  return { label, value, rest: args.slice(i) };
}

export async function main(
  argv: string[],
  deps: Io & { cwd: string; env: Record<string, string | undefined> },
): Promise<number> {
  const [sub, ...args] = argv;
  try {
    if (sub === 'status' && args.length === 0) return status(deps.cwd, deps);
    if (sub === 'release' && args.length === 0) return release(deps.cwd, deps);
    if (sub === 'take') {
      const parsed = parseLabeled(args, '--ttl');
      const ttl = minutes(parsed?.value ?? String(DEFAULT_TTL_MIN));
      if (
        !parsed?.label ||
        parsed.rest.length > 0 ||
        ttl === undefined ||
        ttl <= 0 ||
        ttl > MAX_TTL_MIN
      )
        return usage(deps);
      return take(deps.cwd, parsed.label, ttl, deps);
    }
    if (sub === 'run') {
      const parsed = parseLabeled(args, '--wait');
      const wait = minutes(parsed?.value ?? String(DEFAULT_WAIT_MIN));
      if (!parsed?.label || parsed.rest.length === 0 || wait === undefined)
        return usage(deps);
      return await run(
        deps.cwd,
        parsed.label,
        wait,
        parsed.rest,
        deps.env,
        deps,
      );
    }
    return usage(deps);
  } catch (error) {
    deps.err(
      `${PREFIX} ${error instanceof Error ? error.message : String(error)}`,
    );
    return 1;
  }
}

if (import.meta.main) {
  const code = await main(process.argv.slice(2), {
    cwd: process.cwd(),
    env: process.env,
    out: (line) => console.log(line),
    err: (line) => console.error(line),
  });
  process.exit(code);
}
