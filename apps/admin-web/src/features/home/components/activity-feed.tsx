import { AlertCircle, Clock } from 'lucide-react';
import { useAuditLogs } from '../hooks/use-audit-logs';
import { getActionMeta } from './audit-actions';
import { activityTime, groupByDay, initialOf } from '../logic/activity-days';
import { COPY } from '../logic/inbox-copy';
import { formatTime } from '@/shared/utils/format-date';
import { workbenchFocus } from '@/shared/ui/workbench-focus';
import type { Json } from '@selene/types';

function isRecord(value: Json): value is Record<string, Json> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const text = (details: Record<string, Json> | null, key: string) =>
  typeof details?.[key] === 'string' ? details[key] : '';

const SKELETON_ROWS = [1, 2, 3, 4, 5, 6];

/** Who did what, newest first, grouped by day (artboard 01, side column). */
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
          className={`min-h-11 rounded-lg px-2 text-blue-light underline underline-offset-[3px] hover:text-platinum ${workbenchFocus}`}
        >
          {COPY.feedRetry}
        </button>
      </div>
    );
  } else if (isLoading) {
    body = (
      <ol aria-hidden="true" className="m-0 list-none p-0">
        {SKELETON_ROWS.map((row) => (
          <li
            key={row}
            className="grid grid-cols-[32px_1fr] gap-3 border-b border-white/5 py-3"
          >
            <span className="size-8 rounded-full bg-white/[0.08] motion-safe:animate-pulse" />
            <div className="space-y-2">
              <span className="block h-3 w-[90%] rounded-md bg-white/[0.08] motion-safe:animate-pulse" />
              <span className="block h-2.5 w-[40%] rounded-md bg-white/[0.08] motion-safe:animate-pulse" />
            </div>
          </li>
        ))}
      </ol>
    );
  } else if (!logs?.length) {
    body = <p className="py-4 text-sm text-blue-light">{COPY.feedEmpty}</p>;
  } else {
    body = groupByDay(logs, now).map((group) => (
      <div key={group.label}>
        <h3 className="mt-4 border-b border-white/10 pb-1.5 text-xs font-semibold tracking-[0.08em] text-blue-light uppercase">
          {group.label}
        </h3>
        <ol className="m-0 list-none p-0">
          {group.items.map((log) => {
            const details = isRecord(log.details) ? log.details : null;
            const product = text(details, 'product_name');
            const seller = text(details, 'seller_name');
            const admin = log.admin?.username || COPY.feedFallbackAdmin;
            return (
              <li
                key={log.id}
                className="grid grid-cols-[32px_1fr] gap-3 border-b border-white/5 py-3 text-sm leading-[1.45]"
              >
                <span
                  aria-hidden="true"
                  className="grid size-8 place-items-center rounded-full border border-white/10 bg-white/5 text-xs font-bold"
                >
                  {initialOf(log.admin?.username)}
                </span>
                <div className="min-w-0">
                  <strong>{admin}</strong> {getActionMeta(log.action_type).verb}
                  {product ? (
                    <>
                      {' '}
                      <span className="font-medium">{product}</span>
                    </>
                  ) : null}
                  {seller ? <> de @{seller}</> : null}
                  <time
                    dateTime={log.created_at}
                    title={formatTime(log.created_at)}
                    className="mt-0.5 block text-[13px] text-blue-light tabular-nums"
                  >
                    {activityTime(log.created_at, now)}
                  </time>
                </div>
              </li>
            );
          })}
        </ol>
      </div>
    ));
  }

  return (
    <aside
      aria-labelledby="activity-feed-title"
      className="min-w-0 border-t border-white/10 pt-4 @min-[860px]:sticky @min-[860px]:top-0 @min-[860px]:border-t-0 @min-[860px]:border-l @min-[860px]:pt-0 @min-[860px]:pl-6"
    >
      <h2
        id="activity-feed-title"
        className="mb-1 flex items-center gap-2 text-base font-semibold"
      >
        <Clock size={16} aria-hidden="true" className="text-blue-light" />
        {COPY.feedTitle}
      </h2>
      <p className="mb-2 text-[13px] text-blue-light">{COPY.feedSubtitle}</p>
      {body}
    </aside>
  );
};
