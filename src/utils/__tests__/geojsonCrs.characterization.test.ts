/**
 * What the dashboard does today with (a) a swath polygon that straddles the antimeridian and is
 * stored in WGS84 with longitudes cut into [-180, 180] (how the shared API serves them), and
 * (b) the same polygon as a GeoJSON file in EPSG:3832 with a `crs` member (the "old-style" file).
 * Both fixtures are SYNTHETIC (an invented polygon near 180°), not model output.
 * "CURRENT:" marks behaviour that is a gap, not an endorsement.
 */
import { unwrapAntimeridian } from '../antimeridian';
import wgs84Cut from './fixtures/synthetic-swath-wgs84-cut.json';
import epsg3832 from './fixtures/synthetic-swath-epsg3832.json';

const ring = (fc: unknown) =>
  (fc as GeoJSON.FeatureCollection<GeoJSON.Polygon>).features[0].geometry.coordinates[0];
const lonSpan = (r: GeoJSON.Position[]) =>
  Math.max(...r.map(p => p[0])) - Math.min(...r.map(p => p[0]));

describe('WGS84 polygon cut at the antimeridian', () => {
  it('spans nearly the whole world as stored (the "long way round")', () => {
    expect(lonSpan(ring(wgs84Cut))).toBeGreaterThan(340);
  });

  it('is made continuous for the map: span back to the true 17 degrees', () => {
    const out = ring(unwrapAntimeridian(wgs84Cut as GeoJSON.FeatureCollection));
    expect(lonSpan(out)).toBeLessThan(20);
    expect(Math.max(...out.map(p => p[0]))).toBeGreaterThan(180); // drawn on the neighbouring world copy
  });
});

describe('GeoJSON in EPSG:3832 with a crs member', () => {
  it('carries metre coordinates and says so in its crs member', () => {
    expect((epsg3832 as { crs?: unknown }).crs).toBeDefined();
    expect(Math.abs(ring(epsg3832)[0][0])).toBeGreaterThan(1e6);
  });

  it('CURRENT: the dashboard never reads a crs member, so the metres are treated as degrees', () => {
    const out = ring(unwrapAntimeridian(epsg3832 as GeoJSON.FeatureCollection));
    expect(Math.abs(out[0][1])).toBeGreaterThan(90); // a "latitude" of over a million degrees
  });

  it('CURRENT: the antimeridian step also rewrites the metre x values by multiples of 360', () => {
    const before = ring(epsg3832);
    const after = ring(unwrapAntimeridian(epsg3832 as GeoJSON.FeatureCollection));
    expect(after.some((p, i) => p[0] !== before[i][0])).toBe(true);
  });
});
