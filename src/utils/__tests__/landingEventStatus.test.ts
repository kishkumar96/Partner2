import { landingEventStatus, ageLabel } from '../landingEventStatus';

const now = Date.parse('2026-12-02T12:00:00Z');

describe('landingEventStatus', () => {
  it('flags a 14-day-old forecast as having nothing newer, without calling it active', () => {
    const s = landingEventStatus({ date: '2026-11-18', eventKind: 'forecast' }, now);
    expect(s.state).toBe('quiet');
    expect(s.note).toBe('No newer advisory received');
    expect(s.dateLabel).toBe('Latest advisory received');
    expect(s.age).toBe('14 days ago');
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
    expect(landingEventStatus({ date: '2026-12-02', eventKind: 'forecast' }, now).note).toBeNull();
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
