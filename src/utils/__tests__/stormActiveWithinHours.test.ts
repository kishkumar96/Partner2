/** TC12: the "No active cyclone" cut-off, per country from config, 48 h until a country sets one */
jest.mock('@/config/registry', () => {
  const actual = jest.requireActual('@/config/registry');
  return {
    ...actual,
    getCountryByCode: (code: string | null | undefined) => {
      const country = actual.getCountryByCode(code);
      return country && country.code === 'TO'
        ? { ...country, stormActiveWithinHours: 72 }
        : country;
    },
  };
});

import { newestAdvisoryState } from '../advisoryWording';
import { landingEventStatus } from '../landingEventStatus';
import { STORM_ACTIVE_WITHIN_HOURS, stormActiveWithinHours } from '../forecastRuns';
import { useDisplayPrefsStore } from '@/stores/displayPrefsStore';

afterEach(() => useDisplayPrefsStore.getState().setCountry(null));

describe('stormActiveWithinHours', () => {
  it('is 48 h for a country that sets none, and outside a country page', () => {
    expect(stormActiveWithinHours('CK')).toBe(STORM_ACTIVE_WITHIN_HOURS);
    expect(stormActiveWithinHours(null)).toBe(48);
  });

  it('uses the country’s own value', () => {
    expect(stormActiveWithinHours('TO')).toBe(72);
  });

  it('follows the country page being shown', () => {
    useDisplayPrefsStore.getState().setCountry('TO');
    expect(newestAdvisoryState(60)).toBe('overdue');
    useDisplayPrefsStore.getState().setCountry('CK');
    expect(newestAdvisoryState(60)).toBe('quiet');
  });

  it('gives each landing card its own country’s limit', () => {
    const now = Date.parse('2026-12-23T00:00:00Z');
    const event = { date: '2026-12-20', isForecast: true, trackIssuedTime: '2026-12-20T12:00:00Z' };
    expect(landingEventStatus(event, now, 'TO').state).toBe('overdue');
    expect(landingEventStatus(event, now, 'CK').state).toBe('quiet');
  });
});
