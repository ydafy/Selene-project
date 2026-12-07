/**
 * How an info button's explanation opens and closes (S11, L17): on hover,
 * keyboard focus and tap or click; Escape and a pointer-down outside it close
 * it from anywhere, and opening another tip closes it ('superseded'). A click
 * pins it, so a mouse click on a hovered button keeps it open and the next
 * click (or a second tap) closes it.
 */
export type TipState = 'closed' | 'hover' | 'focus' | 'pinned';
export type TipEvent =
  | 'enter'
  | 'leave'
  | 'focus'
  | 'blur'
  | 'toggle'
  | 'escape'
  | 'outside'
  | 'superseded';

export function tipReducer(state: TipState, event: TipEvent): TipState {
  switch (event) {
    case 'enter':
      return state === 'closed' ? 'hover' : state;
    case 'leave':
      return state === 'hover' ? 'closed' : state;
    case 'focus':
      return state === 'closed' ? 'focus' : state;
    case 'blur':
    case 'escape':
    case 'outside':
    case 'superseded':
      return 'closed';
    case 'toggle':
      return state === 'pinned' ? 'closed' : 'pinned';
  }
}

export const isTipOpen = (state: TipState) => state !== 'closed';

/**
 * Keeps one tip open at a time: a tip that opens closes the one open before
 * it. A tip that closes forgets itself only if it is still the open one.
 */
export function createOpenTipRegistry() {
  let current: { id: string; close: () => void } | null = null;
  return {
    opened(id: string, close: () => void) {
      if (current && current.id !== id) current.close();
      current = { id, close };
    },
    closed(id: string) {
      if (current?.id === id) current = null;
    },
  };
}
