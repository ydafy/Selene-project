import { afterEach, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { scratchGit, scratchGitEnv } from '../dev/git-env';
import { runLive, type Exec } from './spec-freshness';

const SCRIPT = join(import.meta.dir, 'spec-freshness.ts');

const NO_SOURCE = 'no spec source changed: no spec needs an update\n';
const UPDATED =
  'every spec whose sources changed is updated in this pull request\n';
const ASK =
  'update each spec above in this pull request to describe the change, or only its verified date when the behavior did not change\n';

const USAGE =
  'usage: bun scripts/ci/spec-freshness.ts --pr <number>\n' +
  '       bun scripts/ci/spec-freshness.ts --input <state.json>\n' +
  '       bun scripts/ci/spec-freshness.ts --report\n';

const PAYMENTS = [
  '---',
  'status: current',
  'verified: 2026-12-11',
  'sources:',
  "  - 'supabase/functions/payments/**'",
  "  - 'apps/admin-web/src/payments.ts'",
  '---',
  '',
  '# Payments',
  '',
].join('\n');

const AUTH = [
  '---',
  'status: draft',
  'verified: 2026-11-01',
  'sources:',
  '  - "supabase/templates/**"',
  '---',
  '',
  '# Auth',
  '',
].join('\n');

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true });
});

// A checkout with the given docs/specs files.
function checkout(specs: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), 'spec-freshness-'));
  roots.push(root);
  mkdirSync(join(root, 'docs', 'specs'), { recursive: true });
  for (const [name, text] of Object.entries(specs))
    writeFileSync(join(root, 'docs', 'specs', name), text);
  return root;
}

function runCli(args: string[], cwd: string) {
  const run = Bun.spawnSync(['bun', SCRIPT, ...args], {
    cwd,
    stdout: 'pipe',
    stderr: 'pipe',
  });
  return {
    exitCode: run.exitCode,
    stdout: run.stdout.toString(),
    stderr: run.stderr.toString(),
  };
}

function decide(
  files: string[],
  specs: Record<string, string> = {
    'payments.md': PAYMENTS,
    'auth.md': AUTH,
  },
) {
  const root = checkout(specs);
  const state = join(root, 'state.json');
  writeFileSync(state, JSON.stringify({ pr: 7, files }));
  return runCli(['--input', state], root);
}

describe('spec-freshness CLI (S4)', () => {
  it('fails when a source changes without its spec, naming the spec and the paths', () => {
    expect(
      decide([
        'docs/worktrees.md',
        'supabase/functions/payments/index.ts',
        'apps/admin-web/src/payments.ts',
        'supabase/functions/payments/index.ts',
      ]),
    ).toEqual({
      exitCode: 1,
      stdout:
        'docs/specs/payments.md: changed sources supabase/functions/payments/index.ts, apps/admin-web/src/payments.ts\n' +
        ASK,
      stderr: '',
    });
  });

  it('passes when the source and its spec change together', () => {
    expect(
      decide([
        'supabase/functions/payments/index.ts',
        'docs/specs/payments.md',
      ]),
    ).toEqual({ exitCode: 0, stdout: UPDATED, stderr: '' });
  });

  it('ignores test files under a source glob', () => {
    expect(
      decide([
        'supabase/functions/payments/index.test.ts',
        'supabase/functions/payments/view.test.tsx',
        'supabase/functions/payments/rls.test.sql',
      ]),
    ).toEqual({ exitCode: 0, stdout: NO_SOURCE, stderr: '' });
  });

  it('ignores supabase/tests and e2e even when a glob matches them', () => {
    const wide = PAYMENTS.replace(
      "  - 'apps/admin-web/src/payments.ts'",
      "  - 'supabase/**'\n  - 'e2e/**'",
    );
    expect(
      decide(
        ['supabase/tests/payments/flow.sql', 'e2e/admin-web/payments.spec.ts'],
        { 'payments.md': wide },
      ),
    ).toEqual({ exitCode: 0, stdout: NO_SOURCE, stderr: '' });
  });

  it('passes a pull request that touches no source', () => {
    expect(
      decide(['docs/worktrees.md', 'apps/frontend/src/app/index.tsx']),
    ).toEqual({ exitCode: 0, stdout: NO_SOURCE, stderr: '' });
  });

  it('names every affected spec, and only the ones not updated', () => {
    expect(
      decide([
        'supabase/templates/confirm.html',
        'supabase/functions/payments/index.ts',
      ]),
    ).toEqual({
      exitCode: 1,
      stdout:
        'docs/specs/auth.md: changed sources supabase/templates/confirm.html\n' +
        'docs/specs/payments.md: changed sources supabase/functions/payments/index.ts\n' +
        ASK,
      stderr: '',
    });
    expect(
      decide([
        'supabase/templates/confirm.html',
        'supabase/functions/payments/index.ts',
        'docs/specs/auth.md',
      ]),
    ).toEqual({
      exitCode: 1,
      stdout:
        'docs/specs/payments.md: changed sources supabase/functions/payments/index.ts\n' +
        ASK,
      stderr: '',
    });
  });

  it('fails closed with 2 when a spec front matter cannot be read, naming it', () => {
    expect(
      decide(['docs/worktrees.md'], {
        'payments.md': PAYMENTS,
        'broken.md': '# Broken\n',
      }),
    ).toEqual({
      exitCode: 2,
      stdout: '',
      stderr:
        'docs/specs/broken.md: missing front matter; start the file with a --- line, the keys status, verified, and sources, and a closing --- line\n',
    });
  });

  it('fails closed with 2 on an unreadable --input state', () => {
    const root = checkout({ 'payments.md': PAYMENTS });
    const state = join(root, 'state.json');
    writeFileSync(state, '{ not json');
    const bad = runCli(['--input', state], root);
    expect(bad.exitCode).toBe(2);
    expect(bad.stdout).toBe('');
    expect(bad.stderr).not.toBe('');
    writeFileSync(state, JSON.stringify({ pr: 7 }));
    const missing = runCli(['--input', state], root);
    expect(missing.exitCode).toBe(2);
    expect(missing.stdout).toBe('');
    expect(missing.stderr).toBe('the state must list files as strings\n');
  });

  it('rejects an unknown option, or --input with --pr, with the usage', () => {
    const root = checkout({});
    expect(runCli(['--bogus'], root)).toEqual({
      exitCode: 2,
      stdout: '',
      stderr: USAGE,
    });
    expect(runCli(['--input', 'x.json', '--pr', '7'], root)).toEqual({
      exitCode: 2,
      stdout: '',
      stderr: USAGE,
    });
  });

  it('fails closed with 2 on a non-numeric --pr', () => {
    const run = runCli(['--pr', 'abc'], checkout({}));
    expect(run.exitCode).toBe(2);
    expect(run.stdout).toBe('');
    expect(run.stderr).toContain('GH_REPO and a numeric --pr are required');
  });
});

describe('spec-freshness --report (S5)', () => {
  // A scratch repository with the given specs, committed on 2026-12-01.
  function repository(specs: Record<string, string>) {
    const root = checkout(specs);
    scratchGit(root, ['init', '-q']);
    commitAt(root, '2026-12-01T12:00:00+00:00', {});
    return root;
  }

  // Writes the files and commits them with the given date.
  function commitAt(root: string, date: string, files: Record<string, string>) {
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), text);
    }
    const env = { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date };
    scratchGit(root, ['add', '-A'], env);
    scratchGit(root, ['commit', '-q', '--allow-empty', '-m', date], env);
  }

  function report(root: string) {
    const run = Bun.spawnSync(['bun', SCRIPT, '--report'], {
      cwd: root,
      env: scratchGitEnv(),
      stdout: 'pipe',
      stderr: 'pipe',
    });
    return {
      exitCode: run.exitCode,
      stdout: run.stdout.toString(),
      stderr: run.stderr.toString(),
    };
  }

  it('lists the commits to a spec source strictly after its verified day, newest file first', () => {
    const root = repository({ 'payments.md': PAYMENTS, 'auth.md': AUTH });
    commitAt(root, '2026-12-11T23:00:00+00:00', {
      'supabase/functions/payments/index.ts': 'verified day',
    });
    commitAt(root, '2026-12-12T08:00:00+00:00', {
      'supabase/functions/payments/index.ts': 'changed',
      'supabase/functions/payments/index.test.ts': 'test',
    });
    commitAt(root, '2026-12-13T08:00:00+00:00', {
      'supabase/functions/payments/index.test.ts': 'only a test',
      'docs/worktrees.md': 'not a source',
    });
    commitAt(root, '2026-12-14T08:00:00+00:00', {
      'apps/admin-web/src/payments.ts': 'changed',
    });
    expect(report(root)).toEqual({
      exitCode: 0,
      stdout:
        'docs/specs/payments.md: current, verified 2026-12-11, 2 commits to its sources since\n' +
        '  apps/admin-web/src/payments.ts\n' +
        '  supabase/functions/payments/index.ts\n',
      stderr: '',
    });
  });

  it('counts a merge after the verified day that brings older source commits', () => {
    const root = repository({ 'payments.md': PAYMENTS });
    scratchGit(root, ['checkout', '-q', '-b', 'side']);
    commitAt(root, '2026-12-10T08:00:00+00:00', {
      'supabase/functions/payments/index.ts': 'older commit',
    });
    scratchGit(root, ['checkout', '-q', '-']);
    commitAt(root, '2026-12-11T08:00:00+00:00', { 'docs/other.md': 'x' });
    const date = '2026-12-12T08:00:00+00:00';
    scratchGit(root, ['merge', '-q', '--no-ff', '-m', 'merge side', 'side'], {
      GIT_AUTHOR_DATE: date,
      GIT_COMMITTER_DATE: date,
    });
    expect(report(root)).toEqual({
      exitCode: 0,
      stdout:
        'docs/specs/payments.md: current, verified 2026-12-11, 1 commit to its sources since\n' +
        '  supabase/functions/payments/index.ts\n',
      stderr: '',
    });
  });

  it('names at most 5 changed files, and the status of a draft spec', () => {
    const root = repository({ 'auth.md': AUTH });
    const files: Record<string, string> = {};
    for (const name of ['a', 'b', 'c', 'd', 'e', 'f', 'g'])
      files[`supabase/templates/${name}.html`] = name;
    commitAt(root, '2026-11-02T08:00:00+00:00', files);
    expect(report(root)).toEqual({
      exitCode: 0,
      stdout:
        'docs/specs/auth.md: draft, verified 2026-11-01, 1 commit to its sources since\n' +
        '  supabase/templates/a.html\n' +
        '  supabase/templates/b.html\n' +
        '  supabase/templates/c.html\n' +
        '  supabase/templates/d.html\n' +
        '  supabase/templates/e.html\n' +
        '  and 2 more files\n',
      stderr: '',
    });
  });

  it('ignores a source that is no longer tracked', () => {
    const root = repository({ 'payments.md': PAYMENTS });
    commitAt(root, '2026-12-12T08:00:00+00:00', {
      'supabase/functions/payments/old.ts': 'added',
    });
    scratchGit(root, ['rm', '-q', 'supabase/functions/payments/old.ts']);
    scratchGit(root, ['commit', '-q', '-m', 'remove'], {
      GIT_AUTHOR_DATE: '2026-12-13T08:00:00+00:00',
      GIT_COMMITTER_DATE: '2026-12-13T08:00:00+00:00',
    });
    expect(report(root)).toEqual({
      exitCode: 0,
      stdout: 'no spec has commits to its sources after its verified date\n',
      stderr: '',
    });
  });

  it('fails with 2 when a spec front matter cannot be read, naming it', () => {
    const root = repository({
      'payments.md': PAYMENTS,
      'broken.md': '# Broken\n',
    });
    expect(report(root)).toEqual({
      exitCode: 2,
      stdout: '',
      stderr:
        'docs/specs/broken.md: missing front matter; start the file with a --- line, the keys status, verified, and sources, and a closing --- line\n',
    });
  });

  it('rejects --report with --input or --pr, with the usage', () => {
    const root = checkout({});
    expect(runCli(['--report', '--input', 'x.json'], root)).toEqual({
      exitCode: 2,
      stdout: '',
      stderr: USAGE,
    });
    expect(runCli(['--report', '--pr', '7'], root)).toEqual({
      exitCode: 2,
      stdout: '',
      stderr: USAGE,
    });
  });
});

describe('runLive', () => {
  const FILES_CALL =
    'api --paginate repos/o/r/pulls/7/files --jq .[] | [.filename, .previous_filename] | tojson';

  // Answers the gh calls the live check makes and records them in order.
  function fakeGh(pull: object, files: [string, string | null][]) {
    const calls: string[] = [];
    const ok = (stdout: string) => ({ exitCode: 0, stdout, stderr: '' });
    const gh: Exec = (args) => {
      const call = args.join(' ');
      calls.push(call);
      if (call === 'api repos/o/r/pulls/7') return ok(JSON.stringify(pull));
      if (call === FILES_CALL)
        return ok(files.map((file) => `${JSON.stringify(file)}\n`).join(''));
      return { exitCode: 1, stdout: '', stderr: `unexpected call: ${call}` };
    };
    return { gh, calls };
  }

  it('reads the changed files through gh, and only reads', () => {
    const root = checkout({ 'payments.md': PAYMENTS });
    const { gh, calls } = fakeGh({ changed_files: 1 }, [
      ['supabase/functions/payments/index.ts', null],
    ]);
    expect(runLive(gh, { repo: 'o/r', pr: 7, root })).toEqual({
      exitCode: 1,
      lines: [
        'docs/specs/payments.md: changed sources supabase/functions/payments/index.ts',
        ASK.trimEnd(),
      ],
      errors: [],
    });
    expect(calls).toEqual(['api repos/o/r/pulls/7', FILES_CALL]);
  });

  it('counts the old name of a renamed source', () => {
    const root = checkout({ 'payments.md': PAYMENTS });
    const { gh } = fakeGh({ changed_files: 1 }, [
      ['apps/admin-web/src/billing.ts', 'apps/admin-web/src/payments.ts'],
    ]);
    expect(runLive(gh, { repo: 'o/r', pr: 7, root })).toEqual({
      exitCode: 1,
      lines: [
        'docs/specs/payments.md: changed sources apps/admin-web/src/payments.ts',
        ASK.trimEnd(),
      ],
      errors: [],
    });
  });

  it('fails with 2 when the API lists fewer files than the pull request changes', () => {
    const root = checkout({ 'payments.md': PAYMENTS });
    const { gh } = fakeGh({ changed_files: 3001 }, [['docs/a.md', null]]);
    expect(runLive(gh, { repo: 'o/r', pr: 7, root })).toEqual({
      exitCode: 2,
      lines: [],
      errors: [
        'the API listed 1 of the 3001 files the pull request changes; a maintainer checks it by hand',
      ],
    });
  });

  it('fails with 2 when gh fails', () => {
    const root = checkout({ 'payments.md': PAYMENTS });
    const gh: Exec = () => ({ exitCode: 1, stdout: '', stderr: 'HTTP 502\n' });
    expect(runLive(gh, { repo: 'o/r', pr: 7, root })).toEqual({
      exitCode: 2,
      lines: [],
      errors: ['reading the pull request failed: HTTP 502'],
    });
  });
});
