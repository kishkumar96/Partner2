/**
 * "Unknown" is a result (TD-016, TD-017). A rule that cannot be checked, because its threshold is invalid or a value
 * it needs is unavailable, is neither met nor not met. Known evidence still decides what it can:
 *
 *   Red    when any Red rule is met, whatever else is unknown;
 *   Amber  when an Amber rule is met and no Red rule was; "at least Amber" (incomplete) if a Red rule was unknown;
 *   unknown (shown Grey, never Green) when no rule is met but some Red or Amber rule could not be checked;
 *   Green  only when every enabled rule was checked and none is met.
 *
 * Default rules, for reference:
 *   red-hurricane-people   wind >= Hurricane AND people >= 1000
 *   red-facilities         wind >= Hurricane AND health facilities >= 1
 *   red-floodplain         wind >= Hurricane AND people in floodplains >= 1000
 *   amber-gale             wind >= Gale AND people >= 1
 *   amber-uncertainty      people in track uncertainty >= 500
 */
import {
  countByLevel,
  defaultThresholds,
  evaluateArea,
  evaluateRule,
  prioritise,
  validateThresholds,
  type PriorityMetrics,
  type PriorityThresholds,
} from '../responsePriority';
import { WIND_DANGER_ORDER, type ExposureArea } from '../forecastExposure';

const H = WIND_DANGER_ORDER.indexOf('Hurricane Winds');
const G = WIND_DANGER_ORDER.indexOf('Gale Winds');

const m = (over: Partial<PriorityMetrics> = {}): PriorityMetrics => ({
  windBand: 0,
  people: 0,
  peopleShare: 0,
  peopleInFloodplains: 0,
  peopleInTrackUncertainty: 0,
  healthFacilities: 0,
  schools: 0,
  evacuationCentres: 0,
  ...over,
});

/** The defaults with the named rules' people threshold broken the way a stored config can be broken */
const withBroken = (ids: string[], value: unknown): PriorityThresholds => {
  const raw = JSON.parse(JSON.stringify(defaultThresholds()));
  for (const rule of [...raw.red, ...raw.amber]) {
    if (!ids.includes(rule.id)) continue;
    const people = rule.conditions.find((c: { metric: string }) => c.metric === 'people');
    if (people) people.min = value;
  }
  return validateThresholds(raw);
};

const run = (
  metrics: PriorityMetrics,
  t: PriorityThresholds = defaultThresholds(),
  age: number | null = 1
) => evaluateArea('x', metrics, t, age);

describe('evaluateRule: three results, not two', () => {
  const rule = (conditions: Array<{ metric: never; min: number }>) => ({
    id: 'r',
    label: 'R',
    enabled: true,
    conditions,
  });
  const two = rule([
    { metric: 'people' as never, min: 1000 },
    { metric: 'healthFacilities' as never, min: 1 },
  ]);

  it('is met only when every condition is known to hold', () => {
    expect(evaluateRule(two, m({ people: 1000, healthFacilities: 1 })).state).toBe('met');
  });

  it('is not met when any condition is known to fail, even if another value is unavailable', () => {
    expect(evaluateRule(two, m({ people: 10, healthFacilities: null })).state).toBe('not-met');
    expect(evaluateRule(two, m({ people: null, healthFacilities: 0 })).state).toBe('not-met');
  });

  it('is unknown when nothing known fails but a value it needs is unavailable', () => {
    const out = evaluateRule(two, m({ people: 5000, healthFacilities: null }));
    expect(out.state).toBe('unknown');
    expect(out.why).toContain('health facilities exposed is unavailable');
  });

  it('is unknown, whatever the data says, when its own threshold is invalid', () => {
    const broken = withBroken(['red-hurricane-people'], -5).red[0];
    for (const metrics of [m({ windBand: H, people: 99999 }), m(), m({ windBand: H, people: 0 })]) {
      expect(evaluateRule(broken, metrics).state).toBe('unknown');
    }
  });

  it('is off when disabled, which is a choice, not a failure', () => {
    expect(
      evaluateRule({ ...two, enabled: false }, m({ people: 5000, healthFacilities: 5 })).state
    ).toBe('off');
  });

  it('checks the threshold again at evaluation, so an unvalidated rule cannot misbehave either', () => {
    const unchecked = { ...two, conditions: [{ metric: 'people' as never, min: Number.NaN }] };
    expect(evaluateRule(unchecked, m({ people: 5000 })).state).toBe('unknown');
    const zero = { ...two, conditions: [{ metric: 'people' as never, min: 0 }] };
    expect(evaluateRule(zero, m({ people: 5 })).state).toBe('unknown'); // "at least 0" would match every area
  });
});

describe('TD-017: an invalid threshold never becomes a rule that matches (or hides) everything', () => {
  it('does not turn a Red rule into "every area"', () => {
    const t = withBroken(['red-hurricane-people'], Number.NaN);
    // hurricane winds, 5 people: the broken people>=1000 rule must not make this Red
    const result = run(m({ windBand: H, people: 5 }), t);
    expect(result.underlyingLevel).not.toBe('red');
  });

  it('does not let the broken rule read as Green: it is at least Amber, and says a Red rule could not be checked', () => {
    const t = withBroken(['red-hurricane-people'], -1);
    const result = run(m({ windBand: H, people: 5 }), t);
    expect(result.underlyingLevel).toBe('amber'); // amber-gale is met on known evidence
    expect(result.incomplete).toBe(true);
    expect(result.level).toBe('amber');
    expect(result.reasons.join(' ')).toContain('At least Amber: a Red rule could not be checked');
    expect(result.reasons.join(' ')).toContain('People exposed threshold must be greater than 0');
  });

  it('an area no known rule meets is UNKNOWN (Grey), never Green, while a rule that could change it is unusable', () => {
    const t = withBroken(['red-hurricane-people', 'amber-gale'], 0);
    const result = run(m({ windBand: 0, people: 5 }), t); // not exposed to wind: only the broken rules could matter
    expect(result.underlyingLevel).toBe('unknown');
    expect(result.level).toBe('grey');
    expect(result.incomplete).toBe(true);
  });

  it('known evidence from a different, valid rule still makes it Red', () => {
    const t = withBroken(['red-hurricane-people'], Number.NaN);
    const result = run(m({ windBand: H, people: 5, healthFacilities: 2 }), t); // red-facilities is valid and met
    expect(result.underlyingLevel).toBe('red');
    expect(result.incomplete).toBe(false);
    expect(result.reasons.join(' ')).toContain('exposed health facilities');
  });

  it('an invalid threshold in one part of an AND rule leaves the OR of the other rules intact', () => {
    // Break the people threshold in the compound Amber rule (wind >= Gale AND people >= 1); the uncertainty rule is valid
    const t = withBroken(['amber-gale'], Number.NaN);
    const uncertain = run(m({ windBand: G, people: 100, peopleInTrackUncertainty: 500 }), t);
    expect(uncertain.underlyingLevel).toBe('amber'); // amber-uncertainty is met; the broken one is not needed
    expect(uncertain.incomplete).toBe(false); // it cannot raise the level above Amber
    const none = run(m({ windBand: G, people: 100, peopleInTrackUncertainty: 499 }), t);
    expect(none.underlyingLevel).toBe('unknown'); // the broken amber rule might have been met
  });

  it('an invalid age limit shows Grey for every area, whatever the rules say', () => {
    const t = validateThresholds({
      ...JSON.parse(JSON.stringify(defaultThresholds())),
      staleAfterHours: -1,
    });
    const result = run(m({ windBand: H, people: 5000 }), t, 0.5);
    expect(result.underlyingLevel).toBe('red'); // the rules' own reading is kept
    expect(result.level).toBe('grey');
  });

  it('with every rule valid, behaviour is exactly as before', () => {
    expect(run(m({ windBand: H, people: 1000 })).level).toBe('red');
    expect(run(m({ windBand: G, people: 1 })).level).toBe('amber');
    expect(run(m({ windBand: 0, people: 100000 })).level).toBe('green');
    expect(run(m()).incomplete).toBe(false);
  });
});

describe('TD-016: unavailable data is not zero (your Region A / B / C example)', () => {
  // wind: hurricane, with 10 people, and a different health-facility value in each area
  const base = { windBand: H, people: 10 };

  it('Region A: health facilities known to be 0 is a known zero, so it is Amber and complete', () => {
    const r = run(m({ ...base, healthFacilities: 0 }));
    expect([r.underlyingLevel, r.incomplete]).toEqual(['amber', false]);
  });

  it('Region B: health facilities missing is not the same: at least Amber, and incomplete', () => {
    const r = run(m({ ...base, healthFacilities: null }));
    expect(r.underlyingLevel).toBe('amber');
    expect(r.incomplete).toBe(true);
    expect(r.reasons.join(' ')).toContain('health facilities exposed is unavailable for this area');
  });

  it('Region C: 4 health facilities is Red', () => {
    const r = run(m({ ...base, healthFacilities: 4 }));
    expect([r.underlyingLevel, r.incomplete]).toEqual(['red', false]);
  });

  it('Region B and Region A are therefore not interchangeable', () => {
    expect(run(m({ ...base, healthFacilities: null })).incomplete).not.toBe(
      run(m({ ...base, healthFacilities: 0 })).incomplete
    );
  });

  it('missing people is unknown, never Green, even when everything else known says "no"', () => {
    // hurricane winds, people unavailable, no facilities, no floodplain people
    const r = run(m({ windBand: H, people: null }));
    expect(r.underlyingLevel).toBe('unknown');
    expect(r.level).toBe('grey');
  });

  it('missing data that is unrelated does not suppress a Red that known evidence establishes', () => {
    const r = run(
      m({
        windBand: H,
        people: null,
        healthFacilities: 2,
        peopleInFloodplains: null,
        schools: null,
      })
    );
    expect(r.underlyingLevel).toBe('red');
    expect(r.incomplete).toBe(false);
  });

  it('a missing wind band is unknown: every rule that needs the wind cannot be checked', () => {
    const r = run(m({ windBand: null, people: 5000, healthFacilities: 3 }));
    expect(r.underlyingLevel).toBe('unknown'); // could be Red or Amber, cannot say
  });

  it('missing evidence that is not needed does not matter: no wind, so no wind-based rule can be met', () => {
    // wind known to be "not exposed" (0); track uncertainty people unavailable: only amber-uncertainty is affected
    const r = run(m({ windBand: 0, people: 100, peopleInTrackUncertainty: null }));
    expect(r.underlyingLevel).toBe('unknown');
    const known = run(m({ windBand: 0, people: 100, peopleInTrackUncertainty: 0 }));
    expect(known.underlyingLevel).toBe('green');
  });
});

describe('ordering and counts with unknown areas', () => {
  const area = (
    name: string,
    winds: string | null,
    people: number | null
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

  it('puts areas that cannot be classified after Amber and before Green: they cannot be ruled out', () => {
    const t = withBroken(
      ['red-hurricane-people', 'amber-gale', 'red-floodplain', 'red-facilities'],
      Number.NaN
    );
    // with those broken, a not-exposed area cannot be cleared; build one valid set to compare ordering
    const results = prioritise(
      [
        area('green', 'Not exposed', 0),
        area('red', 'Hurricane Winds', 5000),
        area('amber', 'Gale Winds', 3),
      ],
      defaultThresholds(),
      1
    );
    expect(results.map(r => r.underlyingLevel)).toEqual(['red', 'amber', 'green']);
    const broken = prioritise([area('green', 'Not exposed', 0), area('x', 'Not exposed', 7)], t, 1);
    expect(broken.every(r => r.underlyingLevel === 'unknown')).toBe(true);
    expect(countByLevel(broken)).toEqual({ red: 0, amber: 0, green: 0, grey: 2 });
  });

  it('sorts an area with unavailable people below one with known people, within a level', () => {
    const results = prioritise(
      [area('missing', 'Gale Winds', null), area('known', 'Gale Winds', 10)],
      defaultThresholds(),
      1
    );
    // missing people makes amber-gale unknown (not met), so it is UNKNOWN; known is Amber: known first
    expect(results.map(r => r.name)).toEqual(['known', 'missing']);
  });
});
