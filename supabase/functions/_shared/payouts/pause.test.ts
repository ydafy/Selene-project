import { describe, expect, it } from 'bun:test';

import { readPayoutsPause, type PayoutsPauseQuery } from './pause';

const query =
  (result: Awaited<ReturnType<PayoutsPauseQuery>>): PayoutsPauseQuery =>
  async () =>
    result;

describe('readPayoutsPause (#777, S4)', () => {
  it('reads the setting when the row says payouts run', async () => {
    expect(
      await readPayoutsPause(
        query({ data: { payouts_paused: false }, error: null }),
      ),
    ).toEqual({ paused: false, source: 'setting' });
  });

  it('reads the setting when the row says payouts are paused', async () => {
    expect(
      await readPayoutsPause(
        query({ data: { payouts_paused: true }, error: null }),
      ),
    ).toEqual({ paused: true, source: 'setting' });
  });

  it('treats a missing settings row as paused', async () => {
    expect(await readPayoutsPause(query({ data: null, error: null }))).toEqual({
      paused: true,
      source: 'missing_row',
    });
  });

  it('treats a failed read as paused', async () => {
    expect(
      await readPayoutsPause(
        query({ data: null, error: { message: 'connection reset' } }),
      ),
    ).toEqual({ paused: true, source: 'read_failed' });
  });

  it('treats a thrown read as paused', async () => {
    expect(
      await readPayoutsPause(async () => {
        throw new Error('network down');
      }),
    ).toEqual({ paused: true, source: 'read_failed' });
  });

  it('treats a query resolving to nothing as paused', async () => {
    expect(await readPayoutsPause(async () => undefined as never)).toEqual({
      paused: true,
      source: 'read_failed',
    });
  });

  it('treats a value that is not a boolean as paused', async () => {
    for (const value of [null, 'false', 0, undefined]) {
      expect(
        await readPayoutsPause(
          query({ data: { payouts_paused: value }, error: null }),
        ),
      ).toEqual({ paused: true, source: 'invalid_value' });
    }
  });

  it('reads the setting again on every call', async () => {
    let paused = false;
    const live: PayoutsPauseQuery = async () => ({
      data: { payouts_paused: paused },
      error: null,
    });
    expect((await readPayoutsPause(live)).paused).toBe(false);
    paused = true;
    expect((await readPayoutsPause(live)).paused).toBe(true);
  });
});
