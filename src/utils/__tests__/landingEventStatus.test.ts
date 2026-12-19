import { landingEventStatus, ageLabel } from '../landingEventStatus';

const now = Date.parse('2026-12-02T12:00:00Z');

describe('landingEventStatus', () => {
  it('says "No active cyclone" for a 14-day-old forecast and dates its last advisory (TC12)', () => {
    const s = landingEventStatus(
      { date: '2026-11-18', trackIssuedTime: '2026-11-18T12:00:00Z', eventKind: 'forecast' },
      now
    );
    expect(s.state).toBe('quiet');
    expect(s.headline).toBe('No active cyclone');
    expect(s.note).toBeNull();
    expect(s.dateLabel).toBe('Last advisory issued');
    expect(s.age).toBe('14 days ago');
  });
  it('still calls a 30-hour-old forecast the latest, with nothing newer received', () => {
    const s = landingEventStatus(
      { date: '2026-12-01', trackIssuedTime: '2026-12-01T06:00:00Z', eventKind: 'forecast' },
      now
    );
    expect(s).toMatchObject({
      state: 'overdue',
      headline: null,
      note: 'No newer advisory received',
      dateLabel: 'Latest advisory issued',
    });
  });
  it('dates a forecast by its issue time, not the whole-day record date', () => {
    const s = landingEventStatus(
      { date: '2026-11-19', trackIssuedTime: '2026-11-18T18:00:00Z', eventKind: 'forecast' },
      Date.parse('2026-11-19T07:00:00Z')
    );
    expect(s.dateLabel).toBe('Latest advisory issued');
    expect(s.state).toBe('overdue'); // 13 h since issue; the record date's midnight would say 7 h
    expect(s.age).toBe('today');
  });
  it('uses years for old events', () => {
    expect(ageLabel('2023-10-23', now)).toBe('3 years ago');
  });
  it('adds no note to a fresh forecast', () => {
    expect(
      landingEventStatus(
        { date: '2026-12-02', trackIssuedTime: '2026-12-02T06:00:00Z', eventKind: 'forecast' },
        now
      ).note
    ).toBeNull();
  });
  it('says the issue time is unavailable, and does not use the event date, when a forecast has none (TD-013)', () => {
    for (const trackIssuedTime of [undefined, '', '   ', 'garbage']) {
      const s = landingEventStatus(
        { date: '2026-12-02', trackIssuedTime, eventKind: 'forecast' },
        now
      );
      expect(s).toEqual({
        dateLabel: 'Advisory issue time unavailable',
        age: null,
        state: null,
        note: 'Cannot tell whether this is the latest advisory or how old it is',
        headline: null,
      });
    }
  });
  it('labels post-disaster and scenario dates without a freshness note', () => {
    const post = landingEventStatus({ date: '2023-10-23', eventKind: 'observed' }, now);
    expect(post).toMatchObject({ dateLabel: 'Event date', state: null, note: null });
    expect(landingEventStatus({ date: '2024-01-01', eventKind: 'scenario' }, now).dateLabel).toBe(
      'Scenario date'
    );
  });
  it('handles unreadable dates', () => {
    expect(ageLabel('nope', now)).toBeNull();
  });
});
