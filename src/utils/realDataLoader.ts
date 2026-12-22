/**
 * Utility to load real data from the project data files
 */

import { SharedLoadCache } from '@/utils/sharedLoadCache';
import { buildAdvisoryReleases, type AdvisoryReleases } from '@/utils/advisoryReleases';
import { Event, RegionalImpact } from '@/types';
import type { RealDataLoadResult } from '@/types/realData';
import {
  loadCycloneForecastTrack,
  parseForecastPointsFromGeometry,
  type CycloneForecastPoint,
} from './cycloneAnimationLoader';
import { parseCSV } from './csvParser';
import { loadGeoJSON, loadTextData, type DataLoaderOptions } from './dataLoader';
import { COUNTRIES, CountryCode } from '@/types/thredds';
import { scopeBundleToCountry } from '@/utils/countryScope';
import { withoutProxyTrailingSlash } from '@/utils/partnerProxyPath';
import {
  createPartnerEventId,
  type EventRecord,
  getDefaultEventRecord,
  getLocalEventRecords,
  resolveActiveEventRecord,
  resolveEventRecords,
} from '@/data/eventRecords';
import {
  isPartnerApiEnabled,
  isPartnerApiCountryEnabled,
  isPartnerApiCountryStrict,
  mapCountryPartnerApis,
} from '@/services/partnerApiService';
import { getAreaId, getAreaName } from '@/utils/adminNormalization';
import { getConfiguredBasePath, prependBasePath } from '@/utils/basePath';
import type { HazardScenarioSelection, RealWMSLayer } from '@/data/realThreddsLayers';
import { MULTI_HAZARD_ID } from '@/utils/hazardLossScope';
import { noteComponentsAboveTotal } from '@/utils/lossTotals';
import { knownTotal } from '@/utils/lossFigures';
import { readLoss } from '@/utils/lossValue';
import { lossSeverity, overallSeverity, windSeverity } from '@/utils/severity';
import { coordinateProblem } from '@/utils/geojsonCoordinates';
import { isEventLossRow, legacyAssetFeatures, withLegacyImpactNames } from '@/utils/pdieOutputs';
import { buildForecastExposure } from '@/utils/forecastExposure';
import { previousAdvisory } from '@/utils/forecastComparison';
import { buildForecastTimeline } from '@/utils/forecastTimeline';
import {
  expandEventModelRuns,
  inferEventTrackId,
  linkEventRisksFromModelRuns,
  mapWithConcurrency,
  normalizeDateValue,
  normalizePartnerEventRecords,
  PARTNER_BY_ID_CONCURRENCY,
  prepareEventRows,
  riskRowModelRunId,
  scopeRiskRowsToEvent,
  withTrackAgencies,
} from '@/utils/partnerEvents';
import { listCountryCodes } from '@/config/registry';
import {
  loadZarrHazardLayers,
  mergeHazardLayers,
  zarrStoreUrls,
  zarrStoreUrlsForCountry,
} from '@/utils/hazardZarrCatalog';
import type { DataSource } from '@/utils/dataSourceLabel';
import { hazardZarrEnabled, parseHazardTileUrl } from '@/utils/hazardZarr';
import {
  loadBreakdownRows,
  loadScenarioRows,
  scenarioLossesBase,
  scenarioLossesBaseOf,
  selectScenarioRows,
} from '@/utils/scenarioLosses';

// ---------------------------------------------------------------------------
// Per-country public/ subdirectory paths (must match folder names under public/)
// ---------------------------------------------------------------------------
export const DATA_PATH: Record<CountryCode, string> = {
  VU: '/vanuatu',
  WS: '/samoa',
  TO: '/tonga',
  CK: '/cook-islands',
};

type CountryDataLogicalFile =
  | 'regional-impacts.geojson'
  | 'regional-impacts-by-sector.geojson'
  | 'exposure-by-cluster.geojson'
  | 'national-summary.csv'
  | 'impact-by-asset-type.csv'
  | 'impact-by-sector.csv'
  | 'regional-summary.csv'
  | 'regional-summary-by-sector.csv'
  | 'damaged-buildings.geojson'
  | 'damaged-roads.geojson';

const COUNTRY_DATA_FILE_OVERRIDES: Partial<
  Record<CountryCode, Partial<Record<CountryDataLogicalFile, string>>>
> = {
  // Tonga dataset currently ships with hashed filenames for some files.
  TO: {
    'regional-impacts.geojson': 'regional-impacts_efhScII.geojson',
    'regional-impacts-by-sector.geojson': 'regional-impacts-by-sector_zprEa4h.geojson',
    'national-summary.csv': 'national-summary_SCV3LWV.csv',
    'impact-by-sector.csv': 'impact-by-sector_XQWXONf.csv',
    'damaged-buildings.geojson': 'damaged-buildings_fn3Gn3X.geojson',
  },
};

export function getCountryDataFilePath(
  countryCode: CountryCode,
  logicalFile: CountryDataLogicalFile
): string {
  const basePath = DATA_PATH[countryCode];
  const resolvedFile = COUNTRY_DATA_FILE_OVERRIDES[countryCode]?.[logicalFile] ?? logicalFile;
  return appendDataVersion(`${basePath}/${resolvedFile}`);
}

function appendDataVersion(path: string): string {
  const version = process.env.NEXT_PUBLIC_DATA_VERSION ?? process.env.NEXT_PUBLIC_APP_VERSION;
  if (!version) {
    return path;
  }

  const separator = path.includes('?') ? '&' : '?';
  return `${path}${separator}v=${encodeURIComponent(version)}`;
}

const NEXT_PUBLIC_BASE_PATH = getConfiguredBasePath(
  process.env.NODE_ENV === 'production' ? '/partner2' : ''
);

function withBasePath(path: string): string {
  return prependBasePath(path, NEXT_PUBLIC_BASE_PATH);
}

// Rewrites an absolute middleware URL (e.g. from a partner_api response
// field) into a same-origin partner-proxy path, so the browser never talks
// to the middleware host directly. Uses string slicing rather than the URL
// API so any {z}/{x}/{y}-style template placeholders in the path survive
// unencoded.
function proxyPartnerApiUrl(url: string): string {
  const marker = '/partner_api/';
  const markerIndex = url.indexOf(marker);
  if (markerIndex === -1) {
    return url;
  }
  return withBasePath(`/api/partner-proxy${url.slice(markerIndex)}`);
}

/**
 * Deprecated compatibility export.
 * New event resolution should use event records from `src/data/eventRecords.ts`.
 */
export const COUNTRY_CYCLONE_CONFIG = Object.fromEntries(
  listCountryCodes().map(countryCode => {
    const eventRecord = getDefaultEventRecord(countryCode);
    return [
      countryCode,
      {
        trackFile: eventRecord.trackFile,
        forecastFile: eventRecord.forecastFile,
        eventId: eventRecord.id,
        eventName: eventRecord.name,
        eventDate: eventRecord.date,
        bbox: eventRecord.bbox,
        center: eventRecord.location,
      },
    ];
  })
) as Record<
  CountryCode,
  {
    trackFile?: string;
    forecastFile?: string;
    eventId: string;
    eventName: string;
    eventDate: string;
    bbox: [number, number, number, number];
    center: { lat: number; lng: number };
  }
>;

/**
 * Unwraps a LineString's longitude coordinates across the antimeridian.
 * When adjacent points differ by more than 180°, adjusts by ±360° to keep
 * the path continuous -prevents MapLibre from drawing a line across the globe.
 */
export function unwrapAntimeridianLine(coords: [number, number][]): [number, number][] {
  if (coords.length < 2) return coords;
  const result: [number, number][] = [[...coords[0]] as [number, number]];
  let offset = 0;
  for (let i = 1; i < coords.length; i++) {
    const prevUnwrapped = result[i - 1][0];
    const rawLon = coords[i][0];
    const currWithOffset = rawLon + offset;
    const diff = currWithOffset - prevUnwrapped;
    if (diff > 180) {
      offset -= 360;
    } else if (diff < -180) {
      offset += 360;
    }
    result.push([rawLon + offset, coords[i][1]]);
  }
  return result;
}

/**
 * Load cyclone track data from the geojson file.
 * Automatically unwraps antimeridian crossings so MapLibre renders
 * the track as a continuous line rather than a globe-spanning artifact.
 * @param options.trackFile - Full relative path to the track file (e.g. '/vanuatu/cyclone-track.geojson')
 */
export async function loadCycloneTrackData(
  options: DataLoaderOptions & { trackFile?: string } = {}
) {
  const { trackFile = '/vanuatu/cyclone-track.geojson', ...loaderOptions } = options;
  const { data } = await loadGeoJSON(appendDataVersion(trackFile), {
    cache: true,
    signal: loaderOptions.signal,
  });

  // Unwrap antimeridian crossings in LineString/MultiLineString geometries
  if (data) {
    const unwrapped = JSON.parse(JSON.stringify(data));
    for (const feature of unwrapped.features ?? []) {
      if (feature.geometry?.type === 'LineString') {
        feature.geometry.coordinates = unwrapAntimeridianLine(
          feature.geometry.coordinates as [number, number][]
        );
      } else if (feature.geometry?.type === 'MultiLineString') {
        feature.geometry.coordinates = (feature.geometry.coordinates as [number, number][][]).map(
          unwrapAntimeridianLine
        );
      }
    }
    return unwrapped;
  }
  return data;
}

function hasTrackGeometry(trackData: any): boolean {
  if (!trackData || !Array.isArray(trackData.features) || trackData.features.length === 0) {
    return false;
  }

  return trackData.features.some(
    (feature: any) =>
      feature?.geometry?.type === 'LineString' &&
      Array.isArray(feature?.geometry?.coordinates) &&
      feature.geometry.coordinates.length > 1
  );
}

export function buildCycloneTrackFromForecastPoints(forecastPoints: CycloneForecastPoint[]) {
  if (!forecastPoints || forecastPoints.length < 2) {
    return null;
  }

  const sortedPoints = [...forecastPoints].sort((a, b) => a.time.getTime() - b.time.getTime());
  const coordinates: [number, number][] = sortedPoints.map(point => [
    point.longitude,
    point.latitude,
  ]);

  if (coordinates.length < 2) {
    return null;
  }

  return {
    type: 'FeatureCollection' as const,
    features: [
      {
        type: 'Feature' as const,
        geometry: {
          type: 'LineString' as const,
          coordinates: unwrapAntimeridianLine(coordinates),
        },
        properties: {
          source: 'forecast_fallback',
        },
      },
    ],
  };
}

/**
 * Load regional impacts from geojson file (9.2MB - cached)
 */
export async function loadRegionalImpacts(
  options: DataLoaderOptions & { basePath?: string; countryCode?: CountryCode } = {}
) {
  const {
    basePath = '/vanuatu',
    countryCode,
    ...loaderOptions
  } = options as DataLoaderOptions & {
    basePath?: string;
    countryCode?: CountryCode;
  };
  const path = countryCode
    ? getCountryDataFilePath(countryCode, 'regional-impacts.geojson')
    : `${basePath}/regional-impacts.geojson`;
  const { data } = await loadGeoJSON(path, {
    cache: true,
    signal: loaderOptions.signal,
  });
  return data;
}

/**
 * Load regional impacts by sector from geojson file (2.6MB - cached)
 */
export async function loadRegionalImpactsBySector(
  options: DataLoaderOptions & { basePath?: string; countryCode?: CountryCode } = {}
) {
  const {
    basePath = '/vanuatu',
    countryCode,
    ...loaderOptions
  } = options as DataLoaderOptions & {
    basePath?: string;
    countryCode?: CountryCode;
  };
  const path = countryCode
    ? getCountryDataFilePath(countryCode, 'regional-impacts-by-sector.geojson')
    : `${basePath}/regional-impacts-by-sector.geojson`;
  const { data } = await loadGeoJSON(path, {
    cache: true,
    signal: loaderOptions.signal,
  });
  return data;
}

/**
 * Load exposure by cluster data
 */
export async function loadExposureByCluster(
  options: DataLoaderOptions & { basePath?: string; countryCode?: CountryCode } = {}
) {
  const {
    basePath = '/vanuatu',
    countryCode,
    ...loaderOptions
  } = options as DataLoaderOptions & {
    basePath?: string;
    countryCode?: CountryCode;
  };
  const path = countryCode
    ? getCountryDataFilePath(countryCode, 'exposure-by-cluster.geojson')
    : `${basePath}/exposure-by-cluster.geojson`;
  const { data } = await loadGeoJSON(path, {
    cache: true,
    signal: loaderOptions.signal,
  });
  return data;
}

// CSV parsing now handled by unified csvParser utility

/**
 * Load national summary CSV data
 */
export async function loadNationalSummary(
  options: DataLoaderOptions & { basePath?: string; countryCode?: CountryCode } = {}
) {
  const {
    basePath = '/vanuatu',
    countryCode,
    ...loaderOptions
  } = options as DataLoaderOptions & {
    basePath?: string;
    countryCode?: CountryCode;
  };
  const path = countryCode
    ? getCountryDataFilePath(countryCode, 'national-summary.csv')
    : `${basePath}/national-summary.csv`;
  const { data: csvText } = await loadTextData(path, {
    cache: true,
    signal: loaderOptions.signal,
  });
  return csvText ? parseCSV(csvText) : null;
}

/**
 * Load impact by asset type CSV data
 */
export async function loadImpactByAssetType(
  options: DataLoaderOptions & { basePath?: string; countryCode?: CountryCode } = {}
) {
  const {
    basePath = '/vanuatu',
    countryCode,
    ...loaderOptions
  } = options as DataLoaderOptions & {
    basePath?: string;
    countryCode?: CountryCode;
  };
  const path = countryCode
    ? getCountryDataFilePath(countryCode, 'impact-by-asset-type.csv')
    : `${basePath}/impact-by-asset-type.csv`;

  if (process.env.NODE_ENV !== 'production') {
    console.log(`[loadImpactByAssetType] Loading from ${path}`);
  }

  const { data: csvText } = await loadTextData(path, {
    cache: true,
    signal: loaderOptions.signal,
  });

  const parsed = csvText ? parseCSV(csvText) : null;

  if (process.env.NODE_ENV !== 'production') {
    console.log(
      `[loadImpactByAssetType] Loaded ${parsed ? (parsed as any[]).length : 0} rows from ${path}`
    );
  }

  return parsed;
}

/**
 * Load impact by sector CSV data
 */
export async function loadImpactBySector(
  options: DataLoaderOptions & { basePath?: string; countryCode?: CountryCode } = {}
) {
  const {
    basePath = '/vanuatu',
    countryCode,
    ...loaderOptions
  } = options as DataLoaderOptions & {
    basePath?: string;
    countryCode?: CountryCode;
  };
  const path = countryCode
    ? getCountryDataFilePath(countryCode, 'impact-by-sector.csv')
    : `${basePath}/impact-by-sector.csv`;

  if (process.env.NODE_ENV !== 'production') {
    console.log(`[loadImpactBySector] Loading from ${path}`);
  }

  const { data: csvText } = await loadTextData(path, {
    cache: true,
    signal: loaderOptions.signal,
  });

  const parsed = csvText ? parseCSV(csvText) : null;

  if (process.env.NODE_ENV !== 'production') {
    console.log(
      `[loadImpactBySector] Loaded ${parsed ? (parsed as any[]).length : 0} rows from ${path}`
    );
  }

  return parsed;
}

/**
 * Load regional summary CSV data
 */
export async function loadRegionalSummary(
  options: DataLoaderOptions & { basePath?: string; countryCode?: CountryCode } = {}
) {
  const {
    basePath = '/vanuatu',
    countryCode,
    ...loaderOptions
  } = options as DataLoaderOptions & {
    basePath?: string;
    countryCode?: CountryCode;
  };
  const path = countryCode
    ? getCountryDataFilePath(countryCode, 'regional-summary.csv')
    : `${basePath}/regional-summary.csv`;
  const { data: csvText } = await loadTextData(path, {
    cache: true,
    ...loaderOptions,
  });
  return csvText ? parseCSV(csvText) : null;
}

function normalizeRegionJoinValue(value: unknown): string {
  return String(value ?? '')
    .trim()
    .toLowerCase();
}

function getRegionJoinCandidates(record: Record<string, unknown>): string[] {
  return [record.Region_ID, record['Region.ID'], record.Region, record['Region.Region'], record.ID]
    .map(normalizeRegionJoinValue)
    .filter(Boolean);
}

export function enrichRegionalImpactsWithSummary(
  geojson: any,
  regionalSummary: Array<Record<string, unknown>> | null | undefined
) {
  if (!geojson?.features || !regionalSummary || regionalSummary.length === 0) {
    return geojson;
  }

  const summaryByKey = new Map<string, Record<string, unknown>>();
  regionalSummary.forEach(row => {
    getRegionJoinCandidates(row).forEach(key => {
      if (!summaryByKey.has(key)) {
        summaryByKey.set(key, row);
      }
    });
  });

  const enrichedFeatures = geojson.features.map((feature: any) => {
    const props = feature?.properties ?? {};
    const match = getRegionJoinCandidates(props)
      .map(key => summaryByKey.get(key))
      .find(Boolean);

    if (!match) {
      return feature;
    }

    return {
      ...feature,
      properties: {
        ...props,
        ...match,
      },
    };
  });

  return {
    ...geojson,
    features: enrichedFeatures,
  };
}

/**
 * Load regional summary by sector CSV data
 */
export async function loadRegionalSummaryBySector(
  options: DataLoaderOptions & { basePath?: string; countryCode?: CountryCode } = {}
) {
  const {
    basePath = '/vanuatu',
    countryCode,
    ...loaderOptions
  } = options as DataLoaderOptions & {
    basePath?: string;
    countryCode?: CountryCode;
  };
  const path = countryCode
    ? getCountryDataFilePath(countryCode, 'regional-summary-by-sector.csv')
    : `${basePath}/regional-summary-by-sector.csv`;
  const { data: csvText } = await loadTextData(path, {
    cache: true,
    signal: loaderOptions.signal,
  });
  return csvText ? parseCSV(csvText) : null;
}

/**
 * Calculate centroid of a polygon for display purposes
 */
function calculateCentroid(geometry: any): { lat: number; lng: number } {
  // Return default if geometry is undefined or null
  if (!geometry || !geometry.type) {
    console.warn('Invalid geometry provided to calculateCentroid');
    return { lat: -17.7333, lng: 168.3167 }; // Default to Vanuatu's center
  }

  try {
    // Handle MultiPolygon geometry
    if (geometry.type === 'MultiPolygon' && geometry.coordinates) {
      // Get first polygon's first ring's first coordinate as representative point
      const firstPolygon = geometry.coordinates[0];
      if (firstPolygon && firstPolygon[0] && firstPolygon[0][0]) {
        const [lng, lat] = firstPolygon[0][0];
        return { lat, lng };
      }
    }

    // Handle Polygon geometry
    if (geometry.type === 'Polygon' && geometry.coordinates) {
      const [lng, lat] = geometry.coordinates[0][0];
      return { lat, lng };
    }

    // Handle Point geometry
    if (geometry.type === 'Point' && geometry.coordinates) {
      const [lng, lat] = geometry.coordinates;
      return { lat, lng };
    }
  } catch (error) {
    console.warn('Error calculating centroid:', error);
  }

  // Default to Vanuatu's center
  return { lat: -17.7333, lng: 168.3167 };
}

/**
 * Map district ID to province ID based on Vanuatu Admin structure
 */
function getProvinceIdFromDistrictId(districtId: string): string {
  // District IDs follow pattern VU[01-06]xxx -> Province IDs VUT.[1-6]_1
  if (districtId.startsWith('VU01')) return 'VUT.6_1'; // Torba
  if (districtId.startsWith('VU02')) return 'VUT.3_1'; // Sanma
  if (districtId.startsWith('VU03')) return 'VUT.2_1'; // Penama
  if (districtId.startsWith('VU04')) return 'VUT.1_1'; // Malampa
  if (districtId.startsWith('VU05')) return 'VUT.4_1'; // Shefa
  if (districtId.startsWith('VU06')) return 'VUT.5_1'; // Tafea
  return 'unknown';
}

/**
 * Convert regional impacts GeoJSON to regional impact data
 * This creates RegionalImpact objects, NOT individual events
 */
export function convertRegionalImpactsToRegionalImpacts(
  geojson: any,
  eventId: string
): RegionalImpact[] {
  if (!geojson || !geojson.features) return [];

  const regionalImpacts: RegionalImpact[] = geojson.features
    .filter((feature: any) => {
      // GeoJSON spec permits null geometry (feature exists but has no spatial extent).
      // RiskScape outputs sometimes include summary/total rows as null-geometry features.
      // Silently skip these -they carry no renderable geometry.
      if (!feature || !feature.geometry || !feature.properties) {
        return false;
      }
      return true;
    })
    .map((feature: any, index: number) => {
      const props = feature.properties;
      const regionName = props['Region.Region'] || props.Region || `Region ${index + 1}`;
      const centroid = calculateCentroid(feature.geometry);
      const regionId = props['Region.ID'] || props.Region_ID || props.Region || `region-${index}`;

      const severity = windSeverity(props.Max_Wind_Gusts);

      return {
        id: `${eventId}-${regionId}`,
        eventId,
        regionId,
        regionName,
        regionType: 'district' as const,
        location: {
          lat: centroid.lat,
          lng: centroid.lng,
        },
        severity,
        severityBasis: 'wind',
        affectedPopulation: knownOrNull(props.Population_Exposed_To_Any_Hazard),
        economicDamage: knownOrNull(props.Total_Loss),
      } as RegionalImpact;
    });

  return regionalImpacts;
}

/** Features of a regional-impacts collection that cannot be drawn because they have no geometry */
export interface UnmappedFeatures {
  /** All features without geometry */
  count: number;
  /** With an area name: probably an area whose shape is missing, or a total row (the file does not say) */
  named: string[];
  /** With no area name or id: kept for validation, never added to area sums */
  unnamed: number;
  /** The sum of their known losses; null when none is known */
  knownLoss: number | null;
}

/**
 * Statistical records are separate from spatial ones. A feature without geometry cannot be mapped and is not
 * added to the area totals (it may be a national total row, which would double-count), but it is not dropped
 * silently: this reports how many there are, whether they are named, and the loss they carry, so the tables
 * and exports can say "N records could not be mapped" (TD-021C; shown in TD-021E).
 */
export function summariseUnmappedFeatures(geojson: unknown): UnmappedFeatures {
  const features = (geojson as { features?: unknown[] } | null)?.features;
  const result: UnmappedFeatures = { count: 0, named: [], unnamed: 0, knownLoss: null };
  const losses: Array<number | null> = [];
  for (const feature of Array.isArray(features) ? features : []) {
    const f = feature as { geometry?: unknown; properties?: Record<string, unknown> } | null;
    if (!f || !f.properties || f.geometry) continue;
    result.count += 1;
    const name = String(f.properties['Region.Region'] ?? f.properties.Region ?? '').trim();
    if (name) result.named.push(name);
    else result.unnamed += 1;
    losses.push(knownOrNull(f.properties.Total_Loss));
  }
  result.knownLoss = knownTotal(losses);
  return result;
}

/**
 * Expand events to regional-level entries for backward compatibility
 * with existing filter/visualization code that expects one entry per region
 *
 * @param events - Array of events (may have nested regionalImpacts)
 * @returns Expanded array with one entry per regional impact
 */
export function expandEventsToRegionalEntries(events: Event[]): Event[] {
  const expandedEvents: Event[] = [];

  events.forEach(event => {
    if (event.regionalImpacts && event.regionalImpacts.length > 0) {
      // Create event-like entry for each regional impact
      event.regionalImpacts.forEach(ri => {
        expandedEvents.push({
          ...event,
          id: ri.id,
          parentEventId: event.id,
          name: `${event.name} - ${ri.regionName}`,
          districtId: ri.regionId,
          // ri.regionId from regional-impacts GeoJSON is a province-level ID (e.g. "VUT.1_1").
          // getProvinceIdFromDistrictId() only works for admin2 VUxxxx IDs.
          provinceId: ri.regionId,
          sectorId: 'Infrastructure', // Default sector
          affectedPopulation: ri.affectedPopulation,
          economicDamage: ri.economicDamage,
          location: ri.location,
          severity: ri.severity,
          // Keep the aggregated totals for reference
          totalAffectedPopulation: ri.affectedPopulation,
          totalEconomicDamage: ri.economicDamage,
          affectedRegions: 1,
        } as Event);
      });
    } else {
      // No regional data, use event as-is
      expandedEvents.push(event);
    }
  });

  return expandedEvents;
}

/**
 * DEPRECATED: Old function for backward compatibility
 * Convert regional impacts GeoJSON to event data for the dashboard
 * @deprecated Use convertRegionalImpactsToRegionalImpacts and create single event instead
 */
export function convertRegionalImpactsToEvents(
  geojson: any,
  countryCode: CountryCode = 'VU'
): Event[] {
  if (!geojson || !geojson.features) return [];

  const cycloneConfig = COUNTRY_CYCLONE_CONFIG[countryCode] ?? COUNTRY_CYCLONE_CONFIG.VU;
  const cycloneLabel = cycloneConfig.eventName.replace(/^Tropical\s+/i, '');
  const events: Event[] = geojson.features
    .filter((feature: any) => {
      // Filter out features with invalid or missing geometry
      if (!feature || !feature.geometry || !feature.properties) {
        console.warn('Skipping feature with missing geometry or properties');
        return false;
      }
      return true;
    })
    .map((feature: any, index: number) => {
      const props = feature.properties;
      const regionName = props['Region.Region'] || props.Region || `Region ${index + 1}`;
      const centroid = calculateCentroid(feature.geometry);
      const regionId = props['Region.ID'] || props.Region_ID || props.Region || `region-${index}`;

      return {
        id: regionId,
        name: `${cycloneLabel} Impact - ${regionName}`,
        date: cycloneConfig.eventDate,
        hazardId: MULTI_HAZARD_ID,
        sectorId: 'Infrastructure', // Primary sector for regional aggregation
        districtId: regionId,
        // regionId from these files is a region/admin1 identifier, not a Vanuatu admin2 district ID.
        provinceId: regionId,
        location: {
          lat: centroid.lat,
          lng: centroid.lng,
        },
        severity: windSeverity(props.Max_Wind_Gusts),
        severityBasis: 'wind',
        affectedPopulation: knownOrNull(props.Population_Exposed_To_Any_Hazard),
        economicDamage: knownOrNull(props.Total_Loss),
        totalAffectedPopulation: knownOrNull(props.Population_Exposed_To_Any_Hazard),
        totalEconomicDamage: knownOrNull(props.Total_Loss),
        affectedRegions: 1,
        countryCode,
      } as Event;
    });

  return events;
}

/**
 * Convert regional impacts by sector GeoJSON to sector-specific event data
 * This creates separate events for each sector in each region
 */
export function convertRegionalImpactsBySectorToEvents(
  geojson: any,
  countryCode: CountryCode = 'VU',
  // The event these rows belong to, so selecting it in the Events filter
  // keeps them (defaults to the country's configured storm)
  parentEvent?: Pick<EventRecord, 'id' | 'date'>
): Event[] {
  if (!geojson || !geojson.features) return [];

  const cycloneConfig = COUNTRY_CYCLONE_CONFIG[countryCode] ?? COUNTRY_CYCLONE_CONFIG.VU;
  const cycloneLabel = cycloneConfig.eventName.replace(/^Tropical\s+/i, '');

  // Every sector the file names, in the order it first appears: a name this code has never seen is kept,
  // not dropped (TD-021D). "Unknown" is a sector like any other here (the model's own classification).
  const sectors: string[] = [];
  const sectorColumn = /^Sector\.(.+)\.(Loss|Number_Exposed_Buildings|Number_Damaged_Buildings)$/;
  for (const feature of geojson.features) {
    for (const key of Object.keys(feature?.properties ?? {})) {
      const name = sectorColumn.exec(key)?.[1];
      if (name && !sectors.includes(name)) sectors.push(name);
    }
  }
  const events: Event[] = [];

  geojson.features.forEach((feature: any, regionIndex: number) => {
    if (!feature || !feature.geometry || !feature.properties) {
      return;
    }

    const props = feature.properties;
    const regionName = props['Region'] || `Region ${regionIndex + 1}`;
    const regionId = props['ID'] || `region-${regionIndex}`;
    const centroid = calculateCentroid(feature.geometry);

    // Create an event for each sector that has data
    sectors.forEach(sector => {
      const sectorLossKey = `Sector.${sector}.Loss`;
      const sectorExposedKey = `Sector.${sector}.Number_Exposed_Buildings`;
      const sectorDamagedKey = `Sector.${sector}.Number_Damaged_Buildings`;

      // null when the file has no figure; never 0 for unavailable (TD-021C)
      const lossKnown = knownOrNull(props[sectorLossKey]);
      const exposedKnown = knownOrNull(props[sectorExposedKey]);
      const damagedKnown = knownOrNull(props[sectorDamagedKey]);

      // Only create event if there's actual damage or exposure
      if ((lossKnown ?? 0) > 0 || (exposedKnown ?? 0) > 0 || (damagedKnown ?? 0) > 0) {
        events.push({
          id: `${regionId}-${sector.toLowerCase()}`,
          parentEventId: parentEvent?.id ?? cycloneConfig.eventId,
          name: `${cycloneLabel} - ${regionName} (${sector})`,
          date: parentEvent?.date || cycloneConfig.eventDate,
          hazardId: MULTI_HAZARD_ID,
          sectorId: sector,
          districtId: regionId,
          // regionId from the GeoJSON IS a province-level ID (e.g. "VUT.1_1"), so use it directly.
          // getProvinceIdFromDistrictId() only works for admin2 VUxxxx IDs, not admin1 IDs.
          provinceId: regionId,
          location: {
            lat: centroid.lat,
            lng: centroid.lng,
          },
          severity: lossSeverity(lossKnown),
          severityBasis: 'loss',
          // The sector map carries no population. It is not estimated from building counts (the old
          // 4 people per exposed building was an unapproved assumption, not model output): unavailable.
          affectedPopulation: null,
          economicDamage: lossKnown,
          totalAffectedPopulation: null,
          totalEconomicDamage: lossKnown,
          affectedRegions: 1,
          countryCode,
        } as Event);
      }
    });
  });

  return events;
}

/**
 * Process exposure-by-cluster GeoJSON to extract asset statistics
 */
function processAssetExposureData(exposureByCluster: any) {
  if (!exposureByCluster || !exposureByCluster.features) return null;

  const assets = exposureByCluster.features.map((feature: any) => ({
    type: feature.properties.Asset || 'Unknown',
    useType: feature.properties.UseType || 'Unknown',
    details: feature.properties.Details || '',
    windGust: feature.properties.WindGust_kmph || 0,
    fluvialInundation: feature.properties.Fluvial_Inundation_m || 0,
    coastalInundation: feature.properties.Coastal_Inundation_m || 0,
    region: feature.properties.Admin1_Region || 'Unknown',
    district: feature.properties.Admin2_Region || 'Unknown',
    coordinates: feature.geometry.coordinates,
  }));

  // Calculate statistics by asset type
  const assetStats = {
    total: assets.length,
    byType: {} as Record<string, number>,
    criticalInfrastructure: {
      healthFacilities: 0,
      schools: 0,
      evacuationCenters: 0,
    },
    windExposure: {
      extreme: 0, // > 200 km/h
      high: 0, // 150-200 km/h
      moderate: 0, // 100-150 km/h
      low: 0, // < 100 km/h
    },
  };

  assets.forEach((asset: any) => {
    // Count by type
    assetStats.byType[asset.type] = (assetStats.byType[asset.type] || 0) + 1;

    // Count critical infrastructure
    if (asset.type === 'Health Facility') {
      assetStats.criticalInfrastructure.healthFacilities++;
    } else if (asset.type === 'School') {
      assetStats.criticalInfrastructure.schools++;
    } else if (asset.type === 'Evacuation Centre') {
      assetStats.criticalInfrastructure.evacuationCenters++;
    }

    // Count by wind exposure
    if (asset.windGust > 200) {
      assetStats.windExposure.extreme++;
    } else if (asset.windGust > 150) {
      assetStats.windExposure.high++;
    } else if (asset.windGust > 100) {
      assetStats.windExposure.moderate++;
    } else {
      assetStats.windExposure.low++;
    }
  });

  return { assets, stats: assetStats };
}

/**
 * Load all real data for the dashboard
 */
export interface RealDataLoadOptions {
  signal?: AbortSignal;
  includeDamagedAssets?: boolean;
  includeSupplementaryData?: boolean;
  /** Country to load data for. Defaults to 'VU' (Vanuatu). */
  countryCode?: CountryCode;
  selectedEventIds?: string[];
  dateRange?: {
    start?: string;
    end?: string;
  };
}

function toArrayPayload(payload: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(payload)) {
    return payload.filter(
      (item): item is Record<string, unknown> => !!item && typeof item === 'object'
    );
  }

  if (payload && typeof payload === 'object') {
    const record = payload as Record<string, unknown>;
    if (Array.isArray(record.results)) {
      return record.results.filter(
        (item): item is Record<string, unknown> => !!item && typeof item === 'object'
      );
    }
  }

  return [];
}

function toNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function buildCycloneTrackFromPartnerPayload(payload: unknown): GeoJSON.FeatureCollection | null {
  if (payload && typeof payload === 'object') {
    const direct = payload as { type?: string; features?: unknown[] };
    if (direct.type === 'FeatureCollection' && Array.isArray(direct.features)) {
      return payload as GeoJSON.FeatureCollection;
    }
  }

  const rows = toArrayPayload(payload);
  if (rows.length === 0) return null;

  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const geometry = row.geometry;
    if (
      geometry &&
      typeof geometry === 'object' &&
      (geometry as { type?: unknown }).type === 'FeatureCollection' &&
      Array.isArray((geometry as { features?: unknown[] }).features) &&
      (geometry as { features: unknown[] }).features.length > 0
    ) {
      const fc = geometry as GeoJSON.FeatureCollection;
      const hasLine = fc.features.some(
        f => f?.geometry?.type === 'LineString' || f?.geometry?.type === 'MultiLineString'
      );
      if (hasLine) return fc;

      // Partner API returns Point-per-timestep -synthesize a LineString for map rendering.
      const rawCoords = fc.features
        .filter(f => f?.geometry?.type === 'Point')
        .map(f => (f.geometry as GeoJSON.Point).coordinates as [number, number]);
      if (rawCoords.length > 1) {
        // Unwrap longitudes to handle antimeridian-crossing tracks (e.g. Harold: 157°E→170°W).
        const unwrappedLons: number[] = [rawCoords[0][0]];
        let offset = 0;
        for (let i = 1; i < rawCoords.length; i++) {
          const prev = unwrappedLons[i - 1];
          const raw = rawCoords[i][0];
          const candidate = raw + offset;
          const diff = candidate - prev;
          if (diff > 180) offset -= 360;
          else if (diff < -180) offset += 360;
          unwrappedLons.push(raw + offset);
        }
        const coords = rawCoords.map((c, i) => [unwrappedLons[i], c[1]] as [number, number]);
        const lineFeature: GeoJSON.Feature = {
          type: 'Feature',
          geometry: { type: 'LineString', coordinates: coords },
          properties: { source: 'partner_api' },
        };
        return { ...fc, features: [lineFeature, ...fc.features] };
      }
      return fc;
    }
  }

  const points: Array<{ lon: number; lat: number; timestamp?: string }> = [];

  rows.forEach(row => {
    const lon =
      toNumber(row.longitude) ?? toNumber(row.lon) ?? toNumber(row.lng) ?? toNumber(row.x);
    const lat = toNumber(row.latitude) ?? toNumber(row.lat) ?? toNumber(row.y);

    if (lon === null || lat === null) return;

    points.push({
      lon,
      lat,
      timestamp:
        (typeof row.timestamp === 'string' && row.timestamp) ||
        (typeof row.time === 'string' && row.time) ||
        (typeof row.date === 'string' && row.date) ||
        undefined,
    });
  });

  if (points.length === 0) return null;

  const pointFeatures: GeoJSON.Feature[] = points.map((point, index) => ({
    type: 'Feature',
    geometry: {
      type: 'Point',
      coordinates: [point.lon, point.lat],
    },
    properties: {
      source: 'partner_api',
      sequence: index,
      timestamp: point.timestamp,
    },
  }));

  const lineFeature: GeoJSON.Feature = {
    type: 'Feature',
    geometry: {
      type: 'LineString',
      coordinates: points.map(point => [point.lon, point.lat]),
    },
    properties: {
      source: 'partner_api',
    },
  };

  return {
    type: 'FeatureCollection',
    features: [lineFeature, ...pointFeatures],
  };
}

function filterPartnerRowsByIds(
  rows: Array<Record<string, unknown>>,
  ids: string[],
  fieldNames: string[]
): Array<Record<string, unknown>> {
  if (ids.length === 0) {
    return rows;
  }

  const idSet = new Set(ids);
  return rows.filter(row =>
    fieldNames.some(fieldName => {
      const rawValue = row[fieldName];
      if (typeof rawValue === 'number' && Number.isFinite(rawValue)) {
        return idSet.has(String(rawValue));
      }
      if (typeof rawValue === 'string' && rawValue.trim()) {
        return idSet.has(rawValue.trim());
      }
      return false;
    })
  );
}

function buildCycloneTrackFromPartnerPayloadForTrackIds(
  payload: unknown,
  trackIds: string[]
): GeoJSON.FeatureCollection | null {
  if (trackIds.length === 0) {
    return buildCycloneTrackFromPartnerPayload(payload);
  }

  const filteredRows = filterPartnerRowsByIds(toArrayPayload(payload), trackIds, ['id']);
  return buildCycloneTrackFromPartnerPayload(filteredRows);
}

function selectPartnerPrimaryEvent(
  payload: unknown,
  fallbackRows: Array<Record<string, unknown>> = []
): { name?: string; date?: string } | null {
  const events = toArrayPayload(payload);
  const first = events[0] ?? fallbackRows[0];
  if (!first) return null;

  const name =
    (typeof first.title === 'string' && first.title) ||
    (typeof first.cyclone_name === 'string' && first.cyclone_name) ||
    (typeof first.name === 'string' && first.name) ||
    (typeof first.event_name === 'string' && first.event_name) ||
    (typeof first.CycloneName === 'string' && first.CycloneName) ||
    undefined;
  const date =
    (typeof first.event_datetime === 'string' && first.event_datetime) ||
    (typeof first.issued_time === 'string' && first.issued_time) ||
    (typeof first.date === 'string' && first.date) ||
    (typeof first.event_date === 'string' && first.event_date) ||
    (typeof first.timestamp === 'string' && first.timestamp) ||
    undefined;

  return { name, date };
}

function normalizePartnerEvents(
  countryCode: CountryCode,
  payload: unknown,
  countryId?: number | null
): EventRecord[] {
  const rows = toArrayPayload(payload);
  const filtered =
    countryId != null ? rows.filter(row => toNumber(row.country) === countryId) : rows;
  return filtered.flatMap(row => normalizePartnerEventRecords(countryCode, row));
}

function createCountryScopedEventRecord(
  countryCode: CountryCode,
  eventMeta?: { name?: string; date?: string } | null
): EventRecord {
  const country = COUNTRIES[countryCode];
  return {
    id: createPartnerEventId(countryCode, eventMeta?.name || country.name, eventMeta?.date || ''),
    countryCode,
    name: eventMeta?.name || country.name,
    date: eventMeta?.date || '',
    hazardId: 'tropical-cyclone',
    location: { lat: country.center[1], lng: country.center[0] },
    bbox: [
      country.center[0] - 1,
      country.center[1] - 1,
      country.center[0] + 1,
      country.center[1] + 1,
    ],
    source: 'partner_api',
  };
}

type PartnerRiskDataKey =
  | 'regionalImpacts'
  | 'regionalImpactsBySector'
  | 'exposureByCluster'
  | 'nationalSummary'
  | 'impactByAsset'
  | 'impactBySector'
  | 'regionalSummary'
  | 'regionalSummaryBySector'
  | 'damagedBuildings'
  | 'damagedRoads'
  // Rapid Exposure Forecast tables (see utils/forecastExposure.ts)
  | 'forecastNational'
  | 'forecastByWindSpeed'
  | 'forecastByTrackDistance'
  | 'forecastWindSwaths'
  | 'forecastTrackDistance'
  | 'forecastCycloneTrack'
  | 'forecastFloodplain';

// `dataset_type` is supplied by current runners/importers. Keep filename
// detection below for legacy rows that predate the metadata contract.
const DATASET_TYPE_TO_RISK_KEY: Record<string, PartnerRiskDataKey> = {
  regional_impacts: 'regionalImpacts',
  regional_impacts_by_sector: 'regionalImpactsBySector',
  regional_summary: 'regionalSummary',
  regional_summary_by_sector: 'regionalSummaryBySector',
  impact_by_asset_type: 'impactByAsset',
  impact_by_sector: 'impactBySector',
  national_summary: 'nationalSummary',
  exposure_by_cluster: 'exposureByCluster',
  damaged_buildings: 'damagedBuildings',
  damaged_roads: 'damagedRoads',
  forecast_national: 'forecastNational',
  forecast_by_wind_speed: 'forecastByWindSpeed',
  forecast_by_track_distance: 'forecastByTrackDistance',
  forecast_wind_swaths: 'forecastWindSwaths',
  forecast_track_distance: 'forecastTrackDistance',
  forecast_cyclone_track: 'forecastCycloneTrack',
  forecast_floodplain: 'forecastFloodplain',
};

interface PartnerRiskBundle {
  /** Layers received but not used, with the reason (e.g. coordinates in metres) */
  unreadable: Partial<Record<PartnerRiskDataKey, string>>;
  regionalImpacts: GeoJSON.FeatureCollection | null;
  regionalImpactsBySector: GeoJSON.FeatureCollection | null;
  exposureByCluster: GeoJSON.FeatureCollection | null;
  nationalSummary: Array<Record<string, unknown>>;
  impactByAsset: Array<Record<string, unknown>>;
  impactBySector: Array<Record<string, unknown>>;
  regionalSummary: Array<Record<string, unknown>>;
  regionalSummaryBySector: Array<Record<string, unknown>>;
  damagedBuildings: GeoJSON.FeatureCollection | null;
  damagedRoads: GeoJSON.FeatureCollection | null;
  forecastNational: Array<Record<string, unknown>>;
  forecastByWindSpeed: Array<Record<string, unknown>>;
  forecastByTrackDistance: Array<Record<string, unknown>>;
  forecastWindSwaths: GeoJSON.FeatureCollection | null;
  forecastTrackDistance: GeoJSON.FeatureCollection | null;
  forecastCycloneTrack: GeoJSON.FeatureCollection | null;
  // Deferred like damaged buildings: only the row id comes with the list
  forecastFloodplain: GeoJSON.FeatureCollection | null;
  forecastFloodplainRowId: string | null;
  // The row's own id, captured even when defer_large_assets left its
  // geometry null -- lets a caller fetch that one row's full geometry on
  // demand (fetchPartnerRiskInformationGeometry) once its map overlay is
  // actually switched on, instead of every page load paying for it.
  damagedBuildingsRowId: string | null;
  damagedRoadsRowId: string | null;
  /** Other countries the run's tables also covered, left out of this dashboard (see countryScope) */
  neighbouringCountries?: string[];
  /** The run had results but none for this dashboard's country (see countryScope): say so, show nothing */
  noResultsForCountry?: boolean;
}

function createEmptyPartnerRiskBundle(): PartnerRiskBundle {
  return {
    unreadable: {},
    regionalImpacts: null,
    regionalImpactsBySector: null,
    exposureByCluster: null,
    nationalSummary: [],
    impactByAsset: [],
    impactBySector: [],
    regionalSummary: [],
    regionalSummaryBySector: [],
    damagedBuildings: null,
    damagedRoads: null,
    forecastNational: [],
    forecastByWindSpeed: [],
    forecastByTrackDistance: [],
    forecastWindSwaths: null,
    forecastTrackDistance: null,
    forecastCycloneTrack: null,
    forecastFloodplain: null,
    forecastFloodplainRowId: null,
    damagedBuildingsRowId: null,
    damagedRoadsRowId: null,
  };
}

function toObjectArray(value: unknown): Array<Record<string, unknown>> {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (item): item is Record<string, unknown> => !!item && typeof item === 'object'
  );
}

function filterPartnerRowsByCountryId(
  rows: Array<Record<string, unknown>>,
  countryId: number | null
): Array<Record<string, unknown>> {
  if (countryId === null) {
    return rows;
  }

  const rowsWithCountryField = rows.filter(row => row.country !== undefined);
  if (rowsWithCountryField.length === 0) {
    return rows;
  }

  return rowsWithCountryField.filter(row => toNumber(row.country) === countryId);
}

const uploadFilenameCache = new WeakMap<Record<string, unknown>, string>();

function getUploadFilename(row: Record<string, unknown>): string {
  const cached = uploadFilenameCache.get(row);
  if (cached !== undefined) return cached;
  const filename = parseUploadFilename(row);
  uploadFilenameCache.set(row, filename);
  return filename;
}

function parseUploadFilename(row: Record<string, unknown>): string {
  const uploadValue = typeof row.upload === 'string' ? row.upload : '';
  if (!uploadValue) return '';

  try {
    const parsed = new URL(uploadValue, 'http://localhost');
    const path = parsed.pathname || uploadValue;
    const filename = path.split('/').filter(Boolean).pop() || '';
    return filename.toLowerCase();
  } catch {
    return uploadValue.split('/').filter(Boolean).pop()?.toLowerCase() || '';
  }
}

function inferLogicalDatasetTypeFromFilename(filename: string): PartnerRiskDataKey | null {
  const lowered = filename.trim().toLowerCase();
  if (!lowered) return null;

  // PDIE 2026 outputs; the admin2 tables, population and features maps aren't drawn yet
  if (lowered.includes('event-loss-admin1-area-map')) return 'regionalImpacts';
  if (lowered.includes('event-loss-admin1-area-table')) return 'regionalSummary';
  if (lowered.includes('event-loss-table')) return 'nationalSummary';
  if (lowered.includes('event-loss-building-map')) return 'damagedBuildings';
  if (lowered.includes('event-loss-road-map')) return 'damagedRoads';
  if (lowered.includes('regional-impacts-by-sector')) return 'regionalImpactsBySector';
  if (lowered.includes('regional-impacts')) return 'regionalImpacts';
  if (lowered.includes('regional-summary-by-sector')) return 'regionalSummaryBySector';
  if (lowered.includes('regional-summary')) return 'regionalSummary';
  if (lowered.includes('impact-by-asset-type')) return 'impactByAsset';
  if (lowered.includes('impact-by-sector')) return 'impactBySector';
  if (lowered.includes('national-summary')) return 'nationalSummary';
  if (lowered.includes('exposure-by-cluster')) return 'exposureByCluster';
  if (lowered.includes('damaged-buildings')) return 'damagedBuildings';
  if (lowered.includes('damaged-roads')) return 'damagedRoads';
  if (lowered.includes('total-exposed-by-country')) return 'forecastNational';
  if (lowered.includes('total-by-windspeed')) return 'forecastByWindSpeed';
  if (lowered.includes('total-by-track-distance')) return 'forecastByTrackDistance';
  if (lowered.includes('wind-swaths')) return 'forecastWindSwaths';
  if (lowered.includes('track-distance')) return 'forecastTrackDistance';
  if (lowered.includes('cyclone-track')) return 'forecastCycloneTrack';
  if (lowered.includes('floodplain-exposure')) return 'forecastFloodplain';

  return null;
}

function parseCreatedAtTimestamp(value: unknown): number {
  if (typeof value !== 'string' || !value.trim()) {
    return Number.NEGATIVE_INFINITY;
  }

  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? timestamp : Number.NEGATIVE_INFINITY;
}

function extractFeatureCollectionFromValue(value: unknown): GeoJSON.FeatureCollection | null {
  if (
    value &&
    typeof value === 'object' &&
    (value as { type?: unknown }).type === 'FeatureCollection' &&
    Array.isArray((value as { features?: unknown[] }).features)
  ) {
    return value as GeoJSON.FeatureCollection;
  }

  return null;
}

function inferPartnerRiskKey(
  row: Record<string, unknown>,
  geometryValue: unknown
): PartnerRiskDataKey | null {
  const datasetType =
    typeof row.dataset_type === 'string' ? row.dataset_type.trim().toLowerCase() : '';
  if (datasetType && DATASET_TYPE_TO_RISK_KEY[datasetType]) {
    return DATASET_TYPE_TO_RISK_KEY[datasetType];
  }
  const filename = getUploadFilename(row);
  const inferredFromFilename = inferLogicalDatasetTypeFromFilename(filename);
  if (inferredFromFilename) return inferredFromFilename;

  // Title field is a secondary signal -useful when the upload path uses a
  // hashed or non-standard filename (e.g. "regional-impacts_abc123.geojson").
  const title = typeof row.title === 'string' ? row.title.trim() : '';
  if (title) {
    const inferredFromTitle = inferLogicalDatasetTypeFromFilename(title);
    if (inferredFromTitle) return inferredFromTitle;
  }

  const featureCollection = extractFeatureCollectionFromValue(geometryValue);
  if (featureCollection) {
    const sample = featureCollection.features?.[0]?.properties;
    if (!sample || typeof sample !== 'object') {
      return null;
    }

    const record = sample as Record<string, unknown>;
    if (record.Asset !== undefined || record.UseType !== undefined) {
      return 'exposureByCluster';
    }
    if (
      record['Sector.Education.Loss'] !== undefined ||
      record['Sector.Infrastructure.Loss'] !== undefined
    ) {
      return 'regionalImpactsBySector';
    }
    if (
      record.Region !== undefined ||
      record['Region.Region'] !== undefined ||
      record.Population_Exposed_To_Any_Hazard !== undefined
    ) {
      if (record.Wind_Loss !== undefined || record.Building_Type !== undefined) {
        return 'damagedBuildings';
      }
      if (record.road_type !== undefined || record.Road_Type !== undefined) {
        return 'damagedRoads';
      }
      return 'regionalImpacts';
    }
  }

  const rows = toObjectArray(geometryValue);
  if (rows.length === 0) return null;
  const sample = rows[0];
  if (sample.Region !== undefined && sample.Sector !== undefined) return 'regionalSummaryBySector';
  if (sample.Region !== undefined) return 'regionalSummary';
  if (sample.Asset !== undefined || sample.Asset_Type !== undefined) return 'impactByAsset';
  if (sample.Sector !== undefined) return 'impactBySector';
  if (
    sample.Country !== undefined ||
    sample.Total_Population !== undefined ||
    sample.Damaged_Buildings !== undefined
  ) {
    return 'nationalSummary';
  }

  return null;
}

function mergePartnerRiskBundle(
  bundle: PartnerRiskBundle,
  key: PartnerRiskDataKey,
  geometryValue: unknown
): PartnerRiskBundle {
  const next = { ...bundle };

  if (
    key === 'regionalImpacts' ||
    key === 'regionalImpactsBySector' ||
    key === 'exposureByCluster' ||
    key === 'damagedBuildings' ||
    key === 'damagedRoads' ||
    key === 'forecastWindSwaths' ||
    key === 'forecastTrackDistance' ||
    key === 'forecastCycloneTrack' ||
    key === 'forecastFloodplain'
  ) {
    const featureCollection = extractFeatureCollectionFromValue(geometryValue);
    const problem = featureCollection ? coordinateProblem(featureCollection) : null;
    if (featureCollection && problem) {
      // Drawing it would paint nothing and say nothing: leave it out and say why
      console.warn(`Not drawing ${key}: ${problem}`);
      next.unreadable = { ...next.unreadable, [key]: problem };
      return next;
    }
    if (featureCollection && !next[key]) {
      next[key] = (
        key === 'regionalImpacts' || key === 'regionalImpactsBySector'
          ? noteComponentsAboveTotal(featureCollection)
          : featureCollection
      ) as never;
    }
    return next;
  }

  const rows = toObjectArray(geometryValue);
  if (rows.length > 0 && next[key].length === 0) {
    next[key] = rows as never;
  }
  return next;
}

export function extractPartnerRiskBundle(
  riskRows: Array<Record<string, unknown>>
): PartnerRiskBundle {
  const merged = riskRows.reduce((bundle, row) => {
    const key = inferPartnerRiskKey(row, row.geometry);
    if (!key) return bundle;
    // A floodplain row the server could not compute geometry for (its file is missing or empty, or
    // the row is a stray) has nothing to draw. Counting it would offer a floodplain layer that can
    // only fail, so it is left out; a country or run with no floodplain data simply has no layer.
    if (key === 'forecastFloodplain' && row.geometry_computed === false) return bundle;
    const next = mergePartnerRiskBundle(bundle, key, row.geometry);
    const rowId = typeof row.id === 'number' || typeof row.id === 'string' ? String(row.id) : null;
    if (key === 'damagedBuildings' && !next.damagedBuildingsRowId && rowId) {
      return { ...next, damagedBuildingsRowId: rowId };
    }
    if (key === 'damagedRoads' && !next.damagedRoadsRowId && rowId) {
      return { ...next, damagedRoadsRowId: rowId };
    }
    if (key === 'forecastFloodplain' && !next.forecastFloodplainRowId && rowId) {
      return { ...next, forecastFloodplainRowId: rowId };
    }
    return next;
  }, createEmptyPartnerRiskBundle());
  return withLegacyImpactNames(merged);
}

function dedupePartnerRiskRows(
  rows: Array<Record<string, unknown>>
): Array<Record<string, unknown>> {
  const latestByDataset = new Map<PartnerRiskDataKey, Record<string, unknown>>();
  const passthroughRows: Array<Record<string, unknown>> = [];

  rows.forEach(row => {
    const filename = getUploadFilename(row);
    const datasetType = inferLogicalDatasetTypeFromFilename(filename);

    if (!datasetType) {
      // If upload is missing or unrecognized, don't let it override known datasets.
      passthroughRows.push(row);
      return;
    }

    const current = latestByDataset.get(datasetType);
    const rowCreatedAt = parseCreatedAtTimestamp(row.created_at);
    const currentCreatedAt = current
      ? parseCreatedAtTimestamp(current.created_at)
      : Number.NEGATIVE_INFINITY;

    if (!current || rowCreatedAt >= currentCreatedAt) {
      latestByDataset.set(datasetType, row);
    }
  });

  return [...latestByDataset.values(), ...passthroughRows];
}

function extractPartnerRegionalSummaryRows(
  riskRows: Array<Record<string, unknown>>
): Array<Record<string, unknown>> {
  for (const row of riskRows) {
    const geometryRows = toObjectArray(row.geometry);
    if (geometryRows.length === 0) continue;

    const sample = geometryRows[0];
    const hasRegion = typeof sample.Region === 'string' && sample.Region.length > 0;
    const hasSummarySignals =
      sample.Total_Population !== undefined ||
      sample.Population_Exposed_To_Any_Hazard !== undefined ||
      sample.Damaged_Buildings !== undefined;

    if (hasRegion && hasSummarySignals) {
      return geometryRows;
    }
  }

  return [];
}

/** A feature that sums an area (province, district) rather than describing one asset */
function isAreaTotalFeature(props: Record<string, unknown>): boolean {
  return (
    isEventLossRow(props) ||
    'Region.ID' in props ||
    'Region.Region' in props ||
    'Region_ID' in props ||
    'Total_Loss_All_Sectors' in props
  );
}

export function extractPartnerImpactByAssetRows(
  riskRows: Array<Record<string, unknown>>
): Array<Record<string, unknown>> {
  const assetTotals = new Map<
    string,
    {
      totalLoss: number;
      totalValue: number;
      damagedCount: number;
      exposedCount: number;
    }
  >();

  for (const row of riskRows) {
    if (!row.geometry || typeof row.geometry !== 'object') continue;
    const geometry = row.geometry as { type?: unknown; features?: unknown[] };
    if (geometry.type !== 'FeatureCollection' || !Array.isArray(geometry.features)) continue;

    for (const feature of geometry.features) {
      if (!feature || typeof feature !== 'object') continue;
      const properties = (feature as { properties?: unknown }).properties;
      if (!properties || typeof properties !== 'object') continue;

      const props = properties as Record<string, unknown>;
      // Area totals (a regional impacts map) are not assets: adding them counted every area's loss a
      // second time on top of its buildings and roads (TC Lola: $34.68M against $25.34M)
      if (isAreaTotalFeature(props)) continue;
      const asset =
        (typeof props.Asset === 'string' && props.Asset.trim()) ||
        (typeof props.asset === 'string' && props.asset.trim()) ||
        // PDIE asset maps name the layer an asset came from: Building, Road
        (typeof props.Input_Layer === 'string' && props.Input_Layer.trim()) ||
        'Unknown';
      const totalLoss =
        toNumber(props.Total_Loss) ?? toNumber(props.Loss) ?? toNumber(props.Wind_Loss) ?? 0;
      const totalValue =
        toNumber(props.Total_Exposed_Value) ??
        toNumber(props.Value) ??
        toNumber(props.Exposure) ??
        0;

      if (!assetTotals.has(asset)) {
        assetTotals.set(asset, {
          totalLoss: 0,
          totalValue: 0,
          damagedCount: 0,
          exposedCount: 0,
        });
      }

      const aggregate = assetTotals.get(asset)!;
      aggregate.totalLoss += totalLoss;
      aggregate.totalValue += totalValue;
      aggregate.exposedCount += 1;
      if (totalLoss > 0) {
        aggregate.damagedCount += 1;
      }
    }
  }

  return Array.from(assetTotals.entries()).map(([asset, aggregate]) => ({
    Asset: asset,
    Number_Damaged: aggregate.damagedCount,
    Number_Exposed: aggregate.exposedCount,
    Total_Loss: aggregate.totalLoss,
    Total_Exposed_Value: aggregate.totalValue,
    // No wind, fluvial or coastal columns: the damaged-asset features carry one loss per asset and no hazard
    // split, so none is invented (it used to set wind to the whole loss and flood to 0, TD-021A).
  }));
}

/**
 * Does this table have a known loss in any row? A known zero is a loss figure: an event the model says
 * caused no loss must not be replaced by another source's rows (TD-021C). Only a table with no known loss
 * at all (absent, empty, every figure missing or invalid) falls back to the other source.
 */
export function hasKnownLoss(rows: unknown): boolean {
  if (!Array.isArray(rows)) return false;
  return rows.some(row => {
    if (!row || typeof row !== 'object') return false;
    return readLoss((row as Record<string, unknown>).Total_Loss).status === 'known';
  });
}

/** Where a loss table came from: the repository's files, or the partner API's rows */
export type LossTableSource = 'file' | 'partner_api' | 'partner_api_derived';

/**
 * Where a table's rows actually came from. The partner API's rows are used whenever it has any; the
 * repository file is read only when it has none (and the country is not API-only). Undefined for an empty
 * table: there is nothing to attribute.
 */
export function lossTableOrigin(
  partnerRows: ReadonlyArray<unknown>,
  used: unknown
): 'file' | 'partner_api' | undefined {
  if (partnerRows.length > 0) return 'partner_api';
  return Array.isArray(used) && used.length > 0 ? 'file' : undefined;
}

/** Only the tables that have an origin, so a later load pass never erases an earlier one with undefined */
export function definedSources(
  sources: Record<string, LossTableSource | undefined>
): Record<string, LossTableSource> {
  return Object.fromEntries(
    Object.entries(sources).filter((entry): entry is [string, LossTableSource] => !!entry[1])
  );
}

/**
 * A national row built from the regional rows, with coverage (TD-021A, L-11). A field is the sum of the
 * regions that have a known figure, `null` when none has one (never 0), and `Data_Gaps` says, per field, how
 * many regions had one: a partial sum is labelled partial, and a region with no figure is not a zero.
 */
export function buildNationalSummaryFromRegionalRows(
  regionalRows: Array<Record<string, unknown>>
): Array<Record<string, unknown>> {
  if (regionalRows.length === 0) return [];

  const gaps: Record<string, { known: number; of: number }> = {};
  const known = (field: string): number[] => {
    const values = regionalRows
      .map(row => readLoss(row[field]))
      .filter(value => value.status === 'known')
      .map(value => (value.status === 'known' ? value.value : 0));
    if (values.length < regionalRows.length)
      gaps[field] = { known: values.length, of: regionalRows.length };
    return values;
  };
  const sum = (field: string): number | null => {
    const values = known(field);
    return values.length > 0 ? values.reduce((total, value) => total + value, 0) : null;
  };
  const max = (field: string): number | null => {
    const values = known(field);
    return values.length > 0 ? Math.max(...values) : null;
  };

  const row: Record<string, unknown> = {
    Region: 'National',
    Total_Loss: sum('Total_Loss'),
    Total_Population: sum('Total_Population'),
    Population_Exposed_To_Any_Hazard: sum('Population_Exposed_To_Any_Hazard'),
    Total_Buildings: sum('Total_Buildings'),
    Damaged_Buildings: sum('Damaged_Buildings'),
    Exposed_Households: sum('Exposed_Households'),
    Total_Households: sum('Total_Households'),
    Damaged_Road_km: sum('Damaged_Road_km'),
    Total_Road_km: sum('Total_Road_km'),
    Crop_Loss: sum('Crop_Loss'),
    Total_Crop_Value: sum('Total_Crop_Value'),
    Max_Wind_Gusts: max('Max_Wind_Gusts'),
    Total_Exposed_Value_To_Any_Hazard: sum('Total_Exposed_Value_To_Any_Hazard'),
    Total_Value: sum('Total_Value'),
  };
  if (Object.keys(gaps).length > 0) row.Data_Gaps = gaps;
  return [row];
}

function normalizeRegionalSummaryContract(
  rows: Array<Record<string, unknown>>
): Array<Record<string, unknown>> {
  return rows
    .filter(row => row && typeof row === 'object')
    .map(row => {
      const areaId = getAreaId(row);
      const areaName = getAreaName(row);

      return {
        ...row,
        areaId,
        areaName,
        Region_ID: row.Region_ID ?? areaId,
        Region: row.Region ?? areaName,
      };
    });
}

/**
 * Partner API answers kept for this page session. Switching mode or event reloads everything,
 * and without this every switch downloaded the country's risk data again (about 5.6 MB for the
 * Cook Islands, twice on first load). Kept as text and parsed on each use so no caller can
 * change another's copy; only in the browser, and not under tests, which fake fetch per test.
 */
const PARTNER_RESPONSE_TTL_MS = 5 * 60_000;
/** Damaged-building geometry can be 30 MB; holding that twice costs more than fetching it again */
const PARTNER_RESPONSE_CACHE_MAX_CHARS = 12_000_000;
const partnerResponseCache = new Map<string, { at: number; body: string }>();
/**
 * API paths that answered 404 in this session. The shared API has no risk_scenario tables, so
 * without this every scenario switch asked again, logged two or three 404s, and only then read
 * the published copy on Wasabi.
 */
const missingPartnerPaths = new Set<string>();

function partnerPathOf(url: string): string {
  try {
    return new URL(url, 'http://local').pathname.replace(/\/+$/, '');
  } catch {
    return url;
  }
}

function partnerResponseCacheEnabled(): boolean {
  return typeof window !== 'undefined' && process.env.NODE_ENV !== 'test';
}

/**
 * A `shouldRead` for a batch of by-id reads: false for a large body whose size an earlier one in
 * the batch already had. The shared API holds some uploads twice (the same 8.5 MB damaged-buildings
 * file under three ids); the rows are collapsed to one afterwards anyway, so the repeats are not
 * worth downloading and parsing. A response without a known size is always read.
 */
export function skipRepeatedLargeBodies(minBytes = 1_000_000): (response: Response) => boolean {
  const seen = new Set<string>();
  return response => {
    const size =
      response.headers.get('x-upstream-content-length') ?? response.headers.get('content-length');
    if (!size || !(Number(size) >= minBytes)) return true;
    if (seen.has(size)) return false;
    seen.add(size);
    return true;
  };
}

async function fetchPartnerCollection(
  url: string,
  signal?: AbortSignal,
  shouldRead?: (response: Response) => boolean
): Promise<unknown> {
  if (!partnerResponseCacheEnabled())
    return fetchPartnerCollectionUncached(url, signal, shouldRead);
  if (missingPartnerPaths.has(partnerPathOf(url))) return null;
  const hit = partnerResponseCache.get(url);
  if (hit && Date.now() - hit.at < PARTNER_RESPONSE_TTL_MS) return JSON.parse(hit.body);
  // A read with its own skip rule cannot be shared: another caller's rule may want the body
  if (shouldRead) return fetchAndCache(url, signal, shouldRead);
  // One download per URL at a time (TC15): the background read of the other mode and a switch to it
  // made while that read is still running share it. The shared read is not tied to any caller's signal,
  // so one caller giving up does not cancel it for the others; each caller stops waiting on its own.
  let shared = partnerRequestsInFlight.get(url);
  if (!shared) {
    shared = fetchAndCache(url, undefined, undefined).finally(() =>
      partnerRequestsInFlight.delete(url)
    );
    partnerRequestsInFlight.set(url, shared);
  }
  const payload = await untilAborted(shared, signal);
  return payload === undefined ? null : JSON.parse(JSON.stringify(payload));
}

const partnerRequestsInFlight = new Map<string, Promise<unknown>>();

/** The promise's value, or undefined as soon as the signal aborts */
export function untilAborted<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T | undefined> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.resolve(undefined);
  return new Promise(resolve => {
    const onAbort = () => resolve(undefined);
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      value => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      () => {
        signal.removeEventListener('abort', onAbort);
        resolve(undefined);
      }
    );
  });
}

async function fetchAndCache(
  url: string,
  signal: AbortSignal | undefined,
  shouldRead: ((response: Response) => boolean) | undefined
): Promise<unknown> {
  const payload = await fetchPartnerCollectionUncached(url, signal, shouldRead);
  // A failed or aborted request answers null; asking again later is right for those
  if (payload != null && !signal?.aborted) {
    const body = JSON.stringify(payload);
    if (body.length <= PARTNER_RESPONSE_CACHE_MAX_CHARS) {
      partnerResponseCache.set(url, { at: Date.now(), body });
    }
  }
  return payload;
}

async function fetchPartnerCollectionUncached(
  url: string,
  signal?: AbortSignal,
  shouldRead?: (response: Response) => boolean
): Promise<unknown> {
  const normalizePartnerProxyUrl = (nextUrl: string): string => {
    if (typeof window === 'undefined') {
      return nextUrl;
    }

    try {
      const parsed = new URL(nextUrl, window.location.origin);
      if (parsed.origin === window.location.origin) {
        return parsed.toString();
      }

      if (parsed.pathname.startsWith('/partner_api/') || parsed.pathname.startsWith('/media/')) {
        const proxiedPath = `/api/partner-proxy${parsed.pathname}${parsed.search}`;
        return window.location.origin + withBasePath(proxiedPath);
      }

      return nextUrl;
    } catch {
      return nextUrl;
    }
  };

  // One request that never answers must not hold the whole country on "Loading…" (Samoa sat there
  // for about a minute): each one gives up after PARTNER_REQUEST_TIMEOUT_MS and counts as failed
  const timed = withRequestTimeout(signal, PARTNER_REQUEST_TIMEOUT_MS);
  signal = timed.signal;
  try {
    const response = await fetch(withoutProxyTrailingSlash(normalizePartnerProxyUrl(url)), {
      signal,
      cache: 'no-store',
    });
    if (!response.ok) {
      if (response.status === 404 && partnerResponseCacheEnabled()) {
        missingPartnerPaths.add(partnerPathOf(url));
      }
      return null;
    }
    if (shouldRead && !shouldRead(response)) {
      void response.body?.cancel().catch(() => undefined);
      return null;
    }

    const payload = await response.json();
    if (Array.isArray(payload)) {
      return payload;
    }

    if (!payload || typeof payload !== 'object') {
      return payload;
    }

    const record = payload as {
      results?: unknown[];
      next?: string | null;
    };

    if (!Array.isArray(record.results)) {
      return payload;
    }

    const results = [...record.results];
    let nextUrl = typeof record.next === 'string' ? record.next : null;
    let safetyCounter = 0;

    while (nextUrl && safetyCounter < 20) {
      safetyCounter += 1;

      try {
        const nextResponse = await fetch(normalizePartnerProxyUrl(nextUrl), {
          signal,
          cache: 'no-store',
        });
        if (!nextResponse.ok) {
          break;
        }
        const nextPayload = await nextResponse.json();
        if (!nextPayload || typeof nextPayload !== 'object') {
          break;
        }
        const nextRecord = nextPayload as {
          results?: unknown[];
          next?: string | null;
        };
        if (Array.isArray(nextRecord.results)) {
          results.push(...nextRecord.results);
        }
        nextUrl = typeof nextRecord.next === 'string' ? nextRecord.next : null;
      } catch {
        // Keep the successfully fetched pages instead of failing the entire partner-data load.
        break;
      }
    }

    return results;
  } catch {
    return null;
  } finally {
    timed.clear();
  }
}

/** How long one read from the partner API may take (every page of a list, bodies included) before it counts as failed */
export const PARTNER_REQUEST_TIMEOUT_MS = 60_000;

/** A signal that aborts when `outer` does or after `ms`; `clear` stops the timer */
export function withRequestTimeout(
  outer: AbortSignal | undefined,
  ms: number
): { signal: AbortSignal; clear: () => void } {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (outer?.aborted) controller.abort();
  outer?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(abort, ms);
  return {
    signal: controller.signal,
    clear: () => {
      clearTimeout(timer);
      outer?.removeEventListener('abort', abort);
    },
  };
}

/**
 * Where a country's published scenario-loss files are, for an API with no `risk_scenario`: the
 * folder beside the Zarr store its `hazard_information` pointer row names. Null when there is no
 * such row, or when reading from the bucket directly is switched off.
 */
function scenarioLossesBaseFor(
  countryCode: CountryCode,
  countryId: number | null,
  hazardUrl: string,
  signal?: AbortSignal
): Promise<string | null> {
  if (!hazardZarrEnabled()) return Promise.resolve(null);
  return scenarioLossesBaseOf(countryCode, async () =>
    scenarioLossesBase(
      zarrStoreUrlsForCountry(
        toArrayPayload(await fetchPartnerCollection(hazardUrl, signal)),
        countryId
      )
    )
  );
}

// RiskScenario rows carry no product label of their own (tc/combined/
// historical_tcs/...) -- only their parent RiskInformation's title does,
// following the exact naming import_ck_risk_scenarios.py used when
// ingesting them ("CK {product} national impact[ + AAL]"). This is
// currently CK-specific since CK is the only country with RiskScenario
// data ingested.
function matchesHazardScenarioProduct(riskInformationTitle: unknown, product: string): boolean {
  return (
    typeof riskInformationTitle === 'string' && riskInformationTitle.startsWith(`CK ${product} `)
  );
}

/**
 * Looks up the national-level RiskScenario row (loss/exposure totals) for
 * the currently-selected hazard scenario, so the risk/impact summary can
 * match whichever SLR x return-period/event is shown on the map instead of
 * always showing one fixed, scenario-independent figure.
 */
export async function fetchHazardScenarioRiskSummary(
  countryCode: CountryCode,
  scenario: HazardScenarioSelection,
  signal?: AbortSignal
): Promise<Record<string, unknown> | null> {
  try {
    const mapping = await mapCountryPartnerApis(countryCode);
    if (mapping.countryId === null || !mapping.scopedUrls) {
      return null;
    }

    const params = new URLSearchParams({
      slr_scenario_m: String(scenario.slrScenarioM),
      is_annual_average_loss: 'false',
    });
    if (scenario.returnPeriodYears !== null) {
      params.set('return_period_years', String(scenario.returnPeriodYears));
    }
    if (scenario.eventLabel !== null) {
      params.set('event_label', scenario.eventLabel);
    }

    const url = `${mapping.scopedUrls.risk_scenario}&${params.toString()}`;
    const payload = await fetchPartnerCollection(url, signal);
    let results = toArrayPayload(payload);

    if (results.length === 0) {
      const base = await scenarioLossesBaseFor(
        countryCode,
        mapping.countryId,
        mapping.scopedUrls.hazard_information,
        signal
      );
      const published = base ? await loadScenarioRows(base, countryCode, signal) : null;
      results = published ? selectScenarioRows(published, scenario) : [];
    }

    return (
      results.find(row =>
        matchesHazardScenarioProduct(row.risk_information_title, scenario.product)
      ) ?? null
    );
  } catch {
    return null;
  }
}

export interface HazardScenarioCurvePoint {
  slrScenarioM: number;
  returnPeriodYears: number;
  totalLoss: number;
  exposedPopulation: number | null;
}

/** A probabilistic product's loss for every return period and SLR, plus its annual average loss. */
export interface HazardScenarioCurve {
  points: HazardScenarioCurvePoint[];
  annualAverageLoss: Array<{ slrScenarioM: number; totalLoss: number }>;
}

/**
 * Fetches every risk_scenario row of one product (risk_information parent),
 * for drawing its loss exceedance curve. Returns null for event-based
 * products (no return periods) or when the request fails.
 */
export async function fetchHazardScenarioCurve(
  countryCode: CountryCode,
  riskInformationId: number,
  signal?: AbortSignal
): Promise<HazardScenarioCurve | null> {
  try {
    const mapping = await mapCountryPartnerApis(countryCode);
    if (!mapping.scopedUrls) {
      return null;
    }
    const params = new URLSearchParams({ risk_information: String(riskInformationId) });
    let rows = toArrayPayload(
      await fetchPartnerCollection(`${mapping.scopedUrls.risk_scenario}&${params}`, signal)
    );
    if (rows.length === 0) {
      const base = await scenarioLossesBaseFor(
        countryCode,
        mapping.countryId,
        mapping.scopedUrls.hazard_information,
        signal
      );
      const published = base ? await loadScenarioRows(base, countryCode, signal) : null;
      rows = (published ?? []).filter(row => toNumber(row.risk_information) === riskInformationId);
    }

    const points: HazardScenarioCurvePoint[] = [];
    const annualAverageLoss: HazardScenarioCurve['annualAverageLoss'] = [];
    rows.forEach(row => {
      const slrScenarioM = toNumber(row.slr_scenario_m);
      const totalLoss = toNumber(row.total_loss);
      if (slrScenarioM === null || totalLoss === null) return;
      const returnPeriodYears = toNumber(row.return_period_years);
      if (row.is_annual_average_loss === true) {
        annualAverageLoss.push({ slrScenarioM, totalLoss });
      } else if (returnPeriodYears !== null) {
        points.push({
          slrScenarioM,
          returnPeriodYears,
          totalLoss,
          exposedPopulation: toNumber(row.exposed_population),
        });
      }
    });
    if (points.length === 0) {
      return null;
    }
    points.sort(
      (a, b) => a.slrScenarioM - b.slrScenarioM || a.returnPeriodYears - b.returnPeriodYears
    );
    annualAverageLoss.sort((a, b) => a.slrScenarioM - b.slrScenarioM);
    return { points, annualAverageLoss };
  } catch {
    return null;
  }
}

/** One sector's or asset type's share of a hazard scenario's national loss. */
export interface HazardScenarioBreakdownRow {
  name: string;
  /** Asset-type rows: the sector the asset type belongs to; '' for sector rows */
  sector: string;
  /** null when the row has no usable loss (never 0 for unavailable) */
  totalLoss: number | null;
  /** Asset-type rows only */
  exposedCount: number | null;
  exposedValue: number | null;
  averageInundationDepth: number | null;
}

export interface HazardScenarioBreakdown {
  sectors: HazardScenarioBreakdownRow[];
  assetTypes: HazardScenarioBreakdownRow[];
}

/**
 * Fetches a scenario's loss by sector and by asset type (RiskScenarioBreakdown
 * rows of the risk_scenario row fetchHazardScenarioRiskSummary returned).
 * Returns null when the scenario has no breakdown or the request fails.
 */
export async function fetchHazardScenarioBreakdown(
  countryCode: CountryCode,
  riskScenarioId: number,
  signal?: AbortSignal
): Promise<HazardScenarioBreakdown | null> {
  try {
    const mapping = await mapCountryPartnerApis(countryCode);
    const base = mapping.endpoints.resource.risk_scenario_breakdown;
    const toRow = (row: Record<string, unknown>): HazardScenarioBreakdownRow => ({
      name: typeof row.name === 'string' ? row.name : 'Unknown',
      sector: typeof row.sector === 'string' ? row.sector : '',
      totalLoss: knownOrNull(row.total_loss),
      exposedCount: toNumber(row.exposed_count),
      exposedValue: toNumber(row.exposed_value),
      averageInundationDepth: toNumber(row.average_inundation_depth),
    });
    const fetchDimension = async (dimension: 'sector' | 'asset_type') => {
      const params = new URLSearchParams({
        risk_scenario: String(riskScenarioId),
        dimension,
        page_size: '200',
      });
      return toArrayPayload(await fetchPartnerCollection(`${base}?${params}`, signal)).map(toRow);
    };

    let [sectors, assetTypes] = await Promise.all([
      fetchDimension('sector'),
      fetchDimension('asset_type'),
    ]);
    if (sectors.length === 0 && assetTypes.length === 0 && mapping.scopedUrls) {
      const bucket = await scenarioLossesBaseFor(
        countryCode,
        mapping.countryId,
        mapping.scopedUrls.hazard_information,
        signal
      );
      const scenarios = bucket ? await loadScenarioRows(bucket, countryCode, signal) : null;
      const owner = scenarios?.find(row => toNumber(row.id) === riskScenarioId);
      const productId = owner ? toNumber(owner.risk_information) : null;
      const published =
        bucket && productId !== null
          ? await loadBreakdownRows(bucket, countryCode, productId, riskScenarioId, signal)
          : null;
      const ofDimension = (dimension: string) =>
        (published ?? []).filter(row => row.dimension === dimension).map(toRow);
      sectors = ofDimension('sector');
      assetTypes = ofDimension('asset_type');
    }
    if (sectors.length === 0 && assetTypes.length === 0) {
      return null;
    }
    const byLoss = (a: HazardScenarioBreakdownRow, b: HazardScenarioBreakdownRow) =>
      (b.totalLoss ?? -1) - (a.totalLoss ?? -1) || a.name.localeCompare(b.name);
    return { sectors: sectors.sort(byLoss), assetTypes: assetTypes.sort(byLoss) };
  } catch {
    return null;
  }
}

/**
 * The shown event's risk rows, read one by one: the only way to ask the shared API for
 * some rows without the whole table. Other events' rows are read when they are shown.
 */
/**
 * One risk_information row by id, without the damaged-buildings / damaged-roads / floodplain geometry.
 * That geometry is tens of MB (Vanuatu's buildings: 51,756 features, 34 MB of JSON) and is only drawn
 * once its overlay is switched on, which fetches the row again in full (fetchPartnerRiskInformationGeometry,
 * a plain read of the same row). A server that does not know the parameter ignores it and sends everything,
 * as before.
 */
export function riskRowByIdUrl(riskInformationUrl: string, rowId: string | number): string {
  return `${riskInformationUrl}${rowId}/?defer_geometry=true`;
}

async function fetchEventRiskRowsById(
  riskInformationUrl: string,
  eventRecords: EventRecord[],
  selectedEventIds: string[],
  countryCode: CountryCode,
  dateRange: { start?: string; end?: string } | undefined,
  signal?: AbortSignal
): Promise<Array<Record<string, unknown>>> {
  if (eventRecords.length === 0) return [];
  const active = resolveActiveEventRecord(countryCode, eventRecords, selectedEventIds, dateRange);
  const shouldRead = skipRepeatedLargeBodies();
  const rows = await mapWithConcurrency(
    active.backendRiskIds ?? [],
    PARTNER_BY_ID_CONCURRENCY,
    rowId => fetchPartnerCollection(riskRowByIdUrl(riskInformationUrl, rowId), signal, shouldRead)
  );
  return rows.flatMap(asDetailRow);
}

/** A detail endpoint's answer (`.../{id}/`) as a one-row list, or none. */
function asDetailRow(payload: unknown): Array<Record<string, unknown>> {
  return payload && typeof payload === 'object' && !Array.isArray(payload) && 'id' in payload
    ? [payload as Record<string, unknown>]
    : [];
}

/**
 * Fetches one risk_information row's full geometry by id, bypassing the
 * defer_large_assets exclusion the list endpoint applies (the retrieve
 * endpoint doesn't take that param, so it always returns full geometry).
 * Used to load damaged-buildings/damaged-roads on demand -- once their map
 * overlay is switched on -- instead of on every page load.
 */
export async function fetchPartnerRiskInformationGeometry(
  countryCode: CountryCode,
  rowId: string,
  signal?: AbortSignal
): Promise<GeoJSON.FeatureCollection | null> {
  try {
    const mapping = await mapCountryPartnerApis(countryCode);
    if (mapping.countryId === null) {
      return null;
    }

    const url = `${mapping.endpoints.resource.risk_information}${rowId}/`;
    const payload = await fetchPartnerCollection(url, signal);
    if (!payload || typeof payload !== 'object') {
      return null;
    }

    return legacyAssetFeatures(
      extractFeatureCollectionFromValue((payload as Record<string, unknown>).geometry)
    );
  } catch {
    return null;
  }
}

function parsePartnerDatasetPath(urlValue: unknown): string | null {
  if (typeof urlValue !== 'string' || !urlValue.trim()) {
    return null;
  }

  try {
    const parsed = new URL(urlValue);
    const marker = '/thredds/wms';
    const index = parsed.pathname.indexOf(marker);
    if (index >= 0) {
      return parsed.pathname.slice(index + marker.length);
    }
    return parsed.pathname || null;
  } catch {
    const marker = '/thredds/wms';
    const index = urlValue.indexOf(marker);
    if (index >= 0) {
      return urlValue.slice(index + marker.length).split('?')[0] || null;
    }
    return null;
  }
}

function inferPartnerHazardType(row: Record<string, unknown>): RealWMSLayer['hazardType'] | null {
  const fromFields = inferHazardTypeFromText([
    row.protocol,
    row.layer_name,
    row.style,
    row.url,
    row.hazard_type,
    row.hazardType,
  ]);
  // Event hazard rows often only say what they are in their title: e.g. TC
  // Lola's flood layer is ".../Lola/_merged.nc" with layer "Depth", titled
  // "TC Lola Flood Hazard". Without this every event's flood footprint was
  // dropped. Only a fallback, so rows already typed by their fields keep
  // their type.
  return fromFields ?? inferHazardTypeFromText([row.title]);
}

function inferHazardTypeFromText(parts: unknown[]): RealWMSLayer['hazardType'] | null {
  const values = parts
    .filter((value): value is string => typeof value === 'string' && value.trim().length > 0)
    .join(' ')
    .toLowerCase();

  if (values.includes('wind')) return 'wind';
  if (values.includes('fluvial')) return 'fluvial-depth';
  if (values.includes('flood') || values.includes('inundation') || values.includes('surge')) {
    return 'flood';
  }
  if (values.includes('cyclone') || values.includes('track')) return 'cyclone';
  return null;
}

function defaultHazardBbox(countryCode: CountryCode): [number, number, number, number] {
  const [lng, lat] = COUNTRIES[countryCode].center;
  return [lng - 1, lat - 1, lng + 1, lat + 1];
}

/**
 * The partner API's hazard rows as map layers.
 *
 * The shared API cannot list an event's hazards (its Event has no `hazards`), so a row says which
 * event it belongs to through its `model_run`: a row whose run is one of an event's runs is that
 * event's layer. With `activeEventId`, another event's layers are left out, so a country with two
 * storms (Meena and Xavier on Cook Islands) shows only the open storm's wind and flooding. Rows with
 * no run, or a run no event lists, are shown as before.
 */
export function buildPartnerHazardLayers(
  countryCode: CountryCode,
  hazardRows: Array<Record<string, unknown>>,
  eventRecords: EventRecord[] = [],
  activeEventId?: string
): RealWMSLayer[] {
  const layers: RealWMSLayer[] = [];
  const hazardIdToEventId = new Map<string, string>();
  const runIdToEventId = new Map<string, string>();

  eventRecords.forEach(eventRecord => {
    (eventRecord.backendHazardIds ?? []).forEach(hazardId => {
      if (!hazardIdToEventId.has(hazardId)) {
        hazardIdToEventId.set(hazardId, eventRecord.id);
      }
    });
    (eventRecord.backendModelRunIds ?? []).forEach(runId => {
      if (!runIdToEventId.has(runId)) {
        runIdToEventId.set(runId, eventRecord.id);
      }
    });
  });

  hazardRows.forEach((row, index) => {
    // a Zarr store pointer: its scenarios become layers from the store itself (loadZarrHazardLayers)
    if (String(row.protocol ?? '').toLowerCase() === 'zarr') return;
    const layerName = (typeof row.layer_name === 'string' && row.layer_name.trim()) || 'Depth';
    const layerIdBase =
      (typeof row.id === 'number' && Number.isFinite(row.id) ? String(row.id) : `${index}`) ||
      `${index}`;
    const min = toNumber(row.min);
    const max = toNumber(row.max);

    if (row.protocol === 'xyz' && typeof row.url === 'string' && row.url.includes('{z}')) {
      // Zarr-backed raster tile layer (hazard_tiles endpoint) -bypasses the
      // THREDDS/WMS URL parsing entirely, since it's already a ready-to-use
      // {z}/{x}/{y} tile template. The middleware returns this as an absolute
      // URL (its own host); the browser can't reach that host directly in
      // production, so route it through the same partner-proxy every other
      // partner_api request uses. String-sliced rather than parsed as a URL
      // so the literal {z}/{x}/{y} placeholders survive untouched.
      const tileUrlTemplate = proxyPartnerApiUrl(row.url);
      // layer_name is generated server-side as `{product}_slr{slr}_rp{rp}` or
      // `{product}_slr{slr}_event{event}` (populate_hazard_catalog.py) -the
      // product key itself (tc/combined/historical_tcs/...) isn't otherwise
      // exposed by the API, so it's recovered here rather than duplicating
      // the six-product enum on the frontend.
      const scenarioMatch = layerName.match(/^(.+)_slr([\d.]+)_(?:rp(\d+)|event(.+))$/);
      const slrScenarioM = toNumber(row.slr_scenario_m);
      const hazardScenario =
        scenarioMatch && slrScenarioM !== null
          ? {
              product: scenarioMatch[1],
              slrScenarioM,
              returnPeriodYears: toNumber(row.return_period_years),
              eventLabel: typeof row.event_label === 'string' ? row.event_label : null,
            }
          : undefined;
      layers.push({
        id: `partner-${countryCode.toLowerCase()}-${layerIdBase}-xyz`,
        eventId: hazardIdToEventId.get(String(row.id)) ?? undefined,
        name:
          (typeof row.title === 'string' && row.title.trim()) ||
          layerName ||
          'Partner hazard tile layer',
        countryCode,
        ncFile: layerName,
        layerName,
        description:
          (typeof row.title === 'string' && row.title) ||
          `Partner API tile layer for ${countryCode}`,
        hazardType: 'flood',
        bbox: defaultHazardBbox(countryCode),
        styleConfig:
          min !== null && max !== null
            ? {
                colorScaleRange: `${min},${max}`,
              }
            : undefined,
        source: 'partner_api',
        tileUrlTemplate,
        zarrScenario: parseHazardTileUrl(tileUrlTemplate) ?? undefined,
        hazardScenario,
      });
      return;
    }

    const hazardType = inferPartnerHazardType(row);
    const datasetPath = parsePartnerDatasetPath(row.url);
    if (!hazardType || !datasetPath) {
      return;
    }

    // A country's WMS hazard rows can carry the same SLR/return-period/event
    // dimensions as the CK Zarr/xyz catalog (e.g. the VU/TO/WS coastal-flood
    // and VU fluvial-flood imports), populated directly on the row rather
    // than encoded into layer_name -- so, unlike the xyz branch above,
    // these are read straight off the columns. Product is inferred from the
    // source URL rather than stored directly, since these imports are the
    // only WMS-scenario sources so far and none needed a schema change to
    // tell them apart.
    const wmsSlrScenarioM = toNumber(row.slr_scenario_m);
    const isFluvialFlood = typeof row.url === 'string' && row.url.includes('/vu_hazard/Fluvial/');

    // A row tagged with model_run came from an actual RiskScape run against
    // a specific cyclone forecast (see the `model` app: ModelRun links a
    // Model to a CycloneTrack) rather than a pre-built static/probabilistic
    // catalog. When an event lists that run, the row is the event's own
    // hazard (TC Xavier's wind and flooding for its post-disaster run): it
    // belongs to that event, not to the planning scenarios, and another
    // event's layers are left out. A run no event lists gets its own
    // scenario category, since "which live run" is the meaningful axis
    // there, not sea level rise.
    const wmsModelRunId = toNumber(row.model_run);
    const runEventId =
      wmsModelRunId !== null ? runIdToEventId.get(String(wmsModelRunId)) : undefined;
    if (runEventId && activeEventId && runEventId !== activeEventId) {
      return;
    }
    const wmsHazardScenario =
      wmsModelRunId !== null && !runEventId
        ? {
            product: 'rapid_impact_assessment',
            slrScenarioM: wmsSlrScenarioM ?? 0,
            returnPeriodYears: toNumber(row.return_period_years),
            eventLabel:
              (typeof row.event_label === 'string' && row.event_label) || `Run #${wmsModelRunId}`,
          }
        : wmsSlrScenarioM !== null
          ? {
              product: isFluvialFlood ? 'fluvial_flood' : 'coastal_flood',
              slrScenarioM: wmsSlrScenarioM,
              returnPeriodYears: toNumber(row.return_period_years),
              eventLabel: typeof row.event_label === 'string' ? row.event_label : null,
            }
          : undefined;

    layers.push({
      id: `partner-${countryCode.toLowerCase()}-${layerIdBase}-${hazardType}`,
      eventId: hazardIdToEventId.get(String(row.id)) ?? runEventId,
      name:
        (typeof row.layer_name === 'string' && row.layer_name.trim()) ||
        (typeof row.protocol === 'string' && row.protocol.trim()) ||
        `Partner ${hazardType} layer`,
      countryCode,
      ncFile: datasetPath.split('/').filter(Boolean).pop() || `${hazardType}.nc`,
      datasetPath,
      layerName,
      description:
        (typeof row.url === 'string' && row.url) ||
        `Partner API ${hazardType} layer for ${countryCode}`,
      hazardType,
      bbox: defaultHazardBbox(countryCode),
      styleConfig: buildPartnerWmsStyleConfig(hazardType, min, max),
      source: 'partner_api',
      hazardScenario: wmsHazardScenario,
    });
  });

  return layers;
}

/**
 * WMS style for a partner hazard layer. Depth-type rasters (flood, surge,
 * fluvial) must paint nothing for dry or no-data cells: without an explicit
 * BELOWMINCOLOR/BGCOLOR the server fills them, which draws each model grid's
 * rectangular edge on the map. Wind keeps the server defaults.
 */
function buildPartnerWmsStyleConfig(
  hazardType: RealWMSLayer['hazardType'],
  min: number | null,
  max: number | null
): RealWMSLayer['styleConfig'] {
  const range = min !== null && max !== null ? { colorScaleRange: `${min},${max}` } : {};
  if (hazardType === 'wind') {
    return min !== null && max !== null ? range : undefined;
  }
  return { ...range, belowMinColor: 'transparent', bgColor: 'transparent' };
}

async function loadPartnerApiCountryData(
  countryCode: CountryCode,
  signal?: AbortSignal,
  selectedEventIds: string[] = [],
  dateRange?: { start?: string; end?: string }
): Promise<{
  countryId: number | null;
  eventRecords: EventRecord[];
  cycloneTrack: GeoJSON.FeatureCollection | null;
  eventMeta: { name?: string; date?: string } | null;
  riskData: PartnerRiskBundle;
  hazardLayers: RealWMSLayer[];
  forecastTrackUrl: string | null;
  forecastPoints: CycloneForecastPoint[] | null;
  /** The start of every advisory's own track, to show how the forecast moved between releases */
  advisoryReleases?: AdvisoryReleases | null;
  /** Lazily builds (and memoises) a non-primary event's risk bundle. */
  /** The event the bundle is for, once resolved: lets "no event chosen" and that event share one bundle */
  activeEventId: string | null;
  /** The event is a forecast (its newest advisory can change), as opposed to a past event */
  activeEventIsForecast: boolean;
  getEventRiskData: (eventId: string) => PartnerRiskBundle | undefined;
}> {
  if (!isPartnerApiEnabled() || !isPartnerApiCountryEnabled(countryCode)) {
    return {
      countryId: null,
      eventRecords: [],
      cycloneTrack: null,
      eventMeta: null,
      riskData: createEmptyPartnerRiskBundle(),
      hazardLayers: [],
      forecastTrackUrl: null,
      forecastPoints: null,
      activeEventId: null as string | null,
      activeEventIsForecast: false,
      getEventRiskData: () => undefined,
    };
  }

  try {
    const mapping = await mapCountryPartnerApis(countryCode);

    if (!mapping.scopedUrls) {
      return {
        countryId: mapping.countryId,
        eventRecords: [],
        cycloneTrack: null,
        eventMeta: null,
        riskData: createEmptyPartnerRiskBundle(),
        hazardLayers: [],
        forecastTrackUrl: null,
        forecastPoints: null,
        activeEventId: null as string | null,
        activeEventIsForecast: false,
        getEventRiskData: () => undefined,
      };
    }

    const [rawEventPayload, rawCyclonePayload, hazardPayload] = await Promise.all([
      fetchPartnerCollection(mapping.scopedUrls.event, signal),
      fetchPartnerCollection(mapping.scopedUrls.cyclone_track, signal),
      fetchPartnerCollection(mapping.scopedUrls.hazard_information, signal),
    ]);
    // The shared API's events list only their model runs, and its risk listing ignores every
    // filter (about 110 MB), so there the data is read event first: runs, then rows by id.
    const {
      eventRows: eventPayload,
      trackRows: cyclonePayload,
      runOnly,
    } = await prepareEventRows(
      toArrayPayload(rawEventPayload).filter(
        row => mapping.countryId == null || toNumber(row.country) === mapping.countryId
      ),
      toArrayPayload(rawCyclonePayload),
      // Two or three rows. The shared API names an event's kind only here (REF or PDIE).
      async () =>
        toArrayPayload(await fetchPartnerCollection(mapping.endpoints.resource.event_type, signal)),
      async url => asDetailRow(await fetchPartnerCollection(url, signal))[0] ?? null,
      {
        modelRun: mapping.endpoints.resource.model_run,
        cycloneTrack: mapping.endpoints.resource.cyclone_track,
      }
    );
    const normalizedEventRecords = normalizePartnerEvents(
      countryCode,
      eventPayload,
      mapping.countryId
    );
    const riskPayload = runOnly
      ? await fetchEventRiskRowsById(
          mapping.endpoints.resource.risk_information,
          normalizedEventRecords,
          selectedEventIds,
          countryCode,
          dateRange,
          signal
        )
      : await fetchPartnerCollection(mapping.scopedUrls.risk_information, signal);
    // Runs of this country's events. Their risk rows carry model_run and no country, so a
    // server that filters ?country= would drop them. Ask for a run on its own only when the
    // listing above holds none of its rows: a server that ignores the filters answers every
    // such request with the whole table (about 110 MB on the shared API).
    const modelRunIds = [
      ...new Set(normalizedEventRecords.flatMap(record => record.backendModelRunIds ?? [])),
    ];
    const listedRuns = new Set(toArrayPayload(riskPayload).map(riskRowModelRunId));
    // Read by id above: the shown event's rows are all there, and the rest wait their turn
    const missingRunIds = runOnly ? [] : modelRunIds.filter(runId => !listedRuns.has(runId));
    const runRiskPayloads = await Promise.all(
      missingRunIds.map(runId =>
        fetchPartnerCollection(
          `${mapping.endpoints.resource.risk_information}?model_run=${runId}&defer_large_assets=true`,
          signal
        ).catch(() => null)
      )
    );
    const runRiskRows = [riskPayload, ...runRiskPayloads].flatMap(toArrayPayload).filter(row => {
      const run = riskRowModelRunId(row);
      return run !== null && modelRunIds.includes(run);
    });
    const eventRecords = withTrackAgencies(
      linkEventRisksFromModelRuns(
        expandEventModelRuns(normalizedEventRecords, runRiskRows, toArrayPayload(cyclonePayload)),
        runRiskRows
      ),
      toArrayPayload(cyclonePayload)
    );
    const activeEventRecord =
      eventRecords.length > 0
        ? resolveActiveEventRecord(countryCode, eventRecords, selectedEventIds, dateRange)
        : createCountryScopedEventRecord(countryCode);
    const seenRiskIds = new Set<string>();
    const countryRiskRows = [
      ...filterPartnerRowsByCountryId(toArrayPayload(riskPayload), mapping.countryId).filter(
        row => row.country !== null
      ),
      ...runRiskRows,
    ].filter(row => {
      const id = String(row.id ?? '');
      if (!id) return true;
      if (seenRiskIds.has(id)) return false;
      seenRiskIds.add(id);
      return true;
    });
    // A scenario catalog can be country-scoped without an Event row (the
    // Cook Islands catalogue is intentionally model/scenario based). In that
    // case there is no event-to-risk relationship to filter on, so retain the
    // country's API records instead of rendering an empty dashboard.
    // Rows linked to another event belong to that event, so the fallback
    // leaves them out (e.g. a forecast run's outputs beside a country's
    // unlinked post-event results).
    const scopedRiskRows = scopeRiskRowsToEvent(countryRiskRows, activeEventRecord, eventRecords);
    const riskRows = dedupePartnerRiskRows(scopedRiskRows);
    const allHazardIds = normalizedEventRecords.flatMap(er => er.backendHazardIds ?? []);
    const countryHazardRows = filterPartnerRowsByCountryId(
      toArrayPayload(hazardPayload),
      mapping.countryId
    );
    // A country's hazard rows can be a mix of two independent things: rows
    // tied to a specific named Event (VU's Lola/Harold-style single-storm
    // layers, linked via Event.hazards) and rows belonging to an
    // event-independent multi-scenario catalog (SLR x return-period/event --
    // Cook Islands' full historical/synthetic/swell/probabilistic catalog,
    // or VU/TO/WS's coastal/fluvial-flood scenario rows). Narrowing
    // unconditionally to just the active event's linked hazards -- the
    // original behaviour below -- silently discarded an entire country's
    // scenario catalog the moment any Event with linked hazards existed for
    // it, since none of those thousands of scenario rows are ever linked to
    // an Event. Scenario-tagged rows (protocol='xyz', or carrying an SLR/
    // model_run dimension) are therefore always retained regardless of
    // event linkage; only non-scenario rows get narrowed to the active
    // event's set.
    const isHazardScenarioRow = (row: Record<string, unknown>): boolean =>
      row.protocol === 'xyz' ||
      // a row that names a Zarr store: the store holds the whole scenario catalogue
      String(row.protocol ?? '').toLowerCase() === 'zarr' ||
      toNumber(row.slr_scenario_m) !== null ||
      toNumber(row.model_run) !== null;
    const linkedHazardIds = new Set(allHazardIds);
    const hazardRows =
      allHazardIds.length > 0
        ? countryHazardRows.filter(row => {
            if (isHazardScenarioRow(row)) return true;
            const raw = row.id;
            if (typeof raw === 'number' && Number.isFinite(raw)) {
              return linkedHazardIds.has(String(raw));
            }
            return typeof raw === 'string' && linkedHazardIds.has(raw.trim());
          })
        : countryHazardRows;
    const riskData = extractPartnerRiskBundle(riskRows);

    // Per-event bundles feed the multi-event metrics. Parsing every event's
    // GeoJSON up front is wasted work when only the active event renders, so
    // each is built on first request and memoised. Events with no linked
    // risks have nothing of their own to show.
    const withFallbackTables = (
      bundle: PartnerRiskBundle,
      rows: Array<Record<string, unknown>>
    ): PartnerRiskBundle => ({
      ...bundle,
      regionalSummary:
        bundle.regionalSummary.length > 0
          ? bundle.regionalSummary
          : extractPartnerRegionalSummaryRows(rows),
      impactByAsset:
        bundle.impactByAsset.length > 0
          ? bundle.impactByAsset
          : extractPartnerImpactByAssetRows(rows),
    });
    // A run covers a storm's whole footprint: keep this dashboard to its own country's rows
    const scopeToCountry = (bundle: PartnerRiskBundle): PartnerRiskBundle =>
      scopeBundleToCountry(bundle, COUNTRIES[countryCode]?.name);
    const activeRiskBundle = scopeToCountry(withFallbackTables(riskData, riskRows));
    const eventRiskCache = new Map<string, PartnerRiskBundle>();
    const getEventRiskData = (eventId: string): PartnerRiskBundle | undefined => {
      if (eventId === activeEventRecord.id) return activeRiskBundle;
      const cached = eventRiskCache.get(eventId);
      if (cached) return cached;
      const eventRecord = eventRecords.find(record => record.id === eventId);
      if (!eventRecord || (eventRecord.backendRiskIds?.length ?? 0) === 0) return undefined;
      // Not read yet (only the shown event's rows are, on the shared API): no figures, not zeros
      if (runOnly && !eventRecord.backendRiskIds?.every(id => seenRiskIds.has(id))) {
        return undefined;
      }
      const eventRiskRows = dedupePartnerRiskRows(
        scopeRiskRowsToEvent(countryRiskRows, eventRecord, eventRecords)
      );
      const bundle = scopeToCountry(
        withFallbackTables(extractPartnerRiskBundle(eventRiskRows), eventRiskRows)
      );
      eventRiskCache.set(eventId, bundle);
      return bundle;
    };

    const inferredTrackId = inferEventTrackId(
      activeEventRecord,
      toArrayPayload(cyclonePayload),
      riskRows
    );
    const trackIds = inferredTrackId ? [inferredTrackId] : [];
    let cycloneTrack = buildCycloneTrackFromPartnerPayloadForTrackIds(cyclonePayload, trackIds);

    // If the embedded geometry is missing, try fetching from the track_file URL.
    if (!cycloneTrack && trackIds.length > 0) {
      const trackRows = filterPartnerRowsByIds(toArrayPayload(cyclonePayload), trackIds, ['id']);
      for (const trackRow of trackRows) {
        const trackFileUrl =
          typeof trackRow.track_file === 'string' ? trackRow.track_file.trim() : null;
        // This fallback reads GeoJSON track files, which the API can't turn
        // into geometry itself. A CSV can't parse as JSON, and the API has
        // already converted any CSV that has track points.
        if (!trackFileUrl || /\.csv(\?|$)/i.test(trackFileUrl)) continue;
        try {
          const normalizedUrl =
            typeof window === 'undefined'
              ? trackFileUrl
              : (() => {
                  try {
                    const p = new URL(trackFileUrl, window.location.origin);
                    if (
                      p.origin !== window.location.origin &&
                      (p.pathname.startsWith('/partner_api/') || p.pathname.startsWith('/media/'))
                    ) {
                      return (
                        window.location.origin +
                        withBasePath(`/api/partner-proxy${p.pathname}${p.search}`)
                      );
                    }
                    return trackFileUrl;
                  } catch {
                    return trackFileUrl;
                  }
                })();
          const res = await fetch(normalizedUrl, { signal, cache: 'no-store' });
          if (res.ok) {
            const trackData = await res.json();
            cycloneTrack = buildCycloneTrackFromPartnerPayload(trackData);
            if (cycloneTrack) break;
          }
        } catch {
          /* continue to next row */
        }
      }
    }

    // Resolve track rows for the active event (used by both URL and geometry extraction).
    const relevantTrackRows = (() => {
      const all = toArrayPayload(cyclonePayload);
      return trackIds.length > 0 ? filterPartnerRowsByIds(all, trackIds, ['id']) : all;
    })();

    // Resolve the proxied URL of the raw forecast CSV (kept as fallback).
    const forecastTrackUrl = (() => {
      for (const row of relevantTrackRows) {
        // Only for API responses that don't report geometry_computed. When
        // they do, the API has already parsed this file: forecastPoints below
        // reads its geometry, and re-parsing the CSV here finds the same
        // fields (none, for position-only tracks like TO Harold / WS Gita, or
        // CK Meena's deliberately header-only placeholder).
        if (typeof row.geometry_computed === 'boolean') continue;
        const url = typeof row.track_file === 'string' ? row.track_file.trim() : null;
        if (!url) continue;
        if (typeof window === 'undefined') return url;
        try {
          const p = new URL(url, window.location.origin);
          if (
            p.origin !== window.location.origin &&
            (p.pathname.startsWith('/partner_api/') || p.pathname.startsWith('/media/'))
          ) {
            return (
              window.location.origin + withBasePath(`/api/partner-proxy${p.pathname}${p.search}`)
            );
          }
          return url;
        } catch {
          return url;
        }
      }
      return null;
    })();

    // Parse forecast animation points from the pre-computed geometry -no extra
    // HTTP request. Falls back to null so the caller can chain to the CSV path.
    const forecastPoints = (() => {
      for (const row of relevantTrackRows) {
        if (!row.geometry_computed) continue;
        const points = parseForecastPointsFromGeometry(row.geometry);
        if (points && points.length > 0) return points;
      }
      return null;
    })();

    return {
      countryId: mapping.countryId,
      eventRecords,
      cycloneTrack,
      activeEventId: activeEventRecord.id as string | null,
      activeEventIsForecast: Boolean(activeEventRecord.isForecast),
      eventMeta: {
        name: activeEventRecord.name,
        date: activeEventRecord.date,
      },
      riskData: activeRiskBundle,
      hazardLayers: mergeHazardLayers(
        buildPartnerHazardLayers(countryCode, hazardRows, eventRecords, activeEventRecord.id),
        await loadZarrHazardLayers(countryCode, COUNTRIES[countryCode].name, hazardRows)
      ),
      forecastTrackUrl,
      forecastPoints,
      advisoryReleases: buildAdvisoryReleases(
        toArrayPayload(cyclonePayload),
        eventRecords,
        countryCode
      ),
      getEventRiskData,
    };
  } catch (_error) {
    // Partner API failures should not silently fall back to local event files.
    return {
      countryId: null,
      eventRecords: [],
      cycloneTrack: null,
      eventMeta: null,
      riskData: createEmptyPartnerRiskBundle(),
      hazardLayers: [],
      forecastTrackUrl: null,
      forecastPoints: null,
      activeEventId: null as string | null,
      activeEventIsForecast: false,
      getEventRiskData: () => undefined,
    };
  }
}

type PartnerCountryData = Awaited<ReturnType<typeof loadPartnerApiCountryData>>;

/** How long a live forecast's bundle is reused: a newer advisory must show up within moments */
export const FORECAST_BUNDLE_REUSE_MS = 15_000;
/** How long a past event's bundle is reused when going back to it: its data does not change under us */
export const HISTORICAL_BUNDLE_REUSE_MS = 10 * 60_000;
/** Finished bundles kept at once (each can hold tens of MB parsed) */
export const MAX_KEPT_BUNDLES = 3;

/** Whether the bundle is for a forecast, whose newest advisory can change at any time */
export function isLiveForecastBundle(data: PartnerCountryData): boolean {
  // By the event's own kind. Not by forecast-looking fields: a past event's bundle carries track URLs and
  // points too, and treating it as live made every assessment expire after seconds
  return data.activeEventIsForecast;
}

/**
 * A bundle worth keeping. A failed load answers an empty bundle with no country (see
 * loadPartnerApiCountryData's catch), and a cancelled one the same; neither is a result to hand out
 * again, nor is "this run returned nothing for the country".
 */
export function isCompleteBundle(data: PartnerCountryData): boolean {
  return data.countryId !== null && !data.riskData.noResultsForCountry;
}

// loadAllRealData and loadSupplementaryRealData both need the same country-scoped Partner API bundle and
// commonly run back-to-back; going between the assessment and the forecast asks for the same ones again.
// The bundle is shared while it loads and kept for a while after (see SharedLoadCache). The key names the
// country, the selected events and the date range: the three things that decide it.
const partnerBundles = new SharedLoadCache<PartnerCountryData>({
  maxSettled: MAX_KEPT_BUNDLES,
  retain: isCompleteBundle,
  ttlMs: data =>
    isLiveForecastBundle(data) ? FORECAST_BUNDLE_REUSE_MS : HISTORICAL_BUNDLE_REUSE_MS,
});

/** Forget kept bundles: all of them, or one country's */
export function clearPartnerBundles(countryCode?: CountryCode): void {
  resolvedBundleKeys.clear();
  partnerBundles.clear(key => !countryCode || key.startsWith(`${countryCode}:`));
}

/**
 * A request for "no event chosen" and one for the event that resolves to are the same bundle: opening
 * the assessment asks with no event, going back to it later asks for event 1 by name. The first asks
 * under its own key; once it has loaded, its bundle is moved to the event's own key, and this
 * remembers which key the first request really meant, for as long as that bundle is kept.
 */
const resolvedBundleKeys = new Map<string, string>();

const bundleKey = (
  countryCode: CountryCode,
  selectedEventIds: string[],
  dateRange?: { start?: string; end?: string }
) => `${countryCode}:${JSON.stringify(selectedEventIds)}:${JSON.stringify(dateRange ?? null)}`;

function loadPartnerApiCountryDataDeduped(
  countryCode: CountryCode,
  signal?: AbortSignal,
  selectedEventIds: string[] = [],
  dateRange?: { start?: string; end?: string }
): Promise<PartnerCountryData> {
  // Another country's bundles are not coming back soon, and each is large
  partnerBundles.clear(key => !key.startsWith(`${countryCode}:`));
  const requestedKey = bundleKey(countryCode, selectedEventIds, dateRange);
  const resolved = resolvedBundleKeys.get(requestedKey);
  const cacheKey = resolved && partnerBundles.has(resolved) ? resolved : requestedKey;
  return partnerBundles
    .load(
      cacheKey,
      loadSignal => loadPartnerApiCountryData(countryCode, loadSignal, selectedEventIds, dateRange),
      signal
    )
    .then(data => {
      if (isCompleteBundle(data) && data.activeEventId != null) {
        const eventKey = bundleKey(countryCode, [String(data.activeEventId)], dateRange);
        if (eventKey !== requestedKey) {
          partnerBundles.rename(cacheKey, eventKey);
          resolvedBundleKeys.set(requestedKey, eventKey);
        }
      }
      return data;
    });
}

export async function fetchEventRecords(
  countryCode: CountryCode,
  signal?: AbortSignal
): Promise<EventRecord[]> {
  const usePartnerOnly = isPartnerApiEnabled() && isPartnerApiCountryEnabled(countryCode);
  const cacheKey = `events:${countryCode}`;
  const hit = partnerResponseCacheEnabled() ? partnerResponseCache.get(cacheKey) : undefined;
  if (hit && Date.now() - hit.at < PARTNER_RESPONSE_TTL_MS) {
    return JSON.parse(hit.body) as EventRecord[];
  }
  try {
    const response = await fetch(withBasePath(`/api/events?country=${countryCode}`), {
      signal,
      cache: 'no-store',
    });
    if (!response.ok) {
      return usePartnerOnly ? [] : getLocalEventRecords(countryCode);
    }

    const payload = await response.json();
    if (!Array.isArray(payload?.events)) {
      return usePartnerOnly ? [] : getLocalEventRecords(countryCode);
    }

    if (partnerResponseCacheEnabled() && payload.events.length > 0) {
      partnerResponseCache.set(cacheKey, { at: Date.now(), body: JSON.stringify(payload.events) });
    }
    return payload.events as EventRecord[];
  } catch {
    return usePartnerOnly ? [] : getLocalEventRecords(countryCode);
  }
}

export async function loadAllRealData(
  options: RealDataLoadOptions = {}
): Promise<RealDataLoadResult> {
  const {
    signal,
    includeDamagedAssets = true,
    includeSupplementaryData = true,
    countryCode = 'VU',
    selectedEventIds = [],
    dateRange,
  } = options;
  const basePath = DATA_PATH[countryCode];
  // Independent of each other, so asked together: the event registry used to wait for the whole partner
  // chain (country, events, every model run and track), which added that chain's length to every load
  const [partnerData, fetchedEventRecords] = await Promise.all([
    loadPartnerApiCountryDataDeduped(countryCode, signal, selectedEventIds, dateRange),
    fetchEventRecords(countryCode, signal),
  ]);
  const partnerApiActive = isPartnerApiEnabled() && isPartnerApiCountryEnabled(countryCode);
  // /api/events does not read the tracks; the partner chain did, so each record's track agency comes
  // from there by id (TC03)
  const agencyById = new Map(
    (partnerData.eventRecords ?? [])
      .filter(record => record.trackAgency)
      .map(record => [record.id, record.trackAgency as string])
  );
  const eventRecords = (
    partnerApiActive
      ? fetchedEventRecords.filter(record => record.countryCode === countryCode)
      : resolveEventRecords(countryCode, fetchedEventRecords)
  ).map(record =>
    !record.trackAgency && agencyById.has(record.id)
      ? { ...record, trackAgency: agencyById.get(record.id) }
      : record
  );
  const activeEventRecord = partnerApiActive
    ? eventRecords.length > 0
      ? resolveActiveEventRecord(countryCode, eventRecords, selectedEventIds, dateRange)
      : createCountryScopedEventRecord(countryCode, partnerData.eventMeta)
    : resolveActiveEventRecord(countryCode, eventRecords, selectedEventIds, dateRange);
  const trackFile = activeEventRecord.trackFile
    ? `${basePath}/${activeEventRecord.trackFile}`
    : null;
  const forecastFile = activeEventRecord.forecastFile
    ? `${basePath}/${activeEventRecord.forecastFile}`
    : null;
  const strictPartnerApi = partnerApiActive || isPartnerApiCountryStrict(countryCode);

  const partnerForecastUrl = partnerData.forecastTrackUrl;
  const cycloneTrackSource: 'partner_api' | 'local_files' = partnerData.cycloneTrack
    ? 'partner_api'
    : 'local_files';
  const eventMetadataSource: 'partner_api' | 'local_files' = partnerData.eventMeta
    ? 'partner_api'
    : 'local_files';
  const riskDataSource: DataSource = hasPartnerRiskData(partnerData.riskData)
    ? 'partner_api'
    : 'local_files';
  const hazardLayerSource: 'partner_api' | 'static_config' =
    partnerData.hazardLayers.length > 0 ? 'partner_api' : 'static_config';
  if (process.env.NODE_ENV !== 'production') {
    console.log(`Loading real data for ${countryCode} from ${basePath}...`);
  }

  const [
    cycloneTrack,
    cycloneForecast,
    regionalImpacts,
    regionalImpactsBySectorGeoJSON,
    exposureByCluster,
    nationalSummary,
    impactByAsset,
    impactBySector,
    regionalSummaryData,
    regionalSummaryBySector,
    damagedBuildings,
    damagedRoads,
  ] = await Promise.all([
    partnerData.cycloneTrack
      ? Promise.resolve(partnerData.cycloneTrack)
      : strictPartnerApi
        ? Promise.resolve(null)
        : trackFile
          ? loadCycloneTrackData({ signal, trackFile })
          : Promise.resolve(null),
    partnerData.forecastPoints
      ? Promise.resolve(partnerData.forecastPoints)
      : partnerForecastUrl
        ? loadCycloneForecastTrack({ signal, forecastFile: partnerForecastUrl })
        : forecastFile
          ? loadCycloneForecastTrack({ signal, forecastFile })
          : Promise.resolve(null),
    partnerData.riskData.regionalImpacts
      ? Promise.resolve(partnerData.riskData.regionalImpacts)
      : strictPartnerApi
        ? Promise.resolve(null)
        : loadRegionalImpacts({ signal, basePath, countryCode }),
    includeSupplementaryData
      ? partnerData.riskData.regionalImpactsBySector
        ? Promise.resolve(partnerData.riskData.regionalImpactsBySector)
        : strictPartnerApi
          ? Promise.resolve(null)
          : loadRegionalImpactsBySector({ signal, basePath, countryCode })
      : Promise.resolve(null),
    includeSupplementaryData
      ? partnerData.riskData.exposureByCluster
        ? Promise.resolve(partnerData.riskData.exposureByCluster)
        : strictPartnerApi
          ? Promise.resolve(null)
          : loadExposureByCluster({ signal, basePath, countryCode })
      : Promise.resolve(null),
    includeSupplementaryData
      ? partnerData.riskData.nationalSummary.length > 0
        ? Promise.resolve(partnerData.riskData.nationalSummary)
        : strictPartnerApi
          ? Promise.resolve(null)
          : loadNationalSummary({ signal, basePath, countryCode })
      : Promise.resolve(null),
    includeSupplementaryData
      ? partnerData.riskData.impactByAsset.length > 0
        ? Promise.resolve(partnerData.riskData.impactByAsset)
        : strictPartnerApi
          ? Promise.resolve(null)
          : loadImpactByAssetType({ signal, basePath, countryCode })
      : Promise.resolve(null),
    includeSupplementaryData
      ? partnerData.riskData.impactBySector.length > 0
        ? Promise.resolve(partnerData.riskData.impactBySector)
        : strictPartnerApi
          ? Promise.resolve(null)
          : loadImpactBySector({ signal, basePath, countryCode })
      : Promise.resolve(null),
    partnerData.riskData.regionalSummary.length > 0
      ? Promise.resolve(partnerData.riskData.regionalSummary)
      : strictPartnerApi
        ? Promise.resolve([])
        : loadRegionalSummary({ signal, basePath, countryCode }),
    includeSupplementaryData
      ? partnerData.riskData.regionalSummaryBySector.length > 0
        ? Promise.resolve(partnerData.riskData.regionalSummaryBySector)
        : strictPartnerApi
          ? Promise.resolve(null)
          : loadRegionalSummaryBySector({ signal, basePath, countryCode })
      : Promise.resolve(null),
    includeDamagedAssets
      ? partnerData.riskData.damagedBuildings
        ? Promise.resolve(partnerData.riskData.damagedBuildings)
        : strictPartnerApi
          ? Promise.resolve(null)
          : loadDamagedBuildings({ signal, countryCode, selectedEventIds, dateRange, eventRecords })
      : Promise.resolve(null),
    includeDamagedAssets
      ? partnerData.riskData.damagedRoads
        ? Promise.resolve(partnerData.riskData.damagedRoads)
        : strictPartnerApi
          ? Promise.resolve(null)
          : loadDamagedRoads({ signal, countryCode, selectedEventIds, dateRange, eventRecords })
      : Promise.resolve(null),
  ]);

  const regionalSummaryFromPartner = partnerData.riskData.regionalSummary;
  const impactByAssetFromPartner = partnerData.riskData.impactByAsset;

  const useRegionalSummaryFallback =
    regionalSummaryFromPartner.length > 0 && !hasKnownLoss(regionalSummaryData);
  const effectiveRegionalSummary = useRegionalSummaryFallback
    ? regionalSummaryFromPartner
    : regionalSummaryData;
  const normalizedRegionalSummary = normalizeRegionalSummaryContract(
    ((effectiveRegionalSummary || []) as Array<Record<string, unknown>>) ?? []
  );
  const enrichedRegionalImpacts = enrichRegionalImpactsWithSummary(
    regionalImpacts,
    normalizedRegionalSummary
  );

  const nationalSummaryFromPartner = buildNationalSummaryFromRegionalRows(
    regionalSummaryFromPartner
  );
  const useNationalSummaryFallback =
    nationalSummaryFromPartner.length > 0 && !hasKnownLoss(nationalSummary);
  const effectiveNationalSummary = useNationalSummaryFallback
    ? nationalSummaryFromPartner
    : nationalSummary;

  const useImpactByAssetFallback =
    impactByAssetFromPartner.length > 0 && !hasKnownLoss(impactByAsset);
  const effectiveImpactByAsset = useImpactByAssetFallback
    ? impactByAssetFromPartner
    : impactByAsset;

  const effectiveCycloneTrack = hasTrackGeometry(cycloneTrack)
    ? cycloneTrack
    : cycloneForecast
      ? buildCycloneTrackFromForecastPoints(cycloneForecast)
      : null;

  // Build metrics for the active event record selected by backend event metadata.
  const primaryEventId = activeEventRecord.id;

  // Convert regional impacts to RegionalImpact objects
  const regionalImpactsData = enrichedRegionalImpacts
    ? convertRegionalImpactsToRegionalImpacts(enrichedRegionalImpacts, primaryEventId)
    : [];

  // Calculate national aggregated statistics from regional impacts
  // Sums of the known figures; null when no region has one (never 0 for "nothing known")
  const totalAffectedPopulation = knownTotal(regionalImpactsData.map(ri => ri.affectedPopulation));
  const totalEconomicDamage = knownTotal(regionalImpactsData.map(ri => ri.economicDamage));
  const affectedRegions = regionalImpactsData.length;

  const eventSeverity = overallSeverity(regionalImpactsData.map(ri => ri.severity));

  // Create the single primary cyclone event
  const primaryEvent: Event = {
    id: primaryEventId,
    name: activeEventRecord.name,
    date: activeEventRecord.date,
    hazardId: activeEventRecord.hazardId,
    countryCode,
    isForecast: activeEventRecord.isForecast,
    totalAffectedPopulation,
    totalEconomicDamage,
    affectedRegions,
    severity: eventSeverity,
    severityBasis: 'wind',
    location: activeEventRecord.location,
    regionalImpacts: regionalImpactsData,
  };

  // Scenario catalogues can legitimately have risk and hazard data but no
  // named Event row. Retain the country-scoped primary event in that case so
  // the dashboard has a coherent analytical context and a usable hazard UI.
  const eventRecordsForDashboard = eventRecords.length > 0 ? eventRecords : [activeEventRecord];
  const events = eventRecordsForDashboard.map((eventRecord: EventRecord): Event => {
    if (eventRecord.id === primaryEvent.id) return primaryEvent;

    const evtRiskData = partnerData.getEventRiskData(eventRecord.id);
    if (evtRiskData?.regionalImpacts) {
      const evtRegionalImpacts = convertRegionalImpactsToRegionalImpacts(
        evtRiskData.regionalImpacts,
        eventRecord.id
      );
      const evtTotalPop = knownTotal(evtRegionalImpacts.map(ri => ri.affectedPopulation));
      const evtTotalEcon = knownTotal(evtRegionalImpacts.map(ri => ri.economicDamage));
      const evtSeverity = overallSeverity(evtRegionalImpacts.map(ri => ri.severity));

      return {
        id: eventRecord.id,
        name: eventRecord.name,
        date: eventRecord.date,
        hazardId: eventRecord.hazardId,
        countryCode,
        isForecast: eventRecord.isForecast,
        totalAffectedPopulation: evtTotalPop,
        totalEconomicDamage: evtTotalEcon,
        affectedRegions: evtRegionalImpacts.length,
        severity: evtSeverity,
        severityBasis: 'wind',
        location: eventRecord.location,
        regionalImpacts: evtRegionalImpacts,
      };
    }

    return {
      id: eventRecord.id,
      name: eventRecord.name,
      date: eventRecord.date,
      hazardId: eventRecord.hazardId,
      countryCode,
      isForecast: eventRecord.isForecast,
      // This event's risk tables were not loaded: its figures are unknown, not zero
      totalAffectedPopulation: null,
      totalEconomicDamage: null,
      affectedRegions: 0,
      // No risk tables loaded for this event: not rated
      severity: 'unknown' as const,
      location: eventRecord.location,
    };
  });

  // Also create sector-specific events for filtering (backward compatibility)
  // This allows sector filtering to work correctly
  const sectorSpecificEvents = regionalImpactsBySectorGeoJSON
    ? convertRegionalImpactsBySectorToEvents(
        regionalImpactsBySectorGeoJSON,
        countryCode,
        activeEventRecord
      )
    : [];

  // Convert CSV data to dashboard format
  // Use regional-summary-by-sector for sector-specific exposure data
  const exposureData = convertToExposureData(
    regionalSummaryBySector,
    normalizedRegionalSummary,
    activeEventRecord
  );

  // Separate economic data into sector-level and asset-level
  const sectorEconomicData = convertSectorEconomicData(impactBySector, activeEventRecord);
  const assetEconomicData = convertAssetEconomicData(effectiveImpactByAsset, activeEventRecord);

  // Process asset-level exposure data
  const assetExposureData = processAssetExposureData(exposureByCluster);

  if (process.env.NODE_ENV !== 'production') {
    console.log(`Loaded ${events.length} event(s) from real data`);
    console.log(
      `   - ${activeEventRecord.name} (${countryCode}): ${affectedRegions} regions, ${totalAffectedPopulation?.toLocaleString() ?? 'unavailable'} people affected`
    );
    console.log(
      `Loaded ${regionalImpactsData.length} regional impacts for ${activeEventRecord.name}`
    );
    console.log(`Loaded ${exposureData.length} exposure records (sector-specific)`);
    console.log(`Loaded ${sectorEconomicData.length} sector economic damage records`);
    console.log(`Loaded ${assetEconomicData.length} asset economic damage records`);
    if (assetExposureData) {
      console.log(`Processed ${assetExposureData.assets.length} individual assets`);
      console.log(
        `   - Health Facilities: ${assetExposureData.stats.criticalInfrastructure.healthFacilities}`
      );
      console.log(`   - Schools: ${assetExposureData.stats.criticalInfrastructure.schools}`);
      console.log(
        `   - Evacuation Centers: ${assetExposureData.stats.criticalInfrastructure.evacuationCenters}`
      );
    }
  }

  const forecastExposure = buildForecastExposure({
    national: partnerData.riskData.forecastNational,
    regional: regionalSummaryFromPartner,
    byWindSpeed: partnerData.riskData.forecastByWindSpeed,
    byTrackDistance: partnerData.riskData.forecastByTrackDistance,
    facilities: partnerData.riskData.exposureByCluster,
    windSwaths: partnerData.riskData.forecastWindSwaths,
    trackDistance: partnerData.riskData.forecastTrackDistance,
    cycloneTrack: partnerData.riskData.forecastCycloneTrack,
    // Only the event's own linked track, never a local fallback for another storm
    eventTrack: partnerData.cycloneTrack,
    floodplainRowId: partnerData.riskData.forecastFloodplainRowId,
    areaFeatures: partnerData.riskData.regionalImpacts,
    neighbouringCountries: partnerData.riskData.neighbouringCountries,
    unreadable: partnerData.riskData.unreadable,
    countryCode,
  });

  // The advisory before this one, so the dashboard can say what changed
  const previousForecast = (() => {
    if (!partnerApiActive || !forecastExposure || !activeEventRecord.isForecast) return null;
    const previous = previousAdvisory(partnerData.eventRecords, activeEventRecord);
    const bundle = previous ? partnerData.getEventRiskData(previous.id) : undefined;
    if (!previous || !bundle) return null;
    const exposure = buildForecastExposure({
      national: bundle.forecastNational,
      regional: bundle.regionalSummary,
      byWindSpeed: bundle.forecastByWindSpeed,
      byTrackDistance: bundle.forecastByTrackDistance,
      countryCode,
    });
    return exposure ? { record: previous, exposure } : null;
  })();

  // Every advisory of this storm with results, so the dashboard can show how exposure has moved
  const forecastTimeline = (() => {
    if (!partnerApiActive || !forecastExposure || !activeEventRecord.isForecast) return [];
    return buildForecastTimeline(partnerData.eventRecords, activeEventRecord, record => {
      const bundle = partnerData.getEventRiskData(record.id);
      return bundle
        ? buildForecastExposure({
            national: bundle.forecastNational,
            regional: bundle.regionalSummary,
            byWindSpeed: bundle.forecastByWindSpeed,
            byTrackDistance: bundle.forecastByTrackDistance,
            countryCode,
          })
        : null;
    });
  })();

  return {
    cycloneTrack: effectiveCycloneTrack,
    cycloneForecast: (cycloneForecast as any) || null,
    advisoryReleases: partnerApiActive ? (partnerData.advisoryReleases ?? null) : null,
    forecastExposure,
    forecastOutOfCountry: partnerData.riskData.noResultsForCountry
      ? {
          country: COUNTRIES[countryCode]?.name ?? countryCode,
          others: partnerData.riskData.neighbouringCountries ?? [],
        }
      : null,
    previousForecast,
    forecastTimeline,
    regionalImpacts: enrichedRegionalImpacts,
    exposureByCluster,
    // Where each loss table came from (TD-021C): the file, or the partner API when the file had no known loss
    lossSources: definedSources({
      regionalSummary: lossTableOrigin(
        partnerData.riskData.regionalSummary,
        effectiveRegionalSummary
      ),
      // Summed from the partner API's regional rows when the primary national table had no known loss
      nationalSummary: useNationalSummaryFallback
        ? 'partner_api_derived'
        : lossTableOrigin(partnerData.riskData.nationalSummary, nationalSummary),
      impactByAsset: lossTableOrigin(partnerData.riskData.impactByAsset, effectiveImpactByAsset),
      impactBySector: lossTableOrigin(partnerData.riskData.impactBySector, impactBySector),
      regionalSummaryBySector: lossTableOrigin(
        partnerData.riskData.regionalSummaryBySector,
        regionalSummaryBySector
      ),
    }),
    nationalSummary: (effectiveNationalSummary || []) as any,
    impactByAsset: (effectiveImpactByAsset || []) as any,
    impactBySector: (impactBySector || []) as any,
    regionalSummary: normalizedRegionalSummary as any,
    regionalSummaryBySector: (regionalSummaryBySector || []) as any,
    damagedBuildings: (damagedBuildings as any) || null,
    damagedRoads: (damagedRoads as any) || null,
    events,
    exposureData,
    economicDamageData: [...sectorEconomicData, ...assetEconomicData], // Combined for backward compatibility
    sectorEconomicData,
    assetEconomicData,
    assetExposureData,
    regionalImpactsData, // Add regional impacts to the result
    sectorSpecificEvents, // Sector-specific events for filtering
    dataSourceInfo: {
      countryCode,
      cycloneTrackSource,
      eventMetadataSource,
      riskDataSource,
      hazardLayerSource,
    },
    partnerHazardLayers: partnerData.hazardLayers,
    fetchedEventRecords: eventRecords,
    activeEventRecord,
    damagedBuildingsRowId: partnerData.riskData.damagedBuildingsRowId,
    damagedRoadsRowId: partnerData.riskData.damagedRoadsRowId,
  };
}

/** Whether the API supplied any of the risk tables, in any of the forms the dashboard reads. */
export function hasPartnerRiskData(riskData: PartnerRiskBundle): boolean {
  return Boolean(
    riskData.regionalImpacts ||
    riskData.regionalImpactsBySector ||
    riskData.exposureByCluster ||
    riskData.regionalSummary.length > 0 ||
    riskData.regionalSummaryBySector.length > 0 ||
    riskData.impactByAsset.length > 0 ||
    riskData.impactBySector.length > 0 ||
    riskData.nationalSummary.length > 0
  );
}

export async function loadSupplementaryRealData(
  options: Omit<RealDataLoadOptions, 'includeDamagedAssets' | 'includeSupplementaryData'> & {
    regionalSummary: Array<Record<string, unknown>>;
  }
): Promise<
  {
    /** Where the risk tables came from, which the first pass can only guess at */
    riskDataSource: DataSource;
  } & Pick<
    RealDataLoadResult,
    | 'nationalSummary'
    | 'impactByAsset'
    | 'lossSources'
    | 'impactBySector'
    | 'regionalSummaryBySector'
    | 'exposureByCluster'
    | 'exposureData'
    | 'economicDamageData'
    | 'sectorEconomicData'
    | 'assetEconomicData'
    | 'assetExposureData'
    | 'sectorSpecificEvents'
  >
> {
  const { signal, countryCode = 'VU', regionalSummary, selectedEventIds = [], dateRange } = options;
  const basePath = DATA_PATH[countryCode];

  if (process.env.NODE_ENV !== 'production') {
    console.log(`[loadSupplementaryRealData] Loading for ${countryCode} from ${basePath}`);
  }

  // Same event selection as loadAllRealData, so both describe the same event
  const partnerData = await loadPartnerApiCountryDataDeduped(
    countryCode,
    signal,
    selectedEventIds,
    dateRange
  );
  const strictPartnerApi =
    (isPartnerApiEnabled() && isPartnerApiCountryEnabled(countryCode)) ||
    isPartnerApiCountryStrict(countryCode);

  const [
    regionalImpactsBySectorGeoJSON,
    exposureByCluster,
    nationalSummary,
    impactByAsset,
    impactBySector,
    regionalSummaryBySector,
  ] = await Promise.all([
    partnerData.riskData.regionalImpactsBySector
      ? Promise.resolve(partnerData.riskData.regionalImpactsBySector)
      : strictPartnerApi
        ? Promise.resolve(null)
        : loadRegionalImpactsBySector({ signal, basePath, countryCode }),
    partnerData.riskData.exposureByCluster
      ? Promise.resolve(partnerData.riskData.exposureByCluster)
      : strictPartnerApi
        ? Promise.resolve(null)
        : loadExposureByCluster({ signal, basePath, countryCode }),
    partnerData.riskData.nationalSummary.length > 0
      ? Promise.resolve(partnerData.riskData.nationalSummary)
      : strictPartnerApi
        ? Promise.resolve(null)
        : loadNationalSummary({ signal, basePath, countryCode }),
    partnerData.riskData.impactByAsset.length > 0
      ? Promise.resolve(partnerData.riskData.impactByAsset)
      : strictPartnerApi
        ? Promise.resolve(null)
        : loadImpactByAssetType({ signal, basePath, countryCode }),
    partnerData.riskData.impactBySector.length > 0
      ? Promise.resolve(partnerData.riskData.impactBySector)
      : strictPartnerApi
        ? Promise.resolve(null)
        : loadImpactBySector({ signal, basePath, countryCode }),
    partnerData.riskData.regionalSummaryBySector.length > 0
      ? Promise.resolve(partnerData.riskData.regionalSummaryBySector)
      : strictPartnerApi
        ? Promise.resolve(null)
        : loadRegionalSummaryBySector({ signal, basePath, countryCode }),
  ]);

  if (process.env.NODE_ENV !== 'production') {
    console.log(`[loadSupplementaryRealData] Loaded CSV files:`, {
      impactByAsset: impactByAsset ? `${(impactByAsset as any[]).length} rows` : 'null',
      impactBySector: impactBySector ? `${(impactBySector as any[]).length} rows` : 'null',
    });
  }

  const impactByAssetFromPartner = partnerData.riskData.impactByAsset;
  const nationalSummaryFromPartner = buildNationalSummaryFromRegionalRows(
    partnerData.riskData.regionalSummary
  );
  const useNationalSummaryFallback =
    nationalSummaryFromPartner.length > 0 && !hasKnownLoss(nationalSummary);
  const effectiveNationalSummary = useNationalSummaryFallback
    ? nationalSummaryFromPartner
    : nationalSummary;
  const useImpactByAssetFallback =
    impactByAssetFromPartner.length > 0 && !hasKnownLoss(impactByAsset);
  const effectiveImpactByAsset = useImpactByAssetFallback
    ? impactByAssetFromPartner
    : impactByAsset;
  const activeEventRecord = strictPartnerApi
    ? partnerData.eventRecords.length > 0
      ? resolveActiveEventRecord(countryCode, partnerData.eventRecords, selectedEventIds, dateRange)
      : createCountryScopedEventRecord(countryCode, partnerData.eventMeta)
    : getDefaultEventRecord(countryCode);

  const sectorSpecificEvents = regionalImpactsBySectorGeoJSON
    ? convertRegionalImpactsBySectorToEvents(
        regionalImpactsBySectorGeoJSON,
        countryCode,
        activeEventRecord
      )
    : [];
  const exposureData = convertToExposureData(
    regionalSummaryBySector,
    regionalSummary,
    activeEventRecord
  );
  const sectorEconomicData = convertSectorEconomicData(impactBySector, activeEventRecord);
  const assetEconomicData = convertAssetEconomicData(effectiveImpactByAsset, activeEventRecord);
  const assetExposureData = processAssetExposureData(exposureByCluster);

  if (process.env.NODE_ENV !== 'production') {
    console.log(`[loadSupplementaryRealData] Converted data:`, {
      sectorEconomicData: `${sectorEconomicData.length} rows`,
      assetEconomicData: `${assetEconomicData.length} rows`,
    });
  }

  return {
    riskDataSource: hasPartnerRiskData(partnerData.riskData) ? 'partner_api' : 'local_files',
    lossSources: definedSources({
      nationalSummary: useNationalSummaryFallback
        ? 'partner_api_derived'
        : lossTableOrigin(partnerData.riskData.nationalSummary, nationalSummary),
      impactByAsset: lossTableOrigin(partnerData.riskData.impactByAsset, effectiveImpactByAsset),
      impactBySector: lossTableOrigin(partnerData.riskData.impactBySector, impactBySector),
      regionalSummaryBySector: lossTableOrigin(
        partnerData.riskData.regionalSummaryBySector,
        regionalSummaryBySector
      ),
    }),
    nationalSummary: (effectiveNationalSummary || []) as any,
    impactByAsset: (effectiveImpactByAsset || []) as any,
    impactBySector: (impactBySector || []) as any,
    regionalSummaryBySector: (regionalSummaryBySector || []) as any,
    exposureByCluster: (exposureByCluster as any) || null,
    exposureData,
    economicDamageData: [...sectorEconomicData, ...assetEconomicData],
    sectorEconomicData,
    assetEconomicData,
    assetExposureData,
    sectorSpecificEvents,
  };
}

/**
 * Map asset types to their appropriate sectors
 */
function mapAssetToSector(assetType: string): string {
  const assetSectorMap: Record<string, string> = {
    School: 'Education',
    Hospital: 'Public',
    'Health Facility': 'Public',
    Health_Facility: 'Public',
    'Residential Building': 'Residential',
    Residential_Building: 'Residential',
    House: 'Residential',
    Road: 'Infrastructure',
    Bridge: 'Infrastructure',
    Port: 'Infrastructure',
    Airport: 'Infrastructure',
    Power_Station: 'Infrastructure',
    Water_Treatment: 'Infrastructure',
    Commercial: 'Productive',
    Office: 'Productive',
    Factory: 'Productive',
    Farm: 'Productive',
  };
  return assetSectorMap[assetType] || 'Other';
}

/**
 * Convert regional summary by sector CSV to ExposureData format
 * Uses sector-specific data for proper filtering
 *
 * CRITICAL: regional-summary-by-sector.csv has NO population columns.
 * Population is attributed proportionally from regional-summary.csv based on exposed value.
 */
function convertToExposureData(
  regionalSummaryBySector: any,
  regionalSummary: any | undefined,
  eventRecord: Pick<EventRecord, 'id' | 'date'>
): any[] {
  if (!regionalSummaryBySector || !Array.isArray(regionalSummaryBySector)) return [];

  // Build region -> population lookup from full regional summary
  const regionPopulationMap: Record<
    string,
    { total: number; exposed: number; totalExposedValue: number }
  > = {};

  if (regionalSummary && Array.isArray(regionalSummary)) {
    for (const region of regionalSummary) {
      const regionName = String(region.Region || '').trim();
      if (!regionName) continue;

      regionPopulationMap[regionName] = {
        total: Number(region.Total_Population) || 0,
        exposed: Number(region.Population_Exposed_To_Any_Hazard) || 0,
        totalExposedValue: Number(region.Total_Exposed_Value_To_Any_Hazard) || 0,
      };
    }
  }

  return regionalSummaryBySector.map((row, index) => {
    const regionName = String(row.Region || 'Unknown').trim();
    const exposedValue = Number(row.Total_Exposed_Value) || 0;

    // Attribute population proportionally based on this sector's share of regional exposed value
    let attributedPopulation = 0;
    const regionData = regionPopulationMap[regionName];
    if (regionData && regionData.totalExposedValue > 0 && exposedValue > 0) {
      const proportion = exposedValue / regionData.totalExposedValue;
      attributedPopulation = Math.round(regionData.exposed * proportion);
    }

    return {
      id: `exposure-${index}`,
      hazardId: MULTI_HAZARD_ID,
      sectorId: row.Sector || 'Unknown',
      eventId: eventRecord.id,
      eventDate: eventRecord.date,
      region: regionName,
      population: attributedPopulation,
      assets: exposedValue,
      infrastructure: 0, // Not available in regional-summary-by-sector.csv (only in full regional-summary)
      buildingCount: Number(row.Number_Exposed_Buildings) || 0,
    };
  });
}

/** A number when the source value is known (zero included), else null: never 0 for unavailable (TD-021C) */
const knownOrNull = (raw: unknown): number | null => {
  const value = readLoss(raw);
  return value.status === 'known' ? value.value : null;
};

/** Flood loss is the sum of the coastal and fluvial columns; unavailable unless both are known */
const floodLossOf = (row: Record<string, unknown>): number | null => {
  const coastal = knownOrNull(row.Total_Coastal_Loss);
  const fluvial = knownOrNull(row.Total_Fluvial_Loss);
  return coastal === null || fluvial === null ? null : coastal + fluvial;
};

/** The event's year from its date, or null when the date has none (there is no default year) */
const yearOfDate = (date: string | undefined): number | null => {
  const year = Number.parseInt((date ?? '').slice(0, 4), 10);
  return Number.isFinite(year) ? year : null;
};

/**
 * Convert impact by sector CSV to EconomicDamageData format (sector-level)
 */
export function convertSectorEconomicData(
  impactBySector: any,
  eventRecord: Pick<EventRecord, 'id' | 'date'> & { countryCode: CountryCode }
): any[] {
  if (!impactBySector || !Array.isArray(impactBySector)) {
    if (process.env.NODE_ENV !== 'production') {
      console.log(
        `[convertSectorEconomicData] Received null/non-array for ${eventRecord.countryCode}:`,
        impactBySector
      );
    }
    return [];
  }

  if (process.env.NODE_ENV !== 'production') {
    console.log(
      `[convertSectorEconomicData] Converting ${impactBySector.length} rows for ${eventRecord.countryCode}`
    );
    if (impactBySector.length > 0) {
      console.log(`[convertSectorEconomicData] First row:`, impactBySector[0]);
    }
  }

  const normalizedYear = yearOfDate(eventRecord.date);

  const converted = impactBySector.map((row, index) => ({
    id: `damage-sector-${index}`,
    hazardId: MULTI_HAZARD_ID,
    sectorId: row.Sector || 'Unknown',
    region: row.Region || 'National',
    // Wind loss; flood loss (coastal + fluvial). Not "direct" and "indirect": the source does not say so.
    directLoss: knownOrNull(row.Total_Wind_Loss),
    indirectLoss: floodLossOf(row),
    totalLoss: knownOrNull(row.Total_Loss),
    // Damaged buildings only. Exposed buildings are a different measure and are never substituted.
    buildingCount: knownOrNull(row.Number_Damaged_Buildings),
    year: normalizedYear,
    eventId: eventRecord.id,
    eventDate: eventRecord.date,
    sector: row.Sector || 'Unknown',
  }));

  if (process.env.NODE_ENV !== 'production') {
    console.log(`[convertSectorEconomicData] Converted ${converted.length} rows`);
  }

  return converted;
}

/**
 * Convert impact by asset type CSV to AssetDamageData format (asset-level)
 */
export function convertAssetEconomicData(
  impactByAsset: any,
  eventRecord: Pick<EventRecord, 'id' | 'date'> & { countryCode: CountryCode }
): any[] {
  if (!impactByAsset || !Array.isArray(impactByAsset)) {
    if (process.env.NODE_ENV !== 'production') {
      console.log(
        `[convertAssetEconomicData] Received null/non-array for ${eventRecord.countryCode}:`,
        impactByAsset
      );
    }
    return [];
  }

  if (process.env.NODE_ENV !== 'production') {
    console.log(
      `[convertAssetEconomicData] Converting ${impactByAsset.length} rows for ${eventRecord.countryCode}`
    );
    if (impactByAsset.length > 0) {
      console.log(`[convertAssetEconomicData] First row:`, impactByAsset[0]);
    }
  }

  const normalizedYear = yearOfDate(eventRecord.date);

  const converted = impactByAsset.map((row, index) => ({
    id: `damage-asset-${index}`,
    hazardId: MULTI_HAZARD_ID,
    assetType: row.Asset || 'Unknown',
    sectorId: mapAssetToSector(row.Asset || 'Unknown'), // Correct sector mapping
    // Damaged assets only; the exposed count is a different measure and is never substituted
    assetCount: knownOrNull(row.Number_Damaged),
    directLoss: knownOrNull(row.Total_Wind_Loss),
    indirectLoss: floodLossOf(row),
    totalLoss: knownOrNull(row.Total_Loss),
    year: normalizedYear,
    eventId: eventRecord.id,
    eventDate: eventRecord.date,
  }));

  if (process.env.NODE_ENV !== 'production') {
    console.log(`[convertAssetEconomicData] Converted ${converted.length} rows`);
  }

  return converted;
}

/**
 * Process wind intensity distribution from national summary data
 */
export function processWindIntensityData(nationalSummary: any): any {
  if (!nationalSummary || !Array.isArray(nationalSummary) || nationalSummary.length === 0) {
    return null;
  }

  const data = nationalSummary[0]; // National summary has single row

  return {
    ranges: [
      {
        label: '<83 km/h',
        buildings: Number(data['Wind_Gusts_kmph.range_<_83.Buildings']) || 0,
        population: Number(data['Wind_Gusts_kmph.range_<_83.Population']) || 0,
        totalLoss: Number(data['Wind_Gusts_kmph.range_<_83.Total_Loss']) || 0,
      },
      {
        label: '83-125 km/h',
        buildings: Number(data['Wind_Gusts_kmph.range_83_125.Buildings']) || 0,
        population: Number(data['Wind_Gusts_kmph.range_83_125.Population']) || 0,
        totalLoss: Number(data['Wind_Gusts_kmph.range_83_125.Total_Loss']) || 0,
      },
      {
        label: '125-164 km/h',
        buildings: Number(data['Wind_Gusts_kmph.range_125_164.Buildings']) || 0,
        population: Number(data['Wind_Gusts_kmph.range_125_164.Population']) || 0,
        totalLoss: Number(data['Wind_Gusts_kmph.range_125_164.Total_Loss']) || 0,
      },
      {
        label: '164-224 km/h',
        buildings: Number(data['Wind_Gusts_kmph.range_164_224.Buildings']) || 0,
        population: Number(data['Wind_Gusts_kmph.range_164_224.Population']) || 0,
        totalLoss: Number(data['Wind_Gusts_kmph.range_164_224.Total_Loss']) || 0,
      },
      {
        label: '224-280 km/h',
        buildings: Number(data['Wind_Gusts_kmph.range_224_280.Buildings']) || 0,
        population: Number(data['Wind_Gusts_kmph.range_224_280.Population']) || 0,
        totalLoss: Number(data['Wind_Gusts_kmph.range_224_280.Total_Loss']) || 0,
      },
      {
        label: '280+ km/h',
        buildings: Number(data['Wind_Gusts_kmph.range_280_+.Buildings']) || 0,
        population: Number(data['Wind_Gusts_kmph.range_280_+.Population']) || 0,
        totalLoss: Number(data['Wind_Gusts_kmph.range_280_+.Total_Loss']) || 0,
      },
    ],
  };
}

/**
 * Load damaged buildings from database API (preferred) or geojson file (fallback)
 * The database provides better performance for large datasets
 */
export async function loadDamagedBuildings(
  options: {
    signal?: AbortSignal;
    countryCode?: CountryCode;
    selectedEventIds?: string[];
    dateRange?: { start?: string; end?: string };
    eventRecords?: EventRecord[];
  } = {}
) {
  const { signal, countryCode = 'VU', selectedEventIds = [], dateRange, eventRecords } = options;
  const recordPool =
    eventRecords && eventRecords.length > 0 ? eventRecords : getLocalEventRecords(countryCode);
  const eventRecord = resolveActiveEventRecord(
    countryCode,
    recordPool,
    selectedEventIds,
    dateRange
  );
  // Try API first (database)
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 15000);
    if (signal) {
      if (signal.aborted) {
        controller.abort();
      } else {
        signal.addEventListener('abort', () => controller.abort(), { once: true });
      }
    }
    const [minLng, minLat, maxLng, maxLat] = eventRecord.bbox;
    const params = new URLSearchParams({
      bbox: `${minLng},${minLat},${maxLng},${maxLat}`,
      country: countryCode,
      limit: '100000',
      event_id: eventRecord.id,
    });
    if (dateRange?.start) {
      params.set('date_start', dateRange.start);
    }
    if (dateRange?.end) {
      params.set('date_end', dateRange.end);
    }
    let response: Response;
    try {
      const buildingsApiPath = withBasePath('/api/buildings');
      response = await fetch(`${buildingsApiPath}?${params.toString()}`, {
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timeoutId);
    }

    if (response.ok) {
      const data = await response.json();
      const isDegraded =
        response.headers.get('X-Data-Status') === 'degraded' || data?.degraded === true;
      const featureCount = Array.isArray(data?.features) ? data.features.length : 0;

      if (!isDegraded && featureCount > 0) {
        console.log(`✅ Loaded ${featureCount} buildings from DATABASE`);
        return data;
      }

      if (!isDegraded && featureCount === 0) {
        console.warn('⚠️ Buildings API returned 0 features');
      }

      return null;
    }
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      if (signal?.aborted) {
        return null;
      }
    } else {
      console.warn('⚠️ Database API unavailable:', error instanceof Error ? error.message : error);
    }
  }

  return null;
}

/**
 * Load damaged roads from database API
 */
export async function loadDamagedRoads(
  options: {
    signal?: AbortSignal;
    countryCode?: CountryCode;
    selectedEventIds?: string[];
    dateRange?: { start?: string; end?: string };
    eventRecords?: EventRecord[];
  } = {}
) {
  const { signal, countryCode = 'VU', selectedEventIds = [], dateRange, eventRecords } = options;
  const recordPool =
    eventRecords && eventRecords.length > 0 ? eventRecords : getLocalEventRecords(countryCode);
  const eventRecord = resolveActiveEventRecord(
    countryCode,
    recordPool,
    selectedEventIds,
    dateRange
  );
  // Try API first (database)
  try {
    const [minLng, minLat, maxLng, maxLat] = eventRecord.bbox;
    const roadsApiPath = withBasePath('/api/roads');
    const params = new URLSearchParams({
      bbox: `${minLng},${minLat},${maxLng},${maxLat}`,
      country: countryCode,
      limit: '10000',
      event_id: eventRecord.id,
    });
    if (dateRange?.start) {
      params.set('date_start', dateRange.start);
    }
    if (dateRange?.end) {
      params.set('date_end', dateRange.end);
    }
    const url = `${roadsApiPath}?${params.toString()}`;
    console.log('🔍 Attempting to load roads from API:', url);

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 15000);
    if (signal) {
      if (signal.aborted) {
        controller.abort();
      } else {
        signal.addEventListener('abort', () => controller.abort(), { once: true });
      }
    }
    let response: Response;
    try {
      response = await fetch(url, {
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timeoutId);
    }

    console.log('📡 API response status:', response.status, response.statusText);

    if (response.ok) {
      const data = await response.json();
      const isDegraded =
        response.headers.get('X-Data-Status') === 'degraded' || data?.degraded === true;
      const featureCount = Array.isArray(data?.features) ? data.features.length : 0;

      if (!isDegraded && featureCount > 0) {
        console.log(`✅ Loaded ${featureCount} roads from DATABASE`);
        console.log(
          '   Sample Total_Loss values:',
          data.features?.slice(0, 3).map((f: any) => f.properties?.Total_Loss)
        );
        return data;
      }

      if (!isDegraded && featureCount === 0) {
        console.warn('⚠️ Roads API returned 0 features');
      }

      if (isDegraded) {
        console.warn('⚠️ Roads API is degraded');
      }

      return null;
    } else {
      console.warn(`⚠️ API returned ${response.status}: ${response.statusText}`);
    }
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      if (signal?.aborted) {
        return null;
      }
    } else {
      console.warn('⚠️ Roads API unavailable:', error instanceof Error ? error.message : error);
    }
  }

  return null;
}

/**
 * Load regional summary by sector CSV data
 */
