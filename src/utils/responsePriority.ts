import { WIND_DANGER_ORDER, windDangerRank, type ExposureArea } from './forecastExposure';

/**
 * "Operational priority (preliminary)": a transparent, rule-based reading of a
 * Rapid Exposure Forecast that says where to act first. It supports human
 * decisions; it does not declare an emergency. The rules are editable and kept
 * per country (see priorityStorage), because what counts as "many people" or
 * "a lot of facilities" differs between countries and between area sizes.
 */

export type PriorityLevel = 'red' | 'amber' | 'green' | 'grey';

export type PriorityMetric =
  | 'windBand'
  | 'people'
  | 'peopleShare'
  | 'peopleInFloodplains'
  | 'peopleInTrackUncertainty'
  | 'healthFacilities'
  | 'schools'
  | 'evacuationCentres';

export interface PriorityCondition {
  metric: PriorityMetric;
  /** Met when the area's value is at least this. For windBand, the index in WIND_DANGER_ORDER. */
  min: number;
}

/** A rule is met when ALL its conditions are; a level applies when ANY of its rules is. */
export interface PriorityRule {
  id: string;
  label: string;
  enabled: boolean;
  conditions: PriorityCondition[];
  /**
   * Why this rule cannot be evaluated, set when a stored or edited configuration was found invalid. A rule
   * with problems is never read as "met" or "not met": its result is unknown (TD-017). Never saved.
   */
  problems?: string[];
}

export interface PriorityThresholds {
  version: 1;
  red: PriorityRule[];
  amber: PriorityRule[];
  /** An advisory older than this is shown as unknown (grey) rather than acted on */
  staleAfterHours: number;
  /** What was wrong with the stored configuration when it was loaded; shown to the user, never saved */
  issues?: ThresholdIssue[];
}

/** One thing wrong with a configuration, said so a person can find and fix it */
export interface ThresholdIssue {
  /** "Red rule Hurricane winds with many people exposed, People exposed" */
  where: string;
  message: string;
}

export const METRIC_LABELS: Record<PriorityMetric, string> = {
  windBand: 'Forecast wind at least',
  people: 'People exposed ≥',
  peopleShare: 'Share of the area’s people exposed (%) ≥',
  peopleInFloodplains: 'People in floodplains ≥',
  peopleInTrackUncertainty: 'People in track uncertainty ≥',
  healthFacilities: 'Health facilities exposed ≥',
  schools: 'Schools exposed ≥',
  evacuationCentres: 'Evacuation centres exposed ≥',
};

export const METRICS = Object.keys(METRIC_LABELS) as PriorityMetric[];

const rank = (band: (typeof WIND_DANGER_ORDER)[number]) => WIND_DANGER_ORDER.indexOf(band);

/**
 * Starting points only: each country should review and set its own. Red is tied to
 * hurricane-force winds so it stays a short "act now" list (on the Vanuatu sample
 * run, 15 of 66 districts); storm-force exposure is Amber.
 *
 * Small islands: a count of 1,000 people cannot be reached where an island has 400, so Red also fires when
 * hurricane winds reach a quarter of an area's own people. And "Possible ... Winds" means the winds are less
 * certain to arrive, not weaker, so a possible gale counts for Amber like a gale does. Both to be agreed with
 * forecasters and disaster management staff.
 */
export function defaultThresholds(): PriorityThresholds {
  return {
    version: 1,
    red: [
      {
        id: 'red-hurricane-people',
        label: 'Hurricane winds with many people exposed',
        enabled: true,
        conditions: [
          { metric: 'windBand', min: rank('Hurricane Winds') },
          { metric: 'people', min: 1000 },
        ],
      },
      {
        id: 'red-hurricane-share',
        label: 'Hurricane winds over a quarter or more of the area’s people',
        enabled: true,
        conditions: [
          { metric: 'windBand', min: rank('Hurricane Winds') },
          { metric: 'peopleShare', min: 25 },
        ],
      },
      {
        id: 'red-facilities',
        label: 'Hurricane winds with exposed health facilities',
        enabled: true,
        conditions: [
          { metric: 'windBand', min: rank('Hurricane Winds') },
          { metric: 'healthFacilities', min: 1 },
        ],
      },
      {
        id: 'red-floodplain',
        label: 'Hurricane winds with people in floodplains',
        enabled: true,
        conditions: [
          { metric: 'windBand', min: rank('Hurricane Winds') },
          { metric: 'peopleInFloodplains', min: 1000 },
        ],
      },
    ],
    amber: [
      {
        id: 'amber-gale',
        label: 'Gale winds or stronger, possible gales included',
        enabled: true,
        conditions: [
          { metric: 'windBand', min: rank('Possible Gale Winds') },
          { metric: 'people', min: 1 },
        ],
      },
      {
        id: 'amber-uncertainty',
        label: 'Track uncertainty reaches many people',
        enabled: true,
        conditions: [{ metric: 'peopleInTrackUncertainty', min: 500 }],
      },
    ],
    staleAfterHours: 24,
  };
}

/**
 * What a threshold may be, per metric. A threshold must be a real, finite, positive number: a minimum of 0 is
 * met by every area, so it is not a threshold at all, and a negative, NaN, infinite or missing one is a mistake.
 * None of these is ever turned into 0 (TD-017). Wind band is a step of the wind scale, 1 to 7: the ring of
 * strongest winds is ranked by the storm's own speed, so it is not a step you can choose.
 */
export const WIND_BAND_THRESHOLD_RANGE = { min: 1, max: WIND_DANGER_ORDER.length - 2 } as const;

/** Why a threshold is not usable, or null when it is. */
export function thresholdProblem(metric: PriorityMetric, value: unknown): string | null {
  if (typeof value !== 'number') return 'is missing';
  if (Number.isNaN(value)) return 'must be a number';
  if (!Number.isFinite(value)) return 'must be a finite number';
  if (metric === 'windBand') {
    const { min, max } = WIND_BAND_THRESHOLD_RANGE;
    return Number.isInteger(value) && value >= min && value <= max
      ? null
      : `must be a wind-scale step from ${min} to ${max}`;
  }
  if (metric === 'peopleShare' && value > 100) return 'must be a percentage, at most 100';
  return value > 0 ? null : 'must be greater than 0 (0 would be met by every area)';
}

/** The share (%) of an area's people that is exposed; null when either figure is unavailable or there are none */
function peopleShare(area: ExposureArea): number | null {
  const exposed = area.exposed.population;
  const total = area.totalPopulation;
  if (exposed === 0) return 0; // nobody exposed is 0% of any population
  if (typeof exposed !== 'number' || !Number.isFinite(exposed)) return null;
  if (typeof total !== 'number' || !Number.isFinite(total) || total <= 0) return null;
  return Math.min(100, (exposed / total) * 100);
}

/** Why the advisory-age limit is not usable, or null when it is. */
export function staleLimitProblem(value: unknown): string | null {
  if (typeof value !== 'number') return 'is missing';
  if (!Number.isFinite(value)) return 'must be a finite number of hours';
  return value > 0 ? null : 'must be greater than 0 hours';
}

const KNOWN_METRICS = Object.keys(METRIC_LABELS) as PriorityMetric[];

function readRules(
  raw: unknown,
  level: 'red' | 'amber',
  fallback: PriorityRule[],
  issues: ThresholdIssue[]
): PriorityRule[] {
  const name = level === 'red' ? 'Red' : 'Amber';
  if (raw === undefined || raw === null) {
    issues.push({
      where: `${name} rules`,
      message: 'are missing, so the starting rules are in use',
    });
    return fallback;
  }
  if (!Array.isArray(raw) || raw.length === 0) {
    issues.push({
      where: `${name} rules`,
      message: Array.isArray(raw)
        ? 'are an empty list, which would make Red impossible to reach; the starting rules are in use'
        : 'are not a list, so the starting rules are in use',
    });
    return fallback;
  }
  const seen = new Set<string>();
  return raw.map((item, index): PriorityRule => {
    const problems: string[] = [];
    const rule = (item && typeof item === 'object' ? item : {}) as Partial<PriorityRule> & {
      conditions?: unknown;
    };
    const id =
      typeof rule.id === 'string' && rule.id.trim() ? rule.id : `${level}-unreadable-${index + 1}`;
    const label =
      typeof rule.label === 'string' && rule.label.trim()
        ? rule.label
        : `Unreadable ${name} rule ${index + 1}`;
    const where = `${name} rule "${label}"`;
    if (!item || typeof item !== 'object') problems.push('is not a readable rule');
    if (typeof rule.id !== 'string' || !rule.id.trim()) problems.push('has no id');
    if (seen.has(id)) problems.push(`repeats the id "${id}"`);
    seen.add(id);
    if (rule.enabled !== undefined && typeof rule.enabled !== 'boolean')
      problems.push('has an unreadable on/off setting');

    const rawConditions = Array.isArray(rule.conditions) ? rule.conditions : [];
    if (!Array.isArray(rule.conditions) || rawConditions.length === 0)
      problems.push('has no conditions');
    const conditions: PriorityCondition[] = rawConditions.map(c => {
      const condition = (c && typeof c === 'object' ? c : {}) as Partial<PriorityCondition>;
      const metric = condition.metric as PriorityMetric;
      if (!KNOWN_METRICS.includes(metric)) {
        problems.push('names a measure this version does not know');
        return { metric: 'people', min: Number.NaN };
      }
      const problem = thresholdProblem(metric, condition.min);
      if (problem)
        problems.push(`${METRIC_LABELS[metric].replace(/ ≥$/, '')} threshold ${problem}`);
      return { metric, min: typeof condition.min === 'number' ? condition.min : Number.NaN };
    });
    problems.forEach(message => issues.push({ where, message }));
    return {
      id,
      label,
      enabled: rule.enabled !== false,
      conditions,
      ...(problems.length > 0 ? { problems } : {}),
    };
  });
}

/**
 * Whatever was stored or typed, checked, never repaired in silence. Every problem is listed in `issues`. A rule
 * with an invalid threshold is kept as it was written (so it can be seen and fixed) and marked `problems`; it
 * then evaluates to unknown, so an invalid threshold can neither make an area Red nor let it read Green (TD-017).
 * Where a whole list or the age limit is unusable, the starting values are used and the issue says so.
 */
export function validateThresholds(raw: unknown): PriorityThresholds {
  const defaults = defaultThresholds();
  const issues: ThresholdIssue[] = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    if (raw !== undefined && raw !== null) {
      issues.push({
        where: 'Saved thresholds',
        message: 'could not be read, so the starting thresholds are in use',
      });
    }
    return { ...defaults, ...(issues.length > 0 ? { issues } : {}) };
  }
  const value = raw as Partial<PriorityThresholds>;
  if (value.version !== undefined && value.version !== 1) {
    issues.push({
      where: 'Saved thresholds',
      message: `use version ${String(value.version)}, which this version does not know`,
    });
  }
  const red = readRules(value.red, 'red', defaults.red, issues);
  const amber = readRules(value.amber, 'amber', defaults.amber, issues);
  const limitProblem = staleLimitProblem(value.staleAfterHours);
  // An unusable age limit means no advisory can be called current: priorities show unverified (see isAdvisoryStale)
  if (limitProblem)
    issues.push({
      where: 'Advisory age limit',
      message: `${limitProblem}, so priorities are shown as possibly out of date`,
    });
  return {
    version: 1,
    red,
    amber,
    staleAfterHours: limitProblem ? Number.NaN : (value.staleAfterHours as number),
    ...(issues.length > 0 ? { issues } : {}),
  };
}

/** Whether a configuration is clean (nothing to report), for deciding whether it may be saved */
export function thresholdsAreValid(thresholds: PriorityThresholds): boolean {
  return validateThresholds(JSON.parse(JSON.stringify(thresholds))).issues === undefined;
}

/**
 * Whether an advisory of this age can no longer be treated as current. Unknown age, an unusable age limit and
 * an age past the limit all count as stale: priorities are never shown as verified on a guess.
 */
export function isAdvisoryStale(
  ageHours: number | null | undefined,
  thresholds: Pick<PriorityThresholds, 'staleAfterHours'>
): boolean {
  if (ageHours === null || ageHours === undefined || Number.isNaN(ageHours)) return true;
  if (staleLimitProblem(thresholds.staleAfterHours)) return true;
  return ageHours > thresholds.staleAfterHours;
}

/** A measure's value for an area, or null when it is unavailable (missing or invalid): never a stand-in 0 */
export type PriorityMetrics = Record<PriorityMetric, number | null>;

/**
 * The wind band as a rank, or null when it is unavailable (docs/EXPOSURE_DATA_SEMANTICS.md, rule 7). REF writes
 * a blank band for an area with no wind (in real tables, 10 of the 13 Cook Islands regions, always beside known
 * zeros), so a blank is read as "Not exposed" ONLY when the same row reports nothing exposed. A blank beside real
 * exposure, or beside an unavailable count, is unknown, and so is a label this version does not recognise.
 */
function windBandMetric(area: ExposureArea, rank: number): number | null {
  if (rank >= 0) return rank;
  const blank = area.overallWinds === null || area.overallWinds.trim() === '';
  const { population, buildings } = area.exposed;
  return blank && population === 0 && buildings === 0 ? 0 : null;
}

export function areaMetrics(area: ExposureArea): PriorityMetrics {
  const band = windDangerRank(area.overallWinds, area.maxWindKmph);
  return {
    windBand: windBandMetric(area, band),
    people: area.exposed.population,
    peopleShare: peopleShare(area),
    peopleInFloodplains: area.populationInFloodplains,
    peopleInTrackUncertainty: area.populationInTrackUncertainty,
    healthFacilities: area.exposed.healthFacilities,
    schools: area.exposed.schools,
    evacuationCentres: area.exposed.evacuationCentres,
  };
}

const fmt = (n: number) => Math.round(n).toLocaleString('en-US');

/** "Hurricane Winds or stronger (forecast: Hurricane Winds)", "≥ 1,000 people exposed (2,775)", "(unavailable)" */
export function describeCondition(condition: PriorityCondition, metrics: PriorityMetrics): string {
  const actual = metrics[condition.metric];
  if (condition.metric === 'windBand') {
    const needed = WIND_DANGER_ORDER[condition.min] ?? 'an unreadable wind band';
    const seen = actual === null ? 'unavailable' : (WIND_DANGER_ORDER[actual] ?? 'Not exposed');
    return `${needed} or stronger (forecast: ${seen})`;
  }
  const label = METRIC_LABELS[condition.metric].replace(/ ≥$/, '').toLowerCase();
  const needed = Number.isFinite(condition.min) ? fmt(condition.min) : 'an unreadable threshold';
  return `${label} ≥ ${needed} (${actual === null ? 'unavailable' : fmt(actual)})`;
}

/**
 * A rule's result for an area. Three-valued on purpose: a rule can be unable to answer, because its own
 * threshold is invalid or because a value it needs is unavailable, and an unable rule must not be read as "not
 * met" (that would let missing data or a typo read as Green).
 *
 * Within a rule, a condition that is known to fail settles it as not met whatever else is unknown; a rule is met
 * only when every condition is known to hold.
 */
export type RuleState = 'met' | 'not-met' | 'unknown' | 'off';

export interface RuleOutcome {
  rule: PriorityRule;
  state: RuleState;
  /** For an unknown rule: what stopped it being evaluated */
  why?: string;
}

export function evaluateRule(rule: PriorityRule, metrics: PriorityMetrics): RuleOutcome {
  if (!rule.enabled) return { rule, state: 'off' };
  if (rule.problems && rule.problems.length > 0) {
    return {
      rule,
      state: 'unknown',
      why: `"${rule.label}" cannot be checked: its ${rule.problems[0]}`,
    };
  }
  let unavailable: string | null = null;
  for (const condition of rule.conditions) {
    const problem = thresholdProblem(condition.metric, condition.min);
    if (problem) {
      return {
        rule,
        state: 'unknown',
        why: `"${rule.label}" cannot be checked: its ${METRIC_LABELS[condition.metric].replace(/ ≥$/, '').toLowerCase()} threshold ${problem}`,
      };
    }
    const value = metrics[condition.metric];
    if (value === null || value === undefined || !Number.isFinite(value)) {
      unavailable ??= `"${rule.label}" cannot be checked: ${METRIC_LABELS[condition.metric].replace(/ ≥$/, '').toLowerCase()} is unavailable for this area`;
    } else if (value < condition.min) {
      return { rule, state: 'not-met' }; // a known failure settles the rule
    }
  }
  return unavailable ? { rule, state: 'unknown', why: unavailable } : { rule, state: 'met' };
}

export interface PriorityResult {
  name: string;
  /** What is shown: grey when the advisory is stale, or when the area cannot be classified from what is known */
  level: PriorityLevel;
  /**
   * What the rules say regardless of the advisory's age: Red, Amber, Green, or "unknown" when a rule that could
   * change the answer could not be checked (invalid threshold, unavailable data).
   */
  underlyingLevel: Exclude<PriorityLevel, 'grey'> | 'unknown';
  /** True when a rule could not be checked, so the answer is "at least" this, or not known at all */
  incomplete: boolean;
  /** Why, in plain words: each matched rule with the actual numbers, then anything that could not be checked */
  reasons: string[];
  metrics: PriorityMetrics;
}

/**
 * Known evidence wins, and nothing unknown can read as safe:
 *   Red    when any Red rule is met, whatever else is unknown (a Red cannot be raised further);
 *   Amber  when any Amber rule is met and no Red rule was met; but "incomplete" if a Red rule could not be checked
 *          (it may be Red);
 *   unknown (shown Grey) when no rule is met but some Red or Amber rule could not be checked;
 *   Green  only when every enabled rule was checked and none is met.
 */
export function evaluateArea(
  name: string,
  metrics: PriorityMetrics,
  thresholds: PriorityThresholds,
  advisoryAgeHours: number | null
): PriorityResult {
  const red = thresholds.red.map(rule => evaluateRule(rule, metrics));
  const amber = thresholds.amber.map(rule => evaluateRule(rule, metrics));
  const metOf = (outcomes: RuleOutcome[]) =>
    outcomes.filter(o => o.state === 'met').map(o => o.rule);
  const unknownOf = (outcomes: RuleOutcome[]) => outcomes.filter(o => o.state === 'unknown');
  const redMet = metOf(red);
  const amberMet = metOf(amber);
  const unknownRed = unknownOf(red);
  const unknownAmber = unknownOf(amber);

  const describe = (rules: PriorityRule[]) =>
    rules.map(
      rule =>
        `${rule.label}: ${rule.conditions.map(c => describeCondition(c, metrics)).join(' and ')}`
    );

  let underlyingLevel: PriorityResult['underlyingLevel'];
  let incomplete = false;
  let reasons: string[];
  if (redMet.length > 0) {
    underlyingLevel = 'red';
    reasons = describe(redMet);
  } else if (amberMet.length > 0) {
    underlyingLevel = 'amber';
    incomplete = unknownRed.length > 0;
    reasons = describe(amberMet);
    if (incomplete) {
      reasons.push(
        `At least Amber: a Red rule could not be checked. ${unknownRed.map(o => o.why).join('; ')}`
      );
    }
  } else if (unknownRed.length > 0 || unknownAmber.length > 0) {
    underlyingLevel = 'unknown';
    incomplete = true;
    reasons = [
      `Cannot be classified from what is known. ${[...unknownRed, ...unknownAmber].map(o => o.why).join('; ')}`,
    ];
  } else {
    underlyingLevel = 'green';
    reasons = ['No Red or Amber rule is met'];
  }
  const stale = isAdvisoryStale(advisoryAgeHours, thresholds);
  const level: PriorityLevel = stale || underlyingLevel === 'unknown' ? 'grey' : underlyingLevel;
  return { name, level, underlyingLevel, incomplete, reasons, metrics };
}

// Needs-attention order: Red, Amber, then areas that cannot be classified (they cannot be ruled out), then Green
const ORDER: Record<Exclude<PriorityLevel, 'grey'> | 'unknown', number> = {
  red: 0,
  amber: 1,
  unknown: 2,
  green: 3,
};

/** Every area with its priority, worst first (and by people exposed within a level). */
export function prioritise(
  areas: Array<{ name: string; area: ExposureArea }>,
  thresholds: PriorityThresholds,
  advisoryAgeHours: number | null
): PriorityResult[] {
  return areas
    .map(({ name, area }) => evaluateArea(name, areaMetrics(area), thresholds, advisoryAgeHours))
    .sort((a, b) => {
      const byLevel = ORDER[a.underlyingLevel] - ORDER[b.underlyingLevel];
      // People exposed, with an unavailable count sorted below any known one
      return byLevel !== 0 ? byLevel : (b.metrics.people ?? -1) - (a.metrics.people ?? -1);
    });
}

export function countByLevel(results: PriorityResult[]): Record<PriorityLevel, number> {
  const counts: Record<PriorityLevel, number> = { red: 0, amber: 0, green: 0, grey: 0 };
  for (const result of results) counts[result.level] += 1;
  return counts;
}
