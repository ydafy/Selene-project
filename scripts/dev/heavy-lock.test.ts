import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from 'bun:test';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { scratchGit, scratchGitEnv } from './git-env';
import {
  type Holder,
  joinAsParticipant,
  releaseByToken,
  renewLease,
  renewParticipant,
  shutdownChild,
  tryAcquire,
} from './heavy-lock';

// source-text: owner.json is the lock record other worktrees read, not source code.
const SCRIPT = join(import.meta.dir, 'heavy-lock.ts');
// Each CLI case spawns bun and git: seconds on a loaded Windows machine.
const SPAWN_TIMEOUT_MS = 30_000;
const LEASE_MS = 120_000;
const NOW = new Date('2026-12-04T12:00:00.000Z');
const FOREIGN = 'C:/elsewhere/other-worktree';

const roots: string[] = [];
afterAll(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true });
});

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  roots.push(dir);
  return dir;
}

function holder(worktree: string, overrides: Partial<Holder> = {}): Holder {
  return {
    token: `token-${worktree}`,
    label: 'e2e',
    worktree,
    branch: 'feat/x',
    pid: 4242,
    startedAt: NOW.toISOString(),
    expiresAt: new Date(NOW.getTime() + LEASE_MS).toISOString(),
    ...overrides,
  };
}

function writeOwner(lockDir: string, record: Holder): string {
  mkdirSync(lockDir);
  const text = `${JSON.stringify(record)}\n`;
  writeFileSync(join(lockDir, 'owner.json'), text);
  return text;
}

const ownerText = (lockDir: string) =>
  readFileSync(join(lockDir, 'owner.json'), 'utf8');

describe('tryAcquire', () => {
  let lockDir = '';
  beforeEach(() => {
    lockDir = join(tempDir('heavy-unit-'), 'heavy-run.lock');
  });
  const me = holder('C:/dev/mine', { token: 'mine' });
  const acquire = (now = NOW) =>
    tryAcquire({ lockDir, me, now, leaseMs: LEASE_MS });

  it('takes a free lock and records the holder', () => {
    const result = acquire();
    expect(result.status).toBe('acquired');
    const saved = JSON.parse(ownerText(lockDir)) as Holder;
    expect(saved.token).toBe('mine');
    expect(saved.worktree).toBe('C:/dev/mine');
    expect(saved.expiresAt).toBe(
      new Date(NOW.getTime() + LEASE_MS).toISOString(),
    );
  });

  it('is blocked by a live holder from another worktree', () => {
    const before = writeOwner(lockDir, holder(FOREIGN));
    const result = acquire();
    expect(result.status).toBe('held');
    expect(result.holder?.worktree).toBe(FOREIGN);
    expect(ownerText(lockDir)).toBe(before);
  });

  it('is reentrant for a holder from the same worktree', () => {
    const before = writeOwner(
      lockDir,
      holder('C:/dev/mine', { token: 'other' }),
    );
    const result = acquire();
    expect(result.status).toBe('reentrant');
    expect(ownerText(lockDir)).toBe(before);
  });

  it('takes over a holder whose lease expired', () => {
    writeOwner(
      lockDir,
      holder(FOREIGN, { expiresAt: new Date(NOW.getTime() - 1).toISOString() }),
    );
    expect(acquire().status).toBe('acquired');
    expect((JSON.parse(ownerText(lockDir)) as Holder).token).toBe('mine');
  });

  // Only a missing record (ENOENT) counts as absent; a record that cannot be
  // read must not let another worktree clear a live lock.
  it('refuses to clear a lock whose owner.json cannot be read', () => {
    mkdirSync(join(lockDir, 'owner.json'), { recursive: true });
    const mtime = statSync(lockDir).mtimeMs;
    expect(() => acquire(new Date(mtime + 31_000))).toThrow();
    expect(statSync(join(lockDir, 'owner.json')).isDirectory()).toBe(true);
  });

  it('waits out the grace for a lock dir without owner.json, then takes it', () => {
    mkdirSync(lockDir);
    const mtime = statSync(lockDir).mtimeMs;
    const inGrace = acquire(new Date(mtime + 10_000));
    expect(inGrace.status).toBe('held');
    expect(inGrace.holder).toBeUndefined();
    expect(existsSync(join(lockDir, 'owner.json'))).toBe(false);
    expect(acquire(new Date(mtime + 31_000)).status).toBe('acquired');
    expect((JSON.parse(ownerText(lockDir)) as Holder).token).toBe('mine');
  });
});

describe('renewLease and releaseByToken', () => {
  let lockDir = '';
  beforeEach(() => {
    lockDir = join(tempDir('heavy-unit-'), 'heavy-run.lock');
  });

  it('renews only its own token', () => {
    writeOwner(lockDir, holder(FOREIGN, { token: 'theirs' }));
    const before = ownerText(lockDir);
    const later = new Date(NOW.getTime() + 20_000);
    expect(renewLease(lockDir, 'mine', later, LEASE_MS)).toBe(false);
    expect(ownerText(lockDir)).toBe(before);
    expect(renewLease(lockDir, 'theirs', later, LEASE_MS)).toBe(true);
    expect((JSON.parse(ownerText(lockDir)) as Holder).expiresAt).toBe(
      new Date(later.getTime() + LEASE_MS).toISOString(),
    );
  });

  it('releases only its own lock', () => {
    const before = writeOwner(lockDir, holder(FOREIGN, { token: 'theirs' }));
    expect(releaseByToken(lockDir, 'mine')).toBe(false);
    expect(ownerText(lockDir)).toBe(before);
    expect(releaseByToken(lockDir, 'theirs')).toBe(true);
    expect(existsSync(lockDir)).toBe(false);
  });
});

// A run admitted because its worktree already holds the lock (S3) stays
// protected until it ends, even when the outer holder releases first.
describe('participants', () => {
  let lockDir = '';
  beforeEach(() => {
    lockDir = join(tempDir('heavy-unit-'), 'heavy-run.lock');
  });
  const MINE = 'C:/dev/mine';
  const outer = holder(MINE, { token: 'outer', label: 'review-start' });
  const inner = holder(MINE, { token: 'inner', label: 'inner', pid: 77 });
  const participantFiles = () =>
    readdirSync(lockDir).filter((name) => name.startsWith('participant-'));

  it('hands the lock to a live participant when the owner releases', () => {
    writeOwner(lockDir, outer);
    expect(joinAsParticipant(lockDir, inner, NOW, LEASE_MS)).toBe(true);
    expect(participantFiles()).toEqual(['participant-inner.json']);
    expect(releaseByToken(lockDir, 'outer', NOW)).toBe(true);
    expect(existsSync(lockDir)).toBe(true);
    const saved = JSON.parse(ownerText(lockDir)) as Holder;
    expect(saved.token).toBe('inner');
    expect(saved.label).toBe('inner');
    expect(saved.pid).toBe(77);
    expect(saved.expiresAt).toBe(
      new Date(NOW.getTime() + LEASE_MS).toISOString(),
    );
    expect(participantFiles()).toEqual([]);
    // The new owner releases like any holder.
    expect(releaseByToken(lockDir, 'inner', NOW)).toBe(true);
    expect(existsSync(lockDir)).toBe(false);
  });

  it('removes the lock when the only participant expired', () => {
    writeOwner(lockDir, outer);
    writeFileSync(
      join(lockDir, 'participant-inner.json'),
      JSON.stringify({
        ...inner,
        expiresAt: new Date(NOW.getTime() - 1).toISOString(),
      }),
    );
    expect(releaseByToken(lockDir, 'outer', NOW)).toBe(true);
    expect(existsSync(lockDir)).toBe(false);
  });

  it('participant renewal extends a same-worktree holder lease', () => {
    writeOwner(lockDir, {
      ...outer,
      expiresAt: new Date(NOW.getTime() + 10_000).toISOString(),
    });
    expect(joinAsParticipant(lockDir, inner, NOW, LEASE_MS)).toBe(true);
    expect((JSON.parse(ownerText(lockDir)) as Holder).expiresAt).toBe(
      new Date(NOW.getTime() + LEASE_MS).toISOString(),
    );
    const later = new Date(NOW.getTime() + 60_000);
    expect(renewParticipant(lockDir, 'inner', later, LEASE_MS)).toBe(true);
    const saved = JSON.parse(ownerText(lockDir)) as Holder;
    expect(saved.token).toBe('outer');
    expect(saved.expiresAt).toBe(
      new Date(later.getTime() + LEASE_MS).toISOString(),
    );
    const record = JSON.parse(
      readFileSync(join(lockDir, 'participant-inner.json'), 'utf8'),
    ) as Holder;
    expect(record.expiresAt).toBe(
      new Date(later.getTime() + LEASE_MS).toISOString(),
    );
    expect(renewParticipant(lockDir, 'nobody', later, LEASE_MS)).toBe(false);
  });

  it('participant renewal never extends a holder from another worktree', () => {
    const before = writeOwner(lockDir, holder(FOREIGN, { token: 'theirs' }));
    writeFileSync(
      join(lockDir, 'participant-inner.json'),
      JSON.stringify(inner),
    );
    const later = new Date(NOW.getTime() + 60_000);
    expect(renewParticipant(lockDir, 'inner', later, LEASE_MS)).toBe(true);
    expect(ownerText(lockDir)).toBe(before);
  });

  it('cannot join a lock that is gone', () => {
    expect(joinAsParticipant(lockDir, inner, NOW, LEASE_MS)).toBe(false);
    expect(existsSync(lockDir)).toBe(false);
  });
});

// Fix for SIGINT and SIGTERM: the lock is released only after the command ended.
describe('shutdownChild', () => {
  function fakeChild(events: string[], exitsOn: string[]) {
    let exit: (code: number) => void = () => {};
    const exited = new Promise<number>((resolve) => (exit = resolve));
    return {
      exited,
      kill(signal?: string) {
        events.push(`kill ${signal}`);
        if (signal && exitsOn.includes(signal))
          setTimeout(() => {
            events.push('exited');
            exit(130);
          }, 50);
      },
    };
  }

  it('forwards the signal, waits for the command, then releases', async () => {
    const events: string[] = [];
    await shutdownChild({
      child: fakeChild(events, ['SIGINT']),
      signal: 'SIGINT',
      graceMs: 5_000,
      release: () => events.push('release'),
    });
    expect(events).toEqual(['kill SIGINT', 'exited', 'release']);
  });

  it('kills a command that ignores the signal after the grace period', async () => {
    const events: string[] = [];
    await shutdownChild({
      child: fakeChild(events, ['SIGKILL']),
      signal: 'SIGTERM',
      graceMs: 50,
      release: () => events.push('release'),
    });
    expect(events).toEqual([
      'kill SIGTERM',
      'kill SIGKILL',
      'exited',
      'release',
    ]);
  });
});

describe('heavy CLI', () => {
  let repo = '';
  let lockDir = '';
  let child = '';

  beforeAll(() => {
    repo = tempDir('heavy-cli-');
    scratchGit(repo, ['init', '-q']);
    writeFileSync(join(repo, 'a.txt'), 'a');
    scratchGit(repo, ['add', 'a.txt']);
    scratchGit(repo, ['commit', '-q', '-m', 'a']);
    lockDir = join(repo, '.git', 'heavy-run.lock');
    // Prints the label it sees in the lock (or "no lock") and exits with argv[3].
    child = join(tempDir('heavy-child-'), 'child.ts');
    writeFileSync(
      child,
      [
        "import { existsSync, readFileSync } from 'node:fs';",
        'const owner = process.argv[2];',
        "console.log(existsSync(owner) ? `child saw ${JSON.parse(readFileSync(owner, 'utf8')).label}` : 'child saw no lock');",
        'process.exit(Number(process.argv[3]));',
      ].join('\n'),
    );
  });
  beforeEach(() => rmSync(lockDir, { recursive: true, force: true }));

  function heavy(args: string[], extra: Record<string, string> = {}) {
    const run = Bun.spawnSync(['bun', SCRIPT, ...args], {
      cwd: repo,
      // A HEAVY_LOCK_SKIP of the pushing shell must not reach these runs.
      env: scratchGitEnv({ HEAVY_LOCK_SKIP: '', ...extra }),
      stdin: 'ignore',
      stdout: 'pipe',
      stderr: 'pipe',
    });
    return {
      code: run.exitCode,
      stdout: run.stdout.toString(),
      stderr: run.stderr.toString(),
    };
  }
  const childCmd = (code: number) => [
    'bun',
    child,
    join(lockDir, 'owner.json'),
    String(code),
  ];
  const foreign = () =>
    holder(FOREIGN, {
      label: 'review-start',
      expiresAt: new Date(Date.now() + 600_000).toISOString(),
    });

  it(
    'status prints free, then the holder',
    () => {
      const free = heavy(['status']);
      expect(free.code).toBe(0);
      expect(free.stdout).toBe('[heavy] free\n');
      writeOwner(lockDir, foreign());
      const held = heavy(['status']);
      expect(held.code).toBe(0);
      expect(held.stdout).toContain('[heavy] held by review-start');
      expect(held.stdout).toContain(FOREIGN);
      expect(held.stdout).toContain('feat/x');
    },
    SPAWN_TIMEOUT_MS,
  );

  it(
    'run holds the lock while the command runs, propagates its exit code, and frees it',
    () => {
      const ok = heavy(['run', 'unit', '--', ...childCmd(0)]);
      expect(ok.code).toBe(0);
      expect(ok.stdout).toContain('child saw unit');
      expect(ok.stdout).toContain('[heavy] lock taken: unit');
      expect(existsSync(lockDir)).toBe(false);

      const failing = heavy(['run', 'unit2', ...childCmd(3)]);
      expect(failing.code).toBe(3);
      expect(failing.stdout).toContain('child saw unit2');
      expect(existsSync(lockDir)).toBe(false);
    },
    SPAWN_TIMEOUT_MS,
  );

  it(
    'run --wait 0 refuses against another worktree and does not run the command',
    () => {
      const before = writeOwner(lockDir, foreign());
      const result = heavy(['run', 'e2e', '--wait', '0', ...childCmd(0)]);
      expect(result.code).toBe(1);
      expect(result.stdout).not.toContain('child saw');
      expect(result.stderr).toContain('[heavy] held by review-start');
      expect(result.stderr).toContain('bun run heavy status');
      expect(ownerText(lockDir)).toBe(before);
    },
    SPAWN_TIMEOUT_MS,
  );

  it(
    'take, then release from the same worktree',
    () => {
      const take = heavy(['take', 'review-start', '--ttl', '5']);
      expect(take.code).toBe(0);
      expect(take.stdout).toContain('[heavy] lock taken: review-start');
      const saved = JSON.parse(ownerText(lockDir)) as Holder;
      expect(saved.label).toBe('review-start');
      const lease = Date.parse(saved.expiresAt) - Date.parse(saved.startedAt);
      expect(lease).toBe(5 * 60_000);
      expect(heavy(['status']).stdout).toContain(
        '[heavy] held by review-start',
      );

      const release = heavy(['release']);
      expect(release.code).toBe(0);
      expect(release.stdout).toBe('[heavy] released\n');
      expect(existsSync(lockDir)).toBe(false);

      const again = heavy(['release']);
      expect(again.code).toBe(0);
      expect(again.stdout).toBe('[heavy] the lock was free\n');
    },
    SPAWN_TIMEOUT_MS,
  );

  it(
    'take and release refuse a holder from another worktree',
    () => {
      const before = writeOwner(lockDir, foreign());
      const take = heavy(['take', 'mine']);
      expect(take.code).toBe(1);
      expect(take.stderr).toContain('[heavy] held by review-start');
      const release = heavy(['release']);
      expect(release.code).toBe(1);
      expect(release.stderr).toContain('[heavy] held by review-start');
      expect(release.stderr).toContain(FOREIGN);
      expect(ownerText(lockDir)).toBe(before);
    },
    SPAWN_TIMEOUT_MS,
  );

  it(
    'HEAVY_LOCK_SKIP runs the command without the lock',
    () => {
      const before = writeOwner(lockDir, foreign());
      const result = heavy(['run', 'e2e', '--wait', '0', ...childCmd(0)], {
        HEAVY_LOCK_SKIP: 'stack is mine today',
      });
      expect(result.code).toBe(0);
      expect(result.stdout).toContain(
        '[heavy] HEAVY_LOCK_SKIP: stack is mine today; running without the lock',
      );
      expect(result.stdout).toContain('child saw review-start');
      expect(ownerText(lockDir)).toBe(before);

      const empty = heavy(['run', 'e2e', '--wait', '0', ...childCmd(0)], {
        HEAVY_LOCK_SKIP: '  ',
      });
      expect(empty.code).toBe(1);
      expect(empty.stdout).not.toContain('child saw');
    },
    SPAWN_TIMEOUT_MS,
  );

  it(
    'prints usage and exits 2 on a bad call',
    () => {
      for (const args of [[], ['nope'], ['run'], ['run', 'e2e'], ['take']]) {
        const result = heavy(args);
        expect(result.code).toBe(2);
        expect(result.stderr).toContain('[heavy] usage:');
        expect(result.stdout).toBe('');
      }
      expect(existsSync(lockDir)).toBe(false);
    },
    SPAWN_TIMEOUT_MS,
  );

  // S2-S3: a run from another worktree waits, prints the holder, then runs.
  it('run from another worktree waits for the holder and runs after it ends', async () => {
    const other = join(tempDir('heavy-wt-'), 'w2');
    scratchGit(repo, ['worktree', 'add', '-q', other, '-b', 'w2-wait']);
    const spawn = (cwd: string, args: string[]) =>
      Bun.spawn(['bun', SCRIPT, ...args], {
        cwd,
        env: scratchGitEnv({ HEAVY_LOCK_SKIP: '' }),
        stdin: 'ignore',
        stdout: 'pipe',
        stderr: 'pipe',
      });
    // The first run holds the lock until the second reports that it waits.
    const gate = join(tempDir('heavy-gate-'), 'open');
    const first = spawn(repo, [
      'run',
      'first',
      'bun',
      '-e',
      `const end = Date.now() + 50_000; while (!(await Bun.file(${JSON.stringify(gate)}).exists()) && Date.now() < end) await Bun.sleep(50);`,
    ]);
    while (!existsSync(join(lockDir, 'owner.json'))) await Bun.sleep(50);
    const second = spawn(other, [
      'run',
      'second',
      '--wait',
      '1',
      ...childCmd(0),
    ]);
    let out = '';
    const decoder = new TextDecoder();
    const reader = second.stdout.getReader();
    try {
      while (!out.includes('[heavy] waiting')) {
        const chunk = await reader.read();
        if (chunk.done) break;
        out += decoder.decode(chunk.value, { stream: true });
      }
    } finally {
      writeFileSync(gate, '');
    }
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      out += decoder.decode(chunk.value, { stream: true });
    }
    const [a, b] = await Promise.all([first.exited, second.exited]);
    expect([a, b]).toEqual([0, 0]);
    expect(out).toContain('[heavy] waiting up to 1 min; held by first');
    expect(out).toContain('child saw second');
    expect(existsSync(lockDir)).toBe(false);
  }, 60_000);

  // A reentrant run stays protected after the outer `take` is released.
  it('a reentrant run keeps the lock after the outer take is released', async () => {
    expect(heavy(['take', 'outer']).code).toBe(0);
    const gate = join(tempDir('heavy-gate-'), 'open');
    const inner = Bun.spawn(
      [
        'bun',
        SCRIPT,
        'run',
        'inner',
        'bun',
        '-e',
        `const end = Date.now() + 50_000; while (!(await Bun.file(${JSON.stringify(gate)}).exists()) && Date.now() < end) await Bun.sleep(50);`,
      ],
      {
        cwd: repo,
        env: scratchGitEnv({ HEAVY_LOCK_SKIP: '' }),
        stdin: 'ignore',
        stdout: 'pipe',
        stderr: 'pipe',
      },
    );
    try {
      const end = Date.now() + 30_000;
      while (
        Date.now() < end &&
        !(
          existsSync(lockDir) &&
          readdirSync(lockDir).some((name) => name.startsWith('participant-'))
        )
      )
        await Bun.sleep(50);
      expect(heavy(['status']).stdout).toContain('inner');
      const release = heavy(['release']);
      expect(release.code).toBe(0);
      expect(release.stdout).toContain(
        '[heavy] released; the lock passes to inner',
      );
      expect(existsSync(lockDir)).toBe(true);
      expect((JSON.parse(ownerText(lockDir)) as Holder).label).toBe('inner');
    } finally {
      writeFileSync(gate, '');
    }
    expect(await inner.exited).toBe(0);
    expect(existsSync(lockDir)).toBe(false);
  }, 60_000);

  // S3: the lock is released even when the command cannot start.
  it(
    'run releases the lock when the command cannot start',
    () => {
      const result = heavy(['run', 'nocmd', 'definitely-not-a-command-xyz']);
      expect(result.code).toBe(1);
      expect(result.stderr).toContain('[heavy]');
      expect(existsSync(lockDir)).toBe(false);
    },
    SPAWN_TIMEOUT_MS,
  );
});
