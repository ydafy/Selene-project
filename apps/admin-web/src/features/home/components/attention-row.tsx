import {
  AlertCircle,
  Check,
  ChevronRight,
  Clock,
  ClockAlert,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import {
  oldestLine,
  queueExplanation,
  rowLabel,
  type InboxRow,
} from '../logic/attention-inbox';
import { COPY } from '../logic/inbox-copy';
import { InfoTip } from './info-tip';

/** Inside a rounded panel the ring draws inward. */
const LINK_FOCUS =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-lion';

/** A 14 px icon centered on the first 20 px line of its text, even when it wraps. */
const ICON_ON_LINE = 'mr-1.5 inline-block align-[-2px]';

function UrgentBadge() {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-fire px-2 align-middle text-[11px] leading-[18px] font-semibold tracking-wider whitespace-nowrap uppercase">
      <span aria-hidden="true" className="size-1.5 rounded-full bg-fire" />
      {COPY.urgent}
    </span>
  );
}

function Meta({ row }: { row: InboxRow }) {
  let state = null;
  if (row.kind === 'count' && row.age) {
    // A clock with an alert mark, not an hourglass: read as a missing icon (L23).
    const Icon = row.age.stale ? ClockAlert : Clock;
    state = (
      <p
        className={
          row.age.stale
            ? 'font-bold text-platinum tabular-nums'
            : 'tabular-nums'
        }
      >
        <Icon
          size={14}
          aria-hidden="true"
          className={`${ICON_ON_LINE} ${row.age.stale ? 'text-platinum' : 'text-blue-light'}`}
        />
        {oldestLine(row.age)}
      </p>
    );
  } else if (row.kind === 'error' && row.reason) {
    state = (
      <p>
        <AlertCircle
          size={14}
          aria-hidden="true"
          className={`${ICON_ON_LINE} text-fire`}
        />
        {row.reason}
      </p>
    );
  }
  // The destination is only in the link's name and the chevron (L24).
  if (!state) return null;
  // A block, not flex: its lines flow around the floated count and then use
  // the row's whole width.
  return (
    <div className="mt-1 text-[13px] leading-5 text-blue-text">{state}</div>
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
        <span className="text-[13px] font-semibold text-blue-text">
          {COPY.noData}
        </span>
      );
    case 'zero':
      return (
        <span className="inline-flex items-center gap-1.5 text-[13px] whitespace-nowrap text-blue-text">
          <Check size={14} aria-hidden="true" className="text-forest" />
          {COPY.noPending}
        </span>
      );
    case 'count':
      return (
        <>
          <span className="block text-[28px] leading-8 font-bold tabular-nums">
            {row.count}
          </span>
          <span className="block text-xs text-blue-text">{row.unit}</span>
        </>
      );
  }
}

/**
 * One queue in its area panel. The link covers the whole row; the info button
 * sits above it, outside the link, so opening the explanation never navigates.
 * The count floats right, so the name and the lines under it take the whole
 * width once they pass it and the row stays short in a 350 px panel (L23).
 */
export function AttentionRow({ row }: { row: InboxRow }) {
  const { queue } = row;
  return (
    <li className="relative transition-colors last:rounded-b-[inherit] hover:bg-white/[0.03]">
      <Link
        to={queue.href}
        aria-label={rowLabel(row)}
        className={`absolute inset-0 rounded-[inherit] ${LINK_FOCUS}`}
      />
      <div className="pointer-events-none flow-root px-4 py-5 @min-[340px]:px-6">
        <div className="float-right ml-4 flex min-h-12 items-center gap-4">
          <div className="min-w-14 text-right">
            <Figure row={row} />
          </div>
          <ChevronRight
            size={16}
            aria-hidden="true"
            className="hidden text-blue-light @min-[340px]:block"
          />
        </div>
        <InfoTip
          name={`${COPY.queueInfo} ${queue.label}`}
          text={queueExplanation(queue)}
          after={row.kind === 'count' && row.urgent ? <UrgentBadge /> : null}
        >
          <span
            className={`text-[15px] leading-6 ${row.kind === 'zero' ? 'font-medium' : 'font-semibold'}`}
          >
            {queue.label}
          </span>
        </InfoTip>
        <Meta row={row} />
      </div>
    </li>
  );
}
