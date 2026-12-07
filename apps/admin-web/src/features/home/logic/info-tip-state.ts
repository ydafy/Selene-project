/**
 * How an info button's explanation opens and closes (S11, L17): on hover,
 * keyboard focus and tap or click; Escape closes it from anywhere. A click
 * pins it, so a mouse click on a hovered button keeps it open and the next
 * click (or a second tap) closes it.
 */
export type TipState = 'closed' | 'hover' | 'focus' | 'pinned';
export type TipEvent =
  'enter' | 'leave' | 'focus' | 'blur' | 'toggle' | 'escape';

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
      return 'closed';
    case 'toggle':
      return state === 'pinned' ? 'closed' : 'pinned';
  }
}

export const isTipOpen = (state: TipState) => state !== 'closed';
