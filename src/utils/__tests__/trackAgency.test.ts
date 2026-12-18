import { agencyDisplayName, withTrackAgencies } from '../partnerEvents';
import { distinctAgencies, listForecastRuns } from '../forecastRuns';
import { forecastCsvRows } from '../forecastBriefing';
import type { EventRecord } from '@/data/eventRecords';

/** TC03: every forecast says whose track it ran on */
describe('track agency', () => {
  it('names the agencies the pipeline records, and keeps any other as written', () => {
    expect(agencyDisplayName('RSMC')).toBe('RSMC Nadi');
    expect(agencyDisplayName(' vmgd ')).toBe(
      'VMGD (Vanuatu Meteorology and Geo-hazards Department)'
    );
    expect(agencyDisplayName('Tonga Met')).toBe('Tonga Met');
    expect(agencyDisplayName('')).toBeUndefined();
    expect(agencyDisplayName(null)).toBeUndefined();
  });

  it('takes each record’s agency from its track row by id', () => {
    const records = [
      { id: 'a', backendCycloneTrackId: '1' },
      { id: 'b', backendCycloneTrackId: '2' },
      { id: 'c' },
      { id: 'd', backendCycloneTrackId: '1', trackAgency: 'Kept' },
    ];
    const out = withTrackAgencies(records, [
      { id: 1, issued_agency: 'RSMC' },
      { id: 2, issued_agency: 'VMGD' },
    ]);
    expect(out.map(r => r.trackAgency)).toEqual([
      'RSMC Nadi',
      'VMGD (Vanuatu Meteorology and Geo-hazards Department)',
      undefined,
      'Kept',
    ]);
    expect(withTrackAgencies(records, [])).toBe(records);
  });

  it('labels runs per agency only when one storm has several', () => {
    const record = (id: string, time: string, agency?: string) =>
      ({
        id,
        name: 'TC Wati',
        cycloneName: 'Wati',
        countryCode: 'VU',
        isForecast: true,
        date: time.slice(0, 10),
        trackIssuedTime: time,
        trackAgency: agency,
      }) as unknown as EventRecord;
    const one = listForecastRuns(
      [
        record('1', '2026-12-05T00:00:00Z', 'RSMC Nadi'),
        record('2', '2026-12-05T06:00:00Z', 'RSMC Nadi'),
      ],
      'VU'
    );
    expect(one[0].agency).toBe('RSMC Nadi');
    expect(distinctAgencies(one)).toEqual([]);
    const two = listForecastRuns(
      [
        record('1', '2026-12-05T00:00:00Z', 'RSMC Nadi'),
        record('2', '2026-12-05T00:00:00Z', 'VMGD'),
      ],
      'VU'
    );
    expect(distinctAgencies(two)).toEqual(['RSMC Nadi', 'VMGD']);
  });

  it('writes the agency into the forecast CSV header', () => {
    const exposure = { national: null, regions: [] } as never;
    const rows = forecastCsvRows(exposure, { trackAgency: 'RSMC Nadi' });
    expect(rows).toContainEqual(['forecast_track_issued_by', 'RSMC Nadi']);
    expect(forecastCsvRows(exposure, {})).toContainEqual([
      'forecast_track_issued_by',
      'not recorded',
    ]);
  });
});
