import { describe, expect, it } from 'bun:test';
import { isTipOpen, tipReducer, type TipState } from './info-tip-state';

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

  it('stays closed after Escape until the admin opens it again', () => {
    expect(isTipOpen(run(['focus', 'escape', 'leave']))).toBe(false);
    expect(isTipOpen(run(['focus', 'escape', 'toggle']))).toBe(true);
  });
});
