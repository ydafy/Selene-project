// Records an Edge Function deploy in Sentry: creates the release (an existing
// one counts as created), finalizes it with `dateReleased`, and adds a deploy
// for the environment, through the Sentry API. deploy-staging.yml runs it after
// the function deploy with `continue-on-error`, so a failure never fails the
// deploy: a missing SENTRY_AUTH_TOKEN exits 0 and an HTTP error or a timeout
// exits 1, each with one line in the run summary. Never prints the token or a
// response body (odd/tasks/sentry-releases.md S1). Imports only `node:fs`, so
// a rollback can run main's copy from outside the checkout.

import { appendFileSync } from 'node:fs';

const USAGE =
  'Usage: bun scripts/ci/sentry-release.ts --release <name> --environment <env> --project <slug>';
const TIMEOUT_MS = 15_000;
// 208: the release already exists, as on a rerun or a rollback.
const CREATE_OK = new Set([200, 201, 208]);

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export type ReleaseArgs = {
  release: string;
  environment: string;
  project: string;
};

export type PublishOptions = ReleaseArgs & {
  token: string | undefined;
  org: string;
  url: string;
  fetch?: FetchLike;
  now?: () => Date;
  writeSummary?: (line: string) => void;
  log?: (line: string) => void;
};

export function parseArgs(argv: string[]): ReleaseArgs | null {
  const values: Record<string, string> = {};
  for (let i = 0; i < argv.length; i += 2) {
    const flag = argv[i];
    const value = argv[i + 1];
    if (!flag?.startsWith('--') || value === undefined) return null;
    values[flag.slice(2)] = value;
  }
  const { release, environment, project } = values;
  if (!release || !environment || !project) return null;
  return { release, environment, project };
}

// Returns the exit code to exit with.
export async function publishRelease({
  release,
  environment,
  project,
  token,
  org,
  url,
  fetch: fetchImpl = fetch,
  now = () => new Date(),
  writeSummary = () => undefined,
  log = (line) => console.log(line),
}: PublishOptions): Promise<number> {
  const report = (line: string) => {
    log(line);
    writeSummary(line);
  };
  if (!token) {
    report('Sentry release skipped: SENTRY_AUTH_TOKEN is not set');
    return 0;
  }

  const releases = `${url.replace(/\/+$/, '')}/api/0/organizations/${encodeURIComponent(org)}/releases/`;
  const releasePath = `${releases}${encodeURIComponent(release)}/`;
  const steps: Array<{
    name: string;
    method: string;
    url: string;
    body: unknown;
    ok: (status: number) => boolean;
  }> = [
    {
      name: 'create',
      method: 'POST',
      url: releases,
      body: { version: release, projects: [project] },
      ok: (status) => CREATE_OK.has(status),
    },
    {
      name: 'finalize',
      method: 'PUT',
      url: releasePath,
      body: { dateReleased: now().toISOString() },
      ok: (status) => status >= 200 && status < 300,
    },
    {
      name: 'deploy',
      method: 'POST',
      url: `${releasePath}deploys/`,
      body: { environment },
      ok: (status) => status >= 200 && status < 300,
    },
  ];

  for (const step of steps) {
    let response: Response;
    try {
      response = await fetchImpl(step.url, {
        method: step.method,
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(step.body),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      // The error message can carry request details: print only its name.
      const name = error instanceof Error ? error.name : 'unknown error';
      report(`Sentry release failed at ${step.name}: ${name}`);
      return 1;
    }
    // Release the connection; the body is never printed.
    await response.body?.cancel().catch(() => undefined);
    if (!step.ok(response.status)) {
      const statusText = response.statusText.slice(0, 60);
      report(
        `Sentry release failed at ${step.name}: HTTP ${response.status}${statusText ? ` ${statusText}` : ''}`,
      );
      return 1;
    }
  }

  report(
    `Sentry release \`${release}\` created, finalized and deployed to ${environment}.`,
  );
  return 0;
}

if (import.meta.main) {
  const args = parseArgs(process.argv.slice(2));
  if (!args) {
    console.error(USAGE);
    process.exit(2);
  }
  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  process.exit(
    await publishRelease({
      ...args,
      token: process.env.SENTRY_AUTH_TOKEN,
      org: process.env.SENTRY_ORG || 'selene-ze',
      url: process.env.SENTRY_URL || 'https://sentry.io',
      writeSummary: summaryPath
        ? (line) => appendFileSync(summaryPath, `${line}\n`)
        : undefined,
    }),
  );
}
