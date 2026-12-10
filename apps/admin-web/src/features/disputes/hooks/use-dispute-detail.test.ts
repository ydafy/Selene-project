import { expect, it, mock } from 'bun:test';

// Keep the query and Supabase mocks out of the shared Bun module cache.
if (process.env.USE_DISPUTE_DETAIL_CHILD !== '1') {
  it('checks the dispute detail query in an isolated process', () => {
    const result = Bun.spawnSync({
      cmd: [process.execPath, 'test', import.meta.filename],
      env: { ...process.env, USE_DISPUTE_DETAIL_CHILD: '1' },
      stdout: 'pipe',
      stderr: 'pipe',
    });
    const output = new TextDecoder().decode(result.stderr);
    console.info(output);
    expect(result.exitCode, output).toBe(0);
  });
} else {
  const disputeId = 'dispute-1';
  const row = {
    id: disputeId,
    status: 'resolved',
    description: 'Llegó dañado',
    resolution_type: 'buyer',
    updated_at: '2026-11-01T10:00:00.000Z',
    buyer_evidence: null,
  };

  type Call = { table: string; steps: unknown[][] };
  let calls: Call[] = [];
  let rpcCalls: [string, unknown][] = [];
  let rpcResult: { data: unknown; error: unknown } = {
    data: 'Reembolso aprobado',
    error: null,
  };

  function builder(table: string) {
    const call: Call = { table, steps: [] };
    calls.push(call);
    const chain: Record<string, unknown> = {
      then: (
        resolve: (value: unknown) => unknown,
        reject: (reason: unknown) => unknown,
      ) => Promise.resolve({ data: row, error: null }).then(resolve, reject),
    };
    for (const method of ['select', 'eq', 'single']) {
      chain[method] = (...args: unknown[]) => {
        call.steps.push([method, ...args]);
        return chain;
      };
    }
    return chain;
  }

  let queryOptions: { queryFn: () => Promise<unknown> } = {
    queryFn: async () => undefined,
  };
  mock.module('@tanstack/react-query', () => ({
    useQuery: (options: typeof queryOptions) => {
      queryOptions = options;
      return {};
    },
  }));
  mock.module('@/shared/lib/supabase', () => ({
    supabase: {
      from: (table: string) => builder(table),
      rpc: async (name: string, args: unknown) => {
        rpcCalls.push([name, args]);
        return rpcResult;
      },
    },
  }));

  const { useDisputeDetail } = await import('./use-dispute-detail');

  // The mocked useQuery only captures the options, so the hook runs outside a render.
  async function load(hook: () => unknown) {
    calls = [];
    rpcCalls = [];
    hook();
    return queryOptions.queryFn();
  }

  /** The `disputes` columns the select names, without the embedded relations. */
  function disputeColumns(select: string) {
    let depth = 0;
    let top = '';
    for (const char of select) {
      if (char === '(') depth += 1;
      if (depth === 0) top += char;
      if (char === ')') depth -= 1;
    }
    return top
      .split(',')
      .map((part) => part.trim())
      .filter((part) => part && !part.includes(':'));
  }

  it('names the disputes columns and never selects admin_notes or *', async () => {
    await load(() => useDisputeDetail(disputeId));
    expect(calls).toHaveLength(1);
    expect(calls[0].table).toBe('disputes');
    const select = calls[0].steps.find((step) => step[0] === 'select')?.[1];
    expect(typeof select).toBe('string');
    expect(disputeColumns(select as string).sort()).toEqual(
      [
        'buyer_evidence',
        'description',
        'id',
        'resolution_type',
        'status',
        'updated_at',
      ].sort(),
    );
    expect(select as string).not.toContain('admin_notes');
    expect(calls[0].steps).toContainEqual(['eq', 'id', disputeId]);
  });

  it('reads the admin notes through the admin RPC and returns them with the row', async () => {
    rpcResult = { data: 'Reembolso aprobado', error: null };
    const detail = await load(() => useDisputeDetail(disputeId));
    expect(rpcCalls).toEqual([
      ['fn_get_dispute_admin_notes', { p_dispute_id: disputeId }],
    ]);
    expect(detail).toEqual({ ...row, admin_notes: 'Reembolso aprobado' });
  });

  it('returns null notes when the dispute has none', async () => {
    rpcResult = { data: null, error: null };
    expect(await load(() => useDisputeDetail(disputeId))).toEqual({
      ...row,
      admin_notes: null,
    });
  });

  it('fails the query when the notes RPC fails', async () => {
    const error = { message: 'UNAUTHORIZED_ADMIN_ONLY', code: '42501' };
    rpcResult = { data: null, error };
    await expect(load(() => useDisputeDetail(disputeId))).rejects.toEqual(
      error,
    );
  });
}
