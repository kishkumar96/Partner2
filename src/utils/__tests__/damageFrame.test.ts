import { damageFrame } from '../damageFrame';

const area = (loss: unknown, lng: number, lat: number): GeoJSON.Feature => ({
  type: 'Feature',
  properties: { Total_Loss: loss },
  geometry: { type: 'Point', coordinates: [lng, lat] },
});
const areas = (...features: GeoJSON.Feature[]): GeoJSON.FeatureCollection => ({
  type: 'FeatureCollection',
  features,
});
const view = { center: [-159.78, -21.23] as [number, number], zoom: 11 };
const size = { width: 800, height: 460 };

describe('damageFrame', () => {
  it('frames the damaged areas when the hardest hit is off screen', () => {
    const out = damageFrame(
      areas(area(34000, -165.4, -11.5), area(300, -165.8, -10.9), area(0, -150, -9)),
      view,
      size
    );
    const expected = [-165.8, -11.5, -165.4, -10.9];
    out!.flat().forEach((value, i) => expect(value).toBeCloseTo(expected[i], 6));
  });

  it('leaves the country view when the hardest hit is already on it', () => {
    expect(
      damageFrame(areas(area(500, -159.78, -21.23), area(1, -165, -11)), view, size)
    ).toBeNull();
  });

  it('does nothing without a known loss', () => {
    expect(damageFrame(areas(area(null, -165, -11), area(0, -165, -11)), view, size)).toBeNull();
    expect(damageFrame(null, view, size)).toBeNull();
  });

  it('keeps both sides of the antimeridian together', () => {
    const out = damageFrame(
      areas(area(5, 179.5, -17), area(9, -179.5, -17)),
      { center: [178, -17], zoom: 11 },
      size
    );
    expect(out![0][0]).toBeCloseTo(179.5, 6);
    expect(out![1][0]).toBeCloseTo(180.5, 6);
  });
});
