/** @jest-environment node */
import { existsSync, readFileSync, statSync } from 'fs';
import { join } from 'path';
import {
  FLOOD_DEPTH_FORMAT,
  clearFloodCatalogCache,
  clearFloodChunkCache,
  floodDepthAt,
  floodHotspots,
  floodScenarios,
  floodTileUrl,
  isFloodDepthStore,
  levelFor,
  parseFloodTileUrl,
  readFloodStore,
  scenarioBounds,
  shallowestShownM,
  tileBounds,
  tileDepths,
  tileRgba,
  type FloodScenario,
} from '../floodDepthStore';
import { DEPTH_ALPHA, depthRgb } from '../hazardZarr';
import { buildFloodStoreLayers, mergeHazardLayers } from '../hazardZarrCatalog';
import { ZarrHttpStore } from '../zarrReader';
import type { RealWMSLayer } from '@/data/realThreddsLayers';

/**
 * The fixture is made by the real build script (fixtures/make_flood_store_mini.py): two Tonga areas,
 * 10 x 9 cells of 0.001 degrees, chunks of 4, three levels. alpha holds water in rows 0-3 with
 * depth = rp_index + slr_index * 0.5 + col * 0.1; beta the same plus 10 in rows 6-9, and its MHWS at
 * 0.5 m is missing.
 */
const ROOT = join(__dirname, 'fixtures', 'flood_store_mini');
const BASE = 'https://s3.example/bucket/flood_to.zarr';

function fixtureStore() {
  const asked: string[] = [];
  const fetchImpl = (async (input: RequestInfo | URL) => {
    const key = String(input).slice(BASE.length + 1);
    asked.push(key);
    const file = join(ROOT, key);
    if (existsSync(file) && statSync(file).isFile()) return new Response(readFileSync(file));
    // what a browser sees when the bucket's 404 has no CORS headers
    throw new TypeError('Failed to fetch');
  }) as typeof fetch;
  return { store: new ZarrHttpStore(BASE, fetchImpl), asked };
}

const depthOf = (rpIndex: number, slrIndex: number, col: number, plus = 0) =>
  Math.fround(plus + rpIndex + slrIndex * 0.5 + col * 0.1);

/** Centre of a cell of a 0.001-degree grid whose first centre is at (lon0, lat0) */
const cellCentre = (lon0: number, lat0: number, row: number, col: number): [number, number] => [
  lon0 + col * 0.001,
  lat0 - row * 0.001,
];

/** The tile and the pixel in it that hold a point, at a zoom */
function pixelOf(lon: number, lat: number, z: number) {
  const n = 2 ** z;
  const xf = ((lon + 180) / 360) * n;
  const rad = (lat * Math.PI) / 180;
  const yf = ((1 - Math.asinh(Math.tan(rad)) / Math.PI) / 2) * n;
  const x = Math.floor(xf);
  const y = Math.floor(yf);
  return {
    tile: { z, x, y },
    px: Math.floor((xf - x) * 256),
    py: Math.floor((yf - y) * 256),
  };
}

const s = (slr: number, returnPeriod: string): FloodScenario => ({
  product: 'coastal_flood',
  slr,
  returnPeriod,
});

beforeEach(() => {
  clearFloodChunkCache();
  clearFloodCatalogCache();
});

describe('readFloodStore', () => {
  it('lists the areas, their scenarios and where they are', async () => {
    const { store } = fixtureStore();
    expect(await isFloodDepthStore(store)).toBe(true);
    const catalog = await readFloodStore(store);
    expect(catalog.country).toBe('TO');
    expect(catalog.areas.map(area => area.group)).toEqual([
      'coastal_flood/alpha',
      'coastal_flood/beta',
    ]);
    const [alpha, beta] = catalog.areas;
    expect(alpha.returnPeriods).toEqual(['10', 'MHWS']);
    expect(alpha.slrs).toEqual([0, 0.5]);
    expect(Array.from(alpha.complete)).toEqual([1, 1, 1, 1]);
    expect(Array.from(beta.complete)).toEqual([1, 1, 1, 0]);
    expect(alpha.levels.map(level => level.shape)).toEqual([
      [10, 9],
      [5, 5],
      [3, 3],
    ]);
    // outer edges: half a cell beyond the first and last centres
    const [west, south, east, north] = alpha.bounds;
    expect(west).toBeCloseTo(-175.0005, 9);
    expect(east).toBeCloseTo(-175 + 0.008 + 0.0005, 9);
    expect(north).toBeCloseTo(-14.9995, 9);
    expect(south).toBeCloseTo(-15.009 - 0.0005, 9);
  });

  it('offers a scenario where any area holds it in full', async () => {
    const catalog = await readFloodStore(fixtureStore().store);
    const listed = floodScenarios(catalog).map(
      entry => `${entry.slr}|${entry.returnPeriod}|${entry.areas.map(area => area.key).join('+')}`
    );
    expect(listed).toEqual([
      '0|10|alpha+beta',
      '0|MHWS|alpha+beta',
      '0.5|10|alpha+beta',
      '0.5|MHWS|alpha',
    ]);
    expect(scenarioBounds(catalog, s(0.5, 'MHWS'))).toEqual(catalog.areas[0].bounds);
    expect(scenarioBounds(catalog, s(0.7, '10'))).toBeNull();
  });

  it('learns every scenario from the metadata, with two small reads per area', async () => {
    const { store, asked } = fixtureStore();
    await readFloodStore(store);
    expect(asked.sort()).toEqual([
      '.zmetadata',
      'coastal_flood/alpha/return_period/0',
      'coastal_flood/alpha/slr/0',
      'coastal_flood/beta/return_period/0',
      'coastal_flood/beta/slr/0',
    ]);
  });

  it('says so when the store cannot be reached, rather than calling it another kind', async () => {
    const store = new ZarrHttpStore(BASE, (async () => {
      throw new TypeError('Failed to fetch');
    }) as typeof fetch);
    await expect(isFloodDepthStore(store)).rejects.toThrow('Failed to fetch');
  });

  it('refuses a store of another kind', async () => {
    const store = new ZarrHttpStore(
      BASE,
      (async () => new Response(JSON.stringify({ metadata: { '.zattrs': {} } }))) as typeof fetch
    );
    expect(await isFloodDepthStore(store)).toBe(false);
    await expect(readFloodStore(store)).rejects.toThrow('not a flood-depth store');
  });
});

describe('tileDepths', () => {
  it('reads full-resolution cells when zoomed in', async () => {
    const { store } = fixtureStore();
    const catalog = await readFloodStore(store);
    for (const [row, col] of [
      [0, 0],
      [1, 3],
      [3, 8],
    ]) {
      const { tile, px, py } = pixelOf(...cellCentre(-175, -15, row, col), 16);
      const depths = await tileDepths(store, catalog, s(0.5, '10'), tile);
      expect(depths![py * 256 + px]).toBe(depthOf(0, 1, col));
    }
    // beta's water, from the same scenario
    const { tile, px, py } = pixelOf(...cellCentre(-174.5, -15.5, 7, 2), 16);
    const depths = await tileDepths(store, catalog, s(0, 'MHWS'), tile);
    expect(depths![py * 256 + px]).toBe(depthOf(1, 0, 2, 10));
  });

  it('reads a coarse level, keeping the deepest cell, when zoomed out', async () => {
    const { store } = fixtureStore();
    const catalog = await readFloodStore(store);
    const alpha = catalog.areas[0];
    expect(levelFor(alpha, 360 / (2 ** 8 * 256))).toBe(2);
    expect(levelFor(alpha, 0.0001)).toBe(0);
    // level 2's first cell covers rows 0-3 and columns 0-3: its deepest is column 3
    const centre: [number, number] = [-175 - 0.0005 + 0.002, -15 + 0.0005 - 0.002];
    const { tile, px, py } = pixelOf(...centre, 8);
    const depths = await tileDepths(store, catalog, s(0.5, 'MHWS'), tile);
    expect(depths![py * 256 + px]).toBe(depthOf(1, 1, 3));
  });

  it('never asks for a chunk the store says is not there', async () => {
    const { store, asked } = fixtureStore();
    const catalog = await readFloodStore(store);
    for (const z of [8, 12, 14, 16]) {
      const { tile } = pixelOf(...cellCentre(-175, -15, 6, 4), z);
      await tileDepths(store, catalog, s(0, '10'), tile);
    }
    const chunks = asked.filter(key => /\/depth_\d+\/\d/.test(key));
    expect(chunks.length).toBeGreaterThan(0);
    chunks.forEach(key => expect(existsSync(join(ROOT, key))).toBe(true));
  });

  it('gives nothing for a tile away from every area', async () => {
    const { store } = fixtureStore();
    const catalog = await readFloodStore(store);
    const { tile } = pixelOf(170, -15, 12);
    expect(await tileDepths(store, catalog, s(0, '10'), tile)).toBeNull();
  });

  it('knows the bounds of a tile', () => {
    const [west, south, east, north] = tileBounds({ z: 1, x: 1, y: 1 });
    expect([west, east, north]).toEqual([0, 180, 0]);
    expect(south).toBeCloseTo(-85.0511, 3);
  });
});

describe('tileRgba', () => {
  it('paints only water deeper than 0 m, in the legend colours', () => {
    const rgba = tileRgba(Float32Array.of(Number.NaN, 0, 1.5));
    expect(Array.from(rgba.slice(0, 8))).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
    expect(Array.from(rgba.slice(8))).toEqual([...depthRgb(1.5), DEPTH_ALPHA]);
  });

  it('leaves water shallower than the threshold unpainted, as the THREDDS layers did', () => {
    const rgba = tileRgba(Float32Array.of(0.05, 0.1, 0.3), shallowestShownM('fluvial_flood')!);
    expect(rgba[3]).toBe(0);
    expect(rgba[7]).toBe(DEPTH_ALPHA);
    expect(rgba[11]).toBe(DEPTH_ALPHA);
    expect(shallowestShownM('coastal_flood')).toBe(0.1);
    expect(shallowestShownM('tc')).toBeNull();
  });
});

describe('floodDepthAt', () => {
  it('reads water, dry modelled ground, cells with no data, and places off the grid', async () => {
    const { store } = fixtureStore();
    const catalog = await readFloodStore(store);
    const at = (row: number, col: number, scenario = s(0, '10')) =>
      floodDepthAt(store, catalog, scenario, ...cellCentre(-175, -15, row, col));
    expect(await at(2, 5)).toEqual({ kind: 'depth', metres: depthOf(0, 0, 5) });
    expect(await at(2, 0)).toEqual({ kind: 'dry' }); // a modelled 0 m
    expect(await at(7, 4)).toEqual({ kind: 'dry' }); // no water stored there
    expect(await floodDepthAt(store, catalog, s(0, '10'), 160, -15)).toEqual({ kind: 'outside' });
    // beta lacks MHWS at 0.5 m, so its ground is not offered for that scenario
    expect(
      await floodDepthAt(store, catalog, s(0.5, 'MHWS'), ...cellCentre(-174.5, -15.5, 7, 2))
    ).toEqual({ kind: 'outside' });
  });
});

describe('floodHotspots', () => {
  it('ranks blocks across areas by flooded cells', async () => {
    const { store } = fixtureStore();
    const catalog = await readFloodStore(store);
    const spots = await floodHotspots(store, catalog, s(0, '10'));
    // blocks are 9 cells (1 km of 111 m cells): alpha's rows 0-3 hold 32 wet cells (column 0 is
    // 0 m), beta's rows 6-8 hold 27 and its row 9, the next block down, 9 more; that block touches
    // the one already chosen, so it is not offered as a separate place to look
    expect(spots).toHaveLength(2);
    expect(spots[0][0]).toBeCloseTo(-175 + 0.001 - 0.0005, 6);
    expect(spots[1][0]).toBeCloseTo(-174.5005, 6);
  });
});

describe('tile addresses', () => {
  it('round-trips a scenario through the address MapLibre is given', () => {
    const ref = {
      storeUrl: BASE,
      source: 'coastal_flood',
      slr: 0.5,
      selector: 'MHWS',
      format: FLOOD_DEPTH_FORMAT,
    } as const;
    const url = floodTileUrl(ref).replace('{z}/{x}/{y}', '12/4064/2213');
    expect(parseFloodTileUrl(url)).toEqual({ ref, tile: { z: 12, x: 4064, y: 2213 } });
    expect(parseFloodTileUrl('https://elsewhere/1/2/3.png')).toBeNull();
    expect(parseFloodTileUrl('p2flood://tile/1/2/3?store=x&product=p&slr=abc&rp=10')).toBeNull();
  });
});

describe('buildFloodStoreLayers', () => {
  it('makes one layer per scenario, named like the THREDDS rows, replacing them', async () => {
    const catalog = await readFloodStore(fixtureStore().store);
    const layers = buildFloodStoreLayers({
      countryCode: 'TO',
      countryName: 'Tonga',
      storeUrl: `${BASE}/`,
      catalog,
    });
    expect(layers.map(layer => layer.name)).toEqual([
      'Tonga coastal flood depth, SLR 0 m, 10-yr return period',
      'Tonga coastal flood depth, SLR 0 m, MHWS',
      'Tonga coastal flood depth, SLR 0.5 m, 10-yr return period',
      'Tonga coastal flood depth, SLR 0.5 m, MHWS',
    ]);
    const mhws = layers[3];
    expect(mhws.hazardScenario).toEqual({
      product: 'coastal_flood',
      slrScenarioM: 0.5,
      returnPeriodYears: null,
      eventLabel: 'MHWS',
    });
    expect(mhws.zarrScenario).toEqual({
      storeUrl: BASE,
      source: 'coastal_flood',
      slr: 0.5,
      selector: 'MHWS',
      format: FLOOD_DEPTH_FORMAT,
    });
    expect(mhws.bbox).toEqual(catalog.areas[0].bounds);
    expect(layers[0].maxNativeZoom).toBe(16);

    expect(mhws.replacesSources).toEqual(['POP/Partner2/SLR/TO/Coastal/alpha/']);
    expect(layers[0].replacesSources).toEqual([
      'POP/Partner2/SLR/TO/Coastal/alpha/',
      'POP/Partner2/SLR/TO/Coastal/beta/',
    ]);

    // a THREDDS row gives way only where the store draws that scenario for that row's area
    const row = (
      id: string,
      area: string,
      slr: number,
      years: number | null,
      label: string | null
    ) =>
      ({
        id,
        datasetPath: `/POP/Partner2/SLR/TO/Coastal/${area}/FloodDepth_${area}_${years ?? label}_${slr}.nc`,
        hazardScenario: {
          product: 'coastal_flood',
          slrScenarioM: slr,
          returnPeriodYears: years,
          eventLabel: label,
        },
      }) as RealWMSLayer;
    const merged = mergeHazardLayers(
      [
        row('alpha-mhws-0.5', 'alpha', 0.5, null, 'MHWS'), // replaced
        row('beta-mhws-0.5', 'beta', 0.5, null, 'MHWS'), // beta lacks this scenario in the store: kept
        row('alpha-10-0', 'alpha', 0, 10, null), // replaced
        row('gamma-10-0', 'gamma', 0, 10, null), // an island the store does not hold: kept
        row('alpha-250-0', 'alpha', 0, 250, null), // a scenario the store does not hold: kept
        { ...row('nopath-10-0', 'alpha', 0, 10, null), datasetPath: undefined }, // cannot tell: kept
      ],
      layers
    );
    expect(merged.map(layer => layer.id)).toEqual([
      'beta-mhws-0.5',
      'gamma-10-0',
      'alpha-250-0',
      'nopath-10-0',
      ...layers.map(layer => layer.id),
    ]);
  });
});
