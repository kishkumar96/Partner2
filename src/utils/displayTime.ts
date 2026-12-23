import { useDisplayPrefsStore, type TimeZoneMode } from '@/stores/displayPrefsStore';
import { formatUtcDateTime } from '@/utils/formatters';
import { COUNTRY_TIME_ZONES, timeZoneName } from '@/utils/trackTimeLabels';
import type { CountryCode } from '@/config/registry';

/**
 * Times as the country's own officers read them by default (TC08): "2026-10-18 05:00 UTC+11", the zone always
 * written beside the time so it is never confused with the UTC the advisories are issued in. In UTC mode, or
 * outside a country page, the UTC form ("2026-10-17 18:00 UTC").
 */
export function formatDisplayDateTime(
  value: string | number | Date | null | undefined,
  mode: TimeZoneMode = useDisplayPrefsStore.getState().timeZoneMode,
  country: CountryCode | null = useDisplayPrefsStore.getState().country
): string {
  if (value == null || value === '') return '';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const timeZone = country ? COUNTRY_TIME_ZONES[country] : undefined;
  if (mode === 'utc' || !country || !timeZone) return formatUtcDateTime(date);
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(date)
      .map(part => [part.type, part.value])
  );
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute} ${timeZoneName('local', country, date)}`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * A short advisory time, "18 Oct 23:00 UTC+11" in the country's own time by default, "18 Oct 12:00 UTC" in UTC
 * mode or outside a country page. Empty when the value is not a time.
 */
export function formatDisplayStamp(
  value: string | number | Date | null | undefined,
  mode: TimeZoneMode = useDisplayPrefsStore.getState().timeZoneMode,
  country: CountryCode | null = useDisplayPrefsStore.getState().country
): string {
  if (value == null || value === '') return '';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const timeZone = country ? COUNTRY_TIME_ZONES[country] : undefined;
  if (mode === 'utc' || !country || !timeZone) {
    return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${date.toISOString().slice(11, 16)} UTC`;
  }
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone,
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(date)
      .map(part => [part.type, part.value])
  );
  return `${parts.day} ${parts.month} ${parts.hour}:${parts.minute} ${timeZoneName('local', country, date)}`;
}

/** True when times are shown in the country's own zone rather than UTC */
export function showsLocalTime(): boolean {
  const { timeZoneMode, country } = useDisplayPrefsStore.getState();
  return timeZoneMode === 'local' && country !== null;
}

/** The time zone in use, re-rendering the caller when it is switched */
export function useDisplayTimeZone(): { mode: TimeZoneMode; country: CountryCode | null } {
  const mode = useDisplayPrefsStore(state => state.timeZoneMode);
  const country = useDisplayPrefsStore(state => state.country);
  return { mode, country };
}
