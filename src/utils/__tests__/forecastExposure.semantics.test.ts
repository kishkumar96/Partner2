/**
 * Known zero, missing, invalid and not-applicable are four different things (TD-016). The table of inputs and
 * interpretations is the one agreed in docs/EXPOSURE_DATA_SEMANTICS.md.
 */
import {
  buildForecastExposure,
  isForecastExposureRow,
  isKnown,
  readMeasure,
  toArea,
  unavailableMark,
  unavailableWords,
} from '../forecastExposure';

describe('readMeasure: one input, one interpretation', () => {
  it.each([
    // [input, value, reason]
    [0, 0, null], // numeric zero: known zero exposure
    [0.0, 0, null],
    [4, 4, null], // positive finite: known exposure
    [12.5, 12.5, null],
    ['0', 0, null], // numeric text, a known zero
    ['1,234', 1234, null],
    [' 56 ', 56, null],
    ['2,500,000.5', 2500000.5, null],
    [undefined, null, 'missing'], // missing column
    [null, null, 'missing'],
    ['', null, 'missing'],
    ['   ', null, 'missing'],
    [Number.NaN, null, 'invalid'], // NaN or infinity: invalid
    [Infinity, null, 'invalid'],
    [-Infinity, null, 'invalid'],
    ['NaN', null, 'invalid'],
    ['Infinity', null, 'invalid'],
    [-1, null, 'invalid'], // negative population or asset count: invalid
    ['-5', null, 'invalid'],
    [-0.0001, null, 'invalid'],
    ['abc', null, 'invalid'],
    ['12 people', null, 'invalid'],
    [true, null, 'invalid'],
    [{}, null, 'invalid'],
    [[1], null, 'invalid'],
    ['n/a', null, 'not-applicable'], // explicitly not applicable
    ['N/A', null, 'not-applicable'],
    ['NA', null, 'not-applicable'],
    [' not applicable ', null, 'not-applicable'],
  ])('%j reads as value %j, reason %j', (input, value, reason) => {
    expect(readMeasure(input)).toEqual({ value, reason });
  });

  it('never returns NaN, a negative or an infinity as a value', () => {
    for (const input of [Number.NaN, -3, Infinity, 'x', '-1', undefined, null]) {
      const { value } = readMeasure(input);
      expect(value === null || (Number.isFinite(value) && value >= 0)).toBe(true);
    }
  });

  it('keeps a known zero distinct from every unavailable reading', () => {
    expect(isKnown(readMeasure(0).value)).toBe(true);
    for (const input of [undefined, '', 'n/a', 'NaN', -1])
      expect(isKnown(readMeasure(input).value)).toBe(false);
  });

  it('prints a dash for missing and invalid values and "n/a" only for an explicit not-applicable', () => {
    expect(unavailableMark('missing')).toBe('—');
    expect(unavailableMark('invalid')).toBe('—');
    expect(unavailableMark(undefined)).toBe('—');
    expect(unavailableMark('not-applicable')).toBe('n/a');
    expect(unavailableWords('missing')).toContain('no value');
    expect(unavailableWords('invalid')).toContain('not valid');
    expect(unavailableWords('not-applicable')).toBe('Not applicable');
  });
});

describe('toArea: each measure keeps its own state', () => {
  it('reads known zeros as 0 and records nothing against them', () => {
    const area = toArea(
      { Exposed_Population: 0, Exposed_Health_Facilities: 0, Exposed_Schools: '0' },
      'x'
    );
    expect(area.exposed.population).toBe(0);
    expect(area.exposed.healthFacilities).toBe(0);
    expect(area.exposed.schools).toBe(0);
    expect(area.quality['exposed.population']).toBeUndefined();
    expect(area.quality['exposed.healthFacilities']).toBeUndefined();
  });

  it('your Region A / B / C example: 0 is a known zero, missing is not, and 4 is 4', () => {
    const regionA = toArea({ Exposed_Population: 10, Exposed_Health_Facilities: 0 }, 'Region A');
    const regionB = toArea({ Exposed_Population: 10 }, 'Region B'); // the health-facility column is absent
    const regionC = toArea({ Exposed_Population: 10, Exposed_Health_Facilities: 4 }, 'Region C');
    expect(regionA.exposed.healthFacilities).toBe(0);
    expect(regionB.exposed.healthFacilities).toBeNull();
    expect(regionC.exposed.healthFacilities).toBe(4);
    expect(regionA.quality['exposed.healthFacilities']).toBeUndefined();
    expect(regionB.quality['exposed.healthFacilities']).toBe('missing');
    expect(regionA.exposed.healthFacilities).not.toBe(regionB.exposed.healthFacilities);
  });

  it('records why each unavailable measure is unavailable, keyed by group and measure', () => {
    const area = toArea(
      {
        Exposed_Population: 'n/a',
        Exposed_Buildings: -3,
        Exposed_Schools: Number.NaN,
        Exposed_Road_km: '',
        Population_in_Floodplains: 'garbage',
        Buildings_in_Floodplains: null,
      },
      'x'
    );
    expect(area.quality['exposed.population']).toBe('not-applicable');
    expect(area.quality['exposed.buildings']).toBe('invalid');
    expect(area.quality['exposed.schools']).toBe('invalid');
    expect(area.quality['exposed.roadKm']).toBe('missing');
    expect(area.quality['populationInFloodplains']).toBe('invalid');
    expect(area.quality['inFloodplains.buildings']).toBe('missing');
    expect(area.exposed.population).toBeNull();
    expect(area.populationInFloodplains).toBeNull();
  });

  it('keeps the four groups of measures separate, so a gap in one is not a gap in another', () => {
    const area = toArea(
      { Exposed_Population: 5, Total_Population: '', Population_in_Track_Uncertainty: 3 },
      'x'
    );
    expect(area.exposed.population).toBe(5);
    expect(area.totalPopulation).toBeNull();
    expect(area.quality['totalPopulation']).toBe('missing');
    expect(area.populationInTrackUncertainty).toBe(3);
  });

  it('reads REF’s spelling "Facilties", and calls the measure missing only if neither spelling is there', () => {
    expect(toArea({ Exposed_Health_Facilties: 4 }, 'x').exposed.healthFacilities).toBe(4);
    expect(toArea({ Exposed_Health_Facilities: 5 }, 'x').exposed.healthFacilities).toBe(5);
    const neither = toArea({ Exposed_Health_Faciliti3s: 4 }, 'x'); // a renamed column is a missing one, not zero
    expect(neither.exposed.healthFacilities).toBeNull();
    expect(neither.quality['exposed.healthFacilities']).toBe('missing');
  });

  it('has an empty quality map for a complete real-shaped row', () => {
    const row: Record<string, number> = {};
    for (const stem of [
      'Population',
      'Buildings',
      'Residential_Buildings',
      'Nonresidential_Buildings',
      'Building_Value',
      'Road_km',
      'Road_Value',
      'Crop_Value',
      'Infrastructure_Value',
      'Evacuation_Centres',
      'Health_Facilties',
      'Schools',
    ]) {
      row[`Exposed_${stem}`] = 0;
      row[`${stem}_in_Floodplains`] = 0;
      row[`${stem}_in_Track_Uncertainty`] = 0;
      row[`Total_${stem}`] = 0;
    }
    Object.assign(row, {
      Population_in_Floodplains: 0,
      Population_in_Track_Uncertainty: 0,
      Total_Population: 0,
      Total_Buildings: 0,
    });
    expect(toArea(row, 'x').quality).toEqual({});
  });

  it('keeps a blank wind speed as unknown but a speed of 0 as 0 (a wind measure, not an exposure count)', () => {
    expect(toArea({ Max_WindSpeed_kmph: '' }, 'x').maxWindKmph).toBeNull();
    expect(toArea({ Max_WindSpeed_kmph: 0 }, 'x').maxWindKmph).toBe(0);
    expect(toArea({ Max_WindSpeed_kmph: -5 }, 'x').maxWindKmph).toBeNull();
  });
});

describe('buildForecastExposure with partial data', () => {
  const row = (name: string, extra: Record<string, unknown> = {}) => ({
    Region: name,
    Exposed_Population: 100,
    Exposed_Buildings: 40,
    ...extra,
  });
  const tables = (regional: Array<Record<string, unknown>>) => ({
    national: [],
    regional,
    byWindSpeed: [],
    byTrackDistance: [],
  });

  it('keeps an area whose figures are unavailable, with dashes, instead of dropping it or zeroing it', () => {
    const result = buildForecastExposure(
      tables([row('Known'), { Region: 'Gap', Exposed_Population: '' }])
    )!;
    const gap = result.regions.find(area => area.name === 'Gap')!;
    expect(gap.exposed.population).toBeNull();
    expect(gap.exposed.buildings).toBeNull();
    expect(gap.quality['exposed.population']).toBe('missing');
  });

  it('sorts by people exposed with unavailable counts after every known count (a known 0 stays above a gap)', () => {
    const result = buildForecastExposure(
      tables([
        row('gap', { Exposed_Population: '' }),
        row('zero', { Exposed_Population: 0 }),
        row('big', { Exposed_Population: 900 }),
      ])
    )!;
    expect(result.regions.map(area => area.name)).toEqual(['big', 'zero', 'gap']);
  });

  it('gives bands their own quality, so a gap in one band is not spread to the others', () => {
    const result = buildForecastExposure({
      national: [],
      regional: [row('A')],
      byWindSpeed: [
        { Danger: 'Gale Winds', WindSpeed: 34, Population: 50, Buildings: 20 },
        { Danger: 'Storm Winds', WindSpeed: 48, Population: '', Buildings: 5 },
      ],
      byTrackDistance: [{ Track_distance: 'Within 25km', km: 25, Population: 'n/a' }],
    })!;
    const gale = result.byWindDanger.find(band => band.label === 'Gale Winds')!;
    const storm = result.byWindDanger.find(band => band.label === 'Storm Winds')!;
    expect(gale.totals.population).toBe(50);
    expect(gale.quality['band.population']).toBeUndefined();
    expect(storm.totals.population).toBeNull();
    expect(storm.quality['band.population']).toBe('missing');
    expect(result.byTrackDistance[0].quality['band.population']).toBe('not-applicable');
  });
});

describe('a row with a missing column is still a row (it must not vanish and leave the totals looking complete)', () => {
  it('recognises a REF exposure row by any Exposed_ column, not only the population one', () => {
    expect(isForecastExposureRow({ Region: 'C', Exposed_Buildings: 1 })).toBe(true);
    expect(isForecastExposureRow({ Region: 'C', Exposed_Schools: '' })).toBe(true);
    expect(isForecastExposureRow({ Region: 'C', Exposed_Population: 5, Total_Loss: 1 })).toBe(
      false
    );
    expect(isForecastExposureRow({ Region: 'C', Population: 5 })).toBe(false);
  });

  it('keeps a region whose population column is absent, with an unavailable population', () => {
    const result = buildForecastExposure({
      national: [],
      regional: [
        { Region: 'A', Exposed_Population: 300, Exposed_Buildings: 1 },
        { Region: 'C', Exposed_Buildings: 1 },
      ],
      byWindSpeed: [],
      byTrackDistance: [],
    })!;
    expect(result.regions.map(area => area.name)).toContain('C');
    expect(result.regions.find(area => area.name === 'C')!.exposed.population).toBeNull();
  });

  it('keeps a national row whose population column is absent, instead of falling back to a sum of areas', () => {
    const result = buildForecastExposure({
      national: [{ Region: 'Country', Exposed_Buildings: 40 }],
      regional: [{ Region: 'A', Exposed_Population: 300, Exposed_Buildings: 1 }],
      byWindSpeed: [],
      byTrackDistance: [],
    })!;
    expect(result.national).not.toBeNull();
    expect(result.national!.exposed.population).toBeNull();
    expect(result.national!.exposed.buildings).toBe(40);
  });
});

describe('measures a country’s exposure data lacks', () => {
  const tables = {
    national: [
      {
        Region: 'Cook Islands',
        Exposed_Population: 533,
        Exposed_Health_Facilties: '0',
        Exposed_Evacuation_Centres: '0',
        Health_Facilties_in_Track_Uncertainty: '0',
      },
    ],
    regional: [{ Region: 'Rarotonga', Exposed_Population: 533, Exposed_Health_Facilties: '0' }],
    byWindSpeed: [{ Danger: 'Gale Winds', WindSpeed: 34, Population: 533, Health_Facilties: 0 }],
    byTrackDistance: [],
  };

  it('reads Cook Islands health facilities as unknown, not zero, everywhere', () => {
    const exposure = buildForecastExposure({ ...tables, countryCode: 'CK' })!;
    expect(exposure.national!.exposed.healthFacilities).toBeNull();
    expect(exposure.national!.inTrackUncertainty.healthFacilities).toBeNull();
    expect(exposure.national!.quality['exposed.healthFacilities']).toBe('not-in-inventory');
    expect(exposure.regions[0].exposed.healthFacilities).toBeNull();
    expect(exposure.byWindDanger[0].totals.healthFacilities).toBeNull();
    // Evacuation centres are in the Cook Islands data, so its 0 stays a real 0
    expect(exposure.national!.exposed.evacuationCentres).toBe(0);
    expect(unavailableWords('not-in-inventory')).toMatch(/unknown, not zero/);
  });

  it('keeps the zero for a country whose data has the facilities', () => {
    const exposure = buildForecastExposure({ ...tables, countryCode: 'TO' })!;
    expect(exposure.national!.exposed.healthFacilities).toBe(0);
  });
});
