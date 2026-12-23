import type { EventRecord } from '@/data/eventRecords';
import {
  isKnown,
  windDangerRank,
  type ExposureArea,
  type ForecastExposure,
} from './forecastExposure';
import { stormNameOf } from './forecastRuns';

/**
 * The advisory this one follows: same storm, issued earlier, with results.
 * Only runs that produced exposure are compared; a failed run has nothing to
 * set beside.
 */
export function previousAdvisory(
  records: EventRecord[],
  active: Pick<EventRecord, 'id' | 'countryCode' | 'cycloneName' | 'name' | 'trackIssuedTime'>
): EventRecord | null {
  const activeMs = Date.parse(active.trackIssuedTime || '');
  if (Number.isNaN(activeMs)) return null;
  const storm = stormNameOf(active).toLowerCase();
  if (!storm) return null;
  const earlier = records
    .filter(record => {
      const ms = Date.parse(record.trackIssuedTime || '');
      return (
        record.isForecast &&
        record.id !== active.id &&
        record.countryCode === active.countryCode &&
        !Number.isNaN(ms) &&
        ms < activeMs &&
        stormNameOf(record).toLowerCase() === storm &&
        (!record.modelRunStatus || record.modelRunStatus === 'complete')
      );
    })
    .sort((a, b) => Date.parse(b.trackIssuedTime!) - Date.parse(a.trackIssuedTime!));
  return earlier[0] ?? null;
}

export interface ForecastChange {
  /** The change since the earlier advisory; null when either advisory has no value to compare (never a made-up 0) */
  people: number | null;
  buildings: number | null;
  buildingValue: number | null;
  /** Areas exposed now that were not before, and the reverse */
  newlyExposed: string[];
  noLongerExposed: string[];
  /** Areas whose strongest forecast wind band moved up or down */
  windChanges: Array<{ area: string; from: string; to: string; stronger: boolean }>;
  /** Areas whose strongest forecast wind moved by a few km/h inside the same band */
  speedChanges: Array<{ area: string; from: number; to: number }>;
  /** True when nothing above differs */
  unchanged: boolean;
}

/** A change smaller than this is forecast noise, not a change worth reporting */
const SPEED_CHANGE_KMPH = 5;

const rank = (band: string | null | undefined) => windDangerRank(band);

/**
 * Whether an area is known to be exposed, known not to be, or cannot be told because its figures are
 * unavailable. "Not exposed" needs both counts known and zero; an unavailable count is never read as none.
 */
function exposureState(area: ExposureArea): 'exposed' | 'not-exposed' | 'unknown' {
  const { population, buildings } = area.exposed;
  if ((isKnown(population) && population > 0) || (isKnown(buildings) && buildings > 0))
    return 'exposed';
  return isKnown(population) && isKnown(buildings) ? 'not-exposed' : 'unknown';
}

/** A difference of two known values, or null */
const change = (now: number | null | undefined, before: number | null | undefined) =>
  isKnown(now) && isKnown(before) ? now - before : null;

/** What moved between two advisories of the same storm. */
export function compareForecasts(
  current: ForecastExposure,
  previous: ForecastExposure
): ForecastChange {
  const now = current.national?.exposed;
  const before = previous.national?.exposed;
  const people = change(now?.population, before?.population);
  const buildings = change(now?.buildings, before?.buildings);
  const buildingValue = change(now?.buildingValue, before?.buildingValue);

  const previousByName = new Map(previous.regions.map(area => [area.name, area]));
  const newlyExposed: string[] = [];
  const windChanges: ForecastChange['windChanges'] = [];
  const speedChanges: ForecastChange['speedChanges'] = [];
  for (const area of current.regions) {
    const was = previousByName.get(area.name);
    // Newly exposed: known exposed now, and not an area that was exposed or unknowable before
    if (exposureState(area) === 'exposed' && (!was || exposureState(was) === 'not-exposed')) {
      newlyExposed.push(area.name);
    }
    if (
      was &&
      exposureState(area) === 'exposed' &&
      exposureState(was) === 'exposed' &&
      area.overallWinds &&
      was.overallWinds
    ) {
      if (rank(area.overallWinds) !== rank(was.overallWinds)) {
        windChanges.push({
          area: area.name,
          from: was.overallWinds,
          to: area.overallWinds,
          stronger: rank(area.overallWinds) > rank(was.overallWinds),
        });
      } else if (
        typeof area.maxWindKmph === 'number' &&
        typeof was.maxWindKmph === 'number' &&
        Math.abs(area.maxWindKmph - was.maxWindKmph) >= SPEED_CHANGE_KMPH
      ) {
        speedChanges.push({
          area: area.name,
          from: Math.round(was.maxWindKmph),
          to: Math.round(area.maxWindKmph),
        });
      }
    }
  }
  const noLongerExposed = previous.regions
    .filter(area => {
      if (exposureState(area) !== 'exposed') return false;
      const now = current.regions.find(a => a.name === area.name);
      // No longer exposed: gone from this advisory, or known not to be exposed in it (never from "unknown")
      return !now || exposureState(now) === 'not-exposed';
    })
    .map(area => area.name);

  return {
    people,
    buildings,
    buildingValue,
    newlyExposed,
    noLongerExposed,
    windChanges,
    speedChanges,
    // Only "unchanged" when every figure was compared and none differs: an unavailable figure is not "no change"
    unchanged:
      people === 0 &&
      buildings === 0 &&
      buildingValue === 0 &&
      newlyExposed.length === 0 &&
      noLongerExposed.length === 0 &&
      windChanges.length === 0 &&
      speedChanges.length === 0,
  };
}
