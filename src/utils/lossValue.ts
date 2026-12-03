/**
 * Loss and damage values that remember WHY a figure is unavailable (TD-021A).
 *
 * The REF exposure rules (exposureCoverage.ts, readMeasure) are not assumed to apply to loss data, so
 * this is its own reader, with the provisional semantics agreed by the project reviewer until the
 * loss-model authors confirm them (docs/LOSS_MODEL_AUTHOR_QUESTIONS.md):
 *
 *   0                       known zero loss          shown "$0"
 *   250000                  known modelled loss      shown "$250K"
 *   null / absent / column missing   unavailable (missing)        shown "—"
 *   "" (blank)              unavailable until the source contract is confirmed; never zero    shown "—"
 *   "abc", NaN, Infinity    invalid                  shown "—"
 *   negative                invalid unless the caller allows it (a methodology that permits it)
 *   "n/a" and the like      not applicable           shown "N/A"
 *
 * A numeric string ("250000") is a known value. Nothing here ever turns a missing or invalid value into 0.
 */

export type LossValue =
  | { status: 'known'; value: number }
  | { status: 'missing'; reason: string }
  | { status: 'invalid'; reason: string }
  | { status: 'not_applicable'; reason: string };

export const isKnown = (value: LossValue): value is { status: 'known'; value: number } =>
  value.status === 'known';

const NOT_APPLICABLE = new Set(['n/a', 'na', 'not applicable', 'not_applicable']);

export function readLoss(raw: unknown, options: { allowNegative?: boolean } = {}): LossValue {
  if (raw === null || raw === undefined) return { status: 'missing', reason: 'no value (null)' };
  let numeric: number;
  if (typeof raw === 'number') {
    numeric = raw;
  } else if (typeof raw === 'string') {
    const text = raw.trim();
    if (text === '') return { status: 'missing', reason: 'blank (not confirmed as zero)' };
    if (NOT_APPLICABLE.has(text.toLowerCase())) {
      return { status: 'not_applicable', reason: `marked "${text}"` };
    }
    numeric = Number(text);
    if (!Number.isFinite(numeric)) return { status: 'invalid', reason: `not a number ("${text}")` };
  } else {
    return { status: 'invalid', reason: `unexpected ${typeof raw}` };
  }
  if (Number.isNaN(numeric)) return { status: 'invalid', reason: 'not a number (NaN)' };
  if (!Number.isFinite(numeric)) return { status: 'invalid', reason: 'infinite' };
  if (numeric < 0 && !options.allowNegative) return { status: 'invalid', reason: 'negative' };
  return { status: 'known', value: numeric };
}

/** A column of a row: a column the row does not have is unavailable, which is not the same as null */
export function readLossColumn(
  row: Record<string, unknown> | null | undefined,
  column: string,
  options: { allowNegative?: boolean } = {}
): LossValue {
  if (!row || !(column in row)) return { status: 'missing', reason: `column ${column} absent` };
  return readLoss(row[column], options);
}

/** "—" for anything that is not a known value, "N/A" for not applicable, else the formatted number */
export function formatLoss(value: LossValue, format: (known: number) => string): string {
  if (value.status === 'known') return format(value.value);
  return value.status === 'not_applicable' ? 'N/A' : '—';
}

/** Why a value is unavailable, for a tooltip, note or export column; null when it is known */
export function lossReason(value: LossValue): string | null {
  return value.status === 'known' ? null : `${value.status}: ${value.reason}`;
}

export interface LossSum {
  /** The sum of the known values; null when none is known */
  total: number | null;
  known: number;
  unavailable: number;
  /** Every value was known: the total is complete */
  complete: boolean;
  reasons: string[];
}

/** A sum that says how many values it is made of; unavailable values are never counted as 0 */
export function sumLoss(values: LossValue[]): LossSum {
  let total = 0;
  let known = 0;
  const reasons: string[] = [];
  for (const value of values) {
    if (value.status === 'known') {
      total += value.value;
      known += 1;
    } else {
      reasons.push(`${value.status}: ${value.reason}`);
    }
  }
  return {
    total: known > 0 ? total : null,
    known,
    unavailable: values.length - known,
    complete: values.length > 0 && known === values.length,
    reasons,
  };
}

/**
 * numerator / denominator, for loss per person, loss per building, damage ratios:
 *   known / known positive   -> the ratio (a known zero numerator gives a known zero)
 *   known / missing          -> missing   (the denominator is unavailable)
 *   known / zero             -> invalid   (undefined: the denominator is zero)
 *   known / invalid          -> invalid
 *   missing numerator        -> missing
 * The caller is responsible for the two values describing the same area, inventory and scope.
 */
export function ratioLoss(numerator: LossValue, denominator: LossValue): LossValue {
  if (numerator.status !== 'known') return numerator;
  if (denominator.status === 'missing') {
    return { status: 'missing', reason: `denominator unavailable (${denominator.reason})` };
  }
  if (denominator.status === 'invalid' || denominator.status === 'not_applicable') {
    return {
      status: 'invalid',
      reason: `denominator ${denominator.status} (${denominator.reason})`,
    };
  }
  if (denominator.value === 0)
    return { status: 'invalid', reason: 'undefined: the denominator is zero' };
  return { status: 'known', value: numerator.value / denominator.value };
}
