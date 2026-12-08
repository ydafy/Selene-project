import {
  Check,
  ShieldCheck,
  Truck,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import { panelStatusText, type AreaPanel } from '../logic/attention-inbox';
import { COPY, type AreaKey } from '../logic/inbox-copy';
import { AttentionRow } from './attention-row';
import { InfoTip } from './info-tip';

const AREA_ICONS: Record<AreaKey, LucideIcon> = {
  money: Wallet,
  trust: ShieldCheck,
  shipping: Truck,
};

/**
 * The floating panel recipe of DataTable (artboard 04): state-gray surface,
 * rounded-3xl, white/5 border, shadow-xl, its header inside. No overflow clip,
 * so an explanation can open past the last row.
 */
const PANEL =
  'min-w-0 rounded-2xl border border-white/5 bg-state-gray shadow-xl @min-[480px]/areas:rounded-3xl';

/**
 * A container is its own stacking context in some engines, so an explanation
 * that opens past a panel's last row could sit under the next panel or the
 * feed. The panel (and the panel group) holding an open one rises above them.
 */
const RAISE_WITH_OPEN_TIP = 'has-[[data-tip-open]]:z-30';

function AreaPanelCard({
  panel,
  className,
}: {
  panel: AreaPanel;
  className: string;
}) {
  const { area } = panel;
  const Icon = AREA_ICONS[area.key];
  const status = panelStatusText(panel);
  const headingId = `area-${area.key}`;
  return (
    <section
      aria-labelledby={headingId}
      aria-busy={panel.rows.some((row) => row.kind === 'loading')}
      className={`@container ${PANEL} ${RAISE_WITH_OPEN_TIP} ${className}`}
    >
      {/* It wraps: a status that does not fit beside the title moves below it. */}
      <header className="relative flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-t-[inherit] border-b border-white/5 bg-white/5 px-4 py-4 @min-[340px]:px-6 @min-[340px]:py-5">
        <InfoTip name={`${COPY.areaInfo} ${area.title}`} text={area.about}>
          <h2
            id={headingId}
            className="inline text-lg leading-7 font-bold whitespace-nowrap text-lion"
          >
            <Icon
              size={18}
              aria-hidden="true"
              className="mr-2 inline-block align-[-3px] text-blue-light"
            />
            {area.title}
          </h2>
        </InfoTip>
        <p className="inline-flex shrink-0 items-center gap-1.5 text-[13px] whitespace-nowrap tabular-nums">
          {status === COPY.panelClear ? (
            <Check size={14} aria-hidden="true" className="text-forest" />
          ) : null}
          {status}
        </p>
      </header>
      <ul className="m-0 list-none divide-y divide-white/5 rounded-b-[inherit] p-0">
        {panel.rows.map((row) => (
          <AttentionRow key={row.queue.key} row={row} />
        ))}
      </ul>
    </section>
  );
}

/**
 * The three area panels of design/admin-home-inbox/02-paneles-por-area.html
 * (S12, L16) across the whole content column (L19): one column on a phone,
 * Dinero beside Confianza and Envíos when there is room for two, all three
 * side by side from 1000 px (the content column of a 1440 px screen is 1120).
 */
export function AttentionPanels({ panels }: { panels: AreaPanel[] }) {
  return (
    <section
      aria-labelledby="attention-lists"
      className={`@container/areas min-w-0 ${RAISE_WITH_OPEN_TIP}`}
    >
      <h2 id="attention-lists" className="sr-only">
        {COPY.listsHeading}
      </h2>
      <div className="grid grid-cols-1 items-start gap-6 @min-[640px]/areas:grid-cols-2 @min-[1000px]/areas:grid-cols-3 @min-[1000px]/areas:gap-8">
        {panels.map((panel, index) => (
          <AreaPanelCard
            key={panel.area.key}
            panel={panel}
            className={
              index === 0
                ? '@min-[640px]/areas:row-span-2 @min-[1000px]/areas:row-span-1'
                : ''
            }
          />
        ))}
      </div>
    </section>
  );
}
