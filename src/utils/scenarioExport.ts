/** Guards and the analytical CSV for exports made in Scenarios and Historical Events. */
import type { HazardScenarioSelection } from '@/data/realThreddsLayers';
import { rowLabels } from './classificationLabels';
import { scenarioTotalsOf } from './lossFigures';
import { hazardZarrLayersOn } from './hazardZarrMapLayer';
import type { HazardScenarioBreakdown } from './realDataLoader';

interface MapView {
  getStyle(): { layers?: Array<{ id: string }> } | undefined;
  getLayoutProperty(layerId: string, name: string): unknown;
  isSourceLoaded?(sourceId: string): boolean;
}

/**
 * Whether every hazard layer on show is the selected scenario's own picture, fully on the map. False
 * while the next one loads, and for server tiles, whose scenario cannot be checked from here.
 */
export function mapShowsScenario(map: MapView, scenario: HazardScenarioSelection): boolean {
  const visible = (map.getStyle()?.layers ?? []).filter(
    layer =>
      layer.id.startsWith('wms-layer-') && map.getLayoutProperty(layer.id, 'visibility') !== 'none'
  );
  const drawn = new Map(hazardZarrLayersOn(map).map(l => [l.layerId, l.scenario]));
  return (
    visible.length > 0 &&
    visible.every(({ id }) => {
      const ref = drawn.get(id);
      return (
        !!ref &&
        ref.source === scenario.product &&
        ref.slr === scenario.slrScenarioM &&
        (scenario.returnPeriodYears !== null
          ? Number(ref.selector) === scenario.returnPeriodYears
          : ref.selector === scenario.eventLabel) &&
        map.isSourceLoaded?.(id.replace('wms-layer-', 'wms-')) !== false
      );
    })
  );
}

/** Every row, zeros included, under its source names; a blank loss is unavailable, never zero. */
export function scenarioCsvRows(input: {
  countryName: string;
  scenario: HazardScenarioSelection;
  riskSummary: Record<string, unknown> | null;
  breakdown: HazardScenarioBreakdown | null;
  exportedAt: string;
}): unknown[][] {
  const { countryName, scenario, riskSummary, breakdown, exportedAt } = input;
  const totals = scenarioTotalsOf(riskSummary);
  const header = [
    'dataset',
    'country',
    'scenario_product',
    'sea_level_rise_m',
    'return_period_years',
    'event',
    'source_name',
    'source_sector',
    'display_label',
    'modelled_loss_usd',
    'modelled_people_exposed',
    'exposed_count',
    'exposed_value',
    'average_inundation_depth_m',
    'loss_status',
    'exported_at',
  ];
  const selection = [
    countryName,
    scenario.product,
    scenario.slrScenarioM,
    scenario.returnPeriodYears ?? '',
    scenario.eventLabel ?? '',
  ];
  const status = (loss: number | null) =>
    loss === null ? 'unavailable' : loss === 0 ? 'zero' : 'reported';
  const total = totals?.totalLoss ?? null;
  const rows = (['sector', 'asset_type'] as const).flatMap(dimension => {
    const list = (dimension === 'sector' ? breakdown?.sectors : breakdown?.assetTypes) ?? [];
    const labels = rowLabels(list, dimension);
    return list.map((row, i) => [
      dimension,
      ...selection,
      row.name,
      row.sector,
      labels[i],
      row.totalLoss ?? '',
      '',
      row.exposedCount ?? '',
      row.exposedValue ?? '',
      row.averageInundationDepth ?? '',
      status(row.totalLoss),
      exportedAt,
    ]);
  });
  return [
    header,
    [
      'scenario_total',
      ...selection,
      '',
      '',
      '',
      total ?? '',
      totals?.affectedPopulation ?? '',
      '',
      '',
      '',
      status(total),
      exportedAt,
    ],
    ...rows,
  ];
}
