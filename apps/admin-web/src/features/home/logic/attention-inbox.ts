import {
  COPY,
  QUEUE_KEYS,
  QUEUES,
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
  | {
      kind: 'count';
      queue: QueueDefinition;
      count: number;
      unit: string;
      urgent: boolean;
      age: QueueAge | null;
    }
  | { kind: 'error'; queue: QueueDefinition; reason: string };

export type Inbox = {
  /** Queues with items or without a reading, in the fixed S12 order. */
  rows: InboxRow[];
  /** Queues that read 0, in the same order. */
  upToDate: QueueDefinition[];
  pendingLists: number;
  unknownLists: number;
  allClear: boolean;
};

const HOUR_MS = 3_600_000;
const MINUTE_MS = 60_000;
/** "lleva más de 2 días esperando" applies past 48 hours, on every list (L8). */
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
  const hours = Math.max(0, Math.floor((now - Date.parse(oldestAt)) / HOUR_MS));
  return { text: ageText(hours), stale: hours > STALE_HOURS };
}

export const unitFor = (queue: QueueDefinition, count: number) =>
  queue.unit[count === 1 ? 0 : 1];

export function buildInbox(queues: QueueCount[], now: number): Inbox {
  const byKey = new Map(queues.map((queue) => [queue.key, queue]));
  const rows: InboxRow[] = [];
  const upToDate: QueueDefinition[] = [];
  for (const queue of QUEUES) {
    const reading = byKey.get(queue.key);
    if (!reading || reading.count === null) {
      rows.push({
        kind: 'error',
        queue,
        reason:
          reading?.error === 'SOURCE_TIMEOUT'
            ? COPY.sourceTimeout
            : COPY.sourceFailed,
      });
    } else if (reading.count === 0) {
      upToDate.push(queue);
    } else {
      rows.push({
        kind: 'count',
        queue,
        count: reading.count,
        unit: unitFor(queue, reading.count),
        urgent: queue.urgent,
        age: queueAge(reading.oldestAt, now),
      });
    }
  }
  const pendingLists = rows.filter((row) => row.kind === 'count').length;
  const unknownLists = rows.length - pendingLists;
  return {
    rows,
    upToDate,
    pendingLists,
    unknownLists,
    allClear: rows.length === 0,
  };
}

export function summaryText(inbox: Inbox): string | null {
  if (inbox.pendingLists > 0)
    return `Tienes pendientes en ${inbox.pendingLists} de ${QUEUES.length} listas. Empieza por la de arriba.`;
  return inbox.unknownLists > 0 ? COPY.unknownOnly : null;
}

export const upToDateTitle = (lists: number) =>
  `Al día · ${lists} ${lists === 1 ? 'lista' : 'listas'} sin pendientes`;

export function oldestLine(age: QueueAge): string {
  return `${COPY.oldest} ${age.text}${age.stale ? ` · ${COPY.stale}` : ''}`;
}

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
  if (row.kind === 'error')
    return `${row.queue.label}: ${COPY.noDataSpoken}. ${destination}`;
  const urgent = row.urgent ? `, ${COPY.urgentSpoken}` : '';
  const age = row.age
    ? ` ${COPY.oldest} ${row.age.text}${row.age.stale ? `, ${COPY.stale}` : ''}.`
    : '';
  return `${row.queue.label}${urgent}: ${row.count} ${row.unit}.${age} ${destination}`;
}
