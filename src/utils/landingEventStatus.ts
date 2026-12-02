import { newestAdvisoryState, type NewestAdvisoryState } from '@/utils/advisoryWording';

const DAY_MS = 24 * 3600 * 1000;

export interface LandingEventStatus {
  /** What the date on the card is, so it is never "a date of something" */
  dateLabel: string;
  /** "3 days ago"; null when there is no date to age */
  age: string | null;
  /** Forecasts only: current/overdue/quiet by the one advisory-age rule; null for other kinds */
  state: NewestAdvisoryState | null;
  /** Set when a forecast has gone quiet, or has no issue time: what the dashboard cannot vouch for */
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
 * never says "active": the dashboard only knows what it has received. A forecast is dated by its advisory issue
 * time and nothing else: with none, the event's date is NOT used in its place (TD-013), and the card says the
 * issue time is unavailable.
 */
export function landingEventStatus(
  event: { date: string; eventKind?: string; isForecast?: boolean; trackIssuedTime?: string },
  now: number = Date.now()
): LandingEventStatus {
  const isForecast = event.eventKind === 'forecast' || (!event.eventKind && event.isForecast);
  if (!isForecast) {
    return {
      dateLabel: event.eventKind === 'scenario' ? 'Scenario date' : 'Event date',
      age: ageLabel(event.date, now),
      state: null,
      note: null,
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
    };
  }
  const state = newestAdvisoryState((now - ms) / 3_600_000);
  return {
    dateLabel: 'Latest advisory issued',
    age: ageLabel(issued as string, now),
    state,
    note: state === 'current' ? null : 'No newer advisory received',
  };
}
