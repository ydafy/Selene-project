import { useSyncExternalStore } from 'react';

/** Relative times ("hace 3 horas") move on every 30 s, with the counts. */
const TICK_MS = 30_000;

let now = Date.now();
let timer: ReturnType<typeof setInterval> | undefined;
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!timer) {
    now = Date.now();
    timer = setInterval(() => {
      now = Date.now();
      listeners.forEach((notify) => notify());
    }, TICK_MS);
  }
  return () => {
    listeners.delete(listener);
    if (!listeners.size) {
      clearInterval(timer);
      timer = undefined;
    }
  };
}

const read = () => now;

/** The current time in ms, one shared clock for the whole home screen. */
export const useNow = () => useSyncExternalStore(subscribe, read, read);
