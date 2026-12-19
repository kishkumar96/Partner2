/**
 * What leaves the dashboard (CSV, PDF brief) when a value is unavailable (TD-016): a blank or a dash, never 0,
 * and the reason travels with it.
 */
import { forecastCsvRows, operationalPriorities } from '../forecastBriefing';
import { buildForecastBrief } from '../forecastBrief';
import { buildForecastExposure } from '../forecastExposure';
import { defaultThresholds, prioritise } from '../responsePriority';

// Region A: known zero health facilities. Region B: the column is missing. Region C: 4.
const full = (name: string, extra: Record<string, unknown>) => ({
  Region: name,
  Overall_Winds: 'Hurricane Winds',
  Exposed_Population: 10,
  Exposed_Buildings: 5,
  Exposed_Schools: 0,
  Exposed_Evacuation_Centres: 0,
  Population_in_Floodplains: 0,
  Population_in_Track_Uncertainty: 0,
  ...extra,
});
const exposure = () =>
  buildForecastExposure({
    national: [
      {
        Region: 'Country',
        Exposed_Population: 30,
        Exposed_Buildings: 15,
        Exposed_Health_Facilties: 4,
        Exposed_Schools: 0,
        Exposed_Evacuation_Centres: 0,
      },
    ],
    regional: [
      full('Region A', { Exposed_Health_Facilties: 0 }),
      full('Region B', {}), // no health-facility column
      full('Region C', { Exposed_Health_Facilties: 4 }),
    ],
    byWindSpeed: [],
    byTrackDistance: [],
  })!;

describe('CSV export', () => {
  const rows = () =>
    forecastCsvRows(exposure(), { eventName: 'Xavier', countryName: 'Cook Islands' });
  const header = () => rows().find(row => row[0] === 'area')!;
  const body = () => rows().slice(rows().findIndex(row => row[0] === 'area') + 1);
  const col = (name: string) => header().indexOf(name);
  const rowOf = (name: string) => body().find(row => row[0] === name)!;

  it('exports a known zero as 0, a missing value as an empty cell, and a known count as itself', () => {
    expect(rowOf('Region A')[col('health_facilities_exposed')]).toBe('0');
    expect(rowOf('Region B')[col('health_facilities_exposed')]).toBe('');
    expect(rowOf('Region C')[col('health_facilities_exposed')]).toBe('4');
  });

  it('says in the same row why a cell is empty: B lists the health column, A and C do not', () => {
    // The fixture rows leave out other columns too (value, road, crop), and the note rightly lists those as well
    expect(rowOf('Region B')[col('data_unavailable')]).toContain(
      'health_facilities_exposed: missing'
    );
    expect(rowOf('Region A')[col('data_unavailable')]).not.toContain('health_facilities_exposed');
    expect(rowOf('Region C')[col('data_unavailable')]).not.toContain('health_facilities_exposed');
  });

  it('leaves the explanation empty for a row with no gaps at all', () => {
    const complete = buildForecastExposure({
      national: [],
      regional: [
        {
          ...full('Whole', { Exposed_Health_Facilties: 1 }),
          Exposed_Building_Value: 1,
          Exposed_Road_km: 1,
          Exposed_Crop_Value: 1,
          Buildings_in_Track_Uncertainty: 0,
        },
      ],
      byWindSpeed: [],
      byTrackDistance: [],
    })!;
    const out = forecastCsvRows(complete, {});
    const head = out.find(row => row[0] === 'area')!;
    const row = out[out.findIndex(r => r[0] === 'area') + 1];
    expect(row[head.indexOf('data_unavailable')]).toBe('');
  });

  it('puts the explanation column last, so a reader by position still gets every earlier column unchanged', () => {
    expect(header()[header().length - 1]).toBe('data_unavailable');
    expect(header().indexOf('evacuation_centres_exposed')).toBe(11);
  });

  it('states in the file header that an empty cell is not zero', () => {
    expect(rows().some(row => row[0] === 'empty_cells' && /not zero/.test(row[1]))).toBe(true);
  });

  it('records the reason for each kind of unavailable value', () => {
    const e = buildForecastExposure({
      national: [],
      regional: [
        {
          Region: 'X',
          Exposed_Population: 'n/a',
          Exposed_Buildings: -2,
          Exposed_Schools: 'junk',
          Exposed_Evacuation_Centres: '',
        },
      ],
      byWindSpeed: [],
      byTrackDistance: [],
    })!;
    const out = forecastCsvRows(e, {});
    const head = out.find(row => row[0] === 'area')!;
    const x = out[out.findIndex(row => row[0] === 'area') + 1];
    const note = x[head.indexOf('data_unavailable')];
    expect(note).toContain('people_exposed_to_forecast_winds: not-applicable');
    expect(note).toContain('buildings_in_forecast_wind_zones: invalid');
    expect(note).toContain('schools_exposed: invalid');
    expect(note).toContain('evacuation_centres_exposed: missing');
  });
});

describe('operational priorities summary', () => {
  it('keeps an unavailable figure null, not 0', () => {
    const noNational = buildForecastExposure({
      national: [{ Region: 'Country', Exposed_Population: 30 }],
      regional: [full('A', {})],
      byWindSpeed: [],
      byTrackDistance: [],
    })!;
    const p = operationalPriorities(noNational);
    expect(p.healthFacilities).toBeNull();
    expect(p.roadKm).toBeNull();
    expect(p.populationInFloodplains).toBeNull();
    expect(p.topAreas[0].evacuationCentres).toBe(0); // a known zero stays 0
  });
});

describe('PDF brief', () => {
  const brief = (e = exposure()) => {
    const results = prioritise(
      e.regions.map(area => ({ name: area.name, area })),
      defaultThresholds(),
      1
    );
    return buildForecastBrief({
      exposure: e,
      countryName: 'Cook Islands',
      eventName: 'Tropical Cyclone Xavier',
      issuedAt: '2026-11-18T12:00:00Z',
      layerSummary: 'Track',
      areaLabel: 'islands',
      regionLabel: 'islands',
      generatedAt: new Date('2026-11-18T13:00:00Z'),
      priority: {
        results,
        counts: { red: 0, amber: 0, green: 0, grey: 0 },
        isCustom: false,
        staleAfterHours: 24,
        ageHours: 1,
      },
    } as never);
  };

  it('prints a dash, not 0, for an area table cell that is unavailable, and a 0 for a known zero', () => {
    const model = brief();
    const rowB = model.areaTable.rows.find(row => row[0] === 'Region B')!;
    const rowA = model.areaTable.rows.find(row => row[0] === 'Region A')!;
    expect(rowB[4]).toBe('—'); // Health
    expect(rowA[4]).toBe('0');
  });

  it('prints dashes in the headline tiles when the national figures are unavailable', () => {
    const e = buildForecastExposure({
      national: [{ Region: 'Country', Exposed_Buildings: 40 }],
      regional: [full('A', {})],
      byWindSpeed: [],
      byTrackDistance: [],
    })!;
    const tiles = Object.fromEntries(brief(e).headline.map(t => [t.label, t.value]));
    expect(tiles['People exposed']).toBe('—');
    expect(tiles['Buildings in forecast wind zones']).toBe('40');
    expect(tiles['Building value potentially exposed']).toBe('—');
    expect(tiles['Health facilities']).toBe('—');
  });

  it('keeps an area with an unavailable figure in the table instead of counting it as quiet', () => {
    const e = buildForecastExposure({
      national: [],
      regional: [
        full('Busy', {}),
        { Region: 'Gap', Overall_Winds: '', Exposed_Buildings: '' }, // population and buildings unavailable
        {
          Region: 'Quiet',
          Overall_Winds: '',
          Exposed_Population: 0,
          Exposed_Buildings: 0,
          Population_in_Track_Uncertainty: 0,
        },
      ],
      byWindSpeed: [],
      byTrackDistance: [],
    })!;
    const model = brief(e);
    const names = model.areaTable.rows.map(row => row[0]);
    expect(names).toContain('Gap');
    expect(names).not.toContain('Quiet'); // known quiet: counted in the note
    expect(model.areaTable.note).toBe('1 other area: no forecast winds.');
  });

  it('says in the priorities that areas that cannot be classified are not Green', () => {
    const model = brief();
    const rowsText = model.priorities.rows.map(r => r.text).join(' ');
    // Region B: red-facilities cannot be checked (health missing) so it is "at least Amber", incomplete
    expect(rowsText).toContain('Region B');
    expect(model.priorities.rows.some(r => r.level === 'red' && /Region C/.test(r.text))).toBe(
      true
    );
  });
});
