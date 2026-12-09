import { expect, it, mock } from 'bun:test';

// Keep the query, Supabase and Sentry mocks out of the shared Bun module cache.
if (process.env.USER_DETAIL_REPORTS_CHILD !== '1') {
  it('checks the user detail reads in an isolated process', () => {
    const result = Bun.spawnSync({
      cmd: [process.execPath, 'test', import.meta.filename],
      env: { ...process.env, USER_DETAIL_REPORTS_CHILD: '1' },
      stdout: 'pipe',
      stderr: 'pipe',
    });
    const output = new TextDecoder().decode(result.stderr);
    console.info(output);
    expect(result.exitCode, output).toBe(0);
  });
} else {
  type Call = {
    table: string;
    select?: string;
    selectOptions?: unknown;
    filters: unknown[][];
  };
  type Response = { data: unknown; error: unknown; count: number | null };
  let calls: Call[] = [];
  /** Per-table answer; a table missing here answers an empty list. */
  let responses: Record<string, Response> = {};
  /** Tables whose request rejects, like a failed fetch. */
  let throwing = new Set<string>();

  const reportRow = {
    id: 'report-1',
    created_at: '2026-11-17T10:00:00.000Z',
    reason: 'fraud',
    details: 'Pidió el pago fuera de la app',
    status: 'open',
    outcome: null,
    resolved_at: null,
    reporter: { username: 'compradora' },
  };
  const deniedError = {
    code: '42501',
    message: 'permission denied for table addresses, user x@y.z',
    details: null,
    hint: null,
  };

  const defaults = (): Record<string, Response> => ({
    admin_user_directory_view: {
      data: { id: 'user-1', username: 'vendedor' },
      error: null,
      count: null,
    },
    reports: { data: [reportRow], error: null, count: 23 },
    products: { data: [{ id: 'product-1' }], error: null, count: 57 },
    reviews: { data: [{ id: 'review-1' }], error: null, count: 31 },
    profiles: { data: { average_rating: 4.3 }, error: null, count: null },
    profiles_private: {
      data: {
        stripe_account_id: 'acct_secret',
        stripe_onboarding_status: 'complete',
        phone_number: '5512345678',
        last_sign_in_at: '2026-12-01T10:00:00.000Z',
      },
      error: null,
      count: null,
    },
    seller_trust_stats: {
      data: { processed_count: 4, verified_count: 3 },
      error: null,
      count: null,
    },
  });

  function builder(table: string) {
    const call: Call = { table, filters: [] };
    calls.push(call);
    // PostgREST returns a count only when the select asks for one.
    const respond = () => {
      if (throwing.has(table)) throw new TypeError('Failed to fetch');
      const base = responses[table] ?? { data: [], error: null, count: 0 };
      const counted =
        (call.selectOptions as { count?: string } | undefined)?.count ===
        'exact';
      return { ...base, count: counted ? base.count : null };
    };
    const chain: Record<string, unknown> = {
      select: (columns: string, options?: unknown) => {
        call.select = columns;
        call.selectOptions = options;
        return chain;
      },
      then: (
        resolve: (value: unknown) => unknown,
        reject: (reason: unknown) => unknown,
      ) => Promise.resolve().then(respond).then(resolve, reject),
    };
    for (const method of [
      'eq',
      'neq',
      'or',
      'order',
      'limit',
      'single',
      'maybeSingle',
    ]) {
      chain[method] = (...args: unknown[]) => {
        call.filters.push([method, ...args]);
        return chain;
      };
    }
    return chain;
  }

  let queryFn: () => Promise<unknown> = async () => undefined;
  mock.module('@tanstack/react-query', () => ({
    useQuery: (options: { queryFn: () => Promise<unknown> }) => {
      queryFn = options.queryFn;
      return {};
    },
  }));
  mock.module('@/shared/lib/supabase', () => ({
    supabase: { from: (table: string) => builder(table) },
  }));
  const captured: [unknown, unknown][] = [];
  mock.module('@/shared/lib/sentry', () => ({
    captureError: (error: unknown, options?: unknown) => {
      captured.push([error, options]);
      return null;
    },
  }));
  console.warn = () => undefined;

  const { useUserDetail } = await import('./use-user-detail');

  async function load(hook: () => unknown) {
    calls = [];
    captured.length = 0;
    hook();
    return (await queryFn()) as Record<string, unknown>;
  }
  function reset() {
    responses = defaults();
    throwing = new Set();
  }
  const only = (table: string) => {
    const matches = calls.filter((c) => c.table === table);
    expect(matches).toHaveLength(1);
    return matches[0];
  };
  const columns = (call: Call) => (call.select ?? '').replace(/\s+/g, '');

  it('reads the reports against this user by target_user_id', async () => {
    reset();
    await load(() => useUserDetail('user-1'));
    const call = only('reports');
    expect(call.filters).toContainEqual(['eq', 'target_user_id', 'user-1']);
    expect(
      call.filters.some((f) => f[0] === 'eq' && f[1] === 'target_id'),
    ).toBe(false);
    expect(call.filters).toContainEqual([
      'order',
      'created_at',
      { ascending: false },
    ]);
    expect(call.filters).toContainEqual(['limit', 20]);
  });

  it('selects only the columns each PR 1 section renders', async () => {
    reset();
    await load(() => useUserDetail('user-1'));
    const expected: Record<string, string> = {
      admin_user_directory_view:
        'id,username,email,avatar_url,status,is_verified_seller,created_at',
      addresses:
        'id,label,is_default,street_line1,street_line2,district,city,state,country,zip_code,phone',
      products: 'id,name,images,price_cents,status,created_at',
      admin_user_notes:
        'id,content,created_at,admin:profiles!admin_id(username)',
      admin_audit_logs: 'id,action_type,created_at,admin:profiles(username)',
      reports:
        'id,created_at,reason,details,status,outcome,resolved_at,reporter:profiles!reporter_id(username)',
      reviews:
        'id,rating,comment,created_at,reviewer:profiles!reviews_reviewer_id_fkey(username)',
      profiles: 'average_rating',
      profiles_private:
        'stripe_account_id,stripe_onboarding_status,phone_number,last_sign_in_at',
      seller_trust_stats: 'processed_count,verified_count',
    };
    for (const [table, select] of Object.entries(expected)) {
      expect(columns(only(table))).toBe(select);
    }
    expect(only('reports').selectOptions).toEqual({ count: 'exact' });
    expect(only('profiles').filters).toContainEqual(['eq', 'id', 'user-1']);
  });

  it('returns the listed reports and the total count', async () => {
    reset();
    const detail = await load(() => useUserDetail('user-1'));
    expect(detail.reports).toEqual({
      ok: true,
      data: { rows: [reportRow], total: 23 },
    });
  });

  it('counts every product of the seller, not only the 20 listed', async () => {
    reset();
    const detail = await load(() => useUserDetail('user-1'));
    const call = only('products');
    expect(call.selectOptions).toEqual({ count: 'exact' });
    expect(call.filters).toContainEqual(['eq', 'seller_id', 'user-1']);
    expect(call.filters).toContainEqual(['limit', 20]);
    expect(detail.products).toEqual({
      ok: true,
      data: { rows: [{ id: 'product-1' }], total: 57 },
    });
  });

  it('reads the newest 20 reviews with their total count', async () => {
    reset();
    const detail = await load(() => useUserDetail('user-1'));
    const call = only('reviews');
    expect(call.selectOptions).toEqual({ count: 'exact' });
    expect(call.filters).toContainEqual(['eq', 'seller_id', 'user-1']);
    expect(call.filters).toContainEqual([
      'order',
      'created_at',
      { ascending: false },
    ]);
    expect(call.filters).toContainEqual(['limit', 20]);
    expect(detail.reviews).toEqual({
      ok: true,
      data: { rows: [{ id: 'review-1' }], total: 31 },
    });
  });

  it('takes the average rating from the profile aggregate', async () => {
    reset();
    const detail = await load(() => useUserDetail('user-1'));
    expect(detail.avgRating).toEqual({ ok: true, data: 4.3 });
  });

  it('gives Finanzas the onboarding status but never the Stripe account id', async () => {
    reset();
    const detail = await load(() => useUserDetail('user-1'));
    expect(detail.account).toEqual({
      ok: true,
      data: {
        hasStripeAccount: true,
        stripeOnboardingStatus: 'complete',
        phoneNumber: '5512345678',
        lastSignInAt: '2026-12-01T10:00:00.000Z',
      },
    });
    expect(JSON.stringify(detail)).not.toContain('acct_secret');
  });

  it('marks a failed section and keeps the others', async () => {
    reset();
    responses.addresses = { data: null, error: deniedError, count: null };
    const detail = await load(() => useUserDetail('user-1'));
    expect(detail.addresses).toEqual({ ok: false });
    expect(detail.reports).toEqual({
      ok: true,
      data: { rows: [reportRow], total: 23 },
    });
    expect(detail.profile).toEqual({ id: 'user-1', username: 'vendedor' });
  });

  it('reports a failed section to Sentry by code and section, never its message', async () => {
    reset();
    responses.addresses = { data: null, error: deniedError, count: null };
    await load(() => useUserDetail('user-1'));
    expect(captured).toHaveLength(1);
    const [sent, options] = captured[0];
    expect((sent as Error).message).toBe('RPC 42501 in user-detail-addresses');
    expect(options).toEqual({
      fingerprint: ['rpc', '42501', 'user-detail-addresses'],
    });
    expect(JSON.stringify(captured)).not.toContain('x@y.z');
  });

  it.each([
    ['addresses', 'addresses'],
    ['products', 'products'],
    ['admin_user_notes', 'internalNotes'],
    ['admin_audit_logs', 'auditLogs'],
    ['reports', 'reports'],
    ['reviews', 'reviews'],
    ['profiles', 'avgRating'],
    ['profiles_private', 'account'],
    ['seller_trust_stats', 'sellerTrustStats'],
  ])(
    'never turns a failed %s read into an empty or zero value',
    async (table, key) => {
      reset();
      responses[table] = { data: null, error: deniedError, count: null };
      const failed = await load(() => useUserDetail('user-1'));
      expect(failed[key]).toEqual({ ok: false });
      reset();
      throwing.add(table);
      const thrown = await load(() => useUserDetail('user-1'));
      expect(thrown[key]).toEqual({ ok: false });
    },
  );

  it('still fails the whole page when the profile read fails', async () => {
    reset();
    responses.admin_user_directory_view = {
      data: null,
      error: deniedError,
      count: null,
    };
    calls = [];
    useUserDetail('user-1');
    await expect(queryFn()).rejects.toBe(deniedError);
  });

  it('keeps the order and dispute reads as they are until PR 2', async () => {
    reset();
    await load(() => useUserDetail('user-1'));
    const selects = calls
      .filter((c) => ['orders', 'order_items', 'disputes'].includes(c.table))
      .map((c) => [c.table, columns(c), c.selectOptions, c.filters]);
    expect(selects).toEqual([
      [
        'orders',
        'id',
        { count: 'exact', head: true },
        [
          ['eq', 'buyer_id', 'user-1'],
          ['neq', 'status', 'cancelled'],
          ['neq', 'status', 'refunded'],
        ],
      ],
      [
        'order_items',
        'id,orders!inner(status)',
        { count: 'exact', head: true },
        [
          ['eq', 'seller_id', 'user-1'],
          ['eq', 'orders.status', 'cancelled'],
        ],
      ],
      [
        'orders',
        'id',
        { count: 'exact', head: true },
        [
          ['eq', 'buyer_id', 'user-1'],
          ['eq', 'status', 'cancelled'],
        ],
      ],
      [
        'order_items',
        '*,product:products(name,images,price_cents),orders!inner(status,buyer_id,created_at)',
        undefined,
        [
          ['eq', 'orders.buyer_id', 'user-1'],
          ['order', 'created_at', { ascending: false }],
          ['limit', 20],
        ],
      ],
      [
        'order_items',
        'price_at_purchase_cents,orders!inner(status)',
        undefined,
        [
          ['eq', 'seller_id', 'user-1'],
          ['eq', 'orders.status', 'completed'],
        ],
      ],
      [
        'disputes',
        'id,status,reason,resolution_type,created_at,order_id,seller_id,buyer_id',
        undefined,
        [
          ['or', 'seller_id.eq.user-1,buyer_id.eq.user-1'],
          ['order', 'created_at', { ascending: false }],
          ['limit', 10],
        ],
      ],
    ]);
  });

  it('keeps hiding a failed order or dispute read until PR 2', async () => {
    reset();
    responses.disputes = { data: null, error: deniedError, count: null };
    const detail = await load(() => useUserDetail('user-1'));
    expect(detail.disputes).toEqual([]);
    expect(captured).toEqual([]);
  });
}
