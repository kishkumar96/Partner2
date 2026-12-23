import { STALE_AFTER_HOURS } from '@/utils/forecastBriefing';
import { stormActiveWithinHours } from '@/utils/forecastRuns';
import type { AdvisoryStatus } from '@/utils/forecastInsight';
import { utcStamp } from '@/utils/forecastInsight';
import { defaultThresholds } from '@/utils/responsePriority';

/**
 * What to call the newest advisory of a storm, from how old it is: one rule, so the storm picker, the
 * "Latest" badge and the banner can never disagree.
 *
 * They used to. A storm was "past" after 72 hours, the newest advisory was "Latest" however old, and the
 * banner told people to "check for newer" after 12: so a storm five days quiet was past, latest and possibly
 * superseded all at once. The dashboard can only know what it has received, so it says that, and says when
 * the quiet has gone on long enough to call the storm over. It cannot tell a finished storm from a feed
 * that has stopped, so "No active cyclone" always comes with the last advisory's time and a line to confirm.
 *
 *   up to 12 h        current  the newest advisory, nothing to add (12 h is when the banner has always appeared)
 *   12 h to 48 h      overdue  still the newest, but nothing newer has come in
 *   over 48 h         quiet    "No active cyclone": the storm is a past one, its advisory "Last received" (TC12)
 *
 * 48 h is the default; a country's `stormActiveWithinHours` in config/countries replaces it.
 *
 * Separate rule, not changed here: priorities are greyed out after 24 h (responsePriority staleAfterHours).
 */
export type NewestAdvisoryState = 'current' | 'overdue' | 'quiet';

/** What the dashboard says once the newest advisory of every storm is older than the active limit (TC12) */
export const NO_ACTIVE_CYCLONE = 'No active cyclone';

export function newestAdvisoryState(
  hours: number | null | undefined,
  staleAfterHours: number = STALE_AFTER_HOURS,
  activeWithinHours: number = stormActiveWithinHours()
): NewestAdvisoryState {
  if (hours === null || hours === undefined || !Number.isFinite(hours)) return 'overdue';
  if (hours > activeWithinHours) return 'quiet';
  return hours > staleAfterHours ? 'overdue' : 'current';
}

/** The badge on a storm's newest advisory: "Latest" until the quiet is long enough to say "Last received" */
export function newestBadgeLabel(hours: number | null | undefined): 'Latest' | 'Last received' {
  return newestAdvisoryState(hours) === 'quiet' ? 'Last received' : 'Latest';
}

/**
 * What to say about a newest advisory that is not current, in two parts: what the dashboard knows ("nothing
 * newer has come in"), then the limit of that and the action it cannot take for you.
 */
export function noNewerParts(
  hours: number | null | undefined,
  issued: string | null,
  age: string | undefined
): { headline: string; detail: string } {
  const when = issued ? `${issued}${age ? ` (${age})` : ''}` : '';
  if (newestAdvisoryState(hours) === 'quiet') {
    return {
      headline: NO_ACTIVE_CYCLONE,
      detail: `${when ? `Last advisory received ${when}. ` : ''}If a storm is approaching, confirm with the issuing agency.`,
    };
  }
  return {
    headline: `No newer advisory received${when ? ` since ${when}` : ''}`,
    detail: 'Confirm with the issuing agency before acting.',
  };
}

export function noNewerSentence(
  hours: number | null | undefined,
  issued: string | null,
  age: string | undefined
): string {
  const { headline, detail } = noNewerParts(hours, issued, age);
  return `${headline}. ${detail}`;
}

/**
 * One line for the map saying which advisory is drawn and whether to rely on its priorities, so a screenshot
 * of the map alone cannot pass an old advisory off as current. Null when there is no status to report.
 */
export function mapStatusLine(status: AdvisoryStatus | null | undefined): string | null {
  if (status?.kind === 'unknown-time')
    return 'Advisory issue time unavailable · priorities may be out of date';
  if (!status || !status.issuedAt) return null;
  const issued = utcStamp(status.issuedAt);
  const age = status.age?.label;
  const when = `issued ${issued}${age ? ` (${age})` : ''}`;
  if (status.kind === 'older') {
    const newer = status.newer ? `, ${status.newer.count} newer` : '';
    return `Older advisory · ${when}${newer}`;
  }
  const unverified =
    status.age !== null && status.age.hours > defaultThresholds().staleAfterHours
      ? ' · priorities may be out of date'
      : '';
  if (status.kind === 'latest-aging') {
    if (newestAdvisoryState(status.age?.hours) === 'quiet')
      return `${NO_ACTIVE_CYCLONE} · last advisory ${when}${unverified}`;
    return `No newer advisory · ${when}${unverified}`;
  }
  return `Advisory ${when}`;
}
