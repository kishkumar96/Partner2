import { act, renderHook } from '@testing-library/react';
import type { Popup } from 'maplibre-gl';
import { useCurrencyPopup } from '@/utils/useCurrencyPopup';
import { useDisplayPrefsStore } from '@/stores/displayPrefsStore';

afterEach(() => useDisplayPrefsStore.getState().setCountry(null));

it('closes stale map amounts when the currency changes and cleans up on unmount', () => {
  useDisplayPrefsStore.getState().setCountry('VU');
  const { result, unmount } = renderHook(() => useCurrencyPopup());
  const remove = jest.fn();
  result.current.current = { remove } as unknown as Popup;
  act(() => useDisplayPrefsStore.getState().setCurrencyMode('usd'));
  expect(remove).toHaveBeenCalledTimes(1);
  expect(result.current.current).toBeNull();
  const removeNext = jest.fn();
  result.current.current = { remove: removeNext } as unknown as Popup;
  unmount();
  expect(removeNext).toHaveBeenCalledTimes(1);
});
