import { AlertCircle, ChevronRight, Clock, Hourglass } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { oldestLine, rowLabel, type InboxRow } from '../logic/attention-inbox';
import { COPY, type QueueDefinition } from '../logic/inbox-copy';
import { workbenchFocus } from '@/shared/ui/workbench-focus';

const ROW = `grid grid-cols-[1fr_auto] items-start gap-4 border-b border-white/10 px-1 py-4 transition-colors hover:bg-white/[0.03] @min-[560px]:grid-cols-[1fr_auto_20px] @min-[560px]:items-center @min-[560px]:pr-2 @min-[560px]:pl-3 ${workbenchFocus}`;

const Chevron = () => (
  <ChevronRight
    size={16}
    aria-hidden="true"
    className="hidden text-blue-light @min-[560px]:block"
  />
);

function RowText({
  queue,
  badge,
  meta,
}: {
  queue: QueueDefinition;
  badge?: boolean;
  meta?: ReactNode;
}) {
  return (
    <div className="min-w-0">
      <div className="flex flex-wrap items-center gap-2 text-base font-semibold">
        {queue.label}
        {badge ? (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-fire px-2 text-[11px] font-semibold tracking-wider uppercase">
            <span
              aria-hidden="true"
              className="size-1.5 rounded-full bg-fire"
            />
            {COPY.urgent}
          </span>
        ) : null}
      </div>
      <p className="mt-1 max-w-[56ch] text-sm text-blue-light">{queue.hint}</p>
      <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-blue-light">
        {meta}
        <span>
          {COPY.openIn} {queue.destination}
        </span>
      </div>
    </div>
  );
}

/** A queue with items or without a reading, in the main list. */
export function AttentionRow({ row }: { row: InboxRow }) {
  let meta: ReactNode;
  let figure: ReactNode;
  if (row.kind === 'error') {
    // The whole-request error has no per-queue reason; its banner explains it.
    meta = row.reason ? (
      <span className="inline-flex items-center gap-1.5">
        <AlertCircle size={14} aria-hidden="true" />
        {row.reason}
      </span>
    ) : null;
    figure = (
      <span className="text-[13px] font-medium text-blue-light">
        {COPY.noData}
      </span>
    );
  } else {
    const Icon = row.age?.stale ? Hourglass : Clock;
    meta = row.age ? (
      <span
        className={`inline-flex items-center gap-1.5 tabular-nums ${row.age.stale ? 'font-semibold text-platinum' : ''}`}
      >
        <Icon size={14} aria-hidden="true" />
        {oldestLine(row.age)}
      </span>
    ) : null;
    figure = (
      <>
        <span className="block text-[28px] leading-8 font-bold tabular-nums">
          {row.count}
        </span>
        <span className="block text-xs text-blue-light">{row.unit}</span>
      </>
    );
  }
  return (
    <li>
      <Link
        to={row.queue.href}
        aria-label={rowLabel(row)}
        className={`${ROW} min-h-[88px]`}
      >
        <RowText
          queue={row.queue}
          badge={row.kind === 'count' && row.urgent}
          meta={meta}
        />
        <div className="min-w-14 text-right @min-[560px]:min-w-[72px]">
          {figure}
        </div>
        <Chevron />
      </Link>
    </li>
  );
}

/** A queue while the counts load: its name stays, its count is a placeholder. */
export function LoadingRow({ queue }: { queue: QueueDefinition }) {
  return (
    <li>
      <Link
        to={queue.href}
        aria-label={`${queue.label}: ${COPY.loadingSpoken}. ${COPY.openIn} ${queue.destination}`}
        className={`${ROW} min-h-[88px]`}
      >
        <RowText queue={queue} />
        <div className="min-w-14 text-right @min-[560px]:min-w-[72px]">
          <span className="inline-block h-7 w-9 rounded-md bg-white/[0.08] motion-safe:animate-pulse" />
        </div>
        <Chevron />
      </Link>
    </li>
  );
}

/** A queue that reads 0, inside the "Al día" group. */
export function QuietRow({ queue }: { queue: QueueDefinition }) {
  return (
    <li>
      <Link
        to={queue.href}
        aria-label={`${queue.label}: ${COPY.noPendingSpoken}. ${COPY.openIn} ${queue.destination}`}
        className={`${ROW} min-h-[52px] items-center py-2 @min-[560px]:py-2`}
      >
        <div className="text-sm">{queue.label}</div>
        <div className="text-right text-[13px] text-blue-light">
          {COPY.noPending}
        </div>
        <Chevron />
      </Link>
    </li>
  );
}
