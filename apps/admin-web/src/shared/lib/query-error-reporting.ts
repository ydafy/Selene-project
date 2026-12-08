/**
 * Which React Query errors reach Sentry (odd/tasks/admin-web-sentry.md, S6),
 * following the 4xx/5xx rule in docs/observability.md: report server faults
 * and our own bugs, never errors the user or the data caused.
 *
 * - RPC and table errors: Postgres has no Sentry of its own, so a missing
 *   grant or schema drift (SQLSTATE class 42, PostgREST schema cache errors)
 *   and server faults are reported here. Domain errors (`P0001`, classes 22
 *   and 23), auth expiry and network failures are not.
 * - Edge Function errors are never reported: `withSentry` already reports
 *   their 5xx, and a 4xx is the client's fault.
 * - Plain `Error`s are domain or validation messages; programming errors
 *   (`TypeError`, `RangeError`, `ReferenceError`, `SyntaxError`) are reported.
 *
 * An RPC error is sent as a new error built from its code: its message,
 * details and hint can carry row values such as an email.
 */

/** SQLSTATE classes PostgREST answers with a 5xx: server faults. */
const SERVER_FAULT_CLASSES: ReadonlySet<string> = new Set([
  '08',
  '09',
  '25',
  '2D',
  '2F',
  '38',
  '39',
  '3B',
  '40',
  '53',
  '54',
  '55',
  '57',
  '58',
  'F0',
  'HV',
  'XX',
]);

/** PostgREST codes outside groups 0, 2 and X that it still answers with a 500. */
const PGRST_SERVER_FAULTS: ReadonlySet<string> = new Set([
  'PGRST111',
  'PGRST112',
  'PGRST121',
  'PGRST300',
]);

const PROGRAMMING_ERRORS: ReadonlySet<string> = new Set([
  'TypeError',
  'RangeError',
  'ReferenceError',
  'SyntaxError',
]);

/** Browser messages for a failed fetch (Chrome, Firefox, Safari): the operator's network. */
const NETWORK_FAILURE = /^(Failed to fetch|NetworkError\b|Load failed)/;

/** A query key segment safe to send: a static name, never ids or search text. */
const PLAIN_NAME = /^[a-z][a-z0-9_-]{0,63}$/i;

interface PostgrestErrorShape {
  code: string;
  message: string;
  details: unknown;
  hint: unknown;
}

const isPostgrestError = (error: unknown): error is PostgrestErrorShape =>
  typeof error === 'object' &&
  error !== null &&
  typeof (error as { code?: unknown }).code === 'string' &&
  'details' in error &&
  'hint' in error;

const isReportedRpcCode = (code: string): boolean => {
  if (code === '') return false; // network failure
  if (code.startsWith('PGRST'))
    return /^PGRST[02X]/.test(code) || PGRST_SERVER_FAULTS.has(code);
  if (code.startsWith('42')) return true;
  if (code.startsWith('P0')) return code !== 'P0001';
  return SERVER_FAULT_CLASSES.has(code.slice(0, 2));
};

/** Returns what to report (`code` is the RPC code, null for a programming error), or null to skip. */
export function classifyQueryError(
  error: unknown,
): { code: string | null } | null {
  if (isPostgrestError(error)) {
    return isReportedRpcCode(error.code) ? { code: error.code } : null;
  }
  if (
    error instanceof Error &&
    PROGRAMMING_ERRORS.has(error.name) &&
    !NETWORK_FAILURE.test(error.message)
  ) {
    return { code: null };
  }
  return null;
}

/**
 * Errors the React Query `onError` already sent. A `mutateAsync` without a
 * catch rejects with the same object, and `filterEvent` drops that second
 * report, which would otherwise open a second Sentry issue.
 */
const reported = new WeakSet<object>();

/** Records that this error was already sent to Sentry. */
export function markReported(error: unknown): void {
  if (typeof error === 'object' && error !== null) reported.add(error);
}

/** Whether `reportQueryError` already sent this error. */
export const wasReported = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && reported.has(error);

type Capture = (
  error: unknown,
  options?: { fingerprint?: string[] },
) => unknown;

/** Reports a query or mutation error to Sentry when `classifyQueryError` says so. */
export function reportQueryError(
  error: unknown,
  key: readonly unknown[] | undefined,
  capture: Capture,
): void {
  const decision = classifyQueryError(error);
  if (!decision) return;
  markReported(error);
  if (decision.code === null) {
    capture(error);
    return;
  }
  const name =
    typeof key?.[0] === 'string' && PLAIN_NAME.test(key[0]) ? key[0] : null;
  const sent = new Error(
    name ? `RPC ${decision.code} in ${name}` : `RPC ${decision.code}`,
  );
  sent.name = 'RpcError';
  capture(sent, {
    fingerprint: name ? ['rpc', decision.code, name] : ['rpc', decision.code],
  });
}
