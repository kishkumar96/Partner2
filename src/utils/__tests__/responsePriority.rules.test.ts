/**
 * Risk-based tests for the operational priority rules (TD-002, P0).
 *
 * Every expected value here is worked out by hand from the rules as written, not read back from the code:
 *
 *   RED    = wind band >= Hurricane Winds AND ( people >= 1000 OR health facilities >= 1 OR people in floodplains >= 1000 )
 *   AMBER  = ( wind band >= Gale Winds AND people >= 1 ) OR people in track uncertainty >= 500
 *   GREEN  = neither
 *   a stale or unknown-age advisory shows GREY, keeping the rules' own reading underneath
 *
 * and the wind scale 63 / 89 / 118 km/h (gale / storm / hurricane), which is what windScale.ts documents.
 */
import {
  areaMetrics,
  countByLevel,
  defaultThresholds,
  describeCondition,
  evaluateArea,
  prioritise,
  sanitizeThresholds,
  type PriorityMetrics,
} from '../responsePriority';
import { WIND_DANGER_ORDER, windDangerRank, type ExposureArea } from '../forecastExposure';

const band = (name: (typeof WIND_DANGER_ORDER)[number]) => WIND_DANGER_ORDER.indexOf(name);

const metrics = (over: Partial<PriorityMetrics> = {}): PriorityMetrics => ({
  windBand: 0,
  people: 0,
  peopleInFloodplains: 0,
  peopleInTrackUncertainty: 0,
  healthFacilities: 0,
  schools: 0,
  evacuationCentres: 0,
  ...over,
});

const level = (m: Partial<PriorityMetrics>, age: number | null = 1) =>
  evaluateArea('x', metrics(m), defaultThresholds(), age);

describe('the default rules, at their exact thresholds', () => {
  const H = band('Hurricane Winds');
  const G = band('Gale Winds');

  it.each([
    // [what, metrics, expected underlying level]
    [
      'hurricane, 999 people: Amber (gale rule met, red needs 1000)',
      { windBand: H, people: 999 },
      'amber',
    ],
    ['hurricane, 1000 people: Red', { windBand: H, people: 1000 }, 'red'],
    ['hurricane, 0 people but 1 health facility: Red', { windBand: H, healthFacilities: 1 }, 'red'],
    ['hurricane, 0 people, 0 facilities: Green (nothing is exposed)', { windBand: H }, 'green'],
    [
      'hurricane, 5 people, 999 in floodplains: Amber',
      { windBand: H, people: 5, peopleInFloodplains: 999 },
      'amber',
    ],
    [
      'hurricane, 5 people, 1000 in floodplains: Red',
      { windBand: H, people: 5, peopleInFloodplains: 1000 },
      'red',
    ],
    [
      'possible hurricane never Red, however many people',
      { windBand: band('Possible Hurricane Winds'), people: 5000, healthFacilities: 3 },
      'amber',
    ],
    [
      'the core ring (no speed) counts as hurricane or stronger',
      { windBand: band('Radius of Maximum Winds'), people: 1000 },
      'red',
    ],
    ['gale, 1 person: Amber', { windBand: G, people: 1 }, 'amber'],
    ['gale, 0 people: Green', { windBand: G, people: 0 }, 'green'],
    [
      'possible gale, 10,000 people: Green (below gale force)',
      { windBand: band('Possible Gale Winds'), people: 10000 },
      'green',
    ],
    ['track uncertainty alone: 499 people is Green', { peopleInTrackUncertainty: 499 }, 'green'],
    ['track uncertainty alone: 500 people is Amber', { peopleInTrackUncertainty: 500 }, 'amber'],
    ['nothing exposed anywhere is Green', {}, 'green'],
  ] as Array<[string, Partial<PriorityMetrics>, string]>)('%s', (_what, m, expected) => {
    expect(level(m).underlyingLevel).toBe(expected);
    expect(level(m).level).toBe(expected); // a fresh advisory shows what the rules say
  });

  it('classifies every wind band with 2,000 people exposed (worked out from the rule text)', () => {
    // Bands below Gale are Green; Gale up to Possible Hurricane are Amber; Hurricane and the core ring are Red.
    const expected: Record<(typeof WIND_DANGER_ORDER)[number], string> = {
      'Not exposed': 'green',
      'Track Uncertainty': 'green',
      'Possible Gale Winds': 'green',
      'Gale Winds': 'amber',
      'Possible Storm Winds': 'amber',
      'Storm Winds': 'amber',
      'Possible Hurricane Winds': 'amber',
      'Hurricane Winds': 'red',
      'Radius of Maximum Winds': 'red',
    };
    for (const name of WIND_DANGER_ORDER) {
      expect([name, level({ windBand: band(name), people: 2000 }).underlyingLevel]).toEqual([
        name,
        expected[name],
      ]);
    }
  });

  it('is Red when any one of the red rules is met, and says which', () => {
    const result = level({
      windBand: H,
      people: 10,
      healthFacilities: 2,
      peopleInFloodplains: 1000,
    });
    expect(result.underlyingLevel).toBe('red');
    expect(result.reasons).toHaveLength(2); // the facilities rule and the floodplain rule, not the people rule
    expect(result.reasons.join(' ')).toContain('Hurricane winds with exposed health facilities');
    expect(result.reasons.join(' ')).toContain('Hurricane winds with people in floodplains');
    expect(result.reasons.join(' ')).not.toContain('many people exposed');
  });

  it('says "No Red or Amber rule is met" for Green', () => {
    expect(level({}).reasons).toEqual(['No Red or Amber rule is met']);
  });
});

describe('a stale or unknown advisory shows Grey and keeps the rules reading', () => {
  const red = { windBand: band('Hurricane Winds'), people: 5000 };

  it.each([
    [0, 'red'],
    [11.9, 'red'],
    [24, 'red'], // "older than 24 h" is strict: exactly 24 is still fresh
    [24.0001, 'grey'],
    [500, 'grey'],
    [null, 'grey'], // no issue time: cannot say it is current
  ] as Array<[number | null, string]>)('age %s h shows %s', (age, shown) => {
    const result = level(red, age);
    expect(result.level).toBe(shown);
    expect(result.underlyingLevel).toBe('red');
  });

  it('a stale Green is Grey too: nothing is declared safe on an old advisory', () => {
    expect(level({}, 100).level).toBe('grey');
  });

  it('treats a future-dated advisory (clock skew, negative age) as fresh, not stale', () => {
    expect(level(red, -3).level).toBe('red');
  });

  it('uses the configured limit, at its own boundary', () => {
    const six = { ...defaultThresholds(), staleAfterHours: 6 };
    expect(evaluateArea('x', metrics(red), six, 6).level).toBe('red');
    expect(evaluateArea('x', metrics(red), six, 6.01).level).toBe('grey');
  });
});

describe('rules can be edited, disabled and combined', () => {
  it('needs every condition of a rule, and any one rule of a level', () => {
    const custom = {
      ...defaultThresholds(),
      red: [
        {
          id: 'r',
          label: 'Custom',
          enabled: true,
          conditions: [
            { metric: 'people' as const, min: 10 },
            { metric: 'schools' as const, min: 2 },
          ],
        },
      ],
    };
    expect(evaluateArea('x', metrics({ people: 10, schools: 1 }), custom, 1).underlyingLevel).toBe(
      'green'
    );
    expect(evaluateArea('x', metrics({ people: 9, schools: 2 }), custom, 1).underlyingLevel).toBe(
      'green'
    );
    expect(evaluateArea('x', metrics({ people: 10, schools: 2 }), custom, 1).underlyingLevel).toBe(
      'red'
    );
  });

  it('ignores a disabled rule, and falls to the next level when it was the only red', () => {
    const t = defaultThresholds();
    t.red = t.red.map(r => ({ ...r, enabled: false }));
    const result = evaluateArea(
      'x',
      metrics({ windBand: band('Hurricane Winds'), people: 50000 }),
      t,
      1
    );
    expect(result.underlyingLevel).toBe('amber');
  });

  it('describes a condition with the actual number, thousands separated', () => {
    expect(describeCondition({ metric: 'people', min: 1000 }, metrics({ people: 999 }))).toBe(
      'people exposed ≥ 1,000 (999)'
    );
    expect(
      describeCondition(
        { metric: 'windBand', min: band('Hurricane Winds') },
        metrics({ windBand: band('Gale Winds') })
      )
    ).toBe('Hurricane Winds or stronger (forecast: Gale Winds)');
  });
});

describe('wind bands from the data', () => {
  const CORE = 'Radius of Maximum Winds';

  it('ranks the core ring by the storm’s own maximum wind: 63, 89 and 118 km/h', () => {
    const idx = (label: string) => WIND_DANGER_ORDER.indexOf(label as never);
    expect(windDangerRank(CORE, 62.99)).toBe(idx('Track Uncertainty')); // below gale force
    expect(windDangerRank(CORE, 63)).toBe(idx('Gale Winds'));
    expect(windDangerRank(CORE, 88.99)).toBe(idx('Gale Winds'));
    expect(windDangerRank(CORE, 89)).toBe(idx('Storm Winds'));
    expect(windDangerRank(CORE, 117.99)).toBe(idx('Storm Winds'));
    expect(windDangerRank(CORE, 118)).toBe(idx('Hurricane Winds'));
    expect(windDangerRank(CORE, 250)).toBe(idx('Hurricane Winds'));
  });

  it('an unknown speed in the core must not read as no exposure: it ranks as the core itself', () => {
    const core = WIND_DANGER_ORDER.indexOf(CORE);
    expect(windDangerRank(CORE, null)).toBe(core);
    expect(windDangerRank(CORE, undefined)).toBe(core);
    expect(windDangerRank(CORE, Number.NaN)).toBe(core);
    expect(windDangerRank(CORE.toUpperCase(), 120)).toBe(band('Hurricane Winds'));
  });

  it('ignores a speed on any other band, and ranks an unknown or missing label as -1', () => {
    expect(windDangerRank('Gale Winds', 200)).toBe(band('Gale Winds'));
    expect(windDangerRank('Hurricane force', 200)).toBe(-1);
    expect(windDangerRank(null)).toBe(-1);
    expect(windDangerRank('')).toBe(-1);
  });
});

describe('area metrics from an exposure row', () => {
  const area = (over: Partial<ExposureArea>): ExposureArea =>
    ({
      name: 'x',
      overallWinds: 'Gale Winds',
      minWindKmph: null,
      maxWindKmph: null,
      exposed: { population: 7, healthFacilities: 2, schools: 3, evacuationCentres: 4 },
      populationInFloodplains: 5,
      populationInTrackUncertainty: 6,
      ...over,
    }) as ExposureArea;

  it('copies each measure to the metric of the same name, none swapped', () => {
    expect(areaMetrics(area({}))).toEqual({
      windBand: band('Gale Winds'),
      people: 7,
      peopleInFloodplains: 5,
      peopleInTrackUncertainty: 6,
      healthFacilities: 2,
      schools: 3,
      evacuationCentres: 4,
    });
  });

  it('reads a missing or unrecognised wind band as the lowest rank (0), never negative', () => {
    expect(areaMetrics(area({ overallWinds: null })).windBand).toBe(0);
    expect(areaMetrics(area({ overallWinds: 'Something else' })).windBand).toBe(0);
  });

  it('uses the area’s own maximum wind for the core ring', () => {
    expect(
      areaMetrics(area({ overallWinds: 'Radius of Maximum Winds', maxWindKmph: 120 })).windBand
    ).toBe(band('Hurricane Winds'));
  });
});

describe('ordering and counting', () => {
  const mk = (
    name: string,
    winds: string,
    people: number
  ): { name: string; area: ExposureArea } => ({
    name,
    area: {
      name,
      overallWinds: winds,
      minWindKmph: null,
      maxWindKmph: null,
      exposed: { population: people, healthFacilities: 0, schools: 0, evacuationCentres: 0 },
      populationInFloodplains: 0,
      populationInTrackUncertainty: 0,
    } as unknown as ExposureArea,
  });

  it('orders Red, then Amber, then Green; within a level the most people first', () => {
    const results = prioritise(
      [
        mk('green-big', 'Not exposed', 90000),
        mk('amber-small', 'Gale Winds', 10),
        mk('red-1000', 'Hurricane Winds', 1000),
        mk('amber-large', 'Storm Winds', 800),
        mk('red-5000', 'Hurricane Winds', 5000),
      ],
      defaultThresholds(),
      1
    );
    expect(results.map(r => r.name)).toEqual([
      'red-5000',
      'red-1000',
      'amber-large',
      'amber-small',
      'green-big',
    ]);
  });

  it('sorts by what the rules say even when everything is shown Grey, and counts the Grey', () => {
    const results = prioritise(
      [mk('a', 'Gale Winds', 10), mk('b', 'Hurricane Winds', 2000), mk('c', 'Not exposed', 0)],
      defaultThresholds(),
      999
    );
    expect(results.map(r => r.name)).toEqual(['b', 'a', 'c']);
    expect(countByLevel(results)).toEqual({ red: 0, amber: 0, green: 0, grey: 3 });
  });

  it('counts each level once, so the counts add up to the number of areas', () => {
    const results = prioritise(
      [
        mk('a', 'Gale Winds', 10),
        mk('b', 'Hurricane Winds', 2000),
        mk('c', 'Not exposed', 0),
        mk('d', 'Storm Winds', 3),
      ],
      defaultThresholds(),
      1
    );
    const counts = countByLevel(results);
    expect(counts).toEqual({ red: 1, amber: 2, green: 1, grey: 0 });
    expect(Object.values(counts).reduce((a, b) => a + b, 0)).toBe(4);
  });

  it('handles no areas', () => {
    expect(prioritise([], defaultThresholds(), 1)).toEqual([]);
    expect(countByLevel([])).toEqual({ red: 0, amber: 0, green: 0, grey: 0 });
  });
});

describe('stored thresholds that are damaged', () => {
  const defaults = defaultThresholds();

  it.each([[null], [undefined], ['text'], [42], [[]], [true]])(
    'falls back to the defaults for %p',
    raw => {
      expect(sanitizeThresholds(raw)).toEqual(defaults);
    }
  );

  it('keeps the default red or amber list when the stored one is not a list or has no valid rule', () => {
    expect(sanitizeThresholds({ red: 'x' }).red).toEqual(defaults.red);
    expect(sanitizeThresholds({ red: [] }).red).toEqual(defaults.red);
    expect(sanitizeThresholds({ red: [{ id: 'a' }, null, 5, { label: 'no id' }] }).red).toEqual(
      defaults.red
    );
    expect(sanitizeThresholds({ amber: { not: 'a list' } }).amber).toEqual(defaults.amber);
  });

  it('drops a condition on an unknown metric, and the whole rule if none is left', () => {
    const cleaned = sanitizeThresholds({
      red: [
        {
          id: 'keep',
          label: 'K',
          conditions: [
            { metric: 'people', min: 5 },
            { metric: 'nonsense', min: 1 },
          ],
        },
        { id: 'gone', label: 'G', conditions: [{ metric: 'nonsense', min: 1 }] },
      ],
    });
    expect(cleaned.red).toEqual([
      { id: 'keep', label: 'K', enabled: true, conditions: [{ metric: 'people', min: 5 }] },
    ]);
  });

  it('keeps enabled:false, and treats anything else as enabled', () => {
    const rule = (enabled: unknown) => ({
      id: 'r',
      label: 'R',
      enabled,
      conditions: [{ metric: 'people', min: 1 }],
    });
    expect(sanitizeThresholds({ red: [rule(false)] }).red[0].enabled).toBe(false);
    expect(sanitizeThresholds({ red: [rule(true)] }).red[0].enabled).toBe(true);
    expect(sanitizeThresholds({ red: [rule(undefined)] }).red[0].enabled).toBe(true);
  });

  /**
   * CHARACTERISATION, flagged for a decision (see WORKING.md): a stored minimum that is negative or NaN is
   * replaced by 0, which makes that condition always true. That errs towards more alerts, not fewer, but it
   * does change what a rule means without telling anyone. These tests pin today's behaviour so a change is
   * deliberate.
   */
  it('turns a negative or NaN minimum into 0 (always met): today’s behaviour, kept visible', () => {
    const cleaned = sanitizeThresholds({
      red: [
        {
          id: 'r',
          label: 'R',
          conditions: [
            { metric: 'people', min: -5 },
            { metric: 'schools', min: Number.NaN },
          ],
        },
      ],
    });
    expect(cleaned.red[0].conditions).toEqual([
      { metric: 'people', min: 0 },
      { metric: 'schools', min: 0 },
    ]);
  });

  it('accepts a valid stale limit (including 0) and falls back to 24 for anything unusable', () => {
    expect(sanitizeThresholds({ staleAfterHours: 6 }).staleAfterHours).toBe(6);
    expect(sanitizeThresholds({ staleAfterHours: 0 }).staleAfterHours).toBe(0);
    for (const bad of [-1, Number.NaN, Infinity, '12', null, undefined]) {
      expect(sanitizeThresholds({ staleAfterHours: bad }).staleAfterHours).toBe(24);
    }
  });

  it('always reports version 1', () => {
    expect(sanitizeThresholds({ version: 99 }).version).toBe(1);
  });
});
