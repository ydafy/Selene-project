import { describe, expect, it } from 'bun:test';
import {
  ageText,
  buildPanels,
  clockTime,
  failedText,
  panelStatusText,
  parseAttentionCounts,
  queueAge,
  rowLabel,
  unitFor,
  updatedText,
  type AreaPanel,
  type QueueCount,
} from './attention-inbox';
import { AREAS, QUEUE_KEYS, QUEUES } from './inbox-copy';

const HOUR = 3_600_000;
const NOW = new Date(2026, 11, 6, 10, 42).getTime();
const ago = (hours: number) => new Date(NOW - hours * HOUR).toISOString();

const zeros = (): QueueCount[] =>
  QUEUE_KEYS.map((key) => ({ key, count: 0, oldestAt: null, error: null }));

function withCounts(
  values: Partial<Record<QueueCount['key'], Partial<QueueCount>>>,
): QueueCount[] {
  return zeros().map((queue) => ({ ...queue, ...values[queue.key] }));
}

const wire = (key: string, count: number | null, oldest_at: string | null) => ({
  key,
  count,
  oldest_at,
});

describe('parseAttentionCounts', () => {
  it('reads the nine queues in the fixed area order whatever the response order', () => {
    expect([...QUEUE_KEYS]).toEqual([
      'refunds',
      'failed',
      'overdue',
      'ready',
      'disputes',
      'verify',
      'cancel',
      'labels',
      'late',
    ]);
    const queues = [...QUEUE_KEYS]
      .reverse()
      .map((key) => wire(key, 2, '2026-12-01T00:00:00.000Z'));
    const parsed = parseAttentionCounts({ queues });
    expect(parsed.map((queue) => queue.key)).toEqual([...QUEUE_KEYS]);
    expect(parsed[0]).toEqual({
      key: 'refunds',
      count: 2,
      oldestAt: '2026-12-01T00:00:00.000Z',
      error: null,
    });
  });

  it('keeps a failed source as an error with no count, never 0', () => {
    const queues = QUEUE_KEYS.map((key) => wire(key, 0, null));
    queues[1] = {
      ...wire('failed', null, null),
      error: 'SOURCE_TIMEOUT',
    } as never;
    queues[2] = {
      ...wire('overdue', null, null),
      error: 'SOURCE_FAILED',
    } as never;
    const parsed = parseAttentionCounts({ queues });
    expect(parsed[1]).toEqual({
      key: 'failed',
      count: null,
      oldestAt: null,
      error: 'SOURCE_TIMEOUT',
    });
    expect(parsed[2].error).toBe('SOURCE_FAILED');
    expect(parsed[2].count).toBeNull();
  });

  it('treats a missing queue, an unknown error code or a null count as a failed source', () => {
    const queues = QUEUE_KEYS.filter((key) => key !== 'verify').map((key) =>
      wire(key, 0, null),
    );
    queues[0] = {
      ...wire('refunds', null, null),
      error: 'SOMETHING_NEW',
    } as never;
    queues[1] = wire('failed', null, null);
    const parsed = parseAttentionCounts({ queues });
    expect(parsed.find((q) => q.key === 'verify')).toEqual({
      key: 'verify',
      count: null,
      oldestAt: null,
      error: 'SOURCE_FAILED',
    });
    expect(parsed[0].error).toBe('SOURCE_FAILED');
    expect(parsed[1].error).toBe('SOURCE_FAILED');
  });

  it('rejects a response that is not the documented shape', () => {
    for (const bad of [
      null,
      {},
      { queues: 'x' },
      { queues: [wire('refunds', -1, null)] },
      { queues: [wire('refunds', 1.5, null)] },
      { queues: [wire('refunds', 1, 'yesterday')] },
      { queues: [{ key: 7, count: 1, oldest_at: null }] },
    ]) {
      expect(() => parseAttentionCounts(bad)).toThrow();
    }
  });

  it('ignores queue keys this screen does not know', () => {
    const queues = [
      ...QUEUE_KEYS.map((key) => wire(key, 0, null)),
      wire('reports', 4, null),
    ];
    expect(parseAttentionCounts({ queues })).toHaveLength(9);
  });
});

describe('buildPanels', () => {
  const keys = (panel: AreaPanel) => panel.rows.map((row) => row.queue.key);
  const allRows = (panels: AreaPanel[]) =>
    panels.flatMap((panel) => panel.rows);

  it('lays out three fixed area panels, Dinero, Confianza and Envíos, with every queue in its slot', () => {
    const { panels } = buildPanels('ready', zeros(), NOW);
    expect(panels.map((panel) => panel.area.title)).toEqual([
      'Dinero',
      'Confianza',
      'Envíos',
    ]);
    expect(panels.map(keys)).toEqual([
      ['refunds', 'failed', 'overdue', 'ready'],
      ['disputes', 'verify'],
      ['cancel', 'labels', 'late'],
    ]);
    // The order never depends on the counts.
    const busy = buildPanels(
      'ready',
      withCounts({
        late: { count: 9, oldestAt: ago(100) },
        ready: { count: 5, oldestAt: ago(6) },
      }),
      NOW,
    );
    expect(busy.panels.map(keys)).toEqual(panels.map(keys));
  });

  it('keeps a queue at 0 in its slot as Sin pendientes', () => {
    const { panels } = buildPanels(
      'ready',
      withCounts({ verify: { count: 3, oldestAt: ago(50) } }),
      NOW,
    );
    expect(panels[0].rows.map((row) => row.kind)).toEqual([
      'zero',
      'zero',
      'zero',
      'zero',
    ]);
    expect(panels[1].rows.map((row) => row.kind)).toEqual(['zero', 'count']);
  });

  it('marks only refunds, failed and overdue as urgent, and only with items', () => {
    const { panels } = buildPanels(
      'ready',
      withCounts({
        refunds: { count: 1, oldestAt: ago(1) },
        failed: { count: 2, oldestAt: ago(1) },
        overdue: { count: 3, oldestAt: ago(1) },
        disputes: { count: 4, oldestAt: ago(100) },
        ready: { count: 1, oldestAt: ago(100) },
      }),
      NOW,
    );
    const urgent = allRows(panels).flatMap((row) =>
      row.kind === 'count' ? [[row.queue.key, row.urgent]] : [],
    );
    expect(urgent).toEqual([
      ['refunds', true],
      ['failed', true],
      ['overdue', true],
      ['ready', false],
      ['disputes', false],
    ]);
  });

  it('leads with the first queue with items in the fixed order, and only that one', () => {
    const lead = (queues: QueueCount[]) =>
      allRows(buildPanels('ready', queues, NOW).panels).flatMap((row) =>
        row.kind === 'count' && row.lead ? [row.queue.key] : [],
      );
    expect(
      lead(
        withCounts({
          late: { count: 1, oldestAt: ago(1) },
          overdue: { count: 1, oldestAt: ago(1) },
          verify: { count: 1, oldestAt: ago(1) },
        }),
      ),
    ).toEqual(['overdue']);
    expect(
      lead(
        withCounts({
          refunds: { count: null, error: 'SOURCE_FAILED' },
          disputes: { count: 2, oldestAt: ago(1) },
        }),
      ),
    ).toEqual(['disputes']);
    expect(lead(zeros())).toEqual([]);
  });

  it('keeps a failed queue in its slot with its reason, never as 0', () => {
    const { panels, allClear } = buildPanels(
      'ready',
      withCounts({
        overdue: { count: null, error: 'SOURCE_TIMEOUT' },
        refunds: { count: null, error: 'SOURCE_FAILED' },
      }),
      NOW,
    );
    const [refunds, , overdue] = panels[0].rows;
    expect(refunds).toMatchObject({
      kind: 'error',
      reason: 'No pudimos leer esta lista. Ábrela para revisarla.',
    });
    expect(overdue).toMatchObject({
      kind: 'error',
      reason: 'Esta lista tardó demasiado en responder. Ábrela para revisarla.',
    });
    expect(allClear).toBe(false);
  });

  it('shows every queue as loading, or as Sin dato without a reason when the whole request failed', () => {
    const loading = buildPanels('loading', null, NOW);
    expect(allRows(loading.panels).map((row) => row.kind)).toEqual(
      Array(9).fill('loading'),
    );
    const failed = allRows(buildPanels('error', null, NOW).panels);
    expect(failed.map((row) => row.kind)).toEqual(Array(9).fill('error'));
    expect(
      failed.every((row) => row.kind === 'error' && row.reason === null),
    ).toBe(true);
    expect(loading.allClear).toBe(false);
    expect(buildPanels('error', null, NOW).allClear).toBe(false);
  });

  it('reads every slot as a failed source when a ready answer has no queues, never as loading or 0', () => {
    const rows = allRows(buildPanels('ready', null, NOW).panels);
    expect(rows.map((row) => row.kind)).toEqual(Array(9).fill('error'));
  });

  it('is all clear only when every queue reads 0', () => {
    expect(buildPanels('ready', zeros(), NOW).allClear).toBe(true);
    expect(
      buildPanels(
        'ready',
        withCounts({ verify: { count: null, error: 'SOURCE_FAILED' } }),
        NOW,
      ).allClear,
    ).toBe(false);
  });

  it('gives each counted row its unit and the age of its oldest item, if the server has one', () => {
    const { panels } = buildPanels(
      'ready',
      withCounts({
        verify: { count: 1, oldestAt: ago(50) },
        labels: { count: 2, oldestAt: null },
      }),
      NOW,
    );
    expect(panels[1].rows[1]).toMatchObject({
      kind: 'count',
      count: 1,
      unit: 'producto',
      age: { text: 'hace 2 días', stale: true },
    });
    expect(panels[2].rows[1]).toMatchObject({ kind: 'count', age: null });
  });

  it('says in each panel header how many of its queues have items', () => {
    const status = (
      state: 'loading' | 'error' | 'ready',
      queues: QueueCount[] | null,
    ) => buildPanels(state, queues, NOW).panels.map(panelStatusText);
    expect(
      status(
        'ready',
        withCounts({
          refunds: { count: 1, oldestAt: ago(1) },
          ready: { count: 2, oldestAt: ago(1) },
          cancel: { count: null, error: 'SOURCE_FAILED' },
        }),
      ),
    ).toEqual(['2 de 4 con pendientes', 'Al día', 'Sin dato']);
    expect(
      status(
        'ready',
        withCounts({
          cancel: { count: null, error: 'SOURCE_FAILED' },
          late: { count: 1, oldestAt: ago(1) },
        }),
      )[2],
    ).toBe('1 de 3 con pendientes');
    expect(status('loading', null)).toEqual(Array(3).fill('Cargando…'));
    expect(status('error', null)).toEqual(Array(3).fill('Sin dato'));
  });
});

describe('copy helpers', () => {
  it('writes the age in hours, then days, singular and plural', () => {
    expect(ageText(0)).toBe('hace menos de 1 hora');
    expect(ageText(1)).toBe('hace 1 hora');
    expect(ageText(5)).toBe('hace 5 horas');
    expect(ageText(23)).toBe('hace 23 horas');
    expect(ageText(24)).toBe('hace 1 día');
    expect(ageText(47)).toBe('hace 1 día');
    expect(ageText(72)).toBe('hace 3 días');
  });

  it('emphasizes an oldest item that waits more than 2 days, on any list', () => {
    expect(queueAge(ago(48), NOW)).toEqual({
      text: 'hace 2 días',
      stale: false,
    });
    expect(queueAge(ago(49), NOW)).toEqual({
      text: 'hace 2 días',
      stale: true,
    });
    expect(queueAge(ago(0.5), NOW)).toEqual({
      text: 'hace menos de 1 hora',
      stale: false,
    });
    expect(queueAge(new Date(NOW + HOUR).toISOString(), NOW)).toEqual({
      text: 'hace menos de 1 hora',
      stale: false,
    });
    expect(queueAge(null, NOW)).toBeNull();
  });

  it('uses the singular unit only for one item', () => {
    const verify = QUEUES.find((queue) => queue.key === 'verify')!;
    expect(unitFor(verify, 1)).toBe('producto');
    expect(unitFor(verify, 0)).toBe('productos');
    expect(unitFor(verify, 7)).toBe('productos');
  });

  it('says when the counts were read', () => {
    expect(clockTime(NOW)).toBe('10:42');
    expect(clockTime(new Date(2026, 11, 6, 7, 5).getTime())).toBe('07:05');
    expect(updatedText(NOW - 20_000, NOW)).toBe(
      'Actualizado hace menos de 1 minuto (10:41)',
    );
    expect(updatedText(NOW - 60_000, NOW)).toBe(
      'Actualizado hace 1 minuto (10:41)',
    );
    expect(updatedText(NOW - 5 * 60_000, NOW)).toBe(
      'Actualizado hace 5 minutos (10:37)',
    );
    expect(updatedText(NOW - 2 * HOUR, NOW)).toBe(
      'Actualizado hace 2 horas (08:42)',
    );
    expect(failedText(NOW)).toBe(
      'No se pudo actualizar · último intento a las 10:42',
    );
  });

  it('names a row for screen readers with its state and destination', () => {
    const rows = buildPanels(
      'ready',
      withCounts({
        failed: { count: 1, oldestAt: ago(72) },
        verify: { count: 3, oldestAt: ago(5) },
        labels: { count: null, error: 'SOURCE_FAILED' },
      }),
      NOW,
    ).panels.flatMap((panel) => panel.rows);
    const named = (key: string) =>
      rowLabel(rows.find((row) => row.queue.key === key)!);
    expect(named('failed')).toBe(
      'Pagos con error o detenidos, urgente: 1 pago. El más antiguo: hace 3 días, lleva más de 2 días esperando. Abrir en Pagos › Necesita atención',
    );
    expect(named('labels')).toBe(
      'Guías sin confirmar: no se pudo cargar. Abrir en Envíos',
    );
    expect(named('verify')).toBe(
      'Productos en revisión: 3 productos. El más antiguo: hace 5 horas. Abrir en Verificación',
    );
    expect(named('refunds')).toBe(
      'Reembolsos con problema: sin pendientes. Abrir en Pagos › Necesita atención › Reembolsos',
    );
    expect(rowLabel(buildPanels('loading', null, NOW).panels[0].rows[0])).toBe(
      'Reembolsos con problema: cargando. Abrir en Pagos › Necesita atención › Reembolsos',
    );
  });

  it('puts every queue in exactly one area, and every area key is a queue', () => {
    const queueKeys = new Set(QUEUES.map((queue) => queue.key));
    for (const area of AREAS)
      for (const key of area.queues)
        expect({ area: area.key, key, known: queueKeys.has(key) }).toEqual({
          area: area.key,
          key,
          known: true,
        });
    for (const queue of QUEUES)
      expect({
        queue: queue.key,
        areas: AREAS.filter((area) => area.queues.includes(queue.key)).map(
          (area) => area.key,
        ).length,
      }).toEqual({ queue: queue.key, areas: 1 });
  });

  it('names the three areas in the queue order, with one plain line on what each covers', () => {
    expect(QUEUES.map((queue) => queue.key)).toEqual([...QUEUE_KEYS]);
    expect(AREAS.map((area) => [area.title, area.about])).toEqual([
      [
        'Dinero',
        'Pagos a vendedores y reembolsos a compradores que esperan una decisión.',
      ],
      [
        'Confianza',
        'Productos por aprobar y problemas que reportaron los compradores.',
      ],
      [
        'Envíos',
        'Guías y paquetes que la paquetería no confirmó o que se movieron después de cancelar.',
      ],
    ]);
  });
});

describe('Pagos links', () => {
  it('open the exact tab and Necesita atención chip of each Pagos queue', () => {
    const hrefs = Object.fromEntries(
      QUEUES.filter((queue) => queue.href.startsWith('/payments')).map(
        (queue) => [queue.key, queue.href],
      ),
    );
    expect(hrefs).toEqual({
      refunds: '/payments?tab=action-required&view=refunds',
      failed: '/payments?tab=action-required&view=payouts',
      overdue: '/payments?tab=overdue',
      ready: '/payments?tab=ready',
    });
  });
});
