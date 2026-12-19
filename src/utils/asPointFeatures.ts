/**
 * One point per feature, for a clustered point layer. A MapLibre source with `cluster: true` silently drops
 * every feature that is not a point, and the model writes damaged buildings as (Multi)Polygon footprints, so
 * none of them drew. The point is the mean of the first outer ring's vertices: a marker position for a
 * building footprint, not a computed centroid, and used for nothing but drawing. Properties are unchanged.
 */

function ringMean(ring: GeoJSON.Position[]): GeoJSON.Position | null {
  // The last vertex of a closed ring repeats the first
  const closed =
    ring.length > 1 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring.at(-1)![1];
  const vertices = closed ? ring.slice(0, -1) : ring;
  if (vertices.length === 0) return null;
  const sum = vertices.reduce((total, [x, y]) => [total[0] + x, total[1] + y], [0, 0]);
  return [sum[0] / vertices.length, sum[1] / vertices.length];
}

function pointOf(geometry: GeoJSON.Geometry | null | undefined): GeoJSON.Position | null {
  if (!geometry) return null;
  if (geometry.type === 'Point') return geometry.coordinates;
  if (geometry.type === 'Polygon') return ringMean(geometry.coordinates[0] ?? []);
  if (geometry.type === 'MultiPolygon') return ringMean(geometry.coordinates[0]?.[0] ?? []);
  return null;
}

export function asPointFeatures(
  collection: GeoJSON.FeatureCollection
): GeoJSON.FeatureCollection<GeoJSON.Point> {
  const features: GeoJSON.Feature<GeoJSON.Point>[] = [];
  for (const feature of collection.features) {
    const coordinates = pointOf(feature.geometry);
    if (coordinates) features.push({ ...feature, geometry: { type: 'Point', coordinates } });
  }
  return { ...collection, features };
}
