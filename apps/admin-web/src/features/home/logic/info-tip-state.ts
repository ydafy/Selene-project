/**
 * How an info button's explanation opens and closes (S11, L17): on hover,
 * keyboard focus and tap or click; Escape and a pointer-down outside it close
 * it from anywhere, and opening another tip closes it ('superseded'). A click
 * pins it, so a mouse click on a hovered button keeps it open and the next
 * click (or a second tap) closes it.
 *
 * Hover and focus are tracked apart: the explanation stays open while either
 * lasts, so a pointer that leaves a keyboard-focused button does not close it.
 * An explicit dismissal (Escape, a press outside, another tip, the closing
 * click) closes it while they last, until hover, focus or a click opens it
 * again.
 */
export type TipState = {
  hover: boolean;
  focus: boolean;
  pinned: boolean;
  dismissed: boolean;
};
export type TipEvent =
  | 'enter'
  | 'leave'
  | 'focus'
  | 'blur'
  | 'toggle'
  | 'escape'
  | 'outside'
  | 'superseded';

export const closedTip: TipState = {
  hover: false,
  focus: false,
  pinned: false,
  dismissed: false,
};

export function tipReducer(state: TipState, event: TipEvent): TipState {
  switch (event) {
    case 'enter':
      return { ...state, hover: true, dismissed: false };
    case 'leave':
      return { ...state, hover: false };
    case 'focus':
      return { ...state, focus: true, dismissed: false };
    case 'blur':
      // Leaving by keyboard also drops a click's pin, as before.
      return { ...state, focus: false, pinned: false };
    case 'escape':
    case 'outside':
    case 'superseded':
      return { ...state, pinned: false, dismissed: true };
    case 'toggle':
      return state.pinned
        ? { ...state, pinned: false, dismissed: true }
        : { ...state, pinned: true, dismissed: false };
  }
}

export const isTipOpen = (state: TipState) =>
  !state.dismissed && (state.hover || state.focus || state.pinned);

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
