import { expect, it, mock } from 'bun:test';

// Keep the query and Supabase mocks out of the shared Bun module cache.
if (process.env.USE_ACTIVE_DISPUTES_CHILD !== '1') {
  it('checks the disputes monitor query in an isolated process', () => {
    const result = Bun.spawnSync({
      cmd: [process.execPath, 'test', import.meta.filename],
      env: { ...process.env, USE_ACTIVE_DISPUTES_CHILD: '1' },
      stdout: 'pipe',
      stderr: 'pipe',
    });
    const output = new TextDecoder().decode(result.stderr);
    console.info(output);
    expect(result.exitCode, output).toBe(0);
  });
} else {
  type Call = { table: string; steps: unknown[][] };
  let calls: Call[] = [];

  function builder(table: string) {
    const call: Call = { table, steps: [] };
    calls.push(call);
    const chain: Record<string, unknown> = {
      then: (
        resolve: (value: unknown) => unknown,
        reject: (reason: unknown) => unknown,
      ) => Promise.resolve({ data: [], error: null }).then(resolve, reject),
    };
    for (const method of ['select', 'in', 'or', 'order']) {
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
    supabase: { from: (table: string) => builder(table) },
  }));

  const { useActiveDisputes } = await import('./use-active-disputes');

  async function orSteps(hook: () => unknown) {
    calls = [];
    hook();
    await queryOptions.queryFn();
    expect(calls).toHaveLength(1);
    expect(calls[0].table).toBe('admin_disputes_monitor_view');
    return calls[0].steps.filter((step) => step[0] === 'or');
  }

  it('searches buyer and seller usernames with a quoted contains pattern', async () => {
    expect(await orSteps(() => useActiveDisputes('open', 'ana'))).toEqual([
      ['or', 'buyer_username.ilike."%ana%",seller_username.ilike."%ana%"'],
    ]);
  });

  it('escapes PostgREST and LIKE special characters in the search', async () => {
    const pattern = '"%a,b.c:d(e)f\\"g\\\\\\\\h\\\\%i\\\\_j%"';
    expect(
      await orSteps(() => useActiveDisputes('open', 'a,b.c:d(e)f"g\\h%i_j')),
    ).toEqual([
      [
        'or',
        `buyer_username.ilike.${pattern},seller_username.ilike.${pattern}`,
      ],
    ]);
  });

  it('looks up a UUID search by dispute or order id', async () => {
    const id = '0f8fad5b-d9cb-469f-a165-70867728950e';
    expect(await orSteps(() => useActiveDisputes('open', id))).toEqual([
      ['or', `dispute_id.eq.${id},order_id.eq.${id}`],
    ]);
  });

  it('does not filter on a blank search', async () => {
    expect(await orSteps(() => useActiveDisputes('open', '   '))).toEqual([]);
  });
}
