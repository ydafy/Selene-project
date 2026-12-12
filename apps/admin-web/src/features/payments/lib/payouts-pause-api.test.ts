import { afterAll, beforeEach, expect, it, mock, spyOn } from 'bun:test';

// Keep the supabase mock out of the shared Bun module cache.
if (process.env.PAUSE_API_CHILD !== '1') {
  it('checks the payout pause service in an isolated process', () => {
    const result = Bun.spawnSync({
      cmd: [process.execPath, 'test', import.meta.filename],
      env: { ...process.env, PAUSE_API_CHILD: '1' },
      stdout: 'pipe',
      stderr: 'pipe',
    });
    const output = new TextDecoder().decode(result.stderr);
    console.info(output);
    expect(result.exitCode, output).toBe(0);
  });
} else {
  const offlineFetch: typeof fetch = Object.assign(
    () => {
      throw new Error('Unexpected external request');
    },
    {
      preconnect: () => {
        throw new Error('Unexpected external preconnect');
      },
    },
  );
  const denyFetch = spyOn(globalThis, 'fetch').mockImplementation(offlineFetch);
  afterAll(() => denyFetch.mockRestore());

  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  let result: { data: unknown; error: unknown };
  mock.module('@/shared/lib/supabase', () => ({
    supabase: {
      rpc: async (name: string, args: Record<string, unknown>) => {
        calls.push({ name, args });
        return result;
      },
    },
  }));
  const { setPayoutsPause } = await import('./payouts-pause-api');

  // The exact value the server returned, microseconds included.
  const pausedAt = '2026-12-09T10:00:00.123456+00:00';
  const runningRow = {
    paused: false,
    reason: null,
    paused_at: null,
    paused_by: null,
    paused_by_username: null,
  };

  beforeEach(() => {
    calls.length = 0;
    result = { data: [runningRow], error: null };
  });

  it('resumes by naming the pause the admin confirmed (#777)', async () => {
    expect(await setPayoutsPause({ paused: false, pausedAt })).toEqual({
      paused: false,
      reason: null,
      pausedAt: null,
      pausedByUsername: null,
    });
    expect(calls).toEqual([
      {
        name: 'fn_admin_set_payouts_pause',
        args: { p_paused: false, p_expected_paused_at: pausedAt },
      },
    ]);
  });

  it('pauses with the reason only', async () => {
    result = {
      data: [
        {
          paused: true,
          reason: 'Revisión',
          paused_at: pausedAt,
          paused_by: 'admin-1',
          paused_by_username: 'ana',
        },
      ],
      error: null,
    };
    await setPayoutsPause({ paused: true, reason: 'Revisión' });
    expect(calls).toEqual([
      {
        name: 'fn_admin_set_payouts_pause',
        args: { p_paused: true, p_reason: 'Revisión' },
      },
    ]);
  });

  it('passes a refused resume on with the server code', async () => {
    result = { data: null, error: { message: 'PAYOUTS_PAUSE_CHANGED' } };
    await expect(setPayoutsPause({ paused: false, pausedAt })).rejects.toThrow(
      'PAYOUTS_PAUSE_CHANGED',
    );
  });
}
