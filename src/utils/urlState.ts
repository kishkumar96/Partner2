/**
 * URL State Management
 *
 * Serialize/deserialize application state to/from URL query parameters.
 * Enables shareable links and bookmarking of specific map views.
 *
 * Example URL:
 * /vanuatu?lat=-17.7&lng=168.3&zoom=10&hazards=cyclone&layers=buildings,roads
 */

import { BASEMAP_STYLES } from '@/utils/basemaps';
import { SHARED_MOBILE_PANELS, type SharedMobilePanel } from '@/utils/mobilePanel';
import { parseAdvisoryPin } from '@/utils/advisoryLink';
import { HAZARD_PRODUCTS } from '@/utils/hazardZarr';
import { FLOOD_PRODUCTS } from '@/utils/floodDepthStore';
import { MAP_LAYER_IDS, parseLayerTokens } from '@/utils/overlayLayers';

/**
 * Map state that can be persisted in URL
 */
export interface MapURLState {
  // Map view
  center?: { lat: number; lng: number };
  zoom?: number;

  // Region selection
  region?: string | null;

  // Filters
  hazards?: string[];
  sectors?: string[];
  events?: string[];
  /**
   * The run (advisory) on screen, by the id of its model run. `events` can only say "the newest" for the
   * newest advisory, so a link that must keep showing one forecast needs this as well (see advisoryLink).
   */
  advisory?: string;
  dateStart?: string;
  dateEnd?: string;
  aggregation?: 'district' | 'province';

  // Layer visibility
  layers?: string[];
  mapStyle?: 'loss' | 'wind';
  basemap?: string;

  // Cyclone animation
  cycloneIndex?: number;
  storyMode?: boolean;

  // Panel states
  showFilters?: boolean;
  showMapControls?: boolean;
  showSummary?: boolean;
  /**
   * The phone layout's open panel (`panel=impacts`). Omitted means the plain map. Never set by
   * desktop, and the sheet's height is not shared.
   */
  mobilePanel?: SharedMobilePanel;

  /**
   * Pacific EEZ outlines. Omitted means on; only an explicit off is written (`eez=off`), so a link
   * that turned them off still has them off when opened.
   */
  eezVisible?: boolean;

  // Hazard scenario (SLR x return-period/event pick out of a multi-scenario
  // catalog, currently Cook Islands only) -- the user's explicit choice, not
  // whatever default it happens to resolve to, so a shared link reproduces
  // exactly what the sender was looking at rather than "whatever's first."
  hazardScenarioProduct?: string;
  hazardScenarioSlr?: number;
  hazardScenarioReturnPeriod?: number;
  hazardScenarioEvent?: string;

  // What the dashboard shows: one event's impact, or planning scenarios.
  // Absent means "the country's default" (see DashboardView).
  viewMode?: 'event' | 'planning';
}

/** The country's own opening view: a link at that view leaves the position out (TC14) */
export interface DefaultMapView {
  center: { lat: number; lng: number };
  zoom: number;
}

/** A country's opening view from its config, whose centre is [lng, lat] */
export function countryDefaultView(country: {
  center: [number, number];
  zoom: number;
}): DefaultMapView {
  return { center: { lat: country.center[1], lng: country.center[0] }, zoom: country.zoom };
}

/** Close enough to the opening view that writing it would only lengthen the link (about 1 km, a tenth of a zoom) */
function isDefaultView(state: MapURLState, view: DefaultMapView | undefined): boolean {
  if (!view || !state.center || state.zoom === undefined) return false;
  return (
    Math.abs(state.center.lat - view.center.lat) < 0.01 &&
    Math.abs(state.center.lng - view.center.lng) < 0.01 &&
    Math.abs(state.zoom - view.zoom) < 0.1
  );
}

export function serializeMapState(
  state: MapURLState,
  options: { defaultView?: DefaultMapView } = {}
): URLSearchParams {
  const params = new URLSearchParams();

  // Only finite numbers are written: a link must never carry "NaN" or "Infinity". A position equal to the
  // country's opening view is left out, so a plain link stays plain (TC14).
  const atDefault = isDefaultView(state, options.defaultView);
  if (
    !atDefault &&
    state.center &&
    Number.isFinite(state.center.lat) &&
    Number.isFinite(state.center.lng)
  ) {
    params.set('lat', state.center.lat.toFixed(4));
    params.set('lng', state.center.lng.toFixed(4));
  }
  if (!atDefault && state.zoom !== undefined && Number.isFinite(state.zoom)) {
    params.set('zoom', state.zoom.toFixed(1));
  }

  if (state.region) {
    params.set('region', state.region);
  }

  if (state.hazards?.length) params.set('hazards', state.hazards.join(','));
  if (state.sectors?.length) params.set('sectors', state.sectors.join(','));
  if (state.events?.length) params.set('events', state.events.join(','));
  if (state.advisory) params.set('advisory', state.advisory);
  if (state.dateStart) params.set('dateStart', state.dateStart);
  if (state.dateEnd) params.set('dateEnd', state.dateEnd);
  if (state.aggregation && state.aggregation !== 'district') params.set('agg', state.aggregation);

  if (state.layers?.length) params.set('layers', state.layers.join(','));
  if (state.mapStyle && state.mapStyle !== 'loss') params.set('style', state.mapStyle);
  if (state.basemap) {
    const defaultBasemap = 'https://basemaps.cartocdn.com/gl/positron-gl-style/style.json';
    if (state.basemap !== defaultBasemap) {
      params.set('basemap', encodeBasemapUrl(state.basemap));
    }
  }

  if (state.cycloneIndex !== undefined && state.cycloneIndex > 0) {
    params.set('cyclone', String(state.cycloneIndex));
  }
  if (state.storyMode) params.set('story', 'true');
  if (state.showFilters) params.set('filters', 'true');
  // Both states are written: a link without "map" opens map controls unless it opens Filters, which share
  // their column, so a closed panel must be said explicitly
  if (state.showMapControls === false) params.set('map', 'off');
  else if (state.showMapControls) params.set('map', 'true');
  // The summary is open by default, so only closing it is written (TC14); "summary=true" is still read
  if (state.showSummary === false) params.set('summary', 'off');
  if (state.viewMode) params.set('mode', state.viewMode);
  if (state.mobilePanel) params.set('panel', state.mobilePanel);
  if (state.eezVisible === false) params.set('eez', 'off');

  if (state.hazardScenarioProduct) {
    params.set('hazProduct', state.hazardScenarioProduct);
    if (state.hazardScenarioSlr !== undefined && Number.isFinite(state.hazardScenarioSlr)) {
      params.set('hazSlr', String(state.hazardScenarioSlr));
    }
    if (
      state.hazardScenarioReturnPeriod !== undefined &&
      Number.isFinite(state.hazardScenarioReturnPeriod)
    ) {
      params.set('hazRp', String(state.hazardScenarioReturnPeriod));
    }
    if (state.hazardScenarioEvent) {
      params.set('hazEvent', state.hazardScenarioEvent);
    }
  }

  return params;
}

/** One parameter of a link that was refused, and why: for tests, and so a substitution can be disclosed */
export interface UrlIssue {
  param: string;
  value: string;
  reason: string;
}

// A plain decimal only. No exponent ("1e2"), no "Infinity" or "NaN", no hex, no thousands separators, no trailing
// text ("12abc"): parseFloat would accept the last and the first, and a map position must never be a surprise.
const PLAIN_DECIMAL = /^[+-]?(\d+\.?\d*|\.\d+)$/;
const PLAIN_INTEGER = /^\d+$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
// Printable text only, no markup characters: names and ids in a link are looked up, never trusted as content
const SAFE_TEXT = /^[^\u0000-\u001f\u007f<>"`\\]{1,100}$/;
const MAX_LIST_ITEMS = 50;
/** Zoom MapLibre supports for this app: below 0 or past street level is not a real view */
const ZOOM_RANGE = { min: 0, max: 22 } as const;

/**
 * The state a link names, with every parameter checked by type and range (TD-018). A link is external input:
 * nothing in it is trusted. A parameter that is empty, repeated, not the right type, out of range or not a known
 * value is IGNORED and recorded in `issues`, so the page falls back to its documented default instead of
 * receiving NaN, Infinity or an arbitrary string. Never throws.
 *
 *   lat -90..90, lng -180..180 (both needed)   zoom 0..22            plain decimals only (no 1e2, 12abc, NaN)
 *   cyclone, hazRp: whole numbers              hazSlr 0..10 m        advisory: letters, digits, _ and -, not first -
 *   agg, style, mode, panel: known words       map, filters, summary, story: only "true" turns them on
 *                                               summary=off and map=off close them (both open by default)
 *   dateStart, dateEnd: real YYYY-MM-DD        lists: up to 50 plain items of up to 100 characters
 *   basemap: a known name, or an https:// style address
 *   hazProduct: a known product (the scenario is ignored whole if it is not)
 */
export function inspectMapState(params: URLSearchParams): {
  state: Partial<MapURLState>;
  issues: UrlIssue[];
} {
  const state: Partial<MapURLState> = {};
  const issues: UrlIssue[] = [];
  const refuse = (param: string, value: string, reason: string) =>
    issues.push({ param, value, reason });

  /** The one value of a parameter, or undefined when absent, empty or repeated (ambiguous: none is used) */
  const single = (key: string): string | undefined => {
    const all = params.getAll(key);
    if (all.length === 0) return undefined;
    if (all.length > 1) {
      refuse(key, all.join(' | '), 'repeated');
      return undefined;
    }
    const value = all[0].trim();
    if (value === '') {
      refuse(key, '', 'empty');
      return undefined;
    }
    return value;
  };
  const decimal = (key: string, min: number, max: number): number | undefined => {
    const value = single(key);
    if (value === undefined) return undefined;
    if (!PLAIN_DECIMAL.test(value)) {
      refuse(key, value, 'not a plain number');
      return undefined;
    }
    const n = Number(value);
    if (!Number.isFinite(n) || n < min || n > max) {
      refuse(key, value, `outside ${min} to ${max}`);
      return undefined;
    }
    return n;
  };
  const integer = (key: string, max: number): number | undefined => {
    const value = single(key);
    if (value === undefined) return undefined;
    const n = PLAIN_INTEGER.test(value) ? Number(value) : Number.NaN;
    if (!Number.isSafeInteger(n) || n > max) {
      refuse(key, value, `not a whole number up to ${max}`);
      return undefined;
    }
    return n;
  };
  const text = (key: string): string | undefined => {
    const value = single(key);
    if (value === undefined) return undefined;
    if (!SAFE_TEXT.test(value)) {
      refuse(key, value, 'not plain text of up to 100 characters');
      return undefined;
    }
    return value;
  };
  const list = (key: string): string[] | undefined => {
    const value = single(key);
    if (value === undefined) return undefined;
    const items: string[] = [];
    for (const raw of value.split(',')) {
      const item = raw.trim();
      if (item === '') continue;
      if (!SAFE_TEXT.test(item))
        refuse(key, item, 'item is not plain text of up to 100 characters');
      else if (items.length < MAX_LIST_ITEMS) items.push(item);
      else refuse(key, item, `more than ${MAX_LIST_ITEMS} items`);
    }
    return items.length > 0 ? items : undefined;
  };
  const date = (key: string): string | undefined => {
    const value = single(key);
    if (value === undefined) return undefined;
    // toISOString throws on an invalid date, so check validity first; a date that rolls over (30 February) does
    // not read back as itself and is refused too
    const parsed = ISO_DATE.test(value) ? new Date(`${value}T00:00:00Z`) : null;
    const real =
      parsed !== null && !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(value);
    if (!real) {
      refuse(key, value, 'not a real YYYY-MM-DD date');
      return undefined;
    }
    return value;
  };
  const word = <T extends string>(key: string, allowed: readonly T[]): T | undefined => {
    const value = single(key);
    if (value === undefined) return undefined;
    if (!(allowed as readonly string[]).includes(value)) {
      refuse(key, value, `not one of ${allowed.join(', ')}`);
      return undefined;
    }
    return value as T;
  };
  /** Only the exact word "true" turns a panel or mode on; anything else is the default (off) */
  const flag = (key: string): boolean => {
    const value = single(key);
    if (value === undefined) return false;
    if (value !== 'true') refuse(key, value, 'only "true" is read; the default applies');
    return value === 'true';
  };

  // Position: both coordinates, each in range, or neither
  const lat = decimal('lat', -90, 90);
  const lng = decimal('lng', -180, 180);
  if (lat !== undefined && lng !== undefined) state.center = { lat, lng };
  else if (lat !== undefined || lng !== undefined) {
    refuse(lat === undefined ? 'lat' : 'lng', '', 'a position needs both lat and lng');
  }
  const zoom = decimal('zoom', ZOOM_RANGE.min, ZOOM_RANGE.max);
  if (zoom !== undefined) state.zoom = zoom;

  const region = text('region');
  if (region) state.region = region;

  const hazards = list('hazards');
  if (hazards) state.hazards = hazards;
  const sectors = list('sectors');
  if (sectors) state.sectors = sectors;
  const events = list('events');
  if (events) state.events = events;

  const advisoryRaw = single('advisory');
  if (advisoryRaw !== undefined) {
    const advisory = parseAdvisoryPin(advisoryRaw);
    if (advisory) state.advisory = advisory;
    else refuse('advisory', advisoryRaw, 'not a valid advisory identifier');
  }

  const dateStart = date('dateStart');
  if (dateStart) state.dateStart = dateStart;
  const dateEnd = date('dateEnd');
  if (dateEnd) state.dateEnd = dateEnd;

  const agg = word('agg', ['province', 'district'] as const);
  if (agg) state.aggregation = agg;
  const layerItems = list('layers');
  if (layerItems) {
    const { tokens, unknown } = parseLayerTokens(layerItems);
    for (const name of unknown) {
      refuse('layers', name, `not an overlay this map has (${MAP_LAYER_IDS.join(', ')})`);
    }
    if (tokens) state.layers = tokens;
  }
  const style = word('style', ['loss', 'wind'] as const);
  if (style) state.mapStyle = style;

  const basemap = single('basemap');
  if (basemap !== undefined) {
    const decoded = decodeBasemapUrl(basemap);
    if (decoded) state.basemap = decoded;
    else refuse('basemap', basemap, 'not a known basemap or an https:// style address');
  }

  const cyclone = integer('cyclone', 100000);
  if (cyclone !== undefined) state.cycloneIndex = cyclone;

  if (flag('story')) state.storyMode = true;
  if (flag('filters')) state.showFilters = true;
  if (single('map') === 'off') state.showMapControls = false;
  else if (flag('map')) state.showMapControls = true;
  if (single('summary') === 'off') state.showSummary = false;
  else if (flag('summary')) state.showSummary = true;
  const panel = word('panel', SHARED_MOBILE_PANELS as readonly SharedMobilePanel[]);
  if (panel) state.mobilePanel = panel;

  const eez = single('eez');
  if (eez !== undefined) {
    if (eez === 'off' || eez === '0' || eez === 'false') state.eezVisible = false;
    else refuse('eez', eez, 'only off, 0 or false is read; the default (on) applies');
  }
  const mode = word('mode', ['event', 'planning'] as const);
  if (mode) state.viewMode = mode;

  const product = word('hazProduct', [...Object.keys(HAZARD_PRODUCTS), ...FLOOD_PRODUCTS]);
  if (product) {
    state.hazardScenarioProduct = product;
    const slr = decimal('hazSlr', 0, 10);
    if (slr !== undefined) state.hazardScenarioSlr = slr;
    const returnPeriod = integer('hazRp', 100000);
    if (returnPeriod !== undefined) state.hazardScenarioReturnPeriod = returnPeriod;
    const event = text('hazEvent');
    if (event) state.hazardScenarioEvent = event;
  }
  return { state, issues };
}

export function deserializeMapState(params: URLSearchParams): Partial<MapURLState> {
  return inspectMapState(params).state;
}

function encodeBasemapUrl(url: string): string {
  const shortcuts: Record<string, string> = {
    [BASEMAP_STYLES.positron]: 'positron',
    [BASEMAP_STYLES.voyager]: 'voyager',
    [BASEMAP_STYLES.dark]: 'dark',
  };
  return shortcuts[url] || encodeURIComponent(url);
}

/** A known name, or an https:// style address; anything else (including a malformed %-escape) is refused (null) */
function decodeBasemapUrl(encoded: string): string | null {
  const shortcuts: Record<string, string> = {
    positron: BASEMAP_STYLES.positron,
    voyager: BASEMAP_STYLES.voyager,
    dark: BASEMAP_STYLES.dark,
  };
  if (shortcuts[encoded]) return shortcuts[encoded];
  try {
    const decoded = decodeURIComponent(encoded);
    return /^https:\/\/[^\u0000-\u001f\u007f<>"`\\]+$/.test(decoded) ? decoded : null;
  } catch {
    return null;
  }
}

export function buildShareableUrl(
  state: MapURLState,
  path: string,
  baseUrl?: string,
  defaultView?: DefaultMapView
): string {
  const params = serializeMapState(state, { defaultView });
  const base = baseUrl || (typeof window !== 'undefined' ? window.location.origin : '');
  const query = params.toString();
  return `${base}${path}${query ? `?${query}` : ''}`;
}

export async function copyShareableUrl(
  state: MapURLState,
  path: string,
  defaultView?: DefaultMapView
): Promise<boolean> {
  if (typeof window === 'undefined' || !navigator.clipboard) {
    return false;
  }

  try {
    const url = buildShareableUrl(state, path, undefined, defaultView);
    await navigator.clipboard.writeText(url);
    return true;
  } catch (error) {
    console.error('Failed to copy URL to clipboard:', error);
    return false;
  }
}

export function getZoomToDataState(
  dataType: 'buildings' | 'roads',
  bounds: { lat: number; lng: number }
): MapURLState {
  return {
    center: bounds,
    zoom: 14,
    layers: [dataType],
    mapStyle: 'loss',
  };
}
