/**
 * How wide the printed map is on the ground (TC18). The PDF map is a grab of the map canvas, which leaves
 * out the on-screen scale bar, so the caption says the width instead: "Map width about 420 km".
 */
export interface BoundsLike {
  getWest: () => number;
  getEast: () => number;
  getNorth: () => number;
  getSouth: () => number;
}

const KM_PER_DEGREE = 111.32;

/** East-west width at the map's middle latitude, in km; null when the bounds are not usable */
export function mapWidthKm(bounds: BoundsLike | null | undefined): number | null {
  if (!bounds) return null;
  const west = bounds.getWest();
  const east = bounds.getEast();
  const lat = (bounds.getNorth() + bounds.getSouth()) / 2;
  if (![west, east, lat].every(Number.isFinite)) return null;
  // Across the antimeridian MapLibre can give east < west, or a span past 360 when zoomed far out
  let span = east - west;
  if (span < 0) span += 360;
  span = Math.min(span, 360);
  const km = span * KM_PER_DEGREE * Math.cos((lat * Math.PI) / 180);
  return km > 0 ? km : null;
}

/** "Map width about 420 km." rounded to two significant figures; empty when unknown */
export function mapWidthNote(km: number | null | undefined): string {
  if (km === null || km === undefined || !Number.isFinite(km) || km <= 0) return '';
  const digits = Math.floor(Math.log10(km)) - 1;
  const rounded = digits > 0 ? Math.round(km / 10 ** digits) * 10 ** digits : Math.round(km);
  return `Map width about ${rounded.toLocaleString('en-US')} km.`;
}
