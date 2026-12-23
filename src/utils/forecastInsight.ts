import { advisoryAge, type AdvisoryAge } from './forecastBriefing';
import { formatDisplayStamp } from './displayTime';
import {
  isExposedDanger,
  isKnown,
  windDangerColor,
  type ExposureArea,
  type ForecastExposure,
} from './forecastExposure';
import {
  exposedBuildings,
  exposedPeople,
  strongestWind,
  type TimelinePoint,
} from './forecastTimeline';
import {
  WIND_CATEGORIES,
  isCoreBand,
  parseWindBand,
  windKindForSpeed,
  windSeverity,
  type WindKind,
} from './windScale';

/**
 * A forecast in plain words, for someone who has not read the tables.
 *
 * Everything here is derived from the same exposure the detailed tables show; it adds no new
 * numbers, only wording and rounding. Rounded figures say "about": a forecast is not exact, and
 * "1.61K people" or "102.86 km" suggests a precision it does not have.
 */

/**
 * Nothing exposed; winds only possible (inside the track's uncertainty); winds forecast; or unknown, when the
 * exposure figures are unavailable and nothing known says either way (never read as "nothing exposed").
 */
export type InsightLevel = 'none' | 'possible' | 'forecast' | 'unknown';

export interface InsightArea {
  name: string;
  /** REF's own band name, e.g. "Possible Gale Winds" */
  winds: string | null;
  kind: WindKind | null;
  possible: boolean;
  /** Inside the ring of strongest winds, the storm's core: always definite, never "possible" */
  core: boolean;
  /** The area's strongest forecast wind in km/h, when REF gave one */
  maxWindKmph: number | null;
  /** People exposed in this area; null when the figure is unavailable */
  people: number | null;
  color: string;
}

export interface AdvisoryStatus {
  /**
   * latest: the newest advisory; latest-aging: the newest, but hours old; older: a newer one exists;
   * unknown-time: this advisory has no usable issue time, so it cannot be called latest or current, and nothing
   * about its age or priorities can be verified (TD-013)
   */
  kind: 'latest' | 'latest-aging' | 'older' | 'unknown-time';
  issuedAt: string | null;
  age: AdvisoryAge | null;
  newer: { issuedAt: string; count: number } | null;
}

export interface InsightTrend {
  points: TimelinePoint[];
  peak: TimelinePoint;
  /** The point for the advisory on screen, when it is in the list */
  current: TimelinePoint | null;
  summary: string;
}

export interface ForecastInsight {
  level: InsightLevel;
  strongest: WindKind | null;
  headline: string;
  detail: string;
  people: {
    /** null when the figure is unavailable: never a stand-in 0 */
    exposed: number | null;
    total: number | null;
    percent: number | null;
    confirmed: number | null;
    possible: number | null;
    /** "about 2,600", "37", or "—" when unavailable */
    text: string;
    /** "17%" or "less than 1%" */
    percentText: string | null;
  };
  buildings: { exposed: number | null; text: string };
  /** Each null when unavailable; `total` is null unless all three are known */
  facilities: {
    health: number | null;
    schools: number | null;
    evacuationCentres: number | null;
    total: number | null;
  };
  /** Every area known to be exposed, most people first */
  areas: InsightArea[];
  /** Areas whose exposure figures are unavailable: not counted above, and not "not exposed" */
  unavailableAreas: string[];
  /** Headline measures this forecast has no value for ("people exposed"...), for a disclosure line */
  dataGaps: string[];
  trackUncertaintyPeople: number | null;
  status: AdvisoryStatus;
  trend: InsightTrend | null;
}

/** A count for people to read: exact when small, otherwise two significant figures with "about". */
export function approximate(value: number): string {
  const n = Math.max(0, Math.round(value));
  if (n < 20) return String(n);
  let rounded: number;
  if (n < 100) rounded = Math.round(n / 5) * 5;
  else if (n < 1000) rounded = Math.round(n / 10) * 10;
  else {
    const step = 10 ** (String(n).length - 2);
    rounded = Math.round(n / step) * step;
  }
  const text = rounded.toLocaleString('en-US');
  return rounded === n ? text : `about ${text}`;
}

function percentText(percent: number | null): string | null {
  if (percent == null) return null;
  if (percent > 0 && percent < 1) return 'less than 1%';
  return `${Math.round(percent)}%`;
}

/** "Mauke", "Mauke and Mitiaro", "A, B and C", "A, B, C and 2 other areas" */
function nameList(names: string[], limit = 3, noun = 'area'): string {
  if (names.length <= limit) {
    if (names.length <= 1) return names[0] ?? '';
    return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
  }
  const rest = names.length - limit;
  return `${names.slice(0, limit).join(', ')} and ${rest} other ${noun}${rest === 1 ? '' : 's'}`;
}

const capitalise = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/**
 * An advisory time: "18 Oct 23:00 UTC+11" in the country's own time on its page (TC08), "18 Oct 12:00 UTC" in UTC
 * mode or outside a country page. The name predates the local default; the zone is always written.
 */
export function utcStamp(iso: string | null | undefined): string {
  return formatDisplayStamp(iso) || 'an earlier advisory';
}

function toInsightArea(area: ExposureArea): InsightArea {
  const core = isCoreBand(area.overallWinds);
  const band = core ? null : parseWindBand(area.overallWinds);
  return {
    name: area.name,
    winds: area.overallWinds,
    // The core has no band of its own: its kind is that of the storm's maximum wind there
    kind: core ? windKindForSpeed(area.maxWindKmph) : (band?.kind ?? null),
    possible: band?.possible ?? false,
    core,
    maxWindKmph: area.maxWindKmph,
    people: area.exposed.population,
    color: windDangerColor(area.overallWinds),
  };
}

/** Known to be exposed: a known count above zero. An unavailable count is not "exposed" and not "not exposed". */
const isExposedArea = (area: ExposureArea) =>
  (isKnown(area.exposed.population) && area.exposed.population > 0) ||
  (isKnown(area.exposed.buildings) && area.exposed.buildings > 0);

/** Not known to be exposed, and not known to be clear either: a count it needs is unavailable */
const isExposureUnknown = (area: ExposureArea) =>
  !isExposedArea(area) && (!isKnown(area.exposed.population) || !isKnown(area.exposed.buildings));

/** The sentences about where winds are forecast or possible: the two most severe groups of areas. */
function whereSentences(areas: InsightArea[], lastReceived = false): string[] {
  // The storm's core leads: the island inside it is the one to name first, with the wind it faces
  const core = areas.filter(area => area.core).sort((a, b) => (b.people ?? -1) - (a.people ?? -1));
  const sentences: string[] = [];
  if (core.length > 0) {
    const speeds = core.map(area => area.maxWindKmph).filter((v): v is number => v != null);
    const speed = speeds.length > 0 ? Math.round(Math.max(...speeds) / 5) * 5 : null;
    const names = nameList(core.map(area => area.name));
    sentences.push(
      `${lastReceived ? 'In the last received advisory, ' : ''}${names} ${
        core.length === 1 ? 'is' : 'are'
      } inside the cyclone’s core${speed != null ? `, with winds near ${speed} km/h` : ''}.`
    );
  }
  const groups = new Map<string, { kind: WindKind; possible: boolean; names: string[] }>();
  for (const area of areas) {
    if (!area.kind || area.core) continue;
    const key = `${area.kind}:${area.possible}`;
    const group = groups.get(key) ?? { kind: area.kind, possible: area.possible, names: [] };
    group.names.push(area.name);
    groups.set(key, group);
  }
  const ordered = [...groups.values()].sort(
    (a, b) => windSeverity(b.kind) - windSeverity(a.kind) || Number(a.possible) - Number(b.possible)
  );
  const others = ordered.slice(0, core.length > 0 ? 1 : 2).map((group, index) => {
    const winds = `${capitalise(WIND_CATEGORIES[group.kind].adjective)} winds`;
    const where = nameList(group.names);
    if (lastReceived) {
      const lower = winds.toLowerCase();
      const subject = index === 0 && core.length === 0 ? 'The last received advisory' : 'It';
      return group.possible
        ? `${subject} indicated possible ${lower} in ${where}.`
        : `${subject} forecast ${lower} in ${where}.`;
    }
    return group.possible
      ? `${winds} are possible in ${where}.`
      : `${winds} are forecast in ${where}.`;
  });
  return [...sentences, ...others];
}

/** Rising, falling or steady from the last two advisories; "steady" (no claim) unless both figures are known */
function trendDirection(points: TimelinePoint[]): 'rising' | 'falling' | 'steady' {
  if (points.length < 2) return 'steady';
  const last = points[points.length - 1].people;
  const before = points[points.length - 2].people;
  if (last === null || before === null) return 'steady';
  if (last === before) return 'steady';
  const base = Math.max(before, 1);
  const change = (last - before) / base;
  if (change > 0.1) return 'rising';
  if (change < -0.1) return 'falling';
  return 'steady';
}

function buildTrend(
  timeline: TimelinePoint[],
  issuedAt: string | null | undefined
): InsightTrend | null {
  const points = [...timeline].sort((a, b) => Date.parse(a.issuedAt) - Date.parse(b.issuedAt));
  // Only advisories with a known figure can be compared; the others are left out and said so, never plotted as 0
  const known = points.filter(
    (point): point is TimelinePoint & { people: number } => point.people !== null
  );
  if (points.length < 2 || known.length < 2) return null;
  const peak = known.reduce((best, point) => (point.people > best.people ? point : best), known[0]);
  if (peak.people === 0) return null; // nothing ever exposed: a flat line says nothing
  const issuedMs = issuedAt ? Date.parse(issuedAt) : NaN;
  const current = points.find(point => Date.parse(point.issuedAt) === issuedMs) ?? null;
  const direction = trendDirection(points);

  const people = (n: number) => (n === 0 ? 'no one' : `${approximate(n)} people`);
  const figure = (point: TimelinePoint) =>
    point.people === null ? 'unavailable' : people(point.people);
  const latest = points[points.length - 1];
  let summary: string;
  if (current && current === peak) {
    summary = `This advisory has the highest exposure so far: ${people(peak.people)}.`;
  } else {
    summary = `Exposure peaked at ${people(peak.people)} (${utcStamp(peak.issuedAt)})`;
    if (current) {
      summary +=
        current.people === null
          ? "; this advisory's figure is unavailable"
          : approximate(current.people) === approximate(peak.people)
            ? '; this advisory is about the same'
            : `; this advisory: ${people(current.people)}`;
    }
    // Looking at an older advisory: say where things stand now, so it is not mistaken for the latest
    if (current && current !== latest) {
      summary += `; the latest advisory: ${figure(latest)}${latest.people === 0 ? ' in forecast winds' : ''}`;
    }
    summary += '.';
    // A direction is only meaningful for the newest advisory, which is where the trend ends
    if (current === latest && direction !== 'steady') {
      summary += direction === 'falling' ? ' It has been falling.' : ' It has been rising.';
    }
  }
  const left = points.length - known.length;
  if (left > 0) {
    summary += ` ${left} ${left === 1 ? 'advisory is' : 'advisories are'} left out of this comparison: exposure unavailable.`;
  }
  return { points, peak, current, summary };
}

export interface InsightInput {
  exposure: ForecastExposure;
  countryName: string;
  /** Issue time of the advisory on screen */
  issuedAt?: string | null;
  /** Issue time of the newest advisory that has results */
  latestIssuedAt?: string | null;
  timeline?: TimelinePoint[];
  /** How many newer advisories exist, counted from the run list (see countNewerAdvisories) */
  newerCount?: number;
  now?: number;
}

/**
 * Whether the advisory on screen is the newest, from its issue time and the newest one that has
 * results. Separate from the insight so the page can show it without building the whole summary.
 */
export function buildAdvisoryStatus({
  issuedAt = null,
  latestIssuedAt = null,
  timeline = [],
  newerCount,
  now,
}: {
  issuedAt?: string | null;
  latestIssuedAt?: string | null;
  timeline?: TimelinePoint[];
  /** How many newer advisories exist, from the run list. Preferred over counting loaded figures. */
  newerCount?: number;
  now?: number;
}): AdvisoryStatus {
  const issuedMs = issuedAt ? Date.parse(issuedAt) : NaN;
  const latestMs = latestIssuedAt ? Date.parse(latestIssuedAt) : NaN;
  const age = advisoryAge(issuedAt, now);
  const hasNewer = !Number.isNaN(issuedMs) && !Number.isNaN(latestMs) && latestMs > issuedMs;
  return {
    kind: Number.isNaN(issuedMs)
      ? 'unknown-time'
      : hasNewer
        ? 'older'
        : age?.stale
          ? 'latest-aging'
          : 'latest',
    issuedAt,
    age,
    newer: hasNewer
      ? {
          issuedAt: latestIssuedAt as string,
          count: Math.max(
            1,
            newerCount ?? timeline.filter(point => Date.parse(point.issuedAt) > issuedMs).length
          ),
        }
      : null,
  };
}

export function buildForecastInsight(input: InsightInput): ForecastInsight {
  const {
    exposure,
    countryName,
    issuedAt = null,
    latestIssuedAt = null,
    timeline = [],
    newerCount,
    now,
  } = input;

  const regions = exposure.regions.filter(isExposedArea).map(toInsightArea);
  const national = exposure.national ? toInsightArea(exposure.national) : null;
  const areas = [...regions].sort(
    (a, b) => (b.people ?? -1) - (a.people ?? -1) || a.name.localeCompare(b.name)
  );
  const unavailableAreas = exposure.regions.filter(isExposureUnknown).map(area => area.name);

  const peopleExposed = exposedPeople(exposure);
  const buildingsExposed = exposedBuildings(exposure);
  const peopleTotal = exposure.national?.totalPopulation ?? null;
  const percent =
    isKnown(peopleExposed) && isKnown(peopleTotal) && peopleTotal > 0
      ? (peopleExposed / peopleTotal) * 100
      : null;

  // Of the people exposed, how many are in areas where the winds are forecast, and where only possible.
  // If any band's count is unavailable the split cannot be stated, and neither number is given.
  const exposedBands = exposure.byWindDanger.filter(band => isExposedDanger(band.label));
  let confirmed: number | null = null;
  let possible: number | null = null;
  if (exposedBands.length > 0 && exposedBands.every(band => isKnown(band.totals.population))) {
    confirmed = 0;
    possible = 0;
    for (const band of exposedBands) {
      const count = band.totals.population as number;
      // The core is definite: its people are where the winds are forecast with most certainty
      if (isCoreBand(band.label)) {
        confirmed += count;
        continue;
      }
      const parsed = parseWindBand(band.label);
      if (!parsed) continue;
      if (parsed.possible) possible += count;
      else confirmed += count;
    }
  }

  const strongest = strongestWind(exposure);
  // What is KNOWN: exposed if any known count is above zero or any area is known exposed. "Nothing exposed"
  // needs every count known and zero; an unavailable figure leaves the answer unknown, never "none".
  const knownExposed =
    (isKnown(peopleExposed) && peopleExposed > 0) ||
    (isKnown(buildingsExposed) && buildingsExposed > 0) ||
    areas.length > 0;
  const knownNone =
    !knownExposed &&
    isKnown(peopleExposed) &&
    isKnown(buildingsExposed) &&
    unavailableAreas.length === 0;
  const anyConfirmed =
    areas.some(area => area.core || (area.kind && !area.possible)) ||
    Boolean(national && national.kind && !national.possible && knownExposed);
  const level: InsightLevel = knownExposed
    ? anyConfirmed
      ? 'forecast'
      : 'possible'
    : knownNone
      ? 'none'
      : 'unknown';

  const trackUncertaintyPeople = exposure.national?.populationInTrackUncertainty ?? null;
  const peopleText = isKnown(peopleExposed) ? approximate(peopleExposed) : '—';
  const pct = percentText(percent);

  // The newest advisory, once it has aged, is described as what it said, not as a live forecast (an older one is already labelled so)
  const status = buildAdvisoryStatus({ issuedAt, latestIssuedAt, timeline, newerCount, now });
  const lastReceived = status.kind === 'latest-aging';

  let headline: string;
  let detail: string;
  if (level === 'unknown') {
    headline = `Whether any area of ${countryName} is under gale-force winds cannot be confirmed: the exposure figures for this forecast are unavailable.`;
    detail =
      'This is not the same as nothing being exposed. Check the source forecast before relying on it.';
  } else if (level === 'none') {
    headline = lastReceived
      ? `The last received advisory forecast no gale-force winds in ${countryName}.`
      : `No area of ${countryName} is forecast to see gale-force winds.`;
    detail =
      isKnown(trackUncertaintyPeople) && trackUncertaintyPeople > 0
        ? `${capitalise(approximate(trackUncertaintyPeople))} people are within the forecast track’s uncertainty: if the track shifts towards them, they could be affected.`
        : isKnown(trackUncertaintyPeople)
          ? `Nothing is under winds of ${WIND_CATEGORIES.gale.minKmph} km/h or more on the forecast track.`
          : `Nothing is under winds of ${WIND_CATEGORIES.gale.minKmph} km/h or more on the forecast track. The number of people within the track’s uncertainty is unavailable.`;
  } else {
    const sentences = whereSentences(areas, lastReceived);
    headline =
      sentences.length > 0
        ? sentences.join(' ')
        : lastReceived
          ? `The last received advisory forecast gale-force winds or stronger in ${countryName}.`
          : `Gale-force winds or stronger are forecast in ${countryName}.`;
    if (isKnown(peopleExposed)) {
      const people = `${capitalise(peopleText)} ${peopleExposed === 1 ? 'person' : 'people'}`;
      detail = `${people}${pct ? ` (${pct})` : ''} live ${
        lastReceived
          ? 'within the last received forecast wind footprint'
          : 'in areas under these winds'
      }.`;
    } else {
      detail = 'The number of people in areas under these winds is unavailable for this forecast.';
    }
    if (confirmed != null && possible != null && isKnown(peopleExposed) && peopleExposed > 0) {
      if (possible >= peopleExposed)
        detail += ' All of them are where the winds are only possible.';
      else if (possible > confirmed)
        detail += ` Most of them (${approximate(possible)}) are where the winds are only possible.`;
      else if (possible > 0)
        detail += ` ${capitalise(approximate(confirmed))} of them are where the winds are forecast with more certainty.`;
    }
  }
  if (unavailableAreas.length > 0) {
    detail += ` Exposure figures are unavailable for ${nameList(unavailableAreas)}; ${unavailableAreas.length === 1 ? 'it is' : 'they are'} not counted here, and that does not mean ${unavailableAreas.length === 1 ? 'it is' : 'they are'} unaffected.`;
  }

  const exposedNow = exposure.national?.exposed;
  const health = exposedNow ? exposedNow.healthFacilities : null;
  const schools = exposedNow ? exposedNow.schools : null;
  const evacuationCentres = exposedNow ? exposedNow.evacuationCentres : null;
  const facilitiesTotal =
    isKnown(health) && isKnown(schools) && isKnown(evacuationCentres)
      ? health + schools + evacuationCentres
      : null;
  const dataGaps = [
    !isKnown(peopleExposed) ? 'people exposed' : null,
    !isKnown(buildingsExposed) ? 'buildings exposed' : null,
    !isKnown(health) ? 'health facilities' : null,
    !isKnown(schools) ? 'schools' : null,
    !isKnown(evacuationCentres) ? 'evacuation centres' : null,
  ].filter((gap): gap is string => gap !== null);

  return {
    level,
    strongest,
    headline,
    detail,
    people: {
      exposed: peopleExposed,
      total: peopleTotal,
      percent,
      confirmed,
      possible,
      text: peopleText,
      percentText: pct,
    },
    buildings: {
      exposed: buildingsExposed,
      text: isKnown(buildingsExposed) ? approximate(buildingsExposed) : '—',
    },
    facilities: { health, schools, evacuationCentres, total: facilitiesTotal },
    areas,
    unavailableAreas,
    dataGaps,
    trackUncertaintyPeople,
    status,
    trend: buildTrend(timeline, issuedAt),
  };
}
