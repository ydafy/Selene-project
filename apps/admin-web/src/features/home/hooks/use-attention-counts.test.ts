import { expect, it, mock } from 'bun:test';

// Keep query mocks out of the shared Bun module cache.
if (process.env.ATTENTION_COUNTS_HOOK_CHILD !== '1') {
  it('checks the attention counts hook in an isolated process', () => {
    const result = Bun.spawnSync({
      cmd: [process.execPath, 'test', import.meta.filename],
      env: { ...process.env, ATTENTION_COUNTS_HOOK_CHILD: '1' },
      stdout: 'pipe',
      stderr: 'pipe',
    });
    const output = new TextDecoder().decode(result.stderr);
    console.info(output);
    expect(result.exitCode, output).toBe(0);
  });
} else {
  type QueryOptions = {
    queryKey: readonly unknown[];
    queryFn: () => Promise<unknown>;
    refetchInterval: number;
  };
  let options: QueryOptions;
  let state: Record<string, unknown> = {};
  const refetch = async () => undefined as never;

  mock.module('@tanstack/react-query', () => ({
    useQuery: (next: QueryOptions) => {
      options = next;
      return { refetch, ...state };
    },
  }));
  mock.module('../lib/attention-counts-api', () => ({
    fetchAttentionCounts: async () => [{ key: 'verify', count: 1 }],
  }));
  const { useAttentionCounts } = await import('./use-attention-counts');
  const { ADMIN_ATTENTION_COUNTS_KEY } =
    await import('@/shared/lib/admin-attention-key');

  it('reads the counts under the shared key every 30 seconds', async () => {
    state = { data: undefined, isLoading: true };
    useAttentionCounts();
    expect(options.queryKey).toEqual(['admin-attention-counts']);
    expect(ADMIN_ATTENTION_COUNTS_KEY).toEqual(['admin-attention-counts']);
    expect(options.refetchInterval).toBe(30_000);
    expect(await options.queryFn()).toEqual([{ key: 'verify', count: 1 }]);
  });

  it('keeps an unknown reading apart from an empty one', () => {
    state = {
      data: undefined,
      isLoading: true,
      isError: false,
      isFetching: true,
      dataUpdatedAt: 0,
      errorUpdatedAt: 0,
    };
    expect(useAttentionCounts()).toEqual({
      queues: null,
      isLoading: true,
      isError: false,
      isFetching: true,
      updatedAt: null,
      failedAt: null,
      refetch,
    });
    state = {
      data: [],
      isLoading: false,
      isError: true,
      isFetching: false,
      dataUpdatedAt: 10,
      errorUpdatedAt: 20,
    };
    expect(useAttentionCounts()).toMatchObject({
      queues: [],
      isError: true,
      updatedAt: 10,
      failedAt: 20,
    });
  });
}
