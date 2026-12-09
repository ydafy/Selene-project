/**
 * Emergency pause for money sent to sellers (#777, odd/tasks/payout-emergency-pause.md S4).
 *
 * `system_settings.payouts_paused` is read on every request and before every
 * claim, never cached. The pause fails closed: a missing settings row, a failed
 * read or a value that is not a boolean count as paused, so no transfer or
 * payout leaves Selene while the setting cannot be trusted.
 */

export type PayoutsPauseSource =
  'setting' | 'missing_row' | 'read_failed' | 'invalid_value';

export interface PayoutsPause {
  paused: boolean;
  source: PayoutsPauseSource;
}

/** One read of the singleton settings row, as supabase-js returns it. */
export type PayoutsPauseQuery = () => Promise<{
  data: { payouts_paused?: unknown } | null;
  error: unknown;
}>;

export async function readPayoutsPause(
  query: PayoutsPauseQuery,
): Promise<PayoutsPause> {
  let result: Awaited<ReturnType<PayoutsPauseQuery>> | undefined;
  try {
    result = await query();
  } catch {
    return { paused: true, source: 'read_failed' };
  }

  if (!result || result.error) return { paused: true, source: 'read_failed' };
  if (!result.data) return { paused: true, source: 'missing_row' };

  const value = result.data.payouts_paused;
  if (typeof value !== 'boolean') {
    return { paused: true, source: 'invalid_value' };
  }
  return { paused: value, source: 'setting' };
}
