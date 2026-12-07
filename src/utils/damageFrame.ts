/**
 * Where Post-disaster Assessment should open. A country's own view can leave the damage off screen
 * (Cook Islands opens on Rarotonga while the loss is on Nassau, 1,200 km north), which reads as
 * "nothing happened". Then the map is framed on the areas with a reported loss instead.
 */
import { readLoss } from './lossValue';

type Bounds = [[number, number], [number, number]];

function pointsOf(coordinates: unknown): Array<[number, number]> {
  if (!Array.isArray(coordinates)) return [];
  return typeof coordinates[0] === 'number'
    ? [[coordinates[0] as number, coordinates[1] as number]]
    : coordinates.flatMap(pointsOf);
}

const mercatorY = (lat: number) => Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));

/**
 * The bounds of every area with a loss above zero, or null to leave the country's view alone: when
 * the hardest-hit area is already on screen there, or there is no known loss.
 * Longitudes are counted from the view's centre, so the antimeridian does not split a country.
 */
export function damageFrame(
  areas: GeoJSON.FeatureCollection | null | undefined,
  view: { center: [number, number]; zoom: number },
  size: { width: number; height: number }
): Bounds | null {
  const [centerLng, centerLat] = view.center;
  const near = (lng: number) => centerLng + ((((lng - centerLng + 180) % 360) + 360) % 360) - 180;

  const damaged = (areas?.features ?? []).flatMap(feature => {
    const loss = readLoss(feature.properties?.Total_Loss);
    if (loss.status !== 'known' || loss.value <= 0) return [];
    const points = pointsOf((feature.geometry as { coordinates?: unknown })?.coordinates).map(
      ([lng, lat]) => [near(lng), lat] as [number, number]
    );
    return points.length > 0 ? [{ loss: loss.value, points }] : [];
  });
  if (damaged.length === 0) return null;

  // the web-mercator world is 512 * 2^zoom pixels across
  const world = 512 * 2 ** view.zoom;
  const halfLng = (size.width / 2 / world) * 360;
  const halfY = (size.height / 2 / world) * 2 * Math.PI;
  const worst = damaged.reduce((a, b) => (b.loss > a.loss ? b : a));
  const onScreen = worst.points.some(
    ([lng, lat]) =>
      Math.abs(lng - centerLng) <= halfLng &&
      Math.abs(mercatorY(lat) - mercatorY(centerLat)) <= halfY
  );
  if (onScreen) return null;

  const all = damaged.flatMap(area => area.points);
  const lngs = all.map(([lng]) => lng);
  const lats = all.map(([, lat]) => lat);
  return [
    [Math.min(...lngs), Math.min(...lats)],
    [Math.max(...lngs), Math.max(...lats)],
  ];
}
