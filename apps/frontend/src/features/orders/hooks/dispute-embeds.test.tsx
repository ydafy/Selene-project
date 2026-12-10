import { expect, mock, test } from 'bun:test';
import React from 'react';

// Every order and shipment query that embeds `disputes` names its columns and never
// asks for `admin_notes`, which `authenticated` cannot select.
if (process.env.SELENE_DISPUTE_EMBEDS_CHILD !== '1') {
  test('checks the dispute embeds in an isolated process', () => {
    const child = Bun.spawnSync({
      cmd: [process.execPath, 'test', import.meta.path],
      env: { ...process.env, SELENE_DISPUTE_EMBEDS_CHILD: '1' },
      stdout: 'pipe',
      stderr: 'pipe',
    });
    if (child.exitCode !== 0)
      throw new Error(new TextDecoder().decode(child.stderr));
    expect(child.exitCode).toBe(0);
  });
} else {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

  const selects: { table: string; columns: string }[] = [];
  function builder(table: string) {
    const single = { value: false };
    const chain: Record<string, unknown> = {
      then: (
        resolve: (value: unknown) => unknown,
        reject: (reason: unknown) => unknown,
      ) =>
        Promise.resolve({
          data: single.value ? null : [],
          error: null,
        }).then(resolve, reject),
      select: (columns: string) => {
        selects.push({ table, columns });
        return chain;
      },
      single: () => {
        single.value = true;
        return chain;
      },
    };
    for (const method of ['eq', 'order']) chain[method] = () => chain;
    return chain;
  }

  const queryFns: (() => Promise<unknown>)[] = [];
  mock.module('@tanstack/react-query', () => ({
    useQuery: (options: { queryFn: () => Promise<unknown> }) => {
      queryFns.push(options.queryFn);
      return { data: undefined };
    },
  }));
  mock.module('@/shared/lib/supabase', () => ({
    supabase: { from: (table: string) => builder(table) },
  }));
  mock.module('@/shared/lib/auth/auth-provider', () => ({
    useAuthContext: () => ({ session: { user: { id: 'user-1' } } }),
  }));
  mock.module('../store/use-review-store', () => ({
    useReviewStore: (
      select: (state: { ignoredOrderIds: string[] }) => unknown,
    ) => select({ ignoredOrderIds: [] }),
  }));
  mock.module('react-native', () => ({
    StyleSheet: { flatten: (style: unknown) => style },
  }));

  const { render } = await import('@testing-library/react-native');
  const { useOrderById, useMyPurchases, useMySales } =
    await import('./use-orders');
  const { useShipmentsByOrder, useShipmentById } =
    await import('./use-shipments');

  const Probe = () => {
    useOrderById('order-1');
    useMyPurchases('user-1');
    useMySales('user-1');
    useShipmentsByOrder('order-1');
    useShipmentById('shipment-1');
    return null;
  };

  // Every `disputes` column except `admin_notes`.
  const disputeColumns = [
    'buyer_evidence',
    'buyer_id',
    'created_at',
    'description',
    'id',
    'locked_at',
    'locked_by',
    'order_id',
    'reason',
    'resolution_type',
    'resolved_by',
    'return_delivered_at',
    'return_label_url',
    'return_last_tracked_at',
    'return_payout_id',
    'return_payout_status',
    'return_tracking_number',
    'seller_evidence',
    'seller_id',
    'shipment_id',
    'status',
    'updated_at',
  ];

  test('the embedded dispute types have no admin_notes', () => {
    type OrderDispute = import('../types/order-dispute').OrderDispute;
    type OrderPageDispute = NonNullable<
      import('./use-orders').CompatEnrichedOrder['dispute']
    >;
    // Each line compiles only while admin_notes is not a key of the type.
    const orderDispute: 'admin_notes' extends keyof OrderDispute
      ? never
      : true = true;
    const orderPageDispute: 'admin_notes' extends keyof OrderPageDispute
      ? never
      : true = true;
    expect([orderDispute, orderPageDispute]).toEqual([true, true]);
  });

  test('every disputes embed names its columns without admin_notes', async () => {
    const view = await render(<Probe />);
    expect(queryFns).toHaveLength(5);
    for (const queryFn of queryFns) await queryFn();
    await view.unmount();

    expect(selects.map((s) => s.table)).toEqual([
      'orders',
      'orders',
      'order_items',
      'shipments',
      'shipments',
    ]);
    const embeds = selects.flatMap(({ columns }) =>
      [...columns.matchAll(/disputes\(([^)]*)\)/g)].map(([, list]) => list),
    );
    // useOrderById 2, useMyPurchases 2, useMySales 2, shipments 1 + 1.
    expect(embeds).toHaveLength(8);
    for (const list of embeds) {
      expect(list.split(',').map((column) => column.trim())).toEqual(
        disputeColumns,
      );
    }
    for (const { columns } of selects)
      expect(columns).not.toContain('admin_notes');
  });
}
