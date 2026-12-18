import { create } from 'zustand';
import { validateExchangeRate, type ExchangeRateSelection } from '@/utils/exchangeRates';
import type { CountryCode } from '@/config/registry';

/** Money in the country's own currency, or in the US dollars the figures are stored in */
export type CurrencyMode = 'local' | 'usd';
/** Times in the country's civil time, or in the UTC the advisories are issued in */
export type TimeZoneMode = 'utc' | 'local';
/** Money in the prices of the year the figures were made, or adjusted to the latest year of the price index */
export type PriceMode = 'original' | 'latest';

interface DisplayPrefsState {
  /** The country page being shown; null outside one (tests, the landing page): US dollars and UTC */
  country: CountryCode | null;
  exchangeRate: ExchangeRateSelection | null;
  setExchangeRate: (rate: ExchangeRateSelection | null) => void;
  currencyMode: CurrencyMode;
  timeZoneMode: TimeZoneMode;
  /** Entering a country page starts in its own currency and time (TC08) */
  setCountry: (country: CountryCode | null) => void;
  setCurrencyMode: (mode: CurrencyMode) => void;
  setTimeZoneMode: (mode: TimeZoneMode) => void;
  priceMode: PriceMode;
  /** The year whose prices the figures on screen are in (a past event's year); null when unknown (TC09) */
  priceYear: number | null;
  setPriceMode: (mode: PriceMode) => void;
  setPriceYear: (year: number | null) => void;
  /** On-screen language, e.g. "en" or "fr" (TC11); kept when moving between countries that offer it */
  language: string;
  setLanguage: (language: string) => void;
}

/**
 * How money and times are shown. A store, not props, because formatters deep in utils (PDF text, map
 * popups, chart labels) read it as well as components; components subscribe so a switch re-renders them.
 */
export const useDisplayPrefsStore = create<DisplayPrefsState>(set => ({
  country: null,
  exchangeRate: null,
  setExchangeRate: exchangeRate => {
    if (exchangeRate && !validateExchangeRate(exchangeRate))
      throw new Error('Invalid exchange rate');
    set({ exchangeRate });
  },
  currencyMode: 'local',
  timeZoneMode: 'local',
  setCountry: country =>
    set(state =>
      state.country === country
        ? state
        : {
            country,
            currencyMode: 'local',
            timeZoneMode: 'local',
            exchangeRate: null,
            priceMode: 'original',
            priceYear: null,
          }
    ),
  setCurrencyMode: currencyMode => set({ currencyMode }),
  setTimeZoneMode: timeZoneMode => set({ timeZoneMode }),
  priceMode: 'original',
  priceYear: null,
  setPriceMode: priceMode => set({ priceMode }),
  setPriceYear: priceYear => set({ priceYear }),
  language: 'en',
  setLanguage: language => set({ language }),
}));
