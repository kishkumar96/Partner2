/**
 * Number, money and time formatting at the boundaries where a wrong digit misleads (TD-002, P0).
 * Expected strings are worked out by hand.
 */
import {
  formatCount,
  formatCurrency,
  formatMillionsUsd,
  formatNumber,
  formatPercent,
  formatQuantity,
  formatUtcDateTime,
} from '../formatters';

describe('formatCurrency', () => {
  it.each([
    [0, '$0'],
    [999, '$999'],
    [1000, '$1K'],
    [1500, '$1.5K'],
    [12_345, '$12.3K'], // three significant figures: model estimates, not accounts
    [1_000_000, '$1M'],
    [2_500_000, '$2.5M'],
    [164_160, '$164K'],
    [306_230, '$306K'], // a review found "NZ$306.23K"
    [21_970_000, '$22M'],
    [11_780_000, '$11.8M'],
    [1_000_000_000, '$1B'],
    [7_569_220_132, '$7.57B'],
    // Whole units below 1,000: model estimates have no meaningful cents (a review found "NZ$600.66")
    [0.5, '<$1'],
    [12.345, '$12'],
    [600.66, '$601'],
  ])('%s is %s', (value, expected) => {
    expect(formatCurrency(value)).toBe(expected);
  });

  it('shows a missing or non-numeric amount as a dash, never $0 (TD-021A)', () => {
    for (const bad of [null, undefined, Number.NaN])
      expect(formatCurrency(bad as number)).toBe('—');
    expect(formatCurrency(0)).toBe('$0');
  });

  it('promotes to the next magnitude when rounding crosses the boundary (TD-019)', () => {
    expect(formatCurrency(999_999)).toBe('$1M');
    expect(formatCurrency(999_999_999)).toBe('$1B');
    expect(formatCurrency(999_500)).toBe('$1M'); // 999.5 rounds to 1,000 of a thousand at three figures
    expect(formatCurrency(999_499)).toBe('$999K'); // still 999, so it stays in thousands
    expect(formatCurrency(999_995_000)).toBe('$1B');
  });

  it('matches the table: $999, $1K, $12.3K, $1M, $1.25M, $1B', () => {
    expect(formatCurrency(999)).toBe('$999');
    expect(formatCurrency(1_000)).toBe('$1K');
    expect(formatCurrency(12_345)).toBe('$12.3K');
    expect(formatCurrency(999_999)).toBe('$1M');
    expect(formatCurrency(1_250_000)).toBe('$1.25M');
    expect(formatCurrency(999_999_999)).toBe('$1B');
  });

  it('never shows 1,000 of a unit when a bigger unit exists, for any value', () => {
    for (let n = 990_000; n < 1_010_000; n += 37) expect(formatCurrency(n)).not.toMatch(/1,000K/);
    for (let n = 990_000_000; n < 1_010_000_000; n += 37_001) {
      expect(formatCurrency(n)).not.toMatch(/1,000M/);
    }
  });

  it('is monotonic across the boundaries: a bigger amount never reads as a smaller one', () => {
    const scale: Record<string, number> = { '': 1, K: 1e3, M: 1e6, B: 1e9 };
    const asNumber = (text: string) => {
      const m = /^\$([\d,.]+)([KMB]?)$/.exec(text)!;
      return Number(m[1].replace(/,/g, '')) * scale[m[2]];
    };
    let previous = 0;
    for (const n of [
      0, 999, 1000, 99_999, 999_994, 999_995, 999_999, 1_000_000, 1_250_000, 999_999_999,
      1_000_000_000, 7_569_220_132,
    ]) {
      const shown = asNumber(formatCurrency(n));
      expect(shown).toBeGreaterThanOrEqual(previous - 1e-6);
      previous = shown;
    }
  });

  it('does not change the underlying value: formatting is for display only', () => {
    const amount = 999_999;
    formatCurrency(amount);
    expect(amount).toBe(999_999);
  });
});

describe('formatNumber', () => {
  it.each([
    [0, '0'],
    [999, '999'],
    [1000, '1K'],
    [1234, '1.23K'],
    [2_500_000, '2.5M'],
    [0.5, '0.5'],
    [41.256, '41.26'],
    [999_999, '1M'], // promoted after rounding, as for money (TD-019)
    [999_994, '999.99K'],
  ])('%s is %s', (value, expected) => {
    expect(formatNumber(value)).toBe(expected);
  });

  it('shows an unavailable value as a dash, never as 0 (TD-021A); a known 0 stays 0', () => {
    for (const bad of [null, undefined, Number.NaN, Infinity]) {
      expect(formatNumber(bad as number)).toBe('—');
    }
    expect(formatNumber(0)).toBe('0');
  });
});

describe('formatCount: people, buildings, facilities', () => {
  it.each([
    [0, '0'],
    [1, '1'],
    [463, '463'],
    [1234567, '1,234,567'],
    [2.4, '2'],
    [2.5, '3'],
  ])('%s is %s', (value, expected) => {
    expect(formatCount(value)).toBe(expected);
  });

  it('never rounds a real fraction down to "0": under one reads "<1"', () => {
    expect(formatCount(0.4)).toBe('<1');
    expect(formatCount(0.49)).toBe('<1');
    expect(formatCount(0.5)).toBe('1');
    expect(formatCount(0.0001)).toBe('<1');
  });

  it('shows a missing or non-finite count as a dash, and a known zero as 0 (TD-021C)', () => {
    for (const bad of [null, undefined, Number.NaN, Infinity])
      expect(formatCount(bad as number)).toBe('—');
    expect(formatCount(0)).toBe('0');
  });
});

describe('formatPercent', () => {
  it.each([
    [0, 1, '0.0%'],
    [12.34, 1, '12.3%'],
    [12.35, 1, '12.4%'],
    [100, 1, '100.0%'],
    [3, 0, '3%'],
    [0.5, 0, '1%'],
  ])('%s at %s digits is %s', (value, digits, expected) => {
    expect(formatPercent(value, digits)).toBe(expected);
  });

  it('never rounds a real non-zero share down to 0%: it reads "<0.1%" or "<1%"', () => {
    expect(formatPercent(0.04)).toBe('<0.1%');
    expect(formatPercent(0.05)).toBe('0.1%');
    expect(formatPercent(0.4, 0)).toBe('<1%');
    expect(formatPercent(0.0001, 2)).toBe('<0.01%');
  });

  it('marks a small negative share the same way, and a missing value as 0%', () => {
    expect(formatPercent(-0.04)).toBe('>-0.1%');
    for (const bad of [null, undefined, Number.NaN, Infinity])
      expect(formatPercent(bad as number)).toBe('0%');
  });
});

describe('formatQuantity: kilometres, areas', () => {
  it.each([
    [0, '0'],
    [0.04, '<0.1'],
    [0.05, '0.1'],
    [2.34, '2.3'],
    [9.94, '9.9'],
    [9.96, '10'],
    [10, '10'],
    [12.5, '13'],
    [1234.4, '1,234'],
    [-0.04, '>-0.1'],
  ])('%s is %s', (value, expected) => {
    expect(formatQuantity(value)).toBe(expected);
  });

  it('shows a missing value as a dash, and a known zero as 0 (TD-021C)', () => {
    for (const bad of [null, undefined, Number.NaN])
      expect(formatQuantity(bad as number)).toBe('—');
    expect(formatQuantity(0)).toBe('0');
  });
});

describe('formatMillionsUsd', () => {
  it.each([
    [14.2, '$14.2M'],
    [0.05, '$0.1M'],
    [0.049, '<$0.1M'],
    [0.001, '<$0.1M'],
    [1234.56, '$1234.6M'],
  ])('%s is %s', (value, expected) => {
    expect(formatMillionsUsd(value)).toBe(expected);
  });

  it('shows $0M for zero and negative amounts, and a dash for a missing one (TD-021C)', () => {
    for (const known of [0, -3]) expect(formatMillionsUsd(known)).toBe('$0M');
    for (const bad of [null, undefined, Number.NaN])
      expect(formatMillionsUsd(bad as number)).toBe('—');
  });
});

describe('formatUtcDateTime: a timestamp always in UTC with the zone stated', () => {
  it('formats an ISO time, a Date and an epoch the same way, to the minute', () => {
    expect(formatUtcDateTime('2026-11-18T18:00:00Z')).toBe('2026-11-18 18:00 UTC');
    expect(formatUtcDateTime(new Date('2026-11-18T18:00:59Z'))).toBe('2026-11-18 18:00 UTC');
    expect(formatUtcDateTime(Date.UTC(2026, 10, 18, 18, 0))).toBe('2026-11-18 18:00 UTC');
  });

  it('converts a time given with an offset to UTC, across the dateline day change', () => {
    // 08:00 on 19 Nov in Tonga (UTC+13) is 19:00 on 18 Nov UTC
    expect(formatUtcDateTime('2026-11-19T08:00:00+13:00')).toBe('2026-11-18 19:00 UTC');
    // 08:00 on 18 Nov in the Cook Islands (UTC-10) is 18:00 on 18 Nov UTC
    expect(formatUtcDateTime('2026-11-18T08:00:00-10:00')).toBe('2026-11-18 18:00 UTC');
  });

  it('reads a date alone as midnight UTC', () => {
    expect(formatUtcDateTime('2026-11-18')).toBe('2026-11-18 00:00 UTC');
  });

  it('gives an empty string, not "Invalid Date" or a guess, for nothing usable', () => {
    for (const bad of [null, undefined, '', 'not a date', new Date(Number.NaN)]) {
      expect(formatUtcDateTime(bad as string)).toBe('');
    }
  });
});
