import type { EventRecord } from '@/data/eventRecords';
import { getCountryByCode } from '@/config/registry';
import { useDisplayPrefsStore } from '@/stores/displayPrefsStore';
import { isNationalAgency, type TrackSourcePolicy } from '@/utils/trackSource';

export interface ForecastRun {
  id: string;
  cycloneName?: string;
  /** The storm's own name ("Wati"), so advisories of one storm can be grouped */
  storm?: string;
  /**
   * The advisory's issue time (ISO), or null when the run has none that can be read. Null is never filled in
   * from the event date, a file date or the current time (TD-013): an advisory with no issue time cannot be
   * ordered, aged or called the latest.
   */
  issuedAt: string | null;
  status?: string;
  error?: string;
  /**
   * The newest advisory of its storm by issue time. Never true for a run with no usable issue time. When several
   * runs share the newest issue time they are all true (and `sharesLatestIssueTime` is set): none is claimed to
   * be newer than another (TD-014).
   */
  isLatest: boolean;
  /** True when this run shares the newest issue time with another run of its storm: their order is not known */
  sharesLatestIssueTime?: boolean;
  /** Who issued the track the run used (RSMC Nadi, a national met service), when recorded (TC03) */
  agency?: string;
}

/**
 * The agencies of a storm's runs, when there is more than one, so each run can be labelled with its source.
 * Empty when all runs come from one agency (or none says): then one label for the storm is enough.
 */
export function distinctAgencies(runs: ForecastRun[]): string[] {
  const agencies = [...new Set(runs.map(run => run.agency).filter((a): a is string => !!a))];
  return agencies.length > 1 ? agencies.sort() : [];
}

/**
 * An advisory's issue time in ms, from the model run's own track issue time and nothing else. The event's date,
 * a file's date and the current time are NOT substituted (TD-013): the date of an event is not the time an
 * advisory was issued, and a guessed time would make an advisory look current, or the latest, on no evidence.
 */
export function issueTimeMs(record: Pick<EventRecord, 'trackIssuedTime'>): number | null {
  const text = record.trackIssuedTime;
  if (typeof text !== 'string' || text.trim() === '') return null;
  const ms = Date.parse(text);
  return Number.isNaN(ms) ? null : ms;
}

/** The validated issue time as ISO text, or null */
export function issueTimeOf(record: Pick<EventRecord, 'trackIssuedTime'>): string | null {
  return issueTimeMs(record) === null ? null : (record.trackIssuedTime as string);
}

/**
 * A fixed, input-order-independent order for records that cannot be told apart by time: numeric ids by value,
 * then everything else by text. This is for display and for choosing a default only. It is NOT evidence that one
 * run is newer than another: a larger id, a later ingestion or an alphabetically later run name does not mean a
 * newer model run, and no source here defines a revision order that could be used instead (TD-014).
 */
export function stableIdOrder(a: string, b: string): number {
  const na = /^\d+$/.test(a) ? Number(a) : NaN;
  const nb = /^\d+$/.test(b) ? Number(b) : NaN;
  if (!Number.isNaN(na) && !Number.isNaN(nb) && na !== nb) return na - nb;
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * The forecast runs for a country: runs with a usable issue time first, newest first, then runs without one.
 * Same-time runs are ordered by `stableIdOrder` (so the list does not depend on the order the API returned
 * them) and flagged as sharing the latest issue time rather than ranked. Each run is its own Event (one per
 * track issued by the RSMC), so this is what a forecaster picks between when a new advisory arrives. Runs of a
 * different storm are still listed; `cycloneName` lets the UI tell them apart. Runs without an issue time are
 * kept so an analyst can still open them, but they are never the latest.
 */
export function listForecastRuns(records: EventRecord[], countryCode: string): ForecastRun[] {
  const rows = records
    .filter(record => record.isForecast && record.countryCode === countryCode)
    .map(record => ({ record, time: issueTimeMs(record) }));
  rows.sort((a, b) => {
    if (a.time !== null && b.time !== null && a.time !== b.time) return b.time - a.time;
    if (a.time === null && b.time !== null) return 1;
    if (a.time !== null && b.time === null) return -1;
    return stableIdOrder(a.record.id, b.record.id);
  });
  // The newest valid issue time of each storm; every run at that time is "the latest" and says it shares it
  const newestByStorm = new Map<string, number>();
  for (const { record, time } of rows) {
    if (time === null) continue;
    const key = stormNameOf(record).toLowerCase();
    if (!newestByStorm.has(key)) newestByStorm.set(key, time);
  }
  const atNewest = new Map<string, number>();
  for (const { record, time } of rows) {
    const key = stormNameOf(record).toLowerCase();
    if (time !== null && time === newestByStorm.get(key))
      atNewest.set(key, (atNewest.get(key) ?? 0) + 1);
  }
  return rows.map(({ record, time }) => {
    const storm = stormNameOf(record);
    const key = storm.toLowerCase();
    const isLatest = time !== null && time === newestByStorm.get(key);
    return {
      id: record.id,
      cycloneName: record.cycloneName,
      storm,
      issuedAt: time === null ? null : (record.trackIssuedTime as string),
      status: record.modelRunStatus,
      error: record.modelRunError,
      ...(record.trackAgency ? { agency: record.trackAgency } : {}),
      isLatest,
      ...(isLatest && (atNewest.get(key) ?? 0) > 1 ? { sharesLatestIssueTime: true } : {}),
    };
  });
}

/**
 * What to tell the person about how well the advisories of one storm can be ordered, or nothing when they can
 * be ordered cleanly. The latest is only ever chosen from advisories with a valid issue time.
 */
export function advisoryOrderingNotes(runs: ForecastRun[]): string[] {
  const notes: string[] = [];
  const withTime = runs.filter(run => run.issuedAt !== null);
  const without = runs.length - withTime.length;
  if (runs.length > 0 && withTime.length === 0) {
    notes.push('The latest advisory cannot be established: no advisory has a usable issue time.');
    return notes;
  }
  if (without > 0) {
    notes.push(
      `${without} ${without === 1 ? 'advisory has' : 'advisories have'} no usable issue time and cannot be ordered: ${without === 1 ? 'it is' : 'they are'} listed last and never treated as the latest.`
    );
  }
  const tied = runs.filter(run => run.sharesLatestIssueTime).length;
  if (tied > 1) {
    notes.push(
      `${tied} advisories share the latest issue time; their order cannot be established.`
    );
  }
  return notes;
}

const issuedMs = (record: EventRecord) => issueTimeMs(record) ?? -Infinity;

/**
 * The forecast to open by default: the newest advisory, by valid issue time, whose run produced results. A newer
 * run that is still pending or failed never replaces a good one, so someone opening the dashboard lands on usable
 * figures (the run picker still lists the newer one and says what happened to it). Runs without a valid issue
 * time are never chosen over one that has it. When issue times tie, the country's own met service's track comes
 * first (TC03), then a fixed id order picks one so the choice does not depend on the order the API returned the
 * runs; that is a default, not a claim that it is the latest (see `advisoryOrderingNotes`).
 *
 * With a country's `trackSource.default` of "national", the country's newest usable track of that storm opens
 * instead whenever it has one, even when the regional centre's is more recent (see trackSource.ts).
 */
export function defaultForecastRecord(
  records: EventRecord[],
  policy?: TrackSourcePolicy
): EventRecord | undefined {
  const national = (record: EventRecord) =>
    policy ? isNationalAgency(record.trackAgency, policy) : false;
  const newestFirst = [...records].sort((a, b) => {
    const ta = issuedMs(a);
    const tb = issuedMs(b);
    if (ta !== tb) return tb > ta ? 1 : -1;
    const na = national(a);
    if (na !== national(b)) return na ? -1 : 1;
    return stableIdOrder(a.id, b.id);
  });
  const usable = (record: EventRecord) =>
    !record.modelRunStatus || record.modelRunStatus === 'complete';
  const pick = newestFirst.find(usable) ?? newestFirst[0];
  if (pick && policy?.default === 'national' && !national(pick)) {
    const storm = stormNameOf(pick).toLowerCase();
    const own = newestFirst.find(
      record => usable(record) && national(record) && stormNameOf(record).toLowerCase() === storm
    );
    if (own) return own;
  }
  return pick;
}

/**
 * Whether an event id names a mode's event (any forecast advisory, or the
 * assessment) rather than a filter the user applied. A shared link to an older
 * advisory carries that run's id in `events`, so every run counts.
 */
export function isModeEventId(
  id: string,
  runs: Pick<ForecastRun, 'id'>[],
  assessmentId?: string | null
): boolean {
  return id === assessmentId || runs.some(run => run.id === id);
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * How many advisories of the same storm were issued after `issuedAt` and have results. Counted from the
 * run list, which names every advisory, not from the figures loaded so far: a run's exposure is fetched
 * when it is opened, so counting loaded figures says "1 newer" however many there are.
 */
export function countNewerAdvisories(
  runs: Pick<ForecastRun, 'storm' | 'issuedAt' | 'status'>[],
  storm: string,
  issuedAt: string | null | undefined
): number {
  // A run with no usable issue time is neither newer nor older: it is not counted (TD-013)
  const since = issuedAt ? Date.parse(issuedAt) : NaN;
  if (Number.isNaN(since) || !storm) return 0;
  const wanted = storm.toLowerCase();
  return runs.filter(run => {
    if ((run.storm ?? '').toLowerCase() !== wanted) return false;
    if (run.status && run.status !== 'complete') return false;
    const issued = run.issuedAt === null ? Number.NaN : Date.parse(run.issuedAt);
    return !Number.isNaN(issued) && issued > since;
  }).length;
}

/** The storm's own name from an SPC track name such as "2026101718_Wati". */
export function stormNameOf(record: Pick<EventRecord, 'cycloneName' | 'name'>): string {
  return (record.cycloneName || record.name || '').replace(/^\d{8,12}_/, '').trim();
}

/**
 * Whether the post-event assessment on screen is for an older storm than the
 * forecast: the forecast is for a storm that has no assessment yet. Without
 * saying so, Assessment silently shows an old cyclone beside a live forecast.
 */
export function assessmentGap(
  forecast: EventRecord | null | undefined,
  assessment: EventRecord | null | undefined
): { forecastStorm: string; assessmentName: string } | null {
  if (!forecast || !assessment || assessment.isForecast) return null;
  const storm = stormNameOf(forecast);
  if (!storm) return null;
  const assessmentText = [assessment.name, assessment.cycloneName, ...(assessment.aliases ?? [])]
    .join(' ')
    .toLowerCase();
  if (assessmentText.includes(storm.toLowerCase())) return null;
  const forecastMs = Date.parse(forecast.date || '');
  const assessmentMs = Date.parse(assessment.date || '');
  if (Number.isNaN(forecastMs) || Number.isNaN(assessmentMs)) return null;
  // A storm's assessment follows within weeks; a gap of over a month is a different storm
  if (forecastMs - assessmentMs < 30 * DAY_MS) return null;
  return { forecastStorm: storm, assessmentName: assessment.name };
}

/**
 * A storm with an advisory this recent is still active; older ones are past storms, and with none active the
 * dashboard says "No active cyclone" (TC12). One limit for the landing card, storm picker, badge and banner.
 * 48 h is provisional until the countries agree it: long enough that a late advisory (normally every 6 h)
 * does not end a storm early, short enough that a finished storm stops looking current within two days.
 */
export const STORM_ACTIVE_WITHIN_HOURS = 48;

/**
 * The active limit for a country: its `stormActiveWithinHours` in config/countries, else the provisional 48 h.
 * With no country given, the country page being shown (none on the landing page or in tests: 48 h).
 */
export function stormActiveWithinHours(countryCode?: string | null): number {
  const code = countryCode ?? useDisplayPrefsStore.getState().country;
  // Optional in the schema, so a country that sets none has no such key in its generated type
  const country = getCountryByCode(code) as { stormActiveWithinHours?: number } | null;
  return country?.stormActiveWithinHours ?? STORM_ACTIVE_WITHIN_HOURS;
}

export interface StormGroup {
  storm: string;
  /** Newest advisory first */
  runs: ForecastRun[];
  /** The newest valid issue time of the storm, or null when none of its advisories has one */
  newestIssuedAt: string | null;
  active: boolean;
}

const runStorm = (run: ForecastRun) =>
  run.storm ?? stormNameOf({ cycloneName: run.cycloneName, name: '' });

/**
 * The advisories grouped by storm: active storms first (newest advisory first),
 * then past storms. One storm with 20 advisories and a second storm running at
 * the same time stay two lists instead of one interleaved list of 24.
 */
export function groupForecastRuns(
  runs: ForecastRun[],
  now: number = Date.now(),
  activeWithinHours: number = stormActiveWithinHours()
): StormGroup[] {
  const byStorm = new Map<string, ForecastRun[]>();
  for (const run of runs) {
    const key = runStorm(run).toLowerCase();
    byStorm.set(key, [...(byStorm.get(key) ?? []), run]);
  }
  const ms = (iso: string | null) => {
    if (iso === null) return -Infinity;
    const parsed = Date.parse(iso);
    return Number.isNaN(parsed) ? -Infinity : parsed;
  };
  const groups = Array.from(byStorm.values()).map(group => {
    // Newest valid issue time first; runs with none last; ties in a fixed id order (not the order they arrived)
    const sorted = [...group].sort((a, b) => {
      const ta = ms(a.issuedAt);
      const tb = ms(b.issuedAt);
      return ta === tb ? stableIdOrder(a.id, b.id) : tb > ta ? 1 : -1;
    });
    const newest = ms(sorted[0].issuedAt);
    return {
      storm: runStorm(sorted[0]),
      runs: sorted,
      newestIssuedAt: Number.isFinite(newest) ? sorted[0].issuedAt : null,
      active: Number.isFinite(newest) && now - newest <= activeWithinHours * 3_600_000,
    };
  });
  return groups.sort(
    (a, b) =>
      Number(b.active) - Number(a.active) ||
      ms(b.newestIssuedAt) - ms(a.newestIssuedAt) ||
      a.storm.localeCompare(b.storm)
  );
}

/** The advisory to open when a storm is chosen: its newest one that has results. */
export function newestUsableRun(group: StormGroup): ForecastRun {
  return group.runs.find(run => !run.status || run.status === 'complete') ?? group.runs[0];
}
