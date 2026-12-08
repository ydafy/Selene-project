import { expect, it, mock } from 'bun:test';

// Keep the query and Supabase mocks out of the shared Bun module cache.
if (process.env.USE_USERS_CHILD !== '1') {
  it('checks the users directory query in an isolated process', () => {
    const result = Bun.spawnSync({
      cmd: [process.execPath, 'test', import.meta.filename],
      env: { ...process.env, USE_USERS_CHILD: '1' },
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
  let response: { data: unknown; error: unknown; count: number | null } = {
    data: [],
    error: null,
    count: 0,
  };

  function builder(table: string) {
    const call: Call = { table, steps: [] };
    calls.push(call);
    const chain: Record<string, unknown> = {
      then: (
        resolve: (value: unknown) => unknown,
        reject: (reason: unknown) => unknown,
      ) => Promise.resolve(response).then(resolve, reject),
    };
    for (const method of ['select', 'eq', 'neq', 'or', 'order', 'range']) {
      chain[method] = (...args: unknown[]) => {
        call.steps.push([method, ...args]);
        return chain;
      };
    }
    return chain;
  }

  let queryOptions: {
    queryKey: unknown[];
    queryFn: () => Promise<unknown>;
  } = { queryKey: [], queryFn: async () => undefined };
  mock.module('@tanstack/react-query', () => ({
    useQuery: (options: typeof queryOptions) => {
      queryOptions = options;
      return {};
    },
  }));
  mock.module('@/shared/lib/supabase', () => ({
    supabase: { from: (table: string) => builder(table) },
  }));
  // The hook logs the Supabase error before throwing it.
  console.error = () => undefined;

  const { useUsers } = await import('./use-users');

  async function load(hook: () => unknown) {
    calls = [];
    hook();
    const result = await queryOptions.queryFn();
    expect(calls).toHaveLength(1);
    expect(calls[0].table).toBe('admin_user_directory_view');
    return { result, steps: calls[0].steps };
  }

  const named = (steps: unknown[][], method: string) =>
    steps.filter((step) => step[0] === method);

  it('reads the directory with an exact count and no filter by default', async () => {
    response = { data: [], error: null, count: 0 };
    const { steps } = await load(() => useUsers(''));
    expect(named(steps, 'select')).toEqual([
      ['select', '*', { count: 'exact' }],
    ]);
    expect(named(steps, 'or')).toEqual([]);
    expect(named(steps, 'eq')).toEqual([]);
    expect(named(steps, 'neq')).toEqual([]);
    expect(queryOptions.queryKey).toEqual(['users', '', 0, 'all', 'newest']);
  });

  it('searches username and email with a quoted contains pattern', async () => {
    const { steps } = await load(() => useUsers('ana'));
    expect(named(steps, 'or')).toEqual([
      ['or', 'username.ilike."%ana%",email.ilike."%ana%"'],
    ]);
  });

  it('escapes PostgREST and LIKE special characters in the search', async () => {
    const { steps } = await load(() => useUsers('a,b.c:d(e)f"g\\h%i_j'));
    const pattern = '"%a,b.c:d(e)f\\"g\\\\\\\\h\\\\%i\\\\_j%"';
    expect(named(steps, 'or')).toEqual([
      ['or', `username.ilike.${pattern},email.ilike.${pattern}`],
    ]);
  });

  it('does not filter on a blank search', async () => {
    const { steps } = await load(() => useUsers('   '));
    expect(named(steps, 'or')).toEqual([]);
  });

  it('looks up a UUID search by id instead of by text', async () => {
    const id = '00000000-0000-4000-8000-000000000005';
    const { steps } = await load(() => useUsers(id));
    expect(named(steps, 'eq')).toEqual([['eq', 'id', id]]);
    expect(named(steps, 'or')).toEqual([]);
  });

  it('filters by account status', async () => {
    const { steps } = await load(() => useUsers('', 0, 'suspended'));
    expect(named(steps, 'eq')).toEqual([['eq', 'status', 'suspended']]);
    expect(named(steps, 'neq')).toEqual([]);
  });

  it('filters VIPs as verified sellers that are not banned', async () => {
    const { steps } = await load(() => useUsers('', 0, 'vip'));
    expect(named(steps, 'eq')).toEqual([['eq', 'is_verified_seller', true]]);
    expect(named(steps, 'neq')).toEqual([['neq', 'status', 'banned']]);
  });

  it('sorts newest first by default and for an unknown sort', async () => {
    for (const sort of ['newest', 'unknown']) {
      const { steps } = await load(() => useUsers('', 0, 'all', sort));
      expect(named(steps, 'order')).toEqual([
        ['order', 'created_at', { ascending: false }],
        ['order', 'id', { ascending: true }],
      ]);
    }
  });

  it('sorts oldest first', async () => {
    const { steps } = await load(() => useUsers('', 0, 'all', 'oldest'));
    expect(named(steps, 'order')).toEqual([
      ['order', 'created_at', { ascending: true }],
      ['order', 'id', { ascending: true }],
    ]);
  });

  it('sorts by most sales first', async () => {
    const { steps } = await load(() => useUsers('', 0, 'all', 'sales'));
    expect(named(steps, 'order')).toEqual([
      ['order', 'sold_count', { ascending: false }],
      ['order', 'id', { ascending: true }],
    ]);
  });

  it('reads one page of 20 users', async () => {
    const first = await load(() => useUsers('', 0));
    expect(named(first.steps, 'range')).toEqual([['range', 0, 19]]);
    const third = await load(() => useUsers('', 2));
    expect(named(third.steps, 'range')).toEqual([['range', 40, 59]]);
  });

  it('returns the users, the total count and the page size', async () => {
    const users = [{ id: 'user-1' }];
    response = { data: users, error: null, count: 41 };
    const { result } = await load(() => useUsers(''));
    expect(result).toEqual({ users, totalCount: 41, pageSize: 20 });
    response = { data: [], error: null, count: 0 };
  });

  it('throws the Supabase error so the screen shows its error state', async () => {
    const error = { code: '42501', message: 'denied', details: '', hint: '' };
    response = { data: null, error, count: null };
    calls = [];
    useUsers('');
    await expect(queryOptions.queryFn()).rejects.toBe(error);
    response = { data: [], error: null, count: 0 };
  });
}
