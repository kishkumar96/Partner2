/** Why the damaged road and building layers never drew, and what fixed it. */
import { asPointFeatures } from '../asPointFeatures';
import { whenStyleReady } from '../whenStyleReady';

const square: GeoJSON.Position[] = [
  [0, 0],
  [2, 0],
  [2, 2],
  [0, 2],
  [0, 0],
];

describe('asPointFeatures', () => {
  const collection: GeoJSON.FeatureCollection = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: { Wind_Loss: 5 },
        geometry: { type: 'MultiPolygon', coordinates: [[square]] },
      },
      { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [square] } },
      { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [7, 8] } },
      { type: 'Feature', properties: {}, geometry: null as never },
    ],
  };

  it('gives every footprint a point with its properties, and leaves out what has no position', () => {
    const out = asPointFeatures(collection);
    expect(out.features.map(f => f.geometry.coordinates)).toEqual([
      [1, 1],
      [1, 1],
      [7, 8],
    ]);
    expect(out.features[0].properties).toEqual({ Wind_Loss: 5 });
  });
});

describe('whenStyleReady', () => {
  const fakeMap = () => {
    const handlers = new Set<() => void>();
    return {
      handlers,
      on: (_: string, fn: () => void) => handlers.add(fn),
      off: (_: string, fn: () => void) => handlers.delete(fn),
      fire: () => [...handlers].forEach(fn => fn()),
    };
  };

  it('runs at once when the style takes the change, even while tiles are loading', () => {
    const map = fakeMap();
    const run = jest.fn();
    whenStyleReady(map as never, run);
    expect(run).toHaveBeenCalledTimes(1);
    expect(map.handlers.size).toBe(0);
  });

  it('waits for the next style event when the style is still loading, and runs once', () => {
    const map = fakeMap();
    let ready = false;
    const run = jest.fn(() => {
      if (!ready) throw new Error('Style is not done loading.');
    });
    whenStyleReady(map as never, run);
    ready = true;
    map.fire();
    map.fire();
    expect(run).toHaveBeenCalledTimes(2); // the refused try and the one that took
    expect(map.handlers.size).toBe(0);
  });

  it('stops waiting when told to, and does not hide a real fault', () => {
    const map = fakeMap();
    const stop = whenStyleReady(map as never, () => {
      throw new Error('Style is not done loading.');
    });
    stop();
    expect(map.handlers.size).toBe(0);
    expect(() =>
      whenStyleReady(map as never, () => {
        throw new Error('bad paint property');
      })
    ).toThrow('bad paint property');
  });
});
