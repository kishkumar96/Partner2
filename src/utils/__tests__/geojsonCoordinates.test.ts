import { coordinateProblem } from '../geojsonCoordinates';
import { extractPartnerRiskBundle } from '../realDataLoader';
import epsg3832 from './fixtures/synthetic-swath-epsg3832.json';
import wgs84Cut from './fixtures/synthetic-swath-wgs84-cut.json';

const fc = (geometry: GeoJSON.Geometry, extra: object = {}) => ({
  type: 'FeatureCollection',
  ...extra,
  features: [{ type: 'Feature', properties: {}, geometry }],
});

describe('coordinateProblem', () => {
  it('names a crs member that is not WGS84', () => {
    expect(coordinateProblem(epsg3832)).toMatch(/EPSG::3832.*not longitude and latitude/);
  });

  it('finds metres even without a crs member', () => {
    const metres = fc({ type: 'Point', coordinates: [2449028.8, -1563885.7] });
    expect(coordinateProblem(metres)).toMatch(
      /not longitude and latitude \(for example 2449029, -1563886\)/
    );
  });

  it('accepts lon/lat, with or without a WGS84 crs member', () => {
    expect(coordinateProblem(wgs84Cut)).toBeNull();
    const named = { crs: { type: 'name', properties: { name: 'urn:ogc:def:crs:OGC:1.3:CRS84' } } };
    expect(coordinateProblem(fc({ type: 'Point', coordinates: [179, -15] }, named))).toBeNull();
    expect(
      coordinateProblem(
        fc(
          { type: 'Point', coordinates: [179, -15] },
          { crs: { type: 'name', properties: { name: 'EPSG:4326' } } }
        )
      )
    ).toBeNull();
  });

  it('accepts a shape kept whole across 180 degrees (longitudes past 180)', () => {
    expect(
      coordinateProblem(
        fc({
          type: 'Polygon',
          coordinates: [
            [
              [172, -14],
              [189, -14],
              [189, -20],
              [172, -14],
            ],
          ],
        })
      )
    ).toBeNull();
  });

  it('rejects a latitude beyond 90 and non-finite positions, and ignores things that are not collections', () => {
    expect(coordinateProblem(fc({ type: 'Point', coordinates: [10, 120] }))).not.toBeNull();
    expect(coordinateProblem(null)).toBeNull();
    expect(coordinateProblem({ type: 'FeatureCollection', features: [] })).toBeNull();
  });
});

describe('a layer in the wrong coordinate system, through the loader', () => {
  const row = (geometry: unknown) => ({
    id: 1,
    title: 'TC Xavier 2026111612 - wind-swaths',
    upload: 'https://x/wind-swaths.geojson',
    geometry,
  });

  it('is left out and the reason is kept, instead of being drawn as nothing', () => {
    const bundle = extractPartnerRiskBundle([row(epsg3832)]);
    expect(bundle.forecastWindSwaths).toBeNull();
    expect(bundle.unreadable.forecastWindSwaths).toMatch(/EPSG::3832/);
  });

  it('a lon/lat layer is used as before', () => {
    const bundle = extractPartnerRiskBundle([row(wgs84Cut)]);
    expect(bundle.forecastWindSwaths?.features).toHaveLength(1);
    expect(bundle.unreadable).toEqual({});
  });
});
