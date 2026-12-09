import { describe, expect, it } from 'bun:test';

import {
  createCronWatchdogHandler,
  type CronWatchAction,
  type CronWatchdogDeps,
  type CronWatchJob,
  type CronWatchReport,
  type OpsFailureEvent,
  type OpsFailureMark,
  type OpsFailureReport,
} from './handler';
import type { CronHealthRow } from './health';

const NOW = new Date('2026-10-21T12:00:00.000Z');
const SECRET = 'expected-secret';

const healthyRow = (jobname: string, jobid = 1): CronHealthRow => ({
  jobname,
  jobid,
  schedule: '*/5 * * * *',
  active: true,
  last_start: new Date(NOW.getTime() - 60_000).toISOString(),
  last_status: 'succeeded',
  last_http_failed_at: null,
  last_http_error: null,
  first_seen_at: null,
  last_http_failed_request_id: null,
  http_failures_unreported: 0,
});

const minutesAgo = (minutes: number): string =>
  new Date(NOW.getTime() - minutes * 60_000).toISOString();

/** One internal.ops_failures row, as a writer inserts it. */
interface OpsRow {
  source: string;
  code: string;
  context: Record<string, unknown>;
  occurred_at: string;
}

interface OpsFailureOptions {
  /** Rows waiting in internal.ops_failures before the first run. */
  rows?: OpsRow[];
  /** Replaces the fake fn_ops_failures_sync result (an error). */
  syncResult?: {
    data: OpsFailureReport[] | null;
    error: { message: string } | null;
  };
  syncThrows?: boolean;
  /** Per event, whether Sentry acknowledged it (a boolean applies to all). */
  delivered?: boolean | boolean[];
  reportThrows?: boolean;
  markResult?: { data: number | null; error: { message: string } | null };
  markThrows?: boolean;
}

const OPS_SUBJECT_KEYS = [
  'shipment_id',
  'dispute_id',
  'order_id',
  'seller_id',
  'product_id',
  'target_id',
];
const HOUR_MS = 3_600_000;

/**
 * In-memory fn_ops_failures_sync and fn_ops_failures_mark_reported (#913),
 * pinned against the SQL by supabase/tests/database/ops_failure_watch.test.sql:
 * sync folds the rows by (source, code, subject), drops a fully reported
 * failure quiet for a day, and returns the unreported ones never delivered or
 * delivered 24 hours ago or more; mark is a compare-and-set on reported_at.
 */
function fakeOpsWatch(rows: OpsRow[]) {
  const pending = [...rows];
  const state = new Map<string, OpsFailureReport>();
  let offsetHours = 0;
  const clock = () => new Date(NOW.getTime() + offsetHours * HOUR_MS);
  const subjectOf = (context: Record<string, unknown>) => {
    const key = OPS_SUBJECT_KEYS.find(
      (k) => typeof context[k] === 'string' || typeof context[k] === 'number',
    );
    return key ? `${key}:${String(context[key])}` : '';
  };
  const sync = (limit: number): OpsFailureReport[] => {
    for (const row of pending.splice(0)) {
      const subject = subjectOf(row.context);
      const key = [row.source, row.code, subject].join('|');
      const stored = state.get(key);
      if (!stored) {
        state.set(key, {
          source: row.source,
          code: row.code,
          subject,
          failure_count: 1,
          first_seen_at: row.occurred_at,
          last_seen_at: row.occurred_at,
          context: row.context,
          reported_at: null,
        });
      } else {
        stored.failure_count += 1;
        if (row.occurred_at >= stored.last_seen_at) {
          stored.last_seen_at = row.occurred_at;
          stored.context = row.context;
        }
      }
    }
    const now = clock().getTime();
    for (const [key, failure] of state) {
      if (
        failure.failure_count === 0 &&
        Date.parse(failure.last_seen_at) < now - 24 * HOUR_MS
      )
        state.delete(key);
    }
    return [...state.values()]
      .filter(
        (f) =>
          f.failure_count > 0 &&
          (f.reported_at === null ||
            Date.parse(f.reported_at) <= now - 24 * HOUR_MS),
      )
      .sort((a, b) => a.first_seen_at.localeCompare(b.first_seen_at))
      .slice(0, limit)
      .map((f) => ({ ...f }));
  };
  const mark = (marks: OpsFailureMark[]): number => {
    let updated = 0;
    for (const m of marks) {
      const stored = state.get([m.source, m.code, m.subject].join('|'));
      if (!stored || stored.reported_at !== m.reported_at) continue;
      stored.reported_at = clock().toISOString();
      stored.failure_count = Math.max(
        stored.failure_count - m.failure_count,
        0,
      );
      updated += 1;
    }
    return updated;
  };
  return {
    sync,
    mark,
    add: (more: OpsRow[]) => pending.push(...more),
    advance: (hours: number) => {
      offsetHours += hours;
    },
    clock,
  };
}

interface CronWatchOptions {
  /** Replaces the fake fn_cron_watch_sync result (an error, or bad data). */
  syncResult?: {
    data: CronWatchAction[] | null;
    error: { message: string } | null;
  };
  syncThrows?: boolean;
  /** Per cron report, whether Sentry acknowledged it (a boolean applies to all). */
  delivered?: boolean | boolean[];
  markResult?: { data: number | null; error: { message: string } | null };
  markThrows?: boolean;
  /**
   * fetchCronHealth fills first_seen_at from the fake state, like the join in
   * fn_cron_health: only for a stored row with the same jobid (#852).
   */
  joinHealth?: boolean;
}

/** observed_since of the fake's nth occurrence (the clock does not move). */
const SINCE = (n: number): string =>
  new Date(NOW.getTime() + n * 1000).toISOString();

interface FakeWatchRow {
  jobid: number;
  firstSeen: string;
  observedReason: string | null;
  observedSince: string | null;
  reportedAt: string | null;
  /** Newest HTTP failure Sentry accepted (#858). */
  httpReportedRequestId?: number | null;
  httpReportedCreated?: string | null;
}

/**
 * In-memory fake of internal.cron_job_watch with the contract of
 * fn_cron_watch_sync and fn_cron_watch_mark_reported (no 24 h reminder: the
 * clock does not move in these tests; pgTAP covers it). A changed reason is a
 * new occurrence with its own observed_since (SINCE(n)) and nothing delivered
 * (#853); a mark sets reported_at only while the row holds the occurrence it
 * names (compare-and-set, #851). A changed jobid restarts the row (#852):
 * first_seen_at = now, no occurrence, no delivered HTTP failure, no 'clear'.
 * An HTTP failure (#858) is reported while its (request_id, created) differs
 * from the delivered one and is not older; its mark only moves forward.
 */
function fakeCronWatch() {
  const rows = new Map<string, FakeWatchRow>();
  let occurrences = 0;
  const newer = (
    created: string,
    requestId: number,
    row: FakeWatchRow,
  ): boolean => {
    if (!row.httpReportedCreated) return true;
    const a = Date.parse(created);
    const b = Date.parse(row.httpReportedCreated);
    return a > b || (a === b && requestId !== row.httpReportedRequestId);
  };
  const sync = (jobs: CronWatchJob[]): CronWatchAction[] => {
    const listed = new Set(jobs.map((job) => job.jobname));
    for (const jobname of [...rows.keys()])
      if (!listed.has(jobname)) rows.delete(jobname);
    const actions: CronWatchAction[] = [];
    for (const { jobname, jobid, reason, http_failure } of jobs) {
      let row = rows.get(jobname);
      if (!row || row.jobid !== jobid) {
        row = {
          jobid,
          firstSeen: NOW.toISOString(),
          observedReason: null,
          observedSince: null,
          reportedAt: null,
        };
        rows.set(jobname, row);
      }
      if (reason !== null && row.observedReason !== reason) {
        occurrences += 1;
        row.observedReason = reason;
        row.observedSince = SINCE(occurrences);
        row.reportedAt = null;
      }
      if (reason === null && row.observedReason !== null) {
        actions.push({
          jobname,
          action: 'clear',
          reason: row.observedReason,
          observed_since: null,
          http_request_id: null,
        });
        row.observedReason = null;
        row.observedSince = null;
        row.reportedAt = null;
      } else if (row.observedReason !== null && row.reportedAt === null) {
        actions.push({
          jobname,
          action: 'report',
          reason: row.observedReason,
          observed_since: row.observedSince,
          http_request_id: null,
        });
      }
      if (
        http_failure &&
        newer(http_failure.created, http_failure.request_id, row)
      ) {
        actions.push({
          jobname,
          action: 'report',
          reason: 'http-failed',
          observed_since: http_failure.created,
          http_request_id: http_failure.request_id,
        });
      }
    }
    const key = (a: CronWatchAction) =>
      `${a.jobname}\u0000${a.action}\u0000${a.reason ?? ''}`;
    return actions.sort((a, b) => (key(a) < key(b) ? -1 : 1));
  };
  const mark = (jobs: CronWatchReport[]): number => {
    let updated = 0;
    for (const report of jobs) {
      const row = rows.get(report.jobname);
      if (!row) continue;
      if (report.reason === 'http-failed') {
        if (!newer(report.observed_since, report.http_request_id, row))
          continue;
        row.httpReportedRequestId = report.http_request_id;
        row.httpReportedCreated = report.observed_since;
        updated += 1;
        continue;
      }
      if (
        row.observedReason !== report.reason ||
        row.observedSince !== report.observed_since
      )
        continue;
      row.reportedAt = NOW.toISOString();
      updated += 1;
    }
    return updated;
  };
  const join = (healthRows: CronHealthRow[]): CronHealthRow[] =>
    healthRows.map((row) => {
      const stored = rows.get(row.jobname);
      return {
        ...row,
        first_seen_at:
          stored && stored.jobid === row.jobid ? stored.firstSeen : null,
      };
    });
  return { rows, sync, mark, join };
}

function setup(
  rpcResult: {
    data: CronHealthRow[] | null;
    error: { message: string } | null;
  },
  secret: string | undefined = SECRET,
  ops: OpsFailureOptions = {},
  watch: CronWatchOptions = {},
) {
  let health = rpcResult;
  const messages: Array<{
    message: string;
    fingerprint: string[];
    tags: Record<string, string>;
  }> = [];
  const logs: string[] = [];
  const infos: string[] = [];
  const fake = fakeCronWatch();
  const syncCalls: CronWatchJob[][] = [];
  const markCalls: CronWatchReport[][] = [];
  const markResults: Array<number | null> = [];
  const cronReportBatches: OpsFailureEvent[][] = [];
  let cronDelivered = watch.delivered;
  // Runs inside the report step, while the run waits for Sentry.
  let onReport: (() => Promise<void>) | undefined;
  let rpcCalls = 0;
  let monitorRuns = 0;
  const opsFake = fakeOpsWatch(ops.rows ?? []);
  let opsDelivered = ops.delivered;
  const opsSyncLimits: number[] = [];
  const reportedBatches: OpsFailureEvent[][] = [];
  const opsMarkCalls: OpsFailureMark[][] = [];
  const deps: CronWatchdogDeps = {
    getCronSecret: () => secret,
    now: () => NOW,
    fetchCronHealth: async () => {
      rpcCalls += 1;
      return watch.joinHealth && health.data
        ? { data: fake.join(health.data), error: null }
        : health;
    },
    reportMessage: async (message, options) => {
      messages.push({ message, ...options });
    },
    syncCronWatch: async (jobs) => {
      syncCalls.push(jobs);
      if (watch.syncThrows) throw new Error('network down');
      return watch.syncResult ?? { data: fake.sync(jobs), error: null };
    },
    reportCronReports: async (events) => {
      cronReportBatches.push(events);
      const hook = onReport;
      if (hook) await hook();
      const delivered = cronDelivered ?? true;
      const flags = Array.isArray(delivered)
        ? delivered
        : events.map(() => delivered);
      // What reaches Sentry also shows up in `messages`.
      events.forEach(({ message, fingerprint, tags }) =>
        messages.push({ message, fingerprint, tags }),
      );
      return flags;
    },
    markCronWatchReported: async (jobs) => {
      markCalls.push(jobs);
      if (watch.markThrows) throw new Error('network down');
      const result = watch.markResult ?? {
        data: fake.mark(jobs),
        error: null,
      };
      markResults.push(result.data);
      return result;
    },
    syncOpsFailures: async (limit) => {
      opsSyncLimits.push(limit);
      if (ops.syncThrows) throw new Error('network down');
      return ops.syncResult ?? { data: opsFake.sync(limit), error: null };
    },
    reportOpsFailures: async (events) => {
      reportedBatches.push(events);
      if (ops.reportThrows) throw new Error('sentry down');
      const delivered = opsDelivered ?? true;
      return Array.isArray(delivered) ? delivered : events.map(() => delivered);
    },
    markOpsFailuresReported: async (marks) => {
      opsMarkCalls.push(marks);
      if (ops.markThrows) throw new Error('network down');
      return ops.markResult ?? { data: opsFake.mark(marks), error: null };
    },
    runMonitored: async (fn) => {
      monitorRuns += 1;
      return fn();
    },
    log: (message) => logs.push(message),
    info: (message) => infos.push(message),
  };
  return {
    handler: createCronWatchdogHandler(deps),
    setHealth: (rows: CronHealthRow[]) => {
      health = { data: rows, error: null };
    },
    setDelivered: (delivered: boolean | boolean[]) => {
      cronDelivered = delivered;
    },
    setOnReport: (hook: (() => Promise<void>) | undefined) => {
      onReport = hook;
    },
    watchRows: fake.rows,
    syncCalls,
    markCalls,
    markResults,
    cronReportBatches,
    infos,
    messages,
    logs,
    reportedBatches,
    opsMarkCalls,
    opsSyncLimits,
    addOpsRows: opsFake.add,
    advanceOps: opsFake.advance,
    setOpsDelivered: (delivered: boolean | boolean[]) => {
      opsDelivered = delivered;
    },
    rpcCalls: () => rpcCalls,
    monitorRuns: () => monitorRuns,
  };
}

/** A row written `ago` minutes before NOW. */
const opsRow = (
  source: string,
  code: string,
  context: Record<string, unknown>,
  ago: number,
): OpsRow => ({ source, code, context, occurred_at: minutesAgo(ago) });

const post = (headers: Record<string, string> = {}) =>
  new Request('https://example.test/cron-watchdog', {
    method: 'POST',
    headers,
  });

describe('cron-watchdog handler', () => {
  it('returns 401 without calling the RPC or reporting when the secret header is missing', async () => {
    const ctx = setup({ data: [], error: null });
    const response = await ctx.handler(post());

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: 'CRON_UNAUTHORIZED' });
    expect(ctx.rpcCalls()).toBe(0);
    expect(ctx.monitorRuns()).toBe(0);
    expect(ctx.messages).toHaveLength(0);
  });

  it('returns 401 without calling the RPC and reports the mismatch when the secret is wrong', async () => {
    const ctx = setup({ data: [], error: null });
    const response = await ctx.handler(post({ 'x-cron-secret': 'nope' }));

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: 'CRON_UNAUTHORIZED' });
    expect(ctx.rpcCalls()).toBe(0);
    expect(ctx.monitorRuns()).toBe(0);
    expect(ctx.messages).toEqual([
      {
        message: 'cron-watchdog cron secret mismatch',
        fingerprint: ['cron-secret-mismatch', 'cron-watchdog'],
        tags: { edge_function: 'cron-watchdog' },
      },
    ]);
  });

  it('refuses a secret that only shares a prefix with CRON_SECRET', async () => {
    const ctx = setup({ data: [], error: null });
    const response = await ctx.handler(
      post({ 'x-cron-secret': `${SECRET}-extra` }),
    );

    expect(response.status).toBe(401);
    expect(ctx.rpcCalls()).toBe(0);
  });

  it('still returns 401 when the mismatch report fails', async () => {
    let rpcCalls = 0;
    const handler = createCronWatchdogHandler({
      getCronSecret: () => SECRET,
      now: () => NOW,
      fetchCronHealth: async () => {
        rpcCalls += 1;
        return { data: [], error: null };
      },
      reportMessage: async () => {
        throw new Error('Sentry down');
      },
      runMonitored: async (fn) => fn(),
      log: () => undefined,
    });
    const response = await handler(post({ 'x-cron-secret': 'nope' }));

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: 'CRON_UNAUTHORIZED' });
    expect(rpcCalls).toBe(0);
  });

  it('returns 401 when CRON_SECRET is not configured, even with an empty header', async () => {
    const ctx = setup({ data: [], error: null }, undefined);
    const response = await ctx.handler(post({ 'x-cron-secret': '' }));

    expect(response.status).toBe(401);
    expect(ctx.rpcCalls()).toBe(0);
  });

  it('returns 500 when the RPC fails, without leaking the error text', async () => {
    const ctx = setup({
      data: null,
      error: { message: 'permission denied for schema cron' },
    });
    const response = await ctx.handler(post({ 'x-cron-secret': SECRET }));

    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain('permission denied');
    expect(ctx.messages).toHaveLength(0);
    expect(ctx.opsSyncLimits).toEqual([]);
  });

  it('returns 200 with an empty list and sends nothing to Sentry when healthy', async () => {
    const ctx = setup({
      data: [healthyRow('a'), healthyRow('b')],
      error: null,
    });
    const response = await ctx.handler(post({ 'x-cron-secret': SECRET }));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      checked: 2,
      unhealthy: [],
      opsFailures: { reported: 0, marked: 0, kept: 0 },
    });
    expect(ctx.messages).toHaveLength(0);
    expect(ctx.rpcCalls()).toBe(1);
  });

  it('reports one Sentry message per unhealthy job and lists them in the response', async () => {
    const rows: CronHealthRow[] = [
      { ...healthyRow('zz-fail'), last_status: 'failed' },
      healthyRow('ok-job'),
      { ...healthyRow('weekly'), schedule: '0 9 * * 1' },
    ];
    const ctx = setup({ data: rows, error: null });
    const response = await ctx.handler(post({ 'x-cron-secret': SECRET }));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      checked: 3,
      unhealthy: [
        { jobname: 'weekly', reason: 'unsupported-schedule' },
        { jobname: 'zz-fail', reason: 'failed' },
      ],
      opsFailures: { reported: 0, marked: 0, kept: 0 },
    });
    expect(ctx.messages).toEqual([
      {
        message: 'cron weekly unsupported-schedule',
        fingerprint: ['cron-unhealthy', 'weekly', 'unsupported-schedule'],
        tags: { 'cron.job': 'weekly', 'cron.reason': 'unsupported-schedule' },
      },
      {
        message: 'cron zz-fail failed',
        fingerprint: ['cron-unhealthy', 'zz-fail', 'failed'],
        tags: { 'cron.job': 'zz-fail', 'cron.reason': 'failed' },
      },
    ]);
  });

  it('reports a recent HTTP failure with its error and time, and lists only its reason in the response', async () => {
    const rows: CronHealthRow[] = [
      {
        ...healthyRow('dispatch-push'),
        last_http_failed_at: minutesAgo(2),
        last_http_error: 'HTTP 503',
        last_http_failed_request_id: 501,
        http_failures_unreported: 1,
      },
      {
        ...healthyRow('old-failure'),
        last_http_failed_at: minutesAgo(90),
        last_http_error: 'HTTP 500',
        last_http_failed_request_id: 502,
        http_failures_unreported: 1,
      },
    ];
    const ctx = setup({ data: rows, error: null });
    const response = await ctx.handler(post({ 'x-cron-secret': SECRET }));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      checked: 2,
      unhealthy: [{ jobname: 'dispatch-push', reason: 'http-failed' }],
      opsFailures: { reported: 0, marked: 0, kept: 0 },
    });
    expect(ctx.messages).toEqual([
      {
        message: `cron dispatch-push http-failed: HTTP 503 at ${minutesAgo(2)}`,
        fingerprint: ['cron-unhealthy', 'dispatch-push', 'http-failed'],
        tags: { 'cron.job': 'dispatch-push', 'cron.reason': 'http-failed' },
      },
    ]);
  });

  it('removes URLs from the HTTP error it reports', async () => {
    const rows: CronHealthRow[] = [
      {
        ...healthyRow('purge'),
        last_http_failed_at: minutesAgo(1),
        last_http_error:
          'Could not resolve https://abc.supabase.co/functions/v1/purge?key=s3cret now',
        last_http_failed_request_id: 503,
        http_failures_unreported: 1,
      },
    ];
    const ctx = setup({ data: rows, error: null });
    await ctx.handler(post({ 'x-cron-secret': SECRET }));

    expect(ctx.messages.map((m) => m.message)).toEqual([
      `cron purge http-failed: Could not resolve [url] now at ${minutesAgo(1)}`,
    ]);
  });

  it('keeps the failed, overdue and unsupported-schedule reports unchanged', async () => {
    const oldHttpFailure = {
      last_http_failed_at: minutesAgo(61),
      last_http_error: 'HTTP 500',
    };
    const rows: CronHealthRow[] = [
      { ...healthyRow('a-failed'), ...oldHttpFailure, last_status: 'failed' },
      {
        ...healthyRow('b-late'),
        ...oldHttpFailure,
        last_start: minutesAgo(16),
      },
      { ...healthyRow('c-weekly'), ...oldHttpFailure, schedule: '0 9 * * 1' },
    ];
    const ctx = setup({ data: rows, error: null });
    const response = await ctx.handler(post({ 'x-cron-secret': SECRET }));

    expect(await response.json()).toEqual({
      checked: 3,
      unhealthy: [
        { jobname: 'a-failed', reason: 'failed' },
        { jobname: 'b-late', reason: 'overdue' },
        { jobname: 'c-weekly', reason: 'unsupported-schedule' },
      ],
      opsFailures: { reported: 0, marked: 0, kept: 0 },
    });
    expect(ctx.messages.map((m) => m.message)).toEqual([
      'cron a-failed failed',
      'cron b-late overdue',
      'cron c-weekly unsupported-schedule',
    ]);
    expect(ctx.messages.map((m) => m.fingerprint)).toEqual([
      ['cron-unhealthy', 'a-failed', 'failed'],
      ['cron-unhealthy', 'b-late', 'overdue'],
      ['cron-unhealthy', 'c-weekly', 'unsupported-schedule'],
    ]);
  });

  it('never includes schedules, commands or run messages in the response', async () => {
    const leaky = {
      ...healthyRow('zz-fail'),
      last_status: 'failed',
      command: 'select vault.secret',
      return_message: 'ERROR: secret detail',
    } as CronHealthRow;
    const ctx = setup({ data: [leaky], error: null });
    const body = await (
      await ctx.handler(post({ 'x-cron-secret': SECRET }))
    ).text();

    expect(body).not.toContain('*/5');
    expect(body).not.toContain('vault');
    expect(body).not.toContain('secret detail');
  });

  it('rejects non-POST methods with 405 before touching the RPC', async () => {
    const ctx = setup({ data: [], error: null });
    const response = await ctx.handler(
      new Request('https://example.test/cron-watchdog', {
        method: 'GET',
        headers: { 'x-cron-secret': SECRET },
      }),
    );

    expect(response.status).toBe(405);
    expect(ctx.rpcCalls()).toBe(0);
    expect(ctx.opsSyncLimits).toEqual([]);
  });
});

describe('cron-watchdog ops failures (fn_ops_failures_sync, #913)', () => {
  const authorized = () => post({ 'x-cron-secret': SECRET });
  const failedJob = (): CronHealthRow => ({
    ...healthyRow('zz-fail'),
    last_status: 'failed',
  });

  it('reports each failure the sync returns as one Sentry event after the health report, then marks the delivered ones', async () => {
    const ctx = setup({ data: [failedJob()], error: null }, SECRET, {
      rows: [
        opsRow('fn_notify_held_payouts', 'P0001', { shipment_id: 's-1' }, 50),
        opsRow('fn_notify_held_payouts', 'P0001', { shipment_id: 's-1' }, 40),
        opsRow(
          'fn_notify_held_payouts',
          'P0001',
          { shipment_id: 's-1', error: 'boom' },
          30,
        ),
        opsRow('fn_update_product_fts', '22001', {}, 20),
      ],
    });
    const response = await ctx.handler(authorized());

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      checked: 1,
      unhealthy: [{ jobname: 'zz-fail', reason: 'failed' }],
      opsFailures: { reported: 2, marked: 2, kept: 0 },
    });
    expect(ctx.messages.map((m) => m.message)).toEqual(['cron zz-fail failed']);
    expect(ctx.opsSyncLimits).toEqual([25]);
    expect(ctx.reportedBatches).toEqual([
      [
        {
          message:
            'ops failure: fn_notify_held_payouts P0001 (3 occurrences since the last report)',
          fingerprint: ['ops-failure', 'fn_notify_held_payouts', 'P0001'],
          tags: {
            'ops.source': 'fn_notify_held_payouts',
            'ops.code': 'P0001',
          },
          extra: {
            subject: 'shipment_id:s-1',
            failure_count: 3,
            first_seen_at: minutesAgo(50),
            last_seen_at: minutesAgo(30),
            context: { shipment_id: 's-1', error: 'boom' },
          },
        },
        {
          message: 'ops failure: fn_update_product_fts 22001',
          fingerprint: ['ops-failure', 'fn_update_product_fts', '22001'],
          tags: { 'ops.source': 'fn_update_product_fts', 'ops.code': '22001' },
          extra: {
            subject: '',
            failure_count: 1,
            first_seen_at: minutesAgo(20),
            last_seen_at: minutesAgo(20),
            context: {},
          },
        },
      ],
    ]);
    expect(ctx.opsMarkCalls).toEqual([
      [
        {
          source: 'fn_notify_held_payouts',
          code: 'P0001',
          subject: 'shipment_id:s-1',
          failure_count: 3,
          reported_at: null,
        },
        {
          source: 'fn_update_product_fts',
          code: '22001',
          subject: '',
          failure_count: 1,
          reported_at: null,
        },
      ],
    ]);
  });

  it('reports a failure that repeats on every run once, then once a day with the count since the last report', async () => {
    const repeat = () =>
      opsRow('fn_notify_held_payouts', 'P0001', { shipment_id: 's-1' }, 1);
    const ctx = setup({ data: [], error: null }, SECRET, { rows: [repeat()] });

    await ctx.handler(authorized());
    // The same notice fails on every hourly run for the next 23 hours.
    for (let hour = 1; hour < 24; hour += 1) {
      ctx.advanceOps(1);
      ctx.addOpsRows([repeat()]);
      const response = await ctx.handler(authorized());
      expect((await response.json()).opsFailures).toEqual({
        reported: 0,
        marked: 0,
        kept: 0,
      });
    }
    expect(ctx.reportedBatches.flat().map((e) => e.message)).toEqual([
      'ops failure: fn_notify_held_payouts P0001',
    ]);

    ctx.advanceOps(1);
    ctx.addOpsRows([repeat()]);
    await ctx.handler(authorized());

    expect(ctx.reportedBatches.flat().map((e) => e.message)).toEqual([
      'ops failure: fn_notify_held_payouts P0001',
      'ops failure: fn_notify_held_payouts P0001 (24 occurrences since the last report)',
    ]);
  });

  it('reports a new subject of the same source and code at once', async () => {
    const ctx = setup({ data: [], error: null }, SECRET, {
      rows: [
        opsRow('fn_notify_held_payouts', 'P0001', { shipment_id: 's-1' }, 1),
      ],
    });
    await ctx.handler(authorized());
    ctx.addOpsRows([
      opsRow('fn_notify_held_payouts', 'P0001', { shipment_id: 's-1' }, 1),
      opsRow('fn_notify_held_payouts', 'P0001', { shipment_id: 's-2' }, 1),
    ]);
    await ctx.handler(authorized());

    expect(
      ctx.reportedBatches.map((batch) => batch.map((e) => e.extra.subject)),
    ).toEqual([['shipment_id:s-1'], ['shipment_id:s-2']]);
  });

  it('sends nothing to Sentry and marks nothing when there are no failures', async () => {
    const ctx = setup({ data: [healthyRow('a')], error: null });
    const response = await ctx.handler(authorized());

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      checked: 1,
      unhealthy: [],
      opsFailures: { reported: 0, marked: 0, kept: 0 },
    });
    expect(ctx.opsSyncLimits).toEqual([25]);
    expect(ctx.reportedBatches).toEqual([]);
    expect(ctx.opsMarkCalls).toEqual([]);
    expect(ctx.messages).toEqual([]);
  });

  it('reports a sync error to Sentry without its text and still returns the health report', async () => {
    const ctx = setup({ data: [failedJob()], error: null }, SECRET, {
      syncResult: {
        data: null,
        error: { message: 'permission denied for function x' },
      },
    });
    const response = await ctx.handler(authorized());
    const body = await response.text();

    expect(response.status).toBe(200);
    expect(JSON.parse(body)).toEqual({
      checked: 1,
      unhealthy: [{ jobname: 'zz-fail', reason: 'failed' }],
      opsFailures: { error: 'OPS_FAILURES_SYNC_FAILED' },
    });
    expect(body).not.toContain('permission denied');
    expect(ctx.messages).toEqual([
      {
        message: 'cron zz-fail failed',
        fingerprint: ['cron-unhealthy', 'zz-fail', 'failed'],
        tags: { 'cron.job': 'zz-fail', 'cron.reason': 'failed' },
      },
      {
        message: 'cron-watchdog could not sync ops failures',
        fingerprint: ['ops-failures-sync-failed'],
        tags: { edge_function: 'cron-watchdog' },
      },
    ]);
    expect(ctx.reportedBatches).toEqual([]);
    expect(ctx.opsMarkCalls).toEqual([]);
  });

  it('treats a sync call that throws like a sync error', async () => {
    const ctx = setup({ data: [], error: null }, SECRET, { syncThrows: true });
    const response = await ctx.handler(authorized());

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      checked: 0,
      unhealthy: [],
      opsFailures: { error: 'OPS_FAILURES_SYNC_FAILED' },
    });
    expect(ctx.messages.map((m) => m.fingerprint)).toEqual([
      ['ops-failures-sync-failed'],
    ]);
  });

  it('marks only the failures Sentry acknowledged; the others come back on the next run', async () => {
    const ctx = setup({ data: [], error: null }, SECRET, {
      rows: [
        opsRow('fn_a', 'A', {}, 3),
        opsRow('fn_b', 'B', {}, 2),
        opsRow('fn_c', 'C', {}, 1),
      ],
      delivered: [true, false, true],
    });
    const response = await ctx.handler(authorized());

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      checked: 0,
      unhealthy: [],
      opsFailures: { reported: 2, marked: 2, kept: 1 },
    });
    expect(ctx.opsMarkCalls.map((marks) => marks.map((m) => m.source))).toEqual(
      [['fn_a', 'fn_c']],
    );
    expect(ctx.logs).toEqual([
      'cron-watchdog: Sentry did not acknowledge 1 of 3 ops failures; kept for the next run',
    ]);

    ctx.setOpsDelivered(true);
    await ctx.handler(authorized());
    expect(ctx.reportedBatches[1].map((e) => e.message)).toEqual([
      'ops failure: fn_b B',
    ]);
  });

  it('marks nothing when Sentry acknowledges none of them (429, 5xx, dropped or no answer)', async () => {
    const ctx = setup({ data: [], error: null }, SECRET, {
      rows: [opsRow('fn_refresh_seller_stats', 'P0001', {}, 3)],
      delivered: false,
    });
    const response = await ctx.handler(authorized());

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      checked: 0,
      unhealthy: [],
      opsFailures: { error: 'OPS_FAILURES_NOT_DELIVERED' },
    });
    expect(ctx.reportedBatches).toHaveLength(1);
    expect(ctx.opsMarkCalls).toEqual([]);
    expect(ctx.logs).toEqual([
      'cron-watchdog: Sentry did not acknowledge 1 of 1 ops failures; kept for the next run',
    ]);
  });

  it('marks nothing when the reporter throws', async () => {
    const ctx = setup({ data: [], error: null }, SECRET, {
      rows: [opsRow('fn_x', 'X', {}, 3)],
      reportThrows: true,
    });
    const response = await ctx.handler(authorized());

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      checked: 0,
      unhealthy: [],
      opsFailures: { error: 'OPS_FAILURES_NOT_DELIVERED' },
    });
    expect(ctx.opsMarkCalls).toEqual([]);
  });

  it('reports a mark error to Sentry without its text and still returns the health report', async () => {
    const ctx = setup({ data: [], error: null }, SECRET, {
      rows: [opsRow('fn_x', 'X', {}, 4)],
      markResult: {
        data: null,
        error: { message: 'permission denied secret' },
      },
    });
    const response = await ctx.handler(authorized());
    const body = await response.text();

    expect(response.status).toBe(200);
    expect(JSON.parse(body)).toEqual({
      checked: 0,
      unhealthy: [],
      opsFailures: { error: 'OPS_FAILURES_MARK_FAILED' },
    });
    expect(body).not.toContain('permission denied');
    expect(ctx.opsMarkCalls).toHaveLength(1);
    expect(ctx.messages).toEqual([
      {
        message: 'cron-watchdog could not record reported ops failures',
        fingerprint: ['ops-failures-mark-failed'],
        tags: { edge_function: 'cron-watchdog' },
      },
    ]);
  });

  it('treats a mark call that throws like a mark error', async () => {
    const ctx = setup({ data: [], error: null }, SECRET, {
      rows: [opsRow('fn_x', 'X', {}, 4)],
      markThrows: true,
    });
    const response = await ctx.handler(authorized());

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      checked: 0,
      unhealthy: [],
      opsFailures: { error: 'OPS_FAILURES_MARK_FAILED' },
    });
    expect(ctx.messages.map((m) => m.fingerprint)).toEqual([
      ['ops-failures-mark-failed'],
    ]);
  });
});

describe('cron-watchdog report state (fn_cron_watch_sync, #620)', () => {
  const authorized = () => post({ 'x-cron-secret': SECRET });
  const failed = (jobname: string): CronHealthRow => ({
    ...healthyRow(jobname),
    last_status: 'failed',
  });
  const httpFailed = (
    jobname: string,
    requestId = 900,
    ago = 2,
    unreported = 1,
  ): CronHealthRow => ({
    ...healthyRow(jobname),
    last_http_failed_at: minutesAgo(ago),
    last_http_error: 'HTTP 503',
    last_http_failed_request_id: requestId,
    http_failures_unreported: unreported,
  });
  const httpMessage = (jobname: string, ago: number, suffix = '') => ({
    message: `cron ${jobname} http-failed: HTTP 503 at ${minutesAgo(ago)}${suffix}`,
    fingerprint: ['cron-unhealthy', jobname, 'http-failed'],
    tags: { 'cron.job': jobname, 'cron.reason': 'http-failed' },
  });
  const failedMessage = (jobname: string) => ({
    message: `cron ${jobname} failed`,
    fingerprint: ['cron-unhealthy', jobname, 'failed'],
    tags: { 'cron.job': jobname, 'cron.reason': 'failed' },
  });

  it('sends every active job to the sync, healthy ones with a null reason, and skips inactive jobs', async () => {
    const ctx = setup({
      data: [
        failed('b-fail'),
        healthyRow('a-ok'),
        { ...healthyRow('c-off'), active: false, last_status: 'failed' },
        { ...healthyRow('d-weekly'), schedule: '0 9 * * 1' },
      ],
      error: null,
    });
    await ctx.handler(authorized());

    expect(ctx.syncCalls).toEqual([
      [
        { jobname: 'a-ok', jobid: 1, reason: null, http_failure: null },
        { jobname: 'b-fail', jobid: 1, reason: 'failed', http_failure: null },
        {
          jobname: 'd-weekly',
          jobid: 1,
          reason: 'unsupported-schedule',
          http_failure: null,
        },
      ],
    ]);
  });

  it('sends each job with its pg_cron jobid', async () => {
    const ctx = setup({
      data: [healthyRow('b-job', 42), healthyRow('a-job', 7)],
      error: null,
    });
    await ctx.handler(authorized());

    expect(ctx.syncCalls).toEqual([
      [
        { jobname: 'a-job', jobid: 7, reason: null, http_failure: null },
        { jobname: 'b-job', jobid: 42, reason: null, http_failure: null },
      ],
    ]);
  });

  it('does not report a job recreated under the same name (new jobid) as overdue on its first run (#852)', async () => {
    const neverRan = (jobid: number): CronHealthRow => ({
      ...healthyRow('purge', jobid),
      schedule: '0 3 * * *',
      last_start: null,
      last_status: null,
    });
    const ctx = setup(
      { data: [neverRan(1)], error: null },
      SECRET,
      {},
      {
        joinHealth: true,
      },
    );

    // The watchdog sees jobid 1, which never runs: overdue after its grace.
    await ctx.handler(authorized());
    const stored = ctx.watchRows.get('purge');
    if (stored) stored.firstSeen = minutesAgo(3 * 24 * 60);
    const late = await ctx.handler(authorized());
    expect((await late.json()).unhealthy).toEqual([
      { jobname: 'purge', reason: 'overdue' },
    ]);
    expect(ctx.messages.map((m) => m.message)).toEqual(['cron purge overdue']);
    expect(ctx.markCalls).toEqual([
      [{ jobname: 'purge', reason: 'overdue', observed_since: SINCE(1) }],
    ]);

    // Unscheduled and scheduled again: jobid 2, no run history.
    ctx.setHealth([neverRan(2)]);
    const recreated = await ctx.handler(authorized());

    expect((await recreated.json()).unhealthy).toEqual([]);
    expect(ctx.syncCalls.at(-1)).toEqual([
      { jobname: 'purge', jobid: 2, reason: null, http_failure: null },
    ]);
    expect(ctx.messages.map((m) => m.message)).toEqual(['cron purge overdue']);
    expect(ctx.infos).toEqual([]);
    expect(ctx.watchRows.get('purge')).toEqual({
      jobid: 2,
      firstSeen: NOW.toISOString(),
      observedReason: null,
      observedSince: null,
      reportedAt: null,
    });
  });

  it('reports a lasting condition once, marks it after delivery, and stays silent on the next run', async () => {
    const ctx = setup({ data: [failed('zz-fail')], error: null });

    const first = await ctx.handler(authorized());
    expect(first.status).toBe(200);
    expect(ctx.messages).toEqual([failedMessage('zz-fail')]);
    expect(ctx.cronReportBatches).toEqual([
      [{ ...failedMessage('zz-fail'), extra: {} }],
    ]);
    expect(ctx.markCalls).toEqual([
      [{ jobname: 'zz-fail', reason: 'failed', observed_since: SINCE(1) }],
    ]);

    const second = await ctx.handler(authorized());
    expect(second.status).toBe(200);
    // The response still lists the current state.
    expect((await second.json()).unhealthy).toEqual([
      { jobname: 'zz-fail', reason: 'failed' },
    ]);
    expect(ctx.messages).toHaveLength(1);
    expect(ctx.cronReportBatches).toHaveLength(1);
    expect(ctx.markCalls).toHaveLength(1);
  });

  it('reports again when the reason changes', async () => {
    const ctx = setup({ data: [failed('job')], error: null });
    await ctx.handler(authorized());
    ctx.setHealth([{ ...healthyRow('job'), last_start: minutesAgo(16) }]);
    await ctx.handler(authorized());

    expect(ctx.messages.map((m) => m.message)).toEqual([
      'cron job failed',
      'cron job overdue',
    ]);
    expect(ctx.markCalls).toEqual([
      [{ jobname: 'job', reason: 'failed', observed_since: SINCE(1) }],
      [{ jobname: 'job', reason: 'overdue', observed_since: SINCE(2) }],
    ]);
  });

  it('reports a relapse after Sentry rejected the report of another reason (#853)', async () => {
    const ctx = setup({ data: [failed('job')], error: null });
    // failed: delivered and marked.
    await ctx.handler(authorized());
    // overdue: a new occurrence, but Sentry rejects its report.
    ctx.setHealth([{ ...healthyRow('job'), last_start: minutesAgo(16) }]);
    ctx.setDelivered(false);
    await ctx.handler(authorized());
    // failed again within 24 hours: a new occurrence, reported.
    ctx.setHealth([failed('job')]);
    ctx.setDelivered(true);
    await ctx.handler(authorized());

    expect(ctx.messages.map((m) => m.message)).toEqual([
      'cron job failed',
      'cron job overdue',
      'cron job failed',
    ]);
    expect(ctx.markCalls).toEqual([
      [{ jobname: 'job', reason: 'failed', observed_since: SINCE(1) }],
      [{ jobname: 'job', reason: 'failed', observed_since: SINCE(3) }],
    ]);
    expect(ctx.markResults).toEqual([1, 1]);
  });

  it('a late mark from an overlapping run changes nothing, so a relapse is reported (#851)', async () => {
    const ctx = setup({ data: [failed('job')], error: null });
    // Run B starts and finishes while run A waits for Sentry: the job
    // recovered, so run B clears it.
    ctx.setOnReport(async () => {
      ctx.setOnReport(undefined);
      ctx.setHealth([healthyRow('job')]);
      await ctx.handler(authorized());
    });
    await ctx.handler(authorized());

    expect(ctx.infos.map((line) => JSON.parse(line))).toEqual([
      {
        event: 'cron-watchdog.recovered',
        jobname: 'job',
        previous_reason: 'failed',
      },
    ]);
    // Run A marks its report after the clear: nothing is updated.
    expect(ctx.markCalls).toEqual([
      [{ jobname: 'job', reason: 'failed', observed_since: SINCE(1) }],
    ]);
    expect(ctx.markResults).toEqual([0]);
    // A mark that records fewer reports than were delivered is logged, so a
    // mark that never matches (#620 noise) is visible in the function log.
    expect(ctx.logs).toEqual([
      'cron-watchdog: recorded 0 of 1 delivered cron reports; the others changed after the sync and are not marked',
    ]);
    expect(ctx.watchRows.get('job')).toMatchObject({
      observedReason: null,
      reportedAt: null,
    });

    // The job fails again within 24 hours: reported.
    ctx.setHealth([failed('job')]);
    await ctx.handler(authorized());
    expect(ctx.messages.map((m) => m.message)).toEqual([
      'cron job failed',
      'cron job failed',
    ]);
    expect(ctx.markCalls.at(-1)).toEqual([
      { jobname: 'job', reason: 'failed', observed_since: SINCE(2) },
    ]);
    expect(ctx.markResults).toEqual([0, 1]);
  });

  it('still reports a report without observed_since, and does not mark it', async () => {
    const ctx = setup(
      { data: [failed('job')], error: null },
      SECRET,
      {},
      {
        syncResult: {
          data: [
            {
              jobname: 'job',
              action: 'report',
              reason: 'failed',
              observed_since: null,
            },
          ],
          error: null,
        },
      },
    );
    await ctx.handler(authorized());

    expect(ctx.messages).toEqual([failedMessage('job')]);
    expect(ctx.markCalls).toEqual([]);
  });

  it('only logs a recovery, without a Sentry event', async () => {
    const ctx = setup({ data: [failed('zz-fail')], error: null });
    await ctx.handler(authorized());
    ctx.setHealth([healthyRow('zz-fail')]);
    const response = await ctx.handler(authorized());

    expect(response.status).toBe(200);
    expect(ctx.messages).toEqual([failedMessage('zz-fail')]);
    expect(ctx.cronReportBatches).toHaveLength(1);
    expect(ctx.markCalls).toHaveLength(1);
    expect(ctx.infos.map((line) => JSON.parse(line))).toEqual([
      {
        event: 'cron-watchdog.recovered',
        jobname: 'zz-fail',
        previous_reason: 'failed',
      },
    ]);
  });

  it('reports a pg_net failure once when the watchdog runs twice over it (#858)', async () => {
    const ctx = setup({ data: [httpFailed('push')], error: null });
    await ctx.handler(authorized());
    const second = await ctx.handler(authorized());

    expect(ctx.messages).toEqual([httpMessage('push', 2)]);
    expect(ctx.cronReportBatches).toEqual([
      [{ ...httpMessage('push', 2), extra: {} }],
    ]);
    const job = {
      jobname: 'push',
      jobid: 1,
      reason: null,
      http_failure: { request_id: 900, created: minutesAgo(2) },
    };
    expect(ctx.syncCalls).toEqual([[job], [job]]);
    expect(ctx.markCalls).toEqual([
      [
        {
          jobname: 'push',
          reason: 'http-failed',
          observed_since: minutesAgo(2),
          http_request_id: 900,
        },
      ],
    ]);
    expect(ctx.markResults).toEqual([1]);
    // The response still lists the current state.
    expect((await second.json()).unhealthy).toEqual([
      { jobname: 'push', reason: 'http-failed' },
    ]);
  });

  it('passes the failure time to the sync and the mark exactly as the database returned it, microseconds included', async () => {
    // A time rounded to milliseconds (a JS Date) would be stored older than
    // the real failure, so the sync would report it again on every run.
    const created = '2026-10-21T11:58:00.123456+00:00';
    const ctx = setup({
      data: [{ ...httpFailed('push'), last_http_failed_at: created }],
      error: null,
    });
    await ctx.handler(authorized());
    await ctx.handler(authorized());

    expect(ctx.syncCalls.map((call) => call[0].http_failure)).toEqual([
      { request_id: 900, created },
      { request_id: 900, created },
    ]);
    expect(ctx.markCalls).toEqual([
      [
        {
          jobname: 'push',
          reason: 'http-failed',
          observed_since: created,
          http_request_id: 900,
        },
      ],
    ]);
    expect(ctx.messages).toHaveLength(1);
  });

  it('reports a failure first seen by a late run (40 minutes old, inside the window) once', async () => {
    const ctx = setup({ data: [httpFailed('push', 900, 40)], error: null });
    await ctx.handler(authorized());
    await ctx.handler(authorized());

    expect(ctx.messages).toEqual([httpMessage('push', 40)]);
    expect(ctx.markCalls).toEqual([
      [
        {
          jobname: 'push',
          reason: 'http-failed',
          observed_since: minutesAgo(40),
          http_request_id: 900,
        },
      ],
    ]);
  });

  it('sends a failure again on the next run when Sentry rejected it', async () => {
    const ctx = setup(
      { data: [httpFailed('push')], error: null },
      SECRET,
      {},
      { delivered: false },
    );
    await ctx.handler(authorized());
    expect(ctx.markCalls).toEqual([]);

    ctx.setDelivered(true);
    await ctx.handler(authorized());
    await ctx.handler(authorized());

    expect(ctx.cronReportBatches.map((b) => b.map((e) => e.message))).toEqual([
      [httpMessage('push', 2).message],
      [httpMessage('push', 2).message],
    ]);
    expect(ctx.markResults).toEqual([1]);
  });

  it('reports a new failure (new request id) as a new event', async () => {
    const ctx = setup({ data: [httpFailed('push')], error: null });
    await ctx.handler(authorized());
    ctx.setHealth([httpFailed('push', 901, 1)]);
    await ctx.handler(authorized());

    expect(ctx.messages).toEqual([
      httpMessage('push', 2),
      httpMessage('push', 1),
    ]);
    expect(
      ctx.markCalls.map((call) =>
        call.map((r) => ('http_request_id' in r ? r.http_request_id : null)),
      ),
    ).toEqual([[900], [901]]);
    expect(ctx.markResults).toEqual([1, 1]);
  });

  it('says how many failed calls the event stands for when there are more than one', async () => {
    const ctx = setup({ data: [httpFailed('push', 900, 2, 3)], error: null });
    await ctx.handler(authorized());

    expect(ctx.messages).toEqual([
      httpMessage('push', 2, ' (3 failed calls since the last report)'),
    ]);
  });

  it('reports an HTTP failure without a request id directly, without the state RPCs', async () => {
    const ctx = setup({
      data: [{ ...httpFailed('push'), last_http_failed_request_id: null }],
      error: null,
    });
    await ctx.handler(authorized());

    expect(ctx.messages).toEqual([httpMessage('push', 2)]);
    expect(ctx.syncCalls).toEqual([
      [{ jobname: 'push', jobid: 1, reason: null, http_failure: null }],
    ]);
    expect(ctx.cronReportBatches).toEqual([]);
    expect(ctx.markCalls).toEqual([]);
  });

  it('reports and marks the lasting reason and the HTTP failure of one job together', async () => {
    const ctx = setup({
      data: [{ ...httpFailed('weekly'), schedule: '0 9 * * 1' }],
      error: null,
    });
    await ctx.handler(authorized());
    await ctx.handler(authorized());

    expect(ctx.syncCalls[0]).toEqual([
      {
        jobname: 'weekly',
        jobid: 1,
        reason: 'unsupported-schedule',
        http_failure: { request_id: 900, created: minutesAgo(2) },
      },
    ]);
    expect(ctx.messages.map((m) => m.message)).toEqual([
      httpMessage('weekly', 2).message,
      'cron weekly unsupported-schedule',
    ]);
    expect(ctx.markCalls).toEqual([
      [
        {
          jobname: 'weekly',
          reason: 'http-failed',
          observed_since: minutesAgo(2),
          http_request_id: 900,
        },
        {
          jobname: 'weekly',
          reason: 'unsupported-schedule',
          observed_since: SINCE(1),
        },
      ],
    ]);
    expect(ctx.markResults).toEqual([2]);
    expect(ctx.infos).toEqual([]);
  });

  it('reports the HTTP failure of a duplicated jobname directly on every run', async () => {
    const ctx = setup({
      data: [httpFailed('dup'), healthyRow('dup')],
      error: null,
    });
    await ctx.handler(authorized());
    await ctx.handler(authorized());

    expect(ctx.syncCalls).toEqual([[], []]);
    expect(ctx.messages.map((m) => m.message)).toEqual([
      'cron-watchdog found more than one active pg_cron job named dup',
      httpMessage('dup', 2).message,
      'cron-watchdog found more than one active pg_cron job named dup',
      httpMessage('dup', 2).message,
    ]);
    expect(ctx.markCalls).toEqual([]);
  });

  it('leaves every copy of a duplicated jobname out of the sync and reports it once', async () => {
    const ctx = setup({
      data: [failed('dup'), healthyRow('dup'), failed('solo')],
      error: null,
    });
    const response = await ctx.handler(authorized());

    expect(response.status).toBe(200);
    expect(ctx.syncCalls).toEqual([
      [{ jobname: 'solo', jobid: 1, reason: 'failed', http_failure: null }],
    ]);
    expect(ctx.messages).toEqual([
      {
        message:
          'cron-watchdog found more than one active pg_cron job named dup',
        fingerprint: ['cron-watchdog', 'duplicate-jobname', 'dup'],
        tags: { edge_function: 'cron-watchdog', 'cron.job': 'dup' },
      },
      failedMessage('solo'),
    ]);
    expect(ctx.markCalls).toEqual([
      [{ jobname: 'solo', reason: 'failed', observed_since: SINCE(1) }],
    ]);
  });

  it.each([
    [
      'returns an error',
      {
        syncResult: {
          data: null,
          error: { message: 'permission denied secret' },
        },
      },
    ],
    ['throws', { syncThrows: true }],
  ] as const)(
    'reports every unhealthy job, HTTP failures included, and the sync problem when the sync %s',
    async (_, watch) => {
      const ctx = setup(
        {
          data: [failed('a-fail'), healthyRow('b-ok'), httpFailed('c-http')],
          error: null,
        },
        SECRET,
        {},
        watch,
      );
      const response = await ctx.handler(authorized());
      const body = await response.text();

      expect(response.status).toBe(200);
      expect(body).not.toContain('permission denied');
      expect(JSON.parse(body).unhealthy).toEqual([
        { jobname: 'a-fail', reason: 'failed' },
        { jobname: 'c-http', reason: 'http-failed' },
      ]);
      expect(ctx.syncCalls[0]).toContainEqual({
        jobname: 'c-http',
        jobid: 1,
        reason: null,
        http_failure: { request_id: 900, created: minutesAgo(2) },
      });
      expect(ctx.messages).toEqual([
        {
          message: 'cron-watchdog could not sync cron job state',
          fingerprint: ['cron-watch-sync-failed'],
          tags: { edge_function: 'cron-watchdog' },
        },
        failedMessage('a-fail'),
        httpMessage('c-http', 2),
      ]);
      expect(ctx.cronReportBatches).toEqual([]);
      expect(ctx.markCalls).toEqual([]);
    },
  );

  it('marks only the reports Sentry acknowledged; the rest come back on the next run', async () => {
    const ctx = setup(
      { data: [failed('a'), failed('b')], error: null },
      SECRET,
      {},
      { delivered: [true, false] },
    );
    await ctx.handler(authorized());

    expect(ctx.markCalls).toEqual([
      [{ jobname: 'a', reason: 'failed', observed_since: SINCE(1) }],
    ]);
    await ctx.handler(authorized());
    expect(
      ctx.cronReportBatches.map((batch) => batch.map((e) => e.message)),
    ).toEqual([['cron a failed', 'cron b failed'], ['cron b failed']]);
  });

  it('marks nothing when no report was delivered (flush failed or reporting disabled)', async () => {
    const ctx = setup(
      { data: [failed('zz-fail')], error: null },
      SECRET,
      {},
      { delivered: false },
    );
    const response = await ctx.handler(authorized());
    await ctx.handler(authorized());

    expect(response.status).toBe(200);
    expect(ctx.markCalls).toEqual([]);
    expect(ctx.cronReportBatches).toHaveLength(2);
    expect(ctx.watchRows.get('zz-fail')?.reportedAt).toBeNull();
  });

  it('does not call the report or mark step when there is nothing to report', async () => {
    const ctx = setup({ data: [healthyRow('a')], error: null });
    await ctx.handler(authorized());

    expect(ctx.cronReportBatches).toEqual([]);
    expect(ctx.markCalls).toEqual([]);
  });

  it.each([
    [
      'returns an error',
      {
        markResult: {
          data: null,
          error: { message: 'permission denied secret' },
        },
      },
    ],
    ['throws', { markThrows: true }],
  ] as const)(
    'still answers 200 and reports the problem when the mark %s',
    async (_, watch) => {
      const ctx = setup(
        { data: [failed('zz-fail')], error: null },
        SECRET,
        {},
        watch,
      );
      const response = await ctx.handler(authorized());
      const body = await response.text();

      expect(response.status).toBe(200);
      expect(body).not.toContain('permission denied');
      expect(ctx.messages).toEqual([
        failedMessage('zz-fail'),
        {
          message: 'cron-watchdog could not record delivered cron reports',
          fingerprint: ['cron-watch-mark-failed'],
          tags: { edge_function: 'cron-watchdog' },
        },
      ]);
      expect(ctx.logs).toEqual([
        'cron-watchdog: could not record 1 delivered cron reports; they are sent again next run',
      ]);
    },
  );
});
