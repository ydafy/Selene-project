import { describe, expect, it } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import { PAYOUTS_PAUSE_KEY } from '../hooks/payment-query-keys';
import type { PayoutsPauseState } from './payouts-pause';
import { writePayoutsPauseCache } from './payouts-pause-cache';

const active: PayoutsPauseState = {
  paused: false,
  reason: null,
  pausedAt: null,
  pausedByUsername: null,
};
const paused: PayoutsPauseState = {
  paused: true,
  reason: 'Revisión de fraude',
  pausedAt: '2026-12-09T08:00:00.000Z',
  pausedByUsername: 'ana',
};

describe('writePayoutsPauseCache (#777, S7)', () => {
  it('keeps the written state when a read that started before the write ends after it', async () => {
    const client = new QueryClient();
    let finishRead: (state: PayoutsPauseState) => void = () => undefined;
    const lateRead = client
      .fetchQuery({
        queryKey: PAYOUTS_PAUSE_KEY,
        queryFn: () =>
          new Promise<PayoutsPauseState>((resolve) => {
            finishRead = resolve;
          }),
      })
      .catch(() => undefined);

    await writePayoutsPauseCache(client, paused);
    finishRead(active);
    await lateRead;

    expect(client.getQueryData(PAYOUTS_PAUSE_KEY)).toEqual(paused);
  });
});
