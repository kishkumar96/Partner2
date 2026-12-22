/**
 * What the PDF report of a flood scenario says. Built only from what the screen shows for the same
 * selection (its loss row and its sector and asset breakdown), so a report can never put an event's
 * figures beside a scenario's map. Everything in it is modelled and says so. Unavailable figures are
 * dashes or named, never zero (TD-021).
 */
import {
  describeHazardScenario,
  HAZARD_SCENARIO_PRODUCT_CATEGORY,
  HAZARD_SCENARIO_PRODUCT_LABELS,
  type HazardScenarioSelection,
} from '@/data/realThreddsLayers';
import { rowLabels } from './classificationLabels';
import { formatPercent } from './formatters';
import { formatSummaryCurrency, formatSummaryNumber, scenarioTotalsOf } from './lossFigures';
import type { HazardScenarioBreakdown, HazardScenarioBreakdownRow } from './realDataLoader';
import { reconcileBreakdown } from './sectorLoss';
import { hazardEventDisplay } from '@/data/hazardEventNames';

export interface ScenarioReportTable {
  title: string;
  nameHeading: string;
  shareHeading: string;
  /** Rows with a loss above zero */
  rows: Array<{ name: string; loss: string; share: string }>;
  /** What was consolidated or left out, and how the rows reconcile with the scenario total */
  notes: string[];
}

export interface ScenarioReport {
  title: string;
  countryName: string;
  scenario: string;
  generated: string;
  details: Array<{ label: string; value: string }>;
  figures: Array<{ label: string; value: string }>;
  /** Said under the figures when there are none to give */
  noFigures: string | null;
  tables: ScenarioReportTable[];
  notes: string[];
}

function tableOf(
  dimension: 'sector' | 'asset_type',
  rows: HazardScenarioBreakdownRow[],
  total: number | null
): ScenarioReportTable {
  const [noun, nouns] =
    dimension === 'sector' ? ['sector', 'sectors'] : ['asset type', 'asset types'];
  const counted = (n: number) => `${n} ${n === 1 ? noun : nouns}`;
  const labels = rowLabels(rows, dimension);
  // the same rule as the on-screen table: never make the rows add to 100%
  const check = reconcileBreakdown({ total, parts: rows.map(r => r.totalLoss), comparable: true });
  const ofScenario = check.status === 'partial' || check.status === 'complete';
  const base = ofScenario ? check.total : check.breakdownTotal;
  const percent = (value: number) =>
    base !== null && base > 0 ? formatPercent((value / base) * 100) : '—';

  const listed = rows.flatMap((row, i) =>
    row.totalLoss !== null && row.totalLoss !== 0
      ? [
          {
            name: labels[i],
            loss: formatSummaryCurrency(row.totalLoss),
            share: percent(row.totalLoss),
          },
        ]
      : []
  );
  const zero = rows.filter(row => row.totalLoss === 0).length;
  const missing = labels.filter((_, i) => rows[i].totalLoss === null);

  const notes: string[] = [];
  if (zero > 0) {
    notes.push(`${counted(zero)} ${zero === 1 ? 'has' : 'have'} a recorded loss of zero.`);
  }
  if (missing.length > 0) {
    notes.push(
      `${counted(missing.length)} ${missing.length === 1 ? 'has' : 'have'} no usable loss figure (not counted as zero): ${missing.join(', ')}.`
    );
  }
  if (check.status === 'partial') {
    notes.push(
      `These figures account for ${formatPercent((check.shareOfTotal ?? 0) * 100)} of the scenario's total of ${formatSummaryCurrency(check.total)}; ${formatSummaryCurrency(check.unreconciled)} is not broken down.`
    );
  } else if (check.status === 'complete') {
    notes.push(`These figures reconcile with the total of ${formatSummaryCurrency(check.total)}.`);
  } else if (check.status === 'exceeds') {
    notes.push(
      `These figures add to more than the scenario total of ${formatSummaryCurrency(check.total)}, so shares are of the listed figures.`
    );
  } else if (check.status === 'national_unavailable') {
    notes.push("The scenario's total loss is unavailable, so shares are of the listed figures.");
  }

  return {
    title: `Modelled damage by ${noun}`,
    nameHeading: dimension === 'sector' ? 'Sector' : 'Asset type',
    shareHeading: ofScenario ? 'Share of scenario total' : 'Share of listed',
    rows: listed,
    notes,
  };
}

export function buildScenarioReport(input: {
  countryName: string;
  /** Where the hazard is modelled, when that is less than the whole country */
  modelledArea?: string;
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
      tables.push(tableOf('sector', breakdown.sectors, totals.totalLoss));
    }
    if (breakdown.assetTypes.length > 0) {
      tables.push(tableOf('asset_type', breakdown.assetTypes, totals.totalLoss));
    }
  }
  const source =
    typeof riskSummary?.risk_information_title === 'string'
      ? `Pacific Community (SPC) risk scenario results, "${riskSummary.risk_information_title}"`
      : null;
  return {
    title: historical ? 'Historical Hazard Impact Report' : 'Hazard Scenario Impact Report',
    countryName,
    scenario: describeHazardScenario(scenario).join(' · '),
    generated: `${generatedAt.toISOString().slice(0, 16).replace('T', ' ')} UTC`,
    details: [
      {
        label: 'Hazard',
        value: scenario.product === 'fluvial_flood' ? 'River and rain flood' : 'Coastal inundation',
      },
      {
        label: historical ? 'Event set' : 'Scenario set',
        value: HAZARD_SCENARIO_PRODUCT_LABELS[scenario.product] ?? scenario.product,
      },
      ...(input.modelledArea
        ? [{ label: 'Area modelled', value: `${input.modelledArea} only` }]
        : []),
      { label: 'Sea-level rise assumed', value: `${scenario.slrScenarioM} m` },
      ...(scenario.returnPeriodYears !== null
        ? [{ label: 'Return period', value: `${scenario.returnPeriodYears} years` }]
        : []),
      ...(scenario.eventLabel
        ? [{ label: 'Event', value: hazardEventDisplay(scenario.product, scenario.eventLabel) }]
        : []),
      ...(source ? [{ label: 'Data source', value: source }] : []),
    ],
    figures: [
      { label: 'Modelled damage', value: formatSummaryCurrency(totals?.totalLoss) },
      { label: 'Modelled people exposed', value: formatSummaryNumber(totals?.affectedPopulation) },
    ],
    noFigures: totals
      ? null
      : 'No loss figures are available for this scenario. The report gives no damage or exposure estimate.',
    tables,
    notes: [
      historical
        ? 'A past event reconstructed with a model. These are not observed damage or a damage survey.'
        : 'A hypothetical scenario for planning. It is not an actual disaster or a forecast.',
      'Damage and exposure figures are national totals for this selection.',
      ...(scenario.returnPeriodYears !== null && scenario.returnPeriodYears > 0
        ? [returnPeriodNote(scenario.returnPeriodYears)]
        : []),
      ...(totals && tables.length === 0
        ? ['No breakdown by sector or asset type is available for this selection.']
        : []),
    ],
  };
}

/**
 * A return period in plain words. "100 years" is a chance per year, not a schedule: about 1 in 100 (1%) in any
 * one year, and it can happen twice in a decade or not at all in a century.
 */
export function returnPeriodNote(years: number): string {
  const pct = 100 / years;
  const shown = pct >= 1 ? `${Number(pct.toFixed(1))}%` : `${Number(pct.toFixed(2))}%`;
  return `A ${years}-year return period means an event at least this large has about a 1 in ${years} (${shown}) chance of happening in any one year. It does not mean once every ${years} years.`;
}
