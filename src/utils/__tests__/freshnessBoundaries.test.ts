/**
 * The advisory freshness policy, tested at its exact boundaries (TD-002, P0).
 *
 *   12 h  feed freshness      "No newer advisory received"   (strictly more than 12 h)
 *   24 h  priority validity   priorities shown Grey          (strictly more than 24 h; tested in responsePriority.rules)
 *   48 h  no active cyclone   storm moves to past events     (strictly more than 48 h; TC12, cut-off provisional)
 *
 * These are application policy, not meteorological standards, and none of them says a cyclone is active or a
 * forecast valid. The tests fix the numbers and the strictness so a change to either is deliberate.
 */
import { advisoryAge, STALE_AFTER_HOURS } from '../forecastBriefing';
import { advisoryFreshness } from '../forecastBrief';
import { newestAdvisoryState, newestBadgeLabel, noNewerSentence } from '../advisoryWording';
import { STORM_ACTIVE_WITHIN_HOURS } from '../forecastRuns';
import { defaultThresholds } from '../responsePriority';
import { landingEventStatus } from '../landingEventStatus';

const HOUR = 3_600_000;
const ISSUED = '2026-11-18T18:00:00Z';
const after = (hours: number) => Date.parse(ISSUED) + hours * HOUR;

describe('the three thresholds', () => {
  it('are 12, 24 and 48 hours, in that order', () => {
    expect(STALE_AFTER_HOURS).toBe(12);
    expect(defaultThresholds().staleAfterHours).toBe(24);
    expect(STORM_ACTIVE_WITHIN_HOURS).toBe(48);
    // the feed warning comes first, then priorities go Grey, then "No active cyclone"
    expect(STALE_AFTER_HOURS).toBeLessThan(defaultThresholds().staleAfterHours);
    expect(defaultThresholds().staleAfterHours).toBeLessThan(STORM_ACTIVE_WITHIN_HOURS);
  });
});

describe('newestAdvisoryState (12 h and 48 h)', () => {
  it.each([
    [0, 'current'],
    [11.99, 'current'],
    [12, 'current'], // strictly more than 12 h
    [12.01, 'overdue'],
    [47.99, 'overdue'],
    [48, 'overdue'], // strictly more than 48 h
    [48.01, 'quiet'],
    [10_000, 'quiet'],
    [-5, 'current'], // a future-dated advisory is not stale
  ] as Array<[number, string]>)('%s h is %s', (hours, state) => {
    expect(newestAdvisoryState(hours)).toBe(state);
  });

  it('cannot tell the age from null, undefined or NaN, so it does not call the advisory current', () => {
    for (const bad of [null, undefined, Number.NaN, Infinity]) {
      expect(newestAdvisoryState(bad as number)).toBe('overdue');
    }
  });

  it('labels the newest advisory "Latest" until the quiet state, then "Last received"', () => {
    expect(newestBadgeLabel(48)).toBe('Latest');
    expect(newestBadgeLabel(48.01)).toBe('Last received');
    expect(newestBadgeLabel(1)).toBe('Latest');
  });

  it('says "No active cyclone" only in the quiet state, with the last advisory, and always says to confirm', () => {
    const overdue = noNewerSentence(40, '18 Nov 18:00 UTC', '1 day ago');
    const quiet = noNewerSentence(100, '18 Nov 18:00 UTC', '4 days ago');
    expect(overdue).not.toContain('No active cyclone');
    expect(overdue).toContain('No newer advisory received since 18 Nov 18:00 UTC');
    expect(overdue).toContain('Confirm with the issuing agency before acting.');
    expect(quiet).toMatch(/^No active cyclone\. /);
    expect(quiet).toContain('Last advisory received 18 Nov 18:00 UTC (4 days ago)');
    expect(quiet).toContain('confirm with the issuing agency');
  });
});

describe('advisoryAge (the 12 h stale flag and its wording)', () => {
  it('flags only strictly more than 12 hours', () => {
    expect(advisoryAge(ISSUED, after(12))?.stale).toBe(false);
    expect(advisoryAge(ISSUED, after(12.0001))?.stale).toBe(true);
  });

  it.each([
    [0.5, 'less than an hour ago'],
    [1, '1 hour ago'],
    [2, '2 hours ago'],
    [47.99, '47 hours ago'],
    [48, '2 days ago'],
    [24 * 13, '13 days ago'],
    [24 * 59.99, '59 days ago'],
    [24 * 60, '2 months ago'],
    [-10, 'less than an hour ago'], // never a negative age
  ] as Array<[number, string]>)('%s h reads "%s"', (hours, label) => {
    expect(advisoryAge(ISSUED, after(hours))?.label).toBe(label);
  });

  it('has no age when there is no usable issue time', () => {
    for (const bad of [undefined, null, '', 'not a date']) {
      expect(advisoryAge(bad as string, after(1))).toBeNull();
    }
  });
});

describe('advisoryFreshness, as printed on the map image and the brief', () => {
  it('is "latest known" up to 12 h and a warning after, never claiming the storm is active or valid', () => {
    const fresh = advisoryFreshness(ISSUED, after(12));
    const old = advisoryFreshness(ISSUED, after(12.01));
    expect(fresh.kind).toBe('latest-known');
    expect(old.kind).toBe('old');
    for (const f of [fresh, old]) expect(f.text).not.toMatch(/\bactive\b|\bvalid\b/i);
    expect(old.text).toMatch(
      /^ADVISORY ISSUED .* AGO: a newer advisory may be available; check before acting\.$/
    );
  });

  it('puts "superseded" first, whatever the age, so an old run exported today never reads as the latest', () => {
    expect(advisoryFreshness(ISSUED, after(0.5), 'superseded').kind).toBe('superseded');
    expect(advisoryFreshness(ISSUED, after(0.5), 'SUPERSEDED').kind).toBe('superseded');
    expect(advisoryFreshness(ISSUED, after(0.5), 'complete').kind).toBe('latest-known');
  });

  it('says plainly when the time is unknown', () => {
    expect(advisoryFreshness(undefined, after(1)).kind).toBe('unknown');
    expect(advisoryFreshness('garbage', after(1)).kind).toBe('unknown');
  });
});

describe('the landing card applies the same policy to the advisory issue time', () => {
  const card = (hours: number, over = {}) =>
    landingEventStatus(
      { date: '2026-11-18', trackIssuedTime: ISSUED, eventKind: 'forecast', ...over },
      after(hours)
    );

  it('shows no warning up to 12 h, "No newer advisory received" up to 48 h, then "No active cyclone"', () => {
    expect(card(12).note).toBeNull();
    for (const h of [12.01, 30, 48]) {
      expect(card(h).note).toBe('No newer advisory received');
      expect(card(h).headline).toBeNull();
    }
    for (const h of [48.01, 72, 500]) {
      expect(card(h)).toMatchObject({
        headline: 'No active cyclone',
        note: null,
        dateLabel: 'Last advisory issued',
      });
    }
  });

  it('carries the three states from the shared rule', () => {
    expect([card(1).state, card(30).state, card(100).state]).toEqual([
      'current',
      'overdue',
      'quiet',
    ]);
  });

  it('uses the issue time, not the whole-day record date, when both exist', () => {
    // the record date (18 Nov, midnight) is 18 h before the issue time (18:00): 6 h after issue it must be "current"
    expect(card(6).state).toBe('current');
  });

  it('never falls back to the record date: with no issue time the card says so', () => {
    const result = landingEventStatus(
      { date: '2026-11-18', eventKind: 'forecast' },
      Date.parse('2026-11-18T00:00:00Z') + 13 * HOUR
    );
    expect(result.state).toBeNull();
    expect(result.dateLabel).toBe('Advisory issue time unavailable');
    expect(result.age).toBeNull();
  });

  it('gives post-disaster and scenario cards a date label and an age, never a freshness state', () => {
    const observed = landingEventStatus({ date: '2023-10-23', eventKind: 'observed' }, after(0));
    const scenario = landingEventStatus({ date: '2024-01-01', eventKind: 'scenario' }, after(0));
    expect(observed).toMatchObject({ dateLabel: 'Event date', state: null, note: null });
    expect(scenario).toMatchObject({ dateLabel: 'Scenario date', state: null, note: null });
  });

  it('has no age for an unreadable date, and treats an event flagged only isForecast as a forecast', () => {
    expect(landingEventStatus({ date: 'nope', eventKind: 'observed' }, after(0)).age).toBeNull();
    expect(
      landingEventStatus(
        { date: '2026-11-18', trackIssuedTime: ISSUED, isForecast: true },
        after(30)
      ).note
    ).toBe('No newer advisory received');
  });

  it('reads years for old events', () => {
    expect(
      landingEventStatus(
        { date: '2023-10-23', eventKind: 'observed' },
        Date.parse('2026-12-02T00:00:00Z')
      ).age
    ).toBe('3 years ago');
    expect(
      landingEventStatus(
        { date: '2025-12-02', eventKind: 'observed' },
        Date.parse('2026-12-02T00:00:00Z')
      ).age
    ).toBe('1 year ago');
    expect(
      landingEventStatus(
        { date: '2026-12-01', eventKind: 'observed' },
        Date.parse('2026-12-02T00:00:00Z')
      ).age
    ).toBe('1 day ago');
  });
});
