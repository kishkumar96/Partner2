/**
 * What the PDF report of a flood scenario says. Built only from what the screen shows for the same
 * selection (its loss row and its sector and asset breakdown), so a report can never put an event's
 * figures beside a scenario's map. Unavailable figures are dashes, never zero (TD-021).
 */
import { formatScenarioSectorName } from '@/components/ScenarioBreakdownTable';
import {
  describeHazardScenario,
  HAZARD_SCENARIO_PRODUCT_CATEGORY,
  type HazardScenarioSelection,
} from '@/data/realThreddsLayers';
import { formatPercent } from './formatters';
import { formatSummaryCurrency, formatSummaryNumber, scenarioTotalsOf } from './lossFigures';
import type { HazardScenarioBreakdown, HazardScenarioBreakdownRow } from './realDataLoader';
import { reconcileBreakdown } from './sectorLoss';

export interface ScenarioReportTable {
  title: string;
  nameHeading: string;
  shareHeading: string;
  rows: Array<{ name: string; loss: string; share: string }>;
  note: string | null;
}

export interface ScenarioReport {
  title: string;
  countryName: string;
  scenario: string;
  generated: string;
  figures: Array<{ label: string; value: string }>;
  /** Said under the figures when there are none to give */
  noFigures: string | null;
  tables: ScenarioReportTable[];
  notes: string[];
}

function tableOf(
  title: string,
  nameHeading: string,
  rows: HazardScenarioBreakdownRow[],
  total: number | null,
  nameOf: (row: HazardScenarioBreakdownRow) => string
): ScenarioReportTable {
  // the same rule as the on-screen table: never make the rows add to 100%
  const check = reconcileBreakdown({ total, parts: rows.map(r => r.totalLoss), comparable: true });
  const ofScenario = check.status === 'partial' || check.status === 'complete';
  const base = ofScenario ? check.total : check.breakdownTotal;
  const percent = (value: number | null) =>
    value !== null && base !== null && base > 0 ? formatPercent((value / base) * 100) : '—';
  const note =
    check.status === 'partial'
      ? `These rows account for ${formatPercent((check.shareOfTotal ?? 0) * 100)} of the scenario's total loss; ${formatSummaryCurrency(check.unreconciled)} is not broken down.`
      : check.status === 'exceeds'
        ? 'These rows add to more than the scenario total, so shares are of the listed rows.'
        : check.status === 'national_unavailable'
          ? "The scenario's total loss is unavailable, so shares are of the listed rows."
          : null;
  return {
    title,
    nameHeading,
    shareHeading: ofScenario ? 'Share of scenario total' : 'Share of listed',
    rows: rows.map(row => ({
      name: nameOf(row),
      loss: formatSummaryCurrency(row.totalLoss),
      share: percent(row.totalLoss),
    })),
    note,
  };
}

export function buildScenarioReport(input: {
  countryName: string;
  scenario: HazardScenarioSelection;
  riskSummary: Record<string, unknown> | null;
  breakdown: HazardScenarioBreakdown | null;
  generatedAt: Date;
}): ScenarioReport {
  const { countryName, scenario, riskSummary, breakdown, generatedAt } = input;
  const totals = scenarioTotalsOf(riskSummary);
  const historical = HAZARD_SCENARIO_PRODUCT_CATEGORY[scenario.product] === 'observed';
  const tables: ScenarioReportTable[] = [];
  if (totals && breakdown) {
    if (breakdown.sectors.length > 0) {
      tables.push(
        tableOf('Loss by sector', 'Sector', breakdown.sectors, totals.totalLoss, row =>
          formatScenarioSectorName(row.name)
        )
      );
    }
    if (breakdown.assetTypes.length > 0) {
      tables.push(
        tableOf(
          'Loss by asset type',
          'Asset type',
          breakdown.assetTypes,
          totals.totalLoss,
          row => row.name || 'Unspecified'
        )
      );
    }
  }
  return {
    title: historical ? 'Modelled flooding: historical event' : 'Modelled flood scenario',
    countryName,
    scenario: describeHazardScenario(scenario).join(' · '),
    generated: `${generatedAt.toISOString().slice(0, 16).replace('T', ' ')} UTC`,
    figures: [
      { label: 'Total economic damage', value: formatSummaryCurrency(totals?.totalLoss) },
      { label: 'People exposed', value: formatSummaryNumber(totals?.affectedPopulation) },
    ],
    noFigures: totals
      ? null
      : 'No loss figures are modelled for this scenario. The map shows flood depth only.',
    tables,
    notes: [
      historical
        ? 'Modelled results for a past event. Not an observation or a damage survey.'
        : 'Modelled results for planning. Not a forecast of any particular event.',
      'Loss and population figures are national totals for this scenario.',
      ...(totals && tables.length === 0
        ? ['No breakdown by sector or asset type is available for this scenario.']
        : []),
    ],
  };
}
