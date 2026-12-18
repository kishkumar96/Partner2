import {
  isExposedDanger,
  type ExposureArea,
  type ExposureTotals,
  type ForecastExposure,
  WIND_DANGER_ORDER,
} from './forecastExposure';

/** The framing every REF figure, export and screenshot carries. */
export const FORECAST_SIGNAL = 'Planning signal — exposure, not a damage estimate';

/** REF advisories are issued about every six hours; beyond this one may be superseded. */
export const STALE_AFTER_HOURS = 12;

export interface AdvisoryAge {
  hours: number;
  /** e.g. "5 hours ago", "3 days ago" */
  label: string;
  /** Old enough that a newer advisory has probably been issued */
  stale: boolean;
}

export function advisoryAge(
  issuedAt: string | null | undefined,
  now: number = Date.now()
): AdvisoryAge | null {
  if (!issuedAt) return null;
  const issued = Date.parse(issuedAt);
  if (!Number.isFinite(issued)) return null;
  const hours = Math.max(0, (now - issued) / 3_600_000);
  const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'} ago`;
  const label =
    hours < 1
      ? 'less than an hour ago'
      : hours < 48
        ? plural(Math.floor(hours), 'hour')
        : hours < 24 * 60
          ? plural(Math.floor(hours / 24), 'day')
          : plural(Math.floor(hours / (24 * 30)), 'month');
  return { hours, label, stale: hours > STALE_AFTER_HOURS };
}

export interface OperationalPriorities {
  /** Each null when unavailable (never a stand-in 0) */
  healthFacilities: number | null;
  schools: number | null;
  evacuationCentres: number | null;
  /** Exposed facilities that also sit in a mapped floodplain */
  facilitiesInFloodplain: number;
  populationInFloodplains: number | null;
  roadKm: number | null;
  /** The areas with the most people under forecast winds; areas whose count is unavailable come last */
  topAreas: Array<{
    name: string;
    people: number | null;
    winds: string | null;
    evacuationCentres: number | null;
  }>;
}

/** What responders act on: facilities, floodplain overlap and the worst-hit areas. */
export function operationalPriorities(exposure: ForecastExposure): OperationalPriorities {
  const national: ExposureArea | null = exposure.national;
  const exposed: ExposureTotals | undefined = national?.exposed;
  return {
    healthFacilities: exposed ? exposed.healthFacilities : null,
    schools: exposed ? exposed.schools : null,
    evacuationCentres: exposed ? exposed.evacuationCentres : null,
    facilitiesInFloodplain: exposure.facilities.filter(
      facility => facility.inFloodplain && isExposedDanger(facility.danger ?? '')
    ).length,
    populationInFloodplains: national ? national.populationInFloodplains : null,
    roadKm: exposed ? exposed.roadKm : null,
    topAreas: [...exposure.regions]
      .sort((a, b) => (b.exposed.population ?? -1) - (a.exposed.population ?? -1))
      .slice(0, 3)
      .map(area => ({
        name: area.name,
        people: area.exposed.population,
        winds: area.overallWinds,
        evacuationCentres: area.exposed.evacuationCentres,
      })),
  };
}

export interface ForecastExportMeta {
  eventName?: string;
  /** The dashboard's country, written on every row so merged files can be told apart */
  countryName?: string;
  /** Forecast track issue time */
  issuedAt?: string;
  /** Who issued the track (TC03) */
  trackAgency?: string | null;
  runCompletedAt?: string;
  exportedAt?: string;
}

const CSV_COLUMNS: Array<[string, (area: ExposureArea) => number | null]> = [
  ['people_exposed_to_forecast_winds', area => area.exposed.population],
  ['people_in_floodplains', area => area.populationInFloodplains],
  ['buildings_in_forecast_wind_zones', area => area.exposed.buildings],
  ['building_value_potentially_exposed_usd', area => area.exposed.buildingValue],
  ['road_km_exposed', area => area.exposed.roadKm],
  ['crop_value_potentially_exposed_usd', area => area.exposed.cropValue],
  ['health_facilities_exposed', area => area.exposed.healthFacilities],
  ['schools_exposed', area => area.exposed.schools],
  ['evacuation_centres_exposed', area => area.exposed.evacuationCentres],
];

/**
 * Added after the original columns, so a partner reading the file by position still gets the same first
 * columns. Track uncertainty is people and buildings NOT on the forecast track but within its error: they are
 * not in the exposed figures above, and the summary only footnotes them.
 */
const EXTRA_CSV_COLUMNS: Array<[string, (area: ExposureArea) => number | null]> = [
  ['strongest_wind_kmph', area => area.maxWindKmph],
  ['people_in_track_uncertainty', area => area.populationInTrackUncertainty],
  ['buildings_in_track_uncertainty', area => area.inTrackUncertainty.buildings],
];

/** Which `ExposureArea.quality` key explains a blank in each exported column */
const CSV_QUALITY_KEYS: Record<string, string> = {
  people_exposed_to_forecast_winds: 'exposed.population',
  people_in_floodplains: 'populationInFloodplains',
  buildings_in_forecast_wind_zones: 'exposed.buildings',
  building_value_potentially_exposed_usd: 'exposed.buildingValue',
  road_km_exposed: 'exposed.roadKm',
  crop_value_potentially_exposed_usd: 'exposed.cropValue',
  health_facilities_exposed: 'exposed.healthFacilities',
  schools_exposed: 'exposed.schools',
  evacuation_centres_exposed: 'exposed.evacuationCentres',
  people_in_track_uncertainty: 'populationInTrackUncertainty',
  buildings_in_track_uncertainty: 'inTrackUncertainty.buildings',
};

/** "health_facilities_exposed: missing; schools_exposed: invalid": why any blank cell in the row is blank */
function csvDataUnavailable(area: ExposureArea): string {
  return Object.entries(CSV_QUALITY_KEYS)
    .filter(([, key]) => area.quality?.[key])
    .map(([column, key]) => `${column}: ${area.quality[key]}`)
    .join('; ');
}

/**
 * Keeps up to two decimals (0.4 km of road must not export as 0). An unavailable value exports as an empty cell,
 * never 0: in a spreadsheet 0 reads as "none exposed" and a blank as "no value" (TD-016). The reason is in the
 * row's `data_unavailable` column.
 */
function csvNumber(value: number | null | undefined): string {
  return typeof value === 'number' && Number.isFinite(value)
    ? String(Number(value.toFixed(2)))
    : '';
}

/** An unknown wind speed stays blank, not 0: 0 km/h would read as no wind */
function csvOptionalNumber(value: number | null | undefined): string {
  return typeof value === 'number' && Number.isFinite(value) ? csvNumber(value) : '';
}

/** Rows for a forecast-exposure CSV: framing and provenance first, then one row per area. */
export function forecastCsvRows(
  exposure: ForecastExposure,
  meta: ForecastExportMeta = {}
): string[][] {
  const rows: string[][] = [
    [`Rapid Exposure Forecast: ${FORECAST_SIGNAL}`],
    ['event', meta.eventName ?? ''],
    ['country', meta.countryName ?? ''],
    ['forecast_track_issued', meta.issuedAt ?? ''],
    ['forecast_track_issued_by', meta.trackAgency || 'not recorded'],
    ['run_completed', meta.runCompletedAt || 'not recorded'],
    ['exported', meta.exportedAt ?? ''],
    [
      'empty_cells',
      'An empty cell means the value is unavailable, not zero: see the data_unavailable column',
    ],
    [],
    [
      'area',
      'area_code',
      'strongest_forecast_wind',
      ...CSV_COLUMNS.map(([name]) => name),
      'country',
      ...EXTRA_CSV_COLUMNS.map(([name]) => name),
      // Last, so a partner reading the file by position still gets the same columns before it
      'data_unavailable',
    ],
  ];
  // The country's strongest wind is the strongest of any of its areas. REF's national row can
  // carry a milder band ("Possible Gale Winds" while Mangaia and Mauke were "Gale Winds").
  const rank = (band: string | null | undefined) =>
    band ? (WIND_DANGER_ORDER as readonly string[]).indexOf(band) : -1;
  const strongest = [exposure.national?.overallWinds, ...exposure.regions.map(r => r.overallWinds)]
    .filter((band): band is string => !!band)
    .sort((a, b) => rank(b) - rank(a))[0];
  const areas: ExposureArea[] = [
    ...(exposure.national
      ? [{ ...exposure.national, overallWinds: strongest ?? exposure.national.overallWinds }]
      : []),
    ...exposure.regions,
  ];
  for (const area of areas) {
    rows.push([
      area.name,
      area.code ?? '',
      area.overallWinds ?? '',
      ...CSV_COLUMNS.map(([, pick]) => csvNumber(pick(area))),
      meta.countryName ?? '',
      ...EXTRA_CSV_COLUMNS.map(([name, pick]) =>
        name === 'strongest_wind_kmph' ? csvOptionalNumber(pick(area)) : csvNumber(pick(area))
      ),
      csvDataUnavailable(area),
    ]);
  }
  return rows;
}
