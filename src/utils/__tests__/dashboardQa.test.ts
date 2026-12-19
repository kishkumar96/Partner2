/**
 * Fixes from the 2026-12-10 dashboard review (TC Lola forecast and assessment, Vanuatu). Shapes and
 * spellings as REF, PDIE and the shared API write them; figures are the review's own.
 */
import { buildForecastExposure, facilityName, parentAreaOf } from '../forecastExposure';
import {
  attachModelRunDetails,
  normalizePartnerEventRecords,
  tidyEventTitle,
} from '../partnerEvents';
import { extractPartnerImpactByAssetRows, withRequestTimeout } from '../realDataLoader';
import { formatKm } from '../formatters';
import { framePadding } from '../framePadding';
import { surfaceFromAssetClass, transformRoadData } from '@/hooks/useAssetTableData';

const province = (Region: string, Overall_Winds: string, extra: Record<string, unknown> = {}) => ({
  Region,
  Overall_Winds,
  Max_WindSpeed_kmph: '119',
  Exposed_Population: '1000',
  Exposed_Health_Facilties: '0',
  Exposed_Evacuation_Centres: '0',
  ...extra,
});

const council = (id: string, name: string, winds: string, kmph: number | null, people: number) => ({
  type: 'Feature' as const,
  geometry: null as unknown as GeoJSON.Geometry,
  properties: {
    'Region.ID': id,
    'Region.Region': name,
    Overall_Winds: winds,
    Max_WindSpeed_kmph: kmph,
    Exposed_Population: people,
  },
});

const lola = () =>
  buildForecastExposure({
    national: [],
    regional: [
      // REF's blank-region row: assets outside every province boundary
      province('', 'Gale Winds', {
        Exposed_Population: '0',
        Exposed_Health_Facilties: '2',
        Exposed_Evacuation_Centres: '1',
      }),
      province('Torba', 'Gale Winds', { Exposed_Population: '11386' }),
      province('Shefa', 'Possible Gale Winds', { Exposed_Population: '108833' }),
      province('Tafea', 'Track Uncertainty', {
        Exposed_Population: '0',
        Max_WindSpeed_kmph: '',
      }),
    ],
    byWindSpeed: [],
    byTrackDistance: [],
    areaFeatures: {
      type: 'FeatureCollection',
      features: [
        council('VU01054', 'Vanua Lava', 'Gale Winds', 63, 3312),
        council('VU01053', 'Gaua', 'Storm Winds', 89, 3538),
        council('VU01065', 'Merelava', 'Possible Hurricane Winds', 119, 642),
        council('VU05002', 'Port Vila', 'Possible Gale Winds', 63, 49595),
        council('VU05029', 'Vermali', 'Gale Winds', 63, 2522),
        council('VU06005', 'Aniwa', 'Track Uncertainty', null, 0),
      ],
    },
    facilities: {
      type: 'FeatureCollection',
      features: [
        { 'exposure.Details': 'Aligu, Gaua', Region: 'Gaua' },
        { 'exposure.Details': ', Port Vila', Region: 'Port Vila' },
        { 'exposure.Details': 'Vila Central Hospital, ', Region: '' },
      ].map(props => ({
        type: 'Feature' as const,
        geometry: null as unknown as GeoJSON.Geometry,
        properties: { 'exposure.Asset': 'Health Facility', Danger: 'Gale Winds', ...props },
      })),
    },
  })!;

describe('a province is labelled by the strongest wind reaching it', () => {
  it("uses the strongest of its area councils' bands, not REF's most-common band", () => {
    const byName = Object.fromEntries(lola().regions.map(area => [area.name, area]));
    // Torba: gale over most assets, storm on Gaua, possible hurricane on Merelava
    expect(byName.Torba.overallWinds).toBe('Possible Hurricane Winds');
    expect(byName.Torba.refOverallWinds).toBe('Gale Winds');
    // Shefa: Port Vila is "possible gale", but definite gale reaches Vermali
    expect(byName.Shefa.overallWinds).toBe('Gale Winds');
    expect(byName.Tafea.overallWinds).toBe('Track Uncertainty');
    expect(byName.Torba.windsBasis).toBe('strongest');
  });

  it("keeps REF's label where the sub-areas' parents are not known", () => {
    const exposure = buildForecastExposure({
      national: [],
      regional: [province("Va'a-o-Fonoti", 'Track Uncertainty')],
      byWindSpeed: [],
      byTrackDistance: [],
      areaFeatures: {
        type: 'FeatureCollection',
        features: [council('51752279B14441590630946', 'Lotofaga', 'Gale Winds', 63, 10)],
      },
    })!;
    expect(exposure.regions[0].overallWinds).toBe('Track Uncertainty');
    expect(exposure.regions[0].windsBasis).toBe('most-common');
  });

  it("reads a Vanuatu area council's province from its id", () => {
    expect(parentAreaOf('VU01053')).toBe('torba');
    expect(parentAreaOf('VU05002')).toBe('shefa');
    expect(parentAreaOf('4103.0')).toBeNull();
    expect(parentAreaOf(null)).toBeNull();
  });
});

describe('assets outside every province', () => {
  it('are kept as their own row, so the provinces add up to the national total', () => {
    const outside = lola().outsideAreas!;
    expect(outside.exposed.healthFacilities).toBe(2);
    expect(outside.exposed.evacuationCentres).toBe(1);
  });

  it('give no row when the blank-region row holds nothing', () => {
    const exposure = buildForecastExposure({
      national: [],
      regional: [
        province('', 'Gale Winds', { Exposed_Population: '0' }),
        province('Torba', 'Gale Winds'),
      ],
      byWindSpeed: [],
      byTrackDistance: [],
    })!;
    expect(exposure.outsideAreas).toBeNull();
  });
});

describe('facility names', () => {
  it('lose stray commas and the repeated area, and say when there is no name', () => {
    expect(facilityName('Aligu, Canal - Fanafo', 'Health Facility', 'Canal - Fanafo')).toBe(
      'Aligu'
    );
    expect(facilityName(', Port Vila', 'Health Facility', 'Port Vila')).toBe(
      'Unnamed health facility'
    );
    expect(facilityName('Vaemauri, ', 'Health Facility', '')).toBe('Vaemauri');
    expect(facilityName('Tovokon Atel, Meltou, North Ambrym', 'Evacuation Centre', '')).toBe(
      'Tovokon Atel, Meltou, North Ambrym'
    );
  });

  it('know their province, so picking a province lists its facilities', () => {
    const byName = Object.fromEntries(lola().facilities.map(f => [f.name, f]));
    expect(byName.Aligu.parentArea).toBe('Torba');
    expect(byName['Unnamed health facility'].parentArea).toBe('Shefa');
    expect(byName['Vila Central Hospital'].parentArea).toBeNull();
  });
});

describe('advisory issue time on the shared API', () => {
  it("is the run's time, not its track's upload time, for a one-run forecast", () => {
    const event = {
      id: 8,
      title: 'TC Lola – Rapid exposure forecast',
      event_datetime: '2023-10-23T03:00:00Z',
      event_type_name: 'Tropical Cyclone - REF',
      model_runs: [12],
    };
    const runs = new Map([
      ['12', { id: 12, model_run_time: '2023-10-23T03:00:00Z', tc_track: 69, risks: [121] }],
    ]);
    const tracks = [
      { id: 69, cyclone_name: 'Lola_20231023T030000Z_VU', issued_time: '2026-10-14T22:02:05Z' },
    ];
    const [record] = normalizePartnerEventRecords('VU', attachModelRunDetails(event, runs, tracks));
    expect(record.trackIssuedTime).toBe('2023-10-23T03:00:00Z');
  });
});

describe('event titles', () => {
  it('put right the two known slips and keep everything else', () => {
    expect(tidyEventTitle('Tropical Lola')).toBe('Tropical Cyclone Lola');
    expect(tidyEventTitle('Tropical Cyclpone Gita Samoa')).toBe('Tropical Cyclone Gita Samoa');
    expect(tidyEventTitle('Tropical Cyclone Xavier')).toBe('Tropical Cyclone Xavier');
    expect(tidyEventTitle('Tropical Storm Ana')).toBe('Tropical Storm Ana');
    expect(tidyEventTitle('Cyclone Meena')).toBe('Cyclone Meena');
  });
});

describe('economic damage by asset', () => {
  const risk = (...properties: Record<string, unknown>[]) => ({
    geometry: {
      type: 'FeatureCollection',
      features: properties.map(p => ({ type: 'Feature', properties: p, geometry: null })),
    },
  });

  it('adds up assets only, not the area totals of a regional map', () => {
    const rows = extractPartnerImpactByAssetRows([
      risk({ Input_Layer: 'Building', Loss: 100 }, { Input_Layer: 'Building', Loss: 50 }),
      risk({ Input_Layer: 'Road', Loss: 20 }),
      // the 2026 PDIE province map: its Wind_Loss used to be added as an "Unknown" asset
      risk({ Area: 'Malampa', ID: 'VUT.1_1', Loss_All_Sectors: 170, Wind_Loss: 120 }),
      // an older regional impacts map
      risk({ 'Region.ID': 'VU01', 'Region.Region': 'Torba', Total_Loss: 999 }),
    ]);
    expect(rows.map(row => [row.Asset, row.Total_Loss, row.Number_Damaged])).toEqual([
      ['Building', 150, 2],
      ['Road', 20, 1],
    ]);
  });
});

describe('roads', () => {
  it("read the surface from a PDIE asset class and say when a field isn't recorded", () => {
    expect(surfaceFromAssetClass('Infrastructure_Transport_Road_Sealed')).toBe('Sealed');
    expect(surfaceFromAssetClass('Infrastructure_Transport_Road_Unsealed')).toBe('Unsealed');
    expect(surfaceFromAssetClass('Building_Residential_Concrete_Low')).toBeNull();
    const [road] = transformRoadData({
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: { Asset_Class: 'Infrastructure_Transport_Road_Sealed', Loss: 73 },
          geometry: {
            type: 'LineString',
            coordinates: [
              [168.3, -17.7],
              [168.31, -17.71],
            ],
          },
        },
      ],
    });
    expect(road.surface).toBe('Sealed');
    expect(road.region).toBe('Not recorded');
    expect(road.name).toBe('');
  });

  it('lengths read the same way at every size', () => {
    expect(formatKm(1340.4)).toBe('1,340');
    expect(formatKm(580.26)).toBe('580');
    expect(formatKm(4.24)).toBe('4.2');
    expect(formatKm(0)).toBe('0');
    expect(formatKm(null)).toBe('—');
  });
});

describe('a request to the partner API gives up', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('after its time, or when the load it belongs to is cancelled', () => {
    const timed = withRequestTimeout(undefined, 1000);
    expect(timed.signal.aborted).toBe(false);
    jest.advanceTimersByTime(1000);
    expect(timed.signal.aborted).toBe(true);

    const outer = new AbortController();
    const linked = withRequestTimeout(outer.signal, 1000);
    outer.abort();
    expect(linked.signal.aborted).toBe(true);

    const cleared = withRequestTimeout(undefined, 1000);
    cleared.clear();
    jest.advanceTimersByTime(5000);
    expect(cleared.signal.aborted).toBe(false);
  });
});

describe('framing keeps data clear of the legend', () => {
  const rect = (left: number, top: number, width: number, height: number) =>
    ({ left, top, width, height, right: left + width, bottom: top + height }) as DOMRect;
  const element = (box: DOMRect) => ({ getBoundingClientRect: () => box }) as HTMLElement;
  const docWith = (...boxes: DOMRect[]) =>
    ({ querySelectorAll: () => boxes.map(element) }) as unknown as Document;

  it('clears the bottom by a short, wide legend', () => {
    const map = element(rect(0, 0, 1000, 600));
    // a collapsed forecast legend, 304 px wide and 120 high, 40 px above the bottom
    expect(framePadding(map, 80, docWith(rect(8, 440, 304, 120)))).toEqual({
      top: 80,
      right: 80,
      bottom: 176,
      left: 80,
    });
  });

  it('clears the left by a tall, narrow legend', () => {
    const map = element(rect(0, 0, 1200, 800));
    expect(framePadding(map, 80, docWith(rect(8, 100, 200, 660)))).toEqual({
      top: 80,
      right: 80,
      bottom: 80,
      left: 224,
    });
  });

  it('pads evenly with no legend, or on a map too small to spare the room', () => {
    const even = { top: 80, right: 80, bottom: 80, left: 80 };
    expect(framePadding(element(rect(0, 0, 1200, 800)), 80, docWith())).toEqual(even);
    expect(framePadding(element(rect(0, 0, 400, 400)), 80, docWith(rect(8, 60, 340, 300)))).toEqual(
      even
    );
  });
});
