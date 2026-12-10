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
import { scratchGit } from './git-env';
import { main, type CliResult, type Deps } from './review-local';

// source-text: reads only the stamp files main() writes; their JSON is the contract S1 defines.
// Each test builds a throwaway repository (a base commit as origin/main, then
// branch commits) and drives main() with a fake CodeRabbit CLI. Git spawns
// take seconds on Windows, past the 5 s default under the full suite (#203).
const GIT_TIMEOUT_MS = 30_000;
const it = (name: string, fn: () => void | Promise<void>) =>
  bunIt(name, fn, GIT_TIMEOUT_MS);

const ZERO = '0000000000000000000000000000000000000000';
const STALE_BASE =
  'The paths come from a comparison with origin/main; if it is behind, run `git fetch origin main` and push again.';
const CLI_ARGS = ['review', '--agent', '--committed', '--base', 'origin/main'];
const FIRST_ROUND =
  'review-local: full review (round 1): no usable stamp from an earlier commit of this branch';
const BYPASS = [
  'If `coderabbit doctor` fails or the CLI quota is spent, push with:',
  '  CODERABBIT_CLI_SKIP="<reason>" git push ...',
];
// Round 3 and later run no CLI review and name the skip (#962).
const CAP = (round: number) => [
  `review-local: CLI round ${round} of this branch is past the round cap of 2 (docs/worktrees.md, "Merge while other sessions work in parallel", step 1); fix only findings that let something past a control or break the change, then push with:`,
  `  CODERABBIT_CLI_SKIP="CLI round cap: round ${round}: <what the fix changes>" git push`,
];

// An object stamp is filed under its fingerprint, as review:local writes
// it; pass a string to write a file as is.
function writeStamp(cwd: string, name: string, stamp: object | string) {
  mkdirSync(stampDir(cwd), { recursive: true });
  writeFileSync(
    join(stampDir(cwd), `${name}.json`),
    typeof stamp === 'string'
      ? stamp
      : JSON.stringify({ fingerprint: name, ...stamp }),
  );
}

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true });
});

function git(cwd: string, ...args: string[]) {
  return scratchGit(cwd, args).trim();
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
      FIRST_ROUND,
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
      mode: 'full',
      round: 1,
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
    writeFileSync(
      join(stampDir(cwd), `${fp}.json`),
      JSON.stringify({ fingerprint: fp }),
    );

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
      FIRST_ROUND,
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
      FIRST_ROUND,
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
      FIRST_ROUND,
      `review-local: running coderabbit ${CLI_ARGS.join(' ')} on ${head} (${fp})`,
    ]);
    expect(result.err).toEqual([
      'coderabbit: connection lost',
      'review-local: coderabbit exited with code 2',
      'review-local: the CodeRabbit CLI review did not complete; no stamp written',
    ]);
    expect(stamps(cwd)).toEqual([]);
  });

  it('#826: a complete line with outcome failed writes no stamp and prints its message, whatever the exit code', () => {
    const cwd = repo();
    const head = commit(cwd, { 'notes/readme.txt': 'one\n' });
    const fp = fingerprint(cwd);
    const failed = {
      ...COMPLETE(1),
      outcome: 'failed',
      message: 'Repository context was unavailable for this review.',
    };

    for (const exitCode of [1, 0]) {
      const result = run(cwd, [], {
        cli: () => ({ exitCode, stdout: jsonLines(failed), stderr: '' }),
      });

      expect(result.code).toBe(1);
      expect(result.out).toEqual([
        FIRST_ROUND,
        `review-local: running coderabbit ${CLI_ARGS.join(' ')} on ${head} (${fp})`,
      ]);
      expect(result.err).toEqual([
        'coderabbit: Repository context was unavailable for this review.',
        ...(exitCode === 0
          ? []
          : [`review-local: coderabbit exited with code ${exitCode}`]),
        'review-local: the CodeRabbit CLI review did not complete; no stamp written',
      ]);
      expect(stamps(cwd)).toEqual([]);
    }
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
      FIRST_ROUND,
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
      FIRST_ROUND,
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
      FIRST_ROUND,
      `review-local: running coderabbit ${CLI_ARGS.join(' ')} on ${head} (${fp})`,
    ]);
    expect(result.err).toEqual([
      'review-local: coderabbit could not start (Executable not found in $PATH: "coderabbit")',
      ...BYPASS,
    ]);
    expect(stamps(cwd)).toEqual([]);
  });

  it('S4: findings are printed with the count, their full text is kept next to the stamp (#834), and the stamp is still written', () => {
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
            comment: '**Typo in heading.**\n\nThe heading says "Readme".',
            fileName: 'notes/readme.txt',
            startLine: 1,
            endLine: 2,
          },
          HEARTBEAT,
          {
            type: 'finding',
            severity: 'major',
            title: 'Missing check',
            // CLI before 0.9.0: the text comes only as fix instructions.
            codegenInstructions: 'Add the check before line 3.',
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
      FIRST_ROUND,
      `review-local: running coderabbit ${CLI_ARGS.join(' ')} on ${head} (${fp})`,
      '[minor] notes/readme.txt:1-2 Typo in heading',
      '[major] notes/readme.txt:3 Missing check',
      'review-local: 2 findings',
      `review-local: full text of the findings: ${join(stampDir(cwd), `${fp}.findings.md`)}`,
      `review-local: stamp written for ${fp}`,
    ]);
    expect(stamps(cwd).sort()).toEqual([`${fp}.findings.md`, `${fp}.json`]);
    expect(readFileSync(join(stampDir(cwd), `${fp}.findings.md`), 'utf8')).toBe(
      [
        `# CodeRabbit CLI findings for ${head} (${fp})`,
        '',
        '## [minor] notes/readme.txt:1-2 Typo in heading',
        '',
        '**Typo in heading.**',
        '',
        'The heading says "Readme".',
        '',
        '## [major] notes/readme.txt:3 Missing check',
        '',
        'Fix instructions from the CLI:',
        '',
        'Add the check before line 3.',
        '',
      ].join('\n'),
    );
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

  it('#962: a critical push refused after two CLI rounds prints the round cap skip instead of another review:local', () => {
    const cwd = repo();
    const first = commit(cwd, { 'supabase/x.sql': 'select 1;\n' });
    writeStamp(cwd, 'second', { head: first, mode: 'full', round: 2 });
    const head = commit(cwd, { 'supabase/x.sql': 'select 2;\n' });
    const fp = fingerprint(cwd);

    const result = run(cwd, ['--pre-push'], { stdin: pushLine(head) });

    expect(result.code).toBe(1);
    expect(result.calls).toEqual([]);
    expect(result.out).toEqual([]);
    expect(result.err).toEqual([
      `review-local: feature changes critical paths without a CodeRabbit CLI review of its diff (${fp}):`,
      '  supabase/x.sql',
      ...CAP(3),
      STALE_BASE,
      ...BYPASS,
    ]);
    expect(stamps(cwd)).toEqual(['second.json']);
  });

  it('#962: a critical push refused after one CLI round still points to review:local', () => {
    const cwd = repo();
    const first = commit(cwd, { 'supabase/x.sql': 'select 1;\n' });
    writeStamp(cwd, 'first', { head: first, mode: 'full', round: 1 });
    const head = commit(cwd, { 'supabase/x.sql': 'select 2;\n' });
    const fp = fingerprint(cwd);

    const result = run(cwd, ['--pre-push'], { stdin: pushLine(head) });

    expect(result.code).toBe(1);
    expect(result.calls).toEqual([]);
    expect(result.out).toEqual([]);
    expect(result.err).toEqual([
      `review-local: feature changes critical paths without a CodeRabbit CLI review of its diff (${fp}):`,
      '  supabase/x.sql',
      'Review it with:',
      '  bun run review:local',
      STALE_BASE,
      ...BYPASS,
    ]);
    expect(stamps(cwd)).toEqual(['first.json']);
  });

  it('S5: deletions and pushes to main are skipped, each with a line (#842)', () => {
    const cwd = repo();
    const head = commit(cwd, { 'supabase/x.sql': 'select 1;\n' });

    const result = run(cwd, ['--pre-push'], {
      stdin:
        `(delete) ${ZERO} refs/heads/old ${head}\n` +
        pushLine(head, 'refs/heads/main'),
    });

    expect(result.code).toBe(0);
    expect(result.calls).toEqual([]);
    expect(result.out).toEqual([
      'review-local: refs/heads/old: deletion, nothing to review',
      'review-local: feature: push to main, not checked here',
    ]);
    expect(result.err).toEqual([]);
    expect(stamps(cwd)).toEqual([]);
  });

  // Git runs pre-push with no ref lines when nothing is new ("Everything
  // up-to-date"). Empty stdin passes only when HEAD is already on its push
  // branch; otherwise the check cannot see what is pushed and refuses (#842).
  function track(cwd: string, at: string, name = 'feature') {
    git(cwd, 'remote', 'add', 'origin', join(cwd, 'no-remote.git'));
    git(cwd, 'update-ref', `refs/remotes/origin/${name}`, at);
    git(cwd, 'branch', '-q', `--set-upstream-to=origin/${name}`);
  }

  it('S5: empty stdin with HEAD on an upstream of another name passes (#842)', () => {
    const cwd = repo();
    const head = commit(cwd, { 'supabase/x.sql': 'select 1;\n' });
    track(cwd, head, 'other');
    git(cwd, 'config', 'push.default', 'simple');

    const result = run(cwd, ['--pre-push'], { stdin: '' });

    expect(result.code).toBe(0);
    expect(result.err).toEqual([]);
    expect(result.out).toEqual([
      'review-local: git sent no refs; HEAD is already on origin/other, so nothing is pushed',
    ]);
  });

  it('S5: empty stdin with HEAD already on its push branch passes with a line (#842)', () => {
    const cwd = repo();
    const head = commit(cwd, { 'supabase/x.sql': 'select 1;\n' });
    track(cwd, head);

    const result = run(cwd, ['--pre-push'], { stdin: '' });

    expect(result.code).toBe(0);
    expect(result.calls).toEqual([]);
    expect(result.err).toEqual([]);
    expect(result.out).toEqual([
      'review-local: git sent no refs; HEAD is already on origin/feature, so nothing is pushed',
    ]);
    expect(stamps(cwd)).toEqual([]);
  });

  const NO_REFS = [
    'review-local: git sent no refs to check, and HEAD is not on its push branch; the CodeRabbit CLI check cannot see what is pushed',
    'Git sends no refs when it would reject every ref (non-fast-forward, an existing tag) or has nothing new to push; `git push --dry-run --no-verify ...` shows its own answer.',
  ];

  it('S5: empty stdin on a branch without a push branch is refused (#842)', () => {
    const cwd = repo();
    commit(cwd, { 'supabase/x.sql': 'select 1;\n' });

    const result = run(cwd, ['--pre-push'], { stdin: '\r\n' });

    expect(result.code).toBe(1);
    expect(result.calls).toEqual([]);
    expect(result.out).toEqual([]);
    expect(result.err).toEqual([...NO_REFS, ...BYPASS]);
    expect(stamps(cwd)).toEqual([]);
  });

  it('S5: empty stdin with HEAD ahead of its push branch is refused (#842)', () => {
    const cwd = repo();
    const first = commit(cwd, { 'supabase/x.sql': 'select 1;\n' });
    track(cwd, first);
    commit(cwd, { 'supabase/y.sql': 'select 2;\n' });

    const result = run(cwd, ['--pre-push'], { stdin: '' });

    expect(result.code).toBe(1);
    expect(result.calls).toEqual([]);
    expect(result.out).toEqual([]);
    expect(result.err).toEqual([...NO_REFS, ...BYPASS]);
    expect(stamps(cwd)).toEqual([]);
  });

  it('S5: empty stdin on a detached HEAD is refused (#842)', () => {
    const cwd = repo();
    const head = commit(cwd, { 'supabase/x.sql': 'select 1;\n' });
    track(cwd, head);
    git(cwd, 'checkout', '-q', '--detach');

    const result = run(cwd, ['--pre-push'], { stdin: '' });

    expect(result.code).toBe(1);
    expect(result.out).toEqual([]);
    expect(result.err).toEqual([...NO_REFS, ...BYPASS]);
  });

  it('S5: a stdin line that is not a ref line counts as no refs (#842)', () => {
    const cwd = repo();
    commit(cwd, { 'supabase/x.sql': 'select 1;\n' });

    const result = run(cwd, ['--pre-push'], { stdin: 'garbage\n' });

    expect(result.code).toBe(1);
    expect(result.out).toEqual([]);
    expect(result.err).toEqual([...NO_REFS, ...BYPASS]);
  });

  it('S5: CODERABBIT_CLI_SKIP passes with empty stdin and HEAD ahead (#842)', () => {
    const cwd = repo();
    const first = commit(cwd, { 'supabase/x.sql': 'select 1;\n' });
    track(cwd, first);
    commit(cwd, { 'supabase/y.sql': 'select 2;\n' });

    const result = run(cwd, ['--pre-push'], {
      stdin: '',
      env: { CODERABBIT_CLI_SKIP: 'quota' },
    });

    expect(result.code).toBe(0);
    expect(result.err).toEqual([]);
    expect(result.out).toEqual([
      'review-local: CODERABBIT_CLI_SKIP: quota; CodeRabbit CLI check skipped',
    ]);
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

describe('review:local incremental rounds (coderabbit-cli-rounds S3-S6)', () => {
  const incrementalArgs = (base: string) => [
    'review',
    '--agent',
    '--committed',
    '--base-commit',
    base,
  ];

  // As a push leaves it: the branch on origin at the stamped commit (#826).
  function pushed(cwd: string, sha: string) {
    git(cwd, 'update-ref', 'refs/remotes/origin/feature', sha);
  }

  function readStamp(cwd: string, fp: string): unknown {
    return JSON.parse(readFileSync(join(stampDir(cwd), `${fp}.json`), 'utf8'));
  }

  it('S3/S5: a stamp for an earlier commit reviews only the commits since its head', () => {
    const cwd = repo();
    const first = commit(cwd, { 'notes/readme.txt': 'one\n' });
    const firstFp = fingerprint(cwd);
    expect(run(cwd, [], { cli: completeCli }).code).toBe(0);
    const head = commit(cwd, { 'notes/readme.txt': 'two\n' });
    const fp = fingerprint(cwd);

    pushed(cwd, first);
    const result = run(cwd, [], { cli: completeCli });

    expect(result.code).toBe(0);
    expect(result.calls).toEqual([{ args: incrementalArgs(first), cwd }]);
    expect(result.err).toEqual([]);
    expect(result.out).toEqual([
      `review-local: incremental review (round 2) of the commits since ${first}`,
      `review-local: running coderabbit ${incrementalArgs(first).join(' ')} on ${head} (${fp})`,
      'review-local: 0 findings',
      `review-local: stamp written for ${fp}`,
    ]);
    expect(stamps(cwd).sort()).toEqual(
      [`${firstFp}.json`, `${fp}.json`].sort(),
    );
    expect(readStamp(cwd, fp)).toEqual({
      fingerprint: fp,
      findings: 0,
      reviewedAt: NOW.toISOString(),
      head,
      mode: 'incremental',
      baseCommit: first,
      round: 2,
    });
  });

  it('#962: round 2 still runs the CLI', () => {
    const cwd = repo();
    const first = commit(cwd, { 'notes/readme.txt': 'one\n' });
    writeStamp(cwd, 'first', { head: first, mode: 'full', round: 1 });
    const head = commit(cwd, { 'notes/readme.txt': 'two\n' });
    const fp = fingerprint(cwd);

    pushed(cwd, first);
    const result = run(cwd, [], { cli: completeCli });

    expect(result.code).toBe(0);
    expect(result.calls).toEqual([{ args: incrementalArgs(first), cwd }]);
    expect(result.err).toEqual([]);
    expect(result.out).toEqual([
      `review-local: incremental review (round 2) of the commits since ${first}`,
      `review-local: running coderabbit ${incrementalArgs(first).join(' ')} on ${head} (${fp})`,
      'review-local: 0 findings',
      `review-local: stamp written for ${fp}`,
    ]);
    expect((readStamp(cwd, fp) as { round: number }).round).toBe(2);
  });

  it('#962: round 3 or later runs no CLI review, with or without --full, and prints the round cap skip', () => {
    const cwd = repo();
    const first = commit(cwd, { 'notes/readme.txt': 'one\n' });
    writeStamp(cwd, 'third', { head: first, mode: 'full', round: 3 });
    commit(cwd, { 'notes/readme.txt': 'two\n' });
    pushed(cwd, first);

    for (const argv of [[], ['--full']]) {
      const result = run(cwd, argv, { cli: completeCli });

      expect(result.code).toBe(1);
      expect(result.calls).toEqual([]);
      expect(result.out).toEqual([]);
      expect(result.err).toEqual(CAP(4));
      expect(stamps(cwd)).toEqual(['third.json']);
    }
  });

  it('S3/S5: with several usable stamps it picks the one with the fewest commits to HEAD, and round 3 is refused by the cap', () => {
    const cwd = repo();
    const zero = commit(cwd, { 'notes/0.txt': '0\n' });
    const a = commit(cwd, { 'notes/a.txt': 'a\n' });
    const b = commit(cwd, { 'notes/b.txt': 'b\n' });
    commit(cwd, { 'notes/c.txt': 'c\n' });
    // The closest stamp sorts between the other two, so neither the first
    // nor the last file read wins by accident.
    writeStamp(cwd, 'a-oldest', { head: zero, mode: 'full', round: 1 });
    writeStamp(cwd, 'z-older', { head: a, mode: 'full', round: 1 });
    writeStamp(cwd, 'm-newest', {
      head: b,
      mode: 'incremental',
      baseCommit: a,
      round: 2,
    });

    pushed(cwd, b);
    const result = run(cwd, [], { cli: completeCli });

    // Only the closest stamp has round 2, so round 3 proves it was picked.
    expect(result.code).toBe(1);
    expect(result.calls).toEqual([]);
    expect(result.out).toEqual([]);
    expect(result.err).toEqual(CAP(3));
    expect(stamps(cwd).sort()).toEqual([
      'a-oldest.json',
      'm-newest.json',
      'z-older.json',
    ]);
  });

  it('#826: a stamp head that is not on origin yet falls back to the full review and keeps the round', () => {
    const cwd = repo();
    const first = commit(cwd, { 'notes/readme.txt': 'one\n' });
    writeStamp(cwd, 'first', { head: first, mode: 'full', round: 1 });
    const head = commit(cwd, { 'notes/readme.txt': 'two\n' });
    const fp = fingerprint(cwd);

    const result = run(cwd, [], { cli: completeCli });

    expect(result.code).toBe(0);
    expect(result.calls).toEqual([{ args: CLI_ARGS, cwd }]);
    expect(result.err).toEqual([]);
    expect(result.out).toEqual([
      `review-local: full review (round 2): ${first} is not on origin yet, and the CLI compares only with a pushed commit`,
      `review-local: running coderabbit ${CLI_ARGS.join(' ')} on ${head} (${fp})`,
      'review-local: 0 findings',
      `review-local: stamp written for ${fp}`,
    ]);
    expect(readStamp(cwd, fp)).toEqual({
      fingerprint: fp,
      findings: 0,
      reviewedAt: NOW.toISOString(),
      head,
      mode: 'full',
      round: 2,
    });
  });

  it('S4: stamps of origin/main, of another branch, or that fail to parse are not usable', () => {
    const cwd = repo();
    const base = git(cwd, 'rev-parse', 'origin/main');
    git(cwd, 'checkout', '-q', '-b', 'other');
    const other = commit(cwd, { 'notes/other.txt': 'other\n' });
    git(cwd, 'checkout', '-q', 'feature');
    const head = commit(cwd, { 'notes/readme.txt': 'one\n' });
    const fp = fingerprint(cwd);
    writeStamp(cwd, 'main', { head: base, mode: 'full', round: 4 });
    writeStamp(cwd, 'other', { head: other, mode: 'full', round: 4 });
    writeStamp(cwd, 'broken', '{ not json');

    const result = run(cwd, [], { cli: completeCli });

    expect(result.code).toBe(0);
    expect(result.calls).toEqual([{ args: CLI_ARGS, cwd }]);
    expect(result.err).toEqual([]);
    expect(result.out).toEqual([
      FIRST_ROUND,
      `review-local: running coderabbit ${CLI_ARGS.join(' ')} on ${head} (${fp})`,
      'review-local: 0 findings',
      `review-local: stamp written for ${fp}`,
    ]);
    expect(readStamp(cwd, fp)).toEqual({
      fingerprint: fp,
      findings: 0,
      reviewedAt: NOW.toISOString(),
      head,
      mode: 'full',
      round: 1,
    });
  });

  it('S4: a merge commit since the stamp head falls back to the full review', () => {
    const cwd = repo();
    const first = commit(cwd, { 'notes/readme.txt': 'one\n' });
    writeStamp(cwd, 'first', { head: first, mode: 'full', round: 1 });
    git(cwd, 'checkout', '-q', 'main');
    const newMain = commit(cwd, { 'other.txt': 'main moved\n' });
    git(cwd, 'update-ref', 'refs/remotes/origin/main', newMain);
    git(cwd, 'checkout', '-q', 'feature');
    git(cwd, 'merge', '-q', '--no-edit', 'main');
    const head = commit(cwd, { 'notes/readme.txt': 'two\n' });
    const fp = fingerprint(cwd);

    const result = run(cwd, [], { cli: completeCli });

    expect(result.code).toBe(0);
    expect(result.calls).toEqual([{ args: CLI_ARGS, cwd }]);
    expect(result.err).toEqual([]);
    expect(result.out).toEqual([
      `review-local: full review (round 2): merge commit since ${first}`,
      `review-local: running coderabbit ${CLI_ARGS.join(' ')} on ${head} (${fp})`,
      'review-local: 0 findings',
      `review-local: stamp written for ${fp}`,
    ]);
    expect(readStamp(cwd, fp)).toEqual({
      fingerprint: fp,
      findings: 0,
      reviewedAt: NOW.toISOString(),
      head,
      mode: 'full',
      round: 2,
    });
  });

  it('S4: --full runs the full review even with a usable stamp', () => {
    const cwd = repo();
    const first = commit(cwd, { 'notes/readme.txt': 'one\n' });
    writeStamp(cwd, 'first', { head: first, mode: 'full', round: 1 });
    const head = commit(cwd, { 'notes/readme.txt': 'two\n' });
    const fp = fingerprint(cwd);

    const result = run(cwd, ['--full'], { cli: completeCli });

    expect(result.code).toBe(0);
    expect(result.calls).toEqual([{ args: CLI_ARGS, cwd }]);
    expect(result.err).toEqual([]);
    expect(result.out).toEqual([
      'review-local: full review (round 2): --full was passed',
      `review-local: running coderabbit ${CLI_ARGS.join(' ')} on ${head} (${fp})`,
      'review-local: 0 findings',
      `review-local: stamp written for ${fp}`,
    ]);
    expect(readStamp(cwd, fp)).toEqual({
      fingerprint: fp,
      findings: 0,
      reviewedAt: NOW.toISOString(),
      head,
      mode: 'full',
      round: 2,
    });
  });

  it('S6: a stamp written before this change (no mode or round) is usable as round 1', () => {
    const cwd = repo();
    const first = commit(cwd, { 'notes/readme.txt': 'one\n' });
    writeStamp(cwd, 'old', {
      fingerprint: 'old',
      findings: 0,
      reviewedAt: NOW.toISOString(),
      head: first,
    });
    const head = commit(cwd, { 'notes/readme.txt': 'two\n' });
    const fp = fingerprint(cwd);

    pushed(cwd, first);
    const result = run(cwd, [], { cli: completeCli });

    expect(result.code).toBe(0);
    expect(result.calls).toEqual([{ args: incrementalArgs(first), cwd }]);
    expect(result.err).toEqual([]);
    expect(result.out).toEqual([
      `review-local: incremental review (round 2) of the commits since ${first}`,
      `review-local: running coderabbit ${incrementalArgs(first).join(' ')} on ${head} (${fp})`,
      'review-local: 0 findings',
      `review-local: stamp written for ${fp}`,
    ]);
    expect(readStamp(cwd, fp)).toEqual({
      fingerprint: fp,
      findings: 0,
      reviewedAt: NOW.toISOString(),
      head,
      mode: 'incremental',
      baseCommit: first,
      round: 2,
    });
  });

  it('S5: a stamp for HEAD under an older fingerprint keeps the round but runs the full review', () => {
    const cwd = repo();
    const head = commit(cwd, { 'notes/readme.txt': 'one\n' });
    const fp = fingerprint(cwd);
    // origin/main moved since this stamp: same head, another fingerprint.
    writeStamp(cwd, 'base-moved', {
      fingerprint: 'base-moved',
      head,
      mode: 'full',
      round: 1,
    });

    const result = run(cwd, [], { cli: completeCli });

    expect(result.code).toBe(0);
    expect(result.calls).toEqual([{ args: CLI_ARGS, cwd }]);
    expect(result.err).toEqual([]);
    expect(result.out).toEqual([
      'review-local: full review (round 2): the fingerprint changed but HEAD did not (base moved)',
      `review-local: running coderabbit ${CLI_ARGS.join(' ')} on ${head} (${fp})`,
      'review-local: 0 findings',
      `review-local: stamp written for ${fp}`,
    ]);
    expect(readStamp(cwd, fp)).toEqual({
      fingerprint: fp,
      findings: 0,
      reviewedAt: NOW.toISOString(),
      head,
      mode: 'full',
      round: 2,
    });
  });

  it('S5: usable stamps at the same distance from HEAD pick the higher round', () => {
    const cwd = repo();
    const b = commit(cwd, { 'notes/b.txt': 'b\n' });
    commit(cwd, { 'notes/c.txt': 'c\n' });
    // The lower round sorts first, so the first file read must not win.
    writeStamp(cwd, 'a-lower', { head: b, mode: 'full', round: 1 });
    writeStamp(cwd, 'z-higher', { head: b, mode: 'full', round: 2 });

    pushed(cwd, b);
    const result = run(cwd, [], { cli: completeCli });

    // Round 3 (refused by the cap) proves the round 2 stamp was picked.
    expect(result.code).toBe(1);
    expect(result.calls).toEqual([]);
    expect(result.out).toEqual([]);
    expect(result.err).toEqual(CAP(3));
    expect(stamps(cwd).sort()).toEqual(['a-lower.json', 'z-higher.json']);
  });

  it('S3/S8: a stamp whose fingerprint does not match its file name is not usable', () => {
    const cwd = repo();
    const first = commit(cwd, { 'notes/readme.txt': 'one\n' });
    writeStamp(
      cwd,
      'first',
      JSON.stringify({
        fingerprint: 'other',
        head: first,
        mode: 'full',
        round: 2,
      }),
    );
    const head = commit(cwd, { 'notes/readme.txt': 'two\n' });
    const fp = fingerprint(cwd);

    const result = run(cwd, [], { cli: completeCli });

    expect(result.code).toBe(0);
    expect(result.calls).toEqual([{ args: CLI_ARGS, cwd }]);
    expect(result.err).toEqual([]);
    expect(result.out).toEqual([
      FIRST_ROUND,
      `review-local: running coderabbit ${CLI_ARGS.join(' ')} on ${head} (${fp})`,
      'review-local: 0 findings',
      `review-local: stamp written for ${fp}`,
    ]);
    expect(readStamp(cwd, fp)).toEqual({
      fingerprint: fp,
      findings: 0,
      reviewedAt: NOW.toISOString(),
      head,
      mode: 'full',
      round: 1,
    });
  });

  it('S4: --full reviews a diff that already has a stamp and overwrites it, and drops its old findings text', () => {
    const cwd = repo();
    const head = commit(cwd, { 'notes/readme.txt': 'one\n' });
    const fp = fingerprint(cwd);
    writeStamp(cwd, fp, {
      findings: 5,
      reviewedAt: '2026-11-30T10:00:00.000Z',
      head,
      mode: 'full',
      round: 1,
    });
    // The full text of the 5 earlier findings must not outlive them (#834).
    writeFileSync(join(stampDir(cwd), `${fp}.findings.md`), 'old');

    const result = run(cwd, ['--full'], { cli: completeCli });

    expect(result.code).toBe(0);
    expect(result.calls).toEqual([{ args: CLI_ARGS, cwd }]);
    expect(result.err).toEqual([]);
    expect(result.out).toEqual([
      'review-local: full review (round 2): --full was passed',
      `review-local: running coderabbit ${CLI_ARGS.join(' ')} on ${head} (${fp})`,
      'review-local: 0 findings',
      `review-local: stamp written for ${fp}`,
    ]);
    expect(stamps(cwd)).toEqual([`${fp}.json`]);
    expect(readStamp(cwd, fp)).toEqual({
      fingerprint: fp,
      findings: 0,
      reviewedAt: NOW.toISOString(),
      head,
      mode: 'full',
      round: 2,
    });
  });

  it('S4: --full together with --pre-push or another argument prints the usage', () => {
    const cwd = repo();
    commit(cwd, { 'notes/readme.txt': 'one\n' });

    for (const argv of [
      ['--full', '--pre-push'],
      ['--pre-push', '--full'],
      ['--fast'],
    ]) {
      const result = run(cwd, argv, { cli: completeCli });
      expect(result.code).toBe(2);
      expect(result.calls).toEqual([]);
      expect(result.out).toEqual([]);
      expect(result.err).toEqual([
        'usage: bun scripts/dev/review-local.ts [--pre-push | --full]',
      ]);
    }
    expect(stamps(cwd)).toEqual([]);
  });
});

describe('review:local stamps across worktrees and partial writes (coderabbit-cli-rounds S8, #809)', () => {
  const pushLine = (sha: string) =>
    `refs/heads/feature ${sha} refs/heads/feature ${ZERO}\n`;

  it('S8: a stamp written in one linked worktree satisfies --pre-push in another', () => {
    const cwd = repo();
    const head = commit(cwd, { 'supabase/x.sql': 'select 1;\n' });
    const fp = fingerprint(cwd);
    const outside = mkdtempSync(join(tmpdir(), 'review-local-wt-'));
    roots.push(outside);
    const linked = join(outside, 'linked');
    git(cwd, 'worktree', 'add', '-q', '--detach', linked, head);

    const reviewed = run(linked, [], { cli: completeCli });
    expect(reviewed.code).toBe(0);
    expect(reviewed.calls).toEqual([{ args: CLI_ARGS, cwd: linked }]);

    const result = run(cwd, ['--pre-push'], { stdin: pushLine(head) });

    expect(result.code).toBe(0);
    expect(result.calls).toEqual([]);
    expect(result.err).toEqual([]);
    expect(result.out).toEqual([
      `review-local: feature: CodeRabbit CLI reviewed this diff (${fp})`,
    ]);
    expect(stamps(cwd)).toEqual([`${fp}.json`]);
  });

  for (const [label, text] of [
    ['a truncated stamp', '{"fingerprint": "'],
    ['a stamp for another fingerprint', '{"fingerprint": "0123abcd"}'],
    ['a stamp without a fingerprint', '{"findings": 0}'],
  ] as const) {
    it(`S8: ${label} does not satisfy --pre-push or skip review:local`, () => {
      const cwd = repo();
      const head = commit(cwd, { 'supabase/x.sql': 'select 1;\n' });
      const fp = fingerprint(cwd);
      mkdirSync(stampDir(cwd), { recursive: true });
      writeFileSync(join(stampDir(cwd), `${fp}.json`), text);

      const pushed = run(cwd, ['--pre-push'], { stdin: pushLine(head) });

      expect(pushed.code).toBe(1);
      expect(pushed.calls).toEqual([]);
      expect(pushed.out).toEqual([]);
      expect(pushed.err).toEqual([
        `review-local: feature changes critical paths without a CodeRabbit CLI review of its diff (${fp}):`,
        '  supabase/x.sql',
        'Review it with:',
        '  bun run review:local',
        STALE_BASE,
        ...BYPASS,
      ]);

      const reviewed = run(cwd, [], { cli: completeCli });

      expect(reviewed.code).toBe(0);
      expect(reviewed.calls).toEqual([{ args: CLI_ARGS, cwd }]);
      expect(reviewed.err).toEqual([]);
      expect(reviewed.out).toEqual([
        FIRST_ROUND,
        `review-local: running coderabbit ${CLI_ARGS.join(' ')} on ${head} (${fp})`,
        'review-local: 0 findings',
        `review-local: stamp written for ${fp}`,
      ]);
      // The rename leaves no temporary file next to the stamp.
      expect(stamps(cwd)).toEqual([`${fp}.json`]);
      expect(
        JSON.parse(readFileSync(join(stampDir(cwd), `${fp}.json`), 'utf8')),
      ).toEqual({
        fingerprint: fp,
        findings: 0,
        reviewedAt: NOW.toISOString(),
        head,
        mode: 'full',
        round: 1,
      });
    });
  }
});
