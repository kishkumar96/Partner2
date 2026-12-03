'use client';

import { Download, Info } from 'lucide-react';
import { describeHazardScenario, HazardScenarioSelection } from '@/data/realThreddsLayers';
import type { HazardScenarioBreakdownRow } from '@/utils/realDataLoader';
import { formatCurrency, formatNumber, formatPercent } from '@/utils/formatters';
import { scenarioTotalsOf } from '@/utils/lossFigures';
import { reconcileBreakdown } from '@/utils/sectorLoss';

const SECTOR_PREFIXES: Record<string, string> = {
  Build: 'Buildings',
  Infra: 'Infrastructure',
};

/** "Build-Residential" -> "Buildings · Residential"; other names unchanged. */
export function formatScenarioSectorName(name: string): string {
  if (!name) return 'Unspecified';
  const [prefix, ...rest] = name.split('-');
  const group = SECTOR_PREFIXES[prefix];
  return group && rest.length > 0 ? `${group} · ${rest.join('-')}` : name;
}

function sharePercent(value: number | null, total: number | null): string {
  return value !== null && total !== null && total > 0 ? formatPercent((value / total) * 100) : '—';
}

const th = 'px-4 py-2 text-xs font-medium text-slate-400 uppercase tracking-wider';
const td = 'px-4 py-3 text-sm';

interface ScenarioBreakdownTableProps {
  dimension: 'sector' | 'asset_type';
  rows: HazardScenarioBreakdownRow[];
  scenario: HazardScenarioSelection;
  /**
   * The scenario's own total loss (from the same scenario row these breakdown rows belong to). The shares
   * are of this total when it is known; the table says how much of it the rows account for (TD-021D).
   */
  scenarioTotalLoss?: unknown;
  onExport: (rows: Record<string, unknown>[], filename: string, headers: string[]) => void;
}

/**
 * National loss for the selected hazard scenario, by sector or asset type
 * (RiskScenarioBreakdown rows). Losses here are inundation losses, so there
 * is no wind/total split like the baseline event tables have.
 */
export default function ScenarioBreakdownTable({
  dimension,
  rows,
  scenario,
  scenarioTotalLoss,
  onExport,
}: ScenarioBreakdownTableProps) {
  const isSector = dimension === 'sector';
  // Same scenario row, so the same event, scenario and scope; the rows are never made to add to 100%
  const reconciliation = reconcileBreakdown({
    total: scenarioTotalLoss,
    parts: rows.map(row => row.totalLoss),
    comparable: true,
  });
  const listedTotal = reconciliation.breakdownTotal;
  // Shares are of the scenario total when it is known and the rows do not exceed it; else of the listed rows
  const shareBase =
    reconciliation.status === 'partial' || reconciliation.status === 'complete'
      ? reconciliation.total
      : listedTotal;
  const sharesAreOfScenario = shareBase !== null && shareBase === reconciliation.total;
  const label = isSector ? 'Sector' : 'Asset Type';

  const exportRows = () => {
    const data = rows.map(row =>
      isSector
        ? { Sector: formatScenarioSectorName(row.name), Loss: row.totalLoss ?? '' }
        : {
            'Asset Type': row.name || 'Unspecified',
            Sector: formatScenarioSectorName(row.sector),
            'Exposed Count': row.exposedCount ?? '',
            'Exposed Value': row.exposedValue ?? '',
            'Average Inundation Depth (m)': row.averageInundationDepth ?? '',
            Loss: row.totalLoss ?? '',
          }
    );
    onExport(
      data,
      `scenario-economic-${isSector ? 'sector' : 'asset'}`,
      Object.keys(data[0] || {})
    );
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between px-4 py-2">
        <div className="text-sm text-slate-400">
          National loss by {label.toLowerCase()} for the selected hazard scenario.
          <div className="text-[10px] text-slate-400 mt-1">
            {describeHazardScenario(scenario).join(' · ')}
          </div>
        </div>
        <button
          onClick={exportRows}
          className="px-3 py-1 text-xs rounded border bg-emerald-500/10 text-emerald-300 border-emerald-500/50 hover:bg-emerald-500/20 transition-colors"
          title="Export to CSV"
        >
          <span className="inline-flex items-center gap-1">
            <Download className="w-3 h-3" aria-hidden="true" />
            Export
          </span>
        </button>
      </div>
      <div className="overflow-x-auto">
        <table className="min-w-full divide-y divide-slate-700/60">
          <thead>
            <tr>
              <th className={`${th} text-left`}>{label}</th>
              {!isSector && <th className={`${th} text-left`}>Sector</th>}
              {!isSector && <th className={`${th} text-right`}>Exposed</th>}
              {!isSector && <th className={`${th} text-right`}>Exposed Value</th>}
              {!isSector && <th className={`${th} text-right`}>Avg. Depth</th>}
              <th className={`${th} text-right`}>Loss</th>
              <th className={`${th} text-right`}>
                {sharesAreOfScenario ? 'Share of scenario total' : 'Share of listed'}
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-700/60">
            {rows.map((row, index) => (
              <tr key={`${row.name}-${row.sector}-${index}`} className="hover:bg-white/5">
                <td className={`${td} text-slate-100 font-medium`}>
                  {isSector ? formatScenarioSectorName(row.name) : row.name || 'Unspecified'}
                </td>
                {!isSector && (
                  <td className={`${td} text-slate-200`}>{formatScenarioSectorName(row.sector)}</td>
                )}
                {!isSector && (
                  <td className={`${td} text-slate-200 text-right`}>
                    {row.exposedCount !== null ? formatNumber(row.exposedCount) : '—'}
                  </td>
                )}
                {!isSector && (
                  <td className={`${td} text-slate-200 text-right`}>
                    {row.exposedValue !== null ? formatCurrency(row.exposedValue) : '—'}
                  </td>
                )}
                {!isSector && (
                  <td className={`${td} text-slate-200 text-right`}>
                    {row.averageInundationDepth !== null
                      ? `${row.averageInundationDepth.toFixed(2)} m`
                      : '—'}
                  </td>
                )}
                <td className={`${td} text-slate-100 text-right font-bold`}>
                  {formatCurrency(row.totalLoss)}
                </td>
                <td className={`${td} text-slate-300 text-right`}>
                  {sharePercent(row.totalLoss, shareBase)}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot className="bg-slate-900/40 border-t-2 border-slate-700">
            <tr>
              <td className={`${td} font-bold text-slate-100`} colSpan={isSector ? 1 : 5}>
                {reconciliation.status === 'partial' || reconciliation.status === 'exceeds'
                  ? 'LISTED IN THIS BREAKDOWN'
                  : 'TOTAL'}
              </td>
              <td className={`${td} font-bold text-slate-100 text-right`}>
                {formatCurrency(listedTotal)}
              </td>
              <td className={`${td} font-bold text-slate-100 text-right`}>
                {sharePercent(listedTotal, shareBase)}
              </td>
            </tr>
            {reconciliation.status === 'partial' && (
              <>
                <tr data-testid="scenario-unreconciled">
                  <td className={`${td} text-amber-200`} colSpan={isSector ? 1 : 5}>
                    Not accounted for in this breakdown
                  </td>
                  <td className={`${td} text-amber-200 text-right`}>
                    {formatCurrency(reconciliation.unreconciled)}
                  </td>
                  <td className={`${td} text-amber-200 text-right`}>
                    {sharePercent(reconciliation.unreconciled, reconciliation.total)}
                  </td>
                </tr>
                <tr>
                  <td className={`${td} font-bold text-slate-100`} colSpan={isSector ? 1 : 5}>
                    SCENARIO TOTAL
                  </td>
                  <td className={`${td} font-bold text-slate-100 text-right`}>
                    {formatCurrency(reconciliation.total)}
                  </td>
                  <td className={`${td} font-bold text-slate-100 text-right`}>100%</td>
                </tr>
              </>
            )}
          </tfoot>
        </table>
      </div>
      {reconciliation.status === 'partial' && (
        <p role="note" className="px-4 text-xs text-amber-200/90">
          This breakdown accounts for {formatPercent((reconciliation.shareOfTotal ?? 0) * 100)} of
          the scenario&apos;s total loss. The rest is not in the breakdown; it is not shown as a
          sector.
        </p>
      )}
      {reconciliation.status === 'exceeds' && (
        <p role="note" className="px-4 text-xs text-amber-200/90">
          The rows add to more than the scenario&apos;s total loss, so the two cannot be reconciled.
          Shares are of the listed rows only.
        </p>
      )}
      {reconciliation.status === 'national_unavailable' && (
        <p role="note" className="px-4 text-xs text-amber-200/90">
          The scenario&apos;s total loss is unavailable, so shares are of the listed rows only.
        </p>
      )}
    </div>
  );
}

interface ScenarioBaselineNoticeProps {
  scenario: HazardScenarioSelection;
  scenarioRiskSummary: Record<string, unknown> | null;
  /** What this tab shows instead, e.g. "island figures" */
  subject: string;
  /** Why it can't follow the scenario */
  reason: string;
}

/**
 * Shown on tabs whose data has no per-scenario version, so their figures
 * aren't mistaken for the scenario selected on the map.
 */
export function ScenarioBaselineNotice({
  scenario,
  scenarioRiskSummary,
  subject,
  reason,
}: ScenarioBaselineNoticeProps) {
  // Known zeros are a result of zero; null, blank or absent values are no result (TD-021A)
  const totals = scenarioTotalsOf(scenarioRiskSummary);
  const totalLoss = totals?.totalLoss ?? null;
  const exposedPopulation = totals?.affectedPopulation ?? null;

  return (
    <div
      role="note"
      className="flex gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-100"
    >
      <Info className="w-4 h-4 flex-shrink-0 mt-0.5 text-amber-300" aria-hidden="true" />
      <div>
        <div>
          <strong>Baseline analysis:</strong>{' '}
          {`These ${subject} don’t change with the hazard scenario selected on the map. ${reason}`}
        </div>
        {totals && (
          <div className="mt-1 text-amber-200/90">
            Selected scenario ({describeHazardScenario(scenario).join(' · ')}), national:{' '}
            {totalLoss === null ? (
              <strong>results unavailable for this scenario</strong>
            ) : (
              <>
                <strong>{formatCurrency(totalLoss)}</strong> loss
                {exposedPopulation === null ? (
                  <>, people exposed unavailable</>
                ) : (
                  <>
                    , <strong>{formatNumber(exposedPopulation)}</strong> people exposed
                  </>
                )}
              </>
            )}
            .
          </div>
        )}
      </div>
    </div>
  );
}
