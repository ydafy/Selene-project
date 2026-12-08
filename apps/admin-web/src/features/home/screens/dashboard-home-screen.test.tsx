import { beforeEach, describe, expect, it, mock } from 'bun:test';
import * as React from 'react';
import type { QueueCount } from '../logic/attention-inbox';
import { AREAS, QUEUE_KEYS, QUEUES } from '../logic/inbox-copy';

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
  const { InfoTip } = await import('../components/info-tip');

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
  const decode = (value: string) =>
    value
      .replace(/&#x27;/g, "'")
      .replace(/&quot;/g, '"')
      .replace(/&amp;/g, '&');
  const text = (html: string) =>
    decode(html.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ');
  const count = (html: string, needle: string) => html.split(needle).length - 1;
  /** The page without the (hidden) explanations of the info buttons. */
  const visible = (html: string) =>
    html.replace(/<span role="tooltip"[^>]*>[^<]*<\/span>/g, '');
  const links = (html: string) =>
    [...html.matchAll(/<a [^>]*>/g)].map((match) => ({
      label: decode(/aria-label="([^"]+)"/.exec(match[0])?.[1] ?? ''),
      href: decode(/href="([^"]+)"/.exec(match[0])?.[1] ?? ''),
    }));
  const headings = (html: string) =>
    [...html.matchAll(/<h2[^>]*>(.*?)<\/h2>/g)].map((match) =>
      text(match[1]).trim(),
    );
  /** The markup of one area panel, from its heading to the next panel. */
  const panel = (html: string, title: string) => {
    const start = html.indexOf(`>${title}</h2>`);
    const next = html.indexOf('<section', start);
    return html.slice(start, next === -1 ? undefined : next);
  };

  // Calls the function components of the screen (not library ones), so the
  // handlers of the rendered buttons can be found and pressed. InfoTip keeps
  // its own state and has its own test.
  type Element = React.ReactElement<Record<string, unknown>>;
  function expand(node: React.ReactNode): Element[] {
    if (Array.isArray(node)) return node.flatMap(expand);
    if (!React.isValidElement<Record<string, unknown>>(node)) return [];
    if (node.type === InfoTip) return [];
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
      expect(html).toMatch(/<h1[^>]*>Necesita atención<\/h1>/);
      expect(text(html)).toContain('Actualizado hace 1 minuto (10:41)');
    });

    it('shows three area panels in a fixed order, each saying how many of its queues have items', () => {
      const html = render();
      expect(headings(html).slice(0, 4)).toEqual([
        'Listas de pendientes',
        'Dinero',
        'Confianza',
        'Envíos',
      ]);
      expect(text(panel(html, 'Dinero'))).toContain('2 de 4 con pendientes');
      expect(text(panel(html, 'Confianza'))).toContain('2 de 2 con pendientes');
      expect(text(panel(html, 'Envíos'))).toContain('1 de 3 con pendientes');
    });

    it('keeps every queue in its slot, each linking to its screen, with 0 as Sin pendientes', () => {
      const html = render();
      const rows = links(html);
      expect(rows.map(({ label }) => label.split(/[,:]/)[0])).toEqual(
        AREAS.flatMap((area) => area.queues).map(
          (key) => QUEUES.find((queue) => queue.key === key)!.label,
        ),
      );
      expect(rows.map(({ href }) => href)).toEqual([
        '/payments?tab=action-required&view=refunds',
        '/payments?tab=action-required&view=payouts',
        '/payments?tab=overdue',
        '/payments?tab=ready',
        '/disputes',
        '/verify',
        '/shipments',
        '/shipments',
        '/shipments',
      ]);
      expect(rows[0].label).toBe(
        'Reembolsos con problema: sin pendientes. Abrir en Pagos › Necesita atención › Reembolsos',
      );
      expect(count(text(html), 'Sin pendientes')).toBe(4);
      expect(html).not.toContain('<details');
    });

    it('shows each count with its unit and the age of its oldest item; the destination is only in the link name (L24)', () => {
      const html = render();
      const page = text(html);
      expect(page).toContain('El más antiguo: hace 1 día');
      expect(page).not.toContain('Abrir en');
      expect(html).toContain(
        'aria-label="Disputas abiertas: 1 disputa. El más antiguo: hace 1 día. Abrir en Disputas"',
      );
      expect(count(html, 'lucide-chevron-right')).toBe(9);
      expect(page).toMatch(/ 1 disputa /);
      expect(page).toMatch(/ 3 productos /);
      expect(page).toMatch(/ 1 pago /);
      expect(page).toMatch(/ 5 pagos /);
    });

    it('marks items waiting more than 2 days in bold with no extra words, and says so in the link name (L25)', () => {
      const html = render();
      const page = text(visible(html));
      expect(page).not.toContain('más de 2 días');
      expect(page).not.toContain('esperando');
      for (const age of ['hace 3 días', 'hace 2 días'])
        expect(html).toMatch(
          new RegExp(
            `<p class="[^"]*font-bold[^"]*"><svg[^>]*lucide-clock-alert[^>]*>.*?</svg>El más antiguo: ${age}</p>`,
          ),
        );
      expect(count(html, 'font-bold text-blue-text')).toBe(2);
      expect(html).toMatch(
        /<p class="tabular-nums"><svg[^>]*lucide-clock [^>]*>.*?<\/svg>El más antiguo: hace 1 día<\/p>/,
      );
      expect(html).toContain(
        'aria-label="Pagos con error o detenidos, urgente: 1 pago. El más antiguo: hace 3 días, lleva más de 2 días esperando. Abrir en Pagos › Necesita atención"',
      );
    });

    it('marks a stale age with a text-sized clock and alert icon, not an hourglass (L23)', () => {
      const html = render();
      expect(html).not.toContain('lucide-hourglass');
      expect(count(html, 'lucide-clock-alert')).toBe(2);
      for (const icon of html.match(/<svg[^>]*lucide-clock["\s-][^>]*>/g) ?? [])
        expect(icon).toContain('width="14"');
      expect(count(html, 'lucide-clock ')).toBe(3);
    });

    it('marks Urgente only the stuck-money queues that have items', () => {
      expect(count(text(render()), 'Urgente')).toBe(1);
      counts.queues = reading({
        refunds: { count: 1, oldestAt: ago(1) },
        overdue: { count: 2, oldestAt: ago(1) },
        disputes: { count: 4, oldestAt: ago(1) },
      });
      expect(count(text(render()), 'Urgente')).toBe(2);
    });

    it('hides the explanations in the rows behind an info button beside each queue and area name', () => {
      const html = render();
      for (const queue of QUEUES) {
        expect(visible(html)).not.toContain(queue.hint);
        expect(html).toContain(`aria-label="Qué es ${queue.label}"`);
        // Every queue's explanation ends with the 2-day mark (L25).
        expect(html).toMatch(
          new RegExp(
            `role="tooltip" id="[^"]+"[^>]*hidden="">${queue.hint} Si algo lleva más de 2 días esperando, la línea de antigüedad se marca en negrita.<`,
          ),
        );
      }
      for (const area of AREAS) {
        expect(html).toContain(`aria-label="Qué cubre ${area.title}"`);
        expect(html).toContain(area.about);
        expect(visible(html)).not.toContain(area.about);
      }
      expect(count(html, 'aria-label="Qué ')).toBe(12);
    });

    it('never puts an info button inside a row link', () => {
      const html = render();
      for (const anchor of html.match(/<a [^>]*>[\s\S]*?<\/a>/g) ?? [])
        expect(anchor).not.toContain('<button');
    });

    it('uses lion only on the three area titles and focus rings, never on a row (L21, L26)', () => {
      const html = render();
      expect(html).not.toMatch(/bg-lion\b/);
      expect(count(html, 'text-lion')).toBe(3);
      for (const area of AREAS)
        expect(html).toMatch(
          new RegExp(`<h2 id="area-${area.key}" class="[^"]*text-lion[^"]*">`),
        );
      expect(html).toContain('ring-lion');
    });

    it('writes secondary text in blue-text and keeps blue-light for icons (L20)', () => {
      logs.data = [
        {
          id: 'log-1',
          action_type: 'PRODUCT_APPROVE',
          details: { product_name: 'RTX 3070', seller_name: 'carlos_pc' },
          created_at: ago(1),
          admin_id: 'memo',
          admin: { username: 'memo_selene' },
        },
      ];
      const html = render();
      expect(html).not.toContain('platinum/70');
      // Age lines (5 rows with items), units (5), Sin pendientes (4), feed
      // detail and time. Rows show no destination line (L24).
      expect(count(html, 'text-blue-text')).toBe(18);
      expect(html).toMatch(/text-blue-text[^"]*">RTX 3070 · @carlos_pc</);
      expect(html).toMatch(/<time [^>]*class="[^"]*text-blue-text/);
      expect(html).toMatch(/<svg[^>]*text-blue-light/);
    });

    it('renders the recent activity after the three area panels', () => {
      const html = render();
      expect(html.indexOf('Actividad reciente')).toBeGreaterThan(
        html.indexOf('>Envíos</h2>'),
      );
    });

    it('uses tabular figures for counts and ages', () => {
      expect(count(render(), 'tabular-nums')).toBeGreaterThanOrEqual(10);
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
    expect(count(html, 'aria-busy="true"')).toBe(3);
    expect(count(page, 'Cargando…')).toBe(3);
    expect(page).not.toContain('Sin pendientes');
    expect(page).not.toMatch(/ \d+ (pagos?|productos?|disputas?) /);
    expect(links(html)[0].label).toBe(
      'Reembolsos con problema: cargando. Abrir en Pagos › Necesita atención › Reembolsos',
    );
  });

  describe('when the whole request fails', () => {
    beforeEach(() => {
      counts = { ...counts, queues: null, isError: true, failedAt: NOW };
    });

    it('says so plainly, shows Sin dato in every row and keeps the feed', () => {
      logs.data = [
        {
          id: 'log-1',
          action_type: 'PRODUCT_APPROVE',
          details: {},
          created_at: ago(1),
          admin_id: 'memo',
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
      // 9 rows and 3 panel headers.
      expect(count(page, 'Sin dato')).toBe(12);
      expect(page).not.toContain('Sin pendientes');
      expect(page).not.toMatch(/ \d+ (pagos?|productos?|disputas?) /);
      expect(page).toContain('Actividad reciente');
      expect(page).toContain('memo_selene');
      expect(html).not.toContain('platinum/70');
      // The retry is the single primary action.
      expect(count(html, 'bg-lion')).toBe(1);
      // Only the three area titles.
      expect(count(html, 'text-lion')).toBe(3);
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
    expect(count(text(panel(html, 'Dinero')), 'Sin dato')).toBe(2);
    expect(page).toContain(
      'Esta lista tardó demasiado en responder. Ábrela para revisarla.',
    );
    expect(html).toContain(
      'aria-label="Pagos vencidos: no se pudo cargar. Abrir en Pagos › Pagos vencidos"',
    );
    expect(text(panel(html, 'Confianza'))).toContain('1 de 2 con pendientes');
    expect(text(panel(html, 'Envíos'))).toContain('Al día');
  });

  it('says all is clear when every list reads 0', () => {
    counts.queues = reading({});
    const html = render();
    const page = text(html);
    expect(html).toContain('role="status"');
    expect(page).toContain('Todo al día. No hay nada pendiente.');
    for (const area of AREAS)
      expect(text(panel(html, area.title))).toContain('Al día');
    expect(count(page, 'Sin pendientes')).toBe(9);
    expect(page).not.toContain('Urgente');
    // Only the three area titles.
    expect(count(html, 'text-lion')).toBe(3);
    expect(html).not.toContain('platinum/70');
    expect(html).toMatch(/text-blue-text[^"]*">No hay nada pendiente\.</);
  });

  describe('recent activity', () => {
    it('shows each recent action as its own card, with no day groups (L22)', () => {
      logs.data = [
        {
          id: 'log-1',
          action_type: 'PRODUCT_APPROVE',
          details: { product_name: 'RTX 3070', seller_name: 'carlos_pc' },
          created_at: new Date(NOW - 12 * 60_000).toISOString(),
          admin_id: 'memo',
          admin: { username: 'memo_selene' },
        },
        {
          id: 'log-2',
          action_type: 'PRODUCT_REJECT',
          details: {},
          created_at: new Date(NOW - 25 * 60_000).toISOString(),
          admin_id: 'memo',
          admin: { username: 'memo_selene' },
        },
        {
          id: 'log-3',
          action_type: 'USER_STATUS_UPDATE',
          details: {},
          created_at: new Date(2026, 11, 5, 19, 5).toISOString(),
          admin_id: 'karla',
          admin: { username: 'karla_selene' },
        },
        {
          id: 'log-4',
          action_type: 'USER_EMAIL_CHANGED',
          details: {},
          created_at: new Date(2026, 11, 5, 18, 0).toISOString(),
          admin_id: null,
          admin: null,
        },
      ];
      const html = render();
      const feed = html.slice(html.indexOf('Actividad reciente'));
      const cards = [...feed.matchAll(/<li[^>]*>([\s\S]*?)<\/li>/g)].map(
        (match) => text(match[1]).trim(),
      );
      expect(cards).toEqual([
        'M memo_selene aprobó una publicación RTX 3070 · @carlos_pc hace 12 minutos',
        'M memo_selene rechazó una publicación hace 25 minutos',
        'K karla_selene cambió el estado de una cuenta ayer, 19:05',
        'S Sistema registró un cambio de correo en una cuenta ayer, 18:00',
      ]);
      expect(text(feed)).not.toMatch(/\b(Hoy|Ayer)\b/);
      expect(text(html)).not.toContain(
        'Lo último que hizo cada administrador.',
      );
      expect(count(html, '<time')).toBe(4);
      expect(count(feed, 'tabular-nums')).toBeGreaterThanOrEqual(4);
      expect(html).toContain('text-forest');
      expect(html).toContain('text-fire');
    });

    it('explains an empty feed and a failed one, which can be retried', () => {
      expect(text(render())).toContain('Todavía no hay actividad registrada.');
      expect(render()).toMatch(
        /text-blue-text[^"]*">Todavía no hay actividad registrada\.</,
      );
      logs = { ...logs, data: undefined, isError: true };
      expect(text(render())).toContain('No pudimos cargar la actividad.');
      expect(render()).not.toContain('platinum/70');
      press('Intentar de nuevo');
      expect(refetches).toEqual(['logs']);
    });
  });
}
