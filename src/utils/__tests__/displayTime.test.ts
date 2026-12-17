import { useDisplayPrefsStore } from '@/stores/displayPrefsStore';
import { formatDisplayDateTime } from '@/utils/displayTime';
import { COUNTRY_TIME_ZONES } from '@/utils/trackTimeLabels';

describe('display time (TC08)', () => {
  afterEach(() => useDisplayPrefsStore.setState({ country: null, timeZoneMode: 'local' }));

  it('is UTC outside a country page', () => {
    expect(formatDisplayDateTime('2026-10-17T18:00:00Z')).toBe('2026-10-17 18:00 UTC');
  });

  it("is the country's own time by default on its page, with the zone written", () => {
    useDisplayPrefsStore.getState().setCountry('VU');
    expect(formatDisplayDateTime('2026-10-17T18:00:00Z')).toBe('2026-10-18 05:00 UTC+11');
    useDisplayPrefsStore.getState().setCountry('CK');
    expect(formatDisplayDateTime('2026-10-17T18:00:00Z')).toBe('2026-10-17 08:00 UTC-10');
  });

  it('switches to UTC, and back to local for a new country', () => {
    useDisplayPrefsStore.getState().setCountry('TO');
    useDisplayPrefsStore.getState().setTimeZoneMode('utc');
    expect(formatDisplayDateTime('2026-10-17T18:00:00Z')).toBe('2026-10-17 18:00 UTC');
    useDisplayPrefsStore.getState().setCountry('WS');
    expect(useDisplayPrefsStore.getState().timeZoneMode).toBe('local');
  });

  it('is empty for a missing or invalid time', () => {
    useDisplayPrefsStore.getState().setCountry('VU');
    expect(formatDisplayDateTime(null)).toBe('');
    expect(formatDisplayDateTime('not a time')).toBe('');
  });

  it('takes each zone from config', () => {
    expect(COUNTRY_TIME_ZONES).toEqual({
      VU: 'Pacific/Efate',
      WS: 'Pacific/Apia',
      TO: 'Pacific/Tongatapu',
      CK: 'Pacific/Rarotonga',
    });
  });
});
