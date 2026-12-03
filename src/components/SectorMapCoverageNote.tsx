'use client';

import { Info } from 'lucide-react';
import { formatCurrency, formatPercent } from '@/utils/formatters';
import { reconcileBreakdown } from '@/utils/sectorLoss';

/**
 * With a sector selected, the figures come from the by-area sector map. That file may not carry every
 * sector (the Vanuatu one has no Unknown, so it covers 7.8% of the national loss). This says how much of the
 * national loss the sector map accounts for, never presents it as the whole, and invents no sector or place
 * for the rest (TD-021D).
 */
export default function SectorMapCoverageNote({
  sectorEvents,
  nationalLoss,
  className = '',
}: {
  /** Events built from the by-area sector map */
  sectorEvents: ReadonlyArray<{ totalEconomicDamage?: number | null }>;
  /** The national loss, as the source reports it (null when unavailable) */
  nationalLoss: number | null;
  className?: string;
}) {
  if (sectorEvents.length === 0) return null;
  const reconciliation = reconcileBreakdown({
    total: nationalLoss,
    parts: sectorEvents.map(event => event.totalEconomicDamage),
    comparable: true,
  });
  if (reconciliation.status !== 'partial') return null;

  return (
    <div
      role="note"
      data-testid="sector-map-coverage-note"
      className={`flex gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-100 ${className}`}
    >
      <Info className="w-4 h-4 flex-shrink-0 mt-0.5" aria-hidden="true" />
      <div>
        <strong>The sector map is partial:</strong> it accounts for{' '}
        {formatPercent((reconciliation.shareOfTotal ?? 0) * 100)} of the national loss (
        {formatCurrency(reconciliation.breakdownTotal)} of {formatCurrency(reconciliation.total)}).
        The rest has no place in this sector view; it is not shown as a sector.
      </div>
    </div>
  );
}
