/**
 * Pure evaluation of pg_cron health for the cron-watchdog Edge Function.
 * See odd/tasks/sentry-observability.md (L12).
 */

export interface CronHealthRow {
  jobname: string;
  /** pg_cron jobid; a job recreated under the same name gets a new one (#852). */
  jobid: number;
  schedule: string;
  active: boolean;
  last_start: string | null;
  last_status: string | null;
  /** Time of the job's newest failed HTTP response (pg_net), if any. */
  last_http_failed_at: string | null;
  /** 'HTTP <code>', 'timed out', or the pg_net error message. */
  last_http_error: string | null;
  /**
   * When the watchdog first saw the job (`internal.cron_job_watch`), or null
   * when it never did or saw an earlier job with the same name (another
   * jobid, #852). Starts the grace of a job that never ran (#620).
   */
  first_seen_at: string | null;
  /** pg_net request id of the newest failed HTTP response, if any (#858). */
  last_http_failed_request_id: number | null;
  /**
   * Failed HTTP responses of the last day after the newest one Sentry accepted
   * (all of them when none was): how many calls an HTTP report stands for.
   */
  http_failures_unreported: number;
}

export type CronUnhealthyReason =
  'failed' | 'http-failed' | 'overdue' | 'unsupported-schedule';

export type CronUnhealthyJob =
  | {
      jobname: string;
      reason: Exclude<CronUnhealthyReason, 'http-failed'>;
    }
  | {
      jobname: string;
      reason: 'http-failed';
      httpError: string | null;
      httpFailedAt: string;
    };

const MINUTE_MS = 60_000;
const GRACE_MINUTES = 5;
/** The watchdog's own schedule (`*\/15 * * * *`, see index.ts). */
const WATCHDOG_INTERVAL_MINUTES = 15;
/**
 * How old an HTTP failure may be to be reported, checked against the
 * failure's own time on every run. The watch state (`internal.cron_job_watch`,
 * #858) stops a failure Sentry accepted from being reported again; one Sentry
 * rejected is retried on each run while it is younger than this window
 * (normally first seen under 15 minutes old, so at least 3 more tries) and
 * dropped after that. A late or skipped watchdog run still reports a failure,
 * and a failure from before a long outage is not reported.
 */
const HTTP_FAILURE_WINDOW_MINUTES = 4 * WATCHDOG_INTERVAL_MINUTES;

/** Interval in minutes for the supported schedule shapes, or null when unsupported. */
const intervalMinutes = (schedule: string): number | null => {
  const fields = schedule.trim().split(/\s+/);
  if (fields.length !== 5) return null;
  const [minute, hour, dayOfMonth, month, dayOfWeek] = fields;
  if (dayOfMonth !== '*' || month !== '*' || dayOfWeek !== '*') return null;

  // */N * * * *
  const everyN = minute.match(/^\*\/(\d{1,2})$/);
  if (everyN && hour === '*') {
    const n = Number(everyN[1]);
    return n >= 1 && n <= 59 ? n : null;
  }

  const fixedMinute = minute.match(/^\d{1,2}$/) && Number(minute) <= 59;
  if (!fixedMinute) return null;

  // M * * * *
  if (hour === '*') return 60;
  // M */N * * *
  const everyNHours = hour.match(/^\*\/(\d{1,2})$/);
  if (everyNHours) {
    const n = Number(everyNHours[1]);
    return n >= 1 && n <= 23 ? n * 60 : null;
  }
  // M H * * *
  if (hour.match(/^\d{1,2}$/) && Number(hour) <= 23) return 24 * 60;
  return null;
};

/** True when the watchdog can work out the interval of a pg_cron schedule. */
export const isSupportedSchedule = (schedule: string): boolean =>
  intervalMinutes(schedule) !== null;

/**
 * The lasting condition of a job, ignoring HTTP failures: 'failed',
 * 'unsupported-schedule', 'overdue', or null. A recent HTTP failure does not
 * end a lasting condition (#620).
 */
export const lastingCondition = (
  row: CronHealthRow,
  now: Date,
): 'failed' | 'unsupported-schedule' | 'overdue' | null => {
  if (row.last_status === 'failed') return 'failed';

  const interval = intervalMinutes(row.schedule);
  if (interval === null) return 'unsupported-schedule';

  const thresholdMs = (2 * interval + GRACE_MINUTES) * MINUTE_MS;
  // A job that never ran gets the same threshold from when the watchdog first
  // saw it, and none while it has not seen it yet (#620).
  const since = row.last_start ?? row.first_seen_at;
  if (!since) return null;
  return now.getTime() - new Date(since).getTime() > thresholdMs
    ? 'overdue'
    : null;
};

const classify = (row: CronHealthRow, now: Date): CronUnhealthyJob | null => {
  const { jobname } = row;
  if (row.last_status === 'failed') return { jobname, reason: 'failed' };

  if (
    row.last_http_failed_at &&
    now.getTime() - new Date(row.last_http_failed_at).getTime() <=
      HTTP_FAILURE_WINDOW_MINUTES * MINUTE_MS
  ) {
    return {
      jobname,
      reason: 'http-failed',
      httpError: row.last_http_error,
      httpFailedAt: row.last_http_failed_at,
    };
  }

  const reason = lastingCondition(row, now);
  return reason ? { jobname, reason } : null;
};

/**
 * Lists the active jobs whose latest run failed, whose newest HTTP failure is
 * within HTTP_FAILURE_WINDOW_MINUTES, that did not run within 2x their schedule
 * interval + 5 minutes (a job that never ran: of when the watchdog first saw
 * it; never while unseen), or whose schedule the watchdog cannot
 * interpret. One reason per job, in that order, ordered by jobname.
 */
export function evaluateCronHealth(
  rows: CronHealthRow[],
  now: Date,
): CronUnhealthyJob[] {
  return rows
    .filter((row) => row.active)
    .flatMap((row) => {
      const job = classify(row, now);
      return job ? [job] : [];
    })
    .sort((a, b) =>
      a.jobname < b.jobname ? -1 : a.jobname > b.jobname ? 1 : 0,
    );
}
