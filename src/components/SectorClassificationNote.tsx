'use client';

import { Info } from 'lucide-react';
import { classifiedShare } from '@/utils/sectorLoss';

/**
 * Says how much of the modelled loss has no recognised sector (the model's "Unknown", or no sector at
 * all). Nothing is redistributed to the known sectors: this only states the proportion (TD-021D). Shown
 * whenever any known loss is unclassified; worded as incomplete once it is half or more of the loss.
 */
/** At or above this share of unclassified loss a sector split says too little to chart (a review found 98%) */
export const SECTOR_SPLIT_HIDDEN_AT = 0.9;

/** Whether so little of the loss has a sector that a sector chart would mislead */
export function sectorSplitTooThin(
  rows: ReadonlyArray<{ sector: unknown; loss: unknown }>
): boolean {
  const { share } = classifiedShare(rows);
  return share !== null && share >= SECTOR_SPLIT_HIDDEN_AT;
}

export default function SectorClassificationNote({
  rows,
  className = '',
  chartHidden = false,
}: {
  rows: ReadonlyArray<{ sector: unknown; loss: unknown }>;
  className?: string;
  /** The sector chart beside this note is not drawn because the split is too thin */
  chartHidden?: boolean;
}) {
  const { share } = classifiedShare(rows);
  if (share === null || share <= 0) return null;

  const percent = share >= 0.995 ? '100' : (share * 100).toFixed(share < 0.1 ? 1 : 0);
  const incomplete = share >= 0.5;
  return (
    <div
      role="note"
      data-testid="sector-classification-note"
      className={`flex gap-2 rounded-md border px-3 py-2 text-xs ${
        incomplete
          ? 'border-amber-500/40 bg-amber-500/10 text-amber-100'
          : 'border-slate-600/50 bg-slate-800/40 text-slate-300'
      } ${className}`}
    >
      <Info className="w-4 h-4 flex-shrink-0 mt-0.5" aria-hidden="true" />
      <div>
        {incomplete ? (
          <>
            <strong>Sector classification is incomplete:</strong> {percent}% of modelled loss has no
            recognised sector (Unknown or none given), so the sector split describes only the rest.
          </>
        ) : (
          <>{percent}% of modelled loss has no recognised sector (Unknown or none given).</>
        )}{' '}
        {chartHidden
          ? 'So little has a sector that no sector chart is drawn; the tables list every row.'
          : 'It is shown as its own row, not shared out among the other sectors.'}
      </div>
    </div>
  );
}
