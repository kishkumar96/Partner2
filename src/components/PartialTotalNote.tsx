'use client';

import { Info } from 'lucide-react';
import { sumLoss, readLoss } from '@/utils/lossValue';

/**
 * A table's total adds the rows that have a known figure. When some rows have none, the total is partial,
 * and this says so: "3 of 5 rows have a loss figure". An unavailable row is never counted as zero (TD-021C).
 */
export default function PartialTotalNote({
  values,
  noun = 'rows',
  className = '',
}: {
  values: ReadonlyArray<unknown>;
  noun?: string;
  className?: string;
}) {
  const sum = sumLoss(values.map(value => readLoss(value)));
  if (values.length === 0 || sum.unavailable === 0) return null;
  return (
    <div
      role="note"
      data-testid="partial-total-note"
      className={`flex gap-2 rounded-md border border-slate-600/50 bg-slate-800/40 px-3 py-2 text-xs text-slate-300 ${className}`}
    >
      <Info className="w-4 h-4 flex-shrink-0 mt-0.5" aria-hidden="true" />
      <div>
        {sum.known === 0
          ? `None of the ${values.length} ${noun} has a loss figure, so there is no total.`
          : `Partial total: ${sum.known} of ${values.length} ${noun} have a loss figure. The total adds those only; the others are not counted as zero.`}
      </div>
    </div>
  );
}
