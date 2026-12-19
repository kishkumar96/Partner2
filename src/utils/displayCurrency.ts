import { useMemo } from 'react';
import { getCountryByCode, type CountryCode } from '@/config/registry';
import {
  useDisplayPrefsStore,
  type CurrencyMode,
  type PriceMode,
} from '@/stores/displayPrefsStore';

/**
 * The currency money is shown in. Every figure in the data is in US dollars; a country page shows it in the
 * country's own currency by default (TC08), converted at the fixed rate in config/countries/<slug>.json, and
 * names that rate and its date wherever the figures are read away from the app (PDF, exports).
 */
export interface DisplayCurrency {
  /** ISO 4217, e.g. "VUV"; also the unit in column headings */
  code: string;
  name: string;
  symbol: string;
  /** Units of this currency for one US dollar; 1 for US dollars */
  perUsd: number;
  /** null for US dollars, which need no rate */
  rateDate: string | null;
  rateSource: string | null;
  isUsd: boolean;
  /**
   * Inflation adjustment (TC09): amounts are multiplied by this after conversion. 1, or absent, means the
   * prices of the year the figures were made.
   */
  priceFactor?: number;
  /** The year whose prices the amounts are in, when known */
  priceYear?: number | null;
  /** Set when adjusted: the year the figures were made in, and the index used */
  adjustedFrom?: { year: number; index: string; source: string } | null;
}

export const US_DOLLARS: DisplayCurrency = {
  code: 'USD',
  name: 'US dollar',
  symbol: '$',
  perUsd: 1,
  rateDate: null,
  rateSource: null,
  isUsd: true,
};

/** The country's own currency, from config */
export function localCurrencyOf(country: CountryCode | string | null | undefined): DisplayCurrency {
  const currency = getCountryByCode(country)?.currency;
  if (!currency) return US_DOLLARS;
  return {
    code: currency.code,
    name: currency.name,
    symbol: currency.symbol,
    perUsd: currency.perUsd,
    rateDate: currency.rateDate,
    rateSource: currency.rateSource,
    isUsd: (currency.code as string) === 'USD',
  };
}

export function currencyFor(
  country: CountryCode | string | null | undefined,
  mode: CurrencyMode
): DisplayCurrency {
  return mode === 'usd' ? US_DOLLARS : localCurrencyOf(country);
}

/** A country's price index from config, as year -> index; null when it has none (TC09) */
export function priceIndexOf(
  country: CountryCode | string | null | undefined
): { name: string; source: string; values: Map<number, number>; latestYear: number } | null {
  const index = (getCountryByCode(country) as { priceIndex?: Record<string, unknown> } | null)
    ?.priceIndex as { name: string; source: string; values: Record<string, number> } | undefined;
  if (!index) return null;
  const values = new Map(
    Object.entries(index.values).map(([year, value]) => [Number(year), value] as const)
  );
  return { name: index.name, source: index.source, values, latestYear: Math.max(...values.keys()) };
}

/**
 * Whether a country's figures from `year` can be shown in the latest year's prices: it needs an index with
 * both years, and an earlier year. Only the country's own currency is adjusted, with its own index; US
 * dollars stay as made.
 */
export function canAdjustPrices(
  country: CountryCode | string | null | undefined,
  year: number | null | undefined
): boolean {
  const index = priceIndexOf(country);
  return !!index && !!year && year < index.latestYear && index.values.has(year);
}

/** The currency with the prices of the chosen year applied (TC09) */
function withPrices(
  currency: DisplayCurrency,
  country: CountryCode | null,
  priceMode: PriceMode,
  priceYear: number | null
): DisplayCurrency {
  if (currency.isUsd || priceMode !== 'latest' || !canAdjustPrices(country, priceYear)) {
    // Unchanged when there is no year to state, so outside a country page this is US_DOLLARS itself
    return priceYear === null ? currency : { ...currency, priceFactor: 1, priceYear };
  }
  const index = priceIndexOf(country)!;
  return {
    ...currency,
    priceFactor: index.values.get(index.latestYear)! / index.values.get(priceYear!)!,
    priceYear: index.latestYear,
    adjustedFrom: { year: priceYear!, index: index.name, source: index.source },
  };
}

function displayCurrencyOf(state: {
  country: CountryCode | null;
  currencyMode: CurrencyMode;
  exchangeRate: Partial<DisplayCurrency> | null;
  priceMode: PriceMode;
  priceYear: number | null;
}): DisplayCurrency {
  const base = currencyFor(state.country, state.currencyMode);
  const rated = !base.isUsd && state.exchangeRate ? { ...base, ...state.exchangeRate } : base;
  return withPrices(rated, state.country, state.priceMode, state.priceYear);
}

/** The currency in use now, for code outside React (formatters, PDF and export builders) */
export function activeCurrency(): DisplayCurrency {
  return displayCurrencyOf(useDisplayPrefsStore.getState());
}

/** The currency in use, re-rendering the caller when it changes */
export function useDisplayCurrency(): DisplayCurrency {
  const country = useDisplayPrefsStore(state => state.country);
  const currencyMode = useDisplayPrefsStore(state => state.currencyMode);
  const exchangeRate = useDisplayPrefsStore(state => state.exchangeRate);
  const priceMode = useDisplayPrefsStore(state => state.priceMode);
  const priceYear = useDisplayPrefsStore(state => state.priceYear);
  return useMemo(
    () => displayCurrencyOf({ country, currencyMode, exchangeRate, priceMode, priceYear }),
    [country, currencyMode, exchangeRate, priceMode, priceYear]
  );
}

/** A US-dollar amount in the given currency, at its prices (TC09) */
export function toDisplayAmount(usd: number, currency: DisplayCurrency = activeCurrency()): number {
  return usd * currency.perUsd * (currency.priceFactor ?? 1);
}

/** "2025 prices" or "2023 prices"; empty when the year is not known */
export function pricesLabel(currency: DisplayCurrency): string {
  return currency.priceYear ? `${currency.priceYear} prices` : '';
}

/**
 * What goes before an amount. US dollars keep the caller's own prefix ("$" or "US$", as each view always
 * wrote them); a letter symbol takes a space ("VT 1.2M"), a dollar-style one does not ("WS$1.2M").
 */
export function moneyPrefix(currency: DisplayCurrency, usdPrefix = '$'): string {
  if (currency.isUsd) return usdPrefix;
  return /[A-Za-z]$/.test(currency.symbol) ? `${currency.symbol} ` : currency.symbol;
}

/** "10 Aug 2026" from "2026-08-10", without the time zone moving the day */
function readableDate(isoDate: string): string {
  const [year, month, day] = isoDate.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day)).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

/**
 * The rate, its date and source, for a note beside converted figures: "VUV at 116.87 per US$
 * (Reserve Bank of Vanuatu, 10 Aug 2026)". Empty for US dollars, which are not converted.
 */
export function exchangeRateNote(currency: DisplayCurrency = activeCurrency()): string {
  if (currency.isUsd || !currency.rateDate) return '';
  const source = currency.rateSource ? `${currency.rateSource}, ` : '';
  return `${currency.code} at ${currency.perUsd.toLocaleString('en-US', { maximumFractionDigits: 4 })} per US$ (${source}${readableDate(currency.rateDate)})`;
}

/** "Values in VUV, converted from US$: VUV at 116.87 per US$ (…)" or "Values in USD" */
export function currencyStatement(currency: DisplayCurrency = activeCurrency()): string {
  const base = currency.isUsd
    ? 'Values in USD.'
    : `Values in ${currency.code}, converted from US dollars: ${exchangeRateNote(currency)}.`;
  return `${base}${priceStatement(currency) ? ` ${priceStatement(currency)}` : ''}`;
}

/**
 * Which year's prices the values are in (TC09), e.g. "In 2025 prices, adjusted from 2023 …". Empty when the
 * year is not known.
 */
export function priceStatement(currency: DisplayCurrency = activeCurrency()): string {
  // The data does not state the year its values are priced in; the event's year is taken for it
  if (currency.adjustedFrom) {
    return `In ${currency.priceYear} prices, adjusted from ${currency.adjustedFrom.year} (the event's year, taken as the price year of the data) with the ${currency.adjustedFrom.index.replace(/^Consumer/, 'consumer')} (${currency.adjustedFrom.source}).`;
  }
  return currency.priceYear
    ? `In ${currency.priceYear} prices: the event's year, taken as the price year of the data, which does not state one.`
    : '';
}
