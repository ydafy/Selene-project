import { supabase } from '@/shared/lib/supabase';
import {
  parsePayoutsPause,
  type PayoutsPauseState,
} from '../logic/payouts-pause';

/** The pause columns have no client grant; admins read them through the RPC. */
export async function fetchPayoutsPause(): Promise<PayoutsPauseState> {
  const { data, error } = await supabase.rpc('fn_admin_get_payouts_pause');
  if (error) throw new Error(error.message);
  return parsePayoutsPause(data);
}

/**
 * The server checks the admin, trims the reason and writes the audit row. A
 * resume names the pause it ends by the `pausedAt` the admin confirmed, sent
 * back exactly as the server returned it; the server refuses it with
 * `PAYOUTS_PAUSE_CHANGED` when the stored pause differs (#777).
 */
export async function setPayoutsPause(
  input: { paused: true; reason: string } | { paused: false; pausedAt: string },
): Promise<PayoutsPauseState> {
  const { data, error } = await supabase.rpc(
    'fn_admin_set_payouts_pause',
    input.paused
      ? { p_paused: true, p_reason: input.reason }
      : { p_paused: false, p_expected_paused_at: input.pausedAt },
  );
  if (error) throw new Error(error.message);
  return parsePayoutsPause(data);
}
