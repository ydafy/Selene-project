import { Info } from 'lucide-react';
import { useEffect, useId, useReducer, useRef, type ReactNode } from 'react';
import {
  closedTip,
  createOpenTipRegistry,
  isTipOpen,
  tipReducer,
} from '../logic/info-tip-state';
import { workbenchFocus } from '@/shared/ui/workbench-focus';

/** U+2060: no line break between the label's last word and the button. */
const WORD_JOINER = '\u2060';

/** Only one explanation is open on the page at a time. */
const openTips = createOpenTipRegistry();

type Props = {
  /** The button's accessible name, such as "Qué es Pagos vencidos". */
  name: string;
  text: string;
  /** The label the button explains; the explanation opens under it. */
  children: ReactNode;
  /** Inline content after the button, on the same line when it fits. */
  after?: ReactNode;
};

/**
 * A label followed by an ⓘ button whose plain explanation opens on hover,
 * focus and tap (S11, L17). The explanation is the button's description, so a
 * screen reader reads it on focus. Escape, a press outside it, or opening
 * another explanation closes it.
 *
 * The label and the button share one line of text: the button follows the
 * label's last word and wraps with it (L21), so the label must be inline.
 *
 * Its own positioned wrapper is the anchor: the explanation opens below the
 * label, starting where the label starts, at most 24rem wide and never wider
 * than its `@container` (the area panel) minus the panel's side padding. The
 * wrapper carries `data-tip-open` while open, so the panel holding it can rise
 * above the panels after it.
 */
export function InfoTip({ name, text, children, after }: Props) {
  const id = useId();
  const [state, dispatch] = useReducer(tipReducer, closedTip);
  const open = isTipOpen(state);
  const tipRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!open) return;
    openTips.opened(id, () => dispatch('superseded'));
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') dispatch('escape');
    };
    const onPointerDown = (event: PointerEvent) => {
      if (!tipRef.current?.contains(event.target as Node)) dispatch('outside');
    };
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('pointerdown', onPointerDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('pointerdown', onPointerDown);
      openTips.closed(id);
    };
  }, [open, id]);

  return (
    <div data-tip-open={open ? '' : undefined} className="relative min-w-0">
      {children}
      {/* The word joiner and nowrap keep the button on the label's last line. */}
      <span
        ref={tipRef}
        className="pointer-events-auto whitespace-nowrap"
        onMouseEnter={() => dispatch('enter')}
        onMouseLeave={() => dispatch('leave')}
      >
        {WORD_JOINER}
        <button
          type="button"
          aria-label={name}
          aria-describedby={id}
          onClick={() => dispatch('toggle')}
          onFocus={() => dispatch('focus')}
          onBlur={() => dispatch('blur')}
          className={`relative z-10 -my-1 ml-1 inline-grid size-6 cursor-help place-items-center align-middle rounded-full text-blue-light transition-colors hover:bg-white/5 hover:text-platinum ${workbenchFocus}`}
        >
          <Info size={16} aria-hidden="true" />
        </button>
        <span
          role="tooltip"
          id={id}
          className="absolute top-full left-0 z-20 mt-1 w-max max-w-[min(24rem,calc(100cqw-2.5rem))] rounded-xl border border-white/10 bg-night px-3 py-2 text-[13px] leading-5 font-normal whitespace-normal text-platinum shadow-xl"
          hidden={!open}
        >
          {text}
        </span>
      </span>
      {/* A space, not a margin, so a wrapped `after` starts flush left. */}
      {after ? <> {after}</> : null}
    </div>
  );
}
