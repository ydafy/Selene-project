import { describe, expect, it } from 'bun:test';
import {
  createOpenTipRegistry,
  isTipOpen,
  tipReducer,
  type TipState,
} from './info-tip-state';

const run = (events: Parameters<typeof tipReducer>[1][]) =>
  events.reduce<TipState>(tipReducer, 'closed');

describe('info tip state', () => {
  it('opens on hover and closes when the pointer leaves', () => {
    expect(isTipOpen(run(['enter']))).toBe(true);
    expect(isTipOpen(run(['enter', 'leave']))).toBe(false);
  });

  it('opens on keyboard focus and closes on blur', () => {
    expect(isTipOpen(run(['focus']))).toBe(true);
    expect(isTipOpen(run(['focus', 'blur']))).toBe(false);
  });

  it('opens with a tap or click and closes with the next one', () => {
    expect(isTipOpen(run(['toggle']))).toBe(true);
    expect(isTipOpen(run(['toggle', 'toggle']))).toBe(false);
    // A tap focuses the button first, then clicks it.
    expect(isTipOpen(run(['focus', 'toggle']))).toBe(true);
    expect(isTipOpen(run(['focus', 'toggle', 'toggle']))).toBe(false);
    // A mouse click on a hovered button keeps it open until the next click.
    expect(isTipOpen(run(['enter', 'focus', 'toggle', 'leave']))).toBe(true);
    expect(isTipOpen(run(['enter', 'focus', 'toggle', 'toggle']))).toBe(false);
  });

  it('closes on Escape however it opened, and a click-opened tip on blur', () => {
    for (const opener of ['enter', 'focus', 'toggle'] as const)
      expect(isTipOpen(run([opener, 'escape']))).toBe(false);
    expect(isTipOpen(run(['toggle', 'blur']))).toBe(false);
  });

  it('closes on a pointer-down outside it however it opened', () => {
    // Safari and Firefox on macOS do not focus a clicked button, so no blur
    // ever closes a click-opened tip; the outside press does.
    for (const opener of ['enter', 'focus', 'toggle'] as const)
      expect(isTipOpen(run([opener, 'outside']))).toBe(false);
    expect(isTipOpen(run(['enter', 'focus', 'toggle', 'outside']))).toBe(false);
    expect(isTipOpen(run(['toggle', 'outside', 'toggle']))).toBe(true);
  });

  it('closes when another tip opens, so only one is open at a time', () => {
    for (const opener of ['enter', 'focus', 'toggle'] as const)
      expect(isTipOpen(run([opener, 'superseded']))).toBe(false);
    expect(isTipOpen(run(['toggle', 'superseded', 'toggle']))).toBe(true);
  });

  it('stays closed after Escape until the admin opens it again', () => {
    expect(isTipOpen(run(['focus', 'escape', 'leave']))).toBe(false);
    expect(isTipOpen(run(['focus', 'escape', 'toggle']))).toBe(true);
  });
});

describe('open tip registry', () => {
  it('closes the open tip when another one opens', () => {
    const registry = createOpenTipRegistry();
    const closed: string[] = [];
    registry.opened('a', () => closed.push('a'));
    registry.opened('b', () => closed.push('b'));
    expect(closed).toEqual(['a']);
    registry.opened('c', () => closed.push('c'));
    expect(closed).toEqual(['a', 'b']);
  });

  it('does not close a tip that opens again, nor the open one when a stale tip closes', () => {
    const registry = createOpenTipRegistry();
    const closed: string[] = [];
    registry.opened('a', () => closed.push('a'));
    registry.opened('a', () => closed.push('a'));
    expect(closed).toEqual([]);
    registry.opened('b', () => closed.push('b'));
    // "a" was closed by "b"; its own close must not forget "b".
    registry.closed('a');
    registry.opened('c', () => closed.push('c'));
    expect(closed).toEqual(['a', 'b']);
    registry.closed('c');
    registry.opened('d', () => closed.push('d'));
    expect(closed).toEqual(['a', 'b']);
  });
});
