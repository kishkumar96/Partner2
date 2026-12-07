'use client';

import { Info } from 'lucide-react';
import { formatCurrency } from '@/utils/formatters';
import { summariseUnmappedFeatures } from '@/utils/realDataLoader';

/**
 * Records in the area file that have no geometry cannot be drawn, and are not added to the area totals
 * (one may be a national total row, which would double-count). They are not dropped silently: this says how
 * many there are, which are named, and the loss they carry (TD-021C, shown in TD-021E).
 */
export default function UnmappedRecordsNote({
  regionalImpacts,
  className = '',
}: {
  regionalImpacts: GeoJSON.FeatureCollection | null | undefined;
  className?: string;
}) {
  const unmapped = summariseUnmappedFeatures(regionalImpacts);
  if (unmapped.count === 0) return null;

  const plural = unmapped.count === 1 ? 'record' : 'records';
  const named = unmapped.named.length > 0 ? ` (${unmapped.named.join(', ')})` : '';
  const unnamed = unmapped.unnamed > 0 ? `${unmapped.unnamed} with no area name` : '';
  return (
    <div
      role="note"
      data-testid="unmapped-records-note"
      className={`flex gap-2 rounded-md border border-slate-600/50 bg-slate-800/40 px-3 py-2 text-xs text-slate-300 ${className}`}
    >
      <Info className="w-4 h-4 flex-shrink-0 mt-0.5" aria-hidden="true" />
      <div>
        {unmapped.count} {plural} in the area data could not be mapped (no geometry){named}
        {unnamed && (unmapped.named.length > 0 ? `; ${unnamed}` : `: ${unnamed}`)}. They are not in
        the area totals. Loss they carry:{' '}
        {unmapped.knownLoss === null ? 'unavailable' : formatCurrency(unmapped.knownLoss)}.
      </div>
    </div>
  );
}
