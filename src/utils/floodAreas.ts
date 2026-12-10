import { crsToLonLat, type Georeference } from './hazardZarr';

/**
 * Where to look for the flooding. Flooding often rings a whole island, so a box round all of it is
 * the view the user already has. Instead: the blocks of the grid holding the most flooded cells,
 * most first, so a button can step through them. Read-only: nothing here changes what is drawn.
 */

/** [west, south, east, north] */
export type FloodArea = [number, number, number, number];

export interface FloodRaster {
  depth: Float32Array;
  width: number;
  height: number;
  georeference: Georeference;
}

/** A block of this many cells a side: 1 km on the catalogue's 5 m grid. */
const BLOCK = 200;

export function floodAreas(raster: FloodRaster, limit = 5, block = BLOCK): FloodArea[] {
  return rankedFloodAreas(raster, limit, block).map(({ area }) => area);
}

/** The same blocks with how many flooded cells each holds, to rank blocks from several grids together. */
export function rankedFloodAreas(
  raster: FloodRaster,
  limit = 5,
  block = BLOCK
): Array<{ area: FloodArea; wet: number }> {
  const { depth, width, height, georeference } = raster;
  const across = Math.ceil(width / block);
  const blocks = new Map<number, { wet: number; c0: number; c1: number; r0: number; r1: number }>();
  for (let row = 0; row < height; row += 1) {
    for (let col = 0; col < width; col += 1) {
      if (!(depth[row * width + col] > 0)) continue; // NaN: no flooding modelled
      const key = Math.floor(row / block) * across + Math.floor(col / block);
      const found = blocks.get(key);
      if (!found) blocks.set(key, { wet: 1, c0: col, c1: col, r0: row, r1: row });
      else {
        found.wet += 1;
        found.c0 = Math.min(found.c0, col);
        found.c1 = Math.max(found.c1, col);
        found.r1 = row;
      }
    }
  }

  // most water first, never next to one already chosen, so each step shows somewhere new
  const chosen: number[] = [];
  const ranked = [...blocks.keys()].sort((a, b) => blocks.get(b)!.wet - blocks.get(a)!.wet);
  for (const key of ranked) {
    if (chosen.length >= limit) break;
    const near = chosen.some(
      other =>
        Math.abs(Math.floor(key / across) - Math.floor(other / across)) <= 1 &&
        Math.abs((key % across) - (other % across)) <= 1
    );
    if (!near) chosen.push(key);
  }

  const [a, b, , tx, d, e, , ty] = georeference.model_transformation;
  const toLonLat = crsToLonLat(georeference.epsg);
  return chosen.map(key => {
    const { c0, c1, r0, r1 } = blocks.get(key)!;
    const corners = [
      [c0 - 0.5, r0 - 0.5],
      [c1 + 0.5, r0 - 0.5],
      [c0 - 0.5, r1 + 0.5],
      [c1 + 0.5, r1 + 0.5],
    ].map(([col, row]) => toLonLat(a * col + b * row + tx, d * col + e * row + ty));
    const lons = corners.map(corner => corner[0]);
    const lats = corners.map(corner => corner[1]);
    return {
      area: [Math.min(...lons), Math.min(...lats), Math.max(...lons), Math.max(...lats)],
      wet: blocks.get(key)!.wet,
    };
  });
}
