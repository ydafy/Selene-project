import { beforeEach, describe, expect, it, mock } from 'bun:test';
import * as React from 'react';
import type { QueueCount } from '../logic/attention-inbox';
import { QUEUE_KEYS, QUEUES } from '../logic/inbox-copy';

// Keep the hook mocks out of the shared Bun module cache.
if (process.env.ADMIN_HOME_SCREEN_CHILD !== '1') {
  it('checks the home inbox screen in an isolated process', () => {
    const result = Bun.spawnSync({
      cmd: [process.execPath, 'test', import.meta.filename],
      env: { ...process.env, ADMIN_HOME_SCREEN_CHILD: '1' },
      stdout: 'pipe',
      stderr: 'pipe',
    });
    const output = new TextDecoder().decode(result.stderr);
    console.info(output);
    expect(result.exitCode, output).toBe(0);
  });
} else {
  const HOUR = 3_600_000;
  const NOW = new Date(2026, 11, 6, 10, 42).getTime();
  const ago = (hours: number) => new Date(NOW - hours * HOUR).toISOString();

  type Counts = {
    queues: QueueCount[] | null;
    isLoading: boolean;
    isError: boolean;
    isFetching: boolean;
    updatedAt: number | null;
    failedAt: number | null;
    refetch: () => Promise<unknown>;
  };
  type Logs = {
    data: unknown[] | undefined;
    isLoading: boolean;
    isError: boolean;
    refetch: () => Promise<unknown>;
  };
  let counts: Counts;
  let logs: Logs;
  const refetches: string[] = [];

  mock.module('../hooks/use-attention-counts', () => ({
    useAttentionCounts: () => counts,
  }));
  mock.module('../hooks/use-audit-logs', () => ({
    useAuditLogs: () => logs,
  }));
  mock.module('../hooks/use-now', () => ({ useNow: () => NOW }));

  const { renderToStaticMarkup } = await import('react-dom/server');
  const { MemoryRouter } = await import('react-router-dom');
  const { DashboardHome } = await import('./dashboard-home-screen');

  const reading = (
    values: Partial<Record<QueueCount['key'], Partial<QueueCount>>>,
  ): QueueCount[] =>
    QUEUE_KEYS.map((key) => ({
      key,
      count: 0,
      oldestAt: null,
      error: null,
      ...values[key],
    }));

  const NORMAL_DAY = reading({
    failed: { count: 1, oldestAt: ago(72) },
    disputes: { count: 1, oldestAt: ago(26) },
    late: { count: 2, oldestAt: ago(5) },
    verify: { count: 3, oldestAt: ago(50) },
    ready: { count: 5, oldestAt: ago(6) },
  });

  const render = () =>
    renderToStaticMarkup(
      <MemoryRouter>
        <DashboardHome />
      </MemoryRouter>,
    );
  const text = (html: string) =>
    html
      .replace(/<[^>]+>/g, ' ')
      .replace(/&#x27;/g, "'")
      .replace(/&quot;/g, '"')
      .replace(/\s+/g, ' ');
  const count = (html: string, needle: string) => html.split(needle).length - 1;

  // Calls the function components of the screen (not library ones), so the
  // handlers of the rendered buttons can be found and pressed.
  type Element = React.ReactElement<Record<string, unknown>>;
  function expand(node: React.ReactNode): Element[] {
    if (Array.isArray(node)) return node.flatMap(expand);
    if (!React.isValidElement<Record<string, unknown>>(node)) return [];
    if (typeof node.type === 'function')
      return expand((node.type as (p: unknown) => React.ReactNode)(node.props));
    return [node, ...expand(node.props.children as React.ReactNode)];
  }
  const press = (label: string) => {
    const button = expand(<DashboardHome />).find(
      (node) =>
        node.type === 'button' &&
        text(renderToStaticMarkup(<>{node.props.children}</>)).includes(label),
    );
    if (!button) throw new Error(`No button "${label}"`);
    (button.props.onClick as () => void)();
  };

  beforeEach(() => {
    refetches.length = 0;
    counts = {
      queues: NORMAL_DAY,
      isLoading: false,
      isError: false,
      isFetching: false,
      updatedAt: NOW - 60_000,
      failedAt: null,
      refetch: async () => refetches.push('counts'),
    };
    logs = {
      data: [],
      isLoading: false,
      isError: false,
      refetch: async () => refetches.push('logs'),
    };
  });

  describe('a normal day', () => {
    it('titles the page and says when the counts were read', () => {
      const html = render();
      expect(html).toContain('<h1');
      expect(text(html)).toContain('Necesita atención');
      expect(text(html)).toContain('Actualizado hace 1 minuto (10:41)');
      expect(text(html)).toContain(
        'Tienes pendientes en 5 de 9 listas. Empieza por la de arriba.',
      );
    });

    it('lists the queues with items first, in the fixed order, each linking to its screen', () => {
      const html = render();
      const rows = [
        ...html.matchAll(
          /<a [^>]*aria-label="([^"]+)"[^>]*href="([^"]+)"|<a [^>]*href="([^"]+)"[^>]*aria-label="([^"]+)"/g,
        ),
      ].map((match) => [
        match[1] ?? match[4],
        (match[2] ?? match[3]).replaceAll('&amp;', '&'),
      ]);
      const open = rows.slice(0, 5);
      expect(open.map(([label]) => label.split(/[,:]/)[0])).toEqual([
        'Pagos con error o detenidos',
        'Disputas abiertas',
        'Paquetes que se movieron después de cancelar',
        'Productos en revisión',
        'Pagos listos para liberar',
      ]);
      expect(open.map(([, href]) => href)).toEqual([
        '/payments?tab=action-required&view=payouts',
        '/disputes',
        '/shipments',
        '/verify',
        '/payments?tab=ready',
      ]);
      expect(rows.slice(5).map(([label, href]) => [label, href])).toEqual([
        [
          'Reembolsos con problema: sin pendientes. Abrir en Pagos › Necesita atención › Reembolsos',
          '/payments?tab=action-required&view=refunds',
        ],
        [
          'Pagos vencidos: sin pendientes. Abrir en Pagos › Pagos vencidos',
          '/payments?tab=overdue',
        ],
        [
          'Cancelaciones por revisar: sin pendientes. Abrir en Envíos',
          '/shipments',
        ],
        ['Guías sin confirmar: sin pendientes. Abrir en Envíos', '/shipments'],
      ]);
    });

    it('shows each count with its unit, its hint, the age of its oldest item and its destination', () => {
      const page = text(render());
      expect(page).toContain(
        'Un comprador reportó un problema con su pedido. Revisa el caso y decide cómo resolverlo.',
      );
      expect(page).toContain('El más antiguo: hace 1 día');
      expect(page).toContain('Abrir en Disputas');
      expect(page).toMatch(/ 1 disputa /);
      expect(page).toMatch(/ 3 productos /);
      expect(page).toMatch(/ 1 pago /);
      expect(page).toMatch(/ 5 pagos /);
    });

    it('emphasizes items waiting more than 2 days on any list, in words', () => {
      const page = text(render());
      expect(page).toContain(
        'El más antiguo: hace 3 días · lleva más de 2 días esperando',
      );
      expect(page).toContain(
        'El más antiguo: hace 2 días · lleva más de 2 días esperando',
      );
      expect(count(page, 'lleva más de 2 días esperando')).toBe(2);
    });

    it('marks Urgente only the stuck-money queues that have items', () => {
      const html = render();
      expect(count(text(html), 'Urgente')).toBe(1);
      const urgent = reading({
        refunds: { count: 1, oldestAt: ago(1) },
        overdue: { count: 2, oldestAt: ago(1) },
        disputes: { count: 4, oldestAt: ago(1) },
      });
      counts.queues = urgent;
      expect(count(text(render()), 'Urgente')).toBe(2);
    });

    it('folds the empty lists into the expandable up-to-date group with their names', () => {
      const html = render();
      expect(html).toMatch(/<details(?![^>]*\sopen)[^>]*>/);
      expect(text(html)).toContain(
        'Al día · 4 listas sin pendientes Reembolsos con problema, Pagos vencidos, Cancelaciones por revisar, Guías sin confirmar',
      );
      expect(text(html)).toContain('Mostrar');
      expect(text(html)).toContain('Ocultar');
    });

    it('uses tabular figures for counts and ages', () => {
      const html = render();
      expect(count(html, 'tabular-nums')).toBeGreaterThanOrEqual(10);
    });

    it('refreshes the counts with Actualizar', () => {
      press('Actualizar');
      expect(refetches).toEqual(['counts']);
    });
  });

  it('keeps the queue names visible with placeholder counts while loading', () => {
    counts = {
      ...counts,
      queues: null,
      isLoading: true,
      isFetching: true,
      updatedAt: null,
    };
    const html = render();
    const page = text(html);
    expect(page).toContain('Buscando pendientes…');
    for (const queue of QUEUES) expect(page).toContain(queue.label);
    expect(html).toContain('aria-busy="true"');
    expect(page).not.toContain('Sin pendientes');
    expect(page).not.toContain('Tienes pendientes');
    expect(page).not.toMatch(/ \d+ (pagos?|productos?|disputas?) /);
  });

  describe('when the whole request fails', () => {
    beforeEach(() => {
      counts = {
        ...counts,
        isError: true,
        failedAt: NOW,
      };
    });

    it('says so plainly, shows no count and keeps the feed', () => {
      logs.data = [
        {
          id: 'log-1',
          action_type: 'PRODUCT_APPROVE',
          details: {},
          created_at: ago(1),
          admin: { username: 'memo_selene' },
        },
      ];
      const html = render();
      const page = text(html);
      expect(html).toContain('role="alert"');
      expect(page).toContain('No pudimos cargar los pendientes.');
      expect(page).toContain(
        'Esto no quiere decir que no haya nada que hacer. Intenta de nuevo, o abre cada lista desde aquí abajo.',
      );
      expect(page).toContain(
        'No se pudo actualizar · último intento a las 10:42',
      );
      expect(count(page, 'Sin dato')).toBe(9);
      expect(page).not.toContain('Tienes pendientes');
      expect(page).not.toMatch(/ \d+ (pagos?|productos?|disputas?) /);
      expect(page).toContain('Actividad reciente');
      expect(page).toContain('memo_selene');
    });

    it('tries again with Intentar de nuevo', () => {
      press('Intentar de nuevo');
      expect(refetches).toEqual(['counts']);
    });
  });

  it('shows Sin dato and a reason for a queue whose source failed, never 0', () => {
    counts.queues = reading({
      overdue: { count: null, error: 'SOURCE_TIMEOUT' },
      verify: { count: 2, oldestAt: ago(3) },
    });
    const html = render();
    const page = text(html);
    expect(count(page, 'Sin dato')).toBe(1);
    expect(page).toContain(
      'Esta lista tardó demasiado en responder. Ábrela para revisarla.',
    );
    expect(html).toContain(
      'aria-label="Pagos vencidos: no se pudo cargar. Abrir en Pagos › Pagos vencidos"',
    );
    expect(page).toContain('Al día · 7 listas sin pendientes');
    expect(page).not.toContain('Pagos vencidos, ');
  });

  it('says all is clear when every list reads 0', () => {
    counts.queues = reading({});
    const html = render();
    const page = text(html);
    expect(html).toContain('role="status"');
    expect(page).toContain('Todo al día.');
    expect(page).toContain('No hay nada pendiente.');
    expect(page).toContain('Al día · 9 listas sin pendientes');
    expect(html).toMatch(/<details[^>]*\sopen/);
    expect(page).not.toContain('Tienes pendientes');
    expect(page).not.toContain('Urgente');
  });

  describe('recent activity', () => {
    it('groups the entries by day with the admin initial, name, action and time', () => {
      logs.data = [
        {
          id: 'log-1',
          action_type: 'PRODUCT_APPROVE',
          details: { product_name: 'RTX 3070', seller_name: 'carlos_pc' },
          created_at: new Date(NOW - 12 * 60_000).toISOString(),
          admin: { username: 'memo_selene' },
        },
        {
          id: 'log-2',
          action_type: 'USER_STATUS_UPDATE',
          details: {},
          created_at: new Date(2026, 11, 5, 19, 5).toISOString(),
          admin: { username: 'karla_selene' },
        },
        {
          id: 'log-3',
          action_type: 'PRODUCT_REJECT',
          details: {},
          created_at: new Date(2026, 11, 5, 18, 0).toISOString(),
          admin: null,
        },
      ];
      const html = render();
      const page = text(html);
      expect(page).toContain('Actividad reciente');
      expect(page).toContain('Lo último que hizo cada administrador.');
      expect(page).toMatch(
        /Hoy M memo_selene aprobó la publicación RTX 3070 de @carlos_pc hace 12 minutos/,
      );
      expect(page).toContain(
        'Ayer K karla_selene cambió el estado de una cuenta ayer, 19:05',
      );
      expect(page).toContain('S Sistema rechazó la publicación ayer, 18:00');
      expect(html).toContain('<time');
    });

    it('explains an empty feed and a failed one, which can be retried', () => {
      expect(text(render())).toContain('Todavía no hay actividad registrada.');
      logs = { ...logs, data: undefined, isError: true };
      expect(text(render())).toContain('No pudimos cargar la actividad.');
      press('Intentar de nuevo');
      expect(refetches).toEqual(['logs']);
    });
  });
}
