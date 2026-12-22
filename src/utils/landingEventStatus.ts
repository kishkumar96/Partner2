import {
  NO_ACTIVE_CYCLONE,
  newestAdvisoryState,
  type NewestAdvisoryState,
} from '@/utils/advisoryWording';
import { stormActiveWithinHours } from '@/utils/forecastRuns';

const DAY_MS = 24 * 3600 * 1000;

export interface LandingEventStatus {
  /** What the date on the card is, so it is never "a date of something" */
  dateLabel: string;
  /** "3 days ago"; null when there is no date to age */
  age: string | null;
  /** Forecasts only: current/overdue/quiet by the one advisory-age rule; null for other kinds */
  state: NewestAdvisoryState | null;
  /** Set when a forecast is overdue, or has no issue time: what the dashboard cannot vouch for */
  note: string | null;
  /** "No active cyclone" once the newest forecast is past the active limit; the storm is then a past one (TC12) */
  headline: string | null;
}

export function ageLabel(date: string, now: number): string | null {
  const ms = Date.parse(date);
  if (Number.isNaN(ms)) return null;
  const days = Math.floor((now - ms) / DAY_MS);
  if (days < 1) return 'today';
  if (days < 365) return days === 1 ? '1 day ago' : `${days} days ago`;
  const years = Math.floor(days / 365);
  return years === 1 ? '1 year ago' : `${years} years ago`;
}

/**
 * Landing-card wording for a country's newest event. It states what the date is and how old it is, and for
 * forecasts says when nothing newer has been received, using the same rule as the banner and map line. Once
 * the newest advisory is older than the active limit it says "No active cyclone" and shows the storm as a past
 * one, with its last advisory time (TC12); it never calls a storm active. A forecast is dated by its advisory issue
 * time and nothing else: with none, the event's date is NOT used in its place (TD-013), and the card says the
 * issue time is unavailable.
 */
export function landingEventStatus(
  event: { date: string; eventKind?: string; isForecast?: boolean; trackIssuedTime?: string },
  now: number = Date.now(),
  /** The landing page shows every country, so each card says whose limit applies */
  countryCode?: string
): LandingEventStatus {
  const isForecast = event.eventKind === 'forecast' || (!event.eventKind && event.isForecast);
  if (!isForecast) {
    return {
      dateLabel: event.eventKind === 'scenario' ? 'Scenario date' : 'Event date',
      age: ageLabel(event.date, now),
      state: null,
      note: null,
      headline: null,
    };
  }
  const issued = event.trackIssuedTime;
  const ms = typeof issued === 'string' && issued.trim() !== '' ? Date.parse(issued) : Number.NaN;
  if (Number.isNaN(ms)) {
    return {
      dateLabel: 'Advisory issue time unavailable',
      age: null,
      state: null,
      note: 'Cannot tell whether this is the latest advisory or how old it is',
      headline: null,
    };
  }
  const state = newestAdvisoryState(
    (now - ms) / 3_600_000,
    undefined,
    stormActiveWithinHours(countryCode)
  );
  if (state === 'quiet') {
    return {
      dateLabel: 'Last advisory issued',
      age: ageLabel(issued as string, now),
      state,
      note: null,
      headline: NO_ACTIVE_CYCLONE,
    };
  }
  return {
    dateLabel: 'Latest advisory issued',
    age: ageLabel(issued as string, now),
    state,
    note: state === 'current' ? null : 'No newer advisory received',
    headline: null,
  };
}
