/**
 * TC03: which agency's track a storm opens on, and the other agency's track drawn beside it. No country's met
 * service is connected yet, so most storms have only the regional centre's tracks.
 */
import type { EventRecord } from '@/data/eventRecords';
import { defaultForecastRecord } from '../forecastRuns';
import { isNationalAgency, trackSourcePolicy, type TrackSourcePolicy } from '../trackSource';
import {
  otherAgencyTracks,
  type AdvisoryReleases,
  type AdvisoryTrackProperties,
} from '../advisoryReleases';

const t = (hhmm: string) => `2026-11-18T${hhmm}:00Z`;
const rec = (id: string, issued: string, agency: string, over: Partial<EventRecord> = {}) =>
  ({
    id,
    name: 'Xavier',
    cycloneName: 'TC Xavier',
    date: '2026-11-18',
    isForecast: true,
    countryCode: 'VU',
    trackIssuedTime: t(issued),
    trackAgency: agency,
    ...over,
  }) as EventRecord;

const policy = (def: 'newest' | 'national'): TrackSourcePolicy => ({
  default: def,
  nationalAgencies: ['vmgd'],
});

describe('trackSourcePolicy', () => {
  it('is "newest" with no national agency for a country that sets nothing', () => {
    expect(trackSourcePolicy('CK')).toEqual({ default: 'newest', nationalAgencies: [] });
    expect(isNationalAgency('RSMC Nadi', trackSourcePolicy('CK'))).toBe(false);
  });

  it('matches the country’s agency ignoring case and spaces', () => {
    expect(isNationalAgency(' VMGD ', policy('newest'))).toBe(true);
    expect(isNationalAgency('RSMC Nadi', policy('newest'))).toBe(false);
    expect(isNationalAgency(undefined, policy('newest'))).toBe(false);
  });
});

describe('defaultForecastRecord with two agencies', () => {
  const rsmcOnly = [rec('r06', '06:00', 'RSMC Nadi'), rec('r12', '12:00', 'RSMC Nadi')];

  it('opens the regional centre’s newest track when the country has none', () => {
    expect(defaultForecastRecord(rsmcOnly, policy('newest'))?.id).toBe('r12');
    expect(defaultForecastRecord(rsmcOnly, policy('national'))?.id).toBe('r12');
  });

  it('"newest": the most recent advisory, whoever issued it', () => {
    const records = [rec('n06', '06:00', 'VMGD'), ...rsmcOnly];
    expect(defaultForecastRecord(records, policy('newest'))?.id).toBe('r12');
  });

  it('"newest": the country’s track on the same issue time', () => {
    const records = [...rsmcOnly, rec('n12', '12:00', 'VMGD')];
    expect(defaultForecastRecord(records, policy('newest'))?.id).toBe('n12');
  });

  it('"national": the country’s newest track even when the regional one is newer', () => {
    const records = [rec('n06', '06:00', 'VMGD'), ...rsmcOnly];
    expect(defaultForecastRecord(records, policy('national'))?.id).toBe('n06');
  });

  it('"national": never a country track that failed, nor another storm’s', () => {
    const records = [
      rec('n06', '06:00', 'VMGD', { modelRunStatus: 'failed' }),
      rec('other', '09:00', 'VMGD', { cycloneName: 'TC Yani', name: 'Yani' }),
      ...rsmcOnly,
    ];
    expect(defaultForecastRecord(records, policy('national'))?.id).toBe('r12');
  });
});

describe('otherAgencyTracks', () => {
  const track = (runId: string, issued: string, agency: string | null, storm = 'Xavier') => ({
    type: 'Feature' as const,
    geometry: {
      type: 'LineString' as const,
      coordinates: [
        [168, -16],
        [169, -17],
      ],
    },
    properties: {
      runId,
      storm,
      issuedAt: t(issued),
      label: issued,
      positionLabel: null,
      positionTime: null,
      windKt: null,
      isLatest: false,
      status: 'complete',
      agency,
    } as AdvisoryTrackProperties,
  });
  const releases = (tracks: ReturnType<typeof track>[]): AdvisoryReleases => ({
    origins: {
      type: 'FeatureCollection',
      features: tracks.map(f => ({
        ...f,
        geometry: { type: 'Point' as const, coordinates: [168, -16] },
      })),
    },
    tracks: { type: 'FeatureCollection', features: tracks },
  });
  const all = releases([
    track('r06', '06:00', 'RSMC Nadi'),
    track('r12', '12:00', 'RSMC Nadi'),
    track('n06', '06:00', 'VMGD'),
    track('n18', '18:00', 'VMGD'),
    track('y12', '12:00', 'VMGD', 'Yani'),
  ]);
  const runIds = (c: ReturnType<typeof otherAgencyTracks>) =>
    c?.features.map(f => f.properties.runId) ?? null;

  it('on the newest advisory of its agency, shows the other agency’s newest, even a newer one', () => {
    expect(runIds(otherAgencyTracks(all, 'r12'))).toEqual(['n18']);
    expect(runIds(otherAgencyTracks(all, 'n18'))).toEqual(['r12']);
  });

  it('on an earlier advisory, shows only the other agency’s tracks issued by then', () => {
    expect(runIds(otherAgencyTracks(all, 'r06'))).toEqual(['n06']);
    expect(runIds(otherAgencyTracks(all, 'n06'))).toEqual(['r06']);
  });

  it('shows nothing with one agency, or when the advisory’s agency is not recorded', () => {
    expect(
      otherAgencyTracks(
        releases([track('a', '06:00', 'RSMC Nadi'), track('b', '12:00', 'RSMC Nadi')]),
        'b'
      )
    ).toBeNull();
    expect(
      otherAgencyTracks(releases([track('a', '06:00', null), track('b', '12:00', 'VMGD')]), 'a')
    ).toBeNull();
  });
});
