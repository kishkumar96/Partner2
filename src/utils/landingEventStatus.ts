import { newestAdvisoryState, type NewestAdvisoryState } from '@/utils/advisoryWording';

const DAY_MS = 24 * 3600 * 1000;

export interface LandingEventStatus {
  /** What the date on the card is, so it is never "a date of something" */
  dateLabel: string;
  /** "3 days ago"; null when the date cannot be read */
  age: string | null;
  /** Forecasts only: current/overdue/quiet by the one advisory-age rule; null for other kinds */
  state: NewestAdvisoryState | null;
  /** Set when a forecast has gone quiet: the dashboard has received nothing newer */
  note: string | null;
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
 * forecasts says when nothing newer has been received, using the same rule as the banner and map line. It
 * never says "active": the dashboard only knows what it has received.
 */
export function landingEventStatus(
  event: { date: string; eventKind?: string; isForecast?: boolean; trackIssuedTime?: string },
  now: number = Date.now()
): LandingEventStatus {
  const isForecast = event.eventKind === 'forecast' || (!event.eventKind && event.isForecast);
  // A forecast is dated by its advisory issue time: `date` is a whole day and can fall after the issue.
  const when = isForecast && event.trackIssuedTime ? event.trackIssuedTime : event.date;
  const age = ageLabel(when, now);
  if (!isForecast) {
    return {
      dateLabel: event.eventKind === 'scenario' ? 'Scenario date' : 'Event date',
      age,
      state: null,
      note: null,
    };
  }
  const ms = Date.parse(when);
  const hours = Number.isNaN(ms) ? null : (now - ms) / 3600000;
  const state = newestAdvisoryState(hours);
  return {
    dateLabel: event.trackIssuedTime ? 'Latest advisory issued' : 'Latest advisory received',
    age,
    state,
    note: state === 'current' ? null : 'No newer advisory received',
  };
}
