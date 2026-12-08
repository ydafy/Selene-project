// Records an Edge Function deploy in Sentry: creates the release (an existing
// one counts as created), finalizes it with `dateReleased`, and adds a deploy
// for the environment and project, through the Sentry API. A release that already
// has a `dateReleased` keeps it; one an earlier run created but did not finalize
// is finalized now, as is one whose create answer cannot be parsed. Every run
// adds a deploy record, so a rerun or a rollback to the same commit records
// another deploy of that release, by design. deploy-staging.yml runs it after
// the function deploy with `continue-on-error`, so a failure never fails the
// deploy: a missing SENTRY_AUTH_TOKEN exits 0 and an HTTP error or a timeout
// exits 1, each with one line in the run summary. Never prints the token or a
// response body (odd/tasks/sentry-releases.md S1). Imports only `node:fs`, so
// a rollback can run main's copy from outside the checkout.

import { appendFileSync } from 'node:fs';

const USAGE =
  'Usage: bun scripts/ci/sentry-release.ts --release <name> --environment <env> --project <slug>';
const TIMEOUT_MS = 15_000;
// 201: created. 200 or 208: the release already exists, as on a rerun or a rollback.
const CREATED = 201;
const CREATE_OK = new Set([200, CREATED, 208]);
// A proxy can answer a long status text; keep the summary line short.
const STATUS_TEXT_MAX = 60;

const isSuccess = (status: number) => status >= 200 && status < 300;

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

  // Sends one call; returns its response, or null after reporting a failure.
  // `readBody` keeps the body for the caller, who must read or cancel it.
  const send = async (
    name: string,
    method: string,
    target: string,
    body: unknown,
    ok: (status: number) => boolean,
    readBody = false,
  ): Promise<Response | null> => {
    let response: Response;
    try {
      response = await fetchImpl(target, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      // The error message can carry request details: print only its name.
      const errorName = error instanceof Error ? error.name : 'unknown error';
      report(`Sentry release failed at ${name}: ${errorName}`);
      return null;
    }
    const passed = ok(response.status);
    // Release the connection; the body is never printed.
    if (!passed || !readBody) {
      await response.body?.cancel().catch(() => undefined);
    }
    if (!passed) {
      const statusText = response.statusText.slice(0, STATUS_TEXT_MAX);
      report(
        `Sentry release failed at ${name}: HTTP ${response.status}${statusText ? ` ${statusText}` : ''}`,
      );
      return null;
    }
    return response;
  };

  const created = await send(
    'create',
    'POST',
    releases,
    { version: release, projects: [project] },
    (status) => CREATE_OK.has(status),
    true,
  );
  if (!created) return 1;

  // Read dateReleased on every accepted answer: Sentry also answers 201 when
  // create adds this project to a release another project already finalized.
  const finalize = !(await isFinalized(created));
  if (finalize) {
    const finalized = await send(
      'finalize',
      'PUT',
      releasePath,
      { dateReleased: now().toISOString() },
      isSuccess,
    );
    if (!finalized) return 1;
  }

  const deployed = await send(
    'deploy',
    'POST',
    `${releasePath}deploys/`,
    // Without projects, Sentry records the deploy for every project of the release.
    { environment, projects: [project] },
    isSuccess,
  );
  if (!deployed) return 1;

  report(
    finalize
      ? `Sentry release \`${release}\` created, finalized and deployed to ${environment}.`
      : `Sentry release \`${release}\` already finalized; deploy recorded for ${environment}.`,
  );
  return 0;
}

// True when the create answer carries a `dateReleased`; Sentry also answers 201
// when it adds this project to an existing release. A body that cannot be read
// or parsed counts as not finalized: finalizing twice
// is better than never.
async function isFinalized(response: Response): Promise<boolean> {
  try {
    const body: unknown = await response.json();
    if (typeof body !== 'object' || body === null) return false;
    const { dateReleased } = body as { dateReleased?: unknown };
    return dateReleased !== null && dateReleased !== undefined;
  } catch {
    return false;
  }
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
