import { useCallback, useMemo } from 'react';
import { useNow } from './useNow';
import { advisoryAge } from './forecastBriefing';
import { isForecastExposureRow, toArea, type ForecastExposure } from './forecastExposure';
import {
  countByLevel,
  isAdvisoryStale,
  prioritise,
  type PriorityLevel,
  type PriorityResult,
} from './responsePriority';
import { usePriorityThresholds } from './usePriorityThresholds';

export interface ResponsePriority {
  results: PriorityResult[];
  counts: Record<PriorityLevel, number>;
  thresholds: ReturnType<typeof usePriorityThresholds>['thresholds'];
  isCustom: boolean;
  update: ReturnType<typeof usePriorityThresholds>['update'];
  reset: ReturnType<typeof usePriorityThresholds>['reset'];
  /** Hours since the advisory was issued, as of the shared clock; null when unknown */
  ageHours: number | null;
  /** The areas as GeoJSON with their priority, for the map outline */
  features: GeoJSON.FeatureCollection | null;
  /**
   * The same priorities as they stand at a given moment. Exports call this with the time of the export, so
   * what they print never depends on how recently the screen last ticked.
   */
  evaluateAt: (nowMs: number) => {
    results: PriorityResult[];
    counts: Record<PriorityLevel, number>;
    ageHours: number | null;
  };
}

/**
 * Operational priority for a forecast, at the finest level the run has: its
 * area features (area councils) when they carry exposure, else its provinces.
 * Thresholds are this country's own (see usePriorityThresholds).
 *
 * The advisory's age comes from the shared clock (useNow), so a priority goes Grey on its own once the advisory
 * passes the limit, with nobody touching the page (TD-015). The expensive parts (the results and the map's
 * GeoJSON) are recomputed only when the Grey/not-Grey state actually flips, not on every tick, so the map layer
 * is not rebuilt each minute.
 */
export function useResponsePriority(
  exposure: ForecastExposure | null,
  areaFeatures: GeoJSON.FeatureCollection | null,
  issuedAt: string | null | undefined,
  countryCode: string
): ResponsePriority | null {
  const { thresholds, isCustom, update, reset } = usePriorityThresholds(countryCode);
  const now = useNow();

  const ageHours = useMemo(() => advisoryAge(issuedAt, now)?.hours ?? null, [issuedAt, now]);
  // The only thing about the age that changes a priority: whether it is past the limit (or unknown)
  const stale = isAdvisoryStale(ageHours, thresholds);

  const areas = useMemo(() => {
    if (!exposure) return null;
    const fromFeatures = (areaFeatures?.features ?? [])
      .map(feature => {
        const props = (feature.properties ?? {}) as Record<string, unknown>;
        const name = String(props['Region.Region'] ?? props.Region ?? '').trim();
        return name && isForecastExposureRow(props)
          ? { name, feature, area: toArea(props, name) }
          : null;
      })
      .filter((entry): entry is NonNullable<typeof entry> => entry !== null);
    const useFeatures = fromFeatures.length > exposure.regions.length;
    return {
      useFeatures,
      fromFeatures,
      list: useFeatures
        ? fromFeatures.map(({ name, area }) => ({ name, area }))
        : exposure.regions.map(area => ({ name: area.name, area })),
    };
  }, [exposure, areaFeatures]);

  const evaluateAt = useCallback(
    (nowMs: number) => {
      const age = advisoryAge(issuedAt, nowMs)?.hours ?? null;
      const results = prioritise(areas?.list ?? [], thresholds, age);
      return { results, counts: countByLevel(results), ageHours: age };
    },
    [areas, issuedAt, thresholds]
  );

  const core = useMemo(() => {
    if (!exposure || !areas) return null;
    const results = prioritise(areas.list, thresholds, stale ? Infinity : 0);
    let features: GeoJSON.FeatureCollection | null = null;
    if (areas.useFeatures) {
      const byName = new Map(results.map(result => [result.name, result]));
      features = {
        type: 'FeatureCollection',
        features: areas.fromFeatures.map(({ name, feature }) => {
          const result = byName.get(name)!;
          return {
            ...feature,
            properties: {
              ...feature.properties,
              priority: result.level,
              priority_reasons: result.reasons.join(' | '),
            },
          };
        }),
      };
    }
    return { results, counts: countByLevel(results), features };
    // `stale` stands in for the age: results change only when it flips
  }, [exposure, areas, thresholds, stale]);

  return useMemo(
    () => (core ? { ...core, thresholds, isCustom, update, reset, ageHours, evaluateAt } : null),
    [core, thresholds, isCustom, update, reset, ageHours, evaluateAt]
  );
}
