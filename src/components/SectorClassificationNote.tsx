'use client';

import { Info } from 'lucide-react';
import { classifiedShare } from '@/utils/sectorLoss';

/**
 * Says how much of the modelled loss has no recognised sector (the model's "Unknown", or no sector at
 * all). Nothing is redistributed to the known sectors: this only states the proportion (TD-021D). Shown
 * whenever any known loss is unclassified; worded as incomplete once it is half or more of the loss.
 */
export default function SectorClassificationNote({
  rows,
  className = '',
}: {
  rows: ReadonlyArray<{ sector: unknown; loss: unknown }>;
  className?: string;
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
        It is shown as its own row, not shared out among the other sectors.
      </div>
    </div>
  );
}
