import { readLoss } from '@/utils/lossValue';

export interface DistrictImpactRow {
  id: string;
  name: string;
  totalEvents: number;
  /** null when the file has no figure for this area (never 0 for unavailable) */
  totalAffectedPopulation: number | null;
  totalEconomicDamage: number | null;
}

const num = (value: unknown): number | null => {
  const read = readLoss(value);
  return read.status === 'known' ? read.value : null;
};

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

/**
 * One row per area in a regional-impacts GeoJSON (the district / area-council
 * level the map is shaded from), biggest loss first. Province-level summary
 * CSVs only carry the coarser level, so the Impact table uses this when the
 * view is aggregated by district.
 */
export function districtImpactRows(
  collection: GeoJSON.FeatureCollection | null | undefined
): DistrictImpactRow[] {
  const rows: DistrictImpactRow[] = [];
  for (const feature of collection?.features ?? []) {
    const props = (feature.properties ?? {}) as Record<string, unknown>;
    const name = text(props['Region.Region']) || text(props.Region);
    const id = text(props['Region.ID']) || text(props.Region_ID) || name;
    if (!name) continue;
    rows.push({
      id,
      name,
      totalEvents: 1,
      totalAffectedPopulation: num(props.Population_Exposed_To_Any_Hazard),
      totalEconomicDamage: num(props.Total_Loss),
    });
  }
  // Biggest known loss first; an unknown loss sorts last and is shown as a dash
  return rows.sort((a, b) => (b.totalEconomicDamage ?? -1) - (a.totalEconomicDamage ?? -1));
}
