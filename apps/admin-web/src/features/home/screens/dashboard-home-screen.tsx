import { AlertCircle, CheckCircle2, RefreshCw } from 'lucide-react';
import { useAttentionCounts } from '../hooks/use-attention-counts';
import { useNow } from '../hooks/use-now';
import { AttentionPanels } from '../components/attention-inbox';
import { ActivityFeed } from '../components/activity-feed';
import { buildPanels, failedText, updatedText } from '../logic/attention-inbox';
import { COPY } from '../logic/inbox-copy';
import { workbenchFocus } from '@/shared/ui/workbench-focus';

function ErrorBanner({
  onRetry,
  isRetrying,
}: {
  onRetry: () => void;
  isRetrying: boolean;
}) {
  return (
    <div
      role="alert"
      className="mb-6 flex flex-wrap items-start gap-3 rounded-2xl border border-fire bg-fire/10 p-4 @min-[560px]:flex-nowrap"
    >
      <AlertCircle
        size={20}
        aria-hidden="true"
        className="shrink-0 text-fire"
      />
      <div>
        <p className="text-base font-semibold">{COPY.errorTitle}</p>
        <p className="mt-0.5 text-sm">{COPY.errorBody}</p>
      </div>
      <button
        type="button"
        onClick={onRetry}
        disabled={isRetrying}
        className={`ml-8 inline-flex min-h-11 shrink-0 items-center gap-2 rounded-xl bg-lion px-4 font-bold text-night disabled:opacity-60 @min-[560px]:ml-auto ${workbenchFocus}`}
      >
        <RefreshCw
          size={16}
          aria-hidden="true"
          className={isRetrying ? 'motion-safe:animate-spin' : ''}
        />
        {COPY.retry}
      </button>
    </div>
  );
}

function ClearLine() {
  return (
    <div
      role="status"
      className="mb-6 flex items-center gap-3 rounded-2xl border border-white/5 bg-state-gray px-5 py-4 shadow-xl"
    >
      <span className="grid size-9 shrink-0 place-items-center rounded-full bg-forest/10 text-forest">
        <CheckCircle2 size={20} aria-hidden="true" />
      </span>
      <p className="text-sm">
        <span className="font-bold">{COPY.clearTitle}</span>{' '}
        <span className="text-blue-text">{COPY.clearBody}</span>
      </p>
    </div>
  );
}

/**
 * The admin home (#867): the queues that need a decision in three area panels
 * (design/admin-home-inbox/02-paneles-por-area.html) with the refinements of
 * 04-refinado.html, and a short strip of the latest actions below them at
 * every width (L19, L22), so the panels get the whole content column and the
 * page fits a 1440x900 screen.
 */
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
  const { panels, allClear } = buildPanels(status, counts.queues, now);

  return (
    <div className="@container mx-auto w-full max-w-[1600px]">
      <header className="mb-6 flex flex-col items-stretch gap-4 pb-2 @min-[560px]:flex-row @min-[560px]:items-end @min-[560px]:justify-between">
        <div>
          <h1 className="text-2xl leading-8 font-bold tracking-tight @min-[560px]:text-3xl @min-[560px]:leading-9">
            {COPY.title}
          </h1>
          <p className="mt-2 text-sm text-blue-light tabular-nums">{meta}</p>
        </div>
        <button
          type="button"
          onClick={refresh}
          className={`inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-xl border border-white/10 bg-state-gray px-4 text-[13px] font-semibold transition-colors hover:border-lion/40 ${workbenchFocus}`}
        >
          <RefreshCw
            size={16}
            aria-hidden="true"
            className={counts.isFetching ? 'motion-safe:animate-spin' : ''}
          />
          {COPY.refresh}
        </button>
      </header>
      {status === 'error' ? (
        <ErrorBanner onRetry={refresh} isRetrying={counts.isFetching} />
      ) : null}
      {allClear ? <ClearLine /> : null}
      <div className="grid grid-cols-1 gap-6 @min-[1000px]:gap-8">
        <AttentionPanels panels={panels} />
        <ActivityFeed now={now} />
      </div>
    </div>
  );
};
