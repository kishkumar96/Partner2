import { lossSeverity, overallSeverity, severityLabel, windSeverity } from '@/utils/severity';

describe('windSeverity (thresholds unchanged)', () => {
  it.each([
    [0, 'low'],
    [100, 'low'],
    [100.1, 'medium'],
    [150, 'medium'],
    [150.1, 'high'],
    [200, 'high'],
    [200.1, 'critical'],
    ['180', 'high'],
  ])('%p km/h is %s', (wind, expected) => expect(windSeverity(wind)).toBe(expected));

  it.each([[undefined], [null], [''], ['abc'], [NaN], [-5]])('%p is unknown, never low', wind =>
    expect(windSeverity(wind)).toBe('unknown')
  );
});

describe('lossSeverity (thresholds unchanged)', () => {
  it('rates known losses and keeps an unavailable one unknown', () => {
    expect([0, 10_001, 100_001, 1_000_001].map(lossSeverity)).toEqual([
      'low',
      'medium',
      'high',
      'critical',
    ]);
    expect(lossSeverity(null)).toBe('unknown');
  });
});

describe('overallSeverity', () => {
  it('keeps the existing rule when every area is rated', () => {
    expect(overallSeverity(['low', 'low'])).toBe('low');
    expect(overallSeverity(['high', 'low', 'low'])).toBe('medium');
    expect(overallSeverity(['high', 'high', 'low'])).toBe('high');
  });

  it('a critical area settles it even beside an unknown one', () => {
    expect(overallSeverity(['critical', 'unknown'])).toBe('critical');
  });

  it('an unrated area, or no areas, makes the event unknown', () => {
    expect(overallSeverity(['low', 'unknown'])).toBe('unknown');
    expect(overallSeverity(['high', 'high', 'unknown'])).toBe('unknown');
    expect(overallSeverity([])).toBe('unknown');
  });
});

it('the label names what the rating is calculated from', () => {
  expect(severityLabel('unknown', 'wind')).toBe('Wind severity: unknown');
  expect(severityLabel('high', 'loss')).toBe('Loss severity: high');
  expect(severityLabel('low')).toBe('Severity: low');
});
