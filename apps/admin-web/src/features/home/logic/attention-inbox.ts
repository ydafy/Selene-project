import {
  AREAS,
  COPY,
  QUEUE_KEYS,
  QUEUES,
  type AreaDefinition,
  type QueueDefinition,
  type QueueKey,
} from './inbox-copy';

type QueueError = 'SOURCE_FAILED' | 'SOURCE_TIMEOUT';

/** One queue of `get-admin-attention-counts`; `count` is null only with an `error`. */
export type QueueCount = {
  key: QueueKey;
  count: number | null;
  oldestAt: string | null;
  error: QueueError | null;
};

export type QueueAge = { text: string; stale: boolean };

export type InboxRow =
  | { kind: 'loading'; queue: QueueDefinition }
  | {
      kind: 'count';
      queue: QueueDefinition;
      count: number;
      unit: string;
      urgent: boolean;
      age: QueueAge | null;
    }
  | { kind: 'zero'; queue: QueueDefinition }
  /** `reason` is null when the whole request failed; its banner explains it. */
  | { kind: 'error'; queue: QueueDefinition; reason: string | null };

export type AreaPanel = { area: AreaDefinition; rows: InboxRow[] };

export type CountsStatus = 'loading' | 'error' | 'ready';

const HOUR_MS = 3_600_000;
const MINUTE_MS = 60_000;
/** The "más de 2 días" emphasis applies past 48 hours, on every list (L8, L24). */
const STALE_HOURS = 48;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isKnownKey = (value: unknown): value is QueueKey =>
  QUEUE_KEYS.includes(value as QueueKey);

function malformed(): never {
  throw new Error('La respuesta de pendientes no tiene el formato esperado.');
}

/**
 * Reads the Edge Function response (README of `get-admin-attention-counts`).
 * A malformed answer throws, so the screen shows the whole-request error; a
 * queue without a usable count becomes an error, never a 0.
 */
export function parseAttentionCounts(data: unknown): QueueCount[] {
  if (!isRecord(data) || !Array.isArray(data.queues)) malformed();
  const byKey = new Map<QueueKey, QueueCount>();
  for (const entry of data.queues) {
    if (!isRecord(entry) || typeof entry.key !== 'string') malformed();
    const { count, oldest_at: oldestAt, error } = entry;
    if (
      count !== null &&
      !(typeof count === 'number' && Number.isInteger(count) && count >= 0)
    )
      malformed();
    if (
      oldestAt !== null &&
      !(typeof oldestAt === 'string' && !Number.isNaN(Date.parse(oldestAt)))
    )
      malformed();
    if (!isKnownKey(entry.key)) continue;
    const failed = count === null || error !== undefined;
    byKey.set(entry.key, {
      key: entry.key,
      count: failed ? null : count,
      oldestAt: failed ? null : oldestAt,
      error: failed
        ? error === 'SOURCE_TIMEOUT'
          ? 'SOURCE_TIMEOUT'
          : 'SOURCE_FAILED'
        : null,
    });
  }
  return QUEUE_KEYS.map(
    (key) =>
      byKey.get(key) ?? {
        key,
        count: null,
        oldestAt: null,
        error: 'SOURCE_FAILED',
      },
  );
}

export function ageText(hours: number): string {
  if (hours < 1) return 'hace menos de 1 hora';
  if (hours < 24) return `hace ${hours} ${hours === 1 ? 'hora' : 'horas'}`;
  const days = Math.floor(hours / 24);
  return `hace ${days} ${days === 1 ? 'día' : 'días'}`;
}

export function queueAge(
  oldestAt: string | null,
  now: number,
): QueueAge | null {
  if (!oldestAt) return null;
  const elapsed = now - Date.parse(oldestAt);
  const hours = Math.max(0, Math.floor(elapsed / HOUR_MS));
  // The mark compares milliseconds, so it shows right past 48 h, not at 49 h.
  return { text: ageText(hours), stale: elapsed > STALE_HOURS * HOUR_MS };
}

export const unitFor = (queue: QueueDefinition, count: number) =>
  queue.unit[count === 1 ? 0 : 1];

const QUEUE_BY_KEY = new Map(QUEUES.map((queue) => [queue.key, queue]));

function readRow(
  queue: QueueDefinition,
  reading: QueueCount | undefined,
  now: number,
): InboxRow {
  if (!reading || reading.count === null)
    return {
      kind: 'error',
      queue,
      reason:
        reading?.error === 'SOURCE_TIMEOUT'
          ? COPY.sourceTimeout
          : COPY.sourceFailed,
    };
  if (reading.count === 0) return { kind: 'zero', queue };
  return {
    kind: 'count',
    queue,
    count: reading.count,
    unit: unitFor(queue, reading.count),
    urgent: queue.urgent,
    age: queueAge(reading.oldestAt, now),
  };
}

/** The three area panels of S12 (L16): every queue keeps its slot whatever its count. */
export function buildPanels(
  status: CountsStatus,
  queues: QueueCount[] | null,
  now: number,
): { panels: AreaPanel[]; allClear: boolean } {
  const byKey = new Map(queues?.map((queue) => [queue.key, queue]));
  const panels = AREAS.map((area) => ({
    area,
    // Every area key is a queue (attention-inbox.test.ts pins it).
    rows: area.queues
      .flatMap((key) => QUEUE_BY_KEY.get(key) ?? [])
      .map((queue): InboxRow => {
        if (status === 'loading') return { kind: 'loading', queue };
        if (status === 'error') return { kind: 'error', queue, reason: null };
        // A ready answer without queues reads every slot as a failed source.
        return readRow(queue, byKey.get(queue.key), now);
      }),
  }));
  const allClear =
    status === 'ready' &&
    panels.every((panel) => panel.rows.every((row) => row.kind === 'zero'));
  return { panels, allClear };
}

/** The short status in a panel header (artboard 02). */
export function panelStatusText(panel: AreaPanel): string {
  if (panel.rows.some((row) => row.kind === 'loading'))
    return COPY.panelLoading;
  const open = panel.rows.filter((row) => row.kind === 'count').length;
  if (open > 0) return `${open} de ${panel.rows.length} con pendientes`;
  return panel.rows.some((row) => row.kind === 'error')
    ? COPY.noData
    : COPY.panelClear;
}

/** The visible age line; a stale one is marked by weight and icon, not words (L25). */
export function oldestLine(age: QueueAge): string {
  return `${COPY.oldest} ${age.text}`;
}

/** A queue's info-tip explanation, ending with the 2-day mark (L25). */
export const queueExplanation = (queue: QueueDefinition) =>
  `${queue.hint} ${COPY.staleHint}`;

export function clockTime(at: number): string {
  const date = new Date(at);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function updatedText(updatedAt: number, now: number): string {
  const minutes = Math.max(0, Math.floor((now - updatedAt) / MINUTE_MS));
  const hours = Math.floor(minutes / 60);
  const since =
    minutes < 1
      ? 'hace menos de 1 minuto'
      : minutes < 60
        ? `hace ${minutes} ${minutes === 1 ? 'minuto' : 'minutos'}`
        : `hace ${hours} ${hours === 1 ? 'hora' : 'horas'}`;
  return `Actualizado ${since} (${clockTime(updatedAt)})`;
}

export const failedText = (at: number) =>
  `No se pudo actualizar · último intento a las ${clockTime(at)}`;

/** The accessible name of a row link: its state and where it leads. */
export function rowLabel(row: InboxRow): string {
  const destination = `${COPY.openIn} ${row.queue.destination}`;
  switch (row.kind) {
    case 'loading':
      return `${row.queue.label}: ${COPY.loadingSpoken}. ${destination}`;
    case 'error':
      return `${row.queue.label}: ${COPY.noDataSpoken}. ${destination}`;
    case 'zero':
      return `${row.queue.label}: ${COPY.noPendingSpoken}. ${destination}`;
  }
  const urgent = row.urgent ? `, ${COPY.urgentSpoken}` : '';
  const age = row.age
    ? ` ${COPY.oldest} ${row.age.text}${row.age.stale ? `, ${COPY.staleSpoken}` : ''}.`
    : '';
  return `${row.queue.label}${urgent}: ${row.count} ${row.unit}.${age} ${destination}`;
}
