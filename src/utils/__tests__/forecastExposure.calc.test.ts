/**
 * Exposure calculations and table building, with small fixtures whose answers are worked out by hand
 * (TD-002, P0). Nothing here is copied from the code's own output.
 */
import {
  buildForecastExposure,
  findExposureArea,
  isExposedDanger,
  isForecastExposureRow,
  normaliseTrackDistance,
  toArea,
  trackPointsToLine,
} from '../forecastExposure';

type Row = Record<string, unknown>;

describe('toArea: reading one REF row', () => {
  it('reads each exposed measure from its own column, none swapped', () => {
    const area = toArea(
      {
        Exposed_Population: 120,
        Exposed_Buildings: 40,
        Exposed_Residential_Buildings: 30,
        Exposed_Nonresidential_Buildings: 10,
        Exposed_Building_Value: 2_500_000,
        Exposed_Road_km: 12.5,
        Exposed_Road_Value: 300_000,
        Exposed_Crop_Value: 45_000,
        Exposed_Infrastructure_Value: 800_000,
        Exposed_Evacuation_Centres: 2,
        Exposed_Health_Facilities: 1,
        Exposed_Schools: 3,
      },
      'Rarotonga'
    );
    expect(area.exposed).toEqual({
      population: 120,
      buildings: 40,
      residentialBuildings: 30,
      nonresidentialBuildings: 10,
      buildingValue: 2_500_000,
      roadKm: 12.5,
      roadValue: 300_000,
      cropValue: 45_000,
      infrastructureValue: 800_000,
      evacuationCentres: 2,
      healthFacilities: 1,
      schools: 3,
    });
  });

  it('keeps residential and non-residential buildings distinct, summing to the total when REF says so', () => {
    const { exposed } = toArea(
      {
        Exposed_Buildings: 40,
        Exposed_Residential_Buildings: 31,
        Exposed_Nonresidential_Buildings: 9,
      },
      'x'
    );
    expect(exposed.residentialBuildings + exposed.nonresidentialBuildings).toBe(exposed.buildings);
  });

  it('reads numbers given as text, with thousands separators, and treats junk as 0', () => {
    const { exposed } = toArea(
      {
        Exposed_Population: '1,234',
        Exposed_Buildings: ' 56 ',
        Exposed_Schools: 'n/a',
        Exposed_Road_km: '',
        Exposed_Evacuation_Centres: Number.NaN,
        Exposed_Health_Facilities: Infinity,
        Exposed_Crop_Value: null,
      },
      'x'
    );
    expect(exposed.population).toBe(1234);
    expect(exposed.buildings).toBe(56);
    expect([
      exposed.schools,
      exposed.roadKm,
      exposed.evacuationCentres,
      exposed.healthFacilities,
      exposed.cropValue,
    ]).toEqual([0, 0, 0, 0, 0]);
  });

  it('accepts REF’s own spelling "Facilties" and either capitalisation of "In_Track_Uncertainty"', () => {
    const area = toArea(
      {
        Exposed_Health_Facilties: 4,
        Buildings_In_Track_Uncertainty: 7,
        Schools_in_Track_Uncertainty: 2,
        Health_Facilties_in_Floodplains: 1,
      },
      'x'
    );
    expect(area.exposed.healthFacilities).toBe(4);
    expect(area.inTrackUncertainty.buildings).toBe(7);
    expect(area.inTrackUncertainty.schools).toBe(2);
    expect(area.inFloodplains.healthFacilities).toBe(1);
  });

  it('prefers the correctly spelled column when both exist', () => {
    expect(
      toArea({ Exposed_Health_Facilities: 5, Exposed_Health_Facilties: 9 }, 'x').exposed
        .healthFacilities
    ).toBe(5);
  });

  it('keeps exposed, in-floodplain, in-track-uncertainty and total in separate groups', () => {
    const area = toArea(
      {
        Exposed_Population: 10,
        Population_in_Floodplains: 3,
        Population_in_Track_Uncertainty: 4,
        Total_Population: 50,
        Total_Buildings: 20,
        Buildings_in_Floodplains: 6,
      },
      'x'
    );
    expect(area.exposed.population).toBe(10);
    expect(area.populationInFloodplains).toBe(3);
    expect(area.populationInTrackUncertainty).toBe(4);
    expect(area.totalPopulation).toBe(50);
    expect(area.totalBuildings).toBe(20);
    expect(area.inFloodplains.buildings).toBe(6);
    expect(area.total.buildings).toBe(20);
  });

  it('takes the area id from Region_ID, then "Region.ID", then the fallback; null when none', () => {
    expect(toArea({ Region_ID: 'A', 'Region.ID': 'B' }, 'x', 'C').code).toBe('A');
    expect(toArea({ 'Region.ID': 'B' }, 'x', 'C').code).toBe('B');
    expect(toArea({}, 'x', 'C').code).toBe('C');
    expect(toArea({}, 'x').code).toBeNull();
    expect(toArea({ Region_ID: '  ' }, 'x').code).toBeNull();
  });

  it('keeps a wind speed of 0 as 0 but a blank one as unknown (null)', () => {
    const area = toArea({ Min_WindSpeed_kmph: '', Max_WindSpeed_kmph: 0 }, 'x');
    expect(area.minWindKmph).toBeNull();
    expect(area.maxWindKmph).toBe(0);
    expect(toArea({}, 'x').maxWindKmph).toBeNull();
    expect(toArea({ Overall_Winds: '  Gale Winds ' }, 'x').overallWinds).toBe('Gale Winds');
    expect(toArea({ Overall_Winds: '' }, 'x').overallWinds).toBeNull();
  });

  /**
   * CHARACTERISATION, flagged for a decision (see WORKING.md): a column that is missing altogether reads as 0,
   * exactly like a column that is genuinely 0. A partial or renamed upload therefore shows "0 people exposed"
   * rather than "no data". These tests pin today's behaviour; changing it is a product decision, not a test.
   */
  it('reads a missing column as 0, indistinguishable from a true zero (today’s behaviour, kept visible)', () => {
    const missing = toArea({}, 'x');
    const zero = toArea({ Exposed_Population: 0 }, 'x');
    expect(missing.exposed.population).toBe(0);
    expect(zero.exposed.population).toBe(0);
    expect(missing.exposed).toEqual(zero.exposed);
  });
});

describe('isForecastExposureRow', () => {
  it('is true for exposure rows and false for loss, hazard-summary and empty rows', () => {
    expect(isForecastExposureRow({ Exposed_Population: 0 })).toBe(true); // a true zero still counts
    expect(isForecastExposureRow({ Exposed_Population: 5, Total_Loss: 1 })).toBe(false);
    expect(
      isForecastExposureRow({ Exposed_Population: 5, Population_Exposed_To_Any_Hazard: 1 })
    ).toBe(false);
    expect(isForecastExposureRow({ Total_Loss: 1 })).toBe(false);
    expect(isForecastExposureRow({})).toBe(false);
    expect(isForecastExposureRow(null)).toBe(false);
    expect(isForecastExposureRow(undefined)).toBe(false);
  });
});

describe('isExposedDanger: which bands count as "exposed"', () => {
  it('excludes only "Not exposed" and "Track Uncertainty", so a possible band still counts', () => {
    expect(isExposedDanger('Not exposed')).toBe(false);
    expect(isExposedDanger('Track Uncertainty')).toBe(false);
    for (const band of [
      'Possible Gale Winds',
      'Gale Winds',
      'Storm Winds',
      'Hurricane Winds',
      'Radius of Maximum Winds',
    ]) {
      expect(isExposedDanger(band)).toBe(true);
    }
  });
});

describe('buildForecastExposure', () => {
  const region = (name: string, population: number, extra: Row = {}): Row => ({
    Region: name,
    Exposed_Population: population,
    Exposed_Buildings: population / 2,
    ...extra,
  });
  const national = {
    Region: 'Country',
    Exposed_Population: 600,
    Exposed_Buildings: 300,
    Overall_Winds: 'Storm Winds',
  };
  const tables = (over: Record<string, unknown> = {}) => ({
    national: [national],
    regional: [region('Small', 100), region('Big', 500), region('Medium', 250)],
    byWindSpeed: [],
    byTrackDistance: [],
    ...over,
  });

  it('returns nothing when there are neither national nor regional exposure rows', () => {
    expect(buildForecastExposure(tables({ national: [], regional: [] }))).toBeNull();
    // loss rows are not exposure rows
    expect(
      buildForecastExposure(
        tables({
          national: [{ Exposed_Population: 1, Total_Loss: 9 }],
          regional: [{ Region: 'a', Exposed_Population: 1, Total_Loss: 9 }],
        })
      )
    ).toBeNull();
  });

  it('lists areas by people exposed, most first, and drops the blank-region row', () => {
    const result = buildForecastExposure(
      tables({
        regional: [
          region('Small', 100),
          region('', 9999),
          region('Big', 500),
          region('Medium', 250),
        ],
      })
    )!;
    expect(result.regions.map(r => r.name)).toEqual(['Big', 'Medium', 'Small']);
  });

  it('works with only regional rows (no national row), and only a national row (no regions)', () => {
    expect(buildForecastExposure(tables({ national: [] }))!.national).toBeNull();
    const nationalOnly = buildForecastExposure(tables({ regional: [] }))!;
    expect(nationalOnly.regions).toEqual([]);
    expect(nationalOnly.national?.exposed.population).toBe(600);
    expect(nationalOnly.national?.name).toBe('Country');
  });

  it('names the national row by Region, then Country, then "National"', () => {
    const name = (row: Row) => buildForecastExposure(tables({ national: [row] }))!.national!.name;
    expect(name({ Region: 'R', Country: 'C', Exposed_Population: 1 })).toBe('R');
    expect(name({ Country: 'C', Exposed_Population: 1 })).toBe('C');
    expect(name({ Exposed_Population: 1 })).toBe('National');
  });

  it('takes area ids from the regional layer by lower-cased name, the first id winning for a repeat', () => {
    const features = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          geometry: null,
          properties: { 'Region.Region': 'Big', 'Region.ID': 'ID-1' },
        },
        { type: 'Feature', geometry: null, properties: { Region: 'big', Region_ID: 'ID-2' } },
        { type: 'Feature', geometry: null, properties: { 'Region.Region': 'Small' } },
      ],
    } as unknown as GeoJSON.FeatureCollection;
    const result = buildForecastExposure(tables({ areaFeatures: features }))!;
    const code = (n: string) => result.regions.find(r => r.name === n)!.code;
    expect(code('Big')).toBe('ID-1');
    expect(code('Small')).toBeNull();
  });

  it('orders wind bands strongest first, with unknown names last', () => {
    const result = buildForecastExposure(
      tables({
        byWindSpeed: [
          { Danger: 'Gale Winds', WindSpeed: 70, Exposed_Population: 1 },
          { Danger: 'Mystery', Population: 7 },
          { Danger: 'Hurricane Winds', WindSpeed: 130, Population: 5 },
          { Danger: 'Storm Winds', WindSpeed: 100, Population: 3 },
          { Danger: '', Population: 99 }, // a blank name is dropped
        ],
      })
    )!;
    expect(result.byWindDanger.map(b => b.label)).toEqual([
      'Hurricane Winds',
      'Storm Winds',
      'Gale Winds',
      'Mystery',
    ]);
    expect(result.byWindDanger[0].value).toBe(130);
    expect(result.byWindDanger[0].totals.population).toBe(5);
  });

  it('names distance rows as the band between rings and puts the open-ended band last', () => {
    const result = buildForecastExposure(
      tables({
        byTrackDistance: [
          { Track_distance: 'Within 50km', km: 50, Population: 30 },
          { Track_distance: 'Within km', Population: 5 },
          { Track_distance: 'Within 25km', km: 25, Population: 10 },
          { Track_distance: 'Within 100km', km: 100, Population: 40 },
        ],
      })
    )!;
    expect(result.byTrackDistance.map(b => b.label)).toEqual([
      'Within 25km', // the first ring has no previous ring to start from
      '25–50 km from track',
      '50–100 km from track',
      'Beyond 200 km of track',
    ]);
    // the bands partition the population: 10 + 30 + 40 + 5
    expect(result.byTrackDistance.reduce((sum, b) => sum + b.totals.population, 0)).toBe(85);
  });

  it('normalises the open-ended distance label either way it is spelled', () => {
    expect(normaliseTrackDistance('Within km')).toBe('Beyond 200 km of track');
    expect(normaliseTrackDistance('  within   km  ')).toBe('Beyond 200 km of track');
    expect(normaliseTrackDistance('200+ km away from track')).toBe('200+ km away from track');
    expect(normaliseTrackDistance(' Within 25km ')).toBe('Within 25km');
  });

  it('uses the run’s own track, else the event’s linked track as a line, else none', () => {
    const run = { type: 'FeatureCollection', features: [] } as unknown as GeoJSON.FeatureCollection;
    const point = (x: number, y: number) =>
      ({
        type: 'Feature',
        properties: {},
        geometry: { type: 'Point', coordinates: [x, y] },
      }) as GeoJSON.Feature;
    const eventTrack = {
      type: 'FeatureCollection',
      features: [point(1, 2), point(3, 4)],
    } as unknown as GeoJSON.FeatureCollection;
    expect(buildForecastExposure(tables({ cycloneTrack: run }))!.layers.cycloneTrackSource).toBe(
      'run'
    );
    const fromEvent = buildForecastExposure(tables({ eventTrack }))!;
    expect(fromEvent.layers.cycloneTrackSource).toBe('event');
    expect(fromEvent.layers.cycloneTrack?.features[0].geometry.type).toBe('LineString');
    const none = buildForecastExposure(tables())!;
    expect(none.layers.cycloneTrackSource).toBeNull();
    expect(none.layers.cycloneTrack).toBeNull();
  });

  it('defaults the neighbouring countries to none', () => {
    expect(buildForecastExposure(tables())!.neighbouringCountries).toEqual([]);
    expect(
      buildForecastExposure(tables({ neighbouringCountries: ['Niue'] }))!.neighbouringCountries
    ).toEqual(['Niue']);
  });
});

describe('trackPointsToLine', () => {
  const point = (x: unknown, y: unknown) =>
    ({
      type: 'Feature',
      properties: {},
      geometry: { type: 'Point', coordinates: [x, y] },
    }) as unknown as GeoJSON.Feature;

  it('joins points in order into one line, skipping points without usable coordinates', () => {
    const line = trackPointsToLine({
      type: 'FeatureCollection',
      features: [point(1, 2), point(Number.NaN, 3), point(5, 6)],
    })!;
    expect((line.features[0].geometry as GeoJSON.LineString).coordinates).toEqual([
      [1, 2],
      [5, 6],
    ]);
  });

  it('is null for fewer than two usable points, and for nothing at all', () => {
    expect(trackPointsToLine({ type: 'FeatureCollection', features: [point(1, 2)] })).toBeNull();
    expect(
      trackPointsToLine({ type: 'FeatureCollection', features: [point(1, 2), point('x', 4)] })
    ).toBeNull();
    expect(trackPointsToLine(null)).toBeNull();
    expect(trackPointsToLine(undefined)).toBeNull();
  });

  it('returns a collection that already has line geometry unchanged', () => {
    const existing = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: {},
          geometry: {
            type: 'LineString',
            coordinates: [
              [0, 0],
              [1, 1],
            ],
          },
        },
      ],
    } as unknown as GeoJSON.FeatureCollection;
    expect(trackPointsToLine(existing)).toBe(existing);
  });
});

describe('findExposureArea', () => {
  const exposure = buildForecastExposure({
    national: [],
    regional: [{ Region: 'Pukapuka', Exposed_Population: 463 }],
    byWindSpeed: [],
    byTrackDistance: [],
  })!;
  const features = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        geometry: null,
        properties: { 'Region.ID': 'CK-12', 'Region.Region': 'Council A', Exposed_Population: 70 },
      },
      {
        type: 'Feature',
        geometry: null,
        properties: { Region: 'Loss only', Exposed_Population: 5, Total_Loss: 3 },
      },
    ],
  } as unknown as GeoJSON.FeatureCollection;

  it('finds a province by name, ignoring case and surrounding space', () => {
    expect(findExposureArea(exposure, features, '  pukapuka ')?.exposed.population).toBe(463);
  });

  it('finds a council by id or by name when no province matches', () => {
    expect(findExposureArea(exposure, features, 'ck-12')?.exposed.population).toBe(70);
    expect(findExposureArea(exposure, features, 'COUNCIL A')?.exposed.population).toBe(70);
  });

  it('finds nothing for an empty or unknown selection, and not a loss row', () => {
    expect(findExposureArea(exposure, features, '')).toBeNull();
    expect(findExposureArea(exposure, features, null)).toBeNull();
    expect(findExposureArea(exposure, features, 'Atlantis')).toBeNull();
    expect(findExposureArea(exposure, features, 'Loss only')).toBeNull();
    expect(findExposureArea(exposure, null, 'council a')).toBeNull();
  });
});
