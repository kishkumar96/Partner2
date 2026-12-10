import type { RealWMSLayer } from '@/data/realThreddsLayers';
import type { CountryCode } from '@/types/thredds';
import { HAZARD_PRODUCTS, hazardProductBounds, hazardZarrEnabled, storeFor } from './hazardZarr';
import { ZarrError, type ZarrHttpStore } from './zarrReader';
import {
  FLOOD_DEPTH_FORMAT,
  FLOOD_TILE_MAX_ZOOM,
  floodCatalogOf,
  floodScenarios,
  isFloodDepthStore,
  type FloodStoreCatalog,
} from './floodDepthStore';

/**
 * The hazard scenarios a Zarr store holds, as dashboard layers.
 *
 * The API needs to say only where the store is: one `hazard_information` row with protocol `zarr` and
 * the store's address. Which scenarios exist (sea-level rises, return periods, events) is written in
 * the store itself, so there is no row per scenario and no scenario columns to add to the API.
 */

export interface ZarrCatalogScenario {
  source: string;
  slr: number;
  /** A return period in years, or an event label, as the store spells it */
  selector: string;
  returnPeriodYears: number | null;
  eventLabel: string | null;
}

export interface ZarrCatalog {
  scenarios: ZarrCatalogScenario[];
  /** [west, south, east, north] per product */
  bounds: Record<string, [number, number, number, number]>;
  /** Some product could not be read (a server error, not a missing upload); do not remember this listing */
  partial?: boolean;
}

const unique = (values: Array<number | string>) => new Set(values).size === values.length;

/** Whether a coordinate array holds real labels. A half-uploaded group reads back blanks or repeats. */
function usable(values: Array<number | string>, kind: 'number' | 'label'): boolean {
  if (values.length === 0 || !unique(values)) return false;
  return kind === 'number'
    ? values.every(value => typeof value === 'number' && Number.isFinite(value))
    : values.every(value => typeof value === 'string' && value.trim() !== '');
}

/** Every scenario of every product the store has, skipping a product whose upload is incomplete. */
export async function listHazardScenarios(store: ZarrHttpStore): Promise<ZarrCatalog> {
  const catalog: ZarrCatalog = { scenarios: [], bounds: {} };
  const failures: unknown[] = [];
  for (const [source, { group, dim }] of Object.entries(HAZARD_PRODUCTS)) {
    try {
      await store.arrayMeta(`${group}/depth`);
    } catch (error) {
      if (error instanceof ZarrError && error.message.startsWith('the store has no array'))
        continue;
      throw error;
    }
    try {
      const [slrValues, selectorValues] = await Promise.all([
        store.vector(`${group}/slr`),
        store.vector(`${group}/${dim}`),
      ]);
      const isEvent = dim === 'event';
      if (!usable(slrValues, 'number') || !usable(selectorValues, isEvent ? 'label' : 'number')) {
        console.warn(
          `Hazard store: '${group}' has no readable ${dim} labels or slr values (incomplete upload?), skipping.`
        );
        continue;
      }
      const bounds = await hazardProductBounds(store, source);
      const selectors = [...selectorValues].sort((a, b) =>
        isEvent ? 0 : (a as number) - (b as number)
      );
      catalog.bounds[source] = bounds;
      for (const slr of [...(slrValues as number[])].sort((a, b) => a - b)) {
        for (const selector of selectors) {
          catalog.scenarios.push({
            source,
            slr,
            selector: String(selector),
            returnPeriodYears: isEvent ? null : (selector as number),
            eventLabel: isEvent ? (selector as string) : null,
          });
        }
      }
    } catch (error) {
      // One product failing (say a throttled chunk) must not discard the products that read fine.
      if (error instanceof Error && error.name === 'AbortError') throw error;
      failures.push(error);
      console.warn(`Hazard store: '${group}' could not be read, skipping.`, error);
    }
  }
  if (failures.length > 0) {
    // Nothing readable at all: report the failure, so it is retried instead of remembered as empty.
    if (catalog.scenarios.length === 0) throw failures[0];
    catalog.partial = true;
  }
  return catalog;
}

/** The scenario's layer name, spelled the way the server's catalogue spells it. */
export function scenarioLayerName(scenario: ZarrCatalogScenario): string {
  return scenario.eventLabel === null
    ? `${scenario.source}_slr${scenario.slr}_rp${scenario.selector}`
    : `${scenario.source}_slr${scenario.slr}_event${scenario.selector}`;
}

export function buildZarrHazardLayers(options: {
  countryCode: CountryCode;
  countryName: string;
  storeUrl: string;
  catalog: ZarrCatalog;
}): RealWMSLayer[] {
  const { countryCode, countryName, catalog } = options;
  const storeUrl = options.storeUrl.replace(/\/+$/, '');
  return catalog.scenarios.map(scenario => {
    const layerName = scenarioLayerName(scenario);
    const title =
      scenario.eventLabel === null
        ? `${countryName} ${scenario.source} flood depth — SLR ${scenario.slr}m, ${scenario.selector}yr return period`
        : `${countryName} ${scenario.source} flood depth — SLR ${scenario.slr}m, event ${scenario.selector}`;
    return {
      id: `zarr-${countryCode.toLowerCase()}-${layerName.replace(/[^A-Za-z0-9_.-]+/g, '_')}`,
      name: title,
      countryCode,
      ncFile: layerName,
      layerName,
      description: title,
      hazardType: 'flood',
      bbox: catalog.bounds[scenario.source],
      // the picture is coloured over 0-5 m, as the server's tiles were
      styleConfig: { colorScaleRange: '0,5' },
      source: 'partner_api',
      zarrScenario: {
        storeUrl,
        source: scenario.source,
        slr: scenario.slr,
        selector: scenario.selector,
      },
      hazardScenario: {
        product: scenario.source,
        slrScenarioM: scenario.slr,
        returnPeriodYears: scenario.returnPeriodYears,
        eventLabel: scenario.eventLabel,
      },
    } satisfies RealWMSLayer;
  });
}

/** The addresses of the Zarr stores the API's hazard rows point at (protocol `zarr`). */
export function zarrStoreUrls(hazardRows: Array<Record<string, unknown>>): string[] {
  const urls = hazardRows
    .filter(
      row => String(row.protocol ?? '').toLowerCase() === 'zarr' && typeof row.url === 'string'
    )
    .map(row => (row.url as string).trim().replace(/\/+$/, ''))
    .filter(url => url !== '');
  return [...new Set(urls)];
}

/**
 * The store addresses of one country's pointer rows. The shared API ignores `?country=`, so its
 * hazard list holds every country's rows: taking the first `zarr` row of it would take another
 * country's store (and, for the scenario-loss files beside it, the wrong folder). A row with no
 * country is kept, and with no country id every row is.
 */
export function zarrStoreUrlsForCountry(
  hazardRows: Array<Record<string, unknown>>,
  countryId: number | null
): string[] {
  if (countryId === null) return zarrStoreUrls(hazardRows);
  return zarrStoreUrls(
    hazardRows.filter(
      row => row.country === null || row.country === undefined || Number(row.country) === countryId
    )
  );
}

const catalogs = new Map<string, Promise<ZarrCatalog>>();

/** One listing per store address; a failed or partial listing is not remembered, so the next load tries again. */
function catalogOf(storeUrl: string): Promise<ZarrCatalog> {
  let catalog = catalogs.get(storeUrl);
  if (!catalog) {
    catalog = listHazardScenarios(storeFor(storeUrl));
    catalogs.set(storeUrl, catalog);
    catalog.then(
      listed => {
        if (listed.partial) catalogs.delete(storeUrl);
      },
      () => catalogs.delete(storeUrl)
    );
  }
  return catalog;
}

export function clearZarrCatalogCache(): void {
  catalogs.clear();
}

const FLOOD_PRODUCT_WORDS: Record<string, string> = {
  coastal_flood: 'coastal flood depth',
  fluvial_flood: 'river and rain flood depth',
};

/**
 * One layer per scenario of a flood-depth store (Vanuatu, Samoa, Tonga). A layer covers every area
 * that holds the scenario, drawn as tiles, and stands for the same scenario as the per-island THREDDS
 * rows: product, sea-level rise, and a return period or "MHWS".
 */
export function buildFloodStoreLayers(options: {
  countryCode: CountryCode;
  countryName: string;
  storeUrl: string;
  catalog: FloodStoreCatalog;
}): RealWMSLayer[] {
  const { countryCode, countryName, catalog } = options;
  const storeUrl = options.storeUrl.replace(/\/+$/, '');
  return floodScenarios(catalog).map(({ product, slr, returnPeriod, areas }) => {
    const years = /^\d+$/.test(returnPeriod) ? Number(returnPeriod) : null;
    const when = years !== null ? `${years}-yr return period` : returnPeriod;
    const slrPart = product === 'fluvial_flood' ? '' : `, SLR ${slr} m`;
    const title = `${countryName} ${FLOOD_PRODUCT_WORDS[product] ?? product}${slrPart}, ${when}`;
    const layerName = `${product}_slr${slr}_${years !== null ? `rp${years}` : `event${returnPeriod}`}`;
    const bbox: [number, number, number, number] = [
      Math.min(...areas.map(area => area.bounds[0])),
      Math.min(...areas.map(area => area.bounds[1])),
      Math.max(...areas.map(area => area.bounds[2])),
      Math.max(...areas.map(area => area.bounds[3])),
    ];
    return {
      id: `zarr-${countryCode.toLowerCase()}-${layerName.replace(/[^A-Za-z0-9_.-]+/g, '_')}`,
      name: title,
      countryCode,
      ncFile: layerName,
      layerName,
      description: `${title} (${areas.map(area => area.title).join(', ')})`,
      hazardType: 'flood',
      bbox,
      styleConfig: { colorScaleRange: '0,5' },
      source: 'partner_api',
      maxNativeZoom: FLOOD_TILE_MAX_ZOOM,
      replacesSources: areas.flatMap(area => (area.sourcePrefix ? [area.sourcePrefix] : [])),
      zarrScenario: {
        storeUrl,
        source: product,
        slr,
        selector: returnPeriod,
        format: FLOOD_DEPTH_FORMAT,
      },
      hazardScenario: {
        product,
        slrScenarioM: slr,
        returnPeriodYears: years,
        eventLabel: years === null ? returnPeriod : null,
      },
    } satisfies RealWMSLayer;
  });
}

/** The layers of every Zarr store the country's hazard rows name; none if there are no such rows or a store is unreachable. */
export async function loadZarrHazardLayers(
  countryCode: CountryCode,
  countryName: string,
  hazardRows: Array<Record<string, unknown>>
): Promise<RealWMSLayer[]> {
  if (!hazardZarrEnabled()) return [];
  const layers: RealWMSLayer[] = [];
  for (const storeUrl of zarrStoreUrls(hazardRows)) {
    try {
      const store = storeFor(storeUrl);
      if (await isFloodDepthStore(store)) {
        layers.push(
          ...buildFloodStoreLayers({
            countryCode,
            countryName,
            storeUrl,
            catalog: await floodCatalogOf(store),
          })
        );
        continue;
      }
      layers.push(
        ...buildZarrHazardLayers({
          countryCode,
          countryName,
          storeUrl,
          catalog: await catalogOf(storeUrl),
        })
      );
    } catch (error) {
      console.warn(
        `Hazard store ${storeUrl} could not be read; its scenarios are not offered.`,
        error
      );
    }
  }
  return layers;
}

const scenarioKey = (layer: RealWMSLayer) => {
  const scenario = layer.hazardScenario;
  return scenario
    ? `${scenario.product}|${scenario.slrScenarioM}|${scenario.returnPeriodYears ?? ''}|${scenario.eventLabel ?? ''}`
    : null;
};

const decoded = (path: string) => {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
};

/**
 * The catalogue rows' layers and the store's layers together. A scenario both describe is offered
 * once, from the store, so a country that still has per-scenario rows does not list everything twice.
 * A flood-depth store layer replaces only the rows of the areas it draws (`replacesSources`); a row of
 * another island, or one whose path cannot be read, stays.
 */
export function mergeHazardLayers(
  rowLayers: RealWMSLayer[],
  zarrLayers: RealWMSLayer[]
): RealWMSLayer[] {
  if (zarrLayers.length === 0) return rowLayers;
  const fromStore = new Map<string | null, RealWMSLayer[]>();
  for (const layer of zarrLayers) {
    const key = scenarioKey(layer);
    fromStore.set(key, [...(fromStore.get(key) ?? []), layer]);
  }
  const replaced = (row: RealWMSLayer) =>
    (fromStore.get(scenarioKey(row)) ?? []).some(store => {
      if (!store.replacesSources) return true; // the Cook Islands catalogue: the whole scenario
      const path = row.datasetPath ? decoded(row.datasetPath) : null;
      return path !== null && store.replacesSources.some(prefix => path.includes(prefix));
    });
  return [...rowLayers.filter(layer => !replaced(layer)), ...zarrLayers];
}
