import { describe, expect, it } from 'bun:test';

import {
  createCronWatchdogHandler,
  type CronWatchAction,
  type CronWatchdogDeps,
  type CronWatchJob,
  type CronWatchReport,
  type OpsFailureEvent,
  type OpsFailureRow,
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
});

const minutesAgo = (minutes: number): string =>
  new Date(NOW.getTime() - minutes * 60_000).toISOString();

interface OpsFailureOptions {
  list?: {
    data: OpsFailureRow[] | null;
    error: { message: string } | null;
  };
  /** Per event, whether Sentry acknowledged it (a boolean applies to all). */
  delivered?: boolean | boolean[];
  deleteResult?: { data: number | null; error: { message: string } | null };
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

/**
 * In-memory fake of internal.cron_job_watch with the contract of
 * fn_cron_watch_sync and fn_cron_watch_mark_reported (no 24 h reminder: the
 * clock does not move in these tests; pgTAP covers it). A changed jobid
 * restarts the row (#852): first_seen_at = now, nothing reported, no 'clear'.
 */
function fakeCronWatch() {
  const state = new Map<string, string | null>();
  const jobids = new Map<string, number>();
  const firstSeen = new Map<string, string>();
  const sync = (jobs: CronWatchJob[]): CronWatchAction[] => {
    const listed = new Set(jobs.map((job) => job.jobname));
    for (const jobname of [...state.keys()])
      if (!listed.has(jobname)) {
        state.delete(jobname);
        jobids.delete(jobname);
        firstSeen.delete(jobname);
      }
    const actions: CronWatchAction[] = [];
    for (const { jobname, jobid, reason } of jobs) {
      if (!state.has(jobname) || jobids.get(jobname) !== jobid) {
        state.set(jobname, null);
        jobids.set(jobname, jobid);
        firstSeen.set(jobname, NOW.toISOString());
      }
      const reported = state.get(jobname) ?? null;
      if (reason !== null && reported !== reason)
        actions.push({ jobname, action: 'report', reason });
      if (reason === null && reported !== null) {
        state.set(jobname, null);
        actions.push({ jobname, action: 'clear', reason: reported });
      }
    }
    return actions.sort((a, b) => (a.jobname < b.jobname ? -1 : 1));
  };
  const mark = (jobs: CronWatchReport[]): number => {
    let updated = 0;
    for (const { jobname, reason } of jobs) {
      if (!state.has(jobname)) continue;
      state.set(jobname, reason);
      updated += 1;
    }
    return updated;
  };
  const join = (rows: CronHealthRow[]): CronHealthRow[] =>
    rows.map((row) => ({
      ...row,
      first_seen_at:
        jobids.get(row.jobname) === row.jobid
          ? (firstSeen.get(row.jobname) ?? null)
          : null,
    }));
  return { state, firstSeen, sync, mark, join };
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
  const cronReportBatches: OpsFailureEvent[][] = [];
  let rpcCalls = 0;
  let monitorRuns = 0;
  let listCalls = 0;
  const listLimits: number[] = [];
  const reportedBatches: OpsFailureEvent[][] = [];
  const deletedBatches: number[][] = [];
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
      const delivered = watch.delivered ?? true;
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
      return watch.markResult ?? { data: fake.mark(jobs), error: null };
    },
    listOpsFailures: async (limit) => {
      listCalls += 1;
      listLimits.push(limit);
      return ops.list ?? { data: [], error: null };
    },
    reportOpsFailures: async (events) => {
      reportedBatches.push(events);
      const delivered = ops.delivered ?? true;
      return Array.isArray(delivered) ? delivered : events.map(() => delivered);
    },
    deleteOpsFailures: async (ids) => {
      deletedBatches.push(ids);
      return ops.deleteResult ?? { data: ids.length, error: null };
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
    watchState: fake.state,
    watchFirstSeen: fake.firstSeen,
    syncCalls,
    markCalls,
    cronReportBatches,
    infos,
    messages,
    logs,
    reportedBatches,
    deletedBatches,
    listLimits,
    rpcCalls: () => rpcCalls,
    listCalls: () => listCalls,
    monitorRuns: () => monitorRuns,
  };
}

const failureRow = (
  id: number,
  source: string,
  code: string,
  context: Record<string, unknown> = {},
): OpsFailureRow => ({
  id,
  source,
  code,
  context,
  occurred_at: minutesAgo(id),
});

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
    expect(ctx.listCalls()).toBe(0);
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
      opsFailures: { reported: 0, deleted: 0, kept: 0 },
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
      opsFailures: { reported: 0, deleted: 0, kept: 0 },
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
      },
      {
        ...healthyRow('old-failure'),
        last_http_failed_at: minutesAgo(90),
        last_http_error: 'HTTP 500',
      },
    ];
    const ctx = setup({ data: rows, error: null });
    const response = await ctx.handler(post({ 'x-cron-secret': SECRET }));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      checked: 2,
      unhealthy: [{ jobname: 'dispatch-push', reason: 'http-failed' }],
      opsFailures: { reported: 0, deleted: 0, kept: 0 },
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
      last_http_failed_at: minutesAgo(60),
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
      opsFailures: { reported: 0, deleted: 0, kept: 0 },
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
    expect(ctx.listCalls()).toBe(0);
  });
});

describe('cron-watchdog ops failures (internal.ops_failures)', () => {
  const authorized = () => post({ 'x-cron-secret': SECRET });
  const failedJob = (): CronHealthRow => ({
    ...healthyRow('zz-fail'),
    last_status: 'failed',
  });

  it('reports each failure as one Sentry event after the health report, then deletes the reported ids', async () => {
    const ctx = setup({ data: [failedJob()], error: null }, SECRET, {
      list: {
        data: [
          failureRow(7, 'fn_cron_return_delivery_timeout', 'P0001', {
            dispute_id: 'd-1',
            error: 'boom',
          }),
          failureRow(9, 'fn_update_product_fts', '22001'),
        ],
        error: null,
      },
    });
    const response = await ctx.handler(authorized());

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      checked: 1,
      unhealthy: [{ jobname: 'zz-fail', reason: 'failed' }],
      opsFailures: { reported: 2, deleted: 2, kept: 0 },
    });
    expect(ctx.messages.map((m) => m.message)).toEqual(['cron zz-fail failed']);
    expect(ctx.listLimits).toEqual([25]);
    expect(ctx.reportedBatches).toEqual([
      [
        {
          message: 'ops failure: fn_cron_return_delivery_timeout P0001',
          fingerprint: [
            'ops-failure',
            'fn_cron_return_delivery_timeout',
            'P0001',
          ],
          tags: {
            'ops.source': 'fn_cron_return_delivery_timeout',
            'ops.code': 'P0001',
          },
          extra: {
            ops_failure_id: 7,
            context: { dispute_id: 'd-1', error: 'boom' },
            occurred_at: minutesAgo(7),
          },
        },
        {
          message: 'ops failure: fn_update_product_fts 22001',
          fingerprint: ['ops-failure', 'fn_update_product_fts', '22001'],
          tags: { 'ops.source': 'fn_update_product_fts', 'ops.code': '22001' },
          extra: { ops_failure_id: 9, context: {}, occurred_at: minutesAgo(9) },
        },
      ],
    ]);
    expect(ctx.deletedBatches).toEqual([[7, 9]]);
  });

  it('sends nothing to Sentry and deletes nothing when there are no failures', async () => {
    const ctx = setup({ data: [healthyRow('a')], error: null }, SECRET, {
      list: { data: [], error: null },
    });
    const response = await ctx.handler(authorized());

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      checked: 1,
      unhealthy: [],
      opsFailures: { reported: 0, deleted: 0, kept: 0 },
    });
    expect(ctx.listCalls()).toBe(1);
    expect(ctx.reportedBatches).toEqual([]);
    expect(ctx.deletedBatches).toEqual([]);
    expect(ctx.messages).toEqual([]);
  });

  it('reports a list error to Sentry without its text and still returns the health report', async () => {
    const ctx = setup({ data: [failedJob()], error: null }, SECRET, {
      list: {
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
      opsFailures: { error: 'OPS_FAILURES_LIST_FAILED' },
    });
    expect(body).not.toContain('permission denied');
    expect(ctx.messages).toEqual([
      {
        message: 'cron zz-fail failed',
        fingerprint: ['cron-unhealthy', 'zz-fail', 'failed'],
        tags: { 'cron.job': 'zz-fail', 'cron.reason': 'failed' },
      },
      {
        message: 'cron-watchdog could not list ops failures',
        fingerprint: ['ops-failures-list-failed'],
        tags: { edge_function: 'cron-watchdog' },
      },
    ]);
    expect(ctx.reportedBatches).toEqual([]);
    expect(ctx.deletedBatches).toEqual([]);
  });

  it('treats a list call that throws like a list error', async () => {
    const messages: string[][] = [];
    const handler = createCronWatchdogHandler({
      getCronSecret: () => SECRET,
      now: () => NOW,
      fetchCronHealth: async () => ({ data: [], error: null }),
      reportMessage: async (_message, options) => {
        messages.push(options.fingerprint);
      },
      syncCronWatch: async () => ({ data: [], error: null }),
      reportCronReports: async (events) => events.map(() => true),
      markCronWatchReported: async () => ({ data: 0, error: null }),
      info: () => undefined,
      listOpsFailures: async () => {
        throw new Error('network down');
      },
      reportOpsFailures: async (events) => events.map(() => true),
      deleteOpsFailures: async () => ({ data: 0, error: null }),
      runMonitored: async (fn) => fn(),
      log: () => undefined,
    });
    const response = await handler(authorized());

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      checked: 0,
      unhealthy: [],
      opsFailures: { error: 'OPS_FAILURES_LIST_FAILED' },
    });
    expect(messages).toEqual([['ops-failures-list-failed']]);
  });

  it('deletes only the rows whose events Sentry acknowledged and keeps the rest', async () => {
    const ctx = setup({ data: [], error: null }, SECRET, {
      list: {
        data: [
          failureRow(1, 'fn_a', 'A'),
          failureRow(2, 'fn_b', 'B'),
          failureRow(3, 'fn_c', 'C'),
        ],
        error: null,
      },
      delivered: [true, false, true],
    });
    const response = await ctx.handler(authorized());

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      checked: 0,
      unhealthy: [],
      opsFailures: { reported: 2, deleted: 2, kept: 1 },
    });
    expect(ctx.deletedBatches).toEqual([[1, 3]]);
    expect(ctx.logs).toEqual([
      'cron-watchdog: Sentry did not acknowledge 1 of 3 ops failures; kept for the next run',
    ]);
  });

  it('keeps every row when Sentry acknowledges none of them (429, 5xx, dropped or no answer)', async () => {
    const ctx = setup({ data: [], error: null }, SECRET, {
      list: {
        data: [failureRow(3, 'fn_refresh_seller_stats', 'P0001')],
        error: null,
      },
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
    expect(ctx.deletedBatches).toEqual([]);
    expect(ctx.logs).toEqual([
      'cron-watchdog: Sentry did not acknowledge 1 of 1 ops failures; kept for the next run',
    ]);
  });

  it('keeps every row when the reporter throws', async () => {
    let deleteCalls = 0;
    const handler = createCronWatchdogHandler({
      getCronSecret: () => SECRET,
      now: () => NOW,
      fetchCronHealth: async () => ({ data: [], error: null }),
      reportMessage: async () => undefined,
      syncCronWatch: async () => ({ data: [], error: null }),
      reportCronReports: async (events) => events.map(() => true),
      markCronWatchReported: async () => ({ data: 0, error: null }),
      info: () => undefined,
      listOpsFailures: async () => ({
        data: [failureRow(3, 'fn_x', 'X')],
        error: null,
      }),
      reportOpsFailures: async () => {
        throw new Error('sentry down');
      },
      deleteOpsFailures: async () => {
        deleteCalls += 1;
        return { data: 1, error: null };
      },
      runMonitored: async (fn) => fn(),
      log: () => undefined,
    });
    const response = await handler(authorized());

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      checked: 0,
      unhealthy: [],
      opsFailures: { error: 'OPS_FAILURES_NOT_DELIVERED' },
    });
    expect(deleteCalls).toBe(0);
  });

  it('reports a delete error to Sentry without its text and still returns the health report', async () => {
    const ctx = setup({ data: [], error: null }, SECRET, {
      list: { data: [failureRow(4, 'fn_x', 'X')], error: null },
      deleteResult: {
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
      opsFailures: { error: 'OPS_FAILURES_DELETE_FAILED' },
    });
    expect(body).not.toContain('permission denied');
    expect(ctx.deletedBatches).toEqual([[4]]);
    expect(ctx.messages).toEqual([
      {
        message: 'cron-watchdog could not delete reported ops failures',
        fingerprint: ['ops-failures-delete-failed'],
        tags: { edge_function: 'cron-watchdog' },
      },
    ]);
  });
});

describe('cron-watchdog report state (fn_cron_watch_sync, #620)', () => {
  const authorized = () => post({ 'x-cron-secret': SECRET });
  const failed = (jobname: string): CronHealthRow => ({
    ...healthyRow(jobname),
    last_status: 'failed',
  });
  const httpFailed = (jobname: string): CronHealthRow => ({
    ...healthyRow(jobname),
    last_http_failed_at: minutesAgo(2),
    last_http_error: 'HTTP 503',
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
        { jobname: 'a-ok', jobid: 1, reason: null },
        { jobname: 'b-fail', jobid: 1, reason: 'failed' },
        { jobname: 'd-weekly', jobid: 1, reason: 'unsupported-schedule' },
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
        { jobname: 'a-job', jobid: 7, reason: null },
        { jobname: 'b-job', jobid: 42, reason: null },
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
    ctx.watchFirstSeen.set('purge', minutesAgo(3 * 24 * 60));
    const late = await ctx.handler(authorized());
    expect((await late.json()).unhealthy).toEqual([
      { jobname: 'purge', reason: 'overdue' },
    ]);
    expect(ctx.messages.map((m) => m.message)).toEqual(['cron purge overdue']);
    expect(ctx.markCalls).toEqual([[{ jobname: 'purge', reason: 'overdue' }]]);

    // Unscheduled and scheduled again: jobid 2, no run history.
    ctx.setHealth([neverRan(2)]);
    const recreated = await ctx.handler(authorized());

    expect((await recreated.json()).unhealthy).toEqual([]);
    expect(ctx.syncCalls.at(-1)).toEqual([
      { jobname: 'purge', jobid: 2, reason: null },
    ]);
    expect(ctx.messages.map((m) => m.message)).toEqual(['cron purge overdue']);
    expect(ctx.infos).toEqual([]);
    expect(ctx.watchState.get('purge')).toBeNull();
    expect(ctx.watchFirstSeen.get('purge')).toBe(NOW.toISOString());
  });

  it('reports a lasting condition once, marks it after delivery, and stays silent on the next run', async () => {
    const ctx = setup({ data: [failed('zz-fail')], error: null });

    const first = await ctx.handler(authorized());
    expect(first.status).toBe(200);
    expect(ctx.messages).toEqual([failedMessage('zz-fail')]);
    expect(ctx.cronReportBatches).toEqual([
      [{ ...failedMessage('zz-fail'), extra: {} }],
    ]);
    expect(ctx.markCalls).toEqual([[{ jobname: 'zz-fail', reason: 'failed' }]]);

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
      [{ jobname: 'job', reason: 'failed' }],
      [{ jobname: 'job', reason: 'overdue' }],
    ]);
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

  it('reports http-failed directly on every run and never sends it to the state RPCs', async () => {
    const ctx = setup({ data: [httpFailed('push')], error: null });
    await ctx.handler(authorized());
    await ctx.handler(authorized());

    const expected = {
      message: `cron push http-failed: HTTP 503 at ${minutesAgo(2)}`,
      fingerprint: ['cron-unhealthy', 'push', 'http-failed'],
      tags: { 'cron.job': 'push', 'cron.reason': 'http-failed' },
    };
    expect(ctx.messages).toEqual([expected, expected]);
    expect(ctx.syncCalls).toEqual([
      [{ jobname: 'push', jobid: 1, reason: null }],
      [{ jobname: 'push', jobid: 1, reason: null }],
    ]);
    expect(ctx.cronReportBatches).toEqual([]);
    expect(ctx.markCalls).toEqual([]);
  });

  it('keeps the lasting reason of a job that also has a recent HTTP failure', async () => {
    const ctx = setup({
      data: [{ ...httpFailed('weekly'), schedule: '0 9 * * 1' }],
      error: null,
    });
    await ctx.handler(authorized());

    expect(ctx.syncCalls).toEqual([
      [{ jobname: 'weekly', jobid: 1, reason: 'unsupported-schedule' }],
    ]);
    expect(ctx.infos).toEqual([]);
  });

  it('leaves every copy of a duplicated jobname out of the sync and reports it once', async () => {
    const ctx = setup({
      data: [failed('dup'), healthyRow('dup'), failed('solo')],
      error: null,
    });
    const response = await ctx.handler(authorized());

    expect(response.status).toBe(200);
    expect(ctx.syncCalls).toEqual([
      [{ jobname: 'solo', jobid: 1, reason: 'failed' }],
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
    expect(ctx.markCalls).toEqual([[{ jobname: 'solo', reason: 'failed' }]]);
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
    'reports every lasting unhealthy job and the sync problem when the sync %s',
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
      expect(ctx.messages).toEqual([
        {
          message: `cron c-http http-failed: HTTP 503 at ${minutesAgo(2)}`,
          fingerprint: ['cron-unhealthy', 'c-http', 'http-failed'],
          tags: { 'cron.job': 'c-http', 'cron.reason': 'http-failed' },
        },
        {
          message: 'cron-watchdog could not sync cron job state',
          fingerprint: ['cron-watch-sync-failed'],
          tags: { edge_function: 'cron-watchdog' },
        },
        failedMessage('a-fail'),
      ]);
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

    expect(ctx.markCalls).toEqual([[{ jobname: 'a', reason: 'failed' }]]);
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
    expect(ctx.watchState.get('zz-fail')).toBeNull();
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
