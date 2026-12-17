import { useEffect, useRef } from 'react';
import type { Popup } from 'maplibre-gl';
import { useDisplayCurrency } from '@/utils/displayCurrency';

/** Close an open popup when its displayed unit changes, so stale amounts cannot remain on the map. */
export function useCurrencyPopup() {
  const popup = useRef<Popup | null>(null);
  const currency = useDisplayCurrency();
  useEffect(() => {
    popup.current?.remove();
    popup.current = null;
    return () => {
      popup.current?.remove();
      popup.current = null;
    };
  }, [currency]);
  return popup;
}
