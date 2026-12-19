/**
 * Can this GeoJSON be drawn as lon/lat? The map assumes WGS84 degrees. A file in another system
 * (the model's EPSG:3832 is in metres) is accepted by MapLibre and then paints nothing, with no
 * error, so an empty map looked like "no data". This names the problem instead.
 *
 * Longitudes beyond 180 are fine: a shape that crosses the antimeridian is kept whole with
 * longitudes up to about 190 (see antimeridian.ts). Anything beyond +-360 degrees, or a latitude
 * beyond 90, cannot be degrees.
 */

const WGS84_NAMES = new Set([
  'CRS84',
  'OGC:CRS84',
  'EPSG:4326',
  'URN:OGC:DEF:CRS:OGC:1.3:CRS84',
  'URN:OGC:DEF:CRS:EPSG::4326',
]);

/** Positions looked at: enough to catch metres, cheap on 30 MB building layers */
const SAMPLE_FEATURES = 50;
const SAMPLE_POSITIONS = 40;

function firstPositionOutOfRange(node: unknown, budget: { left: number }): number[] | null {
  if (!Array.isArray(node) || budget.left <= 0) return null;
  if (typeof node[0] === 'number') {
    budget.left -= 1;
    const [lon, lat] = node as number[];
    if (
      !Number.isFinite(lon) ||
      !Number.isFinite(lat) ||
      Math.abs(lat) > 90 ||
      Math.abs(lon) > 360
    ) {
      return node as number[];
    }
    return null;
  }
  for (const child of node) {
    const found = firstPositionOutOfRange(child, budget);
    if (found) return found;
    if (budget.left <= 0) return null;
  }
  return null;
}

function geometryOf(feature: unknown): unknown {
  return feature && typeof feature === 'object'
    ? (feature as { geometry?: unknown }).geometry
    : null;
}

/** Why a FeatureCollection cannot be drawn as lon/lat, or null when nothing is wrong. */
export function coordinateProblem(collection: unknown): string | null {
  if (!collection || typeof collection !== 'object') return null;
  const crs = (collection as { crs?: { properties?: { name?: unknown } } }).crs;
  const name = crs?.properties?.name;
  if (typeof name === 'string' && name.trim() && !WGS84_NAMES.has(name.trim().toUpperCase())) {
    return `its coordinates are in ${name.trim()}, not longitude and latitude`;
  }
  const features = (collection as { features?: unknown[] }).features;
  if (!Array.isArray(features)) return null;
  for (const feature of features.slice(0, SAMPLE_FEATURES)) {
    const geometry = geometryOf(feature) as {
      coordinates?: unknown;
      geometries?: unknown[];
    } | null;
    const budget = { left: SAMPLE_POSITIONS };
    const bad = geometry ? firstPositionOutOfRange(geometry.coordinates, budget) : null;
    if (bad) {
      return `its coordinates are not longitude and latitude (for example ${bad
        .slice(0, 2)
        .map(value => (Number.isFinite(value) ? Math.round(value) : String(value)))
        .join(', ')})`;
    }
  }
  return null;
}
