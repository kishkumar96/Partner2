/**
 * Where to mark and name the damaged areas. A small atoll's shading is a pale speck at country
 * scale, so the hardest-hit areas get a ring and their name and loss. Nothing here changes the
 * shading's colour scale or any figure.
 */
import { unwrapAntimeridian } from './antimeridian';
import { formatSummaryCurrency } from './lossFigures';
import { readLoss } from './lossValue';
import { readMeasure } from './forecastExposure';
import { formatNumber } from './formatters';

/** What the rings mark: reported loss (Post-disaster), or people under forecast winds (Forecast) */
export type MarkedMeasure = 'loss' | 'people';

function valueOf(props: Record<string, unknown>, measure: MarkedMeasure): number | null {
  if (measure === 'people') {
    const read = readMeasure(props.Exposed_Population);
    return read.value;
  }
  const loss = readLoss(props.Total_Loss);
  return loss.status === 'known' ? loss.value : null;
}

function labelOf(name: string, value: number, measure: MarkedMeasure): string {
  return measure === 'people'
    ? `${name}\n${formatNumber(value)} ${value === 1 ? 'person' : 'people'}`
    : `${name}\n${formatSummaryCurrency(value)}`;
}

/** More names than this crowd each other; the table lists every area */
export const MARKED_AREAS = 5;
/** Degrees: nearer than this to a harder-hit marked area, rings and names would pile up */
const MIN_SEPARATION = 0.4;

function pointsOf(coordinates: unknown): Array<[number, number]> {
  if (!Array.isArray(coordinates)) return [];
  return typeof coordinates[0] === 'number'
    ? [[coordinates[0] as number, coordinates[1] as number]]
    : coordinates.flatMap(pointsOf);
}

const middle = (values: number[]) => (Math.min(...values) + Math.max(...values)) / 2;

/**
 * One labelled point for each of the areas with the largest value above zero: reported loss, or in a
 * forecast the people under forecast winds (a small atoll such as Pukapuka has no basemap name at
 * country scale, so without this the area the forecast is about went unnamed on the map).
 */
export function damagedAreaPoints(
  areas: GeoJSON.FeatureCollection | null | undefined,
  measure: MarkedMeasure = 'loss'
): GeoJSON.FeatureCollection<GeoJSON.Point> {
  const marked = (areas ? unwrapAntimeridian(areas).features : []).flatMap(feature => {
    const props = feature.properties ?? {};
    const value = valueOf(props, measure);
    const name = String(props['Region.Region'] || props.Region || '').trim();
    const points = pointsOf((feature.geometry as { coordinates?: unknown })?.coordinates);
    if (value === null || value <= 0 || !name || points.length === 0) return [];
    return [
      {
        loss: value,
        feature: {
          type: 'Feature' as const,
          properties: { label: labelOf(name, value, measure) },
          geometry: {
            type: 'Point' as const,
            coordinates: [middle(points.map(p => p[0])), middle(points.map(p => p[1]))],
          },
        },
      },
    ];
  });
  const kept: typeof marked = [];
  for (const area of marked.sort((a, b) => b.loss - a.loss)) {
    const [lng, lat] = area.feature.geometry.coordinates;
    const crowded = kept.some(other => {
      const [x, y] = other.feature.geometry.coordinates;
      return Math.hypot(x - lng, y - lat) < MIN_SEPARATION;
    });
    if (!crowded && kept.length < MARKED_AREAS) kept.push(area);
  }
  return { type: 'FeatureCollection', features: kept.map(area => area.feature) };
}
