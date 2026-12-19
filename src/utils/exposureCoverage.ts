/**
 * Sums that say what they left out (TD-016). A total of 300, 200 and an unavailable value is "500 across 2 of 3
 * areas (1 unavailable)", never an unqualified 500: an unavailable value is not a zero that can be added.
 * See docs/EXPOSURE_DATA_SEMANTICS.md.
 */
export interface Coverage {
  /** The sum of the known values; 0 when none is known (check `assessed`, not the total, before trusting it) */
  total: number;
  /** How many values were known (a known zero counts) */
  assessed: number;
  /** How many were unavailable */
  unavailable: number;
  /** How many values there were */
  count: number;
  /** True when every value was known, so `total` is the whole answer */
  complete: boolean;
}

export function sumMeasures(values: ReadonlyArray<number | null | undefined>): Coverage {
  let total = 0;
  let assessed = 0;
  for (const value of values) {
    if (typeof value === 'number' && Number.isFinite(value)) {
      total += value;
      assessed += 1;
    }
  }
  const count = values.length;
  return { total, assessed, unavailable: count - assessed, count, complete: assessed === count };
}

/**
 * The sentence that qualifies a partial sum, or null when the sum is complete (nothing to qualify).
 * `noun` is what the values are for, in the singular ("area").
 */
export function describeCoverage(coverage: Coverage, noun = 'area'): string | null {
  if (coverage.complete) return null;
  const plural = (n: number) => `${n} ${noun}${n === 1 ? '' : 's'}`;
  if (coverage.assessed === 0) return `Unavailable for all ${plural(coverage.count)}`;
  return `Across ${coverage.assessed} of ${plural(coverage.count)}; ${coverage.unavailable} unavailable`;
}
