/**
 * @file supabase/functions/cron-watchdog/ops-failures.ts
 *
 * Reports `internal.ops_failures` through the report state of
 * `fn_ops_failures_sync` and `fn_ops_failures_mark_reported` (#913).
 */

import type { CronWatchdogDeps } from './handler.ts';

/**
 * One repeated ops failure to report, as `fn_ops_failures_sync` returns it
 * (#913): the `internal.ops_failures` rows of one source, code and subject,
 * folded together. failure_count is the rows since the last delivered report.
 */
export interface OpsFailureReport {
  source: string;
  code: string;
  subject: string;
  failure_count: number;
  first_seen_at: string;
  last_seen_at: string;
  context: unknown;
  reported_at: string | null;
}

/** A delivered report, as `fn_ops_failures_mark_reported` takes it. */
export interface OpsFailureMark {
  source: string;
  code: string;
  subject: string;
  failure_count: number;
  reported_at: string | null;
}

/** One Sentry error event for one ops failure or one cron report. */
export interface OpsFailureEvent {
  message: string;
  fingerprint: string[];
  tags: Record<string, string>;
  extra: Record<string, unknown>;
}

export type OpsFailuresOutcome =
  | { reported: number; marked: number; kept: number }
  | {
      error:
        | 'OPS_FAILURES_SYNC_FAILED'
        | 'OPS_FAILURES_NOT_DELIVERED'
        | 'OPS_FAILURES_MARK_FAILED';
    };

/**
 * At most this many failures per run; the rest wait for the next run (every
 * 15 minutes). The reporter sends them in chunks of 10 and waits up to 2 s for
 * each chunk, so a run stays well inside the job's 30 s pg_net timeout.
 */
export const OPS_FAILURES_BATCH = 25;

/** The database and Sentry calls the ops failure report needs. */
export type OpsFailuresDeps = Pick<
  CronWatchdogDeps,
  'syncOpsFailures' | 'reportOpsFailures' | 'markOpsFailuresReported' | 'log'
>;

const opsFailureEvent = (report: OpsFailureReport): OpsFailureEvent => ({
  message:
    report.failure_count > 1
      ? `ops failure: ${report.source} ${report.code} (${report.failure_count} occurrences since the last report)`
      : `ops failure: ${report.source} ${report.code}`,
  // One Sentry issue per source and code, however often it repeats.
  fingerprint: ['ops-failure', report.source, report.code],
  tags: { 'ops.source': report.source, 'ops.code': report.code },
  extra: {
    subject: report.subject,
    failure_count: report.failure_count,
    first_seen_at: report.first_seen_at,
    last_seen_at: report.last_seen_at,
    context: report.context,
  },
});

const opsFailureMark = (report: OpsFailureReport): OpsFailureMark => ({
  source: report.source,
  code: report.code,
  subject: report.subject,
  failure_count: report.failure_count,
  reported_at: report.reported_at,
});

/**
 * Reports the ops failures that `fn_ops_failures_sync` returns (new, or last
 * delivered 24 hours ago or more, with the rows since then) and marks only
 * the ones Sentry acknowledged, so a failure that repeats on every run
 * reaches Sentry once a day, not once per row (#913). Never throws: a failure
 * here must not fail the health report. An unmarked report is returned again
 * on the next run, into the same Sentry issue (fingerprint).
 */
export const drainOpsFailures = async (
  deps: OpsFailuresDeps,
  reportWatchdogProblem: (
    message: string,
    fingerprint: string,
  ) => Promise<void>,
): Promise<OpsFailuresOutcome> => {
  let reports: OpsFailureReport[];
  try {
    const { data, error } = await deps.syncOpsFailures(OPS_FAILURES_BATCH);
    if (error || !data) throw new Error('OPS_FAILURES_SYNC_FAILED');
    reports = data;
  } catch {
    // The database error text is not forwarded.
    await reportWatchdogProblem(
      'cron-watchdog could not sync ops failures',
      'ops-failures-sync-failed',
    );
    return { error: 'OPS_FAILURES_SYNC_FAILED' };
  }
  if (reports.length === 0) return { reported: 0, marked: 0, kept: 0 };

  let delivered: boolean[] = [];
  try {
    delivered = await deps.reportOpsFailures(reports.map(opsFailureEvent));
  } catch {
    delivered = [];
  }
  // Only an explicit true counts; a missing flag leaves the report unmarked.
  const acknowledged = reports.filter((_, i) => delivered[i] === true);
  const kept = reports.length - acknowledged.length;
  if (kept > 0) {
    // Sentry did not take these, so this goes to the function log only.
    deps.log(
      `cron-watchdog: Sentry did not acknowledge ${kept} of ${reports.length} ops failures; kept for the next run`,
    );
  }
  if (acknowledged.length === 0) return { error: 'OPS_FAILURES_NOT_DELIVERED' };

  try {
    const { data, error } = await deps.markOpsFailuresReported(
      acknowledged.map(opsFailureMark),
    );
    if (error || data === null) throw new Error('OPS_FAILURES_MARK_FAILED');
    return { reported: acknowledged.length, marked: data, kept };
  } catch {
    await reportWatchdogProblem(
      'cron-watchdog could not record reported ops failures',
      'ops-failures-mark-failed',
    );
    return { error: 'OPS_FAILURES_MARK_FAILED' };
  }
};
