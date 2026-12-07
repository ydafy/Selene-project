import { afterAll, beforeEach, expect, it, mock, spyOn } from 'bun:test';
import { QUEUE_KEYS } from '../logic/inbox-copy';

// Keep the supabase mock out of the shared Bun module cache.
if (process.env.ATTENTION_COUNTS_API_CHILD !== '1') {
  it('checks the attention counts service in an isolated process', () => {
    const result = Bun.spawnSync({
      cmd: [process.execPath, 'test', import.meta.filename],
      env: { ...process.env, ATTENTION_COUNTS_API_CHILD: '1' },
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

  const calls: Array<{ name: string; options: Record<string, unknown> }> = [];
  let result: { data: unknown; error: unknown };
  mock.module('@/shared/lib/supabase', () => ({
    supabase: {
      functions: {
        invoke: async (name: string, options: Record<string, unknown>) => {
          calls.push({ name, options });
          return result;
        },
      },
    },
  }));
  const { fetchAttentionCounts } = await import('./attention-counts-api');
  const { EdgeFunctionError } = await import('@/shared/lib/edge-client');

  beforeEach(() => {
    calls.length = 0;
    result = { data: null, error: null };
  });

  it('reads the counts with a GET and no body', async () => {
    result = {
      data: {
        queues: QUEUE_KEYS.map((key) => ({
          key,
          count: key === 'verify' ? 3 : 0,
          oldest_at: key === 'verify' ? '2026-12-04T10:00:00.000Z' : null,
        })),
      },
      error: null,
    };
    const queues = await fetchAttentionCounts();
    expect(calls).toEqual([
      { name: 'get-admin-attention-counts', options: { method: 'GET' } },
    ]);
    expect(queues.find((queue) => queue.key === 'verify')).toEqual({
      key: 'verify',
      count: 3,
      oldestAt: '2026-12-04T10:00:00.000Z',
      error: null,
    });
  });

  it('fails the whole read on a malformed answer, never showing partial counts', async () => {
    result = { data: { queues: [{ key: 'verify', count: '3' }] }, error: null };
    await expect(fetchAttentionCounts()).rejects.toThrow();
  });

  it('keeps the server code of a refused call', async () => {
    result = {
      data: null,
      error: {
        message: 'Edge Function returned a non-2xx status code',
        context: { status: 403, json: async () => ({ error: 'ADMIN_ONLY' }) },
      },
    };
    const error = await fetchAttentionCounts().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(EdgeFunctionError);
    expect((error as InstanceType<typeof EdgeFunctionError>).code).toBe(
      'ADMIN_ONLY',
    );
  });
}
