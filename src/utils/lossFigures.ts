/**
 * Loss and damage figures that used to be written inline in SummaryPanel, BottomTabs and ExportButtons,
 * moved here unchanged so they can be tested (TD-021, Batch 0). **Behaviour-neutral extraction**: every
 * function below is the original code, character for character where it matters, including the behaviours
 * the audit lists as defects (missing becomes 0, denominators become 1, a known zero falls through to the
 * next source). They are pinned by the "CURRENT:" tests in `__tests__/lossFigures.characterization.test.ts`
 * and are changed deliberately in TD-021A to F, not here. docs/LOSS_DAMAGE_AUDIT.md lists each finding.
 */
import { sectorKey } from '@/utils/sectorLoss';
import {
  isKnown,
  lossReason,
  ratioLoss,
  readLoss,
  readLossColumn,
  sumLoss,
  type LossValue,
} from '@/utils/lossValue';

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
 * Rounded, with the currency named. To the dollar ("$45,786,904") the figures claimed a precision
 * the model does not have, and the cards did not say which dollar.
 */
export function formatSummaryCurrency(value: number | string | undefined | null): string {
  if (value === null || value === undefined || value === '') return '—';
  const amount = Number(value);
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
  return `US$${(amount / divisor).toLocaleString('en-US', {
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
}

/** "5 of 6" when only some of the selected areas have a known loss; undefined when all (or none) do */
function lossCoverageOf(rows: readonly Row[]): string | undefined {
  const known = rows.filter(row => readLoss(row.Total_Loss).status === 'known').length;
  return known > 0 && known < rows.length ? `${known} of ${rows.length}` : undefined;
}

/** "5 of 6" for a field of a national row built from regional rows that had a figure for some only */
function coverageOf(row: Row | undefined, field: string): string | undefined {
  const gap = (row?.Data_Gaps as Record<string, { known: number; of: number }> | undefined)?.[
    field
  ];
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
    };
  }

  return null;
}

// ---- BottomTabs regional damage table and its CSV (L-20) ------------------------------------------

export interface RegionalDamageFigures {
  /** Each figure is as the data has it: null when unavailable, never 0 and never 1 (TD-021C) */
  population: number | null;
  totalBuildings: number | null;
  damagedBuildings: number | null;
  totalLoss: number | null;
  roadKm: number | null;
  /** Loss per person: unavailable when either figure is, undefined when the population is 0 */
  lossPerCapita: LossValue;
  /** Damaged buildings as a percentage of all buildings, by the same rules */
  damagePercent: LossValue;
}

/** The figures of one region row, with every ratio by the agreed rules (see lossValue.ratioLoss) */
export function regionalDamageFigures(source: object): RegionalDamageFigures {
  const region = source as Row;
  const population = readLossColumn(region, 'Total_Population');
  const buildings = readLossColumn(region, 'Total_Buildings');
  const damaged = readLossColumn(region, 'Damaged_Buildings');
  const loss = readLossColumn(region, 'Total_Loss');
  const road = readLossColumn(region, 'Damaged_Road_km');
  const ratio = ratioLoss(damaged, buildings);
  return {
    population: isKnown(population) ? population.value : null,
    totalBuildings: isKnown(buildings) ? buildings.value : null,
    damagedBuildings: isKnown(damaged) ? damaged.value : null,
    totalLoss: isKnown(loss) ? loss.value : null,
    roadKm: isKnown(road) ? road.value : null,
    lossPerCapita: ratioLoss(loss, population),
    damagePercent: isKnown(ratio) ? { status: 'known', value: ratio.value * 100 } : ratio,
  };
}

// ---- BottomTabs sector aggregation (L-21) ---------------------------------------------------------

export interface SectorAggregate {
  Sector: string;
  /** Each figure is the sum of the known values, null when none is known (never 0 for unavailable) */
  Number_Exposed_Buildings: number | null;
  Number_Damaged_Buildings: number | null;
  Building_Loss: number | null;
  Total_Loss: number | null;
}

/**
 * Sector rows summed across regions. A supplied "Unknown" and a row with no sector are different keys and
 * stay separate (TD-021D); a sector name never seen before is kept. Unavailable numbers add nothing and a
 * sector with none known has none (TD-021C).
 */
export function aggregateSectorRows(rows: readonly object[]): SectorAggregate[] {
  const bySector = new Map<string, Record<string, unknown[]>>();
  (rows as readonly Row[]).forEach(row => {
    const sector = sectorKey(row.Sector);
    if (!bySector.has(sector)) {
      bySector.set(sector, {
        Number_Exposed_Buildings: [],
        Number_Damaged_Buildings: [],
        Building_Loss: [],
        Total_Loss: [],
      });
    }
    const parts = bySector.get(sector)!;
    parts.Number_Exposed_Buildings.push(row.Number_Exposed_Buildings);
    parts.Number_Damaged_Buildings.push(row.Number_Damaged_Buildings);
    parts.Building_Loss.push(row.Building_Loss);
    parts.Total_Loss.push(row.Total_Loss);
  });
  return Array.from(bySector.entries()).map(([Sector, parts]) => ({
    Sector,
    Number_Exposed_Buildings: knownSum(parts.Number_Exposed_Buildings),
    Number_Damaged_Buildings: knownSum(parts.Number_Damaged_Buildings),
    Building_Loss: knownSum(parts.Building_Loss),
    Total_Loss: knownSum(parts.Total_Loss),
  }));
}

/** The sum of the known values, or null when none is known (never 0 for "nothing known") */
export function knownTotal(values: unknown[]): number | null {
  return sumLoss(values.map(value => readLoss(value))).total;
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
  economicDamageData: Array<{ totalLoss?: number | null }>;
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
    knownSum(economicDamageData.map(damage => damage.totalLoss)) ??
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
}): string {
  const { totalAffectedPop, damagedBuildings, exposedBuildings, totalLoss } = args;
  const damaging = (totalLoss ?? 0) > 0 || (damagedBuildings ?? 0) > 0;
  return (
    (damaging
      ? `${args.eventName} impacted ${args.country}, with modelled damage across the areas assessed. `
      : `This report summarises the modelled impacts of ${args.eventName} in ${args.country}. `) +
    (totalAffectedPop !== null && totalAffectedPop > 0
      ? `Approximately ${args.formatInteger(totalAffectedPop)} people were exposed to hazard impacts. `
      : '') +
    (damagedBuildings !== null && damagedBuildings > 0
      ? `${args.formatInteger(damagedBuildings)} buildings were damaged` +
        (exposedBuildings !== null
          ? ` out of ${args.formatInteger(exposedBuildings)} in the exposed area. `
          : '. ')
      : '') +
    (totalLoss !== null && totalLoss > 0
      ? `Total estimated economic losses amount to ${args.formatUsd(totalLoss)}. `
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
