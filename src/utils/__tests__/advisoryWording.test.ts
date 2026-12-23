import {
  newestAdvisoryState,
  newestBadgeLabel,
  noNewerParts,
  noNewerSentence,
} from '../advisoryWording';
import type { AdvisoryStatus } from '../forecastInsight';
import { mapStatusLine } from '../advisoryWording';
import { STORM_ACTIVE_WITHIN_HOURS, groupForecastRuns } from '../forecastRuns';
import { STALE_AFTER_HOURS } from '../forecastBriefing';

describe('newestAdvisoryState', () => {
  it('is current up to the banner’s own 12 hours, overdue after, quiet after 48', () => {
    expect(STALE_AFTER_HOURS).toBe(12);
    expect(STORM_ACTIVE_WITHIN_HOURS).toBe(48);
    expect(newestAdvisoryState(0)).toBe('current');
    expect(newestAdvisoryState(12)).toBe('current');
    expect(newestAdvisoryState(12.01)).toBe('overdue');
    expect(newestAdvisoryState(48)).toBe('overdue');
    expect(newestAdvisoryState(48.01)).toBe('quiet');
    expect(newestAdvisoryState(24 * 30)).toBe('quiet');
  });

  it('treats an age it does not know as overdue: it cannot call it current', () => {
    expect(newestAdvisoryState(null)).toBe('overdue');
    expect(newestAdvisoryState(undefined)).toBe('overdue');
    expect(newestAdvisoryState(Number.NaN)).toBe('overdue');
  });
});

describe('the wording', () => {
  it('keeps "Latest" until the quiet is long, then says "Last received"', () => {
    expect(newestBadgeLabel(1)).toBe('Latest');
    expect(newestBadgeLabel(48)).toBe('Latest');
    expect(newestBadgeLabel(49)).toBe('Last received');
  });

  it('says what is known, then what it cannot know, then what to do: never "check for newer"', () => {
    const overdue = noNewerParts(30, '18 Nov 18:00 UTC', '1 day ago');
    expect(overdue.headline).toBe('No newer advisory received since 18 Nov 18:00 UTC (1 day ago)');
    expect(overdue.detail).toBe('Confirm with the issuing agency before acting.');
    const quiet = noNewerParts(120, '18 Nov 18:00 UTC', '5 days ago');
    expect(quiet.headline).toBe('No active cyclone');
    expect(quiet.detail).toBe(
      'Last advisory received 18 Nov 18:00 UTC (5 days ago). If a storm is approaching, confirm with the issuing agency.'
    );
    expect(noNewerSentence(120, '18 Nov 18:00 UTC', '5 days ago')).not.toMatch(/check for/i);
  });

  it('copes with an advisory time it does not have', () => {
    expect(noNewerSentence(null, null, undefined)).toBe(
      'No newer advisory received. Confirm with the issuing agency before acting.'
    );
  });
});

describe('the storm picker, the badge and the wording cannot disagree', () => {
  const NOW = Date.parse('2026-11-23T12:00:00Z');
  const group = (hoursAgo: number) =>
    groupForecastRuns(
      [
        {
          id: 'x',
          storm: 'Xavier',
          issuedAt: new Date(NOW - hoursAgo * 3_600_000).toISOString(),
          isLatest: true,
        },
      ],
      NOW
    )[0];

  it.each([1, 11, 13, 30, 47, 49, 71, 73, 100, 500])(
    'at %s hours: "past" in the picker exactly when the badge says "Last received"',
    hours => {
      const past = !group(hours).active;
      expect(past).toBe(newestBadgeLabel(hours) === 'Last received');
      expect(past).toBe(newestAdvisoryState(hours) === 'quiet');
    }
  );
});

describe('mapStatusLine', () => {
  const at = (kind: AdvisoryStatus['kind'], hours: number, newer: AdvisoryStatus['newer'] = null) =>
    ({
      kind,
      issuedAt: '2026-11-18T18:00:00Z',
      age: { hours, label: `${hours} hours ago`, stale: hours > 12 },
      newer,
    }) as AdvisoryStatus;

  it('says nothing without an issue time', () => {
    expect(mapStatusLine(null)).toBeNull();
    expect(mapStatusLine({ ...at('latest', 1), issuedAt: null })).toBeNull();
  });

  it('calls a fresh newest advisory just an advisory', () => {
    expect(mapStatusLine(at('latest', 3))).toBe('Advisory issued 18 Nov 18:00 UTC (3 hours ago)');
  });

  it('says no newer advisory between 12 and 24 h, without the unverified note', () => {
    expect(mapStatusLine(at('latest-aging', 14))).toBe(
      'No newer advisory · issued 18 Nov 18:00 UTC (14 hours ago)'
    );
  });

  it('says "No active cyclone" with the last advisory, and that priorities may be out of date, past 48 h', () => {
    expect(mapStatusLine(at('latest-aging', 96))).toBe(
      'No active cyclone · last advisory issued 18 Nov 18:00 UTC (96 hours ago) · priorities may be out of date'
    );
    expect(mapStatusLine(at('latest-aging', 30))).toContain('priorities may be out of date');
  });

  it('names an older advisory and how many are newer', () => {
    expect(mapStatusLine(at('older', 100, { issuedAt: '2026-11-19T00:00:00Z', count: 2 }))).toBe(
      'Older advisory · issued 18 Nov 18:00 UTC (100 hours ago), 2 newer'
    );
  });
});
