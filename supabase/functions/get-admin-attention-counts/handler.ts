/**
 * @file supabase/functions/get-admin-attention-counts/handler.ts
 *
 * Counts for the admin-web home inbox (#867): for each admin queue, how many items wait and
 * since when the oldest one waits. Each count reads the same source the queue's screen reads
 * (S2): the admin views with the caller's own session, so `is_admin()` sees the admin, and the
 * service-only functions with server credentials. One failing source never hides the others: its
 * queue answers `count: null` with an error code. Only counts and timestamps leave; never amounts.
 */

import type { SupabaseClient } from '../_shared/supabase-js.ts';

import type { Database } from '../../../packages/types/src/database.types.ts';
import { isActiveAdmin } from '../_shared/auth/admin-auth.ts';

const JSON_HEADERS = { 'Content-Type': 'application/json' };

/** Fixed order by severity (S12): money stuck first, then disputes and shipments, then routine. */
const QUEUE_KEYS = [
  'refunds',
  'failed',
  'overdue',
  'disputes',
  'cancel',
  'labels',
  'late',
  'verify',
  'ready',
] as const;
type QueueKey = (typeof QUEUE_KEYS)[number];

type ListFunction =
  | 'fn_list_shipment_refund_problems'
  | 'fn_list_shipment_cancellation_reviews'
  | 'fn_list_shipment_label_reconciliations'
  | 'fn_list_shipment_late_carrier_activity';
type PayoutBucket = 'ready' | 'overdue' | 'action-required';
type AdminView = 'verify' | 'disputes';
type RpcResult = { data: unknown; error: { message: string } | null };
type ViewResult = {
  count: number | null;
  oldest: unknown;
  error: { message: string } | null;
};

/** Pages of 20 groups read for the oldest overdue or failed payout before giving up with a warning. */
export const PAYOUT_PAGE_CAP = 25;

/**
 * How long one source may take, its pages included, before its queue answers `SOURCE_TIMEOUT`
 * and its in-flight request is cancelled. The sources run in parallel, so this bounds the source
 * reads, not authentication or reporting: well under the Edge Function request limit (150 s),
 * yet room for 25 sequential payout pages at about 400 ms each.
 */
export const SOURCE_DEADLINE_MS = 10_000;

/** Thrown by `getUserId` when the auth server could not check the token (not when it is invalid). */
export class AuthUnavailableError extends Error {
  constructor() {
    super('AUTH_UNAVAILABLE');
    this.name = 'AuthUnavailableError';
  }
}

class SourceTimeoutError extends Error {
  constructor() {
    super('SOURCE_TIMEOUT');
  }
}

/**
 * Whether an `auth.getUser` error says the auth server failed rather than the token being bad:
 * a 4xx (except 429) is a verdict on the token; 5xx, 429, status 0 or no status is not.
 * Same rule as delete-account's `isTransientAuthError`.
 */
function isTransientAuthError(error: unknown): boolean {
  const status = asRecord(error)?.status;
  if (typeof status !== 'number') return true;
  return status === 0 || status === 429 || status >= 500;
}

/**
 * The token of a `Bearer` Authorization header, the scheme matched in any case (RFC 9110 §11.1)
 * and the token bytes kept; '' for any other scheme or an empty value.
 */
function bearerToken(authorization: string): string {
  const match = /^bearer(?:\s+(.*))?$/i.exec(authorization.trim());
  return match?.[1]?.trim() ?? '';
}

/** Runs a source against the deadline; on timeout it aborts the signal so its request stops. */
async function withDeadline<T>(
  run: (signal: AbortSignal) => Promise<T>,
  ms: number,
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new SourceTimeoutError());
    }, ms);
  });
  try {
    return await Promise.race([run(controller.signal), deadline]);
  } finally {
    clearTimeout(timer);
  }
}

export type AdminAttentionCountsDeps = {
  /**
   * The user id behind the access token, or null when it does not resolve to a user.
   * Throws `AuthUnavailableError` when the auth server could not check the token.
   */
  getUserId: (accessToken: string) => Promise<string | null>;
  /** True only for an active admin (see isActiveAdmin); throws when the lookup fails. */
  isAdmin: (userId: string) => Promise<boolean>;
  // Each source port takes the source's deadline signal and cancels its request on abort.
  /** A service-only `fn_list_shipment_*` function, read with server credentials. */
  listRows: (name: ListFunction, signal: AbortSignal) => Promise<RpcResult>;
  /** `fn_get_admin_payout_queue`, read with server credentials. */
  payoutQueue: (
    bucket: PayoutBucket,
    page: number,
    scope: 'page' | 'selection',
    signal: AbortSignal,
  ) => Promise<RpcResult>;
  /** An admin view, read with the caller's own session: one counted, ordered limit-1 query. */
  readView: (
    accessToken: string,
    view: AdminView,
    signal: AbortSignal,
  ) => Promise<ViewResult>;
  log: (
    level: 'INFO' | 'WARN' | 'ERROR',
    msg: string,
    data?: Record<string, unknown>,
  ) => unknown;
  /** Reports a failed source to Sentry; never throws. */
  reportFailure: (queue: string) => unknown;
  /** Overrides SOURCE_DEADLINE_MS (tests). */
  sourceDeadlineMs?: number;
};

type Counted = { count: number; oldest_at: string | null };

const respond = (status: number, body: Record<string, unknown>): Response =>
  new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });

const fail = (status: number, code: string): Response =>
  respond(status, { error: code });

const asRecord = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/** A timestamp as ISO, null when absent; throws on anything else so the queue fails closed. */
function toTime(value: unknown): Date | null {
  if (value === null || value === undefined) return null;
  const time = typeof value === 'string' ? new Date(value) : null;
  if (!time || Number.isNaN(time.getTime())) throw new Error('INVALID_TIME');
  return time;
}

function oldest(values: unknown[]): string | null {
  const times = values.map(toTime).filter((time) => time !== null);
  if (times.length === 0) return null;
  return new Date(Math.min(...times.map((t) => t.getTime()))).toISOString();
}

const unwrap = ({ data, error }: RpcResult): unknown => {
  if (error) throw new Error(error.message);
  return data;
};

function rowsOf(data: unknown): Record<string, unknown>[] {
  const rows = Array.isArray(data) ? data.map(asRecord) : null;
  if (!rows || rows.some((row) => row === null))
    throw new Error('INVALID_ROWS');
  return rows as Record<string, unknown>[];
}

/** The fields of a `fn_get_admin_payout_queue` answer the counts read. */
function payoutAnswer(data: unknown) {
  const answer = asRecord(data);
  const counts = asRecord(answer?.counts);
  if (
    !answer ||
    !counts ||
    !isCount(answer.totalPages) ||
    !isCount(answer.selectedGroupCount)
  )
    throw new Error('INVALID_QUEUE_RESPONSE');
  return {
    raw: answer,
    counts,
    rows: rowsOf(answer.rows),
    totalPages: answer.totalPages,
    selectedGroupCount: answer.selectedGroupCount,
  };
}

function countOf(counts: Record<string, unknown>, bucket: PayoutBucket) {
  const count = counts[bucket];
  if (!isCount(count)) throw new Error('INVALID_QUEUE_RESPONSE');
  return count;
}

export function createAdminAttentionCountsHandler(
  deps: AdminAttentionCountsDeps,
) {
  const fromList =
    (name: ListFunction, column: string) =>
    async (signal: AbortSignal): Promise<Counted> => {
      const rows = rowsOf(unwrap(await deps.listRows(name, signal)));
      return {
        count: rows.length,
        oldest_at: oldest(rows.map((r) => r[column])),
      };
    };

  const fromView =
    (accessToken: string, view: AdminView) =>
    async (signal: AbortSignal): Promise<Counted> => {
      const {
        count,
        oldest: first,
        error,
      } = await deps.readView(accessToken, view, signal);
      if (error) throw new Error(error.message);
      if (!isCount(count)) throw new Error('INVALID_COUNT');
      return { count, oldest_at: oldest([first]) };
    };

  // "Solo los elegibles" (S4): the selection holds every selectable seller group; the oldest is the
  // oldest row that can be released, by the same rule the SQL uses to make a group selectable.
  const ready = async (signal: AbortSignal): Promise<Counted> => {
    const answer = payoutAnswer(
      unwrap(await deps.payoutQueue('ready', 0, 'selection', signal)),
    );
    // The SQL selects every selectable group with no page bound; fail rather than understate.
    if (asRecord(answer.raw)?.selectionComplete !== true)
      throw new Error('SELECTION_INCOMPLETE');
    const eligible = answer.rows.filter(
      (row) =>
        row.is_eligible === true &&
        typeof row.release_amount_cents === 'number' &&
        row.release_amount_cents > 0,
    );
    return {
      count: answer.selectedGroupCount,
      oldest_at: oldest(eligible.map((row) => row.completed_at)),
    };
  };

  // The count is the bucket's group count; the oldest needs every page of the bucket.
  const paged =
    (
      queue: QueueKey,
      bucket: PayoutBucket,
      since: (row: Record<string, unknown>) => unknown,
    ) =>
    async (signal: AbortSignal): Promise<Counted> => {
      const times: unknown[] = [];
      let count = 0;
      for (let page = 0; ; page += 1) {
        if (signal.aborted) throw new SourceTimeoutError();
        const answer = payoutAnswer(
          unwrap(await deps.payoutQueue(bucket, page, 'page', signal)),
        );
        if (page === 0) count = countOf(answer.counts, bucket);
        times.push(...answer.rows.map(since));
        if (page + 1 >= answer.totalPages) break;
        if (page + 1 >= PAYOUT_PAGE_CAP) {
          deps.log('WARN', 'Admin attention payout pages capped', {
            queue,
            totalPages: answer.totalPages,
          });
          break;
        }
      }
      return { count, oldest_at: oldest(times) };
    };

  return async (req: Request): Promise<Response> => {
    if (req.method !== 'GET' && req.method !== 'POST')
      return fail(405, 'METHOD_NOT_ALLOWED');

    try {
      const token = bearerToken(req.headers.get('Authorization') ?? '');
      if (!token) return fail(401, 'AUTH_REQUIRED');

      let adminId: string | null;
      try {
        adminId = await deps.getUserId(token);
      } catch (error: unknown) {
        if (!(error instanceof AuthUnavailableError)) throw error;
        // An outage, not a bad token: a 5xx the client retries, which withSentry reports.
        deps.log('ERROR', 'Admin attention counts could not check the token');
        return fail(503, 'TEMPORARILY_UNAVAILABLE');
      }
      if (!adminId) return fail(401, 'AUTH_REQUIRED');

      if (!(await deps.isAdmin(adminId))) return fail(403, 'ADMIN_ONLY');

      const sources: Record<
        QueueKey,
        (signal: AbortSignal) => Promise<Counted>
      > = {
        refunds: fromList('fn_list_shipment_refund_problems', 'since'),
        // A run parked with no failure time waits since its shipment completed.
        failed: paged(
          'failed',
          'action-required',
          (row) => row.payout_run_failed_at ?? row.completed_at,
        ),
        overdue: paged('overdue', 'overdue', (row) => row.completed_at),
        disputes: fromView(token, 'disputes'),
        cancel: fromList(
          'fn_list_shipment_cancellation_reviews',
          'review_required_at',
        ),
        labels: fromList('fn_list_shipment_label_reconciliations', 'stuck_at'),
        late: fromList(
          'fn_list_shipment_late_carrier_activity',
          'late_carrier_activity_at',
        ),
        verify: fromView(token, 'verify'),
        ready,
      };

      const deadlineMs = deps.sourceDeadlineMs ?? SOURCE_DEADLINE_MS;
      const results = await Promise.allSettled(
        QUEUE_KEYS.map((key) => withDeadline(sources[key], deadlineMs)),
      );
      const queues = QUEUE_KEYS.map((key, index) => {
        const result = results[index];
        if (result.status === 'fulfilled') return { key, ...result.value };
        deps.log('ERROR', 'Admin attention source failed', {
          queue: key,
          error:
            result.reason instanceof Error
              ? result.reason.message
              : String(result.reason),
        });
        const code =
          result.reason instanceof SourceTimeoutError
            ? 'SOURCE_TIMEOUT'
            : 'SOURCE_FAILED';
        return { key, count: null, oldest_at: null, error: code };
      });
      // Awaited: the runtime may stop the worker once the response is sent.
      await Promise.allSettled(
        queues
          .filter((queue) => queue.count === null)
          .map(async (queue) => await deps.reportFailure(queue.key)),
      );

      deps.log('INFO', 'Admin attention counts read', {
        adminId,
        failed: queues.filter((queue) => queue.count === null).length,
      });
      return respond(200, { queues });
    } catch (error: unknown) {
      deps.log('ERROR', 'Admin attention counts crashed', {
        error: error instanceof Error ? error.message : String(error),
      });
      return fail(500, 'INTERNAL_ERROR');
    }
  };
}

/**
 * The real ports. Server credentials resolve the token, decide the admin from
 * `profiles_private` (never JWT claims) and read the service-only functions; the caller's own
 * session reads the admin views, whose rows exist only when `is_admin()` is true.
 */
export function createSupabaseAdminAttentionCountsPorts(
  getAdmin: () => SupabaseClient<Database>,
  getCaller: (accessToken: string) => SupabaseClient<Database>,
): Omit<AdminAttentionCountsDeps, 'log' | 'reportFailure'> {
  return {
    getUserId: async (accessToken) => {
      const {
        data: { user },
        error,
      } = await getAdmin().auth.getUser(accessToken);
      // A 4xx is the auth server's verdict on the token; anything else is an outage to retry.
      if (error && isTransientAuthError(error))
        throw new AuthUnavailableError();
      return error || !user ? null : user.id;
    },
    isAdmin: async (userId) => {
      const { data, error } = await getAdmin()
        .from('profiles_private')
        .select('role, status')
        .eq('id', userId)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return isActiveAdmin(data);
    },
    listRows: async (name, signal) => {
      const { data, error } = await getAdmin().rpc(name).abortSignal(signal);
      return { data: data as unknown, error };
    },
    payoutQueue: async (bucket, page, scope, signal) => {
      const { data, error } = await getAdmin()
        .rpc('fn_get_admin_payout_queue', {
          p_search: '',
          p_bucket: bucket,
          p_page: page,
          p_scope: scope,
        })
        .abortSignal(signal);
      return { data: data as unknown, error };
    },
    // One query per view, so the count and the oldest row come from the same snapshot: PostgREST
    // returns the exact total apart from the one limited row (zero and no row when empty).
    readView: async (accessToken, view, signal) => {
      const client = getCaller(accessToken);
      if (view === 'verify') {
        const { data, count, error } = await client
          .from('admin_product_queue_view')
          .select('submitted_at', { count: 'exact' })
          .order('submitted_at', { ascending: true })
          .limit(1)
          .abortSignal(signal);
        return { count, oldest: data?.[0]?.submitted_at ?? null, error };
      }
      // The Disputas screen counts these three statuses as open (S5).
      const open: Database['public']['Enums']['dispute_status'][] = [
        'open',
        'under_review',
        'waiting_return',
      ];
      const { data, count, error } = await client
        .from('admin_disputes_monitor_view')
        .select('dispute_date', { count: 'exact' })
        .in('dispute_status', open)
        .order('dispute_date', { ascending: true, nullsFirst: false })
        .limit(1)
        .abortSignal(signal);
      return { count, oldest: data?.[0]?.dispute_date ?? null, error };
    },
  };
}
