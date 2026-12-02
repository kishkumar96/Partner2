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
