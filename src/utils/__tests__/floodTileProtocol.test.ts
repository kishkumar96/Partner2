/** @jest-environment node */
import { existsSync, readFileSync, statSync } from 'fs';
import { join } from 'path';
import {
  FLOOD_DEPTH_FORMAT,
  clearFloodCatalogCache,
  clearFloodChunkCache,
  floodTileUrl,
} from '../floodDepthStore';
import {
  registerFloodTileProtocol,
  renderFloodTile,
  resetFloodTileProtocol,
} from '../floodTileProtocol';
import {
  addHazardZarrLayer,
  clearHazardScenarioCache,
  hazardZarrLayersOn,
  readScenarioDepth,
  scenarioFloodAreas,
} from '../hazardZarrMapLayer';
import type { HazardScenarioRef } from '../hazardZarr';

const ROOT = join(__dirname, 'fixtures', 'flood_store_mini');
const BASE = 'https://s3.example/bucket/flood_store_mini.zarr';

// jest.setup.js puts a refusing fetch in place before each test; this one serves the fixture
beforeEach(() => {
  global.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (!url.startsWith(BASE)) throw new TypeError('Failed to fetch');
    const file = join(ROOT, url.slice(BASE.length + 1));
    if (existsSync(file) && statSync(file).isFile()) return new Response(readFileSync(file));
    throw new TypeError('Failed to fetch');
  }) as typeof fetch;
});
beforeEach(() => {
  clearFloodChunkCache();
  clearFloodCatalogCache();
  clearHazardScenarioCache();
  resetFloodTileProtocol();
});

const ref = (overrides: Partial<HazardScenarioRef> = {}): HazardScenarioRef => ({
  storeUrl: BASE,
  source: 'coastal_flood',
  slr: 0,
  selector: '10',
  format: FLOOD_DEPTH_FORMAT,
  ...overrides,
});

/** The tile (zoom 14) holding alpha's cell at row 1, column 3 */
function alphaTile(z = 14) {
  const lon = -175 + 0.003;
  const lat = -15 - 0.001;
  const n = 2 ** z;
  const x = Math.floor(((lon + 180) / 360) * n);
  const rad = (lat * Math.PI) / 180;
  const y = Math.floor(((1 - Math.asinh(Math.tan(rad)) / Math.PI) / 2) * n);
  return `${z}/${x}/${y}`;
}

describe('renderFloodTile', () => {
  it('encodes the water under a tile, and one shared transparent tile elsewhere', async () => {
    const encode = jest.fn(async (rgba: Uint8ClampedArray) => rgba.buffer as ArrayBuffer);
    const wet = await renderFloodTile(
      floodTileUrl(ref()).replace('{z}/{x}/{y}', alphaTile()),
      undefined,
      encode
    );
    const painted = new Uint8ClampedArray(wet).filter((_, i) => i % 4 === 3 && _ > 0).length;
    expect(painted).toBeGreaterThan(0);

    const far = floodTileUrl(ref()).replace('{z}/{x}/{y}', '14/100/100');
    const first = await renderFloodTile(far, undefined, encode);
    const second = await renderFloodTile(far, undefined, encode);
    expect(second).toBe(first);
    expect(new Uint8ClampedArray(first).every(value => value === 0)).toBe(true);
  });

  it('refuses an address that is not a flood tile', async () => {
    await expect(renderFloodTile('https://elsewhere/1/2/3.png')).rejects.toThrow(
      'not a flood tile address'
    );
  });

  it('gives up on a tile that is no longer wanted', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      renderFloodTile(
        floodTileUrl(ref()).replace('{z}/{x}/{y}', alphaTile()),
        controller.signal,
        async rgba => rgba.buffer as ArrayBuffer
      )
    ).rejects.toThrow('no longer wanted');
  });
});

describe('registerFloodTileProtocol', () => {
  it('registers the protocol once', () => {
    const addProtocol = jest.fn();
    registerFloodTileProtocol(addProtocol);
    registerFloodTileProtocol(addProtocol);
    expect(addProtocol).toHaveBeenCalledTimes(1);
    expect(addProtocol.mock.calls[0][0]).toBe('p2flood');
  });
});

/** Just enough of a MapLibre map */
function fakeMap() {
  const sources = new Map<string, Record<string, unknown>>();
  const layers = new Map<string, Record<string, unknown>>();
  return {
    sources,
    layers,
    getSource: (id: string) => sources.get(id),
    getLayer: (id: string) => layers.get(id),
    addSource: (id: string, source: object) => sources.set(id, source as Record<string, unknown>),
    addLayer: (layer: object) => {
      const l = layer as Record<string, unknown>;
      layers.set(String(l.id), l);
    },
  };
}

describe('addHazardZarrLayer with a flood-depth store', () => {
  it('adds the scenario as browser-made tiles within its areas, and remembers it', async () => {
    const map = fakeMap();
    const onFallback = jest.fn();
    const result = await addHazardZarrLayer(map, {
      sourceId: 'wms-x',
      layerId: 'wms-layer-x',
      scenario: ref({ slr: 0.5, selector: 'MHWS' }),
      isWanted: () => true,
      onFallback,
    });
    expect(result).toBe('added');
    expect(onFallback).not.toHaveBeenCalled();
    const source = map.sources.get('wms-x')!;
    expect(source.type).toBe('raster');
    expect(String((source.tiles as string[])[0])).toMatch(
      /^p2flood:\/\/tile\/\{z\}\/\{x\}\/\{y\}\?/
    );
    expect(source.maxzoom).toBe(16);
    // beta lacks this scenario, so the tiles stop at alpha's edges
    expect((source.bounds as number[])[0]).toBeCloseTo(-175.0005, 9);
    expect((source.bounds as number[])[2]).toBeCloseTo(-174.9915, 9);
    expect(map.layers.get('wms-layer-x')).toMatchObject({
      layout: { visibility: 'visible' },
      paint: { 'raster-resampling': 'nearest' },
    });
    expect(hazardZarrLayersOn(map).map(entry => entry.layerId)).toEqual(['wms-layer-x']);
  });

  it('falls back when the store cannot be read or lacks the scenario', async () => {
    for (const scenario of [ref({ storeUrl: 'https://down.example/x.zarr' }), ref({ slr: 9 })]) {
      const onFallback = jest.fn();
      const map = fakeMap();
      const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
      const result = await addHazardZarrLayer(map, {
        sourceId: 's',
        layerId: 'l',
        scenario,
        isWanted: () => true,
        onFallback,
      });
      warn.mockRestore();
      expect(result).toBe('fallback');
      expect(onFallback).toHaveBeenCalledTimes(1);
      expect(map.sources.size).toBe(0);
    }
  });
});

describe('reading a flood-depth scenario', () => {
  it('reads the depth at a point from the full grid', async () => {
    expect(await readScenarioDepth(ref(), -175 + 0.004, -15 - 0.002)).toEqual({
      kind: 'depth',
      metres: Math.fround(0.4),
    });
    expect(await readScenarioDepth(ref(), 100, 0)).toEqual({ kind: 'outside' });
  });

  it('finds where the flooding is', async () => {
    const areas = await scenarioFloodAreas(ref());
    expect(areas).toHaveLength(2);
  });
});
