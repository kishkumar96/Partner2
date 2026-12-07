import type { EventRecord } from '@/data/eventRecords';
import {
  WIND_DANGER_ORDER,
  buildForecastExposure,
  type ForecastExposure,
} from '../forecastExposure';

/** Test data shaped like REF's own tables, run through the real parser. */
export interface RegionSpec {
  name: string;
  /** REF's band name for the area: "Gale Winds", "Possible Gale Winds", ... or '' for not exposed */
  winds: string;
  people: number;
  buildings?: number;
  health?: number;
  schools?: number;
  evac?: number;
  /** The area's strongest forecast wind in km/h (REF's Max_WindSpeed_kmph) */
  maxWindKmph?: number;
}

const rank = (label: string) => (WIND_DANGER_ORDER as readonly string[]).indexOf(label);

/** REF's measure columns ("Facilties" is REF's own spelling), each present in every real regional-summary row */
const STEMS = [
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
];

/**
 * Every column a real REF row has, set to 0, for the fixture's own values to override. Real tables carry all of
 * them (an audit of 22 tables found identical column sets and no blank measure), so a fixture that leaves them
 * out would describe data REF never produces: a missing column now means "unavailable", not zero.
 */
const completeRow = (): Record<string, number> => {
  const row: Record<string, number> = {
    Population_in_Floodplains: 0,
    Population_in_Track_Uncertainty: 0,
  };
  for (const stem of STEMS) {
    row[`Exposed_${stem}`] = 0;
    row[`${stem}_in_Floodplains`] = 0;
    row[`${stem}_in_Track_Uncertainty`] = 0;
    row[`Total_${stem}`] = 0;
  }
  return row;
};

/** Delete columns from a row, to make data genuinely missing on purpose */
const without = <T extends Record<string, unknown>>(row: T, omit: readonly string[]): T => {
  const copy = { ...row };
  for (const column of omit) delete copy[column];
  return copy;
};

export function exposureFixture(options: {
  country?: string;
  totalPopulation?: number;
  regions: RegionSpec[];
  trackUncertaintyPeople?: number;
  /** Columns to leave out of every regional row (genuinely missing data), e.g. 'Exposed_Health_Facilties' */
  omitRegionalColumns?: string[];
  /** Columns to leave out of the national row */
  omitNationalColumns?: string[];
}): ForecastExposure {
  const {
    country = 'Cook Islands',
    totalPopulation = 15279,
    regions,
    trackUncertaintyPeople = 0,
    omitRegionalColumns = [],
    omitNationalColumns = [],
  } = options;
  const sum = (pick: (r: RegionSpec) => number) => regions.reduce((total, r) => total + pick(r), 0);
  const strongest = regions
    .map(r => r.winds)
    .filter(Boolean)
    .sort((a, b) => rank(b) - rank(a))[0];

  const regionalRow = (r: RegionSpec) =>
    without(
      {
        ...completeRow(),
        Country: country,
        Region: r.name,
        Overall_Winds: r.winds,
        ...(r.maxWindKmph != null ? { Max_WindSpeed_kmph: r.maxWindKmph } : {}),
        Exposed_Population: r.people,
        Exposed_Buildings: r.buildings ?? Math.round(r.people / 3),
        Exposed_Health_Facilties: r.health ?? 0,
        Exposed_Schools: r.schools ?? 0,
        Exposed_Evacuation_Centres: r.evac ?? 0,
        Total_Population: Math.max(r.people, 1000),
        Total_Buildings: 5000,
      },
      omitRegionalColumns
    );
  const national = without(
    {
      ...completeRow(),
      Country: country,
      Region: country,
      Overall_Winds: strongest ?? '',
      Exposed_Population: sum(r => r.people),
      Exposed_Buildings: sum(r => r.buildings ?? Math.round(r.people / 3)),
      Exposed_Health_Facilties: sum(r => r.health ?? 0),
      Exposed_Schools: sum(r => r.schools ?? 0),
      Exposed_Evacuation_Centres: sum(r => r.evac ?? 0),
      Total_Population: totalPopulation,
      Total_Buildings: 18546,
      Population_in_Track_Uncertainty: trackUncertaintyPeople,
    },
    omitNationalColumns
  );

  const byBand = new Map<string, number>();
  for (const r of regions)
    if (r.winds && r.people > 0) byBand.set(r.winds, (byBand.get(r.winds) ?? 0) + r.people);

  return buildForecastExposure({
    national: [national],
    regional: regions.map(regionalRow),
    byWindSpeed: [...byBand].map(([Danger, Population]) => ({ Danger, WindSpeed: 34, Population })),
    byTrackDistance: [],
  }) as ForecastExposure;
}

/** The Cook Islands, 17 Oct 12:00: gale in Mauke and Mitiaro, only possible in Aitutaki and Atiu */
export const WATI_17_OCT = () =>
  exposureFixture({
    regions: [
      {
        name: 'Aitutaki',
        winds: 'Possible Gale Winds',
        people: 1608,
        health: 3,
        schools: 4,
        evac: 0,
      },
      { name: 'Atiu', winds: 'Possible Gale Winds', people: 461, schools: 2, evac: 10 },
      { name: 'Mauke', winds: 'Gale Winds', people: 372, health: 0, schools: 1, evac: 7 },
      { name: 'Mitiaro', winds: 'Gale Winds', people: 181, schools: 1 },
      { name: 'Mangaia', winds: '', people: 0 },
      { name: 'Rarotonga', winds: '', people: 0 },
    ],
  });

/** 19 Oct 12:00: the storm has moved away and nothing is exposed */
export const WATI_19_OCT = () =>
  exposureFixture({
    regions: [
      { name: 'Aitutaki', winds: '', people: 0 },
      { name: 'Rarotonga', winds: '', people: 0 },
    ],
  });

export function recordFixture(
  fields: Partial<EventRecord> & { id: string; trackIssuedTime: string }
): EventRecord {
  return {
    name: 'Tropical Cyclone Wati',
    cycloneName: fields.trackIssuedTime.slice(0, 13).replace(/\D/g, '').slice(0, 10) + '_Wati',
    countryCode: 'CK',
    isForecast: true,
    modelRunStatus: 'complete',
    date: fields.trackIssuedTime.slice(0, 10),
    ...fields,
  } as EventRecord;
}
