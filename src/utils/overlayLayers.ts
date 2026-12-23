/**
 * The map overlays a shared link can switch (`layers=buildings,roads,-inundation`), and how they are kept in
 * the address.
 *
 * `layers` is a change to what the page starts with, not a full list: a name switches that overlay on, a name
 * with a minus (`-inundation`) switches it off, and everything else stays as the page would start it. So a link
 * without `layers` is unchanged, a link that adds Buildings keeps the default Maximum Inundation, and nothing
 * is written while the overlays are as the page starts them.
 */
export const ASSESSMENT_LAYER_IDS = ['wind', 'inundation', 'buildings', 'roads'] as const;
export const FORECAST_LAYER_IDS = [
  'track',
  'swaths',
  'rings',
  'facilities',
  'floodplain',
  'priority',
  'origins',
  'path',
  'releases',
  'times',
  'radii',
  'agencies',
] as const;
export const MAP_LAYER_IDS: readonly string[] = [...ASSESSMENT_LAYER_IDS, ...FORECAST_LAYER_IDS];

/**
 * A Rapid Exposure Forecast starts with its track, wind swaths and facilities, and with the other agency's track
 * when a storm has tracks from both the regional centre and the country's met service (TC03)
 */
export const FORECAST_DEFAULT_LAYERS: readonly string[] = [
  'track',
  'swaths',
  'facilities',
  'agencies',
];

const isLayerId = (value: string): boolean => MAP_LAYER_IDS.includes(value);

/** Reads the `layers` value: the tokens that name an overlay (`id` or `-id`), and the names that do not */
export function parseLayerTokens(items: readonly string[]): {
  tokens: string[] | undefined;
  unknown: string[];
} {
  const tokens: string[] = [];
  const unknown: string[] = [];
  for (const raw of items) {
    const item = raw.trim().toLowerCase();
    const id = item.startsWith('-') ? item.slice(1) : item;
    if (!isLayerId(id)) unknown.push(raw);
    else if (!tokens.includes(item)) tokens.push(item);
  }
  // Nothing usable in the link means "no opinion": the page's own start applies
  return { tokens: tokens.length > 0 ? tokens : undefined, unknown };
}

/** The overlays on after a link's tokens are applied to a start. A later token wins over an earlier one. */
export function applyLayerTokens(
  start: Iterable<string>,
  tokens: readonly string[] | undefined
): Set<string> {
  const on = new Set(start);
  for (const token of tokens ?? []) {
    if (token.startsWith('-')) on.delete(token.slice(1));
    else on.add(token);
  }
  return on;
}

/** The assessment overlays the page starts with, from the hazard filter */
export function defaultLayerIds(hazards: readonly string[]): string[] {
  const set = new Set(hazards);
  const on: string[] = [];
  if (set.has('tropical-cyclone') || set.has('wind')) on.push('wind');
  if (set.size === 0 || set.has('flood') || set.has('inundation') || set.has('storm-surge')) {
    on.push('inundation');
  }
  return on;
}

/**
 * What to write to the address for the overlays in `group` that are on: the ones that differ from `start`.
 * Nothing (undefined) when none differ.
 */
export function layerTokensToWrite(
  group: readonly string[],
  on: ReadonlySet<string>,
  start: readonly string[]
): string[] {
  const added = group.filter(id => on.has(id) && !start.includes(id));
  const removed = group.filter(id => !on.has(id) && start.includes(id)).map(id => `-${id}`);
  return [...added, ...removed];
}
