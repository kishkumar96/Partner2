import { damagedAreaPoints, MARKED_AREAS } from '../damagedAreaPoints';

const area = (name: string, loss: unknown, lng = -165): GeoJSON.Feature => ({
  type: 'Feature',
  properties: { 'Region.Region': name, Total_Loss: loss },
  geometry: { type: 'Point', coordinates: [lng, -11] },
});

describe('damagedAreaPoints', () => {
  it('names the largest losses first and skips zero or unknown ones', () => {
    const out = damagedAreaPoints({
      type: 'FeatureCollection',
      features: [
        area('Pukapuka', 322, -166),
        area('Atiu', 0),
        area('Mauke', null),
        area('Nassau', 34430),
      ],
    });
    expect(out.features.map(f => f.properties?.label)).toEqual([
      'Nassau\nUS$34K',
      'Pukapuka\nUS$322',
    ]);
  });

  it('marks only the harder-hit of two areas that would overlap', () => {
    const out = damagedAreaPoints({
      type: 'FeatureCollection',
      features: [area('Small', 1, -165.1), area('Big', 9, -165)],
    });
    expect(out.features).toHaveLength(1);
    expect(out.features[0].properties?.label).toContain('Big');
  });

  it('stops at the marked limit', () => {
    const out = damagedAreaPoints({
      type: 'FeatureCollection',
      features: Array.from({ length: 9 }, (_, i) => area(`A${i}`, i + 1, -165 + i)),
    });
    expect(out.features).toHaveLength(MARKED_AREAS);
    expect(damagedAreaPoints(null).features).toEqual([]);
  });
});

describe('damagedAreaPoints in a forecast', () => {
  const exposed = (name: string, people: unknown, lng: number): GeoJSON.Feature => ({
    type: 'Feature',
    properties: { 'Region.Region': name, Exposed_Population: people },
    geometry: { type: 'Point', coordinates: [lng, -11] },
  });

  it('names the areas with people under forecast winds, most first', () => {
    const out = damagedAreaPoints(
      {
        type: 'FeatureCollection',
        features: [
          exposed('Nassau', 70, -168),
          exposed('Pukapuka', 463, -165.8),
          exposed('Rarotonga', 0, -159.8),
          exposed('Manihiki', null, -161),
        ],
      },
      'people'
    );
    expect(out.features.map(f => f.properties?.label)).toEqual([
      'Pukapuka\n463 people',
      'Nassau\n70 people',
    ]);
  });
});
