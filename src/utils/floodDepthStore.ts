import { DEPTH_ALPHA, depthRgb, type DepthReading, type HazardScenarioRef } from './hazardZarr';
import { rankedFloodAreas, type FloodArea } from './floodAreas';
import { ZarrError, type NumericArray, type ZarrHttpStore } from './zarrReader';

/**
 * Flood-depth stores built by `middleware/runners/build_flood_zarr.py` (schema `partner2-flood-depth/1`):
 * Vanuatu, Samoa and Tonga's coastal and river flooding, one store per country.
 *
 * Their grids are far too large to read whole (Tafea's is a billion cells a scenario), so the map
 * draws them as ordinary 256-pixel tiles made in the browser. Each tile reads only the chunks under
 * it, from the coarsest level of the store's pyramid that still has a cell per screen pixel. The store
 * says which chunks exist, so a chunk that holds no water is never asked for.
 *
 * Layout of one area (see the build script for the full description):
 *   <product>/<area>/  attrs: title, epsg 4326, levels [{array, presence, factor, shape, model_transformation}]
 *     slr, return_period ("5" ... "250", "MHWS"), complete [rp, slr]
 *     depth_<k> [rp, slr, y, x] float32, row 0 north     present_<k> [rp, slr, chunk rows, chunk cols]
 */

export const FLOOD_STORE_SCHEMA = 'partner2-flood-depth/1';
/** The products these stores hold; the same names as the THREDDS rows' scenarios */
export const FLOOD_PRODUCTS = ['coastal_flood', 'fluvial_flood'] as const;

/**
 * Water shallower than this is stored but not painted, as the THREDDS layers of these products were
 * never painted below their rows' `min` of 0.1 m. A third of the wet cells of Santo's and Tanna's river
 * flooding are shallower: rain lying on the ground, which would otherwise colour whole hillsides.
 * A click still reads the exact depth.
 */
export const FLOOD_DISPLAY_MIN_M = 0.1;

/** The shallowest water painted for a scenario product, or null when every depth above 0 m is painted. */
export function shallowestShownM(product: string | null | undefined): number | null {
  return (FLOOD_PRODUCTS as readonly string[]).includes(product ?? '') ? FLOOD_DISPLAY_MIN_M : null;
}
/** `HazardScenarioRef.format` of a scenario that lives in such a store */
export const FLOOD_DEPTH_FORMAT = 'flood-depth-v1';
export const FLOOD_TILE_PROTOCOL = 'p2flood';
export const FLOOD_TILE_SIZE = 256;
/** The grids are about 5 m; zoom 16 is 2.4 m a pixel at the equator, so there is no finer level to show */
export const FLOOD_TILE_MAX_ZOOM = 16;

export interface FloodLevel {
  array: string;
  presence: string;
  factor: number;
  /** [rows, columns] */
  shape: [number, number];
  /** lon = a*col + tx, lat = e*row + ty at cell centres; e is negative (row 0 is north) */
  model_transformation: number[];
}

export interface FloodStoreArea {
  product: string;
  key: string;
  group: string;
  title: string;
  levels: FloodLevel[];
  returnPeriods: string[];
  slrs: number[];
  /** [rp][slr] flattened: 1 where the scenario was written in full */
  complete: Uint8Array;
  /** [west, south, east, north] of the grid's outer edges */
  bounds: [number, number, number, number];
  /** Where the area's source files sit on THREDDS (see `RealWMSLayer.replacesSources`) */
  sourcePrefix: string | null;
}

export interface FloodStoreCatalog {
  country: string;
  areas: FloodStoreArea[];
}

export interface FloodScenario {
  product: string;
  slr: number;
  /** "100", or "MHWS" */
  returnPeriod: string;
}

const sameNumber = (a: number, b: number) => Math.abs(a - b) < 1e-9;

/** Where a scenario sits in an area, or null if the area does not hold it in full. */
export function scenarioIndex(
  area: FloodStoreArea,
  scenario: FloodScenario
): { rp: number; slr: number } | null {
  if (area.product !== scenario.product) return null;
  const rp = area.returnPeriods.indexOf(scenario.returnPeriod);
  const slr = area.slrs.findIndex(value => sameNumber(value, scenario.slr));
  if (rp < 0 || slr < 0 || area.complete[rp * area.slrs.length + slr] !== 1) return null;
  return { rp, slr };
}

function levelsOf(attrs: Record<string, unknown>, group: string): FloodLevel[] {
  const levels = attrs.levels as FloodLevel[] | undefined;
  if (attrs.epsg !== 4326 || !Array.isArray(levels) || levels.length === 0) {
    throw new ZarrError(`'${group}' has no EPSG:4326 levels`);
  }
  levels.forEach((level, k) => {
    const t = level.model_transformation;
    if (
      !Array.isArray(t) ||
      t.length < 8 ||
      !(t[0] > 0) ||
      !(t[5] < 0) ||
      level.factor !== 2 ** k
    ) {
      throw new ZarrError(`'${group}' level ${k} has an unusable georeference`);
    }
  });
  return levels;
}

function boundsOf(level: FloodLevel): [number, number, number, number] {
  const [a, , , tx, , e, , ty] = level.model_transformation;
  const [rows, cols] = level.shape;
  return [tx - a / 2, ty + e * (rows - 0.5), tx + a * (cols - 0.5), ty - e / 2];
}

/**
 * Which scenarios of an area are finished: from the copy in its attributes (already in the one
 * metadata file) when the build wrote one, otherwise from the `complete` array, a chunk per scenario.
 */
async function completeTable(
  store: ZarrHttpStore,
  group: string,
  attrs: Record<string, unknown>
): Promise<Uint8Array> {
  const table = attrs.complete;
  const meta = await store.arrayMeta(`${group}/complete`);
  const [rows, cols] = meta.shape;
  if (
    Array.isArray(table) &&
    table.length === rows &&
    table.every(row => Array.isArray(row) && row.length === cols)
  ) {
    return Uint8Array.from((table as number[][]).flat(), value => (value === 1 ? 1 : 0));
  }
  return wholeArray(store, `${group}/complete`);
}

/** Whole small array (the `complete` table) as numbers, every chunk read. */
async function wholeArray(store: ZarrHttpStore, path: string): Promise<Uint8Array> {
  const meta = await store.arrayMeta(path);
  if (meta.shape.length !== 2) throw new ZarrError(`'${path}' is not two-dimensional`);
  const [rows, cols] = meta.shape;
  const [chunkRows, chunkCols] = meta.chunks;
  const out = new Uint8Array(rows * cols);
  const reads: Array<Promise<void>> = [];
  for (let cr = 0; cr < Math.ceil(rows / chunkRows); cr += 1) {
    for (let cc = 0; cc < Math.ceil(cols / chunkCols); cc += 1) {
      reads.push(
        store.chunk(path, [cr, cc]).then(values => {
          if (!values) return;
          for (let r = 0; r < chunkRows && cr * chunkRows + r < rows; r += 1) {
            for (let c = 0; c < chunkCols && cc * chunkCols + c < cols; c += 1) {
              out[(cr * chunkRows + r) * cols + cc * chunkCols + c] = Number(
                values[r * chunkCols + c]
              );
            }
          }
        })
      );
    }
  }
  await Promise.all(reads);
  return out;
}

/** Whether a store is one of these (its root says so); a Cook Islands catalogue store is not. */
export async function isFloodDepthStore(store: ZarrHttpStore): Promise<boolean> {
  // a failed read throws: the caller reports it once, rather than the next reader asking again
  return (await store.attrs('')).schema === FLOOD_STORE_SCHEMA;
}

/** Every area of the store with its scenarios. An area that cannot be read is left out, with a warning. */
export async function readFloodStore(store: ZarrHttpStore): Promise<FloodStoreCatalog> {
  const root = await store.attrs('');
  if (root.schema !== FLOOD_STORE_SCHEMA) {
    throw new ZarrError(`not a flood-depth store (schema ${String(root.schema)})`);
  }
  const products = (root.products ?? {}) as Record<string, string[]>;
  const areas: FloodStoreArea[] = [];
  const failures: unknown[] = [];
  for (const [product, keys] of Object.entries(products)) {
    for (const key of keys) {
      const group = `${product}/${key}`;
      try {
        const attrs = await store.attrs(group);
        const levels = levelsOf(attrs, group);
        const [slrs, returnPeriods, complete] = await Promise.all([
          store.vector(`${group}/slr`),
          store.vector(`${group}/return_period`),
          completeTable(store, group, attrs),
        ]);
        areas.push({
          product,
          key,
          group,
          title: typeof attrs.title === 'string' ? attrs.title : key,
          levels,
          returnPeriods: returnPeriods.map(String),
          slrs: slrs.map(Number),
          complete,
          bounds: boundsOf(levels[0]),
          sourcePrefix:
            typeof attrs.source_prefix === 'string' && attrs.source_prefix
              ? attrs.source_prefix
              : null,
        });
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') throw error;
        failures.push(error);
        console.warn(`Flood store: '${group}' could not be read, skipping.`, error);
      }
    }
  }
  if (areas.length === 0 && failures.length > 0) throw failures[0];
  return { country: String(root.country ?? ''), areas };
}

/** The scenarios on offer: each complete in at least one area, with the areas that hold it. */
export function floodScenarios(
  catalog: FloodStoreCatalog
): Array<FloodScenario & { areas: FloodStoreArea[] }> {
  const found = new Map<string, FloodScenario & { areas: FloodStoreArea[] }>();
  for (const area of catalog.areas) {
    area.returnPeriods.forEach((returnPeriod, rp) => {
      area.slrs.forEach((slr, s) => {
        if (area.complete[rp * area.slrs.length + s] !== 1) return;
        const key = `${area.product}|${slr}|${returnPeriod}`;
        const entry = found.get(key) ?? { product: area.product, slr, returnPeriod, areas: [] };
        entry.areas.push(area);
        found.set(key, entry);
      });
    });
  }
  const order = (label: string) => (/^\d+$/.test(label) ? Number(label) : Number.MAX_SAFE_INTEGER);
  return [...found.values()].sort(
    (a, b) =>
      a.product.localeCompare(b.product) ||
      a.slr - b.slr ||
      order(a.returnPeriod) - order(b.returnPeriod) ||
      a.returnPeriod.localeCompare(b.returnPeriod)
  );
}

/** [west, south, east, north] round every area that holds the scenario, or null if none does. */
export function scenarioBounds(
  catalog: FloodStoreCatalog,
  scenario: FloodScenario
): [number, number, number, number] | null {
  const areas = catalog.areas.filter(area => scenarioIndex(area, scenario));
  if (areas.length === 0) return null;
  return [
    Math.min(...areas.map(area => area.bounds[0])),
    Math.min(...areas.map(area => area.bounds[1])),
    Math.max(...areas.map(area => area.bounds[2])),
    Math.max(...areas.map(area => area.bounds[3])),
  ];
}

// ------------------------------------------------------------------------------------------- reading

/**
 * Chunks recently read, shared by every tile and click: a chunk is 1 MB of depths once decoded, and a
 * screen of tiles needs a dozen or two per area.
 */
const CHUNK_CACHE_SIZE = 64;
const chunkCache = new Map<string, Promise<NumericArray | null>>();

function cachedChunk(
  store: ZarrHttpStore,
  path: string,
  index: number[]
): Promise<NumericArray | null> {
  const key = `${store.baseUrl}|${path}|${index.join('.')}`;
  const hit = chunkCache.get(key);
  if (hit) {
    chunkCache.delete(key);
    chunkCache.set(key, hit);
    return hit;
  }
  const read = store.chunk(path, index);
  chunkCache.set(key, read);
  read.catch(() => chunkCache.delete(key));
  while (chunkCache.size > CHUNK_CACHE_SIZE)
    chunkCache.delete(chunkCache.keys().next().value as string);
  return read;
}

export function clearFloodChunkCache(): void {
  chunkCache.clear();
}

/** Which chunks of one scenario at one level exist: [chunk row][chunk column] flattened. */
async function presenceOf(
  store: ZarrHttpStore,
  area: FloodStoreArea,
  level: FloodLevel,
  at: { rp: number; slr: number }
): Promise<{ present: NumericArray; chunkRows: number; chunkCols: number; chunk: number }> {
  const path = `${area.group}/${level.presence}`;
  const [meta, depthMeta] = await Promise.all([
    store.arrayMeta(path),
    store.arrayMeta(`${area.group}/${level.array}`),
  ]);
  const [, , chunkRows, chunkCols] = meta.shape;
  const present = await cachedChunk(store, path, [at.rp, at.slr, 0, 0]);
  if (!present) throw new ZarrError(`'${path}' has no index for this scenario`);
  return { present, chunkRows, chunkCols, chunk: depthMeta.chunks[2] };
}

/**
 * The depths of one block of a level: `rows` and `cols` are the level's row and column under each
 * output pixel (-1 where the pixel is off the grid). NaN where nothing is stored.
 */
async function sampleLevel(
  store: ZarrHttpStore,
  area: FloodStoreArea,
  levelIndex: number,
  at: { rp: number; slr: number },
  rows: Int32Array,
  cols: Int32Array
): Promise<Float32Array> {
  const level = area.levels[levelIndex];
  const { present, chunkCols, chunk } = await presenceOf(store, area, level, at);
  const out = new Float32Array(rows.length * cols.length).fill(Number.NaN);
  const needed = new Map<string, [number, number]>();
  const chunkRowsUsed = new Set<number>();
  const chunkColsUsed = new Set<number>();
  rows.forEach(row => row >= 0 && chunkRowsUsed.add(Math.floor(row / chunk)));
  cols.forEach(col => col >= 0 && chunkColsUsed.add(Math.floor(col / chunk)));
  for (const cr of chunkRowsUsed) {
    for (const cc of chunkColsUsed) {
      if (present[cr * chunkCols + cc] === 1) needed.set(`${cr}.${cc}`, [cr, cc]);
    }
  }
  if (needed.size === 0) return out;
  const path = `${area.group}/${level.array}`;
  const chunks = new Map<string, NumericArray | null>();
  await Promise.all(
    [...needed].map(async ([key, [cr, cc]]) => {
      chunks.set(key, await cachedChunk(store, path, [at.rp, at.slr, cr, cc]));
    })
  );
  for (let py = 0; py < rows.length; py += 1) {
    const row = rows[py];
    if (row < 0) continue;
    const cr = Math.floor(row / chunk);
    const inRow = row - cr * chunk;
    for (let px = 0; px < cols.length; px += 1) {
      const col = cols[px];
      if (col < 0) continue;
      const cc = Math.floor(col / chunk);
      const values = chunks.get(`${cr}.${cc}`);
      if (!values) continue;
      out[py * cols.length + px] = Number(values[inRow * chunk + (col - cc * chunk)]);
    }
  }
  return out;
}

/** The coarsest level whose cells are no wider than `degreesPerPixel` (level 0 when even that is coarser). */
export function levelFor(area: FloodStoreArea, degreesPerPixel: number): number {
  let chosen = 0;
  area.levels.forEach((level, k) => {
    if (level.model_transformation[0] <= degreesPerPixel * 1.0001) chosen = k;
  });
  return chosen;
}

// ------------------------------------------------------------------------------------------- tiles

export interface TileAddress {
  z: number;
  x: number;
  y: number;
}

/** [west, south, east, north] of a web-mercator tile */
export function tileBounds({ z, x, y }: TileAddress): [number, number, number, number] {
  const n = 2 ** z;
  const lat = (row: number) =>
    (Math.atan(Math.sinh(Math.PI * (1 - (2 * row) / n))) * 180) / Math.PI;
  return [(x / n) * 360 - 180, lat(y + 1), ((x + 1) / n) * 360 - 180, lat(y)];
}

/**
 * The depths under each pixel of a tile, from every area that holds the scenario (areas do not
 * overlap; where they would, the first with water wins). NaN where nothing floods or nothing was modelled.
 */
export async function tileDepths(
  store: ZarrHttpStore,
  catalog: FloodStoreCatalog,
  scenario: FloodScenario,
  tile: TileAddress,
  size = FLOOD_TILE_SIZE
): Promise<Float32Array | null> {
  const [west, south, east, north] = tileBounds(tile);
  const n = 2 ** tile.z;
  const degreesPerPixel = (east - west) / size;
  let result: Float32Array | null = null;
  for (const area of catalog.areas) {
    const at = scenarioIndex(area, scenario);
    if (!at) continue;
    const [aw, as, ae, an] = area.bounds;
    if (aw >= east || ae <= west || as >= north || an <= south) continue;
    const k = levelFor(area, degreesPerPixel);
    const [a, , , tx, , e, , ty] = area.levels[k].model_transformation;
    const [height, width] = area.levels[k].shape;
    const rows = new Int32Array(size);
    const cols = new Int32Array(size);
    for (let p = 0; p < size; p += 1) {
      const lon = ((tile.x + (p + 0.5) / size) / n) * 360 - 180;
      const lat =
        (Math.atan(Math.sinh(Math.PI * (1 - (2 * (tile.y + (p + 0.5) / size)) / n))) * 180) /
        Math.PI;
      const col = Math.round((lon - tx) / a);
      const row = Math.round((lat - ty) / e);
      cols[p] = col >= 0 && col < width ? col : -1;
      rows[p] = row >= 0 && row < height ? row : -1;
    }
    const depths = await sampleLevel(store, area, k, at, rows, cols);
    if (!result) result = depths;
    else {
      for (let i = 0; i < depths.length; i += 1) {
        if (!(result[i] > 0) && depths[i] > 0) result[i] = depths[i];
      }
    }
  }
  return result;
}

/** Depths to RGBA in the depth ramp; only water deeper than 0 m and at least `shallowest` is painted. */
export function tileRgba(depths: Float32Array, shallowest = 0): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(depths.length * 4);
  for (let i = 0; i < depths.length; i += 1) {
    const value = depths[i];
    if (!(value > 0) || value < shallowest) continue;
    const [red, green, blue] = depthRgb(value);
    rgba[i * 4] = red;
    rgba[i * 4 + 1] = green;
    rgba[i * 4 + 2] = blue;
    rgba[i * 4 + 3] = DEPTH_ALPHA;
  }
  return rgba;
}

// ------------------------------------------------------------------------------------------- scenario refs

export function floodScenarioOf(ref: HazardScenarioRef): FloodScenario {
  return { product: ref.source, slr: ref.slr, returnPeriod: ref.selector };
}

/**
 * The tile address MapLibre is given for a scenario; `{z}/{x}/{y}` are filled in by the map. The
 * protocol handler (`floodTileProtocol.ts`) turns it back into the scenario.
 */
export function floodTileUrl(ref: HazardScenarioRef): string {
  const query = new URLSearchParams({
    store: ref.storeUrl,
    product: ref.source,
    slr: String(ref.slr),
    rp: ref.selector,
  });
  return `${FLOOD_TILE_PROTOCOL}://tile/{z}/{x}/{y}?${query.toString()}`;
}

export function parseFloodTileUrl(
  url: string
): { ref: HazardScenarioRef; tile: TileAddress } | null {
  const match = new RegExp(`^${FLOOD_TILE_PROTOCOL}://tile/(\\d+)/(\\d+)/(\\d+)\\?(.*)$`).exec(url);
  if (!match) return null;
  const query = new URLSearchParams(match[4]);
  const [storeUrl, source, slr, selector] = ['store', 'product', 'slr', 'rp'].map(name =>
    query.get(name)
  );
  if (!storeUrl || !source || slr === null || !selector || !Number.isFinite(Number(slr)))
    return null;
  return {
    ref: { storeUrl, source, slr: Number(slr), selector, format: FLOOD_DEPTH_FORMAT },
    tile: { z: Number(match[1]), x: Number(match[2]), y: Number(match[3]) },
  };
}

// ------------------------------------------------------------------------------------------- reading points

/** The depth at a point, read from the full-resolution grid. */
export async function floodDepthAt(
  store: ZarrHttpStore,
  catalog: FloodStoreCatalog,
  scenario: FloodScenario,
  longitude: number,
  latitude: number
): Promise<DepthReading> {
  let inside = false;
  for (const area of catalog.areas) {
    const at = scenarioIndex(area, scenario);
    if (!at) continue;
    const [a, , , tx, , e, , ty] = area.levels[0].model_transformation;
    const [height, width] = area.levels[0].shape;
    const col = Math.round((longitude - tx) / a);
    const row = Math.round((latitude - ty) / e);
    if (!(col >= 0 && col < width && row >= 0 && row < height)) continue;
    inside = true;
    const [value] = await sampleLevel(store, area, 0, at, Int32Array.of(row), Int32Array.of(col));
    if (value > 0) return { kind: 'depth', metres: value };
  }
  return inside ? { kind: 'dry' } : { kind: 'outside' };
}

/** The level read to find where the flooding is: the first whose grid fits in 2048 cells a side. */
function overviewLevel(area: FloodStoreArea): number {
  const k = area.levels.findIndex(level => Math.max(...level.shape) <= 2048);
  return k < 0 ? area.levels.length - 1 : k;
}

/**
 * Where to look for the flooding in a scenario: blocks of about 1 km with the most flooded cells,
 * across every area, most first. Read from a coarse level, so a block counts a cell as wet when any
 * of the finer cells it covers is.
 */
export async function floodHotspots(
  store: ZarrHttpStore,
  catalog: FloodStoreCatalog,
  scenario: FloodScenario,
  limit = 5
): Promise<FloodArea[]> {
  const ranked: Array<{ area: FloodArea; wet: number }> = [];
  for (const area of catalog.areas) {
    const at = scenarioIndex(area, scenario);
    if (!at) continue;
    const k = overviewLevel(area);
    const level = area.levels[k];
    const [height, width] = level.shape;
    const depth = await sampleLevel(
      store,
      area,
      k,
      at,
      Int32Array.from({ length: height }, (_, i) => i),
      Int32Array.from({ length: width }, (_, i) => i)
    );
    // only the water that is painted counts, so each step shows something on the map
    const shallowest = shallowestShownM(scenario.product) ?? 0;
    if (shallowest > 0) depth.forEach((value, i) => value < shallowest && (depth[i] = Number.NaN));
    const metresPerCell = level.model_transformation[0] * 111_320;
    const block = Math.max(1, Math.round(1000 / metresPerCell));
    ranked.push(
      ...rankedFloodAreas(
        {
          depth,
          width,
          height,
          georeference: { epsg: 4326, model_transformation: level.model_transformation },
        },
        limit,
        block
      )
    );
  }
  return ranked
    .sort((a, b) => b.wet - a.wet)
    .slice(0, limit)
    .map(({ area }) => area);
}

// ------------------------------------------------------------------------------------------- catalogue cache

const catalogs = new Map<string, Promise<FloodStoreCatalog>>();

/** One listing per store; a failed one is not kept, so the next use tries again. */
export function floodCatalogOf(store: ZarrHttpStore): Promise<FloodStoreCatalog> {
  let catalog = catalogs.get(store.baseUrl);
  if (!catalog) {
    catalog = readFloodStore(store);
    catalogs.set(store.baseUrl, catalog);
    catalog.catch(() => catalogs.delete(store.baseUrl));
  }
  return catalog;
}

export function clearFloodCatalogCache(): void {
  catalogs.clear();
}
