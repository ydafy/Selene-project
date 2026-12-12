import type { QueryClient } from '@tanstack/react-query';
import { PAYOUTS_PAUSE_KEY } from '../hooks/payment-query-keys';
import type { PayoutsPauseState } from './payouts-pause';

/**
 * Writes the state a pause or resume returned. A background read that started
 * before the write would otherwise land after it and show the old state, so
 * it is cancelled first (#777).
 */
export async function writePayoutsPauseCache(
  queryClient: QueryClient,
  state: PayoutsPauseState,
): Promise<void> {
  await queryClient.cancelQueries({ queryKey: PAYOUTS_PAUSE_KEY });
  queryClient.setQueryData(PAYOUTS_PAUSE_KEY, state);
}
