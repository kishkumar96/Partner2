import { useSyncExternalStore } from 'react';

/**
 * One shared clock for everything on screen that depends on how old an advisory is.
 *
 * Advisory age used to be read once, when a component rendered or a memo's inputs changed, and nothing made it
 * tick. A dashboard left open on an operations screen therefore kept showing priorities as current long after
 * the 24 h limit (TD-015). Now every such display reads this clock, which
 *
 *   - exists once per page, however many components use it (one interval, not one per component);
 *   - re-reads the real time on each tick (`Date.now()`), it does not add up a counter, so a throttled or
 *     suspended tab catches up correctly;
 *   - ticks every minute while anything is subscribed, and stops (timer and listeners removed) when nothing is;
 *   - refreshes at once when the tab becomes visible again, the window regains focus, or the page is restored
 *     from the back/forward cache, because background tabs run timers late.
 *
 * A status can therefore lag a threshold crossing by up to about a minute in an active tab, and by no more than
 * the time it takes the tab to be looked at again otherwise. Exports must not use this value: they read
 * `Date.now()` at the moment of export.
 */
export const CLOCK_TICK_MS = 60_000;

let current = Date.now();
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | null = null;

function refresh() {
  const next = Date.now();
  if (next === current) return;
  current = next;
  listeners.forEach(listener => listener());
}

function onVisibilityChange() {
  if (document.visibilityState === 'visible') refresh();
}

function start() {
  timer = setInterval(refresh, CLOCK_TICK_MS);
  window.addEventListener('focus', refresh);
  window.addEventListener('pageshow', refresh);
  document.addEventListener('visibilitychange', onVisibilityChange);
  // Whatever read the clock before anything subscribed may have read an old value
  refresh();
}

function stop() {
  if (timer !== null) clearInterval(timer);
  timer = null;
  window.removeEventListener('focus', refresh);
  window.removeEventListener('pageshow', refresh);
  document.removeEventListener('visibilitychange', onVisibilityChange);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  // The first subscriber starts the clock; a later one corrects a value that is up to a tick old
  if (listeners.size === 1) start();
  else refresh();
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) stop();
  };
}

const snapshot = () => current;

/** The current time in ms, as of the last tick (at most about a minute old while the page is visible). */
export function useNow(): number {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}
