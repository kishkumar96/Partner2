/**
 * The hook that turns an exposure table and an advisory time into operational priorities (TD-002, P0).
 */
import { renderHook } from '@testing-library/react';
import { toArea, type ForecastExposure } from '../forecastExposure';
import { useResponsePriority } from '../useResponsePriority';

const HOUR = 3_600_000;
const ISSUED = '2026-11-18T18:00:00Z';

const exposure = (regions: Array<[string, string, number]>): ForecastExposure =>
  ({
    national: null,
    regions: regions.map(([name, winds, people]) =>
      toArea({ Region: name, Overall_Winds: winds, Exposed_Population: people }, name)
    ),
    byWindDanger: [],
    byTrackDistance: [],
    facilities: [],
    layers: {},
    neighbouringCountries: [],
  }) as unknown as ForecastExposure;

const feature = (props: Record<string, unknown>) =>
  ({ type: 'Feature', geometry: null, properties: props }) as unknown as GeoJSON.Feature;

describe('useResponsePriority', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    window.localStorage.clear();
  });
  afterEach(() => jest.useRealTimers());

  const at = (hoursAfterIssue: number) =>
    jest.setSystemTime(Date.parse(ISSUED) + hoursAfterIssue * HOUR);

  it('is nothing without an exposure table', () => {
    at(1);
    const { result } = renderHook(() => useResponsePriority(null, null, ISSUED, 'CK'));
    expect(result.current).toBeNull();
  });

  it('classifies each province and counts them: Red, Amber, Green', () => {
    at(1);
    const table = exposure([
      ['Big', 'Hurricane Winds', 5000],
      ['Mid', 'Gale Winds', 40],
      ['Quiet', 'Not exposed', 0],
    ]);
    const { result } = renderHook(() => useResponsePriority(table, null, ISSUED, 'CK'));
    expect(result.current!.results.map(r => [r.name, r.level])).toEqual([
      ['Big', 'red'],
      ['Mid', 'amber'],
      ['Quiet', 'green'],
    ]);
    expect(result.current!.counts).toEqual({ red: 1, amber: 1, green: 1, grey: 0 });
    expect(result.current!.features).toBeNull(); // no finer area features
  });

  it('reports the advisory age in hours, and shows Grey once it is past the limit', () => {
    const table = exposure([['Big', 'Hurricane Winds', 5000]]);
    at(23.5);
    expect(
      renderHook(() => useResponsePriority(table, null, ISSUED, 'CK')).result.current!.results[0]
        .level
    ).toBe('red');
    at(24.5);
    const old = renderHook(() => useResponsePriority(table, null, ISSUED, 'CK')).result.current!;
    expect(old.ageHours).toBeCloseTo(24.5, 3);
    expect(old.results[0].level).toBe('grey');
    expect(old.results[0].underlyingLevel).toBe('red');
    expect(old.counts).toEqual({ red: 0, amber: 0, green: 0, grey: 1 });
  });

  it('has no age, and shows everything Grey, when the advisory time is missing or unreadable', () => {
    at(1);
    const table = exposure([['Big', 'Hurricane Winds', 5000]]);
    for (const bad of [null, undefined, '', 'garbage']) {
      const { result } = renderHook(() => useResponsePriority(table, null, bad, 'CK'));
      expect(result.current!.ageHours).toBeNull();
      expect(result.current!.results[0].level).toBe('grey');
    }
  });

  describe('finer area features', () => {
    const table = exposure([['Province', 'Gale Winds', 100]]);
    const councils = {
      type: 'FeatureCollection',
      features: [
        feature({
          'Region.Region': ' Council A ',
          Exposed_Population: 2000,
          Overall_Winds: 'Hurricane Winds',
          keep: 'me',
        }),
        feature({ Region: 'Council B', Exposed_Population: 3, Overall_Winds: 'Gale Winds' }),
        feature({ Region: 'Loss row', Exposed_Population: 9, Total_Loss: 1 }), // not an exposure row
        feature({ Exposed_Population: 9 }), // no name
      ],
    } as unknown as GeoJSON.FeatureCollection;

    it('uses them when there are more of them than provinces, and writes each one’s priority and reasons onto it', () => {
      at(1);
      const { result } = renderHook(() => useResponsePriority(table, councils, ISSUED, 'CK'));
      const out = result.current!;
      expect(out.results.map(r => [r.name, r.level])).toEqual([
        ['Council A', 'red'],
        ['Council B', 'amber'],
      ]);
      const first = out.features!.features[0].properties!;
      expect(first.priority).toBe('red');
      expect(first.priority_reasons).toContain('Hurricane winds with many people exposed');
      expect(first.keep).toBe('me'); // the feature's own properties are kept
    });

    it('stays with the provinces when the features are not finer than them', () => {
      at(1);
      const single = {
        type: 'FeatureCollection',
        features: [councils.features[0]],
      } as unknown as GeoJSON.FeatureCollection;
      const { result } = renderHook(() => useResponsePriority(table, single, ISSUED, 'CK'));
      expect(result.current!.results.map(r => r.name)).toEqual(['Province']);
      expect(result.current!.features).toBeNull();
    });
  });

  /**
   * KNOWN DEFECT, pinned so a fix is deliberate (see WORKING.md, TD-015). The age is read once, when the inputs
   * change, and nothing makes it tick. A dashboard left open on an operations screen therefore keeps showing
   * Red/Amber/Green past the 24 h limit, and only goes Grey when something else makes the figures recompute.
   * Wanted: the same advisory shows Grey as soon as the clock passes the limit, with no user action.
   */
  it('TD-015: priorities do not go Grey as time passes on an open page', () => {
    const table = exposure([['Big', 'Hurricane Winds', 5000]]);
    at(20);
    const { result, rerender } = renderHook(() => useResponsePriority(table, null, ISSUED, 'CK'));
    expect(result.current!.results[0].level).toBe('red');
    expect(result.current!.ageHours).toBeCloseTo(20, 3);

    at(30); // six hours past the 24 h limit, on the same page
    rerender();
    expect(result.current!.ageHours).toBeCloseTo(20, 3); // wanted: 30
    expect(result.current!.results[0].level).toBe('red'); // wanted: 'grey'
  });
});
