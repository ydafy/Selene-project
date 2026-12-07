import { afterEach, beforeEach, expect, it, mock, spyOn } from 'bun:test';
import * as React from 'react';

if (process.env.PRODUCT_SCREEN_CHILD !== '1') {
  it('checks the product management screen in an isolated process', () => {
    const result = Bun.spawnSync({
      cmd: [process.execPath, 'test', import.meta.filename],
      env: { ...process.env, PRODUCT_SCREEN_CHILD: '1' },
      stdout: 'pipe',
      stderr: 'pipe',
    });
    const output = new TextDecoder().decode(result.stderr);
    console.info(output);
    expect(result.exitCode, output).toBe(0);
  });
} else {
  const row = (name: string, status: string, deletedAt: string | null) => ({
    id: `id-${name}`,
    name,
    price_cents: 150000,
    status,
    category: 'GPU',
    condition: 'used',
    created_at: '2026-12-01T00:00:00.000Z',
    deleted_at: deletedAt,
    seller_id: 'seller-1',
    seller: { username: 'vendedor' },
  });
  const ACTIVE = [
    row('Verificado', 'verified', null),
    row('Reservado', 'reserved', null),
    row('Disputado', 'in_dispute', null),
  ];
  const HISTORY = [
    row('Vendido', 'sold', null),
    row('Rechazado', 'rejected', null),
    row('Escondido', 'hidden', '2026-12-05T00:00:00.000Z'),
    row('Suspendido', 'hidden', null),
  ];

  let tabs: string[] = [];
  let softDeleteCalls: unknown[] = [];
  let restoreCalls: unknown[] = [];

  mock.module('@/shared/hooks/use-debounce', () => ({
    useDebounce: (value: string) => value,
  }));
  mock.module('../hooks/use-admin-product', () => ({
    useAdminProduct: (tab: string) => {
      tabs.push(tab);
      return {
        products: tab === 'active' ? ACTIVE : HISTORY,
        total: 3,
        isLoading: false,
        isError: false,
        refetch: () => undefined,
        fetchNextPage: () => undefined,
        hasNextPage: false,
        isFetchingNextPage: false,
        softDelete: async (input: unknown) => {
          softDeleteCalls.push(input);
        },
        isDeleting: false,
        restoreProduct: async (id: string) => {
          restoreCalls.push(id);
        },
        isRestoring: false,
      };
    },
  }));
  mock.module('../hooks/use-admin-product-counts', () => ({
    useAdminProductCounts: () => ({
      activeCount: 12,
      historyCount: 34,
      isLoading: false,
    }),
  }));
  mock.module('@/shared/ui/input-modal', () => ({
    InputModal: () => null,
  }));

  const { ProductManagementPage } = await import('./product-management-screen');
  const { InputModal } = await import('@/shared/ui/input-modal');
  const { renderToStaticMarkup } = await import('react-dom/server');

  type Element = React.ReactElement<Record<string, unknown>>;
  const nodes = (value: React.ReactNode): Element[] =>
    Array.isArray(value)
      ? value.flatMap(nodes)
      : React.isValidElement<Record<string, unknown>>(value)
        ? [value, ...nodes(value.props.children as React.ReactNode)]
        : [];

  function harness() {
    let cursor = 0;
    const states: unknown[] = [];
    spyOn(React, 'useState').mockImplementation(((initial: unknown) => {
      const i = cursor++;
      if (!(i in states)) states[i] = initial;
      return [
        states[i],
        (next: unknown) => {
          states[i] = typeof next === 'function' ? next(states[i]) : next;
        },
      ];
    }) as typeof React.useState);
    spyOn(React, 'useCallback').mockImplementation(
      ((fn: unknown) => fn) as typeof React.useCallback,
    );
    const render = () => {
      cursor = 0;
      return ProductManagementPage();
    };
    const labels = () =>
      nodes(render())
        .map((node) => node.props['aria-label'])
        .filter(
          (label): label is string =>
            typeof label === 'string' && / producto /.test(label),
        );
    const click = (label: string) =>
      (
        nodes(render()).find((node) => node.props['aria-label'] === label)!
          .props.onClick as () => void
      )();
    const openTab = (id: string) =>
      (
        nodes(render()).find((node) => node.props.id === `tab-${id}`)!.props
          .onClick as () => void
      )();
    const modal = () =>
      nodes(render()).find((node) => node.type === InputModal)?.props as
        React.ComponentProps<typeof InputModal> | undefined;
    return { render, labels, click, openTab, modal };
  }

  beforeEach(() => {
    tabs = [];
    softDeleteCalls = [];
    restoreCalls = [];
  });
  afterEach(() => mock.restore());

  it('shows each tab with its count', () => {
    const markup = renderToStaticMarkup(harness().render());
    expect(markup).toMatch(/Activos<span[^>]*>12<\/span>/);
    expect(markup).toMatch(/Historial<span[^>]*>34<\/span>/);
  });

  it('offers hide only for the active products outside a money flow', () => {
    const h = harness();
    expect(h.labels()).toEqual(['Ocultar producto Verificado']);
    expect(tabs.at(-1)).toBe('active');
  });

  it('offers hide for rejected and held, restore for deleted and nothing for sold in history', () => {
    const h = harness();
    h.openTab('history');
    expect(h.labels()).toEqual([
      'Ocultar producto Rechazado',
      'Restaurar producto Escondido',
      'Ocultar producto Suspendido',
    ]);
    expect(tabs.at(-1)).toBe('history');
    const markup = renderToStaticMarkup(h.render());
    expect(markup).toContain('Oculto');
    expect(markup).not.toContain('Eliminado');
  });

  it('speaks plain Spanish in the header and the search', () => {
    const markup = renderToStaticMarkup(harness().render());
    expect(markup).not.toContain('soft-delete');
    expect(markup).toContain(
      'Oculta publicaciones que no deben verse en la app y restáuralas cuando haga falta.',
    );
    expect(markup).toContain(
      'placeholder="Buscar por nombre, categoría, descripción o especificaciones..."',
    );
  });

  it('sends the reason typed in the modal and closes it after hiding', async () => {
    const h = harness();
    expect(h.modal()).toBeUndefined();
    h.click('Ocultar producto Verificado');
    expect(h.modal()?.isOpen).toBe(true);
    expect(h.modal()?.minLength).toBe(5);
    await h.modal()!.onConfirm('Fotos engañosas');
    expect(softDeleteCalls).toEqual([
      { productId: 'id-Verificado', reason: 'Fotos engañosas' },
    ]);
    expect(h.modal()).toBeUndefined();
  });

  it('restores a hidden product by its id', () => {
    const h = harness();
    h.openTab('history');
    h.click('Restaurar producto Escondido');
    expect(restoreCalls).toEqual(['id-Escondido']);
  });
}
