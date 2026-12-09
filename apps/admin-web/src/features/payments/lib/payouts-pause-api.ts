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

/** The server checks the admin, trims the reason and writes the audit row. */
export async function setPayoutsPause(
  input: { paused: true; reason: string } | { paused: false },
): Promise<PayoutsPauseState> {
  const { data, error } = await supabase.rpc('fn_admin_set_payouts_pause', {
    p_paused: input.paused,
    ...(input.paused ? { p_reason: input.reason } : {}),
  });
  if (error) throw new Error(error.message);
  return parsePayoutsPause(data);
}
