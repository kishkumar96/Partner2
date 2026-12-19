import {
  FORECAST_BUNDLE_REUSE_MS,
  HISTORICAL_BUNDLE_REUSE_MS,
  MAX_KEPT_BUNDLES,
  isCompleteBundle,
  isLiveForecastBundle,
} from '../realDataLoader';

const bundle = (over: Record<string, unknown> = {}, risk: Record<string, unknown> = {}) =>
  ({
    countryId: 7,
    forecastPoints: null,
    forecastTrackUrl: null,
    riskData: {
      forecastNational: [],
      forecastByWindSpeed: [],
      forecastWindSwaths: null,
      ...risk,
    },
    ...over,
  }) as never;

describe('which country bundles are reused', () => {
  it('reuses a live forecast for seconds and a past event for minutes', () => {
    expect(FORECAST_BUNDLE_REUSE_MS).toBe(15_000);
    expect(HISTORICAL_BUNDLE_REUSE_MS).toBe(600_000);
    expect(MAX_KEPT_BUNDLES).toBeLessThanOrEqual(3);
  });

  it('knows a forecast by the event, not by forecast-looking fields on a past event', () => {
    expect(isLiveForecastBundle(bundle({ activeEventIsForecast: true }))).toBe(true);
    expect(isLiveForecastBundle(bundle({ activeEventIsForecast: false }))).toBe(false);
    // a past event's bundle can carry track points and a track URL
    expect(
      isLiveForecastBundle(
        bundle({
          activeEventIsForecast: false,
          forecastPoints: [{}],
          forecastTrackUrl: 'https://x/t.csv',
        })
      )
    ).toBe(false);
  });

  it('does not treat the failure or empty fallback as a bundle worth keeping', () => {
    expect(isCompleteBundle(bundle())).toBe(true);
    expect(isCompleteBundle(bundle({ countryId: null }))).toBe(false);
    expect(isCompleteBundle(bundle({}, { noResultsForCountry: true }))).toBe(false);
  });
});
