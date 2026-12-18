/**
 * Loss and damage figures that used to be written inline in SummaryPanel, BottomTabs and ExportButtons,
 * moved here unchanged so they can be tested (TD-021, Batch 0). **Behaviour-neutral extraction**: every
 * function below is the original code, character for character where it matters, including the behaviours
 * the audit lists as defects (missing becomes 0, denominators become 1, a known zero falls through to the
 * next source). They are pinned by the "CURRENT:" tests in `__tests__/lossFigures.characterization.test.ts`
 * and are changed deliberately in TD-021A to F, not here. docs/LOSS_DAMAGE_AUDIT.md lists each finding.
 */
import {
  isKnown,
  lossReason,
  ratioLoss,
  readLoss,
  readLossColumn,
  sumLoss,
  type LossValue,
} from '@/utils/lossValue';
import {
  activeCurrency,
  moneyPrefix,
  toDisplayAmount,
  type DisplayCurrency,
} from '@/utils/displayCurrency';

type Row = Record<string, unknown>;

/** SummaryPanel's own percentage (not formatters.formatPercent): up to 4 decimals for tiny values, no % sign */
export function formatPercent(value: number): string {
  if (!Number.isFinite(value)) {
    return '0';
  }

  const absoluteValue = Math.abs(value);
  let maximumFractionDigits = 2;

  if (absoluteValue > 0 && absoluteValue < 0.1) {
    maximumFractionDigits = 4;
  } else if (absoluteValue < 1) {
    maximumFractionDigits = 3;
  }

  return value.toLocaleString('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits,
  });
}

// ---- SummaryPanel formatters (L-18) ---------------------------------------------------------------

export function formatSummaryNumber(value: number | string | undefined | null): string {
  // Unavailable is a dash, never 0 (TD-021A); a known 0 reads "0"
  if (value === null || value === undefined || value === '') return '—';
  const numericValue = Number(value);
  if (!Number.isFinite(numericValue)) {
    return '—';
  }

  // For whole numbers (counts, integers), don't show decimal places
  // For decimals, show up to 2 decimal places
  const isWholeNumber = Number.isInteger(numericValue);

  return numericValue.toLocaleString('en-US', {
    minimumFractionDigits: isWholeNumber ? 0 : 0,
    maximumFractionDigits: isWholeNumber ? 0 : 2,
  });
}

/**
 * Rounded, with the currency named, in the active display currency (the country's own by default, TC08). To the dollar ("$45,786,904") the figures claimed a precision
 * the model does not have, and the cards did not say which dollar.
 */
export function formatSummaryCurrency(
  value: number | string | undefined | null,
  currency: DisplayCurrency = activeCurrency()
): string {
  if (value === null || value === undefined || value === '') return '—';
  const amount = toDisplayAmount(Number(value), currency);
  if (!Number.isFinite(amount)) return '—';
  const size = Math.abs(amount);
  const [divisor, suffix, digits] =
    size >= 1e9
      ? [1e9, 'B', 2]
      : size >= 1e6
        ? [1e6, 'M', 1]
        : size >= 1e3
          ? [1e3, 'K', 0]
          : [1, '', 0];
  return `${moneyPrefix(currency, 'US$')}${(amount / divisor).toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })}${suffix}`;
}

export function formatSummaryPercent(
  numerator: number | string | undefined | null,
  denominator: number | string | undefined | null
): string {
  const numeratorValue = Number(numerator);
  const denominatorValue = Number(denominator);

  if (
    numerator === null ||
    numerator === undefined ||
    denominator === null ||
    denominator === undefined ||
    !Number.isFinite(numeratorValue) ||
    !Number.isFinite(denominatorValue) ||
    denominatorValue === 0
  ) {
    // Unavailable or undefined (zero denominator): a dash, not 0% (TD-021A)
    return '—';
  }

  return `${formatPercent((numeratorValue / denominatorValue) * 100)}%`;
}

// ---- SummaryPanel headline totals (L-17) ----------------------------------------------------------

export interface ScenarioTotals {
  /** null when the scenario row has no usable total loss (never 0 for unavailable) */
  totalLoss: number | null;
  /** null when the scenario row has no usable exposed population */
  affectedPopulation: number | null;
  /** 'available': both known (zeros included); 'partial': one known; 'unavailable': neither */
  status: 'available' | 'partial' | 'unavailable';
  /** Why a value is unavailable, e.g. "total loss: missing: no value (null)" */
  reasons: string[];
}

/**
 * National totals for the selected hazard scenario, from a risk_scenario row. A row with known zeros is
 * a result of zero; a row whose values are null, blank, invalid or absent has no result: the two are
 * never alike (TD-021A). No row at all gives null, so the caller shows the event's own totals.
 */
export function scenarioTotalsOf(summary: object | null | undefined): ScenarioTotals | null {
  if (!summary) return null;
  const row = summary as Row;
  const loss = readLossColumn(row, 'total_loss');
  const people = readLossColumn(row, 'exposed_population');
  const reasons = [
    ...(isKnown(loss) ? [] : [`total loss: ${lossReason(loss)}`]),
    ...(isKnown(people) ? [] : [`exposed population: ${lossReason(people)}`]),
  ];
  return {
    totalLoss: isKnown(loss) ? loss.value : null,
    affectedPopulation: isKnown(people) ? people.value : null,
    status: reasons.length === 0 ? 'available' : reasons.length === 2 ? 'unavailable' : 'partial',
    reasons,
  };
}

export interface CsvTotals {
  /** Each is the sum of the known figures, or null when the data has none (never 0 for unavailable) */
  totalLoss: number | null;
  totalPopulation: number | null;
  affectedPopulation: number | null;
  districtCount: number;
  /** Set when the loss is a sum of some areas only: "5 of 6" (labelled partial, never complete) */
  lossCoverage?: string;
  /** The same for the affected population; no percentage is shown for a partial figure */
  populationCoverage?: string;
}

/** "5 of 6" when only some of the selected areas have a known loss; undefined when all (or none) do */
function lossCoverageOf(rows: readonly Row[], field = 'Total_Loss'): string | undefined {
  const known = rows.filter(row => readLoss(row[field]).status === 'known').length;
  return known > 0 && known < rows.length ? `${known} of ${rows.length}` : undefined;
}

/** "5 of 6" for a field of a national row built from regional rows that had a figure for some only */
export function coverageOf(row: object | undefined, field: string): string | undefined {
  const gap = (
    (row as Row | undefined)?.Data_Gaps as Record<string, { known: number; of: number }> | undefined
  )?.[field];
  return gap ? `${gap.known} of ${gap.of}` : undefined;
}

/** The event's totals from the regional rows of a selected region, else the national row (L-2, L-19) */
export function csvTotalsOf(args: {
  selectedRegion: string | null | undefined;
  regionFilteredData: readonly object[];
  nationalSummary: readonly object[] | null | undefined;
  regionalSummary: readonly unknown[] | null | undefined;
}): CsvTotals | null {
  const { selectedRegion, regionFilteredData: filtered, regionalSummary } = args;
  const regionFilteredData = filtered as readonly Row[];
  const nationalSummary = args.nationalSummary as readonly Row[] | null | undefined;
  // If region is selected, sum from filtered regional data
  if (selectedRegion && regionFilteredData.length > 0) {
    return {
      totalLoss: knownTotal(regionFilteredData.map(row => row.Total_Loss)),
      totalPopulation: knownTotal(regionFilteredData.map(row => row.Total_Population)),
      affectedPopulation: knownTotal(
        regionFilteredData.map(row => row.Population_Exposed_To_Any_Hazard)
      ),
      districtCount: regionFilteredData.length,
      lossCoverage: lossCoverageOf(regionFilteredData),
      populationCoverage: lossCoverageOf(regionFilteredData, 'Population_Exposed_To_Any_Hazard'),
    };
  }

  // Otherwise use national summary
  if (nationalSummary && nationalSummary.length > 0) {
    return {
      totalLoss: knownNumber(nationalSummary[0]?.Total_Loss),
      totalPopulation: knownNumber(nationalSummary[0]?.Total_Population),
      affectedPopulation: knownNumber(nationalSummary[0]?.Population_Exposed_To_Any_Hazard),
      districtCount: regionalSummary?.length || 0,
      lossCoverage: coverageOf(nationalSummary[0], 'Total_Loss'),
      populationCoverage: coverageOf(nationalSummary[0], 'Population_Exposed_To_Any_Hazard'),
    };
  }

  return null;
}

/** The sum of the known values, or null when none is known (never 0 for "nothing known") */
export function knownTotal(values: unknown[]): number | null {
  return sumLoss(values.map(value => readLoss(value))).total;
}

/** True for a record from the asset-type table; the others come from the sector table */
export const isAssetRecord = (record: { id?: string }): boolean =>
  !!record.id?.startsWith('damage-asset-');

/**
 * The export data holds the same loss twice, once by sector and once by asset type. A total takes one view
 * only (sector, or asset when there is no sector record); adding both doubles it.
 */
export function oneViewOfLoss<T extends { id?: string }>(records: T[]): T[] {
  const bySector = records.filter(record => !isAssetRecord(record));
  return bySector.length > 0 ? bySector : records;
}

// ---- ExportButtons PDF headline (L-22) ------------------------------------------------------------

/** The figure as a number when it is known (zero included), else null (TD-021C) */
export function knownNumber(raw: unknown): number | null {
  const value = readLoss(raw);
  return isKnown(value) ? value.value : null;
}

/** The sum of the known figures, or null when none is known. A known zero is a figure. */
function knownSum(values: unknown[]): number | null {
  return sumLoss(values.map(raw => readLoss(raw))).total;
}

/**
 * The PDF's headline figures. Each takes the FIRST SOURCE THAT HAS A KNOWN VALUE, in the same order as
 * before; a known zero is a value and does not fall through to the next source (TD-021C, L-22). A figure
 * no source knows is null (shown as a dash), never 0.
 */
export function pdfHeadlineTotals(args: {
  events: Array<{ totalAffectedPopulation?: number | null; totalEconomicDamage?: number | null }>;
  economicDamageData: Array<{ id?: string; totalLoss?: number | null }>;
  exposureData: Array<{ buildingCount?: number | null }>;
  sectorRows: readonly object[];
  nationalSummary: object;
}) {
  const { events, economicDamageData, exposureData } = args;
  const sectorRows = args.sectorRows as readonly Row[];
  const ns = args.nationalSummary as Row;

  const totalAffectedPop =
    knownSum(events.map(event => event.totalAffectedPopulation)) ??
    knownNumber(ns.Population_Exposed_To_Any_Hazard);
  const damagedBuildings =
    knownSum(sectorRows.map(row => row.Number_Damaged_Buildings)) ??
    knownNumber(ns.Damaged_Buildings);
  const exposedBuildings =
    knownSum(sectorRows.map(row => row.Number_Exposed_Buildings)) ??
    knownSum(exposureData.map(exposure => exposure.buildingCount)) ??
    knownNumber(ns.Buildings_Exposed_To_Any_Hazard);
  const totalLoss =
    knownSum(oneViewOfLoss(economicDamageData).map(damage => damage.totalLoss)) ??
    knownSum(events.map(event => event.totalEconomicDamage)) ??
    knownNumber(ns.Total_Loss);
  return { totalAffectedPop, damagedBuildings, exposedBuildings, totalLoss };
}

/** A figure for the PDF: a dash when unavailable, the formatted number (zero included) when known */
export function pdfFigure(value: number | null, format: (value: number) => string): string {
  return value === null ? '—' : format(value);
}

/**
 * The situation overview. It states only what the figures support: a damage claim needs a known loss or
 * damaged-building count above zero, and an unknown figure is left out, not written as 0 (TD-021C).
 */
export function situationNarrative(args: {
  eventName: string;
  country: string;
  totalAffectedPop: number | null;
  damagedBuildings: number | null;
  exposedBuildings: number | null;
  totalLoss: number | null;
  formatInteger: (value: number) => string;
  formatUsd: (value: number) => string;
  /** "5 of 6" where a figure adds only the areas that have one */
  partial?: { people?: string; damaged?: string; loss?: string };
}): string {
  const { totalAffectedPop, damagedBuildings, exposedBuildings, totalLoss } = args;
  const damaging = (totalLoss ?? 0) > 0 || (damagedBuildings ?? 0) > 0;
  return (
    (damaging
      ? `${args.eventName} impacted ${args.country}, with modelled damage across the areas assessed. `
      : `This report summarises the modelled impacts of ${args.eventName} in ${args.country}. `) +
    (totalAffectedPop !== null && totalAffectedPop > 0
      ? args.partial?.people
        ? `At least ${args.formatInteger(totalAffectedPop)} people were exposed to hazard impacts (figures for ${args.partial.people} areas only). `
        : `Approximately ${args.formatInteger(totalAffectedPop)} people were exposed to hazard impacts. `
      : '') +
    (damagedBuildings !== null && damagedBuildings > 0
      ? `${args.partial?.damaged ? 'At least ' : ''}${args.formatInteger(damagedBuildings)} buildings are modelled as damaged` +
        (exposedBuildings !== null
          ? ` out of ${args.formatInteger(exposedBuildings)} in the exposed area. `
          : '. ')
      : '') +
    (totalLoss !== null && totalLoss > 0
      ? args.partial?.loss
        ? `Estimated economic losses are at least ${args.formatUsd(totalLoss)} (figures for ${args.partial.loss} areas only). `
        : `Total estimated economic losses amount to ${args.formatUsd(totalLoss)}. `
      : '')
  );
}

/**
 * One CSV row. A value that is null or undefined is an empty cell (never "null", "undefined" or 0), and the
 * last cell, `data_unavailable`, names the fields that are empty because the data has no figure (TD-021F).
 * `watched` lists the fields to check: only those can be named as unavailable.
 */
export function csvCells(
  cells: ReadonlyArray<string | number | null | undefined>,
  watched: Record<string, string | number | null | undefined> = {}
): string[] {
  const unavailable = Object.entries(watched)
    .filter(([, value]) => value === null || value === undefined || value === '')
    .map(([name]) => name);
  return [
    ...cells.map(cell => (cell === null || cell === undefined ? '' : String(cell))),
    unavailable.join('; '),
  ];
}

/**
 * One line saying where each loss table came from ("Loss table sources: national summary, sector table from
 * repository files."), or null when there is no information. Exports carry it so the source is never a guess.
 */
export function lossSourceNote(
  sources: Record<string, 'file' | 'partner_api' | 'partner_api_derived'> | undefined | null
): string | null {
  const tables: Record<string, string> = {
    regionalSummary: 'regional summary',
    nationalSummary: 'national summary',
    impactByAsset: 'asset table',
    impactBySector: 'sector table',
    regionalSummaryBySector: 'regional sector table',
  };
  const origins = {
    file: 'from repository files',
    partner_api: 'from the Partner API',
    partner_api_derived: "summed from the Partner API's regional rows",
  };
  const parts = (Object.keys(origins) as Array<keyof typeof origins>).flatMap(origin => {
    const names = Object.entries(sources ?? {})
      .filter(([, source]) => source === origin)
      .map(([table]) => tables[table] ?? table);
    return names.length > 0 ? [`${names.join(', ')} ${origins[origin]}`] : [];
  });
  return parts.length > 0 ? `Loss table sources: ${parts.join('; ')}.` : null;
}

/**
 * A report tile's label. The tiles hold one short line, so a partial figure is named with a short label and
 * the "6 of 7 areas" is said in the overview sentence beside it.
 */
const SHORT_TILE_LABELS: Record<string, string> = {
  'People Exposed': 'People',
  'Estimated Economic Damage': 'Damage',
  'Modelled Damaged Buildings': 'Damaged',
  'Buildings Exposed': 'Exposed',
};

export function partialLabel(label: string, coverage: string | undefined): string {
  return coverage ? `${SHORT_TILE_LABELS[label] ?? label} (partial)` : label;
}

/** The sector table's total row: it adds only the rows that have a loss figure */
export function totalRowLabel(rows: ReadonlyArray<{ Total_Loss?: unknown }>): string {
  const known = rows.filter(row => readLoss(row.Total_Loss).status === 'known').length;
  return known < rows.length ? `PARTIAL TOTAL (${known} of ${rows.length})` : 'TOTAL';
}
