import { describe, expect, it } from 'bun:test';
import {
  ageText,
  buildInbox,
  clockTime,
  failedText,
  parseAttentionCounts,
  queueAge,
  rowLabel,
  summaryText,
  unitFor,
  upToDateTitle,
  updatedText,
  type QueueCount,
} from './attention-inbox';
import { QUEUE_KEYS, QUEUES } from './inbox-copy';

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
  it('reads the nine queues in the fixed order whatever the response order', () => {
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

describe('buildInbox', () => {
  it('raises the queues with items above the up-to-date group, keeping the S12 order', () => {
    const inbox = buildInbox(
      withCounts({
        ready: { count: 5, oldestAt: ago(6) },
        failed: { count: 1, oldestAt: ago(72) },
        verify: { count: 3, oldestAt: ago(50) },
        disputes: { count: 1, oldestAt: ago(26) },
        late: { count: 2, oldestAt: ago(5) },
      }),
      NOW,
    );
    expect(inbox.rows.map((row) => row.queue.key)).toEqual([
      'failed',
      'disputes',
      'late',
      'verify',
      'ready',
    ]);
    expect(inbox.upToDate.map((queue) => queue.key)).toEqual([
      'refunds',
      'overdue',
      'cancel',
      'labels',
    ]);
    expect(inbox.pendingLists).toBe(5);
    expect(inbox.allClear).toBe(false);
  });

  it('marks only refunds, failed and overdue as urgent, and only with items', () => {
    const inbox = buildInbox(
      withCounts({
        refunds: { count: 1, oldestAt: ago(1) },
        failed: { count: 2, oldestAt: ago(1) },
        overdue: { count: 3, oldestAt: ago(1) },
        disputes: { count: 4, oldestAt: ago(100) },
        ready: { count: 1, oldestAt: ago(100) },
      }),
      NOW,
    );
    const urgent = inbox.rows.map((row) =>
      row.kind === 'count' ? [row.queue.key, row.urgent] : null,
    );
    expect(urgent).toEqual([
      ['refunds', true],
      ['failed', true],
      ['overdue', true],
      ['disputes', false],
      ['ready', false],
    ]);
  });

  it('keeps a failed queue in its place with its reason, out of the up-to-date group', () => {
    const inbox = buildInbox(
      withCounts({
        overdue: { count: null, error: 'SOURCE_TIMEOUT' },
        verify: { count: 1, oldestAt: ago(2) },
        refunds: { count: null, error: 'SOURCE_FAILED' },
      }),
      NOW,
    );
    expect(inbox.rows.map((row) => [row.queue.key, row.kind])).toEqual([
      ['refunds', 'error'],
      ['overdue', 'error'],
      ['verify', 'count'],
    ]);
    const [refunds, overdue] = inbox.rows;
    expect(refunds.kind === 'error' && refunds.reason).toBe(
      'No pudimos leer esta lista. Ábrela para revisarla.',
    );
    expect(overdue.kind === 'error' && overdue.reason).toBe(
      'Esta lista tardó demasiado en responder. Ábrela para revisarla.',
    );
    expect(inbox.upToDate.map((queue) => queue.key)).not.toContain('overdue');
    expect(inbox.pendingLists).toBe(1);
    expect(inbox.unknownLists).toBe(2);
    expect(inbox.allClear).toBe(false);
  });

  it('is all clear only when every queue reads 0', () => {
    const clear = buildInbox(zeros(), NOW);
    expect(clear.allClear).toBe(true);
    expect(clear.rows).toEqual([]);
    expect(clear.upToDate).toHaveLength(9);
    const unknown = buildInbox(
      withCounts({ verify: { count: null, error: 'SOURCE_FAILED' } }),
      NOW,
    );
    expect(unknown.allClear).toBe(false);
  });

  it('gives each counted row its unit and the age of its oldest item', () => {
    const [row] = buildInbox(
      withCounts({ verify: { count: 1, oldestAt: ago(50) } }),
      NOW,
    ).rows;
    expect(row).toMatchObject({
      kind: 'count',
      count: 1,
      unit: 'producto',
      age: { text: 'hace 2 días', stale: true },
    });
  });

  it('shows no age when the server has no oldest timestamp', () => {
    const [row] = buildInbox(
      withCounts({ labels: { count: 2, oldestAt: null } }),
      NOW,
    ).rows;
    expect(row.kind === 'count' && row.age).toBeNull();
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

  it('writes the summary for pending, unknown and clear inboxes', () => {
    const pending = buildInbox(
      withCounts({ verify: { count: 1, oldestAt: ago(1) } }),
      NOW,
    );
    expect(summaryText(pending)).toBe(
      'Tienes pendientes en 1 de 9 listas. Empieza por la de arriba.',
    );
    const unknown = buildInbox(
      withCounts({ verify: { count: null, error: 'SOURCE_FAILED' } }),
      NOW,
    );
    expect(summaryText(unknown)).toBe(
      'No encontramos pendientes en las listas que pudimos leer. Revisa las que dicen «Sin dato».',
    );
    expect(summaryText(buildInbox(zeros(), NOW))).toBeNull();
  });

  it('counts the lists of the up-to-date group', () => {
    expect(upToDateTitle(1)).toBe('Al día · 1 lista sin pendientes');
    expect(upToDateTitle(4)).toBe('Al día · 4 listas sin pendientes');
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
    const inbox = buildInbox(
      withCounts({
        failed: { count: 1, oldestAt: ago(72) },
        verify: { count: 3, oldestAt: ago(5) },
        labels: { count: null, error: 'SOURCE_FAILED' },
      }),
      NOW,
    );
    expect(inbox.rows.map(rowLabel)).toEqual([
      'Pagos con error o detenidos, urgente: 1 pago. El más antiguo: hace 3 días, lleva más de 2 días esperando. Abrir en Pagos › Necesita atención',
      'Guías sin confirmar: no se pudo cargar. Abrir en Envíos',
      'Productos en revisión: 3 productos. El más antiguo: hace 5 horas. Abrir en Verificación',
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
