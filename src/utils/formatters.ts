import { getHazardColor as getThemeHazardColor } from '@/theme/colors';
import {
  activeCurrency,
  moneyPrefix,
  toDisplayAmount,
  type DisplayCurrency,
} from '@/utils/displayCurrency';

interface Magnitude {
  at: number;
  suffix: string;
}

/**
 * A compact number ("12.35K", "1.25M"), promoted to the next magnitude when ROUNDING carries it across the
 * boundary: 999,999 is "1M", not "1,000K", and 999,999,999 is "1B" (TD-019). The unit is chosen from the value as
 * it will be shown (two decimals), not from the raw value. `tiers` run from the largest unit to the smallest;
 * null when the value is below the smallest. The caller's value is never changed: this is for display only, and a
 * detailed table or an export uses the full-precision number.
 */
function compactMagnitude(
  value: number,
  tiers: Magnitude[],
  significant: number | null = null
): string | null {
  let index = tiers.findIndex(tier => value >= tier.at);
  if (index === -1) return null;
  for (;;) {
    const scaled = value / tiers[index].at;
    const rounded = Number(
      significant === null ? scaled.toFixed(2) : scaled.toPrecision(significant)
    );
    if (rounded >= 1000 && index > 0) {
      index -= 1; // 1,000.00 of a unit is 1 of the next one up
      continue;
    }
    return `${rounded.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}${tiers[index].suffix}`;
  }
}

const CURRENCY_TIERS: Magnitude[] = [
  { at: 1e9, suffix: 'B' },
  { at: 1e6, suffix: 'M' },
  { at: 1e3, suffix: 'K' },
];
const NUMBER_TIERS: Magnitude[] = [
  { at: 1e6, suffix: 'M' },
  { at: 1e3, suffix: 'K' },
];

/** A US-dollar amount, shown in the active display currency (the country's own by default, TC08) */
export function formatCurrency(
  value: number | undefined | null,
  currency: DisplayCurrency = activeCurrency()
): string {
  // An unavailable amount is a dash, never "$0" (TD-021A); a known 0 still reads "$0"
  if (value == null || !Number.isFinite(value)) {
    return '—';
  }
  const prefix = moneyPrefix(currency, '$');
  const amount = toDisplayAmount(value, currency);
  // Three significant figures ("NZ$22M", "NZ$306K", "NZ$1.25M"): these are model estimates, and two decimals
  // ("NZ$306.23K") claimed a precision they do not have
  const compact = compactMagnitude(amount, CURRENCY_TIERS, 3);
  if (compact !== null) return `${prefix}${compact}`;
  // Whole units only: these are model estimates, and cents ("NZ$600.66") claim a precision they do not have.
  // Under one unit (but not zero) says so rather than rounding to 0 or up to 1
  if (amount > 0 && amount < 1) return `<${prefix}1`;
  return `${prefix}${Math.round(amount).toLocaleString('en-US')}`;
}

/**
 * A measure that may be unavailable: a dash, never a 0. A known 0 reads "0"; a missing, invalid or not-applicable
 * value reads "—" (TD-016). Use this wherever the value comes from exposure data.
 */
export function formatMeasure(value: number | undefined | null): string {
  return value == null || !Number.isFinite(value) ? '—' : formatNumber(value);
}

export function formatNumber(value: number | undefined | null): string {
  // An unavailable figure is a dash, never a 0 (TD-021A); a known 0 still reads "0"
  if (value == null || !Number.isFinite(value)) {
    return '—';
  }
  const compact = compactMagnitude(value, NUMBER_TIERS);
  if (compact !== null) return compact;
  // For whole numbers, don't show decimal places
  // For decimals, show up to 2 decimal places
  const isWholeNumber = Number.isInteger(value);
  return value.toLocaleString('en-US', {
    minimumFractionDigits: isWholeNumber ? 0 : 0,
    maximumFractionDigits: isWholeNumber ? 0 : 2,
  });
}

/**
 * A road length in km, the same way at every size: whole km with separators ("1,340", "580"), one decimal
 * under 10 km ("4.2") so a short length is not rounded away. formatNumber's "1.34K" beside "580.26" in one
 * column read as two different units.
 */
export function formatKm(value: number | undefined | null): string {
  if (value == null || !Number.isFinite(value)) return '—';
  return value.toLocaleString('en-US', {
    maximumFractionDigits: Math.abs(value) < 10 ? 1 : 0,
  });
}

/**
 * A percentage that never rounds a real, non-zero share down to "0%".
 * `digits` is the number of decimals shown; a share too small for them reads
 * as "<1%" (or "<0.1%"), because "0%" would claim nothing is there.
 */
export function formatPercent(value: number | undefined | null, digits = 1): string {
  if (value == null || !Number.isFinite(value)) return '0%';
  const factor = 10 ** digits;
  const rounded = Math.round(value * factor) / factor;
  if (value !== 0 && rounded === 0) {
    const floor = (1 / factor).toFixed(digits);
    return value > 0 ? `<${floor}%` : `>-${floor}%`;
  }
  return `${rounded.toFixed(digits)}%`;
}

/**
 * A count (people, buildings, facilities) rounded to a whole number, where a
 * fraction under one still reads "<1" rather than "0".
 */
export function formatCount(value: number | undefined | null): string {
  if (value == null || !Number.isFinite(value)) return '—'; // unavailable is a dash, never 0 (TD-021C)
  const rounded = Math.round(value);
  if (value > 0 && rounded === 0) return '<1';
  return rounded.toLocaleString('en-US');
}

/**
 * A measured quantity (km of road, area): one decimal below 10 so a short
 * length keeps its size, whole numbers above; "<0.1" for a trace.
 */
export function formatQuantity(value: number | undefined | null): string {
  if (value == null || !Number.isFinite(value)) return '—'; // unavailable is a dash, never 0 (TD-021C)
  const abs = Math.abs(value);
  if (abs >= 10) return Math.round(value).toLocaleString('en-US');
  const rounded = Math.round(value * 10) / 10;
  if (value !== 0 && rounded === 0) return value > 0 ? '<0.1' : '>-0.1';
  return rounded.toLocaleString('en-US', { maximumFractionDigits: 1 });
}

/**
 * Millions of US dollars, shown in the active display currency to one decimal, with "<$0.1M" for a real but
 * tiny amount. A local currency worth far less than the dollar reaches billions, shown as "VT 1.17B".
 */
export function formatMillionsUsd(
  valueInMillions: number | undefined | null,
  currency: DisplayCurrency = activeCurrency()
): string {
  if (valueInMillions == null || !Number.isFinite(valueInMillions)) return '—'; // unavailable (TD-021C)
  const prefix = moneyPrefix(currency, '$');
  if (valueInMillions <= 0) {
    return `${prefix}0M`;
  }
  const millions = toDisplayAmount(valueInMillions, currency);
  if (millions < 0.05) return `<${prefix}0.1M`;
  if (!currency.isUsd && millions >= 1000) return `${prefix}${(millions / 1000).toFixed(2)}B`;
  return `${prefix}${millions.toFixed(1)}M`;
}

/**
 * A timestamp in UTC with the zone stated ("2026-10-17 18:00 UTC"). Forecast
 * advisories are issued in UTC; a local time with no zone beside UTC times
 * leaves a duty officer unsure how old the data is.
 */
export function formatUtcDateTime(value: string | number | Date | null | undefined): string {
  if (value == null || value === '') return '';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return `${date.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
}

export function getSeverityColor(severity: string): string {
  const colors: Record<string, string> = {
    low: 'bg-green-500/20 text-green-300',
    medium: 'bg-yellow-500/20 text-yellow-300',
    high: 'bg-orange-500/20 text-orange-300',
    critical: 'bg-red-500/20 text-red-300',
  };
  return colors[severity] || 'bg-slate-800/70 text-slate-200';
}

export function getHazardColor(hazardId: string): string {
  return getThemeHazardColor(hazardId);
}
