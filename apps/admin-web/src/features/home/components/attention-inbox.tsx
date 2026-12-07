import { AlertCircle, Check, CheckCircle2, RefreshCw } from 'lucide-react';
import {
  buildInbox,
  summaryText,
  upToDateTitle,
  type QueueCount,
} from '../logic/attention-inbox';
import { COPY, QUEUES } from '../logic/inbox-copy';
import { AttentionRow, LoadingRow, QuietRow } from './attention-row';
import { workbenchFocus } from '@/shared/ui/workbench-focus';

type Props = {
  status: 'loading' | 'error' | 'ready';
  queues: QueueCount[] | null;
  now: number;
  onRetry: () => void;
  isRetrying: boolean;
};

const LIST = 'm-0 list-none border-t border-white/10 p-0';

function ErrorBanner({
  onRetry,
  isRetrying,
}: Pick<Props, 'onRetry' | 'isRetrying'>) {
  return (
    <div
      role="alert"
      className="mb-4 flex flex-wrap items-start gap-3 rounded-2xl border border-fire bg-fire/10 p-4 @min-[560px]:flex-nowrap"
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

function ClearBanner() {
  return (
    <div
      role="status"
      className="mb-4 flex items-start gap-3 rounded-2xl border border-white/10 p-4"
    >
      <CheckCircle2
        size={20}
        aria-hidden="true"
        className="shrink-0 text-forest"
      />
      <div>
        <p className="text-base font-semibold">{COPY.clearTitle}</p>
        <p className="mt-0.5 text-sm text-blue-light">{COPY.clearBody}</p>
      </div>
    </div>
  );
}

/** The "Necesita atención" list of design/admin-home-inbox/01-lista-priorizada.html. */
export function AttentionInbox({
  status,
  queues,
  now,
  onRetry,
  isRetrying,
}: Props) {
  const heading = (
    <h2 id="attention-lists" className="sr-only">
      {COPY.listsHeading}
    </h2>
  );
  if (status !== 'ready' || !queues) {
    return (
      <section
        aria-labelledby="attention-lists"
        aria-busy={status === 'loading'}
        className="min-w-0"
      >
        {heading}
        {status === 'error' ? (
          <ErrorBanner onRetry={onRetry} isRetrying={isRetrying} />
        ) : null}
        <ul className={LIST}>
          {QUEUES.map((queue) =>
            status === 'error' ? (
              <AttentionRow
                key={queue.key}
                row={{ kind: 'error', queue, reason: '' }}
              />
            ) : (
              <LoadingRow key={queue.key} queue={queue} />
            ),
          )}
        </ul>
      </section>
    );
  }

  const inbox = buildInbox(queues, now);
  const summary = summaryText(inbox);
  return (
    <section
      aria-labelledby="attention-lists"
      aria-busy={false}
      className="min-w-0"
    >
      {heading}
      {inbox.allClear ? <ClearBanner /> : null}
      {summary ? <p className="mb-2 text-sm">{summary}</p> : null}
      {inbox.rows.length ? (
        <ul className={LIST}>
          {inbox.rows.map((row) => (
            <AttentionRow key={row.queue.key} row={row} />
          ))}
        </ul>
      ) : null}
      {inbox.upToDate.length ? (
        <details className="group mt-6" open={inbox.allClear}>
          <summary
            className={`flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-lg px-2 text-sm [&::-webkit-details-marker]:hidden ${workbenchFocus}`}
          >
            <Check
              size={16}
              aria-hidden="true"
              className="shrink-0 text-forest"
            />
            <span>{upToDateTitle(inbox.upToDate.length)}</span>
            {inbox.allClear ? null : (
              <span className="hidden text-blue-light @min-[560px]:inline">
                {inbox.upToDate.map((queue) => queue.label).join(', ')}
              </span>
            )}
            <span className="ml-auto text-[13px] whitespace-nowrap text-blue-light underline underline-offset-[3px]">
              <span className="group-open:hidden">{COPY.show}</span>
              <span className="hidden group-open:inline">{COPY.hide}</span>
            </span>
          </summary>
          <ul className={LIST}>
            {inbox.upToDate.map((queue) => (
              <QuietRow key={queue.key} queue={queue} />
            ))}
          </ul>
        </details>
      ) : null}
    </section>
  );
}
