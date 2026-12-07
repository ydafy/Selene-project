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
  const day =
    days === 1
      ? 'ayer'
      : new Date(at).toLocaleDateString('es-MX', {
          day: 'numeric',
          month: 'short',
        });
  return `${day}, ${clockTime(at)}`;
}

export function initialOf(name: string | null | undefined): string {
  const letter = name?.match(/[\p{L}\p{N}]/u)?.[0];
  return (letter ?? COPY.feedFallbackAdmin[0]).toUpperCase();
}
