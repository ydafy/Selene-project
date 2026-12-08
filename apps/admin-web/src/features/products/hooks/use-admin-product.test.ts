import { beforeEach, expect, it, mock } from 'bun:test';

// Keep query/provider mocks out of the shared Bun module cache.
if (process.env.ADMIN_PRODUCT_HOOK_CHILD !== '1') {
  it('checks the admin product hooks in an isolated process', () => {
    const result = Bun.spawnSync({
      cmd: [process.execPath, 'test', import.meta.filename],
      env: { ADMIN_PRODUCT_HOOK_CHILD: '1' },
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
    queryFn: (context: { pageParam?: number }) => Promise<unknown>;
    enabled?: boolean;
  };
  type MutationOptions = {
    mutationFn: (input: unknown) => Promise<unknown>;
    onSuccess?: (result: unknown) => Promise<void> | void;
    onError?: (error: Error) => Promise<void> | void;
    onSettled?: () => Promise<unknown> | unknown;
  };
  type Response = { data: unknown; error: unknown; count?: number | null };

  let infiniteOptions: QueryOptions;
  let queryOptions: QueryOptions[] = [];
  let builderCalls: unknown[][] = [];
  let response: Response;
  let rpcCalls: unknown[][] = [];
  let rpcResponse: { data: unknown; error: unknown };
  let role = 'admin';
  const invalidations: unknown[] = [];
  let invalidationResult: () => Promise<void>;
  const toasts: Array<[string, string]> = [];

  function builder(table: string) {
    builderCalls.push(['from', table]);
    const chain: Record<string, unknown> = {
      then: (
        resolve: (value: Response) => unknown,
        reject: (reason: unknown) => unknown,
      ) => Promise.resolve(response).then(resolve, reject),
    };
    for (const method of ['select', 'in', 'order', 'textSearch', 'range']) {
      chain[method] = (...args: unknown[]) => {
        builderCalls.push([method, ...args]);
        return chain;
      };
    }
    return chain;
  }

  mock.module('@tanstack/react-query', () => ({
    useInfiniteQuery: (options: QueryOptions) => {
      infiniteOptions = options;
      return { data: undefined, isLoading: false, isError: false };
    },
    useQuery: (options: QueryOptions) => {
      queryOptions.push(options);
      return { data: undefined, isLoading: false };
    },
    useMutation: (options: MutationOptions) => ({
      isPending: false,
      mutateAsync: async (input: unknown) => {
        try {
          const result = await options.mutationFn(input);
          await options.onSuccess?.(result);
          await options.onSettled?.();
          return result;
        } catch (error) {
          await options.onError?.(error as Error);
          await options.onSettled?.();
          throw error;
        }
      },
    }),
    useQueryClient: () => ({
      invalidateQueries: (filters: unknown) => {
        invalidations.push(filters);
        return invalidationResult();
      },
    }),
    keepPreviousData: undefined,
  }));
  mock.module('@/shared/lib/supabase', () => ({
    supabase: {
      from: (table: string) => builder(table),
      rpc: async (fn: string, args: unknown) => {
        rpcCalls.push([fn, args]);
        return rpcResponse;
      },
    },
  }));
  mock.module('@/shared/store/use-auth-store', () => ({
    useAuthStore: () => ({
      user: { id: 'admin-1' },
      profile: { role },
      initialized: true,
    }),
  }));
  mock.module('sonner', () => ({
    toast: {
      success: (message: string) => toasts.push(['success', message]),
      error: (message: string) => toasts.push(['error', message]),
    },
  }));

  const { useAdminProduct } = await import('./use-admin-product');
  const { useAdminProductCounts } = await import('./use-admin-product-counts');

  const bothTabsAndCounts = [
    { queryKey: ['admin-products'] },
    { queryKey: ['admin-products-counts'] },
  ];
  // A hide or restore can move a product in review out of or back into the
  // home's Verificación count.
  const countsThenBothTabs = [
    { queryKey: ['admin-attention-counts'] },
    ...bothTabsAndCounts,
  ];

  beforeEach(() => {
    builderCalls = [];
    queryOptions = [];
    rpcCalls = [];
    response = { data: [], error: null, count: 0 };
    rpcResponse = { data: true, error: null };
    role = 'admin';
    invalidations.length = 0;
    invalidationResult = async () => undefined;
    toasts.length = 0;
  });

  const settlesWithin = (action: Promise<unknown>) =>
    Promise.race([
      action.then(
        () => 'resolved',
        () => 'rejected',
      ),
      new Promise((resolve) => setTimeout(() => resolve('pending'), 50)),
    ]);

  it('resolves a hide when the RPC completes, without waiting for the refetches', async () => {
    invalidationResult = () => new Promise<void>(() => undefined);
    const { softDelete } = useAdminProduct('active', '');
    expect(
      await settlesWithin(
        softDelete({ productId: 'p1', reason: 'Motivo válido' }),
      ),
    ).toBe('resolved');
    expect(invalidations).toEqual(countsThenBothTabs);
  });

  it('settles a restore and a refused hide without waiting for the refetches', async () => {
    invalidationResult = () => new Promise<void>(() => undefined);
    const { restoreProduct, softDelete } = useAdminProduct('history', '');
    expect(await settlesWithin(restoreProduct('p1'))).toBe('resolved');
    rpcResponse = { data: false, error: null };
    expect(
      await settlesWithin(
        softDelete({ productId: 'p1', reason: 'Motivo válido' }),
      ),
    ).toBe('rejected');
    expect(invalidations).toEqual([
      ...countsThenBothTabs,
      ...bothTabsAndCounts,
    ]);
  });

  it('lists the active tab with its statuses, newest first, 20 per page', async () => {
    response = { data: [{ id: 'p1' }], error: null, count: 45 };
    useAdminProduct('active', '');
    expect(infiniteOptions.queryKey).toEqual(['admin-products', 'active', '']);
    expect(infiniteOptions.enabled).toBe(true);
    const page = await infiniteOptions.queryFn({ pageParam: 1 });
    expect(builderCalls).toEqual([
      ['from', 'products'],
      [
        'select',
        '*, seller:profiles!products_seller_id_fkey(username)',
        { count: 'exact' },
      ],
      ['in', 'status', ['verified', 'reserved', 'in_dispute']],
      ['order', 'created_at', { ascending: false }],
      ['range', 20, 39],
    ]);
    expect(page).toEqual({ data: [{ id: 'p1' }], nextPage: 2, total: 45 });
  });

  it('lists the history tab with sold, rejected and hidden products', async () => {
    useAdminProduct('history', '');
    await infiniteOptions.queryFn({ pageParam: 0 });
    expect(builderCalls).toContainEqual([
      'in',
      'status',
      ['sold', 'rejected', 'hidden'],
    ]);
  });

  it('searches the fts column with the cleaned term', async () => {
    useAdminProduct('active', " %rtx_ 4070' ");
    await infiniteOptions.queryFn({ pageParam: 0 });
    expect(builderCalls).toContainEqual([
      'textSearch',
      'fts',
      'rtx 4070',
      { config: 'simple', type: 'websearch' },
    ]);
  });

  it('does not query for a session that is not an admin', () => {
    role = 'user';
    useAdminProduct('active', '');
    useAdminProductCounts();
    expect(infiniteOptions.enabled).toBe(false);
    expect(queryOptions.map((o) => o.enabled)).toEqual([false, false]);
  });

  it('throws the list read error', async () => {
    response = { data: null, error: { message: 'boom' }, count: null };
    useAdminProduct('active', '');
    await expect(infiniteOptions.queryFn({ pageParam: 0 })).rejects.toEqual({
      message: 'boom',
    });
  });

  it('counts each tab by its status group without reading rows', async () => {
    response = { data: null, error: null, count: 7 };
    useAdminProductCounts();
    expect(queryOptions.map((o) => o.queryKey)).toEqual([
      ['admin-products-counts', 'active'],
      ['admin-products-counts', 'history'],
    ]);
    expect(await queryOptions[0].queryFn({})).toBe(7);
    expect(await queryOptions[1].queryFn({})).toBe(7);
    expect(builderCalls).toEqual([
      ['from', 'products'],
      ['select', '*', { count: 'exact', head: true }],
      ['in', 'status', ['verified', 'reserved', 'in_dispute']],
      ['from', 'products'],
      ['select', '*', { count: 'exact', head: true }],
      ['in', 'status', ['sold', 'rejected', 'hidden']],
    ]);
  });

  it('hides with the reason and refreshes both tabs and both counts', async () => {
    const { softDelete } = useAdminProduct('active', '');
    await softDelete({ productId: 'p1', reason: 'Fotos engañosas' });
    expect(rpcCalls).toEqual([
      [
        'fn_admin_soft_delete_product',
        { p_product_id: 'p1', p_reason: 'Fotos engañosas' },
      ],
    ]);
    expect(invalidations).toEqual(countsThenBothTabs);
    expect(toasts).toEqual([['success', 'Producto ocultado correctamente.']]);
  });

  it('restores and refreshes both tabs and both counts', async () => {
    const { restoreProduct } = useAdminProduct('history', '');
    await restoreProduct('p1');
    expect(rpcCalls).toEqual([
      ['fn_admin_restore_product', { p_product_id: 'p1' }],
    ]);
    expect(invalidations).toEqual(countsThenBothTabs);
    expect(toasts).toEqual([['success', 'Producto restaurado correctamente.']]);
  });

  it('shows a refused hide in plain Spanish and still refreshes both tabs and counts', async () => {
    rpcResponse = {
      data: null,
      error: { message: 'PRODUCT_IN_MONEY_FLOW', code: 'P0001' },
    };
    const { softDelete } = useAdminProduct('active', '');
    await expect(
      softDelete({ productId: 'p1', reason: 'Motivo válido' }),
    ).rejects.toBeDefined();
    expect(invalidations).toEqual(bothTabsAndCounts);
    expect(toasts).toEqual([
      [
        'error',
        'Este producto está en un pedido, una disputa o ya se vendió; no se puede ocultar.',
      ],
    ]);
  });

  it('says when the product was already hidden', async () => {
    rpcResponse = { data: false, error: null };
    const { softDelete } = useAdminProduct('active', '');
    await expect(
      softDelete({ productId: 'p1', reason: 'Motivo válido' }),
    ).rejects.toBeDefined();
    expect(invalidations).toEqual(bothTabsAndCounts);
    expect(toasts).toEqual([['error', 'Este producto ya estaba oculto.']]);
  });

  it('says when there was nothing to restore', async () => {
    rpcResponse = { data: false, error: null };
    const { restoreProduct } = useAdminProduct('history', '');
    await expect(restoreProduct('p1')).rejects.toBeDefined();
    expect(invalidations).toEqual(bothTabsAndCounts);
    expect(toasts).toEqual([
      ['error', 'No se encontró el producto o ya no estaba oculto.'],
    ]);
  });

  it('asks to sign in again when the restore is not authorized', async () => {
    rpcResponse = {
      data: null,
      error: { message: 'UNAUTHORIZED_ADMIN_ONLY', code: 'P0001' },
    };
    const { restoreProduct } = useAdminProduct('history', '');
    await expect(restoreProduct('p1')).rejects.toBeDefined();
    expect(invalidations).toEqual(bothTabsAndCounts);
    expect(toasts).toEqual([
      [
        'error',
        'Tu sesión no tiene permiso de administrador. Vuelve a iniciar sesión.',
      ],
    ]);
  });
}
