import { clockTime } from './attention-inbox';
import { COPY } from './inbox-copy';

const MINUTE_MS = 60_000;

const dayStart = (at: number) => {
  const date = new Date(at);
  return new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate(),
  ).getTime();
};

/** 0 for today, 1 for yesterday, in the admin's local calendar. */
function daysAgo(at: number, now: number): number {
  return Math.round((dayStart(now) - dayStart(at)) / 86_400_000);
}

function dayLabel(at: number, now: number): string {
  const days = daysAgo(at, now);
  if (days <= 0) return COPY.today;
  if (days === 1) return COPY.yesterday;
  return new Date(at).toLocaleDateString('es-MX', {
    day: 'numeric',
    month: 'short',
  });
}

/** "hace 12 minutos" today, "ayer, 19:05" yesterday, "3 dic, 08:07" before. */
export function activityTime(createdAt: string, now: number): string {
  const at = Date.parse(createdAt);
  const days = daysAgo(at, now);
  if (days <= 0) {
    const minutes = Math.max(0, Math.floor((now - at) / MINUTE_MS));
    if (minutes < 1) return 'hace menos de 1 minuto';
    if (minutes < 60)
      return `hace ${minutes} ${minutes === 1 ? 'minuto' : 'minutos'}`;
    const hours = Math.floor(minutes / 60);
    return `hace ${hours} ${hours === 1 ? 'hora' : 'horas'}`;
  }
  const day = days === 1 ? 'ayer' : dayLabel(at, now);
  return `${day}, ${clockTime(at)}`;
}

export function groupByDay<T extends { created_at: string }>(
  entries: readonly T[],
  now: number,
): { label: string; items: T[] }[] {
  const groups: { label: string; items: T[] }[] = [];
  for (const entry of entries) {
    const label = dayLabel(Date.parse(entry.created_at), now);
    const last = groups.at(-1);
    if (last?.label === label) last.items.push(entry);
    else groups.push({ label, items: [entry] });
  }
  return groups;
}

type AdminEntry = {
  admin_id: string | null;
  admin: { username: string | null } | null;
};

/** Consecutive actions of one admin share one name and avatar (artboard 04). */
export function groupByAdmin<T extends AdminEntry>(
  entries: readonly T[],
): { key: string; name: string; initial: string; items: T[] }[] {
  const blocks: { key: string; name: string; initial: string; items: T[] }[] =
    [];
  for (const entry of entries) {
    const name = entry.admin?.username || COPY.feedFallbackAdmin;
    // Prefixed so an admin without id never joins one whose id is that name.
    const who =
      entry.admin_id === null ? `name:${name}` : `id:${entry.admin_id}`;
    const last = blocks.at(-1);
    if (last?.key === who) last.items.push(entry);
    else
      blocks.push({
        key: who,
        name,
        initial: initialOf(entry.admin?.username),
        items: [entry],
      });
  }
  return blocks;
}

export function initialOf(name: string | null | undefined): string {
  const letter = name?.match(/[\p{L}\p{N}]/u)?.[0];
  return (letter ?? COPY.feedFallbackAdmin[0]).toUpperCase();
}
