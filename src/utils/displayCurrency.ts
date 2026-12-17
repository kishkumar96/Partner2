import { useMemo } from 'react';
import { getCountryByCode, type CountryCode } from '@/config/registry';
import { useDisplayPrefsStore, type CurrencyMode } from '@/stores/displayPrefsStore';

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

/** The currency in use now, for code outside React (formatters, PDF and export builders) */
export function activeCurrency(): DisplayCurrency {
  const { country, currencyMode, exchangeRate } = useDisplayPrefsStore.getState();
  const currency = currencyFor(country, currencyMode);
  return !currency.isUsd && exchangeRate ? { ...currency, ...exchangeRate } : currency;
}

/** The currency in use, re-rendering the caller when it changes */
export function useDisplayCurrency(): DisplayCurrency {
  const country = useDisplayPrefsStore(state => state.country);
  const mode = useDisplayPrefsStore(state => state.currencyMode);
  const exchangeRate = useDisplayPrefsStore(state => state.exchangeRate);
  return useMemo(() => {
    const currency = currencyFor(country, mode);
    return !currency.isUsd && exchangeRate ? { ...currency, ...exchangeRate } : currency;
  }, [country, mode, exchangeRate]);
}

/** A US-dollar amount in the given currency */
export function toDisplayAmount(usd: number, currency: DisplayCurrency = activeCurrency()): number {
  return usd * currency.perUsd;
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
  return currency.isUsd
    ? 'Values in USD.'
    : `Values in ${currency.code}, converted from US dollars: ${exchangeRateNote(currency)}.`;
}
