/**
 * Loss and damage figures that used to be written inline in SummaryPanel, BottomTabs and ExportButtons,
 * moved here unchanged so they can be tested (TD-021, Batch 0). **Behaviour-neutral extraction**: every
 * function below is the original code, character for character where it matters, including the behaviours
 * the audit lists as defects (missing becomes 0, denominators become 1, a known zero falls through to the
 * next source). They are pinned by the "CURRENT:" tests in `__tests__/lossFigures.characterization.test.ts`
 * and are changed deliberately in TD-021A to F, not here. docs/LOSS_DAMAGE_AUDIT.md lists each finding.
 */
import { isKnown, lossReason, readLossColumn } from '@/utils/lossValue';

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
  totalLoss: number;
  totalPopulation: number;
  affectedPopulation: number;
  districtCount: number;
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
      totalLoss: regionFilteredData.reduce((sum, row) => sum + (Number(row.Total_Loss) || 0), 0),
      totalPopulation: regionFilteredData.reduce(
        (sum, row) => sum + (Number(row.Total_Population) || 0),
        0
      ),
      affectedPopulation: regionFilteredData.reduce(
        (sum, row) => sum + (Number(row.Population_Exposed_To_Any_Hazard) || 0),
        0
      ),
      districtCount: regionFilteredData.length,
    };
  }

  // Otherwise use national summary
  if (nationalSummary && nationalSummary.length > 0) {
    return {
      totalLoss: Number(nationalSummary[0]?.Total_Loss) || 0,
      totalPopulation: Number(nationalSummary[0]?.Total_Population) || 0,
      affectedPopulation: Number(nationalSummary[0]?.Population_Exposed_To_Any_Hazard) || 0,
      districtCount: regionalSummary?.length || 0,
    };
  }

  return null;
}

// ---- BottomTabs regional damage table and its CSV (L-20) ------------------------------------------

export interface RegionalDamageFigures {
  /** As the table shows it: a missing population is 1 (L-20) */
  tablePopulation: number;
  /** As the table shows it: a missing building count is 1 (L-20) */
  tableBuildings: number;
  damagedBuildings: number;
  totalLoss: number;
  /** The table's own reading of road km (`Number(x || 0)`, so junk text stays NaN) */
  tableRoadKm: number;
  lossPerCapita: number;
  damagePercent: number;
  /** The CSV's reading: population and buildings 0 when missing, per-capita and damage % still use 1 */
  csv: {
    population: number;
    totalBuildings: number;
    damagedBuildings: number;
    roadKm: number;
    totalLoss: number;
    lossPerCapita: number;
    damagePercent: number;
  };
}

export function regionalDamageFigures(source: object): RegionalDamageFigures {
  const region = source as Row;
  const totalPop = Number(region.Total_Population) || 1;
  const totalBuildings = Number(region.Total_Buildings) || 1;
  const totalLoss = Number(region.Total_Loss) || 0;
  const damagedBuildings = Number(region.Damaged_Buildings) || 0;
  const lossPerCapita = totalLoss / totalPop;
  const damagePercent = (damagedBuildings / totalBuildings) * 100;
  return {
    tablePopulation: totalPop,
    tableBuildings: totalBuildings,
    damagedBuildings,
    totalLoss,
    tableRoadKm: Number(region.Damaged_Road_km || 0),
    lossPerCapita,
    damagePercent,
    csv: {
      population: Number(region.Total_Population) || 0,
      totalBuildings: Number(region.Total_Buildings) || 0,
      damagedBuildings: Number(region.Damaged_Buildings) || 0,
      roadKm: Number(region.Damaged_Road_km) || 0,
      totalLoss: Number(region.Total_Loss) || 0,
      lossPerCapita: (Number(region.Total_Loss) || 0) / (Number(region.Total_Population) || 1),
      damagePercent:
        ((Number(region.Damaged_Buildings) || 0) / (Number(region.Total_Buildings) || 1)) * 100,
    },
  };
}

// ---- BottomTabs sector aggregation (L-21) ---------------------------------------------------------

export interface SectorAggregate {
  Sector: string;
  Number_Exposed_Buildings: number;
  Number_Damaged_Buildings: number;
  Building_Loss: number;
  Total_Loss: number;
}

/** Sector rows summed across regions; a missing sector name becomes "Unknown", missing numbers 0 (L-21) */
export function aggregateSectorRows(rows: readonly object[]): SectorAggregate[] {
  const bySector = new Map<string, SectorAggregate>();
  (rows as readonly Row[]).forEach(row => {
    const sector = (row.Sector as string) || 'Unknown';
    if (!bySector.has(sector)) {
      bySector.set(sector, {
        Sector: sector,
        Number_Exposed_Buildings: 0,
        Number_Damaged_Buildings: 0,
        Building_Loss: 0,
        Total_Loss: 0,
      });
    }
    const aggregate = bySector.get(sector)!;
    aggregate.Number_Exposed_Buildings += Number(row.Number_Exposed_Buildings) || 0;
    aggregate.Number_Damaged_Buildings += Number(row.Number_Damaged_Buildings) || 0;
    aggregate.Building_Loss += Number(row.Building_Loss) || 0;
    aggregate.Total_Loss += Number(row.Total_Loss) || 0;
  });
  return Array.from(bySector.values());
}

// ---- ExportButtons PDF headline (L-22) ------------------------------------------------------------

/**
 * The PDF's headline figures. Each takes the first source that is non-zero (`||`), so a known zero in
 * the first source falls through to the next source (L-22).
 */
export function pdfHeadlineTotals(args: {
  events: Array<{ totalAffectedPopulation?: number | null; totalEconomicDamage?: number }>;
  economicDamageData: Array<{ totalLoss?: number }>;
  exposureData: Array<{ buildingCount?: number }>;
  sectorRows: readonly object[];
  nationalSummary: object;
}) {
  const { events, economicDamageData, exposureData } = args;
  const sectorRows = args.sectorRows as readonly Row[];
  const ns = args.nationalSummary as Row;
  const totalAffectedFromEvents = events.reduce(
    (sum, event) => sum + (event.totalAffectedPopulation || 0),
    0
  );
  const totalLossFromEconomic = economicDamageData.reduce(
    (sum, damage) => sum + (damage.totalLoss || 0),
    0
  );
  const totalLossFromEvents = events.reduce(
    (sum, event) => sum + (event.totalEconomicDamage || 0),
    0
  );
  const exposedBuildingsFromExposure = exposureData.reduce(
    (sum, exposure) => sum + (exposure.buildingCount || 0),
    0
  );
  const exposedBuildingsFromSectorRows = sectorRows.reduce(
    (sum, row) => sum + (Number(row.Number_Exposed_Buildings) || 0),
    0
  );
  const damagedBuildingsFromSectorRows = sectorRows.reduce(
    (sum, row) => sum + (Number(row.Number_Damaged_Buildings) || 0),
    0
  );

  const totalAffectedPop =
    totalAffectedFromEvents || Number(ns.Population_Exposed_To_Any_Hazard) || 0;
  const damagedBuildings = damagedBuildingsFromSectorRows || Number(ns.Damaged_Buildings) || 0;
  const exposedBuildings =
    exposedBuildingsFromSectorRows ||
    exposedBuildingsFromExposure ||
    Number(ns.Buildings_Exposed_To_Any_Hazard) ||
    0;
  const totalLoss = totalLossFromEconomic || totalLossFromEvents || Number(ns.Total_Loss) || 0;
  return {
    totalAffectedFromEvents,
    totalLossFromEconomic,
    totalLossFromEvents,
    totalAffectedPop,
    damagedBuildings,
    exposedBuildings,
    totalLoss,
  };
}
