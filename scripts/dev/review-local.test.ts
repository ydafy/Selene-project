import { afterEach, describe, expect, it as bunIt } from 'bun:test';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { patchIdAt, reviewExcludesAt } from '../ci/coderabbit-gate';
import { main, type CliResult, type Deps } from './review-local';

// source-text: reads only the stamp files main() writes; their JSON is the contract S1 defines.
// Each test builds a throwaway repository (a base commit as origin/main, then
// branch commits) and drives main() with a fake CodeRabbit CLI. Git spawns
// take seconds on Windows, past the 5 s default under the full suite (#203).
const GIT_TIMEOUT_MS = 30_000;
const it = (name: string, fn: () => void | Promise<void>) =>
  bunIt(name, fn, GIT_TIMEOUT_MS);

// Hooks export GIT_DIR and friends, and `bun test` runs inside the pre-push
// hook (#775): git here must use the throwaway repository.
const ENV: Record<string, string> = {};
for (const [key, value] of Object.entries(process.env))
  if (value !== undefined && !key.startsWith('GIT_')) ENV[key] = value;

const ZERO = '0000000000000000000000000000000000000000';
const STALE_BASE =
  'The paths come from a comparison with origin/main; if it is behind, run `git fetch origin main` and push again.';
const CLI_ARGS = ['review', '--agent', '--committed', '--base', 'origin/main'];
const BYPASS = [
  'If `coderabbit doctor` fails or the CLI quota is spent, push with:',
  '  CODERABBIT_CLI_SKIP="<reason>" git push ...',
];

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true });
});

function git(cwd: string, ...args: string[]) {
  const run = Bun.spawnSync(
    [
      'git',
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.com',
      '-c',
      'commit.gpgsign=false',
      '-c',
      'core.autocrlf=false',
      '-c',
      `core.hooksPath=${join(cwd, '.no-hooks')}`,
      ...args,
    ],
    { cwd, env: ENV, stdout: 'pipe', stderr: 'pipe' },
  );
  if (run.exitCode !== 0)
    throw new Error(`git ${args.join(' ')}: ${run.stderr.toString()}`);
  return run.stdout.toString().trim();
}

function commit(cwd: string, files: Record<string, string>) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(cwd, path)), { recursive: true });
    writeFileSync(join(cwd, path), text);
  }
  git(cwd, 'add', '-A');
  git(cwd, 'commit', '-q', '-m', Object.keys(files).join(' '));
  return git(cwd, 'rev-parse', 'HEAD');
}

// A repository whose origin/main is one base commit; the branch `feature`
// starts there.
function repo(): string {
  const root = mkdtempSync(join(tmpdir(), 'review-local-'));
  roots.push(root);
  git(root, 'init', '-q', '-b', 'main');
  const base = commit(root, { 'README.md': 'base\n' });
  git(root, 'update-ref', 'refs/remotes/origin/main', base);
  git(root, 'checkout', '-q', '-b', 'feature');
  return root;
}

function fingerprint(cwd: string) {
  const head = git(cwd, 'rev-parse', 'HEAD');
  return patchIdAt(
    cwd,
    'origin/main',
    head,
    reviewExcludesAt(cwd, 'origin/main'),
  );
}

function stampDir(cwd: string) {
  return join(cwd, '.git', 'coderabbit-cli');
}

function stamps(cwd: string): string[] {
  const dir = stampDir(cwd);
  return existsSync(dir) ? readdirSync(dir) : [];
}

const NOW = new Date('2026-12-01T10:00:00.000Z');

function jsonLines(...events: object[]) {
  return [
    'Tip: run coderabbit doctor',
    ...events.map((event) => JSON.stringify(event)),
  ].join('\n');
}

const CONTEXT = { type: 'review_context', base: 'origin/main' };
const HEARTBEAT = { type: 'heartbeat' };
const COMPLETE = (findings: number) => ({
  type: 'complete',
  status: 'review_completed',
  findings,
});

function run(
  cwd: string,
  argv: string[],
  opts: {
    cli?: (args: string[], cwd: string) => CliResult;
    stdin?: string;
    env?: Record<string, string | undefined>;
  } = {},
) {
  const out: string[] = [];
  const err: string[] = [];
  const calls: { args: string[]; cwd: string }[] = [];
  const deps: Deps = {
    cwd,
    runCli: (args, at) => {
      calls.push({ args, cwd: at });
      if (!opts.cli) throw new Error('unexpected CLI call');
      return opts.cli(args, at);
    },
    stdin: () => opts.stdin ?? '',
    env: opts.env ?? {},
    out: (line) => out.push(line),
    err: (line) => err.push(line),
    now: () => NOW,
  };
  const code = main(argv, deps);
  return { code, out, err, calls };
}

const completeCli = (): CliResult => ({
  exitCode: 0,
  stdout: jsonLines(CONTEXT, HEARTBEAT, COMPLETE(0)),
  stderr: '',
});

describe('review:local (S1-S4)', () => {
  it('S1: a complete run writes a stamp for the fingerprint in the common git dir', () => {
    const cwd = repo();
    const head = commit(cwd, { 'notes/readme.txt': 'one\n' });
    const fp = fingerprint(cwd);

    const result = run(cwd, [], { cli: completeCli });

    expect(result.code).toBe(0);
    expect(result.calls).toEqual([{ args: CLI_ARGS, cwd }]);
    expect(result.err).toEqual([]);
    expect(result.out).toEqual([
      `review-local: running coderabbit ${CLI_ARGS.join(' ')} on ${head} (${fp})`,
      'review-local: 0 findings',
      `review-local: stamp written for ${fp}`,
    ]);
    expect(stamps(cwd)).toEqual([`${fp}.json`]);
    expect(
      JSON.parse(readFileSync(join(stampDir(cwd), `${fp}.json`), 'utf8')),
    ).toEqual({
      fingerprint: fp,
      findings: 0,
      reviewedAt: NOW.toISOString(),
      head,
    });

    // A merge of main keeps the fingerprint: the stamp still counts.
    git(cwd, 'checkout', '-q', 'main');
    const newMain = commit(cwd, { 'other.txt': 'main moved\n' });
    git(cwd, 'update-ref', 'refs/remotes/origin/main', newMain);
    git(cwd, 'checkout', '-q', 'feature');
    git(cwd, 'merge', '-q', '--no-edit', 'main');
    const merged = git(cwd, 'rev-parse', 'HEAD');
    expect(fingerprint(cwd)).toBe(fp);
    const again = run(cwd, []);
    expect(again.code).toBe(0);
    expect(again.calls).toEqual([]);
    expect(again.out).toEqual([
      `review-local: the diff of ${merged} (${fp}) already has a CodeRabbit CLI review`,
    ]);
  });

  it('S2: uncommitted tracked changes refuse without calling the CLI', () => {
    const cwd = repo();
    commit(cwd, { 'notes/readme.txt': 'one\n' });
    writeFileSync(join(cwd, 'notes/readme.txt'), 'edited\n');

    const result = run(cwd, [], { cli: completeCli });

    expect(result.code).toBe(1);
    expect(result.calls).toEqual([]);
    expect(result.out).toEqual([]);
    expect(result.err).toEqual([
      'review-local: tracked files have uncommitted changes; commit them first, because the CodeRabbit CLI also reviews the working copy and the stamp must match the committed diff',
    ]);
    expect(stamps(cwd)).toEqual([]);
  });

  it('S2: an empty diff has nothing to review', () => {
    const cwd = repo();

    const result = run(cwd, [], { cli: completeCli });

    expect(result.code).toBe(0);
    expect(result.calls).toEqual([]);
    expect(result.err).toEqual([]);
    expect(result.out).toEqual([
      'review-local: no changes against origin/main: nothing to review',
    ]);
    expect(stamps(cwd)).toEqual([]);
  });

  it('S2: an existing stamp skips the CLI', () => {
    const cwd = repo();
    const head = commit(cwd, { 'notes/readme.txt': 'one\n' });
    const fp = fingerprint(cwd);
    mkdirSync(stampDir(cwd), { recursive: true });
    writeFileSync(join(stampDir(cwd), `${fp}.json`), '{}');

    const result = run(cwd, [], { cli: completeCli });

    expect(result.code).toBe(0);
    expect(result.calls).toEqual([]);
    expect(result.err).toEqual([]);
    expect(result.out).toEqual([
      `review-local: the diff of ${head} (${fp}) already has a CodeRabbit CLI review`,
    ]);
    expect(stamps(cwd)).toEqual([`${fp}.json`]);
  });

  it('S2: a fingerprint that changed while the CLI ran writes no stamp', () => {
    const cwd = repo();
    const head = commit(cwd, { 'notes/readme.txt': 'one\n' });
    const fp = fingerprint(cwd);
    let after = '';

    const result = run(cwd, [], {
      cli: () => {
        after = commit(cwd, { 'notes/readme.txt': 'two\n' });
        return completeCli();
      },
    });

    expect(result.code).toBe(1);
    expect(result.calls).toHaveLength(1);
    expect(result.out).toEqual([
      `review-local: running coderabbit ${CLI_ARGS.join(' ')} on ${head} (${fp})`,
      'review-local: 0 findings',
    ]);
    expect(result.err).toEqual([
      `review-local: HEAD changed while the CLI ran (${head} -> ${after}); no stamp written, run it again`,
    ]);
    expect(stamps(cwd)).toEqual([]);
  });

  it('S3: an error event writes no stamp and prints the CLI message', () => {
    const cwd = repo();
    const head = commit(cwd, { 'notes/readme.txt': 'one\n' });
    const fp = fingerprint(cwd);

    const result = run(cwd, [], {
      cli: () => ({
        exitCode: 0,
        stdout: jsonLines(CONTEXT, {
          type: 'error',
          errorType: 'rate_limit',
          message: 'Rate limit exceeded, try again in 10 minutes',
          recoverable: false,
        }),
        stderr: '',
      }),
    });

    expect(result.code).toBe(1);
    expect(result.calls).toHaveLength(1);
    expect(result.out).toEqual([
      `review-local: running coderabbit ${CLI_ARGS.join(' ')} on ${head} (${fp})`,
    ]);
    expect(result.err).toEqual([
      'coderabbit: Rate limit exceeded, try again in 10 minutes',
      'review-local: the CodeRabbit CLI review did not complete; no stamp written',
    ]);
    expect(stamps(cwd)).toEqual([]);
  });

  it('S3: a non-zero exit writes no stamp even after a complete line', () => {
    const cwd = repo();
    const head = commit(cwd, { 'notes/readme.txt': 'one\n' });
    const fp = fingerprint(cwd);

    const result = run(cwd, [], {
      cli: () => ({
        exitCode: 2,
        stdout: jsonLines(COMPLETE(0)),
        stderr: 'connection lost\n',
      }),
    });

    expect(result.code).toBe(1);
    expect(result.calls).toHaveLength(1);
    expect(result.out).toEqual([
      `review-local: running coderabbit ${CLI_ARGS.join(' ')} on ${head} (${fp})`,
    ]);
    expect(result.err).toEqual([
      'coderabbit: connection lost',
      'review-local: coderabbit exited with code 2',
      'review-local: the CodeRabbit CLI review did not complete; no stamp written',
    ]);
    expect(stamps(cwd)).toEqual([]);
  });

  it('S3: a run without a complete line writes no stamp', () => {
    const cwd = repo();
    const head = commit(cwd, { 'notes/readme.txt': 'one\n' });
    const fp = fingerprint(cwd);

    const result = run(cwd, [], {
      cli: () => ({
        exitCode: 0,
        stdout: jsonLines(CONTEXT, HEARTBEAT),
        stderr: '',
      }),
    });

    expect(result.code).toBe(1);
    expect(result.calls).toHaveLength(1);
    expect(result.out).toEqual([
      `review-local: running coderabbit ${CLI_ARGS.join(' ')} on ${head} (${fp})`,
    ]);
    expect(result.err).toEqual([
      'review-local: the CodeRabbit CLI review did not complete; no stamp written',
    ]);
    expect(stamps(cwd)).toEqual([]);
  });

  it('S3: a complete line whose status is not review_completed writes no stamp', () => {
    const cwd = repo();
    const head = commit(cwd, { 'notes/readme.txt': 'one\n' });
    const fp = fingerprint(cwd);

    const result = run(cwd, [], {
      cli: () => ({
        exitCode: 0,
        stdout: jsonLines(CONTEXT, {
          type: 'complete',
          status: 'review_skipped',
          findings: 0,
        }),
        stderr: '',
      }),
    });

    expect(result.code).toBe(1);
    expect(result.out).toEqual([
      `review-local: running coderabbit ${CLI_ARGS.join(' ')} on ${head} (${fp})`,
    ]);
    expect(result.err).toEqual([
      'review-local: the CodeRabbit CLI ended with status "review_skipped", not "review_completed"; no stamp written',
    ]);
    expect(stamps(cwd)).toEqual([]);
  });

  it('S3: a missing coderabbit binary names the bypass', () => {
    const cwd = repo();
    const head = commit(cwd, { 'notes/readme.txt': 'one\n' });
    const fp = fingerprint(cwd);

    const result = run(cwd, [], {
      cli: () => {
        throw new Error('Executable not found in $PATH: "coderabbit"');
      },
    });

    expect(result.code).toBe(1);
    expect(result.calls).toHaveLength(1);
    expect(result.out).toEqual([
      `review-local: running coderabbit ${CLI_ARGS.join(' ')} on ${head} (${fp})`,
    ]);
    expect(result.err).toEqual([
      'review-local: coderabbit could not start (Executable not found in $PATH: "coderabbit")',
      ...BYPASS,
    ]);
    expect(stamps(cwd)).toEqual([]);
  });

  it('S4: findings are printed with the count, and the stamp is still written', () => {
    const cwd = repo();
    const head = commit(cwd, { 'notes/readme.txt': 'one\n' });
    const fp = fingerprint(cwd);

    const result = run(cwd, [], {
      cli: () => ({
        exitCode: 0,
        stdout: jsonLines(
          CONTEXT,
          {
            type: 'finding',
            severity: 'minor',
            title: 'Typo in heading',
            fileName: 'notes/readme.txt',
            startLine: 1,
            endLine: 2,
          },
          HEARTBEAT,
          {
            type: 'finding',
            severity: 'major',
            title: 'Missing check',
            fileName: 'notes/readme.txt',
            startLine: 3,
            endLine: 3,
          },
          COMPLETE(2),
        ),
        stderr: '',
      }),
    });

    expect(result.code).toBe(0);
    expect(result.calls).toHaveLength(1);
    expect(result.err).toEqual([]);
    expect(result.out).toEqual([
      `review-local: running coderabbit ${CLI_ARGS.join(' ')} on ${head} (${fp})`,
      '[minor] notes/readme.txt:1-2 Typo in heading',
      '[major] notes/readme.txt:3 Missing check',
      'review-local: 2 findings',
      `review-local: stamp written for ${fp}`,
    ]);
    expect(stamps(cwd)).toEqual([`${fp}.json`]);
    expect(
      JSON.parse(readFileSync(join(stampDir(cwd), `${fp}.json`), 'utf8'))
        .findings,
    ).toBe(2);
  });
});

describe('review-local --pre-push (S5)', () => {
  const pushLine = (sha: string, remote = 'refs/heads/feature') =>
    `refs/heads/feature ${sha} ${remote} ${ZERO}\n`;

  it('S5: a branch without critical paths passes', () => {
    const cwd = repo();
    const head = commit(cwd, { 'notes/readme.txt': 'one\n' });

    const result = run(cwd, ['--pre-push'], { stdin: pushLine(head) });

    expect(result.code).toBe(0);
    expect(result.calls).toEqual([]);
    expect(result.err).toEqual([]);
    expect(result.out).toEqual([
      'review-local: feature: no critical path changed',
    ]);
    expect(stamps(cwd)).toEqual([]);
  });

  it('S5: a critical branch without a stamp is refused with both ways out', () => {
    const cwd = repo();
    const head = commit(cwd, {
      'docs/findings.md': 'x\n',
      'notes/readme.txt': 'one\n',
    });
    const fp = fingerprint(cwd);

    const result = run(cwd, ['--pre-push'], { stdin: pushLine(head) });

    expect(result.code).toBe(1);
    expect(result.calls).toEqual([]);
    expect(result.out).toEqual([]);
    expect(result.err).toEqual([
      `review-local: feature changes critical paths without a CodeRabbit CLI review of its diff (${fp}):`,
      '  docs/findings.md',
      'Review it with:',
      '  bun run review:local',
      STALE_BASE,
      ...BYPASS,
    ]);
    expect(stamps(cwd)).toEqual([]);
  });

  it('S5: a refusal lists at most five critical paths', () => {
    const cwd = repo();
    const head = commit(cwd, {
      'supabase/a.sql': 'a\n',
      'supabase/b.sql': 'b\n',
      'supabase/c.sql': 'c\n',
      'supabase/d.sql': 'd\n',
      'supabase/e.sql': 'e\n',
      'supabase/f.sql': 'f\n',
      'supabase/g.sql': 'g\n',
    });
    const fp = fingerprint(cwd);

    const result = run(cwd, ['--pre-push'], { stdin: pushLine(head) });

    expect(result.code).toBe(1);
    expect(result.calls).toEqual([]);
    expect(result.out).toEqual([]);
    expect(result.err).toEqual([
      `review-local: feature changes critical paths without a CodeRabbit CLI review of its diff (${fp}):`,
      '  supabase/a.sql',
      '  supabase/b.sql',
      '  supabase/c.sql',
      '  supabase/d.sql',
      '  supabase/e.sql',
      '  and 2 more',
      'Review it with:',
      '  bun run review:local',
      STALE_BASE,
      ...BYPASS,
    ]);
    expect(stamps(cwd)).toEqual([]);
  });

  it('S5: CRLF stdin and one unstamped critical ref among several still refuse', () => {
    const cwd = repo();
    const head = commit(cwd, { 'supabase/x.sql': 'select 1;\n' });
    const base = git(cwd, 'rev-parse', 'origin/main');

    const result = run(cwd, ['--pre-push'], {
      stdin:
        `refs/heads/other ${base} refs/heads/other ${ZERO}\r\n` +
        pushLine(head).replace('\n', '\r\n'),
    });

    expect(result.code).toBe(1);
    expect(result.err[0]).toStartWith(
      'review-local: feature changes critical paths',
    );
  });

  it('S1/S5: merging a newer main that edits the same critical file keeps the stamp valid', () => {
    const cwd = repo();
    commit(cwd, { 'supabase/x.sql': 'a\nb\nc\n' });
    git(cwd, 'checkout', '-q', 'main');
    git(cwd, 'merge', '-q', '--ff-only', 'feature');
    git(cwd, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
    commit(cwd, { 'supabase/x.sql': 'a\nb\nc\nd\n' });
    git(cwd, 'checkout', '-q', 'feature');
    commit(cwd, { 'supabase/x.sql': 'a\nB\nc\n' });
    expect(run(cwd, [], { cli: completeCli }).code).toBe(0);
    git(cwd, 'update-ref', 'refs/remotes/origin/main', 'main');
    git(cwd, 'merge', '-q', '--no-edit', 'main');
    const merged = git(cwd, 'rev-parse', 'HEAD');

    const result = run(cwd, ['--pre-push'], { stdin: pushLine(merged) });

    expect(result.code).toBe(0);
    expect(result.out[0]).toStartWith(
      'review-local: feature: CodeRabbit CLI reviewed this diff',
    );
  });

  it('S5: a critical branch with a stamp for the pushed commit passes', () => {
    const cwd = repo();
    const head = commit(cwd, { 'supabase/x.sql': 'select 1;\n' });
    const fp = fingerprint(cwd);
    expect(run(cwd, [], { cli: completeCli }).code).toBe(0);

    const result = run(cwd, ['--pre-push'], { stdin: pushLine(head) });

    expect(result.code).toBe(0);
    expect(result.calls).toEqual([]);
    expect(result.err).toEqual([]);
    expect(result.out).toEqual([
      `review-local: feature: CodeRabbit CLI reviewed this diff (${fp})`,
    ]);
    expect(stamps(cwd)).toEqual([`${fp}.json`]);
  });

  it('S5: deletions and pushes to main are skipped', () => {
    const cwd = repo();
    const head = commit(cwd, { 'supabase/x.sql': 'select 1;\n' });

    const result = run(cwd, ['--pre-push'], {
      stdin:
        `(delete) ${ZERO} refs/heads/old ${head}\n` +
        pushLine(head, 'refs/heads/main'),
    });

    expect(result.code).toBe(0);
    expect(result.calls).toEqual([]);
    expect(result.out).toEqual([]);
    expect(result.err).toEqual([]);
    expect(stamps(cwd)).toEqual([]);
  });

  it('S5: CODERABBIT_CLI_SKIP with a reason prints it and passes; a blank one does not', () => {
    const cwd = repo();
    const head = commit(cwd, { 'supabase/x.sql': 'select 1;\n' });
    const fp = fingerprint(cwd);

    const skipped = run(cwd, ['--pre-push'], {
      stdin: pushLine(head),
      env: { CODERABBIT_CLI_SKIP: 'CLI quota spent' },
    });
    expect(skipped.code).toBe(0);
    expect(skipped.calls).toEqual([]);
    expect(skipped.err).toEqual([]);
    expect(skipped.out).toEqual([
      'review-local: CODERABBIT_CLI_SKIP: CLI quota spent; CodeRabbit CLI check skipped',
    ]);

    const blank = run(cwd, ['--pre-push'], {
      stdin: pushLine(head),
      env: { CODERABBIT_CLI_SKIP: '  ' },
    });
    expect(blank.code).toBe(1);
    expect(blank.calls).toEqual([]);
    expect(blank.out).toEqual([]);
    expect(blank.err[0]).toBe(
      `review-local: feature changes critical paths without a CodeRabbit CLI review of its diff (${fp}):`,
    );
    expect(stamps(cwd)).toEqual([]);
  });

  it('S5: a git failure exits 1 with the error and the bypass', () => {
    const cwd = repo();
    const head = commit(cwd, { 'supabase/x.sql': 'select 1;\n' });
    git(cwd, 'update-ref', '-d', 'refs/remotes/origin/main');

    const result = run(cwd, ['--pre-push'], { stdin: pushLine(head) });

    expect(result.code).toBe(1);
    expect(result.calls).toEqual([]);
    expect(result.out).toEqual([]);
    expect(result.err).toHaveLength(1 + BYPASS.length);
    expect(result.err[0]).toStartWith('review-local: git merge-base failed: ');
    expect(result.err.slice(1)).toEqual(BYPASS);
    expect(stamps(cwd)).toEqual([]);
  });
});
