/**
 * Sector classification and breakdown reconciliation for loss data (TD-021D).
 *
 * - A sector the model names "Unknown" is a supplied classification; a row with no sector at all is a
 *   different thing (the classification is missing). Both are kept, neither is redistributed to the known
 *   sectors, and the share of loss that has no recognised sector is disclosed.
 * - A breakdown that covers part of a total is not 100% of it. `reconcileBreakdown` says how much of the
 *   total the breakdown accounts for, and refuses to reconcile unless the two are comparable. It never
 *   invents a balancing row.
 */
import { readLoss } from '@/utils/lossValue';

/** The sector name the model writes for loss it could not place */
export const SUPPLIED_UNKNOWN_SECTOR = 'Unknown';
/** The key for a row that has no sector at all (the classification is missing) */
export const MISSING_SECTOR_KEY = '(no sector given)';

/** The sector as a key: its trimmed name, or the missing key. "Unknown" stays "Unknown". */
export function sectorKey(raw: unknown): string {
  const text = typeof raw === 'string' ? raw.trim() : '';
  return text === '' ? MISSING_SECTOR_KEY : text;
}

/** True for a loss with no recognised sector: supplied as Unknown, or no sector given */
export function isUnclassifiedSector(raw: unknown): boolean {
  const key = sectorKey(raw);
  return key === MISSING_SECTOR_KEY || key.toLowerCase() === SUPPLIED_UNKNOWN_SECTOR.toLowerCase();
}

export interface ClassifiedShare {
  /** Sum of the known losses of every row */
  total: number | null;
  /** Of that, the part with no recognised sector (Unknown or no sector given) */
  unclassified: number | null;
  /** unclassified / total, 0 to 1; null when the total is unknown or zero */
  share: number | null;
  /** Rows whose loss is unavailable: not counted in either figure */
  unavailableRows: number;
}

/** How much of the loss has no recognised sector. Known losses only; nothing is redistributed. */
export function classifiedShare(
  rows: ReadonlyArray<{ sector: unknown; loss: unknown }>
): ClassifiedShare {
  let total = 0;
  let unclassified = 0;
  let known = 0;
  let unavailableRows = 0;
  for (const row of rows) {
    const loss = readLoss(row.loss);
    if (loss.status !== 'known') {
      unavailableRows += 1;
      continue;
    }
    known += 1;
    total += loss.value;
    if (isUnclassifiedSector(row.sector)) unclassified += loss.value;
  }
  return {
    total: known > 0 ? total : null,
    unclassified: known > 0 ? unclassified : null,
    share: known > 0 && total > 0 ? unclassified / total : null,
    unavailableRows,
  };
}

export type ReconciliationStatus =
  /** The breakdown accounts for the total (within rounding) */
  | 'complete'
  /** The breakdown accounts for part of the total */
  | 'partial'
  /** The breakdown is larger than the total: they are not describing the same thing */
  | 'exceeds'
  /** The total is unavailable: nothing to reconcile against */
  | 'national_unavailable'
  /** No part of the breakdown is known */
  | 'no_parts'
  /** The caller says the two are not for the same event, scenario, currency, valuation basis and scope */
  | 'not_comparable';

export interface Reconciliation {
  status: ReconciliationStatus;
  total: number | null;
  breakdownTotal: number | null;
  /** total - breakdown, when the two are comparable and the breakdown does not exceed the total */
  unreconciled: number | null;
  /** breakdown / total (0 to 1), only when comparable */
  shareOfTotal: number | null;
}

/**
 * How much of `total` the `parts` account for. `comparable` must be true only when the caller knows the total
 * and the parts are for the same event, scenario, currency, valuation basis and aggregation scope. When it is
 * not, no difference or share is computed.
 */
export function reconcileBreakdown(args: {
  total: unknown;
  parts: unknown[];
  comparable: boolean;
}): Reconciliation {
  const totalRead = readLoss(args.total);
  const total = totalRead.status === 'known' ? totalRead.value : null;
  const known = args.parts.map(part => readLoss(part)).filter(part => part.status === 'known');
  const breakdownTotal = known.length
    ? known.reduce((sum, part) => sum + (part.status === 'known' ? part.value : 0), 0)
    : null;
  const none = { total, breakdownTotal, unreconciled: null, shareOfTotal: null };
  if (!args.comparable) return { status: 'not_comparable', ...none };
  if (total === null) return { status: 'national_unavailable', ...none };
  if (breakdownTotal === null) return { status: 'no_parts', ...none };
  const tolerance = Math.max(1, Math.abs(total) * 0.005);
  const difference = total - breakdownTotal;
  const shareOfTotal = total > 0 ? breakdownTotal / total : null;
  if (Math.abs(difference) <= tolerance) {
    return { status: 'complete', total, breakdownTotal, unreconciled: 0, shareOfTotal };
  }
  if (difference < 0) {
    return { status: 'exceeds', total, breakdownTotal, unreconciled: null, shareOfTotal };
  }
  return { status: 'partial', total, breakdownTotal, unreconciled: difference, shareOfTotal };
}
