import { AlertCircle, Clock } from 'lucide-react';
import { useAuditLogs } from '../hooks/use-audit-logs';
import { getActionMeta } from './audit-actions';
import { activityTime, groupByAdmin, groupByDay } from '../logic/activity-days';
import { COPY } from '../logic/inbox-copy';
import { formatTime } from '@/shared/utils/format-date';
import { workbenchFocus } from '@/shared/ui/workbench-focus';
import type { Json } from '@selene/types';

function isRecord(value: Json): value is Record<string, Json> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const text = (details: Record<string, Json> | null, key: string) =>
  typeof details?.[key] === 'string' ? details[key] : '';

/** The product and seller an action names, when its audit row records them. */
function detailOf(value: Json): string {
  const details = isRecord(value) ? value : null;
  const seller = text(details, 'seller_name');
  return [text(details, 'product_name'), seller ? `@${seller}` : '']
    .filter(Boolean)
    .join(' · ');
}

const SKELETON_ROWS = [1, 2, 3, 4, 5, 6];

/**
 * A day's admin blocks flow top to bottom, then into the next column: one
 * column on a phone, two in the wide strip below the panels, three when it is
 * wider still (L19). A block never splits across columns.
 */
const DAY_COLUMNS =
  'm-0 list-none gap-x-10 p-0 @min-[760px]:columns-2 @min-[1180px]:columns-3';

/**
 * Who did what, newest first: a timeline grouped by day, with consecutive
 * actions of one admin under one name (artboard 04). It sits below the area
 * panels as a wide, short strip. Icons stay neutral except outcome colors.
 */
export const ActivityFeed = ({ now }: { now: number }) => {
  const { data: logs, isLoading, isError, refetch } = useAuditLogs();

  let body;
  if (isError) {
    body = (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 py-4 text-sm">
        <AlertCircle size={16} aria-hidden="true" className="text-fire" />
        <span>{COPY.feedError}</span>
        <button
          type="button"
          onClick={() => void refetch()}
          className={`min-h-11 rounded-lg px-2 text-blue-text underline underline-offset-[3px] hover:text-platinum ${workbenchFocus}`}
        >
          {COPY.feedRetry}
        </button>
      </div>
    );
  } else if (isLoading) {
    body = (
      <ol aria-hidden="true" className={`${DAY_COLUMNS} pt-3`}>
        {SKELETON_ROWS.map((row) => (
          <li
            key={row}
            className="grid break-inside-avoid grid-cols-[32px_1fr] gap-3 py-2"
          >
            <span className="size-8 rounded-full bg-white/[0.08] motion-safe:animate-pulse" />
            <div className="space-y-2 pt-1.5">
              <span className="block h-3 w-[40%] rounded-md bg-white/[0.08] motion-safe:animate-pulse" />
              <span className="block h-2.5 w-[85%] rounded-md bg-white/[0.08] motion-safe:animate-pulse" />
            </div>
          </li>
        ))}
      </ol>
    );
  } else if (!logs?.length) {
    body = <p className="py-4 text-sm text-blue-text">{COPY.feedEmpty}</p>;
  } else {
    body = groupByDay(logs, now).map((day) => (
      <div key={day.label}>
        <h3 className="mt-4 mb-2 flex items-center gap-3 text-[13px] font-semibold after:h-px after:flex-1 after:bg-white/10">
          {day.label}
        </h3>
        <ol className={DAY_COLUMNS}>
          {groupByAdmin(day.items).map((block) => (
            <li
              key={block.items[0].id}
              className="relative grid break-inside-avoid grid-cols-[32px_minmax(0,1fr)] gap-3 py-2 before:absolute before:top-10 before:bottom-2 before:left-[15px] before:w-px before:bg-white/10"
            >
              <span
                aria-hidden="true"
                className="grid size-8 place-items-center rounded-full border border-white/10 bg-state-gray text-[13px] font-bold shadow-[inset_0_0_0_32px_rgb(255_255_255/0.05)]"
              >
                {block.initial}
              </span>
              <div className="@container/block min-w-0">
                <p className="text-sm leading-8 font-semibold">{block.name}</p>
                <ul className="m-0 list-none p-0">
                  {block.items.map((log) => {
                    const action = getActionMeta(log.action_type);
                    const Icon = action.icon;
                    const detail = detailOf(log.details);
                    return (
                      <li
                        key={log.id}
                        className="grid grid-cols-[16px_minmax(0,1fr)] items-start gap-x-2 py-[3px] text-sm leading-5 @min-[260px]/block:grid-cols-[16px_minmax(0,1fr)_auto]"
                      >
                        <Icon
                          size={16}
                          aria-hidden="true"
                          className={`mt-0.5 ${action.color}`}
                        />
                        <span className="min-w-0">
                          <span className="sr-only">{block.name} </span>
                          {action.verb}
                          {detail ? (
                            <span className="block truncate text-[13px] text-blue-text">
                              {detail}
                            </span>
                          ) : null}
                        </span>
                        <time
                          dateTime={log.created_at}
                          title={formatTime(log.created_at)}
                          className="col-start-2 pt-px text-[13px] whitespace-nowrap text-blue-text tabular-nums @min-[260px]/block:col-start-auto @min-[260px]/block:text-right"
                        >
                          {activityTime(log.created_at, now)}
                        </time>
                      </li>
                    );
                  })}
                </ul>
              </div>
            </li>
          ))}
        </ol>
      </div>
    ));
  }

  return (
    <aside
      aria-labelledby="activity-feed-title"
      className="@container min-w-0 rounded-2xl border border-white/5 bg-state-gray shadow-xl @min-[560px]:rounded-3xl"
    >
      <header className="rounded-t-[inherit] border-b border-white/5 bg-white/5 px-4 py-4 @min-[560px]:px-6 @min-[560px]:py-5">
        <h2
          id="activity-feed-title"
          className="flex items-center gap-2 text-lg leading-7 font-bold"
        >
          <Clock size={18} aria-hidden="true" className="text-blue-light" />
          {COPY.feedTitle}
        </h2>
        <p className="mt-0.5 text-[13px] text-blue-text">{COPY.feedSubtitle}</p>
      </header>
      <div className="px-4 pt-1 pb-5 @min-[560px]:px-6">{body}</div>
    </aside>
  );
};
