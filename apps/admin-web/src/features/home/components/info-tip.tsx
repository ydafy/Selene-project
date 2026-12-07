import { Info } from 'lucide-react';
import { useEffect, useId, useReducer, useRef, type ReactNode } from 'react';
import {
  createOpenTipRegistry,
  isTipOpen,
  tipReducer,
} from '../logic/info-tip-state';
import { workbenchFocus } from '@/shared/ui/workbench-focus';

/** Only one explanation is open on the page at a time. */
const openTips = createOpenTipRegistry();

type Props = {
  /** The button's accessible name, such as "Qué es Pagos vencidos". */
  name: string;
  text: string;
  /** The label the button explains; the explanation opens under it. */
  children: ReactNode;
};

/**
 * A label followed by an ⓘ button whose plain explanation opens on hover,
 * focus and tap (S11, L17). The explanation is the button's description, so a
 * screen reader reads it on focus. Escape, a press outside it, or opening
 * another explanation closes it.
 *
 * Its own positioned wrapper is the anchor: the explanation opens below the
 * label, starting where the label starts, at most 24rem wide and never wider
 * than its `@container` (the area panel) minus the panel's side padding. The
 * wrapper carries `data-tip-open` while open, so the panel holding it can rise
 * above the panels after it.
 */
export function InfoTip({ name, text, children }: Props) {
  const id = useId();
  const [state, dispatch] = useReducer(tipReducer, 'closed');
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
    <div
      data-tip-open={open ? '' : undefined}
      className="relative inline-flex min-w-0 items-center gap-1.5"
    >
      {children}
      <span
        ref={tipRef}
        className="pointer-events-auto inline-flex"
        onMouseEnter={() => dispatch('enter')}
        onMouseLeave={() => dispatch('leave')}
      >
        <button
          type="button"
          aria-label={name}
          aria-describedby={id}
          onClick={() => dispatch('toggle')}
          onFocus={() => dispatch('focus')}
          onBlur={() => dispatch('blur')}
          className={`relative z-10 grid size-6 shrink-0 cursor-help place-items-center rounded-full text-platinum/70 transition-colors hover:bg-white/5 hover:text-platinum ${workbenchFocus}`}
        >
          <Info size={16} aria-hidden="true" />
        </button>
        <span
          role="tooltip"
          id={id}
          className="absolute top-full left-0 z-20 mt-1 w-max max-w-[min(24rem,calc(100cqw-2.5rem))] rounded-xl border border-white/10 bg-night px-3 py-2 text-[13px] leading-5 font-normal text-platinum shadow-xl"
          hidden={!open}
        >
          {text}
        </span>
      </span>
    </div>
  );
}
