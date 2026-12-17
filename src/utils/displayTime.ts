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

/** The time zone in use, re-rendering the caller when it is switched */
export function useDisplayTimeZone(): { mode: TimeZoneMode; country: CountryCode | null } {
  const mode = useDisplayPrefsStore(state => state.timeZoneMode);
  const country = useDisplayPrefsStore(state => state.country);
  return { mode, country };
}
