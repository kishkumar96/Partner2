/**
 * The shared clock behind every age-dependent display (TD-015).
 */
import { act, renderHook } from '@testing-library/react';
import { CLOCK_TICK_MS, useNow } from '../useNow';

const START = Date.parse('2026-11-18T18:00:00Z');

describe('useNow', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(START);
  });
  afterEach(() => jest.useRealTimers());

  it('ticks every minute with the real time, not a running count', () => {
    expect(CLOCK_TICK_MS).toBe(60_000);
    const { result } = renderHook(() => useNow());
    expect(result.current).toBe(START);
    act(() => {
      // the machine slept for three hours: the clock jumps, and the next tick reads the real time
      jest.setSystemTime(START + 3 * 3_600_000 - CLOCK_TICK_MS);
      jest.advanceTimersByTime(CLOCK_TICK_MS);
    });
    expect(result.current).toBe(START + 3 * 3_600_000); // one tick, the true time, not START + 60 s
  });

  it('does not change between ticks', () => {
    const { result } = renderHook(() => useNow());
    const first = result.current;
    act(() => {
      jest.advanceTimersByTime(30_000); // half a tick
    });
    expect(result.current).toBe(first);
  });

  it('refreshes at once when the tab becomes visible, and not when it is hidden', () => {
    const { result } = renderHook(() => useNow());
    const visibility = jest.spyOn(document, 'visibilityState', 'get');
    act(() => {
      jest.setSystemTime(START + 5 * 3_600_000);
      visibility.mockReturnValue('hidden');
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(result.current).toBe(START);
    act(() => {
      visibility.mockReturnValue('visible');
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(result.current).toBe(START + 5 * 3_600_000);
    visibility.mockRestore();
  });

  it.each(['focus', 'pageshow'])('refreshes at once on window %s', eventName => {
    const { result } = renderHook(() => useNow());
    act(() => {
      jest.setSystemTime(START + 2 * 3_600_000);
      window.dispatchEvent(new Event(eventName));
    });
    expect(result.current).toBe(START + 2 * 3_600_000);
  });

  it('runs one interval however many components use it, and removes it and its listeners when none do', () => {
    const add = jest.spyOn(window, 'addEventListener');
    const remove = jest.spyOn(window, 'removeEventListener');
    const hooks = [
      renderHook(() => useNow()),
      renderHook(() => useNow()),
      renderHook(() => useNow()),
    ];
    expect(jest.getTimerCount()).toBe(1);
    expect(add.mock.calls.filter(([name]) => name === 'focus')).toHaveLength(1);

    hooks[0].unmount();
    hooks[1].unmount();
    expect(jest.getTimerCount()).toBe(1); // still one subscriber
    hooks[2].unmount();
    expect(jest.getTimerCount()).toBe(0);
    expect(remove.mock.calls.filter(([name]) => name === 'focus')).toHaveLength(1);
    add.mockRestore();
    remove.mockRestore();
  });

  it('corrects a late subscriber at once instead of leaving it up to a minute behind', () => {
    const first = renderHook(() => useNow());
    act(() => {
      jest.setSystemTime(START + 40_000); // between ticks
    });
    expect(first.result.current).toBe(START);
    const late = renderHook(() => useNow());
    expect(late.result.current).toBe(START + 40_000);
    expect(first.result.current).toBe(START + 40_000); // and everyone else moves with it
  });

  it('starts again after everything unmounted', () => {
    renderHook(() => useNow()).unmount();
    jest.setSystemTime(START + 10 * 60_000);
    const again = renderHook(() => useNow());
    expect(again.result.current).toBe(START + 10 * 60_000);
    expect(jest.getTimerCount()).toBe(1);
  });
});
