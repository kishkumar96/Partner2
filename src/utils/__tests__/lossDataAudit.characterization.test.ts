/**
 * TD-021 characterization tests: loss and damage data paths.
 *
 * These pin what the code does TODAY so the audit's findings (docs/LOSS_DAMAGE_AUDIT.md) are
 * reproducible and any later fix shows up as a deliberate change here. A test titled
 * "CURRENT: ..." describes behaviour that the audit lists as a finding; none of them is an
 * endorsement. The REF exposure rules (docs/EXPOSURE_DATA_SEMANTICS.md) are NOT assumed to
 * apply to loss data: nothing here changes behaviour.
 */
import { formatCurrency, formatNumber } from '@/utils/formatters';
import { noteComponentsAboveTotal } from '@/utils/lossTotals';
import { districtImpactRows } from '@/utils/districtImpactRows';
import { knownTotal } from '@/utils/lossFigures';
import { areasHoldingShare } from '@/utils/damageConcentration';
import { selectScenarioRows } from '@/utils/scenarioLosses';
import { CSVDataNormalizer } from '@/utils/csvDataNormalizer';
import { legacyImpactRow, sectorRowsFromNational } from '@/utils/pdieOutputs';
import {
  convertRegionalImpactsToEvents,
  convertRegionalImpactsToRegionalImpacts,
  convertRegionalImpactsBySectorToEvents,
  summariseUnmappedFeatures,
} from '@/utils/realDataLoader';
import { addKnownPopulation, aggregateEventsByLevel } from '@/utils/filterUtils';

const point = { type: 'Point', coordinates: [160, -10] };
const fc = (...props: Record<string, unknown>[]) =>
  ({
    type: 'FeatureCollection',
    features: props.map(properties => ({ type: 'Feature', geometry: point, properties })),
  }) as unknown as GeoJSON.FeatureCollection;

describe('TD-021 display helpers (corrected in TD-021A)', () => {
  it('a missing money value is a dash, and a known zero is $0', () => {
    for (const missing of [null, undefined, NaN, Infinity])
      expect(formatCurrency(missing as never)).toBe('—');
    expect(formatCurrency(0)).toBe('$0');
  });

  it('a missing count is a dash, and a known zero is 0', () => {
    expect(formatNumber(null as unknown as number)).toBe('—');
    expect(formatNumber(0)).toBe('0');
  });
});

describe('TD-021 regional impact conversion (map to events and table rows; corrected in TD-021C)', () => {
  it('a missing, blank or junk Total_Loss is unavailable (null), and a known zero stays 0', () => {
    for (const bad of [undefined, null, '', 'n/a', NaN]) {
      const [row] = convertRegionalImpactsToRegionalImpacts(
        fc({ 'Region.Region': 'A', 'Region.ID': 'a', Total_Loss: bad }),
        'e1'
      );
      expect(row.economicDamage).toBeNull();
    }
    const [zero] = convertRegionalImpactsToRegionalImpacts(
      fc({ 'Region.Region': 'A', 'Region.ID': 'a', Total_Loss: 0 }),
      'e1'
    );
    expect(zero.economicDamage).toBe(0);
  });

  it('a missing population is unavailable (null), not 0 affected people', () => {
    const [row] = convertRegionalImpactsToRegionalImpacts(
      fc({ 'Region.Region': 'A', 'Region.ID': 'a', Total_Loss: 5 }),
      'e1'
    );
    expect(row.affectedPopulation).toBeNull();
  });

  it('the events path carries the same: null, not 0', () => {
    const [event] = convertRegionalImpactsToEvents(
      fc({ 'Region.Region': 'A', 'Region.ID': 'a', Total_Loss: '' }),
      'VU'
    );
    expect(event.totalEconomicDamage).toBeNull();
    expect(event.totalAffectedPopulation).toBeNull();
  });

  it('a feature with no geometry is not added to the area rows or totals, but is reported, not dropped silently', () => {
    const collection = {
      type: 'FeatureCollection',
      features: [
        { type: 'Feature', geometry: null, properties: { Region: 'National', Total_Loss: 900 } },
        { type: 'Feature', geometry: null, properties: { Total_Loss: 5 } },
        { type: 'Feature', geometry: point, properties: { Region: 'A', Total_Loss: 100 } },
      ],
    };
    const rows = convertRegionalImpactsToRegionalImpacts(collection, 'e1');
    expect(rows).toHaveLength(1);
    expect(knownTotal(rows.map(r => r.economicDamage))).toBe(100); // a named null-geometry row may be a total: not added
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(convertRegionalImpactsToEvents(collection, 'VU')).toHaveLength(1);
    expect(summariseUnmappedFeatures(collection)).toEqual({
      count: 2,
      named: ['National'],
      unnamed: 1,
      knownLoss: 905,
    });
  });

  it('summariseUnmappedFeatures: nothing unmapped gives zero, and unknown losses are not counted as 0', () => {
    expect(summariseUnmappedFeatures(fc({ type: 'Point', coordinates: [0, 0] }))).toEqual({
      count: 0,
      named: [],
      unnamed: 0,
      knownLoss: null,
    });
    expect(
      summariseUnmappedFeatures({
        features: [{ geometry: null, properties: { Region: 'X', Total_Loss: '' } }],
      })
    ).toMatchObject({ count: 1, knownLoss: null });
    expect(summariseUnmappedFeatures(null).count).toBe(0);
  });

  it('CURRENT: a missing region name is replaced by "Region N" and a missing id by an index', () => {
    const [row] = convertRegionalImpactsToRegionalImpacts(fc({ Total_Loss: 1 }), 'e1');
    expect(row.regionName).toBe('Region 1');
    expect(row.regionId).toBe('region-0');
  });

  it('CURRENT: severity is derived from wind alone; missing wind reads "low"', () => {
    const [row] = convertRegionalImpactsToRegionalImpacts(
      fc({ 'Region.Region': 'A', 'Region.ID': 'a', Total_Loss: 5e9 }),
      'e1'
    );
    expect(row.severity).toBe('low');
  });
});

describe('TD-021 sector conversion', () => {
  it('affected population is not invented from building counts (corrected in TD-021B)', () => {
    const [event] = convertRegionalImpactsBySectorToEvents(
      fc({
        Region: 'A',
        ID: 'a',
        'Sector.Health.Loss': 10,
        'Sector.Health.Number_Exposed_Buildings': 5,
      }),
      'VU'
    );
    expect(event.totalAffectedPopulation).toBeNull(); // not 20 (4 per building), and not 0
    expect((event as unknown as { affectedPopulation: unknown }).affectedPopulation).toBeNull();
    expect(event.totalEconomicDamage).toBe(10); // the loss and the building count are untouched
  });

  it('CURRENT: a sector whose loss, exposure and damage are all missing makes no row, same as a known zero', () => {
    const rows = convertRegionalImpactsBySectorToEvents(
      fc({ Region: 'A', ID: 'a', 'Sector.Health.Loss': null }),
      'VU'
    );
    expect(rows).toEqual([]);
  });

  it('a sector name this code has never seen is kept, with its loss (TD-021D)', () => {
    const rows = convertRegionalImpactsBySectorToEvents(
      fc({
        Region: 'A',
        ID: 'a',
        'Sector.Tourism.Loss': 1_000_000,
        'Sector.Unknown.Loss': 5_000_000,
        'Sector.Health.Loss': 0,
      }),
      'VU'
    );
    expect(rows.map(r => [r.sectorId, r.totalEconomicDamage])).toEqual([
      ['Tourism', 1_000_000],
      ['Unknown', 5_000_000], // the model's own Unknown classification is kept, not dropped
    ]); // a sector with a known zero loss and nothing else makes no event
  });

  it('a sector with a known loss and an unavailable exposure keeps the loss', () => {
    const [event] = convertRegionalImpactsBySectorToEvents(
      fc({
        Region: 'A',
        ID: 'a',
        'Sector.Health.Loss': 10,
        'Sector.Health.Number_Exposed_Buildings': '',
      }),
      'VU'
    );
    expect(event.totalEconomicDamage).toBe(10);
  });

  it('a sector with an unavailable loss but a known exposure has no loss figure, not $0', () => {
    const [event] = convertRegionalImpactsBySectorToEvents(
      fc({
        Region: 'A',
        ID: 'a',
        'Sector.Health.Loss': null,
        'Sector.Health.Number_Exposed_Buildings': 5,
      }),
      'VU'
    );
    expect(event.totalEconomicDamage).toBeNull();
  });
});

describe('TD-021 area totals', () => {
  it('the source Total_Loss is kept as reported, even when its parts add to more (corrected in TD-021C)', () => {
    const [feature] = noteComponentsAboveTotal(
      fc({ Total_Loss: 0, Building_Loss: 10, Road_Loss: undefined, Crop_Loss: 5 })
    ).features;
    expect(feature.properties?.Total_Loss).toBe(0);
    expect(feature.properties?.Total_Loss_Note).toMatch(/\(15\)/);
  });

  it('when Total_Loss and every part are missing the area keeps its missing value, and the table shows it as unavailable (TD-021C)', () => {
    const out = noteComponentsAboveTotal(fc({ 'Region.Region': 'A', Total_Loss: null }));
    expect(districtImpactRows(out)[0].totalEconomicDamage).toBeNull();
  });

  it('a district row with no Population_Exposed field has no population figure (TD-021C)', () => {
    expect(
      districtImpactRows(fc({ Region: 'A', Total_Loss: 3 }))[0].totalAffectedPopulation
    ).toBeNull();
    expect(
      districtImpactRows(fc({ Region: 'A', Population_Exposed_To_Any_Hazard: 0 }))[0]
        .totalAffectedPopulation
    ).toBe(0);
  });

  it('CURRENT: an area without a name is dropped from the district table with no note', () => {
    expect(districtImpactRows(fc({ Total_Loss: 3 }, { Region: 'B', Total_Loss: 1 }))).toHaveLength(
      1
    );
  });

  it('CURRENT: aggregation treats a missing damage as 0 and does not report how many were missing', () => {
    const events = [
      { id: 'a', districtId: 'd1', totalEconomicDamage: 10, totalAffectedPopulation: 1 },
      { id: 'b', districtId: 'd1', totalEconomicDamage: undefined, totalAffectedPopulation: 1 },
    ] as never;
    const [row] = aggregateEventsByLevel(
      events,
      'district',
      [{ id: 'd1', name: 'D1' }] as never,
      [] as never
    );
    expect(row.totalEconomicDamage).toBe(10);
    expect(row.totalEvents).toBe(2);
    expect(row.totalAffectedPopulation).toBe(2); // both events carry a population figure
  });

  it('areasHoldingShare ignores non-positive and unknown values (documented: concentration of known loss only)', () => {
    expect(areasHoldingShare([90, 5, 5, 0], 0.9)).toBe(1);
    expect(areasHoldingShare([], 0.9)).toBe(0);
  });
});

describe('TD-021 PDIE event-loss reading (corrected in TD-021A; see pdieOutputs.test.ts)', () => {
  it('a missing or blank loss is carried as missing, and an absent column stays absent', () => {
    const out = legacyImpactRow({ ID: 'a', Area: 'A', Loss_All_Sectors: '', Wind_Loss: null });
    expect(out.Total_Loss).toBe('');
    expect(out.Total_Wind_Loss).toBeNull();
    expect('Total_Coastal_Loss' in out).toBe(false);
  });

  it('a sector with missing loss has no loss figure', () => {
    const rows = sectorRowsFromNational({
      Total_Loss_All_Sectors: 10,
      Total_Loss_Health_Sector: null,
      Total_Loss_Education_Sector: 4,
    });
    expect(rows.find(r => r.Sector === 'Health')?.Total_Loss).toBeNull();
  });
});

describe('TD-021 CSVDataNormalizer (no caller in src today)', () => {
  const load = async (raw: Parameters<CSVDataNormalizer['loadAll']>[0]) => {
    const n = new CSVDataNormalizer();
    await n.loadAll(raw);
    return n;
  };

  it('CURRENT: missing national and loss figures load as 0 and the report is still valid', async () => {
    const n = await load({
      nationalSummary: [],
      regionalSummary: [{ Region: 'A', Total_Loss: '' }],
      impactBySector: [],
    });
    expect(n.getAggregatedTotals().totalLoss).toBe(0);
    expect(n.getQualityReport().isValid).toBe(true);
  });

  it('CURRENT: an empty national row and non-empty sectors are compared against a loss of 0, so the 1% check cannot compare', async () => {
    const n = await load({
      nationalSummary: [],
      regionalSummary: [{ Region: 'A' }],
      impactBySector: [{ Sector: 'Health', Total_Loss: 50 }],
    });
    expect(n.getQualityReport().stats.sectorSumMatchesNational).toBe(false);
  });
});

describe('TD-021 scenario results', () => {
  const scenario = { slrScenarioM: 0, returnPeriodYears: 100, eventLabel: null } as never;

  it('selectScenarioRows excludes annual-average rows and filters by return period', () => {
    const rows = selectScenarioRows(
      [
        { id: 2, slr_scenario_m: 0, return_period_years: 100, total_loss: 7 },
        { id: 1, slr_scenario_m: 0, return_period_years: 100, is_annual_average_loss: true },
        { id: 3, slr_scenario_m: 0, return_period_years: 50 },
      ],
      scenario
    );
    expect(rows.map(r => r.id)).toEqual([2]);
  });

  it('CURRENT: a row selected with a null total_loss is not filtered out (the table decides what to show)', () => {
    const rows = selectScenarioRows(
      [{ id: 1, slr_scenario_m: 0, return_period_years: 100, total_loss: null }],
      scenario
    );
    expect(rows).toHaveLength(1);
  });

  it('CURRENT: Number(null) and Number("") are 0, which is what the scenario banner reads for a missing total', () => {
    expect(Number(null)).toBe(0);
    expect(Number('')).toBe(0);
    expect(Number.isFinite(Number(null))).toBe(true);
  });
});

describe('TD-021B population in aggregates', () => {
  it('a group where no event has a population figure has none (null), not 0', () => {
    const events = [
      { id: 'a', districtId: 'd1', totalEconomicDamage: 10, totalAffectedPopulation: null },
      { id: 'b', districtId: 'd1', totalEconomicDamage: 5, totalAffectedPopulation: null },
    ] as never;
    const [row] = aggregateEventsByLevel(
      events,
      'district',
      [{ id: 'd1', name: 'D1' }] as never,
      [] as never
    );
    expect(row.totalAffectedPopulation).toBeNull();
    expect(row.totalEconomicDamage).toBe(15);
  });

  it('known figures are summed and a known zero stays 0; unknown ones add nothing', () => {
    const events = [
      { id: 'a', districtId: 'd1', totalEconomicDamage: 1, totalAffectedPopulation: 100 },
      { id: 'b', districtId: 'd1', totalEconomicDamage: 1, totalAffectedPopulation: null },
      { id: 'c', districtId: 'd2', totalEconomicDamage: 1, totalAffectedPopulation: 0 },
    ] as never;
    const rows = aggregateEventsByLevel(
      events,
      'district',
      [
        { id: 'd1', name: 'D1' },
        { id: 'd2', name: 'D2' },
      ] as never,
      [] as never
    );
    expect(rows.find(r => r.id === 'd1')?.totalAffectedPopulation).toBe(100);
    expect(rows.find(r => r.id === 'd2')?.totalAffectedPopulation).toBe(0);
  });

  it('addKnownPopulation', () => {
    expect(addKnownPopulation(null, null)).toBeNull();
    expect(addKnownPopulation(null, undefined)).toBeNull();
    expect(addKnownPopulation(null, 0)).toBe(0);
    expect(addKnownPopulation(5, null)).toBe(5);
    expect(addKnownPopulation(5, NaN)).toBe(5);
    expect(addKnownPopulation(5, 7)).toBe(12);
  });
});
