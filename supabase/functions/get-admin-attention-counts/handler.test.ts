import { describe, expect, it } from 'bun:test';

import {
  AuthUnavailableError,
  createAdminAttentionCountsHandler,
  createSupabaseAdminAttentionCountsPorts,
  PAYOUT_PAGE_CAP,
  SOURCE_DEADLINE_MS,
  type AdminAttentionCountsDeps,
} from './handler.ts';

const ADMIN = '00000000-0000-4000-8000-000000000001';
const ORDER = [
  'refunds',
  'failed',
  'overdue',
  'disputes',
  'cancel',
  'labels',
  'late',
  'verify',
  'ready',
];

type RpcResult = { data: unknown; error: { message: string } | null };
type Queue = {
  key: string;
  count: number | null;
  oldest_at: string | null;
  error?: string;
};
type PayoutCall = { bucket: string; page: number; scope: string };

const COUNTS = {
  ready: 2,
  overdue: 1,
  processing: 0,
  'action-required': 1,
  history: 0,
};

// One payout queue row as fn_get_admin_payout_queue returns it, cut to the fields the counts read.
const payoutRow = (overrides: Record<string, unknown> = {}) => ({
  seller_id: '7b310000-0000-4000-8000-000000000021',
  completed_at: '2026-11-20T10:00:00+00:00',
  payout_run_failed_at: null,
  is_eligible: true,
  release_amount_cents: 11000,
  ...overrides,
});

const payoutPage = (
  call: PayoutCall,
  rows: Record<string, unknown>[],
  extra: Record<string, unknown> = {},
) => ({
  rows,
  counts: COUNTS,
  bucket: call.bucket,
  scope: call.scope,
  page: call.page,
  pageSize: 20,
  totalGroups: 1,
  totalPages: 1,
  selectedGroupCount: call.scope === 'selection' ? 2 : 0,
  selectionComplete: call.scope === 'selection',
  ...extra,
});

const defaultPayout = (call: PayoutCall): RpcResult => {
  if (call.bucket === 'ready')
    return {
      data: payoutPage(call, [
        // An ineligible row in a selectable group is older but does not count.
        payoutRow({
          completed_at: '2026-11-01T00:00:00+00:00',
          is_eligible: false,
        }),
        payoutRow({ completed_at: '2026-11-18T08:00:00+00:00' }),
        payoutRow({ seller_id: 'other', completed_at: '2026-11-19T00:00:00Z' }),
      ]),
      error: null,
    };
  if (call.bucket === 'overdue')
    return {
      data: payoutPage(call, [
        payoutRow({ completed_at: '2026-10-01T00:00:00+00:00' }),
      ]),
      error: null,
    };
  return {
    data: payoutPage(call, [
      payoutRow({
        completed_at: '2026-11-02T00:00:00+00:00',
        payout_run_failed_at: '2026-11-05T12:00:00+00:00',
      }),
    ]),
    error: null,
  };
};

const LISTS: Record<string, RpcResult> = {
  fn_list_shipment_refund_problems: {
    data: [
      { since: '2026-11-03T00:00:00+00:00', amount_owed_cents: 11000 },
      { since: '2026-11-02T09:30:00.5+00:00', amount_owed_cents: 5000 },
    ],
    error: null,
  },
  fn_list_shipment_cancellation_reviews: {
    data: [{ review_required_at: '2026-11-10T00:00:00+00:00' }],
    error: null,
  },
  fn_list_shipment_late_carrier_activity: {
    data: [
      { late_carrier_activity_at: '2026-11-12T00:00:00+00:00' },
      { late_carrier_activity_at: '2026-11-11T00:00:00+00:00' },
      { late_carrier_activity_at: '2026-11-13T00:00:00+00:00' },
    ],
    error: null,
  },
  fn_list_shipment_label_reconciliations: { data: [], error: null },
};

const VIEWS = {
  verify: { count: 4, oldest: '2026-11-25T00:00:00+00:00', error: null },
  disputes: { count: 1, oldest: '2026-11-15T00:00:00+00:00', error: null },
};

function harness(
  overrides: {
    userId?: string | null | Error;
    admin?: boolean | Error;
    lists?: Record<string, RpcResult | Error | Promise<RpcResult>>;
    payout?: (call: PayoutCall) => RpcResult | Error | Promise<RpcResult>;
    sourceDeadlineMs?: number;
    views?: Partial<
      Record<
        'verify' | 'disputes',
        | {
            count: number | null;
            oldest: unknown;
            error: { message: string } | null;
          }
        | Error
      >
    >;
  } = {},
) {
  const logs: { level: string; msg: string; data?: Record<string, unknown> }[] =
    [];
  const reports: string[] = [];
  const sourceCalls: string[] = [];
  const payoutCalls: PayoutCall[] = [];
  const viewTokens: string[] = [];
  const authTokens: string[] = [];
  const signals: Record<string, AbortSignal> = {};
  const deps: AdminAttentionCountsDeps = {
    getUserId: async (accessToken) => {
      authTokens.push(accessToken);
      if (overrides.userId instanceof Error) throw overrides.userId;
      return overrides.userId === undefined ? ADMIN : overrides.userId;
    },
    isAdmin: async () => {
      if (overrides.admin instanceof Error) throw overrides.admin;
      return overrides.admin ?? true;
    },
    listRows: async (name, signal) => {
      sourceCalls.push(name);
      signals[name] = signal;
      const result = await { ...LISTS, ...overrides.lists }[name];
      if (result instanceof Error) throw result;
      return result;
    },
    payoutQueue: async (bucket, page, scope, signal) => {
      sourceCalls.push(`payout:${bucket}`);
      signals[`payout:${bucket}`] = signal;
      const call = { bucket, page, scope };
      payoutCalls.push(call);
      const result = await (overrides.payout ?? defaultPayout)(call);
      if (result instanceof Error) throw result;
      return result;
    },
    readView: async (accessToken, view, signal) => {
      sourceCalls.push(`view:${view}`);
      signals[`view:${view}`] = signal;
      viewTokens.push(accessToken);
      const result = { ...VIEWS, ...overrides.views }[view];
      if (result instanceof Error) throw result;
      return result;
    },
    log: (level, msg, data) => {
      logs.push({ level, msg, data });
    },
    reportFailure: (queue) => {
      reports.push(queue);
    },
    ...(overrides.sourceDeadlineMs === undefined
      ? {}
      : { sourceDeadlineMs: overrides.sourceDeadlineMs }),
  };
  return {
    deps,
    handler: createAdminAttentionCountsHandler(deps),
    logs,
    reports,
    sourceCalls,
    payoutCalls,
    viewTokens,
    authTokens,
    signals,
  };
}

const request = (token: string | null = 'jwt', method = 'GET') =>
  new Request('http://localhost/get-admin-attention-counts', {
    method,
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });

const queuesOf = async (res: Response) =>
  ((await res.json()) as { queues: Queue[] }).queues;

const byKey = (queues: Queue[]) =>
  Object.fromEntries(queues.map((queue) => [queue.key, queue]));

describe('get-admin-attention-counts handler', () => {
  it('gives an admin the nine queues in the S12 order with each count and oldest_at', async () => {
    const h = harness();
    const res = await h.handler(request());
    expect(res.status).toBe(200);
    expect(await queuesOf(res)).toEqual([
      { key: 'refunds', count: 2, oldest_at: '2026-11-02T09:30:00.500Z' },
      { key: 'failed', count: 1, oldest_at: '2026-11-05T12:00:00.000Z' },
      { key: 'overdue', count: 1, oldest_at: '2026-10-01T00:00:00.000Z' },
      { key: 'disputes', count: 1, oldest_at: '2026-11-15T00:00:00.000Z' },
      { key: 'cancel', count: 1, oldest_at: '2026-11-10T00:00:00.000Z' },
      { key: 'labels', count: 0, oldest_at: null },
      { key: 'late', count: 3, oldest_at: '2026-11-11T00:00:00.000Z' },
      { key: 'verify', count: 4, oldest_at: '2026-11-25T00:00:00.000Z' },
      { key: 'ready', count: 2, oldest_at: '2026-11-18T08:00:00.000Z' },
    ]);
    // The admin views are read with the caller's own session.
    expect(h.viewTokens).toEqual(['jwt', 'jwt']);
    expect(h.reports).toEqual([]);
  });

  it('accepts POST like the other admin list functions and refuses other methods', async () => {
    expect((await harness().handler(request('jwt', 'POST'))).status).toBe(200);
    const h = harness();
    const res = await h.handler(request('jwt', 'DELETE'));
    expect(res.status).toBe(405);
    expect(await res.json()).toEqual({ error: 'METHOD_NOT_ALLOWED' });
    expect(h.sourceCalls).toEqual([]);
  });

  it('refuses anonymous callers with 401 AUTH_REQUIRED before any source', async () => {
    const anon = harness();
    const none = await anon.handler(request(null));
    expect(none.status).toBe(401);
    expect(await none.json()).toEqual({ error: 'AUTH_REQUIRED' });
    expect(anon.sourceCalls).toEqual([]);

    const unknown = harness({ userId: null });
    const res = await unknown.handler(request());
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: 'AUTH_REQUIRED' });
    expect(unknown.sourceCalls).toEqual([]);
  });

  it('refuses non-admins with 403 ADMIN_ONLY and fails closed when the admin lookup fails', async () => {
    const user = harness({ admin: false });
    const res = await user.handler(request());
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: 'ADMIN_ONLY' });
    expect(user.sourceCalls).toEqual([]);

    const broken = harness({ admin: new Error('db down') });
    const res2 = await broken.handler(request());
    expect(res2.status).toBe(500);
    expect(await res2.json()).toEqual({ error: 'INTERNAL_ERROR' });
    expect(broken.sourceCalls).toEqual([]);
  });

  it('counts ready payouts from the eligible selection only', async () => {
    const h = harness();
    const ready = byKey(await queuesOf(await h.handler(request()))).ready;
    expect(ready).toEqual({
      key: 'ready',
      count: 2,
      oldest_at: '2026-11-18T08:00:00.000Z',
    });
    expect(h.payoutCalls).toContainEqual({
      bucket: 'ready',
      page: 0,
      scope: 'selection',
    });
  });

  it('reads every page of overdue and failed payouts for the oldest, failed by its failure time', async () => {
    const h = harness({
      payout: (call) => {
        if (call.bucket === 'ready') return defaultPayout(call);
        const rows =
          call.page === 0
            ? [payoutRow({ completed_at: '2026-10-05T00:00:00Z' })]
            : [
                payoutRow({
                  completed_at: '2026-09-30T00:00:00Z',
                  payout_run_failed_at:
                    call.bucket === 'action-required'
                      ? '2026-10-02T00:00:00Z'
                      : null,
                }),
              ];
        return {
          data: payoutPage(call, rows, { totalGroups: 21, totalPages: 2 }),
          error: null,
        };
      },
    });
    const queues = byKey(await queuesOf(await h.handler(request())));
    expect(queues.overdue.oldest_at).toBe('2026-09-30T00:00:00.000Z');
    // A run with no failure time (parked) falls back to when its shipment completed.
    expect(queues.failed.oldest_at).toBe('2026-10-02T00:00:00.000Z');
    expect(queues.overdue.count).toBe(1);
    expect(h.payoutCalls.filter((c) => c.bucket === 'overdue')).toEqual([
      { bucket: 'overdue', page: 0, scope: 'page' },
      { bucket: 'overdue', page: 1, scope: 'page' },
    ]);
  });

  it('stops at the page cap with a warning instead of reading without bound', async () => {
    const h = harness({
      payout: (call) =>
        call.bucket === 'ready'
          ? defaultPayout(call)
          : {
              data: payoutPage(call, [payoutRow()], {
                totalGroups: 20 * 1000,
                totalPages: 1000,
              }),
              error: null,
            },
    });
    const queues = byKey(await queuesOf(await h.handler(request())));
    expect(queues.overdue.count).toBe(1);
    expect(h.payoutCalls.filter((c) => c.bucket === 'overdue')).toHaveLength(
      PAYOUT_PAGE_CAP,
    );
    expect(
      h.logs
        .filter((l) => l.level === 'WARN')
        .map((l) => l.data?.queue)
        .sort(),
    ).toEqual(['failed', 'overdue']);
  });

  it('returns the other queues when one source fails, and reports the failed one', async () => {
    const h = harness({
      lists: {
        fn_list_shipment_refund_problems: {
          data: null,
          error: { message: 'secret db detail' },
        },
        fn_list_shipment_cancellation_reviews: new Error('boom'),
        fn_list_shipment_label_reconciliations: {
          data: [{ stuck_at: 'not a date' }],
          error: null,
        },
      },
      views: { verify: { count: null, oldest: null, error: { message: 'x' } } },
      payout: (call) =>
        call.bucket === 'overdue'
          ? { data: { rows: [] }, error: null }
          : defaultPayout(call),
    });
    const res = await h.handler(request());
    expect(res.status).toBe(200);
    const queues = await queuesOf(res);
    expect(queues.map((q) => q.key)).toEqual(ORDER);
    const failed = ['refunds', 'cancel', 'labels', 'verify', 'overdue'];
    for (const queue of queues) {
      if (failed.includes(queue.key))
        expect(queue).toEqual({
          key: queue.key,
          count: null,
          oldest_at: null,
          error: 'SOURCE_FAILED',
        });
      else expect(queue.error).toBeUndefined();
    }
    expect(byKey(queues).late.count).toBe(3);
    expect([...h.reports].sort()).toEqual([...failed].sort());
    expect(JSON.stringify(queues)).not.toContain('secret db detail');
    expect(JSON.stringify(h.logs)).toContain('secret db detail');
  });

  it('returns zero and no oldest for every queue when all are empty', async () => {
    const empty = { data: [], error: null };
    const h = harness({
      lists: {
        fn_list_shipment_refund_problems: empty,
        fn_list_shipment_cancellation_reviews: empty,
        fn_list_shipment_late_carrier_activity: empty,
        fn_list_shipment_label_reconciliations: empty,
      },
      views: {
        verify: { count: 0, oldest: null, error: null },
        disputes: { count: 0, oldest: null, error: null },
      },
      payout: (call) => ({
        data: payoutPage(call, [], {
          counts: { ...COUNTS, ready: 0, overdue: 0, 'action-required': 0 },
          totalGroups: 0,
          selectedGroupCount: 0,
        }),
        error: null,
      }),
    });
    expect(await queuesOf(await h.handler(request()))).toEqual(
      ORDER.map((key) => ({ key, count: 0, oldest_at: null })),
    );
  });

  it('ready counts selectedGroupCount, not the bucket badge', async () => {
    const h = harness({
      payout: (call) =>
        call.bucket === 'ready'
          ? {
              data: payoutPage(call, [payoutRow()], {
                counts: { ...COUNTS, ready: 5 },
                selectedGroupCount: 1,
              }),
              error: null,
            }
          : defaultPayout(call),
    });
    expect(byKey(await queuesOf(await h.handler(request()))).ready.count).toBe(
      1,
    );
  });

  it('ignores eligible ready rows with release_amount_cents 0 for the oldest', async () => {
    const h = harness({
      payout: (call) =>
        call.bucket === 'ready'
          ? {
              data: payoutPage(call, [
                payoutRow({
                  completed_at: '2026-11-01T00:00:00Z',
                  release_amount_cents: 0,
                }),
                payoutRow({ completed_at: '2026-11-18T08:00:00Z' }),
              ]),
              error: null,
            }
          : defaultPayout(call),
    });
    expect(
      byKey(await queuesOf(await h.handler(request()))).ready.oldest_at,
    ).toBe('2026-11-18T08:00:00.000Z');
  });

  it('dates a parked run with payout_run_failed_at null by completed_at', async () => {
    const h = harness({
      payout: (call) =>
        call.bucket === 'action-required'
          ? {
              data: payoutPage(call, [
                payoutRow({
                  completed_at: '2026-10-20T00:00:00Z',
                  payout_run_failed_at: null,
                }),
              ]),
              error: null,
            }
          : defaultPayout(call),
    });
    expect(
      byKey(await queuesOf(await h.handler(request()))).failed.oldest_at,
    ).toBe('2026-10-20T00:00:00.000Z');
  });

  it('refuses a non-Bearer Authorization header with 401 AUTH_REQUIRED before any source', async () => {
    const h = harness();
    const res = await h.handler(
      new Request('http://localhost/get-admin-attention-counts', {
        headers: { Authorization: 'Basic YWRtaW46cGFzcw==' },
      }),
    );
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: 'AUTH_REQUIRED' });
    expect(h.sourceCalls).toEqual([]);
  });

  it('accepts the Bearer scheme in any case and passes the token bytes unchanged', async () => {
    for (const scheme of ['bearer', 'BEARER', 'bEaReR']) {
      const h = harness();
      const res = await h.handler(
        new Request('http://localhost/get-admin-attention-counts', {
          headers: { Authorization: `${scheme} AbC.dEf-Gh_i` },
        }),
      );
      expect(res.status).toBe(200);
      expect(h.authTokens).toEqual(['AbC.dEf-Gh_i']);
      expect(h.viewTokens).toEqual(['AbC.dEf-Gh_i', 'AbC.dEf-Gh_i']);
    }
  });

  it('refuses an empty bearer value with 401 AUTH_REQUIRED before any source', async () => {
    for (const header of ['Bearer', 'Bearer    ', 'bearer ']) {
      const h = harness();
      const res = await h.handler(
        new Request('http://localhost/get-admin-attention-counts', {
          headers: { Authorization: header },
        }),
      );
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: 'AUTH_REQUIRED' });
      expect(h.authTokens).toEqual([]);
      expect(h.sourceCalls).toEqual([]);
    }
  });

  it('answers 503 TEMPORARILY_UNAVAILABLE, not 401, when the auth server cannot check the token', async () => {
    const h = harness({ userId: new AuthUnavailableError() });
    const res = await h.handler(request());
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: 'TEMPORARILY_UNAVAILABLE' });
    expect(h.sourceCalls).toEqual([]);
    expect(
      h.logs.some(
        (l) =>
          l.level === 'ERROR' &&
          l.msg === 'Admin attention counts could not check the token',
      ),
    ).toBe(true);
  });

  it('fails the ready queue when the selection is not complete instead of understating it', async () => {
    const h = harness({
      payout: (call) =>
        call.bucket === 'ready'
          ? {
              data: payoutPage(call, [payoutRow()], {
                selectionComplete: false,
              }),
              error: null,
            }
          : defaultPayout(call),
    });
    const queues = byKey(await queuesOf(await h.handler(request())));
    expect(queues.ready).toEqual({
      key: 'ready',
      count: null,
      oldest_at: null,
      error: 'SOURCE_FAILED',
    });
    expect(queues.overdue.count).toBe(1);
    expect(JSON.stringify(h.logs)).toContain('SELECTION_INCOMPLETE');
  });

  it('times out a source past the deadline, reports it, and returns the other queues', async () => {
    expect(SOURCE_DEADLINE_MS).toBeGreaterThan(0);
    expect(SOURCE_DEADLINE_MS).toBeLessThanOrEqual(10_000);
    const h = harness({
      sourceDeadlineMs: 5,
      lists: {
        fn_list_shipment_refund_problems: new Promise<RpcResult>(() => {}),
      },
    });
    const res = await h.handler(request());
    expect(res.status).toBe(200);
    const queues = byKey(await queuesOf(res));
    expect(queues.refunds).toEqual({
      key: 'refunds',
      count: null,
      oldest_at: null,
      error: 'SOURCE_TIMEOUT',
    });
    expect(queues.late.count).toBe(3);
    expect(queues.ready.count).toBe(2);
    expect(h.reports).toEqual(['refunds']);
    expect(
      h.logs.find((l) => l.level === 'ERROR' && l.data?.queue === 'refunds')
        ?.data?.error,
    ).toBe('SOURCE_TIMEOUT');
    // The in-flight request is cancelled; the sources that finished keep a live signal.
    expect(h.signals.fn_list_shipment_refund_problems?.aborted).toBe(true);
    expect(h.signals.fn_list_shipment_late_carrier_activity?.aborted).toBe(
      false,
    );
    expect(h.signals['view:verify']?.aborted).toBe(false);
  });

  it('stops reading payout pages once the source deadline passes', async () => {
    let releasePage: (value: RpcResult) => void = () => {};
    const h = harness({
      sourceDeadlineMs: 5,
      payout: (call) => {
        if (call.bucket !== 'overdue') return defaultPayout(call);
        return new Promise<RpcResult>((resolve) => {
          releasePage = () =>
            resolve({
              data: payoutPage(call, [payoutRow()], {
                totalGroups: 40,
                totalPages: 2,
              }),
              error: null,
            });
        });
      },
    });
    const queues = byKey(await queuesOf(await h.handler(request())));
    expect(queues.overdue.error).toBe('SOURCE_TIMEOUT');
    releasePage({ data: null, error: null });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(h.payoutCalls.filter((c) => c.bucket === 'overdue')).toEqual([
      { bucket: 'overdue', page: 0, scope: 'page' },
    ]);
  });

  it('never returns amounts', async () => {
    const res = await harness().handler(request());
    const body = await res.text();
    expect(body).not.toContain('cents');
    expect(body).not.toContain('11000');
    for (const queue of JSON.parse(body).queues as Queue[])
      expect(Object.keys(queue).sort()).toEqual(['count', 'key', 'oldest_at']);
  });
});

// Fake supabase-js clients behind the real ports; they record every call in order.
function fakeClients(
  profile = { role: 'admin', status: 'active' },
  // The result of each caller view query, by call order; the default answers every one.
  viewResults: Record<string, unknown>[] = [],
  // What `auth.getUser` answers; the default resolves the admin.
  authResult: { data: { user: { id: string } | null }; error: unknown } = {
    data: { user: { id: ADMIN } },
    error: null,
  },
) {
  const service: unknown[][] = [];
  const caller: unknown[][] = [];
  const query = (log: unknown[][], result: Record<string, unknown>) => {
    const chain: Record<string, unknown> = {
      then: (resolve: (value: unknown) => unknown) => resolve(result),
    };
    for (const method of [
      'select',
      'eq',
      'in',
      'order',
      'limit',
      'abortSignal',
    ])
      chain[method] = (...args: unknown[]) => {
        log.push([method, ...args]);
        return chain;
      };
    chain.maybeSingle = async () => {
      log.push(['maybeSingle']);
      return { data: profile, error: null };
    };
    return chain;
  };
  const serviceClient = {
    auth: {
      getUser: async (token: string) => {
        service.push(['auth.getUser', token]);
        return authResult;
      },
    },
    from: (table: string) => {
      service.push(['from', table]);
      return query(service, {});
    },
    rpc: (name: string, args?: unknown) => {
      service.push(['rpc', name, args]);
      return query(service, { data: [], error: null });
    },
  };
  const tokens: string[] = [];
  const ports = createSupabaseAdminAttentionCountsPorts(
    () => serviceClient as never,
    (token) => {
      tokens.push(token);
      return {
        from: (view: string) => {
          caller.push(['from', view]);
          const index = caller.filter((entry) => entry[0] === 'from').length;
          return query(
            caller,
            viewResults[index - 1] ?? {
              data: [{ submitted_at: 'a', dispute_date: 'b' }],
              count: 7,
              error: null,
            },
          );
        },
      } as never;
    },
  );
  return { ports, service, caller, tokens };
}

describe('get-admin-attention-counts Supabase ports', () => {
  it('checks the profiles_private role and status with server credentials', async () => {
    const c = fakeClients();
    expect(await c.ports.getUserId('jwt')).toBe(ADMIN);
    expect(await c.ports.isAdmin(ADMIN)).toBe(true);
    expect(c.service).toEqual([
      ['auth.getUser', 'jwt'],
      ['from', 'profiles_private'],
      ['select', 'role, status'],
      ['eq', 'id', ADMIN],
      ['maybeSingle'],
    ]);
    const suspended = fakeClients({ role: 'admin', status: 'suspended' });
    expect(await suspended.ports.isAdmin(ADMIN)).toBe(false);
  });

  it('answers null for an invalid token and throws AuthUnavailableError when the auth server fails', async () => {
    for (const status of [400, 401, 403, 404, 422]) {
      const c = fakeClients(undefined, [], {
        data: { user: null },
        error: { status, message: 'invalid JWT' },
      });
      expect(await c.ports.getUserId('jwt')).toBeNull();
    }
    const noUser = fakeClients(undefined, [], {
      data: { user: null },
      error: null,
    });
    expect(await noUser.ports.getUserId('jwt')).toBeNull();

    // AuthRetryableFetchError carries 0 or a 5xx; a rate limit or a missing status is no verdict.
    for (const error of [
      { status: 503, name: 'AuthRetryableFetchError', message: 'down' },
      { status: 500, message: 'boom' },
      { status: 0, message: 'fetch failed' },
      { status: 429, message: 'rate limited' },
      { message: 'no status' },
    ]) {
      const c = fakeClients(undefined, [], { data: { user: null }, error });
      await expect(c.ports.getUserId('jwt')).rejects.toBeInstanceOf(
        AuthUnavailableError,
      );
    }
  });

  it('calls the service-only functions with server credentials, the SQL argument names and the source signal', async () => {
    const c = fakeClients();
    const signal = new AbortController().signal;
    await c.ports.listRows('fn_list_shipment_refund_problems', signal);
    await c.ports.payoutQueue('ready', 0, 'selection', signal);
    expect(c.service).toEqual([
      ['rpc', 'fn_list_shipment_refund_problems', undefined],
      ['abortSignal', signal],
      [
        'rpc',
        'fn_get_admin_payout_queue',
        { p_search: '', p_bucket: 'ready', p_page: 0, p_scope: 'selection' },
      ],
      ['abortSignal', signal],
    ]);
  });

  it('reads each admin view with the caller session in one counted, ordered limit-1 query', async () => {
    const c = fakeClients();
    const signal = new AbortController().signal;
    expect(await c.ports.readView('jwt', 'verify', signal)).toEqual({
      count: 7,
      oldest: 'a',
      error: null,
    });
    expect(await c.ports.readView('jwt', 'disputes', signal)).toEqual({
      count: 7,
      oldest: 'b',
      error: null,
    });
    expect(c.tokens).toEqual(['jwt', 'jwt']);
    const open = ['open', 'under_review', 'waiting_return'];
    expect(c.caller).toEqual([
      ['from', 'admin_product_queue_view'],
      ['select', 'submitted_at', { count: 'exact' }],
      ['order', 'submitted_at', { ascending: true }],
      ['limit', 1],
      ['abortSignal', signal],
      ['from', 'admin_disputes_monitor_view'],
      ['select', 'dispute_date', { count: 'exact' }],
      ['in', 'dispute_status', open],
      ['order', 'dispute_date', { ascending: true, nullsFirst: false }],
      ['limit', 1],
      ['abortSignal', signal],
    ]);
  });

  it('answers zero and no oldest for an empty view from the same query', async () => {
    const c = fakeClients(undefined, [
      { data: [], count: 0, error: null },
      { data: [], count: 0, error: null },
    ]);
    const signal = new AbortController().signal;
    expect(await c.ports.readView('jwt', 'verify', signal)).toEqual({
      count: 0,
      oldest: null,
      error: null,
    });
    expect(await c.ports.readView('jwt', 'disputes', signal)).toEqual({
      count: 0,
      oldest: null,
      error: null,
    });
  });

  it('fails only the queue whose view read errors', async () => {
    const signal = new AbortController().signal;
    const c = fakeClients(undefined, [
      { data: null, count: null, error: { message: 'view read failed' } },
    ]);
    expect(await c.ports.readView('jwt', 'disputes', signal)).toEqual({
      count: null,
      oldest: null,
      error: { message: 'view read failed' },
    });

    const failing = fakeClients(undefined, [
      { data: null, count: null, error: { message: 'view read failed' } },
    ]);
    const h = harness();
    const handler = createAdminAttentionCountsHandler({
      ...h.deps,
      readView: (token, view, signal) =>
        view === 'verify'
          ? h.deps.readView(token, view, signal)
          : failing.ports.readView(token, view, signal),
    });
    const queues = byKey(await queuesOf(await handler(request())));
    expect(queues.disputes).toEqual({
      key: 'disputes',
      count: null,
      oldest_at: null,
      error: 'SOURCE_FAILED',
    });
    for (const key of ORDER.filter((k) => k !== 'disputes'))
      expect(queues[key].error).toBeUndefined();
  });
});
