import { describe, expect, it } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { parseArgs, publishRelease, type FetchLike } from './sentry-release';

const TOKEN = 'sntrys_secret-token-value';
const RELEASE =
  'selene-edge-functions@0123456789abcdef0123456789abcdef01234567';
const ENCODED = encodeURIComponent(RELEASE);
const NOW = new Date('2026-12-07T05:00:00.000Z');

type Call = { url: string; method: string; headers: Headers; body: unknown };
type Answer = number | Error | { status: number; body: string };

// Runs publishRelease with a fake fetch that answers each call with the next
// status (or throws the next error), and records the calls and output lines.
// A bare status answers a body that is not JSON.
async function run(
  answers: Answer[],
  overrides: { token?: string | undefined; release?: string } = {},
) {
  const calls: Call[] = [];
  const summary: string[] = [];
  const logs: string[] = [];
  const fetchFake: FetchLike = async (url, init) => {
    calls.push({
      url: String(url),
      method: init?.method ?? 'GET',
      headers: new Headers(init?.headers),
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    const answer = answers[calls.length - 1];
    if (answer === undefined) throw new Error('more calls than answers');
    if (answer instanceof Error) throw answer;
    const { status, body } =
      typeof answer === 'number'
        ? { status: answer, body: `body ${TOKEN}` }
        : answer;
    return new Response(body, { status, statusText: `status ${status}` });
  };
  const exitCode = await publishRelease({
    release: overrides.release ?? RELEASE,
    environment: 'staging',
    project: 'selene-edge-functions',
    token: 'token' in overrides ? overrides.token : TOKEN,
    org: 'selene-ze',
    url: 'https://sentry.io',
    fetch: fetchFake,
    now: () => NOW,
    writeSummary: (line) => summary.push(line),
    log: (line) => logs.push(line),
  });
  return { exitCode, calls, summary, logs };
}

const BASE = 'https://sentry.io/api/0/organizations/selene-ze/releases/';

describe('publishRelease', () => {
  it('creates, finalizes and deploys the release with the bearer token', async () => {
    const result = await run([201, 200, 201]);

    expect(result.exitCode).toBe(0);
    expect(
      result.calls.map(({ url, method, body }) => ({ url, method, body })),
    ).toEqual([
      {
        url: BASE,
        method: 'POST',
        body: { version: RELEASE, projects: ['selene-edge-functions'] },
      },
      {
        url: `${BASE}${ENCODED}/`,
        method: 'PUT',
        body: { dateReleased: '2026-12-07T05:00:00.000Z' },
      },
      {
        url: `${BASE}${ENCODED}/deploys/`,
        method: 'POST',
        body: { environment: 'staging', projects: ['selene-edge-functions'] },
      },
    ]);
    for (const call of result.calls) {
      expect(call.headers.get('authorization')).toBe(`Bearer ${TOKEN}`);
      expect(call.headers.get('content-type')).toBe('application/json');
    }
    expect(result.summary).toEqual([
      `Sentry release \`${RELEASE}\` created, finalized and deployed to staging.`,
    ]);
  });

  it('continues when the release already exists (208) or create answers 200', async () => {
    for (const status of [208, 200]) {
      const result = await run([status, 200, 201]);

      expect(result.exitCode).toBe(0);
      expect(result.calls).toHaveLength(3);
    }
  });

  const existing = (dateReleased: unknown) =>
    JSON.stringify({ version: RELEASE, dateReleased, note: TOKEN });

  it('keeps the date of an existing finalized release: no finalize, deploy still recorded', async () => {
    // 201 too: Sentry answers 201 when create adds a project to an existing release.
    for (const status of [208, 200, 201]) {
      const result = await run([
        { status, body: existing('2026-12-01T00:00:00.000Z') },
        201,
      ]);

      expect(result.exitCode).toBe(0);
      expect(result.calls.map(({ method, url }) => [method, url])).toEqual([
        ['POST', BASE],
        ['POST', `${BASE}${ENCODED}/deploys/`],
      ]);
      expect(result.summary).toEqual([
        `Sentry release \`${RELEASE}\` already finalized; deploy recorded for staging.`,
      ]);
    }
  });

  it('finalizes an existing release whose dateReleased is null or missing', async () => {
    const bodies = [existing(null), JSON.stringify({ version: RELEASE })];
    for (const body of bodies) {
      const result = await run([{ status: 208, body }, 200, 201]);

      expect(result.exitCode).toBe(0);
      expect(result.calls.map(({ method }) => method)).toEqual([
        'POST',
        'PUT',
        'POST',
      ]);
      expect(result.calls[1].body).toEqual({
        dateReleased: '2026-12-07T05:00:00.000Z',
      });
    }
  });

  it('finalizes when the body of an existing release cannot be parsed', async () => {
    const result = await run([{ status: 208, body: 'not json' }, 200, 201]);

    expect(result.exitCode).toBe(0);
    expect(result.calls).toHaveLength(3);
    expect(result.calls[1].method).toBe('PUT');
    expect(result.summary).toEqual([
      `Sentry release \`${RELEASE}\` created, finalized and deployed to staging.`,
    ]);
  });

  it('finalizes a new release (201) whose body has no dateReleased', async () => {
    const result = await run([{ status: 201, body: existing(null) }, 200, 201]);

    expect(result.exitCode).toBe(0);
    expect(result.calls.map(({ method }) => method)).toEqual([
      'POST',
      'PUT',
      'POST',
    ]);
  });

  it('skips without a token: one summary line, no call, exit 0', async () => {
    for (const token of [undefined, '']) {
      const result = await run([], { token });

      expect(result.exitCode).toBe(0);
      expect(result.calls).toHaveLength(0);
      expect(result.summary).toEqual([
        'Sentry release skipped: SENTRY_AUTH_TOKEN is not set',
      ]);
    }
  });

  const failures: Array<[string, Array<number | Error>, string]> = [
    ['create', [403], 'Sentry release failed at create: HTTP 403 status 403'],
    [
      'finalize',
      [201, 500],
      'Sentry release failed at finalize: HTTP 500 status 500',
    ],
    [
      'deploy',
      [201, 200, 400],
      'Sentry release failed at deploy: HTTP 400 status 400',
    ],
  ];
  for (const [step, answers, line] of failures) {
    it(`stops and exits 1 when ${step} answers an HTTP error`, async () => {
      const result = await run(answers);

      expect(result.exitCode).toBe(1);
      expect(result.calls).toHaveLength(answers.length);
      expect(result.summary).toEqual([line]);
    });
  }

  it('stops and exits 1 on a timeout, naming the step and the error name', async () => {
    const timeout = new DOMException(`timed out ${TOKEN}`, 'TimeoutError');
    const result = await run([201, timeout]);

    expect(result.exitCode).toBe(1);
    expect(result.calls).toHaveLength(2);
    expect(result.summary).toEqual([
      'Sentry release failed at finalize: TimeoutError',
    ]);
  });

  it('URL-encodes the release name in the paths', async () => {
    const release = 'selene-edge-functions@a/b c';
    const result = await run([201, 200, 201], { release });

    expect(result.calls[1].url).toBe(
      `${BASE}selene-edge-functions%40a%2Fb%20c/`,
    );
    expect(result.calls[2].url).toBe(
      `${BASE}selene-edge-functions%40a%2Fb%20c/deploys/`,
    );
    expect(result.calls[0].body).toEqual({
      version: release,
      projects: ['selene-edge-functions'],
    });
  });

  it('never prints the token or a response body', async () => {
    const outcomes = [
      await run([201, 200, 201]),
      await run([401]),
      await run([201, new Error(`network down ${TOKEN}`)]),
      await run([{ status: 208, body: existing('2026-12-01') }, 201]),
    ];
    for (const { summary, logs } of outcomes) {
      const printed = [...summary, ...logs].join('\n');
      expect(printed).not.toContain(TOKEN);
      expect(printed).not.toContain('body');
    }
  });
});

describe('command line', () => {
  const script = join(import.meta.dir, 'sentry-release.ts');
  const ARGS = [
    '--release',
    RELEASE,
    '--environment',
    'staging',
    '--project',
    'selene-edge-functions',
  ];

  // Runs the real entrypoint without SENTRY_AUTH_TOKEN, so it never calls Sentry.
  async function cli(args: string[]) {
    const dir = mkdtempSync(join(tmpdir(), 'sentry-release-'));
    const summaryPath = join(dir, 'summary.md');
    try {
      const env: Record<string, string | undefined> = {
        ...process.env,
        GITHUB_STEP_SUMMARY: summaryPath,
      };
      delete env.SENTRY_AUTH_TOKEN;
      const child = Bun.spawn([process.execPath, script, ...args], {
        env,
        stdout: 'pipe',
        stderr: 'pipe',
      });
      const [exitCode, stderr] = await Promise.all([
        child.exited,
        new Response(child.stderr).text(),
      ]);
      let summary = '';
      // source-text: reads the run summary file the CLI writes, its output contract.
      try {
        summary = readFileSync(summaryPath, 'utf8');
      } catch {
        // No summary file: the script wrote no line.
      }
      return { exitCode, stderr, summary };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  it('exits 0 and writes the skip line to the run summary without a token', async () => {
    const result = await cli(ARGS);

    expect(result.exitCode).toBe(0);
    expect(result.summary).toBe(
      'Sentry release skipped: SENTRY_AUTH_TOKEN is not set\n',
    );
  });

  it('exits 2 with the usage when an option is missing', async () => {
    const result = await cli(ARGS.slice(0, 4));

    expect(result.exitCode).toBe(2);
    expect(result.stderr).toContain('Usage: bun scripts/ci/sentry-release.ts');
    expect(result.summary).toBe('');
  });
});

describe('parseArgs', () => {
  it('reads --release, --environment and --project', () => {
    expect(
      parseArgs([
        '--release',
        RELEASE,
        '--environment',
        'staging',
        '--project',
        'selene-edge-functions',
      ]),
    ).toEqual({
      release: RELEASE,
      environment: 'staging',
      project: 'selene-edge-functions',
    });
  });

  it('returns null when an option is missing or empty', () => {
    expect(parseArgs(['--release', RELEASE, '--environment', 'staging'])).toBe(
      null,
    );
    expect(
      parseArgs([
        '--release',
        '',
        '--environment',
        'staging',
        '--project',
        'p',
      ]),
    ).toBe(null);
  });
});
