import {
  AlertCircle,
  Check,
  ChevronRight,
  Clock,
  Hourglass,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { oldestLine, rowLabel, type InboxRow } from '../logic/attention-inbox';
import { COPY } from '../logic/inbox-copy';
import { InfoTip } from './info-tip';

/** Inside a rounded panel the ring draws inward. */
const LINK_FOCUS =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-lion';

/** The lion bar of the queue to start with (artboard 04). */
const LEAD_BAR =
  'before:absolute before:top-4 before:bottom-4 before:left-0 before:w-[3px] before:rounded-r-[3px] before:bg-lion';

function UrgentBadge() {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-fire px-2 text-[11px] leading-[18px] font-semibold tracking-wider uppercase">
      <span aria-hidden="true" className="size-1.5 rounded-full bg-fire" />
      {COPY.urgent}
    </span>
  );
}

function Meta({ row }: { row: InboxRow }) {
  let state = null;
  if (row.kind === 'count' && row.age) {
    const Icon = row.age.stale ? Hourglass : Clock;
    state = (
      <span
        className={`inline-flex items-center gap-1.5 tabular-nums ${row.age.stale ? 'font-semibold text-platinum' : ''}`}
      >
        <Icon
          size={14}
          aria-hidden="true"
          className={row.age.stale ? 'text-platinum' : 'text-blue-light'}
        />
        {oldestLine(row.age)}
      </span>
    );
  } else if (row.kind === 'error' && row.reason) {
    state = (
      <span className="inline-flex items-center gap-1.5">
        <AlertCircle size={14} aria-hidden="true" className="text-fire" />
        {row.reason}
      </span>
    );
  }
  return (
    <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-platinum/70">
      {state}
      <span>
        {COPY.openIn} {row.queue.destination}
      </span>
    </div>
  );
}

function Figure({ row }: { row: InboxRow }) {
  switch (row.kind) {
    case 'loading':
      return (
        <span className="inline-block h-7 w-9 rounded-md bg-white/[0.08] motion-safe:animate-pulse" />
      );
    case 'error':
      return (
        <span className="text-[13px] font-semibold text-platinum/70">
          {COPY.noData}
        </span>
      );
    case 'zero':
      return (
        <span className="inline-flex items-center gap-1.5 text-[13px] whitespace-nowrap text-platinum/70">
          <Check size={14} aria-hidden="true" className="text-forest" />
          {COPY.noPending}
        </span>
      );
    case 'count':
      return (
        <>
          <span
            className={`block text-[28px] leading-8 font-bold tabular-nums ${row.lead ? 'text-lion' : ''}`}
          >
            {row.count}
          </span>
          <span className="block text-xs text-platinum/70">{row.unit}</span>
        </>
      );
  }
}

/**
 * One queue in its area panel. The link covers the whole row; the info button
 * sits above it, outside the link, so opening the explanation never navigates.
 */
export function AttentionRow({ row }: { row: InboxRow }) {
  const { queue } = row;
  const lead = row.kind === 'count' && row.lead;
  return (
    <li
      className={`relative transition-colors last:rounded-b-[inherit] hover:bg-white/[0.03] ${lead ? LEAD_BAR : ''}`}
    >
      <Link
        to={queue.href}
        aria-label={rowLabel(row)}
        className={`absolute inset-0 rounded-[inherit] ${LINK_FOCUS}`}
      />
      <div className="pointer-events-none grid min-h-[76px] grid-cols-[minmax(0,1fr)_auto] items-center gap-4 px-4 py-4 @min-[340px]:grid-cols-[minmax(0,1fr)_auto_16px] @min-[340px]:px-5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
            <InfoTip
              name={`${COPY.queueInfo} ${queue.label}`}
              text={queue.hint}
            >
              <span
                className={`text-[15px] leading-6 ${row.kind === 'zero' ? 'font-medium' : 'font-semibold'}`}
              >
                {queue.label}
              </span>
            </InfoTip>
            {row.kind === 'count' && row.urgent ? <UrgentBadge /> : null}
          </div>
          <Meta row={row} />
        </div>
        <div className="min-w-14 text-right">
          <Figure row={row} />
        </div>
        <ChevronRight
          size={16}
          aria-hidden="true"
          className="hidden text-blue-light @min-[340px]:block"
        />
      </div>
    </li>
  );
}
