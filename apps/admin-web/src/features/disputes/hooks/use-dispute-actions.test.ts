import { beforeEach, expect, it, mock } from 'bun:test';

// Keep query and provider mocks out of the shared Bun module cache.
if (process.env.DISPUTE_ACTIONS_HOOK_CHILD !== '1') {
  it('checks the dispute actions hook in an isolated process', () => {
    const result = Bun.spawnSync({
      cmd: [process.execPath, 'test', import.meta.filename],
      env: { DISPUTE_ACTIONS_HOOK_CHILD: '1' },
      stdout: 'pipe',
      stderr: 'pipe',
    });
    const output = new TextDecoder().decode(result.stderr);
    console.info(output);
    expect(result.exitCode, output).toBe(0);
  });
} else {
  type MutationOptions = {
    mutationFn: (input: unknown) => Promise<unknown>;
    onSuccess?: (result: unknown) => Promise<void> | void;
    onError?: (error: Error) => Promise<void> | void;
  };
  const invalidations: unknown[] = [];
  const toasts: Array<[string, string]> = [];
  const edgeCalls: Array<[string, unknown]> = [];
  let edgeError: Error | null;

  mock.module('@tanstack/react-query', () => ({
    useMutation: (options: MutationOptions) => ({
      isPending: false,
      mutateAsync: async (input: unknown) => {
        try {
          const result = await options.mutationFn(input);
          await options.onSuccess?.(result);
          return result;
        } catch (error) {
          await options.onError?.(error as Error);
          throw error;
        }
      },
    }),
    useQueryClient: () => ({
      invalidateQueries: async (filters: unknown) => {
        invalidations.push(filters);
      },
    }),
  }));
  mock.module('sonner', () => ({
    toast: {
      success: (message: string) => toasts.push(['success', message]),
      error: (message: string) => toasts.push(['error', message]),
      warning: (message: string) => toasts.push(['warning', message]),
    },
  }));
  mock.module('@/shared/lib/supabase', () => ({ supabase: {} }));
  mock.module('@/shared/store/use-auth-store', () => ({
    useAuthStore: () => ({ user: { id: 'admin-1' } }),
  }));
  mock.module('@/shared/lib/edge-client', () => ({
    invokeEdge: async (name: string, body: unknown) => {
      edgeCalls.push([name, body]);
      if (edgeError) throw edgeError;
      return { success: true };
    },
  }));

  const { useDisputeActions } = await import('./use-dispute-actions');

  beforeEach(() => {
    invalidations.length = 0;
    toasts.length = 0;
    edgeCalls.length = 0;
    edgeError = null;
  });

  it('resolves with the exact payload and refreshes the case, the list and the home counts', async () => {
    const { resolveDispute } = useDisputeActions('dispute-1');
    await resolveDispute({ verdict: 'buyer', adminNote: 'Producto dañado' });
    expect(edgeCalls).toEqual([
      [
        'resolve-dispute',
        {
          disputeId: 'dispute-1',
          verdict: 'buyer',
          adminNote: 'Producto dañado',
        },
      ],
    ]);
    expect(invalidations).toEqual([
      { queryKey: ['dispute-detail', 'dispute-1'] },
      { queryKey: ['admin-disputes'] },
      { queryKey: ['admin-attention-counts'] },
    ]);
    expect(toasts).toEqual([['success', 'Veredicto emitido con éxito.']]);
  });

  it('neither refreshes nor confirms a refused verdict', async () => {
    edgeError = new Error('DISPUTE_NOT_OPEN');
    const { resolveDispute } = useDisputeActions('dispute-1');
    await expect(
      resolveDispute({ verdict: 'seller', adminNote: 'x' }),
    ).rejects.toThrow('DISPUTE_NOT_OPEN');
    expect(invalidations).toEqual([]);
    expect(toasts).toEqual([['error', 'Error al resolver: DISPUTE_NOT_OPEN']]);
  });
}
