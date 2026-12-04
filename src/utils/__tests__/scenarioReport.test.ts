/**
 * The scenario PDF and CSV say what the screen says: modelled figures, zeros consolidated, missing
 * figures named, source values kept for analysis, and never another selection's map.
 */
import { assetTypeLabel, rowLabels, sectorLabel } from '../classificationLabels';
import { buildScenarioReport } from '../scenarioReport';
import { mapShowsScenario, scenarioCsvRows } from '../scenarioExport';
import { addHazardZarrLayer } from '../hazardZarrMapLayer';
import type { HazardScenarioSelection } from '@/data/realThreddsLayers';

const scenario = {
  product: 'combined',
  slrScenarioM: 0.5,
  returnPeriodYears: 100,
  eventLabel: null,
} as HazardScenarioSelection;

const row = (name: string, totalLoss: number | null, sector = '') => ({
  name,
  sector,
  totalLoss,
  exposedCount: 1,
  exposedValue: 1,
  averageInundationDepth: 1,
});

const breakdown = {
  sectors: [row('Build-Residential', 600), row('Road', 0), row('Health', null)],
  assetTypes: [],
};

const build = (
  riskSummary: Record<string, unknown> | null,
  selection: HazardScenarioSelection = scenario
) =>
  buildScenarioReport({
    countryName: 'Cook Islands',
    scenario: selection,
    riskSummary,
    breakdown,
    generatedAt: new Date('2026-12-05T01:02:00Z'),
  });

describe('buildScenarioReport', () => {
  const summary = {
    total_loss: 1000,
    exposed_population: 1381,
    risk_information_title: 'CK combined national impact + AAL',
  };

  it('says the figures are modelled and what the selection assumes', () => {
    const report = build(summary);
    expect(report.title).toBe('Hazard Scenario Impact Report');
    expect(report.figures[0].label).toBe('Modelled damage');
    expect(report.figures[1].value).toBe('1,381');
    expect(report.details.map(d => d.label)).toEqual([
      'Hazard',
      'Scenario set',
      'Sea-level rise assumed',
      'Return period',
      'Data source',
    ]);
  });

  it('calls a past event reconstructed, not observed damage', () => {
    const report = build(summary, {
      product: 'historical_tcs',
      slrScenarioM: 0,
      returnPeriodYears: null,
      eventLabel: '15-Jun-1997',
    } as HazardScenarioSelection);
    expect(report.title).toBe('Historical Hazard Impact Report');
    expect(report.notes[0]).toContain('not observed damage');
  });

  it('counts zeros, names missing figures apart from them, and reconciles', () => {
    const table = build(summary).tables[0];
    expect(table.rows.map(r => r.name)).toEqual(['Buildings · Residential']);
    expect(table.notes[0]).toBe('1 sector has a recorded loss of zero.');
    expect(table.notes[1]).toContain('1 sector has no usable loss figure');
    expect(table.notes[1]).toContain('Health');
    expect(table.notes[2]).toContain('not broken down');
  });

  it('gives dashes and no tables when there are no figures', () => {
    const report = build(null);
    expect(report.figures.map(f => f.value)).toEqual(['—', '—']);
    expect(report.noFigures).toContain('No loss figures');
    expect(report.tables).toEqual([]);
  });

  it('keeps every row and the source values in the CSV', () => {
    const rows = scenarioCsvRows({
      countryName: 'Cook Islands',
      scenario,
      riskSummary: summary,
      breakdown,
      exportedAt: 'now',
    });
    expect(rows).toHaveLength(5);
    expect(rows[2][6]).toBe('Build-Residential');
    expect(rows[3].slice(9, 10)).toEqual([0]);
    expect(rows[4][9]).toBe('');
    expect(rows[4][14]).toBe('unavailable');
  });
});

describe('classification labels', () => {
  it('reads a word by its sector and invents nothing', () => {
    expect(assetTypeLabel('residential', 'Road')).toBe('Residential road');
    expect(assetTypeLabel('Residential', 'Build-Residential')).toBe('Residential buildings');
    expect(assetTypeLabel('living_street', 'Road')).toBe('Living street');
    expect(assetTypeLabel('slab', 'Infra-Bridge')).toBe('Slab');
    expect(sectorLabel('Infra-Ports')).toBe('Infrastructure · Ports');
  });

  it('keeps two source categories apart when their labels would match', () => {
    expect(
      rowLabels(
        [
          { name: 'primary', sector: 'Road' },
          { name: 'Primary', sector: 'Road' },
        ],
        'asset_type'
      )
    ).toEqual(['Primary road (source: Road / primary)', 'Primary road (source: Road / Primary)']);
  });
});

describe('mapShowsScenario', () => {
  it('is true only when the visible hazard layer is the selection itself', async () => {
    const visibility = new Map<string, string>();
    const layers: Array<{ id: string }> = [];
    const map = {
      getSource: () => undefined,
      getLayer: (id: string) => layers.find(l => l.id === id),
      addSource: () => undefined,
      addLayer: (layer: object) => layers.push(layer as { id: string }),
      getStyle: () => ({ layers }),
      getLayoutProperty: (id: string) => visibility.get(id) ?? 'visible',
      isSourceLoaded: () => true,
    };
    expect(mapShowsScenario(map, scenario)).toBe(false);
    await addHazardZarrLayer(map, {
      sourceId: 'wms-a',
      layerId: 'wms-layer-a',
      scenario: { storeUrl: 's', source: 'combined', slr: 0.5, selector: '100' },
      isWanted: () => true,
      onFallback: () => undefined,
      load: async () => ({
        dataUrl: 'data:',
        corners: [
          [0, 0],
          [1, 0],
          [1, 1],
          [0, 1],
        ],
      }),
    });
    expect(mapShowsScenario(map, scenario)).toBe(true);
    expect(mapShowsScenario(map, { ...scenario, returnPeriodYears: 10 })).toBe(false);
    layers.push({ id: 'wms-layer-tiles' });
    expect(mapShowsScenario(map, scenario)).toBe(false);
  });
});
