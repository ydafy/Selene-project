import { AlertCircle, History } from 'lucide-react';
import { useAuditLogs } from '../hooks/use-audit-logs';
import { getActionMeta } from './audit-actions';
import { activityTime, initialOf } from '../logic/activity-days';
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

const SKELETON_CARDS = [1, 2, 3, 4];

/**
 * The latest actions side by side in one row below the panels (L22): one
 * column on a phone, two when there is room, four across the content column
 * of a 1440 px screen.
 */
const STRIP =
  'm-0 grid list-none grid-cols-1 gap-4 p-0 @min-[560px]:grid-cols-2 @min-[960px]:grid-cols-4';

const CARD =
  'grid min-w-0 grid-cols-[32px_minmax(0,1fr)] gap-3 rounded-xl border border-white/5 bg-white/[0.03] p-4';

/**
 * Who did what last: a short strip of compact cards, newest first, without
 * day groups (L21, L22). The full history is a later screen (#889). Icons
 * stay neutral except outcome colors.
 */
export const ActivityFeed = ({ now }: { now: number }) => {
  const { data: logs, isLoading, isError, refetch } = useAuditLogs();

  let body;
  if (isError) {
    body = (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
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
      <ul aria-hidden="true" className={STRIP}>
        {SKELETON_CARDS.map((card) => (
          <li key={card} className={CARD}>
            <span className="size-8 rounded-full bg-white/[0.08] motion-safe:animate-pulse" />
            <div className="space-y-2 pt-1.5">
              <span className="block h-3 w-[40%] rounded-md bg-white/[0.08] motion-safe:animate-pulse" />
              <span className="block h-2.5 w-[85%] rounded-md bg-white/[0.08] motion-safe:animate-pulse" />
            </div>
          </li>
        ))}
      </ul>
    );
  } else if (!logs?.length) {
    body = <p className="text-sm text-blue-text">{COPY.feedEmpty}</p>;
  } else {
    body = (
      <ul className={STRIP}>
        {logs.map((log) => {
          const name = log.admin?.username || COPY.feedFallbackAdmin;
          const action = getActionMeta(log.action_type);
          const Icon = action.icon;
          const detail = detailOf(log.details);
          return (
            <li key={log.id} className={CARD}>
              <span
                aria-hidden="true"
                className="grid size-8 place-items-center rounded-full border border-white/10 bg-state-gray text-[13px] font-bold shadow-[inset_0_0_0_32px_rgb(255_255_255/0.05)]"
              >
                {initialOf(log.admin?.username)}
              </span>
              {/* Read in order: who, what, when; the time shows beside the name. */}
              <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] content-start gap-x-2 text-sm leading-5">
                <p className="truncate pt-1.5 font-semibold">{name}</p>
                <p className="col-span-2 mt-1 flex items-start gap-1.5">
                  <Icon
                    size={14}
                    aria-hidden="true"
                    className={`mt-[3px] shrink-0 ${action.color}`}
                  />
                  <span className="min-w-0">
                    {action.verb}
                    {detail ? (
                      <span className="block truncate text-[13px] text-blue-text">
                        {detail}
                      </span>
                    ) : null}
                  </span>
                </p>
                <time
                  dateTime={log.created_at}
                  title={formatTime(log.created_at)}
                  className="col-start-2 row-start-1 pt-1.5 text-[13px] whitespace-nowrap text-blue-text tabular-nums"
                >
                  {activityTime(log.created_at, now)}
                </time>
              </div>
            </li>
          );
        })}
      </ul>
    );
  }

  return (
    <aside
      aria-labelledby="activity-feed-title"
      className="@container min-w-0 rounded-2xl border border-white/5 bg-state-gray shadow-xl @min-[560px]:rounded-3xl"
    >
      <header className="rounded-t-[inherit] border-b border-white/5 bg-white/5 px-4 py-4 @min-[560px]:px-6">
        <h2
          id="activity-feed-title"
          className="flex items-center gap-2 text-lg leading-7 font-bold"
        >
          <History size={18} aria-hidden="true" className="text-blue-light" />
          {COPY.feedTitle}
        </h2>
      </header>
      <div className="p-4 @min-[560px]:p-6">{body}</div>
    </aside>
  );
};
