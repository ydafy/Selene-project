import { afterEach, expect, it, mock, spyOn } from 'bun:test';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { InfoTip } from './info-tip';

afterEach(() => mock.restore());

type Element = React.ReactElement<Record<string, unknown>>;

it('is a named button described by its explanation, which starts closed', () => {
  const html = renderToStaticMarkup(
    <InfoTip
      name="Qué es Pagos vencidos"
      text="Pagos a vendedores que ya pasaron su fecha límite."
    />,
  );
  expect(html).toContain(
    '<button type="button" aria-label="Qué es Pagos vencidos"',
  );
  const describedBy = /aria-describedby="([^"]+)"/.exec(html)?.[1];
  expect(describedBy).toBeTruthy();
  expect(html).toMatch(
    new RegExp(`role="tooltip" id="${describedBy}"[^>]*hidden=""`),
  );
  expect(html).toContain('Pagos a vendedores que ya pasaron su fecha límite.');
  expect(html).not.toContain('<a ');
});

it('opens on hover, focus and click, and closes on leave, blur, a second click and Escape', () => {
  let state = 'closed';
  spyOn(React, 'useId').mockReturnValue('tip-1');
  spyOn(React, 'useReducer').mockImplementation(((
    reducer: (s: string, e: string) => string,
  ) => [
    state,
    (event: string) => {
      state = reducer(state, event);
    },
  ]) as never);
  let effect: (() => void | (() => void)) | undefined;
  spyOn(React, 'useEffect').mockImplementation((fn) => {
    effect = fn;
  });
  const listeners = new Map<string, (event: { key: string }) => void>();
  const doc = globalThis as { document?: unknown };
  const previous = doc.document;
  doc.document = {
    addEventListener: (type: string, fn: (event: { key: string }) => void) =>
      listeners.set(type, fn),
    removeEventListener: (type: string) => listeners.delete(type),
  };

  const parts = () => {
    const root = InfoTip({ name: 'Qué es Dinero', text: 'Explica' }) as Element;
    const [button, tip] = root.props.children as Element[];
    return { root, button, tip };
  };
  const isOpen = () => parts().tip.props.hidden === false;

  try {
    expect(isOpen()).toBe(false);
    (parts().root.props.onMouseEnter as () => void)();
    expect(isOpen()).toBe(true);
    (parts().root.props.onMouseLeave as () => void)();
    expect(isOpen()).toBe(false);

    (parts().button.props.onFocus as () => void)();
    expect(isOpen()).toBe(true);
    (parts().button.props.onBlur as () => void)();
    expect(isOpen()).toBe(false);

    (parts().button.props.onClick as () => void)();
    expect(isOpen()).toBe(true);
    (parts().button.props.onClick as () => void)();
    expect(isOpen()).toBe(false);

    // Escape closes it from anywhere on the page while it is open.
    (parts().button.props.onFocus as () => void)();
    parts();
    const cleanup = effect?.();
    listeners.get('keydown')?.({ key: 'Tab' });
    expect(isOpen()).toBe(true);
    listeners.get('keydown')?.({ key: 'Escape' });
    expect(isOpen()).toBe(false);
    if (typeof cleanup === 'function') cleanup();
    expect(listeners.size).toBe(0);
  } finally {
    doc.document = previous;
  }
});
