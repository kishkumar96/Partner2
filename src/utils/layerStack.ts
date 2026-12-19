/**
 * The one rule for what is drawn over what.
 *
 * Layers are added by a dozen components whenever their data arrives, so insertion order cannot be
 * relied on (`getBeforeLayerId` in layerOrder.ts is only where a layer starts). This puts them right
 * after every style change. From the bottom up:
 *
 *   basemap shapes and districts (left where they are)
 *   EEZ lines < area shading < flood depth < cyclone tracks and zones < damaged roads < damaged buildings
 *   basemap place and water names
 *   EEZ names, clusters, facilities, priority outlines, track markers, selection highlights
 *
 * A layer not named here is left alone.
 */

interface Rule {
  match: RegExp;
  rank: number;
}

/** Ranks from OVER_LABELS up are drawn over the basemap's place names. */
const OVER_LABELS = 100;

// first match wins, so the specific names come before the general ones
const RULES: Rule[] = [
  // over the labels: things people click, and what they have selected
  { match: /^damaged-buildings-clusters$/, rank: 100 },
  { match: /^damaged-buildings-cluster-count$/, rank: 101 },
  { match: /^pdie-exposure-layer/, rank: 102 },
  { match: /^forecast-track-times-/, rank: 110 },
  { match: /^forecast-advisory-origins/, rank: 111 },
  { match: /^cyclone-(forecast-points|category-labels|category-hit)$/, rank: 112 },
  { match: /^cyclone-tracks-layer.*-points$/, rank: 112 },
  { match: /^forecast-facilities$/, rank: 120 },
  { match: /^forecast-priority-casing$/, rank: 130 },
  { match: /^forecast-priority-line$/, rank: 131 },
  { match: /^forecast-priority-hit$/, rank: 132 },
  { match: /^damaged-area-/, rank: 125 },
  { match: /^highlight-/, rank: 140 },

  // names of maritime zones: with the other names, and gone by zoom 7
  { match: /^pacific-eez-labels/, rank: 105 },

  // under the labels
  // context only, so under every data layer; ranked because they can load after the data
  { match: /^pacific-eez-outline$/, rank: 1 },
  { match: /^pacific-eez-selected$/, rank: 2 },
  // the wind zones' faint tint, under the areas it would otherwise discolour
  { match: /^forecast-wind-swaths-fill$/, rank: 9 },
  { match: /^regional-impacts-(extrusion|fill)$/, rank: 10 },
  { match: /^regional-impacts-line$/, rank: 11 },
  { match: /^intensity-heatmap$/, rank: 12 },
  { match: /^pdie-impacts-fill/, rank: 13 },
  { match: /^pdie-impacts-line/, rank: 14 },
  { match: /^wms-layer-/, rank: 20 },
  { match: /^forecast-floodplain-/, rank: 21 },
  { match: /^forecast-advisory-tracks$/, rank: 30 },
  { match: /^forecast-wind-radii-fill$/, rank: 31 },
  { match: /^forecast-wind-radii-line$/, rank: 32 },
  { match: /^forecast-wind-swaths-line$/, rank: 33 },
  { match: /^forecast-track-distance-line$/, rank: 34 },
  { match: /^forecast-cyclone-track-casing$/, rank: 36 },
  { match: /^forecast-cyclone-track-line$/, rank: 37 },
  // joins the advisory starts, which sit on the tracks: drawn over them
  { match: /^forecast-advisory-path-casing$/, rank: 38 },
  { match: /^forecast-advisory-path$/, rank: 38.5 },
  // the animation's own shapes and lines keep the order they were added in
  { match: /^cyclone-/, rank: 35 },
  { match: /^damaged-roads-/, rank: 40 },
  { match: /^damaged-buildings-/, rank: 50 },
];

export function stackRank(layerId: string): number | undefined {
  return RULES.find(rule => rule.match.test(layerId))?.rank;
}

interface StyleLayer {
  id: string;
  type?: string;
}

export interface StackMap {
  getStyle(): { layers?: StyleLayer[] } | null | undefined;
  moveLayer(id: string, beforeId?: string): unknown;
}

/**
 * The first of the basemap's place or water names; none on a bare imagery map. Matched by id as in
 * CARTO's styles: their source layers differ between the tile schemas they have been served with.
 */
function firstNameLabel(layers: StyleLayer[]): string | undefined {
  return layers.find(layer => layer.type === 'symbol' && /^(watername|place)_/.test(layer.id))?.id;
}

/**
 * Move the dashboard's layers into the order above. Does nothing when they are already there, which
 * matters: each move is itself a style change.
 */
export function enforceLayerStack(map: StackMap): void {
  const layers = map.getStyle()?.layers;
  if (!layers) return;
  const ranked = layers
    .flatMap(layer => {
      const rank = stackRank(layer.id);
      return rank === undefined ? [] : [{ id: layer.id, rank }];
    })
    .sort((a, b) => a.rank - b.rank); // stable: equal ranks keep their order
  if (ranked.length === 0) return;

  const anchor = firstNameLabel(layers);
  const under = ranked.filter(layer => layer.rank < OVER_LABELS).map(layer => layer.id);
  const over = ranked.filter(layer => layer.rank >= OVER_LABELS).map(layer => layer.id);

  const current = layers.map(layer => layer.id);
  const wanted = current.filter(id => stackRank(id) === undefined);
  const at = anchor ? wanted.indexOf(anchor) : wanted.length;
  wanted.splice(at, 0, ...under);
  wanted.push(...over);
  if (wanted.every((id, i) => id === current[i])) return;

  for (const id of under) map.moveLayer(id, anchor);
  for (const id of over) map.moveLayer(id);
}
