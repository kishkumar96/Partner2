import { isCoreBand, windKindForSpeed } from './windScale';
/**
 * Rapid Exposure Forecast (REF) results.
 *
 * REF runs on an official forecast track before landfall and reports what is
 * exposed to forecast winds (people, buildings, roads, facilities), not
 * modelled damage or loss. Its tables carry `Exposed_*` columns and no
 * `Total_Loss`, so the dashboard shows them as exposure instead of as a
 * damage assessment with every loss at zero.
 *
 * REF tables:
 *   total-exposed-by-country.csv  one national row
 *   regional-summary.csv          one row per province (plus a blank-region row
 *                                 for assets outside every province)
 *   total-by-windspeed.csv        one row per wind danger band
 *   total-by-track-distance.csv   one row per distance band from the track
 *   exposure-by-cluster.geojson   health facilities, schools and evacuation
 *                                 centres, each with its forecast wind
 *   wind-swaths.geojson           forecast wind band areas (map overlay)
 *   track-distance.geojson        distance rings around the track (overlay)
 *   floodplain-exposure.geojson   floodplains under forecast winds, with what's
 *                                 in each (overlay; large, loaded on demand)
 */

type Row = Record<string, unknown>;

/**
 * Why a measure has no value (see docs/EXPOSURE_DATA_SEMANTICS.md):
 *   missing         the column is absent, or the cell is null or blank
 *   invalid         NaN, infinite, not a number, or negative (no exposure measure can be negative)
 *   not-applicable  the source said so explicitly ("n/a")
 * A known zero is a value (0), not a reason.
 */
export type MeasureReason = 'missing' | 'invalid' | 'not-applicable' | 'not-in-inventory';

/**
 * Measures a country's exposure data does not hold, so REF's 0 for them means "none recorded", not
 * "none exposed". Cook Islands: Health_Facilties was 0 in every column of all 31 of its runs on the
 * shared API (checked 2026-12-22), while Samoa's and Tonga's runs all counted some, and Cook Islands
 * runs did count schools and evacuation centres. Remove an entry once the inventory has the facilities.
 */
export const NOT_IN_INVENTORY: Partial<Record<string, ReadonlyArray<keyof ExposureTotals>>> = {
  CK: ['healthFacilities'],
};

/**
 * One measure per field. `null` means the value is unavailable, never zero: a true zero is `0`. Why it is
 * unavailable is in the owning area's or band's `quality`.
 */
export interface ExposureTotals {
  population: number | null;
  buildings: number | null;
  residentialBuildings: number | null;
  nonresidentialBuildings: number | null;
  buildingValue: number | null;
  roadKm: number | null;
  roadValue: number | null;
  cropValue: number | null;
  infrastructureValue: number | null;
  evacuationCentres: number | null;
  healthFacilities: number | null;
  schools: number | null;
}

/**
 * Why each unavailable measure is unavailable, keyed `group.measure` (`exposed.healthFacilities`,
 * `inFloodplains.population`, ...) or by the scalar's own name (`populationInFloodplains`). A measure that is
 * known (including a known zero) has no entry.
 */
export type ExposureQuality = Record<string, MeasureReason>;

export interface ExposureArea {
  name: string;
  /** The area's id in REF's tables (Region_ID), for joining to map layers; national rows have none */
  code?: string | null;
  /**
   * The strongest forecast wind band reaching the area. REF's own `Overall_Winds` is the band most of the
   * area's assets fall in (RiskScape's `mode`), so a province with storm winds over one island can read
   * "Gale Winds"; where the area's sub-areas are known, the strongest of their bands is used instead.
   */
  overallWinds: string | null;
  /** REF's own label: the band most of the area's assets fall in */
  refOverallWinds?: string | null;
  /** How `overallWinds` was found: from the sub-areas ('strongest'), or REF's own label ('most-common') */
  windsBasis?: 'strongest' | 'most-common';
  minWindKmph: number | null;
  maxWindKmph: number | null;
  /** Under gale-force winds or stronger */
  exposed: ExposureTotals;
  /** Of what's exposed, the part in floodplains */
  inFloodplains: ExposureTotals;
  /** Not exposed on the forecast track but within its uncertainty */
  inTrackUncertainty: ExposureTotals;
  /** Everything in the area, exposed or not */
  total: ExposureTotals;
  totalPopulation: number | null;
  totalBuildings: number | null;
  populationInFloodplains: number | null;
  populationInTrackUncertainty: number | null;
  /** Why any measure above is unavailable; empty when every measure was read */
  quality: ExposureQuality;
}

export interface ExposedFacility {
  id: string;
  name: string;
  /** Health Facility, School or Evacuation Centre */
  asset: string;
  /** e.g. Hospital, Dispensary, Host household */
  useType: string;
  area: string;
  /** The larger area (province) the facility's area lies in, when the ids say; null otherwise */
  parentArea?: string | null;
  danger: string | null;
  windKmph: number | null;
  trackDistance: string;
  inFloodplain: boolean;
}

export interface ExposureBand {
  label: string;
  /** Wind speed in knots for danger bands, distance in km for track bands */
  value: number | null;
  totals: ExposureTotals;
  /** Why any measure in `totals` is unavailable, keyed by measure name */
  quality: ExposureQuality;
}

export interface ForecastExposure {
  national: ExposureArea | null;
  regions: ExposureArea[];
  /**
   * REF's blank-region row: assets that fall outside every area's boundary (Vila Central Hospital, on the
   * coast, is one). They are in the national totals, so the table shows them as their own row; null when the
   * row is absent or holds nothing.
   */
  outsideAreas?: ExposureArea | null;
  byWindDanger: ExposureBand[];
  byTrackDistance: ExposureBand[];
  facilities: ExposedFacility[];
  /** Map overlays */
  layers: {
    facilities: GeoJSON.FeatureCollection | null;
    windSwaths: GeoJSON.FeatureCollection | null;
    trackDistance: GeoJSON.FeatureCollection | null;
    /** The forecast track as a line: REF's own input track when the run kept it,
     * otherwise the track linked to the event. */
    cycloneTrack: GeoJSON.FeatureCollection | null;
    /** Where `cycloneTrack` came from */
    cycloneTrackSource: 'run' | 'event' | null;
    /** risk_information row to fetch floodplain-exposure from when shown */
    floodplainRowId: string | null;
    /** Layers received but not drawable, by data key, with the reason (e.g. coordinates in metres) */
    unreadable?: Record<string, string>;
  };
  /** Other countries the run also covers (a storm's footprint crosses borders); left out of every figure */
  neighbouringCountries?: string[];
}

/**
 * Danger bands from the least to the most severe, as REF names them. The one ordering every surface uses
 * (rules, headlines, tables, legends, exports). The ring of strongest winds is last: it is the storm's
 * core, and an area inside it is at least as exposed as any band around it.
 */
export const WIND_DANGER_ORDER = [
  'Not exposed',
  'Track Uncertainty',
  'Possible Gale Winds',
  'Gale Winds',
  'Possible Storm Winds',
  'Storm Winds',
  'Possible Hurricane Winds',
  'Hurricane Winds',
  'Radius of Maximum Winds',
] as const;

/** Every area name the map colours */
export const MAP_DANGER_NAMES = WIND_DANGER_ORDER;

/**
 * How severe an area's wind band is, as an index in WIND_DANGER_ORDER; -1 for a name that is not in it.
 *
 * Inside the ring of strongest winds the strength is the storm's own maximum wind, so with a speed the area
 * ranks as the definite band for it (120 km/h is Hurricane Winds, 70 km/h is Gale Winds), and below gale
 * force as Track Uncertainty. Without a speed it ranks as the core itself, the top: an unknown speed in
 * the core must not read as no exposure.
 */
export function windDangerRank(
  label: string | null | undefined,
  maxWindKmph?: number | null
): number {
  if (!label) return -1;
  const order = WIND_DANGER_ORDER as readonly string[];
  if (isCoreBand(label) && maxWindKmph != null && Number.isFinite(maxWindKmph)) {
    const kind = windKindForSpeed(maxWindKmph);
    return order.indexOf(
      kind ? `${kind[0].toUpperCase()}${kind.slice(1)} Winds` : 'Track Uncertainty'
    );
  }
  return order.indexOf(label);
}

const DANGER_COLORS: Record<string, string> = {
  'Not exposed': '#cbd5e1',
  'Track Uncertainty': '#a5b4fc',
  'Possible Gale Winds': '#fde68a',
  'Gale Winds': '#facc15',
  'Possible Storm Winds': '#fdba74',
  'Storm Winds': '#f97316',
  'Possible Hurricane Winds': '#f87171',
  'Hurricane Winds': '#b91c1c',
  'Radius of Maximum Winds': '#c026d3',
};

export function windDangerColor(danger: string | null | undefined): string {
  return (danger && DANGER_COLORS[danger]) || '#94a3b8';
}

/** Whether a band counts towards "exposed" totals (REF's own definition) */
export function isExposedDanger(danger: string): boolean {
  return danger !== 'Not exposed' && danger !== 'Track Uncertainty';
}

/**
 * One measure from a REF cell, classified (docs/EXPOSURE_DATA_SEMANTICS.md). Nothing is turned into 0: a value
 * that cannot be read is `null` with the reason, so the reader of the figure can be told.
 */
export function readMeasure(value: unknown): {
  value: number | null;
  reason: MeasureReason | null;
} {
  const unavailable = (reason: MeasureReason) => ({ value: null, reason });
  if (value === null || value === undefined) return unavailable('missing');
  if (typeof value === 'number') {
    return Number.isFinite(value) && value >= 0 ? { value, reason: null } : unavailable('invalid');
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed === '') return unavailable('missing');
    if (/^(n\/a|na|not applicable)$/i.test(trimmed)) return unavailable('not-applicable');
    const parsed = Number(trimmed.replace(/,/g, ''));
    return Number.isFinite(parsed) && parsed >= 0
      ? { value: parsed, reason: null }
      : unavailable('invalid');
  }
  return unavailable('invalid'); // a boolean, an object...
}

/** Whether a measure has a value (a known zero counts), as a type guard */
export function isKnown(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/** What to print for an unavailable measure: "n/a" when the source said so, otherwise a dash */
export function unavailableMark(reason: MeasureReason | undefined): string {
  return reason === 'not-applicable' ? 'n/a' : '—';
}

/** The words for why a measure is unavailable, for a tooltip */
export function unavailableWords(reason: MeasureReason | undefined): string {
  switch (reason) {
    case 'not-applicable':
      return 'Not applicable';
    case 'not-in-inventory':
      return 'No data: this country’s exposure data has none recorded, so the count is unknown, not zero';
    case 'invalid':
      return 'Data unavailable: the value in the source is not valid';
    default:
      return 'Data unavailable: the source has no value';
  }
}

/** A value that may legitimately be absent (a wind speed in a region with no wind): null when unreadable */
function optionalNum(value: unknown): number | null {
  return readMeasure(value).value;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/** REF spells "Facilities" as "Facilties"; accept both */
function field(row: Row, ...names: string[]): unknown {
  for (const name of names) {
    if (row[name] !== undefined) return row[name];
  }
  return undefined;
}

/** REF's column stem for each measure; Health "Facilties" is REF's spelling */
const MEASURE_STEMS: Record<keyof ExposureTotals, string[]> = {
  population: ['Population'],
  buildings: ['Buildings'],
  residentialBuildings: ['Residential_Buildings'],
  nonresidentialBuildings: ['Nonresidential_Buildings'],
  buildingValue: ['Building_Value'],
  roadKm: ['Road_km'],
  roadValue: ['Road_Value'],
  cropValue: ['Crop_Value'],
  infrastructureValue: ['Infrastructure_Value'],
  evacuationCentres: ['Evacuation_Centres'],
  healthFacilities: ['Health_Facilities', 'Health_Facilties'],
  schools: ['Schools'],
};

/**
 * Totals from columns named by a pattern, e.g. `Exposed_{stem}`. Each measure is classified (see `readMeasure`);
 * the reason a measure is unavailable is added to `quality` under `${group}.${measure}`.
 */
function totalsFrom(
  row: Row,
  quality: ExposureQuality,
  group: string,
  ...patterns: Array<(stem: string) => string>
): ExposureTotals {
  const totals = {} as ExposureTotals;
  for (const [measure, stems] of Object.entries(MEASURE_STEMS) as Array<
    [keyof ExposureTotals, string[]]
  >) {
    const names = stems.flatMap(stem => patterns.map(pattern => pattern(stem)));
    const read = readMeasure(field(row, ...names));
    totals[measure] = read.value;
    if (read.reason) quality[`${group}.${measure}`] = read.reason;
  }
  return totals;
}

/** One scalar (a headline column); its reason goes to `quality` under its own name */
function scalar(row: Row, quality: ExposureQuality, key: string, column: string): number | null {
  const read = readMeasure(row[column]);
  if (read.reason) quality[key] = read.reason;
  return read.value;
}

/** One REF exposure row (a province, or an area council from the run's features) as an area */
export function toArea(row: Row, name: string, codeFallback?: string | null): ExposureArea {
  const quality: ExposureQuality = {};
  return {
    name,
    code: text(row.Region_ID) || text(row['Region.ID']) || codeFallback || null,
    overallWinds: text(row.Overall_Winds) || null,
    minWindKmph: optionalNum(row.Min_WindSpeed_kmph),
    maxWindKmph: optionalNum(row.Max_WindSpeed_kmph),
    exposed: totalsFrom(row, quality, 'exposed', stem => `Exposed_${stem}`),
    inFloodplains: totalsFrom(row, quality, 'inFloodplains', stem => `${stem}_in_Floodplains`),
    // "Buildings_In_Track_Uncertainty" is capitalised in REF's output
    inTrackUncertainty: totalsFrom(
      row,
      quality,
      'inTrackUncertainty',
      stem => `${stem}_in_Track_Uncertainty`,
      stem => `${stem}_In_Track_Uncertainty`
    ),
    total: totalsFrom(row, quality, 'total', stem => `Total_${stem}`),
    totalPopulation: scalar(row, quality, 'totalPopulation', 'Total_Population'),
    totalBuildings: scalar(row, quality, 'totalBuildings', 'Total_Buildings'),
    populationInFloodplains: scalar(
      row,
      quality,
      'populationInFloodplains',
      'Population_in_Floodplains'
    ),
    populationInTrackUncertainty: scalar(
      row,
      quality,
      'populationInTrackUncertainty',
      'Population_in_Track_Uncertainty'
    ),
    quality,
  };
}

/** Area ids from a regional impacts layer, by lower-cased area name. First id wins for a repeated name. */
function areaIdsByName(
  collection: GeoJSON.FeatureCollection | null | undefined
): Map<string, string> {
  const ids = new Map<string, string>();
  for (const feature of collection?.features ?? []) {
    const props = (feature.properties ?? {}) as Row;
    const name = text(props['Region.Region']) || text(props.Region);
    const id = text(props['Region.ID']) || text(props.Region_ID);
    if (name && id && !ids.has(name.trim().toLowerCase())) ids.set(name.trim().toLowerCase(), id);
  }
  return ids;
}

/**
 * The parent area (province) of a sub-area (area council), from its id, for the countries whose ids say it.
 * Vanuatu's area council ids start with their province's: VU01 Torba ... VU06 Tafea. Other countries' REF ids
 * do not carry the parent, so their areas keep REF's own label.
 */
const PARENT_AREA_BY_ID_PREFIX: Array<[RegExp, string]> = [
  [/^VU01/i, 'torba'],
  [/^VU02/i, 'sanma'],
  [/^VU03/i, 'penama'],
  [/^VU04/i, 'malampa'],
  [/^VU05/i, 'shefa'],
  [/^VU06/i, 'tafea'],
];

export function parentAreaOf(subAreaId: string | null | undefined): string | null {
  if (!subAreaId) return null;
  const hit = PARENT_AREA_BY_ID_PREFIX.find(([pattern]) => pattern.test(subAreaId.trim()));
  return hit ? hit[1] : null;
}

/** The region (as named in the regions list) a sub-area id lies in, or null */
function parentNameOf(subAreaId: string | undefined, regions: ExposureArea[]): string | null {
  const parent = parentAreaOf(subAreaId);
  if (!parent) return null;
  return regions.find(area => area.name.trim().toLowerCase() === parent)?.name ?? null;
}

/** The strongest band among each parent area's sub-areas, by lower-cased parent name */
function strongestSubAreaBands(
  collection: GeoJSON.FeatureCollection | null | undefined
): Map<string, { label: string; maxWindKmph: number | null }> {
  const strongest = new Map<string, { label: string; maxWindKmph: number | null }>();
  for (const feature of collection?.features ?? []) {
    const props = (feature.properties ?? {}) as Row;
    const parent = parentAreaOf(text(props['Region.ID']) || text(props.Region_ID));
    const label = text(props.Overall_Winds);
    if (!parent || !label) continue;
    const maxWindKmph = optionalNum(props.Max_WindSpeed_kmph);
    const current = strongest.get(parent);
    if (
      !current ||
      windDangerRank(label, maxWindKmph) > windDangerRank(current.label, current.maxWindKmph)
    ) {
      strongest.set(parent, { label, maxWindKmph });
    }
  }
  return strongest;
}

/** The area labelled by the strongest band reaching it, when its sub-areas say so */
function withStrongestWinds(
  area: ExposureArea,
  sub: { label: string; maxWindKmph: number | null } | undefined
): ExposureArea {
  const own = area.overallWinds;
  if (!sub) return { ...area, refOverallWinds: own, windsBasis: 'most-common' };
  const stronger =
    windDangerRank(sub.label, sub.maxWindKmph) > windDangerRank(own, area.maxWindKmph);
  return {
    ...area,
    overallWinds: stronger ? sub.label : own,
    refOverallWinds: own,
    windsBasis: 'strongest',
  };
}

/**
 * A REF exposure table: exposure columns and no loss columns. Recognised by ANY `Exposed_*` column, not by one
 * particular column: a row whose population column is missing is still a REF row with an unavailable measure,
 * and must not be dropped as "not a REF row" (which would make its area, or the whole national row, disappear
 * and leave the remaining totals looking complete).
 */
export function isForecastExposureRow(row: Row | undefined | null): boolean {
  if (!row || typeof row !== 'object') return false;
  return (
    Object.keys(row).some(key => key.startsWith('Exposed_')) &&
    row.Total_Loss === undefined &&
    row.Population_Exposed_To_Any_Hazard === undefined
  );
}

/** REF labels the band beyond its furthest ring "Within km of track" in
 * some outputs and "200+ km away from track" in others */
export function normaliseTrackDistance(label: string): string {
  return /^within\s+km\b/i.test(label.trim()) ? 'Beyond 200 km of track' : label.trim();
}

/**
 * REF puts each asset in one ring, so a row is the band between the previous
 * ring and its own, not everyone within that distance. "Within 100km" read on
 * its own sounds cumulative, so name the range: "75–100 km from track".
 */
function trackDistanceBandLabel(
  band: { label: string; value?: number | null },
  previous?: { value?: number | null }
): string {
  if (band.value == null || previous?.value == null) return band.label;
  return `${previous.value}–${band.value} km from track`;
}

/**
 * A facility's name from REF's `Details`, which is "Name, Area" with either part sometimes empty:
 * ", Port Vila" (no name) and "Vaemauri, " (no area). Stray commas go; a facility with no name of its own
 * is called "Unnamed health facility".
 */
export function facilityName(details: string, asset: string, area: string): string {
  const parts = details
    .split(',')
    .map(part => part.trim())
    .filter(Boolean);
  // The area is repeated at the end of the name; it has its own column
  if (parts.length > 1 && area && parts[parts.length - 1].toLowerCase() === area.toLowerCase()) {
    parts.pop();
  }
  const name = parts.join(', ');
  if (!name || (area && name.toLowerCase() === area.toLowerCase())) {
    return `Unnamed ${asset.toLowerCase()}`;
  }
  return name;
}

function toFacilities(collection: GeoJSON.FeatureCollection | null | undefined): ExposedFacility[] {
  const dangerRank = (danger: string | null) =>
    danger ? (WIND_DANGER_ORDER as readonly string[]).indexOf(danger) : -1;
  return (collection?.features ?? [])
    .map((feature, index): ExposedFacility | null => {
      const props = (feature.properties ?? {}) as Row;
      const asset = text(props['exposure.Asset']) || text(props.ClusterType) || text(props.Asset);
      if (!asset) return null;
      const area = text(props.Region);
      return {
        id: String(index),
        name: facilityName(text(props['exposure.Details']) || text(props.Details), asset, area),
        asset,
        useType: text(props['exposure.UseType']) || text(props.UseType),
        area,
        danger: text(props.Danger) || null,
        windKmph: optionalNum(props.WindSpeed_kmph),
        trackDistance: normaliseTrackDistance(text(props.Track_distance)),
        inFloodplain: props.In_Floodplain === true || text(props.In_Floodplain) === 'true',
      };
    })
    .filter((facility): facility is ExposedFacility => facility !== null)
    .sort((a, b) => dangerRank(b.danger) - dangerRank(a.danger) || a.name.localeCompare(b.name));
}

const AREA_GROUPS = ['exposed', 'inFloodplains', 'inTrackUncertainty', 'total'] as const;

/** An area with the measures its country's data lacks made unknown, not zero (see NOT_IN_INVENTORY) */
function withoutUnrecorded(
  area: ExposureArea,
  measures: ReadonlyArray<keyof ExposureTotals>
): ExposureArea {
  if (measures.length === 0) return area;
  const quality = { ...area.quality };
  const next = { ...area, quality };
  for (const group of AREA_GROUPS) {
    const totals = { ...area[group] };
    for (const measure of measures) {
      totals[measure] = null;
      quality[`${group}.${measure}`] = 'not-in-inventory';
    }
    next[group] = totals;
  }
  return next;
}

function withoutUnrecordedInBand(
  band: ExposureBand,
  measures: ReadonlyArray<keyof ExposureTotals>
): ExposureBand {
  if (measures.length === 0) return band;
  const totals = { ...band.totals };
  const quality = { ...band.quality };
  for (const measure of measures) {
    totals[measure] = null;
    quality[`band.${measure}`] = 'not-in-inventory';
  }
  return { ...band, totals, quality };
}

export function buildForecastExposure(tables: {
  national: Row[];
  regional: Row[];
  byWindSpeed: Row[];
  byTrackDistance: Row[];
  facilities?: GeoJSON.FeatureCollection | null;
  windSwaths?: GeoJSON.FeatureCollection | null;
  trackDistance?: GeoJSON.FeatureCollection | null;
  cycloneTrack?: GeoJSON.FeatureCollection | null;
  /** The track linked to the event, used when the run kept no track of its own */
  eventTrack?: GeoJSON.FeatureCollection | null;
  floodplainRowId?: string | null;
  /** Layers received but not drawable, by data key, with the reason */
  unreadable?: Record<string, string>;
  /**
   * The regional impacts map layer. REF's summary table has no area id, but the layer's features carry
   * `Region.ID`, so the ids are read from it by area name (an export's area_code was empty on every row).
   */
  areaFeatures?: GeoJSON.FeatureCollection | null;
  /** Other countries the run's tables covered, already left out (see countryScope) */
  neighbouringCountries?: string[];
  /** The run's country, for the measures its exposure data lacks (NOT_IN_INVENTORY) */
  countryCode?: string;
}): ForecastExposure | null {
  const regionalRows = tables.regional.filter(isForecastExposureRow);
  const nationalRow = tables.national.find(isForecastExposureRow);
  if (!nationalRow && regionalRows.length === 0) return null;

  const idByArea = areaIdsByName(tables.areaFeatures);
  const strongestBySubArea = strongestSubAreaBands(tables.areaFeatures);
  const regions = regionalRows
    // The blank-region row holds assets outside every province
    .filter(row => text(row.Region) !== '')
    .map(row => toArea(row, text(row.Region), idByArea.get(text(row.Region).trim().toLowerCase())))
    .map(area => withStrongestWinds(area, strongestBySubArea.get(area.name.trim().toLowerCase())))
    // Most people first; an area whose count is unavailable sorts after every area with a known count
    .sort((a, b) => (b.exposed.population ?? -1) - (a.exposed.population ?? -1));

  const dangerRank = (label: string) => {
    const index = (WIND_DANGER_ORDER as readonly string[]).indexOf(label);
    return index === -1 ? -1 : index;
  };
  const byWindDanger = tables.byWindSpeed
    .filter(row => text(row.Danger))
    .map(row => {
      const quality: ExposureQuality = {};
      return {
        label: text(row.Danger),
        value: optionalNum(row.WindSpeed),
        totals: totalsFrom(row, quality, 'band', stem => stem),
        quality,
      };
    })
    .sort((a, b) => dangerRank(b.label) - dangerRank(a.label));

  const byTrackDistance = tables.byTrackDistance
    .filter(row => text(row.Track_distance))
    .map(row => {
      const quality: ExposureQuality = {};
      return {
        label: normaliseTrackDistance(text(row.Track_distance)),
        value: optionalNum(row.km),
        totals: totalsFrom(row, quality, 'band', stem => stem),
        quality,
      };
    })
    // Nearest first; the open-ended "200+ km" band has no km and goes last
    .sort((a, b) => (a.value ?? Infinity) - (b.value ?? Infinity))
    .map((band, index, bands) => ({
      ...band,
      label: trackDistanceBandLabel(band, bands[index - 1]),
    }));

  const blankRow = regionalRows.find(row => text(row.Region) === '');
  const outside = blankRow ? toArea(blankRow, 'Outside any area boundary') : null;
  const outsideAreas =
    outside && Object.values(outside.exposed).some(value => typeof value === 'number' && value > 0)
      ? outside
      : null;

  const unrecorded = (tables.countryCode && NOT_IN_INVENTORY[tables.countryCode]) || [];
  const area = (a: ExposureArea) => withoutUnrecorded(a, unrecorded);
  const band = (b: ExposureBand) => withoutUnrecordedInBand(b, unrecorded);
  const national = nationalRow
    ? toArea(nationalRow, text(nationalRow.Region) || text(nationalRow.Country) || 'National')
    : null;

  return {
    national: national ? area(national) : null,
    regions: regions.map(area),
    outsideAreas: outsideAreas ? area(outsideAreas) : null,
    byWindDanger: byWindDanger.map(band),
    byTrackDistance: byTrackDistance.map(band),
    facilities: toFacilities(tables.facilities).map(facility => ({
      ...facility,
      parentArea: parentNameOf(idByArea.get(facility.area.trim().toLowerCase()), regions),
    })),
    layers: {
      facilities: tables.facilities ?? null,
      windSwaths: tables.windSwaths ?? null,
      trackDistance: tables.trackDistance ?? null,
      cycloneTrack: tables.cycloneTrack ?? trackPointsToLine(tables.eventTrack),
      cycloneTrackSource: tables.cycloneTrack
        ? 'run'
        : trackPointsToLine(tables.eventTrack)
          ? 'event'
          : null,
      floodplainRowId: tables.floodplainRowId ?? null,
      unreadable: tables.unreadable,
    },
    neighbouringCountries: tables.neighbouringCountries ?? [],
  };
}

/** MapLibre fill colour for areas by their strongest forecast wind band */
export function windDangerColorExpression(): unknown[] {
  return [
    'match',
    ['coalesce', ['get', 'Overall_Winds'], ''],
    ...MAP_DANGER_NAMES.flatMap(danger => [danger, DANGER_COLORS[danger]]),
    windDangerColor(null),
  ];
}

/**
 * The area a map or table selection names: a province row, else an area
 * council from the run's regional-impacts features (matched by id or name).
 */
export function findExposureArea(
  exposure: ForecastExposure,
  features: GeoJSON.FeatureCollection | null | undefined,
  selection: string | null | undefined
): ExposureArea | null {
  if (!selection) return null;
  const wanted = selection.trim().toLowerCase();
  const region = exposure.regions.find(area => area.name.toLowerCase() === wanted);
  if (region) return region;
  for (const feature of features?.features ?? []) {
    const props = (feature.properties ?? {}) as Row;
    const id = String(props['Region.ID'] ?? props.Region_ID ?? '').toLowerCase();
    const name = text(props['Region.Region']) || text(props.Region);
    if (id === wanted || name.toLowerCase() === wanted) {
      return isForecastExposureRow(props) ? toArea(props, name || selection) : null;
    }
  }
  return null;
}

/**
 * A track delivered as points (an event's linked cyclone track) as one line,
 * so it can be drawn like the track REF keeps with a run. Null with fewer
 * than two points. A collection that already has line geometry is returned as is.
 */
export function trackPointsToLine(
  collection: GeoJSON.FeatureCollection | null | undefined
): GeoJSON.FeatureCollection | null {
  const features = collection?.features ?? [];
  if (
    features.some(f => f.geometry?.type === 'LineString' || f.geometry?.type === 'MultiLineString')
  ) {
    return collection ?? null;
  }
  const coordinates = features
    .filter(f => f.geometry?.type === 'Point')
    .map(f => (f.geometry as GeoJSON.Point).coordinates as [number, number])
    .filter(c => Number.isFinite(c[0]) && Number.isFinite(c[1]));
  if (coordinates.length < 2) return null;
  return {
    type: 'FeatureCollection',
    features: [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates } }],
  };
}

/** How far past the country's areas the track is still framed with them: about 550 km */
const TRACK_FRAME_MARGIN_DEG = 5;

function coordinatesOf(collection: GeoJSON.FeatureCollection): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  const walk = (value: unknown) => {
    if (!Array.isArray(value)) return;
    if (typeof value[0] === 'number' && typeof value[1] === 'number') {
      out.push([value[0], value[1]]);
      return;
    }
    value.forEach(walk);
  };
  const walkGeometry = (geometry: GeoJSON.Geometry | null) => {
    if (!geometry) return;
    if (geometry.type === 'GeometryCollection') geometry.geometries.forEach(walkGeometry);
    else walk((geometry as { coordinates?: unknown }).coordinates);
  };
  collection.features.forEach(feature => walkGeometry(feature.geometry));
  return out;
}

/**
 * What to frame when a forecast opens. The country's default view can sit well away from a
 * storm 100 km out, which reads as "no storm on the map"; but the whole track of a long-lived
 * storm spans thousands of kilometres and shrinks the islands to dots. So with the country's
 * areas known, frame them and the part of the track near them. Without, the forecast track,
 * else the wind swaths.
 */
export function forecastFocusCollection(
  exposure: Pick<ForecastExposure, 'layers'>,
  countryAreas?: GeoJSON.FeatureCollection | null
): GeoJSON.FeatureCollection | null {
  const { cycloneTrack, windSwaths } = exposure.layers;
  const storm = cycloneTrack?.features?.length
    ? cycloneTrack
    : windSwaths?.features?.length
      ? windSwaths
      : null;
  const areaPoints = countryAreas?.features?.length ? coordinatesOf(countryAreas) : [];
  if (areaPoints.length === 0) return storm;
  const lngs = areaPoints.map(([lng]) => lng);
  const lats = areaPoints.map(([, lat]) => lat);
  const [west, east] = [Math.min(...lngs), Math.max(...lngs)];
  const [south, north] = [Math.min(...lats), Math.max(...lats)];
  const near = storm
    ? coordinatesOf(storm).filter(
        ([lng, lat]) =>
          lng >= west - TRACK_FRAME_MARGIN_DEG &&
          lng <= east + TRACK_FRAME_MARGIN_DEG &&
          lat >= south - TRACK_FRAME_MARGIN_DEG &&
          lat <= north + TRACK_FRAME_MARGIN_DEG
      )
    : [];
  return {
    type: 'FeatureCollection',
    features: [
      ...countryAreas!.features,
      ...(near.length > 0
        ? [
            {
              type: 'Feature' as const,
              properties: {},
              geometry: { type: 'MultiPoint' as const, coordinates: near },
            },
          ]
        : []),
    ],
  };
}

/** The map features for one area, matched by id or name (case-insensitive). */
export function featuresForRegion(
  areaFeatures: GeoJSON.FeatureCollection | null | undefined,
  selectedRegion: string | null | undefined
): GeoJSON.FeatureCollection | null {
  const wanted = (selectedRegion ?? '').trim().toLowerCase();
  if (!wanted || !areaFeatures?.features?.length) return null;
  const features = areaFeatures.features.filter(feature => {
    const props = (feature.properties ?? {}) as Record<string, unknown>;
    return ['Region.ID', 'Region_ID', 'Region.Region', 'Region', 'region_name'].some(key => {
      const value = props[key];
      return (
        (typeof value === 'string' || typeof value === 'number') &&
        String(value).trim().toLowerCase() === wanted
      );
    });
  });
  return features.length > 0 ? { type: 'FeatureCollection', features } : null;
}
