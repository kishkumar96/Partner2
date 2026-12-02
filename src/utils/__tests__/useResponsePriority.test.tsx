/**
 * The hook that turns an exposure table and an advisory time into operational priorities (TD-002, P0).
 */
import { act, renderHook } from '@testing-library/react';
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

  describe('live freshness (TD-015): priorities move on by themselves as the clock passes the limit', () => {
    const MINUTE = 60_000;
    const table = exposure([['Big', 'Hurricane Winds', 5000]]);
    // time passes (fake timers move Date.now() too) and the shared clock ticks, as a minute of an open tab would
    const pass = (ms: number) =>
      act(() => {
        jest.advanceTimersByTime(ms);
      });

    it('is Red at 23.9 h and Grey a few minutes after 24 h, with no reload and no new props', () => {
      at(23.9);
      const { result } = renderHook(() => useResponsePriority(table, null, ISSUED, 'CK'));
      expect(result.current!.results[0].level).toBe('red');
      expect(result.current!.ageHours).toBeCloseTo(23.9, 3);

      pass(5 * MINUTE); // 23.983 h: still within the limit
      expect(result.current!.results[0].level).toBe('red');
      pass(5 * MINUTE); // 24.067 h: past it
      expect(result.current!.ageHours).toBeCloseTo(24.0667, 3);
      expect(result.current!.results[0].level).toBe('grey');
      expect(result.current!.results[0].underlyingLevel).toBe('red'); // the rules' reading is kept
      expect(result.current!.counts).toEqual({ red: 0, amber: 0, green: 0, grey: 1 });
    });

    it('treats exactly 24 h as still fresh and the next minute as stale (the limit is strict)', () => {
      at(24 - 1 / 60); // one minute short
      const { result } = renderHook(() => useResponsePriority(table, null, ISSUED, 'CK'));
      pass(MINUTE); // exactly 24 h
      expect(result.current!.ageHours).toBeCloseTo(24, 6);
      expect(result.current!.results[0].level).toBe('red');
      pass(MINUTE);
      expect(result.current!.results[0].level).toBe('grey');
    });

    it('does not rebuild the results or the map GeoJSON on a tick that changes nothing', () => {
      at(2);
      const councils = {
        type: 'FeatureCollection',
        features: [
          feature({ Region: 'A', Exposed_Population: 2000, Overall_Winds: 'Hurricane Winds' }),
          feature({ Region: 'B', Exposed_Population: 3, Overall_Winds: 'Gale Winds' }),
        ],
      } as unknown as GeoJSON.FeatureCollection;
      const one = exposure([['P', 'Gale Winds', 1]]);
      const { result } = renderHook(() => useResponsePriority(one, councils, ISSUED, 'CK'));
      const { results, features } = result.current!;
      pass(10 * MINUTE);
      expect(result.current!.ageHours).toBeCloseTo(2 + 10 / 60, 3); // the age moved on...
      expect(result.current!.results).toBe(results); // ...but nothing the map draws was rebuilt
      expect(result.current!.features).toBe(features);
    });

    it('rebuilds them exactly once, when the priorities actually turn Grey', () => {
      at(23.95);
      const { result } = renderHook(() => useResponsePriority(table, null, ISSUED, 'CK'));
      const before = result.current!.results;
      pass(MINUTE);
      expect(result.current!.results).toBe(before);
      pass(10 * MINUTE);
      const after = result.current!.results;
      expect(after).not.toBe(before);
      pass(10 * MINUTE);
      expect(result.current!.results).toBe(after);
    });

    it('catches up in one step when the tab was away, because it reads the real time, not a count of ticks', () => {
      at(10);
      const { result } = renderHook(() => useResponsePriority(table, null, ISSUED, 'CK'));
      expect(result.current!.results[0].level).toBe('red');
      act(() => {
        jest.setSystemTime(Date.parse(ISSUED) + 30 * HOUR); // a laptop lid closed for 20 h
        document.dispatchEvent(new Event('visibilitychange'));
      });
      expect(result.current!.ageHours).toBeCloseTo(30, 3);
      expect(result.current!.results[0].level).toBe('grey');
    });

    it('evaluates at a given moment for exports, whatever the screen last showed', () => {
      at(10);
      const { result } = renderHook(() => useResponsePriority(table, null, ISSUED, 'CK'));
      const fresh = result.current!.evaluateAt(Date.parse(ISSUED) + 23 * HOUR);
      const stale = result.current!.evaluateAt(Date.parse(ISSUED) + 25 * HOUR);
      expect(fresh.results[0].level).toBe('red');
      expect(stale.results[0].level).toBe('grey');
      expect(stale.ageHours).toBeCloseTo(25, 6);
      expect(stale.counts.grey).toBe(1);
      expect(result.current!.results[0].level).toBe('red'); // the screen itself has not ticked
    });
  });
});
