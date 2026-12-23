import { floodAreas, type FloodRaster } from '../floodAreas';

// a 5 m grid in UTM 4S, south row first, as the catalogue's
const raster = (wet: Array<[number, number]>, width = 100, height = 100): FloodRaster => {
  const depth = new Float32Array(width * height).fill(Number.NaN);
  for (const [col, row] of wet) depth[row * width + col] = 1;
  return {
    depth,
    width,
    height,
    georeference: {
      epsg: 32704,
      model_transformation: [5, 0, 0, 413152.5, 0, 5, 0, 7646506.5, 0, 0, 0, 0, 0, 0, 0, 1],
    },
  };
};
const square = (col: number, row: number, side: number) =>
  Array.from({ length: side * side }, (_, i): [number, number] => [
    col + (i % side),
    row + Math.floor(i / side),
  ]);

describe('floodAreas', () => {
  it('lists the places with most water first, each a box round its flooded cells', () => {
    const areas = floodAreas(raster([...square(2, 2, 2), ...square(72, 72, 5)]), 5, 10);
    expect(areas).toHaveLength(2);
    const [big, small] = areas;
    // the bigger patch is north-east of the smaller one
    expect(big[0]).toBeGreaterThan(small[2]);
    expect(big[1]).toBeGreaterThan(small[3]);
    // 5 cells of 5 m is about 25 m of longitude at 21°S
    expect((big[2] - big[0]) * 104_000).toBeGreaterThan(22);
    expect((big[2] - big[0]) * 104_000).toBeLessThan(29);
  });

  it('does not step to the block next door, and stops at the limit', () => {
    const wet = [
      ...square(0, 0, 4),
      ...square(10, 0, 3),
      ...square(50, 0, 2),
      ...square(90, 90, 1),
    ];
    expect(floodAreas(raster(wet), 5, 10)).toHaveLength(3);
    expect(floodAreas(raster(wet), 2, 10)).toHaveLength(2);
  });

  it('finds nothing where nothing floods', () => {
    expect(floodAreas(raster([]))).toEqual([]);
  });
});
