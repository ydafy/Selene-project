import { RefreshCw } from 'lucide-react';
import { useAttentionCounts } from '../hooks/use-attention-counts';
import { useNow } from '../hooks/use-now';
import { AttentionInbox } from '../components/attention-inbox';
import { ActivityFeed } from '../components/activity-feed';
import { failedText, updatedText } from '../logic/attention-inbox';
import { COPY } from '../logic/inbox-copy';
import { workbenchFocus } from '@/shared/ui/workbench-focus';

/** The admin home: the queues that need a decision, then recent activity (#867). */
export const DashboardHome = () => {
  const counts = useAttentionCounts();
  const now = useNow();
  const status = counts.isError ? 'error' : counts.queues ? 'ready' : 'loading';
  const meta =
    status === 'loading'
      ? COPY.loading
      : status === 'error'
        ? failedText(counts.failedAt ?? now)
        : updatedText(counts.updatedAt ?? now, now);
  const refresh = () => void counts.refetch();

  return (
    <div className="@container max-w-[1180px]">
      <header className="mb-6 flex flex-col items-stretch gap-4 @min-[560px]:flex-row @min-[560px]:items-end @min-[560px]:justify-between">
        <div>
          <h1 className="text-[22px] leading-[29px] font-medium @min-[560px]:text-[28px] @min-[560px]:leading-9">
            {COPY.title}
          </h1>
          <p className="mt-1 text-[13px] text-blue-light">{meta}</p>
        </div>
        <button
          type="button"
          onClick={refresh}
          className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-white/5 px-4 text-sm hover:bg-white/10 ${workbenchFocus}`}
        >
          <RefreshCw
            size={16}
            aria-hidden="true"
            className={counts.isFetching ? 'motion-safe:animate-spin' : ''}
          />
          {COPY.refresh}
        </button>
      </header>
      <div className="grid grid-cols-1 items-start gap-8 @min-[860px]:grid-cols-[minmax(0,1fr)_400px] @min-[860px]:gap-10">
        <AttentionInbox
          status={status}
          queues={counts.queues}
          now={now}
          onRetry={refresh}
          isRetrying={counts.isFetching}
        />
        <ActivityFeed now={now} />
      </div>
    </div>
  );
};
