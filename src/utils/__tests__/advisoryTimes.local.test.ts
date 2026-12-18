import { useDisplayPrefsStore } from '@/stores/displayPrefsStore';
import { formatDisplayStamp } from '@/utils/displayTime';
import { utcStamp } from '@/utils/forecastInsight';
import { formatCycloneTime } from '@/utils/cycloneCategory';
import { withDisplayLabels, type AdvisoryReleases } from '@/utils/advisoryReleases';

const ISSUED = '2026-12-05T00:00:00Z';

const releases = (): AdvisoryReleases =>
  ({
    origins: {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [167, -15] },
          properties: {
            runId: 'run-1',
            storm: 'Xavier',
            issuedAt: ISSUED,
            label: '5 Dec 00Z',
            positionLabel: '4 Dec 18Z',
            positionTime: '2026-12-04T18:00:00Z',
            windKt: 40,
            isLatest: true,
            status: null,
          },
        },
      ],
    },
    tracks: { type: 'FeatureCollection', features: [] },
  }) as unknown as AdvisoryReleases;

describe('advisory times follow the country page (TC08)', () => {
  afterEach(() => useDisplayPrefsStore.setState({ country: null, timeZoneMode: 'local' }));

  it('are UTC outside a country page, as before', () => {
    expect(utcStamp(ISSUED)).toBe('5 Dec 00:00 UTC');
    expect(formatCycloneTime(new Date(ISSUED))).toBe('5 Dec, 00:00 UTC');
    expect(withDisplayLabels(releases())!.origins.features[0].properties.label).toBe('5 Dec 00Z');
  });

  it("are the country's own time on its page, with the zone written", () => {
    useDisplayPrefsStore.getState().setCountry('VU');
    expect(formatDisplayStamp(ISSUED)).toBe('5 Dec 11:00 UTC+11');
    expect(utcStamp(ISSUED)).toBe('5 Dec 11:00 UTC+11');
    expect(formatCycloneTime(new Date(ISSUED))).toBe('5 Dec 11:00 UTC+11');
    const props = withDisplayLabels(releases())!.origins.features[0].properties;
    expect(props.label).toBe('5 Dec 11:00 UTC+11');
    expect(props.positionLabel).toBe('5 Dec 05:00 UTC+11');
  });

  it('cross the dateline to the right calendar day', () => {
    useDisplayPrefsStore.getState().setCountry('CK');
    expect(utcStamp(ISSUED)).toBe('4 Dec 14:00 UTC-10');
    useDisplayPrefsStore.getState().setCountry('WS');
    expect(utcStamp(ISSUED)).toBe('5 Dec 13:00 UTC+13');
  });

  it('go back to UTC when switched', () => {
    useDisplayPrefsStore.getState().setCountry('TO');
    useDisplayPrefsStore.getState().setTimeZoneMode('utc');
    expect(utcStamp(ISSUED)).toBe('5 Dec 00:00 UTC');
    expect(withDisplayLabels(releases())!.origins.features[0].properties.label).toBe('5 Dec 00Z');
  });

  it('keep the fallback wording for a missing time', () => {
    useDisplayPrefsStore.getState().setCountry('VU');
    expect(utcStamp(null)).toBe('an earlier advisory');
    expect(withDisplayLabels(null)).toBeNull();
  });
});
