// An advisory lock for heavy local runs (native review START, e2e, the full
// `bun test`, `bun run test:db`) shared by every session and worktree of the
// clone (#835). It lives in `<git common dir>/heavy-run.lock/`: the atomic
// step is `mkdir` (it works on Windows, where flock does not exist), and
// `owner.json` inside it names the holder and its lease end. A holder that
// stops renewing its lease (a crashed run) loses the lock when it expires.
// A run admitted because its worktree already holds the lock writes
// `participant-<token>.json` next to it, renews it, and keeps a same-worktree
// holder's lease alive; when the holder releases first, the lock passes to a
// live participant instead of being removed.
//
// Usage:
//   bun run heavy status                         who holds the lock, or "free"
//   bun run heavy run <label> [--wait <min>] [--] <command...>
//                                                wait (default 30 min, 0: no wait),
//                                                run the command, release
//   bun run heavy take <label> [--ttl <min>]     hold it for a run this script
//                                                cannot wrap (default 15, max 60)
//   bun run heavy release                        release this worktree's lock
// A run in the worktree that already holds the lock proceeds without waiting.
// HEAVY_LOCK_SKIP="<reason>" makes `run` run the command without the lock.

import {
  mkdirSync,
  readdirSync,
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
  label: string;
  worktree: string;
  branch: string;
  pid: number;
  startedAt: string;
  expiresAt: string;
};

export type AcquireResult =
  // `holder` is undefined while another process is still writing owner.json.
  { status: 'acquired' | 'reentrant' | 'held'; holder?: Holder };

const PREFIX = '[heavy]';
const OWNER = 'owner.json';
const PARTICIPANT = /^participant-[\w-]+\.json$/;
const participantFile = (token: string) => `participant-${token}.json`;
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
  return readRecord(join(lockDir, OWNER));
}

function readRecord(path: string): Holder | undefined {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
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
  writeRecord(join(lockDir, OWNER), holder);
}

function writeRecord(path: string, holder: Holder): void {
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
// replaced by now + leaseMs.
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
    if (!isStale(lockDir, holder, now)) {
      if (holder && sameWorktree(holder.worktree, me.worktree))
        return { status: 'reentrant', holder };
      return { status: 'held', holder };
    }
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

// The live participant records, oldest first. Expired ones are removed.
export function liveParticipants(lockDir: string, now: Date): Holder[] {
  let names: string[];
  try {
    names = readdirSync(lockDir).filter((name) => PARTICIPANT.test(name));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  const live: Holder[] = [];
  for (const name of names) {
    const record = readRecord(join(lockDir, name));
    if (record && Date.parse(record.expiresAt) > now.getTime())
      live.push(record);
    else rmSync(join(lockDir, name), { force: true });
  }
  return live.sort((a, b) => a.startedAt.localeCompare(b.startedAt));
}

// Writes this run's participant record (false when the lock dir is gone) and
// keeps a same-worktree holder's lease at least as long as the record's.
export function joinAsParticipant(
  lockDir: string,
  me: Holder,
  now: Date,
  leaseMs: number,
): boolean {
  const record = {
    ...me,
    startedAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + leaseMs).toISOString(),
  };
  try {
    writeRecord(join(lockDir, participantFile(me.token)), record);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
  extendHolder(lockDir, record);
  return true;
}

// False when this token has no participant record (it left, or the lock passed
// to it, or the lock is gone).
export function renewParticipant(
  lockDir: string,
  token: string,
  now: Date,
  leaseMs: number,
): boolean {
  const path = join(lockDir, participantFile(token));
  const record = readRecord(path);
  if (!record) return false;
  const renewed = {
    ...record,
    expiresAt: new Date(now.getTime() + leaseMs).toISOString(),
  };
  writeRecord(path, renewed);
  extendHolder(lockDir, renewed);
  return true;
}

function extendHolder(lockDir: string, participant: Holder): void {
  const holder = readHolder(lockDir);
  if (
    holder &&
    holder.token !== participant.token &&
    sameWorktree(holder.worktree, participant.worktree) &&
    Date.parse(holder.expiresAt) < Date.parse(participant.expiresAt)
  )
    writeHolder(lockDir, { ...holder, expiresAt: participant.expiresAt });
}

// Removes the lock, or passes it to the oldest live participant: that run
// becomes the holder and renews and releases it like any holder.
export function releaseByToken(
  lockDir: string,
  token: string,
  now = new Date(),
): boolean {
  if (readHolder(lockDir)?.token !== token) return false;
  const [heir] = liveParticipants(lockDir, now);
  if (!heir) {
    rmSync(lockDir, { recursive: true, force: true });
    return true;
  }
  writeHolder(lockDir, heir);
  rmSync(join(lockDir, participantFile(heir.token)), { force: true });
  return true;
}

// Called by a run on its way out: it stops being a participant and, if the
// lock had passed to it, releases it.
function leave(lockDir: string, token: string): void {
  rmSync(join(lockDir, participantFile(token)), { force: true });
  releaseByToken(lockDir, token);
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

function context(cwd: string, label: string) {
  const common = resolve(cwd, git(cwd, ['rev-parse', '--git-common-dir']));
  let branch = '(unknown)';
  try {
    branch = git(cwd, ['rev-parse', '--abbrev-ref', 'HEAD']);
  } catch {
    // No commit yet.
  }
  const me: Holder = {
    token: crypto.randomUUID(),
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

// A positive or zero number of minutes, or undefined when the value is not one.
function minutes(value: string | undefined): number | undefined {
  if (value === undefined || !/^\d+(\.\d+)?$/.test(value)) return undefined;
  return Number(value);
}

function usage(io: Io): number {
  USAGE.forEach((line) => io.err(line));
  return 2;
}

function status(cwd: string, io: Io): number {
  const { lockDir, me } = context(cwd, '');
  const holder = readHolder(lockDir);
  let exists = true;
  try {
    statSync(lockDir);
  } catch {
    exists = false;
  }
  const now = new Date();
  if (!exists || isStale(lockDir, holder, now)) {
    io.out(`${PREFIX} free`);
    return 0;
  }
  io.out(
    `${PREFIX} ${describeHolder(holder)}${holder && sameWorktree(holder.worktree, me.worktree) ? ' (this worktree)' : ''}`,
  );
  for (const run of liveParticipants(lockDir, now))
    io.out(
      `${PREFIX} also running in this worktree: ${run.label} (pid ${run.pid}), lease until ${run.expiresAt}`,
    );
  return 0;
}

function take(cwd: string, label: string, ttlMin: number, io: Io): number {
  const { lockDir, me } = context(cwd, label);
  const result = tryAcquire({
    lockDir,
    me,
    now: new Date(),
    leaseMs: ttlMin * 60_000,
  });
  if (result.status === 'held') {
    io.err(`${PREFIX} ${describeHolder(result.holder)}`);
    io.err(`${PREFIX} not taken; check it with \`bun run heavy status\``);
    return 1;
  }
  io.out(
    result.status === 'acquired'
      ? `${PREFIX} lock taken: ${label} for ${ttlMin} min; release it with \`bun run heavy release\``
      : `${PREFIX} this worktree already holds the lock (${result.holder?.label})`,
  );
  return 0;
}

function release(cwd: string, io: Io): number {
  const { lockDir, me } = context(cwd, '');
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
  releaseByToken(lockDir, holder.token);
  const heir = readHolder(lockDir);
  io.out(
    heir
      ? `${PREFIX} released; the lock passes to ${heir.label}, a run still going in this worktree`
      : `${PREFIX} released`,
  );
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
  const { lockDir, me } = context(cwd, label);
  const deadline = Date.now() + waitMin * 60_000;
  let seen: string | undefined | null = null;
  for (;;) {
    const result = tryAcquire({
      lockDir,
      me,
      now: new Date(),
      leaseMs: RUN_LEASE_MS,
    });
    if (result.status === 'reentrant') {
      if (!joinAsParticipant(lockDir, me, new Date(), RUN_LEASE_MS)) continue;
      io.out(
        `${PREFIX} this worktree already holds the lock (${result.holder?.label}); running`,
      );
      break;
    }
    if (result.status === 'acquired') {
      io.out(`${PREFIX} lock taken: ${label}`);
      break;
    }
    if (Date.now() >= deadline) {
      io.err(`${PREFIX} ${describeHolder(result.holder)}`);
      io.err(
        `${PREFIX} ${waitMin === 0 ? 'not waiting (--wait 0)' : `gave up after ${waitMin} min`}; check it with \`bun run heavy status\``,
      );
      return 1;
    }
    if (result.holder?.token !== seen) {
      io.out(
        `${PREFIX} waiting up to ${waitMin} min; ${describeHolder(result.holder)}`,
      );
      seen = result.holder?.token;
    }
    await Bun.sleep(Math.min(POLL_MS, Math.max(0, deadline - Date.now())));
  }

  const timer = setInterval(() => {
    try {
      if (!keepAlive(lockDir, me, new Date())) {
        io.err(
          `${PREFIX} lease lost: another process took the lock; the run continues without it`,
        );
        clearInterval(timer);
      }
    } catch (error) {
      io.err(`${PREFIX} lease renewal failed, retrying: ${String(error)}`);
    }
  }, RENEW_EVERY_MS);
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
          release: () => {
            clearInterval(timer);
            leave(lockDir, me.token);
          },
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
    clearInterval(timer);
    process.off('SIGINT', onInt);
    process.off('SIGTERM', onTerm);
    leave(lockDir, me.token);
  }
}

// One renewal tick of a run: as the holder, as a participant, or, when its
// record is gone (the lock was cleared, or a hand-over raced a renewal), by
// taking or joining the lock again. False when another worktree holds it.
function keepAlive(lockDir: string, me: Holder, now: Date): boolean {
  if (renewLease(lockDir, me.token, now, RUN_LEASE_MS)) return true;
  if (renewParticipant(lockDir, me.token, now, RUN_LEASE_MS)) return true;
  const result = tryAcquire({ lockDir, me, now, leaseMs: RUN_LEASE_MS });
  if (result.status === 'acquired') return true;
  return (
    result.status === 'reentrant' &&
    joinAsParticipant(lockDir, me, now, RUN_LEASE_MS)
  );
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
