import type { EventRecord } from '@/data/eventRecords';
import {
  isExposedDanger,
  isKnown,
  windDangerRank,
  type ForecastExposure,
} from './forecastExposure';
import { sumMeasures } from './exposureCoverage';
import { stormNameOf } from './forecastRuns';
import {
  isCoreBand,
  parseWindBand,
  windKindForSpeed,
  windSeverity,
  type WindKind,
} from './windScale';

/** One advisory of a storm, reduced to what a trend needs. */
export interface TimelinePoint {
  /** The advisory's record id, so a point can be matched to the one on screen */
  id: string;
  issuedAt: string;
  /** People under gale-force winds or stronger, confirmed or possible; null when the advisory's figure is unavailable */
  people: number | null;
  buildings: number | null;
  /** The strongest wind kind reaching any area, or null when none does */
  strongest: WindKind | null;
}

/**
 * REF's name for the strongest wind band reaching any area ("Gale Winds"), or null when none does.
 *
 * The national row's own band is not safe to use for this: in real output it can say "Possible Gale
 * Winds" while areas under it have confirmed "Gale Winds", so the areas and bands are compared too.
 */
export function strongestBandLabel(exposure: ForecastExposure): string | null {
  const rank = (label: string | null | undefined) => windDangerRank(label);
  let best: string | null = null;
  const consider = (label: string | null | undefined) => {
    if (label && (parseWindBand(label) || isCoreBand(label)) && rank(label) > rank(best)) {
      best = label;
    }
  };
  consider(exposure.national?.overallWinds);
  exposure.regions.forEach(area => consider(area.overallWinds));
  exposure.byWindDanger.forEach(band => {
    if (
      isExposedDanger(band.label) &&
      isKnown(band.totals.population) &&
      band.totals.population > 0
    ) {
      consider(band.label);
    }
  });
  return best;
}

/**
 * The strongest wind kind among a forecast's exposed areas (national row included). Inside the ring of
 * strongest winds the kind is that of the storm's maximum wind there.
 */
export function strongestWind(exposure: ForecastExposure): WindKind | null {
  let best: WindKind | null = null;
  const consider = (kind: WindKind | null | undefined) => {
    if (kind && (!best || windSeverity(kind) > windSeverity(best))) best = kind;
  };
  const label = (name: string | null | undefined, maxWindKmph: number | null) =>
    isCoreBand(name) ? windKindForSpeed(maxWindKmph) : parseWindBand(name)?.kind;
  consider(label(exposure.national?.overallWinds, exposure.national?.maxWindKmph ?? null));
  exposure.regions.forEach(area => consider(label(area.overallWinds, area.maxWindKmph)));
  exposure.byWindDanger.forEach(band => {
    if (
      isExposedDanger(band.label) &&
      isKnown(band.totals.population) &&
      band.totals.population > 0
    ) {
      // The band row's WindSpeed is on REF's knot scale (34/48/64), not km/h, so it is no use for the core
      consider(label(band.label, null));
    }
  });
  return best;
}

/**
 * People under forecast winds: REF's national row, else the sum of its areas. Null when that figure is
 * unavailable: a national row with no value is not replaced by a sum of areas (the national row also counts what
 * lies outside every area), and a sum is only given when every area has a value. Never a stand-in 0.
 */
export function exposedPeople(exposure: ForecastExposure): number | null {
  if (exposure.national) return exposure.national.exposed.population;
  const sum = sumMeasures(exposure.regions.map(area => area.exposed.population));
  return sum.complete && sum.count > 0 ? sum.total : null;
}

export function exposedBuildings(exposure: ForecastExposure): number | null {
  if (exposure.national) return exposure.national.exposed.buildings;
  const sum = sumMeasures(exposure.regions.map(area => area.exposed.buildings));
  return sum.complete && sum.count > 0 ? sum.total : null;
}

/**
 * Every advisory of the active storm that has results, oldest first.
 *
 * Only runs that produced exposure are included: a pending or failed run has nothing to plot, and
 * putting a zero there would read as "no exposure".
 */
export function buildForecastTimeline(
  records: EventRecord[],
  active: Pick<EventRecord, 'countryCode' | 'cycloneName' | 'name'>,
  exposureFor: (record: EventRecord) => ForecastExposure | null
): TimelinePoint[] {
  const storm = stormNameOf(active).toLowerCase();
  if (!storm) return [];
  const points: TimelinePoint[] = [];
  for (const record of records) {
    if (!record.isForecast || record.countryCode !== active.countryCode) continue;
    if (stormNameOf(record).toLowerCase() !== storm) continue;
    if (record.modelRunStatus && record.modelRunStatus !== 'complete') continue;
    const issuedAt = record.trackIssuedTime;
    if (!issuedAt || Number.isNaN(Date.parse(issuedAt))) continue;
    const exposure = exposureFor(record);
    if (!exposure) continue;
    points.push({
      id: record.id,
      issuedAt,
      people: exposedPeople(exposure),
      buildings: exposedBuildings(exposure),
      strongest: strongestWind(exposure),
    });
  }
  return points.sort((a, b) => Date.parse(a.issuedAt) - Date.parse(b.issuedAt));
}
