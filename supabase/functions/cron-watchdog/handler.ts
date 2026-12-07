/**
 * Testable core of the cron-watchdog Edge Function (dependencies injected).
 * See odd/tasks/sentry-observability.md (L12).
 */
import {
  type CronMismatchReporter,
  isAuthorizedCronRequest,
  reportCronSecretMismatch,
} from '../_shared/auth/cron-auth.ts';
import {
  evaluateCronHealth,
  lastingCondition,
  type CronHealthRow,
  type CronUnhealthyJob,
  type CronUnhealthyReason,
} from './health.ts';

/** One `internal.ops_failures` row, as `fn_list_ops_failures` returns it. */
export interface OpsFailureRow {
  id: number;
  source: string;
  code: string;
  context: unknown;
  occurred_at: string;
}

/** A lasting unhealthy reason; the only ones the report state tracks (#620). */
export type CronLastingReason = Exclude<CronUnhealthyReason, 'http-failed'>;

/**
 * The newest pg_net HTTP failure of a job, named by its request id and created
 * time (pg_net reissues request ids after an unclean restart, #858). created
 * is the string `fn_cron_health` returned, passed on unchanged.
 */
export interface CronWatchHttpFailure {
  request_id: number;
  created: string;
}

/**
 * One active job as `fn_cron_watch_sync` takes it: its pg_cron jobid (a changed
 * one restarts the job's state, #852), its lasting condition, ignoring HTTP
 * failures (null when it has none), and its HTTP failure to report, or null
 * (#858).
 */
export interface CronWatchJob {
  jobname: string;
  jobid: number;
  reason: CronLastingReason | null;
  http_failure: CronWatchHttpFailure | null;
}

/**
 * One delivered report as `fn_cron_watch_mark_reported` takes it, as the sync
 * returned it. A lasting report names its occurrence (reason and
 * observed_since); the mark only records it while the job still has that
 * occurrence (#851). An HTTP report names its failure (http_request_id and
 * observed_since, the failure's created time); the mark only records a failure
 * newer than the one recorded (#858).
 */
export type CronWatchReport =
  | {
      jobname: string;
      reason: CronLastingReason;
      observed_since: string;
    }
  | {
      jobname: string;
      reason: 'http-failed';
      observed_since: string;
      http_request_id: number;
    };

/**
 * One row of `fn_cron_watch_sync`: 'report' (with the reason and when that
 * occurrence started; for reason 'http-failed', the failure's created time and
 * its http_request_id) or 'clear' (with the previous reason and a null
 * observed_since). http_request_id is null except on an HTTP report.
 */
export interface CronWatchAction {
  jobname: string;
  action: string;
  reason: string | null;
  observed_since: string | null;
  http_request_id: number | null;
}

/** One Sentry error event for one ops failure or one cron report. */
export interface OpsFailureEvent {
  message: string;
  fingerprint: string[];
  tags: Record<string, string>;
  extra: Record<string, unknown>;
}

type OpsFailuresOutcome =
  | { reported: number; deleted: number; kept: number }
  | {
      error:
        | 'OPS_FAILURES_LIST_FAILED'
        | 'OPS_FAILURES_NOT_DELIVERED'
        | 'OPS_FAILURES_DELETE_FAILED';
    };

/**
 * At most this many failures per run; the rest wait for the next run (every
 * 15 minutes). The reporter sends them in chunks of 10 and waits up to 2 s for
 * each chunk, so a run stays well inside the job's 30 s pg_net timeout.
 */
export const OPS_FAILURES_BATCH = 25;

export interface CronWatchdogDeps {
  getCronSecret: () => string | undefined;
  now: () => Date;
  fetchCronHealth: () => Promise<{
    data: CronHealthRow[] | null;
    error: { message: string } | null;
  }>;
  // Sentry message reporter (`reportMessage` from `_shared/sentry.ts`).
  reportMessage: CronMismatchReporter;
  /** Records seen jobs and returns what to report or clear (`fn_cron_watch_sync`). */
  syncCronWatch: (jobs: CronWatchJob[]) => Promise<{
    data: CronWatchAction[] | null;
    error: { message: string } | null;
  }>;
  /**
   * Sends the cron reports and resolves one flag per event: true only when
   * Sentry acknowledged it with a 2xx (`reportMessagesDelivered`); all false
   * when reporting is disabled.
   */
  reportCronReports: (events: OpsFailureEvent[]) => Promise<boolean[]>;
  /** Records the delivered reports (`fn_cron_watch_mark_reported`); data is the count. */
  markCronWatchReported: (jobs: CronWatchReport[]) => Promise<{
    data: number | null;
    error: { message: string } | null;
  }>;
  /** The oldest `internal.ops_failures` rows (`fn_list_ops_failures`). */
  listOpsFailures: (limit: number) => Promise<{
    data: OpsFailureRow[] | null;
    error: { message: string } | null;
  }>;
  /**
   * Sends the events to Sentry and resolves one flag per event: true only when
   * Sentry acknowledged it with a 2xx (`reportMessagesDelivered`).
   */
  reportOpsFailures: (events: OpsFailureEvent[]) => Promise<boolean[]>;
  /** Deletes exactly these ids (`fn_delete_ops_failures`); data is the count. */
  deleteOpsFailures: (ids: number[]) => Promise<{
    data: number | null;
    error: { message: string } | null;
  }>;
  /** Runs the authenticated check inside the Sentry Cron Monitor. */
  runMonitored: <T>(fn: () => Promise<T>) => Promise<T>;
  log: (message: string) => void;
  /** Function log for events that need no alert (a recovered job). */
  info: (message: string) => void;
}

const json = (body: unknown, status: number): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

// pg_net error text is external; never forward a URL (it may carry a host or a query secret).
const withoutUrls = (text: string): string =>
  text.replace(/[a-z][a-z0-9+.-]*:\/\/\S+/gi, '[url]');

const sentryMessage = (job: CronUnhealthyJob): string =>
  job.reason === 'http-failed'
    ? `cron ${job.jobname} http-failed: ${withoutUrls(job.httpError ?? 'unknown error')} at ${job.httpFailedAt}`
    : `cron ${job.jobname} ${job.reason}`;

/** An HTTP report says how many failed calls it stands for when more than one (#858). */
const httpReportMessage = (job: CronUnhealthyJob, unreported: number) =>
  unreported > 1
    ? `${sentryMessage(job)} (${unreported} failed calls since the last report)`
    : sentryMessage(job);

const opsFailureEvent = (row: OpsFailureRow): OpsFailureEvent => ({
  message: `ops failure: ${row.source} ${row.code}`,
  // One Sentry issue per source and code, however often it repeats.
  fingerprint: ['ops-failure', row.source, row.code],
  tags: { 'ops.source': row.source, 'ops.code': row.code },
  extra: {
    ops_failure_id: row.id,
    context: row.context,
    occurred_at: row.occurred_at,
  },
});

const WATCHDOG_TAGS = { edge_function: 'cron-watchdog' };

const LASTING_REASONS: ReadonlySet<string> = new Set<CronLastingReason>([
  'failed',
  'overdue',
  'unsupported-schedule',
]);

const isLastingReason = (reason: string | null): reason is CronLastingReason =>
  reason !== null && LASTING_REASONS.has(reason);

const cronReportOptions = (jobname: string, reason: CronUnhealthyReason) => ({
  fingerprint: ['cron-unhealthy', jobname, reason],
  tags: { 'cron.job': jobname, 'cron.reason': reason },
});

export function createCronWatchdogHandler(deps: CronWatchdogDeps) {
  /**
   * Reports the oldest ops failures to Sentry and deletes only the rows whose
   * events Sentry acknowledged. Never throws: a failure here must not fail the health report.
   * A crash between the report and the delete reports those rows again on the
   * next run, into the same Sentry issue (fingerprint).
   */
  const reportWatchdogProblem = async (
    message: string,
    fingerprint: string,
  ): Promise<void> => {
    try {
      await deps.reportMessage(message, {
        fingerprint: [fingerprint],
        tags: WATCHDOG_TAGS,
      });
    } catch {
      // Reporting must not fail the health report.
    }
  };

  const drainOpsFailures = async (): Promise<OpsFailuresOutcome> => {
    let rows: OpsFailureRow[];
    try {
      const { data, error } = await deps.listOpsFailures(OPS_FAILURES_BATCH);
      if (error || !data) throw new Error('OPS_FAILURES_LIST_FAILED');
      rows = data;
    } catch {
      // The database error text is not forwarded.
      await reportWatchdogProblem(
        'cron-watchdog could not list ops failures',
        'ops-failures-list-failed',
      );
      return { error: 'OPS_FAILURES_LIST_FAILED' };
    }
    if (rows.length === 0) return { reported: 0, deleted: 0, kept: 0 };

    let delivered: boolean[] = [];
    try {
      delivered = await deps.reportOpsFailures(rows.map(opsFailureEvent));
    } catch {
      delivered = [];
    }
    // Only an explicit true counts; a missing flag keeps the row.
    const acknowledged = rows.filter((_, i) => delivered[i] === true);
    const kept = rows.length - acknowledged.length;
    if (kept > 0) {
      // Sentry did not take these, so this goes to the function log only.
      deps.log(
        `cron-watchdog: Sentry did not acknowledge ${kept} of ${rows.length} ops failures; kept for the next run`,
      );
    }
    if (acknowledged.length === 0)
      return { error: 'OPS_FAILURES_NOT_DELIVERED' };

    try {
      const { data, error } = await deps.deleteOpsFailures(
        acknowledged.map((row) => row.id),
      );
      if (error || data === null) throw new Error('OPS_FAILURES_DELETE_FAILED');
      return { reported: acknowledged.length, deleted: data, kept };
    } catch {
      await reportWatchdogProblem(
        'cron-watchdog could not delete reported ops failures',
        'ops-failures-delete-failed',
      );
      return { error: 'OPS_FAILURES_DELETE_FAILED' };
    }
  };

  /** Reports each job on its own, outside the report state, as before #620. */
  const reportDirectly = async (jobs: CronUnhealthyJob[]): Promise<void> => {
    for (const job of jobs) {
      await deps.reportMessage(
        sentryMessage(job),
        cronReportOptions(job.jobname, job.reason),
      );
    }
  };

  /**
   * Reports unhealthy jobs (#620). Lasting reasons and HTTP failures: only what
   * `fn_cron_watch_sync` returns, then the delivered ones are marked, so each
   * HTTP failure is one event (#858); a recovery is only logged. A jobname held
   * by more than one active job stays out of the sync: its HTTP failure is
   * reported directly every run inside the window, like one whose request id
   * is missing. When the sync fails, every unhealthy job is reported
   * directly (at-least-once).
   */
  const reportCronHealth = async (
    rows: CronHealthRow[],
    unhealthy: CronUnhealthyJob[],
    now: Date,
  ): Promise<void> => {
    const activeNames = rows.filter((row) => row.active).map((r) => r.jobname);
    const counts = new Map<string, number>();
    for (const name of activeNames)
      counts.set(name, (counts.get(name) ?? 0) + 1);
    const duplicates = [...counts.keys()]
      .filter((name) => (counts.get(name) ?? 0) > 1)
      .sort();
    for (const jobname of duplicates) {
      await deps.reportMessage(
        `cron-watchdog found more than one active pg_cron job named ${jobname}`,
        {
          fingerprint: ['cron-watchdog', 'duplicate-jobname', jobname],
          tags: { ...WATCHDOG_TAGS, 'cron.job': jobname },
        },
      );
    }

    // Only names held by one active job are synced, so each maps to one row.
    const activeByName = new Map(
      rows.filter((row) => row.active).map((row) => [row.jobname, row]),
    );
    // HTTP failures that go through the sync, by jobname (#858).
    const syncedHttp = new Map<
      string,
      { job: CronUnhealthyJob; failure: CronWatchHttpFailure; count: number }
    >();
    const direct = new Set<CronUnhealthyJob>();
    for (const job of unhealthy) {
      if (job.reason !== 'http-failed') continue;
      const row = activeByName.get(job.jobname);
      const requestId = row?.last_http_failed_request_id;
      if (counts.get(job.jobname) === 1 && typeof requestId === 'number') {
        syncedHttp.set(job.jobname, {
          job,
          failure: { request_id: requestId, created: job.httpFailedAt },
          count: row?.http_failures_unreported ?? 0,
        });
        continue;
      }
      direct.add(job);
      await deps.reportMessage(
        sentryMessage(job),
        cronReportOptions(job.jobname, job.reason),
      );
    }

    // From each row, not from `unhealthy`: a recent HTTP failure hides a
    // lasting condition there, and must not read as a recovery.
    const watchJobs: CronWatchJob[] = [...counts.keys()]
      .filter((name) => counts.get(name) === 1)
      .sort()
      .flatMap((jobname) => {
        const row = activeByName.get(jobname);
        return row
          ? [
              {
                jobname,
                jobid: row.jobid,
                reason: lastingCondition(row, now),
                http_failure: syncedHttp.get(jobname)?.failure ?? null,
              },
            ]
          : [];
      });

    let actions: CronWatchAction[];
    try {
      const { data, error } = await deps.syncCronWatch(watchJobs);
      if (error || !data) throw new Error('CRON_WATCH_SYNC_FAILED');
      actions = data;
    } catch {
      // The database error text is not forwarded.
      await reportWatchdogProblem(
        'cron-watchdog could not sync cron job state',
        'cron-watch-sync-failed',
      );
      await reportDirectly(unhealthy.filter((job) => !direct.has(job)));
      return;
    }

    // A report without observed_since (or an HTTP report without its request
    // id) breaks the sync contract: it is still sent, but not marked, so it
    // comes back on the next run.
    const reports: Array<{
      event: OpsFailureEvent;
      mark: CronWatchReport | null;
    }> = [];
    for (const {
      jobname,
      action,
      reason,
      observed_since,
      http_request_id,
    } of actions) {
      const since = typeof observed_since === 'string' ? observed_since : null;
      const http = syncedHttp.get(jobname);
      if (action === 'report' && isLastingReason(reason)) {
        reports.push({
          event: {
            message: sentryMessage({ jobname, reason }),
            ...cronReportOptions(jobname, reason),
            extra: {},
          },
          mark: since ? { jobname, reason, observed_since: since } : null,
        });
      } else if (action === 'report' && reason === 'http-failed' && http) {
        reports.push({
          event: {
            message: httpReportMessage(http.job, http.count),
            ...cronReportOptions(jobname, reason),
            extra: {},
          },
          mark:
            since && typeof http_request_id === 'number'
              ? {
                  jobname,
                  reason,
                  observed_since: since,
                  http_request_id,
                }
              : null,
        });
      } else if (action === 'clear') {
        deps.info(
          JSON.stringify({
            event: 'cron-watchdog.recovered',
            jobname,
            previous_reason: reason,
          }),
        );
      } else {
        deps.log(`cron-watchdog: ignored sync action ${action} for ${jobname}`);
      }
    }
    if (reports.length === 0) return;

    let delivered: boolean[] = [];
    try {
      delivered = await deps.reportCronReports(
        reports.map(({ event }) => event),
      );
    } catch {
      delivered = [];
    }
    // Only an explicit true counts; the rest are returned again by the next sync.
    const acknowledged: CronWatchReport[] = reports.flatMap(({ mark }, i) =>
      delivered[i] === true && mark ? [mark] : [],
    );
    if (acknowledged.length === 0) return;

    try {
      const { data, error } = await deps.markCronWatchReported(acknowledged);
      if (error || data === null) throw new Error('CRON_WATCH_MARK_FAILED');
      // Fewer rows than reports: their occurrence changed after the sync (an
      // overlapping run, #851), or observed_since no longer matches what the
      // sync returned; a mark that never matches would repeat every report.
      if (data < acknowledged.length) {
        deps.log(
          `cron-watchdog: recorded ${data} of ${acknowledged.length} delivered cron reports; the others changed after the sync and are not marked`,
        );
      }
    } catch {
      deps.log(
        `cron-watchdog: could not record ${acknowledged.length} delivered cron reports; they are sent again next run`,
      );
      await reportWatchdogProblem(
        'cron-watchdog could not record delivered cron reports',
        'cron-watch-mark-failed',
      );
    }
  };

  const check = async (): Promise<Response> => {
    const { data, error } = await deps.fetchCronHealth();
    if (error || !data) {
      // The database error text is not forwarded to the caller.
      throw new Error('CRON_HEALTH_RPC_FAILED');
    }

    const now = deps.now();
    const unhealthy = evaluateCronHealth(data, now);
    await reportCronHealth(data, unhealthy, now);
    const opsFailures = await drainOpsFailures();
    // The response lists only names, reasons, counts and codes, never error text.
    return json(
      {
        checked: data.length,
        unhealthy: unhealthy.map(({ jobname, reason }) => ({
          jobname,
          reason,
        })),
        opsFailures,
      },
      200,
    );
  };

  return async (req: Request): Promise<Response> => {
    if (!isAuthorizedCronRequest(req, deps.getCronSecret())) {
      await reportCronSecretMismatch(req, 'cron-watchdog', deps.reportMessage);
      return json({ error: 'CRON_UNAUTHORIZED' }, 401);
    }
    if (req.method !== 'POST') {
      return json({ error: 'METHOD_NOT_ALLOWED' }, 405);
    }

    try {
      return await deps.runMonitored(check);
    } catch (error) {
      deps.log(
        `cron-watchdog failed: ${error instanceof Error ? error.message : 'unknown error'}`,
      );
      return json({ error: 'INTERNAL_ERROR' }, 500);
    }
  };
}
