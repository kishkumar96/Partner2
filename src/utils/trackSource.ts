/**
 * Whose forecast track a storm opens on (TC03).
 *
 * A storm's track can come from the regional centre (RSMC Nadi) and, for a country whose met service publishes
 * its own and is connected, from that service too. Not every country will publish one, and none is connected
 * yet, so the regional track is the normal case. The rule:
 *
 *   only one agency's tracks      that agency's newest advisory opens
 *   both, default "newest"        the most recent advisory, whoever issued it; on the same issue time, the country's
 *   both, default "national"      the country's newest advisory, even when the regional one is more recent
 *
 * Either way the other agency's track is drawn beside it (see `otherAgencyTrack` in advisoryReleases.ts).
 * A country chooses in config/countries (`trackSource`); without a setting the default is "newest".
 */
import { getCountryByCode } from '@/config/registry';

export type TrackDefault = 'newest' | 'national';

export interface TrackSourcePolicy {
  default: TrackDefault;
  /** How the country's own met service is named in `issued_agency`, lower-cased; empty when it has none */
  nationalAgencies: string[];
}

type WithTrackSource = {
  trackSource?: { nationalAgencies: readonly string[]; default?: TrackDefault };
};

export function trackSourcePolicy(countryCode: string | null | undefined): TrackSourcePolicy {
  // Optional in the schema, so a country that sets none has no such key in its generated type
  const config = (getCountryByCode(countryCode) as WithTrackSource | null)?.trackSource;
  return {
    default: config?.default ?? 'newest',
    nationalAgencies: (config?.nationalAgencies ?? []).map(name => name.trim().toLowerCase()),
  };
}

/** Whether a track was issued by the country's own met service, by its recorded agency */
export function isNationalAgency(
  agency: string | null | undefined,
  policy: TrackSourcePolicy
): boolean {
  const name = (agency ?? '').trim().toLowerCase();
  return name !== '' && policy.nationalAgencies.includes(name);
}
