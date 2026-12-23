import {
  applyLayerTokens,
  ASSESSMENT_LAYER_IDS,
  defaultLayerIds,
  FORECAST_DEFAULT_LAYERS,
  FORECAST_LAYER_IDS,
  layerTokensToWrite,
  parseLayerTokens,
} from '../overlayLayers';
import { deserializeMapState, inspectMapState, serializeMapState } from '../urlState';

const readBack = (tokens: string[]) =>
  deserializeMapState(new URLSearchParams(serializeMapState({ layers: tokens }))).layers;

describe('shared overlay layers', () => {
  it('starts as before: inundation unless the hazard filter says otherwise', () => {
    expect(defaultLayerIds([])).toEqual(['inundation']);
    expect(defaultLayerIds(['tropical-cyclone'])).toEqual(['wind']);
    expect(defaultLayerIds(['flood', 'wind'])).toEqual(['wind', 'inundation']);
  });

  it('a link without layers changes nothing', () => {
    expect([...applyLayerTokens(defaultLayerIds([]), undefined)]).toEqual(['inundation']);
  });

  it('a link that adds Buildings and Roads keeps the default Maximum Inundation', () => {
    const on = applyLayerTokens(defaultLayerIds([]), ['buildings', 'roads']);
    expect([...on].sort()).toEqual(['buildings', 'inundation', 'roads']);
  });

  it('a minus switches an overlay off', () => {
    const on = applyLayerTokens(defaultLayerIds([]), ['-inundation', 'roads']);
    expect([...on]).toEqual(['roads']);
  });

  it('writes nothing while overlays are as the page starts them', () => {
    expect(
      layerTokensToWrite(ASSESSMENT_LAYER_IDS, new Set(['inundation']), ['inundation'])
    ).toEqual([]);
    expect(
      layerTokensToWrite(
        FORECAST_LAYER_IDS,
        new Set(FORECAST_DEFAULT_LAYERS),
        FORECAST_DEFAULT_LAYERS
      )
    ).toEqual([]);
  });

  it('round-trips every combination of the assessment overlays through the address', () => {
    const start = defaultLayerIds([]);
    for (let mask = 0; mask < 16; mask += 1) {
      const on = new Set(ASSESSMENT_LAYER_IDS.filter((_, i) => mask & (1 << i)));
      const tokens = layerTokensToWrite(ASSESSMENT_LAYER_IDS, on, start);
      const restored = applyLayerTokens(start, tokens.length ? readBack(tokens) : undefined);
      expect([...restored].sort()).toEqual([...on].sort());
    }
  });

  it('round-trips forecast overlays, including one switched off', () => {
    const on = new Set(['track', 'floodplain', 'rings', 'agencies']);
    const tokens = layerTokensToWrite(FORECAST_LAYER_IDS, on, FORECAST_DEFAULT_LAYERS);
    expect(tokens).toEqual(['rings', 'floodplain', '-swaths', '-facilities']);
    expect([...applyLayerTokens(FORECAST_DEFAULT_LAYERS, readBack(tokens))].sort()).toEqual(
      [...on].sort()
    );
  });

  it('ignores names that are not overlays and says so, keeping the ones that are', () => {
    const { state, issues } = inspectMapState(
      new URLSearchParams('layers=roads,teleport,BUILDINGS,-nothing')
    );
    expect(state.layers).toEqual(['roads', 'buildings']);
    expect(issues.map(issue => issue.value)).toEqual(['teleport', '-nothing']);
    expect(issues.every(issue => issue.param === 'layers')).toBe(true);
  });

  it('falls back to the defaults when nothing in layers is usable', () => {
    const { state, issues } = inspectMapState(new URLSearchParams('layers=nonsense'));
    expect(state.layers).toBeUndefined();
    expect(issues).toHaveLength(1);
    expect(parseLayerTokens(['x']).tokens).toBeUndefined();
  });

  it('keeps the rest of the link beside layers', () => {
    const state = deserializeMapState(
      serializeMapState({
        center: { lat: -15.4, lng: 167 },
        zoom: 7,
        viewMode: 'event',
        layers: ['buildings'],
      })
    );
    expect(state.layers).toEqual(['buildings']);
    expect(state.zoom).toBe(7);
    expect(state.viewMode).toBe('event');
  });
});
