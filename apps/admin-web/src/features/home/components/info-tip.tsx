import { Info } from 'lucide-react';
import { useEffect, useId, useReducer } from 'react';
import { isTipOpen, tipReducer } from '../logic/info-tip-state';
import { workbenchFocus } from '@/shared/ui/workbench-focus';

type Props = {
  /** The button's accessible name, such as "Qué es Pagos vencidos". */
  name: string;
  text: string;
};

/**
 * An ⓘ button whose plain explanation opens on hover, focus and tap (S11,
 * L17). The explanation is the button's description, so a screen reader reads
 * it on focus. It is positioned against the nearest positioned ancestor, which
 * the caller gives the width the explanation may take.
 */
export function InfoTip({ name, text }: Props) {
  const id = useId();
  const [state, dispatch] = useReducer(tipReducer, 'closed');
  const open = isTipOpen(state);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') dispatch('escape');
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open]);

  return (
    <span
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
        className="absolute top-full left-0 z-20 mt-1 w-full max-w-sm rounded-xl border border-white/10 bg-night px-3 py-2 text-[13px] leading-5 font-normal text-platinum shadow-xl"
        hidden={!open}
      >
        {text}
      </span>
    </span>
  );
}
