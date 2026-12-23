/**
 * Builds what the AI helper may answer from (TC13) out of the figures the dashboard is showing: the forecast
 * exposure, or the post-disaster summary rows. Figures are labelled as the screen labels them, and money is
 * converted to the currency and prices on screen, so the helper quotes what the person sees.
 */
import type { AssistantContext } from '@/utils/assistantContext';
import type { ExposureArea, ForecastExposure } from '@/utils/forecastExposure';
import { pricesLabel, toDisplayAmount, type DisplayCurrency } from '@/utils/displayCurrency';
import { scenarioTotalsOf } from '@/utils/lossFigures';
import type { HazardScenarioBreakdown } from '@/utils/realDataLoader';

type Figures = AssistantContext['totals'];
type Row = Record<string, unknown>;

const num = (value: unknown): number | null => {
  const n = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  return Number.isFinite(n) ? n : null;
};

function moneyLabel(name: string, currency: DisplayCurrency): string {
  const prices = pricesLabel(currency);
  return `${name} (${currency.code}${prices ? `, ${prices}` : ''})`;
}

function money(value: unknown, currency: DisplayCurrency): number | null {
  const n = num(value);
  return n === null ? null : Math.round(toDisplayAmount(n, currency));
}

/** Only the fields that have a value: an unavailable figure is left out, never sent as 0 */
function compact(figures: Figures): Figures {
  return Object.fromEntries(Object.entries(figures).filter(([, value]) => value !== null));
}

function exposureFigures(area: ExposureArea, currency: DisplayCurrency): Figures {
  return compact({
    'Strongest forecast wind': area.overallWinds,
    'People exposed to forecast winds': area.exposed.population,
    'Buildings in forecast wind zones': area.exposed.buildings,
    [moneyLabel('Building value potentially exposed', currency)]: money(
      area.exposed.buildingValue,
      currency
    ),
    'Health facilities exposed': area.exposed.healthFacilities,
    'Schools exposed': area.exposed.schools,
    'Evacuation centres exposed': area.exposed.evacuationCentres,
    'Road km exposed': area.exposed.roadKm,
    'People in floodplains': area.populationInFloodplains,
    'People within the track uncertainty': area.populationInTrackUncertainty,
    'Total population': area.totalPopulation,
  });
}

export function forecastContextFigures(
  exposure: ForecastExposure,
  currency: DisplayCurrency
): Pick<AssistantContext, 'totals' | 'areas' | 'sectors'> {
  const totals: Figures = exposure.national ? exposureFigures(exposure.national, currency) : {};
  for (const band of exposure.byWindDanger) {
    if (band.totals.population !== null)
      totals[`People under ${band.label}`] = band.totals.population;
  }
  return {
    totals,
    areas: exposure.regions.map(area => ({
      name: area.name,
      figures: exposureFigures(area, currency),
    })),
    sectors: [],
  };
}

function assessmentFigures(row: Row, currency: DisplayCurrency): Figures {
  return compact({
    'People exposed': num(row.Population_Exposed_To_Any_Hazard),
    'Buildings exposed': num(row.Buildings_Exposed_To_Any_Hazard ?? row.Number_Exposed_Buildings),
    'Modelled damaged buildings': num(row.Damaged_Buildings ?? row.Number_Damaged_Buildings),
    [moneyLabel('Estimated economic damage', currency)]: money(row.Total_Loss, currency),
    [moneyLabel('Building loss', currency)]: money(row.Building_Loss, currency),
    'Max modelled wind gust (km/h)': num(row.Max_Wind_Gusts),
    'Evacuation centres': num(row.Total_Evacuation_Centres),
    'Total population': num(row.Total_Population),
  });
}

export function assessmentContextFigures(
  input: { national?: Row | null; regions: Row[]; sectors: Row[] },
  currency: DisplayCurrency
): Pick<AssistantContext, 'totals' | 'areas' | 'sectors'> {
  const named = (rows: Row[], key: string) =>
    rows
      .filter(row => typeof row[key] === 'string' && (row[key] as string).trim())
      .map(row => ({
        name: (row[key] as string).trim(),
        figures: assessmentFigures(row, currency),
      }));
  return {
    totals: input.national ? assessmentFigures(input.national, currency) : {},
    areas: named(input.regions, 'Region').slice(0, 250),
    sectors: named(input.sectors, 'Sector').slice(0, 60),
  };
}

/**
 * A hazard scenario's figures: its national totals and its loss by sector and asset type. Scenario losses
 * are national, so there are no area rows. Asset types are listed with the sectors, named "<sector>: <type>".
 */
export function scenarioContextFigures(
  summary: Record<string, unknown> | null,
  breakdown: HazardScenarioBreakdown | null,
  currency: DisplayCurrency
): Pick<AssistantContext, 'totals' | 'areas' | 'sectors'> {
  const totals = scenarioTotalsOf(summary);
  const lossLabel = moneyLabel('Estimated loss', currency);
  const row = (r: HazardScenarioBreakdown['sectors'][number]) =>
    compact({
      [lossLabel]: money(r.totalLoss, currency),
      'Assets exposed': r.exposedCount,
      [moneyLabel('Value exposed', currency)]: money(r.exposedValue, currency),
      'Average inundation depth (m)': r.averageInundationDepth,
    });
  return {
    totals: compact({
      [lossLabel]: money(totals?.totalLoss, currency),
      'People exposed': totals?.affectedPopulation ?? null,
    }),
    areas: [],
    sectors: [
      ...(breakdown?.sectors ?? []).map(r => ({ name: r.name, figures: row(r) })),
      ...(breakdown?.assetTypes ?? []).map(r => ({
        name: r.sector ? `${r.sector}: ${r.name}` : r.name,
        figures: row(r),
      })),
    ].slice(0, 60),
  };
}
