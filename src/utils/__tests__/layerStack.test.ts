import { enforceLayerStack, stackRank, type StackMap } from '../layerStack';

const basemap = [
  { id: 'water', type: 'fill' },
  { id: 'waterway_label', type: 'symbol' },
  { id: 'road', type: 'line' },
  { id: 'watername_sea', type: 'symbol' },
  { id: 'place_town', type: 'symbol' },
];

function fakeMap(layers: Array<{ id: string; type?: string }>) {
  const list = [...layers];
  const moveLayer = jest.fn((id: string, before?: string) => {
    const [layer] = list.splice(
      list.findIndex(l => l.id === id),
      1
    );
    list.splice(before ? list.findIndex(l => l.id === before) : list.length, 0, layer);
  });
  const map: StackMap = { getStyle: () => ({ layers: list }), moveLayer };
  return { map, moveLayer, ids: () => list.map(l => l.id) };
}

const added = (...ids: string[]) => ids.map(id => ({ id }));

describe('enforceLayerStack', () => {
  // the order found in the browser: names covered, facilities buried, rasters above everything
  const scrambled = [
    basemap[0],
    ...added('forecast-facilities', 'districts-fill'),
    ...basemap.slice(1),
    ...added(
      'damaged-buildings-layer',
      'wms-layer-zarr-ck',
      'forecast-cyclone-track-line',
      'regional-impacts-fill',
      'damaged-roads-layer',
      'damaged-buildings-clusters',
      'highlight-layer-1'
    ),
  ];

  it('puts data under the place names and markers over them, leaving the rest alone', () => {
    const { map, ids } = fakeMap(scrambled);
    enforceLayerStack(map);
    expect(ids()).toEqual([
      'water',
      'districts-fill',
      'waterway_label',
      'road',
      'regional-impacts-fill',
      'wms-layer-zarr-ck',
      'forecast-cyclone-track-line',
      'damaged-roads-layer',
      'damaged-buildings-layer',
      'watername_sea',
      'place_town',
      'damaged-buildings-clusters',
      'forecast-facilities',
      'highlight-layer-1',
    ]);
  });

  it('moves nothing once the order is right, so a style change cannot loop', () => {
    const { map, moveLayer } = fakeMap(scrambled);
    enforceLayerStack(map);
    moveLayer.mockClear();
    enforceLayerStack(map);
    expect(moveLayer).not.toHaveBeenCalled();
  });

  it('keeps the order on a map without names, and equal ranks as they were added', () => {
    const { map, ids } = fakeMap([
      { id: 'imagery', type: 'raster' },
      ...added('cyclone-eye-layer', 'cyclone-oci-layer', 'regional-impacts-fill'),
    ]);
    enforceLayerStack(map);
    expect(ids()).toEqual([
      'imagery',
      'regional-impacts-fill',
      'cyclone-eye-layer',
      'cyclone-oci-layer',
    ]);
  });

  it('puts maritime boundaries that load after the data back under it', () => {
    const { map, ids } = fakeMap([
      ...basemap,
      ...added('regional-impacts-fill', 'pacific-eez-outline', 'forecast-facilities'),
    ]);
    enforceLayerStack(map);
    expect(ids().indexOf('pacific-eez-outline')).toBeLessThan(
      ids().indexOf('regional-impacts-fill')
    );
  });

  it('ranks only the dashboard layers it knows', () => {
    expect(stackRank('place_town')).toBeUndefined();
    expect(stackRank('districts-fill')).toBeUndefined();
    expect(stackRank('cyclone-tracks-layer-real-points')).toBeGreaterThan(
      stackRank('cyclone-tracks-layer-real')!
    );
  });
});
