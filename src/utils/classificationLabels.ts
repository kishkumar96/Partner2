/**
 * Readable names for the model's sector and asset classifications. Display only: exports for analysis
 * keep the source values. The same word means different things in different sectors ("residential" is
 * a road class under Road, a building use under Build-Residential), so an asset type is named with its
 * sector. Nothing is merged, and a value with no confirmed meaning (e.g. "slab") is only tidied.
 */

const SECTOR_PREFIXES: Record<string, string> = {
  Build: 'Buildings',
  Infra: 'Infrastructure',
};

/** Highway classes, used only for rows of the Road sector */
const ROAD_CLASSES: Record<string, string> = {
  primary: 'Primary road',
  primary_link: 'Primary link road',
  secondary: 'Secondary road',
  secondary_link: 'Secondary link road',
  tertiary: 'Tertiary road',
  residential: 'Residential road',
  service: 'Service road',
  unclassified: 'Unclassified road',
};

/** Underscores to spaces and a leading capital; other capitals are kept ("ECE", "VHF") */
export function tidy(value: string): string {
  const text = value
    .replace(/_/g, ' ')
    .replace(/\btrack grade(\d)/i, 'track, grade $1')
    .trim();
  return text ? text[0].toUpperCase() + text.slice(1) : 'Unspecified';
}

/** "Build-Residential" -> "Buildings · Residential" */
export function sectorLabel(name: string): string {
  if (!name) return 'Unspecified';
  if (name === 'WaterTank') return 'Water tank';
  const [prefix, ...rest] = name.split('-');
  const group = SECTOR_PREFIXES[prefix];
  return group && rest.length > 0 ? `${group} · ${rest.join('-')}` : tidy(name);
}

export function assetTypeLabel(name: string, sector: string): string {
  if (!name) return 'Unspecified';
  if (sector === 'Road') return ROAD_CLASSES[name.toLowerCase()] ?? tidy(name);
  // a building use, said as such so it is not read as the road class of the same name
  if (sector.startsWith('Build-') && ['Residential', 'Commercial', 'Public'].includes(name)) {
    return `${name} buildings`;
  }
  return tidy(name);
}

/**
 * A label for each row. Where two different source values would read the same ("primary" and
 * "Primary" roads), each says which it is, so they are not taken for one category or a duplicate.
 */
export function rowLabels(
  rows: Array<{ name: string; sector: string }>,
  dimension: 'sector' | 'asset_type'
): string[] {
  const labels = rows.map(row =>
    dimension === 'sector' ? sectorLabel(row.name) : assetTypeLabel(row.name, row.sector)
  );
  const count = new Map<string, number>();
  labels.forEach(label => count.set(label, (count.get(label) ?? 0) + 1));
  return labels.map((label, i) =>
    (count.get(label) ?? 0) > 1
      ? `${label} (source: ${[rows[i].sector, rows[i].name].filter(Boolean).join(' / ')})`
      : label
  );
}
