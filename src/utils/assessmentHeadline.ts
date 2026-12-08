import { classifiedShare } from '@/utils/sectorLoss';

/** One area as the summary panel holds it: a loss or a population of null means no figure. */
export interface HeadlineArea {
  name: string;
  totalEconomicDamage: number | null;
  totalAffectedPopulation: number | null;
}

export interface HeadlinePriorityArea {
  name: string;
  loss: number;
  /** Share of the estimated damage in the areas with a figure, 0 to 1 */
  share: number;
  population: number | null;
}

export interface AssessmentHeadline {
  /** The finding in one or two plain sentences */
  sentence: string;
  /** Areas with estimated damage above zero, largest first (at most `maxPriority`) */
  priorityAreas: HeadlinePriorityArea[];
  /** How many areas have damage above zero, and how many have a loss figure at all */
  damagedCount: number;
  knownCount: number;
  /** What limits the figures, in plain words. Never empty: the figures are always model estimates. */
  limitations: string[];
}

/** "98.3%", "<0.1%", "100%": a share for a sentence, never rounded to a misleading 0 or 100 */
export function sharePercent(share: number): string {
  const percent = share * 100;
  if (percent > 0 && percent < 0.1) return '<0.1%';
  if (percent < 100 && percent >= 99.95) return '>99.9%';
  return `${Number(percent.toFixed(1)).toString()}%`;
}

function listNames(names: string[]): string {
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/**
 * The summary's first lines: where the estimated damage is, and what limits the figures. Built only
 * from figures the panel already shows; areas without a loss figure are counted, never treated as 0.
 * Returns null when no area has a loss figure (the panel already says so).
 */
export function buildAssessmentHeadline({
  areas,
  sectorRows,
  areaSingular,
  areaPlural,
  maxPriority = 5,
}: {
  areas: ReadonlyArray<HeadlineArea>;
  sectorRows: ReadonlyArray<{ sector: unknown; loss: unknown }>;
  areaSingular: string;
  areaPlural: string;
  maxPriority?: number;
}): AssessmentHeadline | null {
  const known = areas.filter(
    (a): a is HeadlineArea & { totalEconomicDamage: number } =>
      a.totalEconomicDamage !== null && Number.isFinite(a.totalEconomicDamage)
  );
  if (known.length === 0) return null;
  const missing = areas.length - known.length;
  const damaged = known
    .filter(a => a.totalEconomicDamage > 0)
    .sort((a, b) => b.totalEconomicDamage - a.totalEconomicDamage);
  const total = damaged.reduce((sum, a) => sum + a.totalEconomicDamage, 0);
  const unitFor = (n: number) => (n === 1 ? areaSingular : areaPlural);

  const limitations: string[] = [
    'These are model estimates, not observed damage. Field verification is not recorded in this dashboard.',
  ];
  if (missing > 0) {
    limitations.push(
      `${missing} of ${areas.length} ${unitFor(areas.length)} have no loss figure; they are left out, not counted as zero.`
    );
  }
  const { share: unclassified } = classifiedShare(sectorRows);
  if (unclassified !== null && unclassified >= 0.5) {
    limitations.push(
      `${sharePercent(unclassified)} of estimated damage has no recognised sector, so sector figures describe only the remaining ${sharePercent(1 - unclassified)}.`
    );
  }

  if (damaged.length === 0) {
    return {
      sentence: `No direct damage is estimated in any of the ${known.length} ${unitFor(known.length)} with a loss figure.`,
      priorityAreas: [],
      damagedCount: 0,
      knownCount: known.length,
      limitations,
    };
  }

  const priorityAreas = damaged.slice(0, maxPriority).map(a => ({
    name: a.name,
    loss: a.totalEconomicDamage,
    share: a.totalEconomicDamage / total,
    population: a.totalAffectedPopulation,
  }));
  const [top, ...rest] = priorityAreas;
  const others = rest.map(a => a.name).slice(0, 3);
  const more = damaged.length - 1 - others.length;
  const otherItems = more > 0 ? [...others, `${more} more ${unitFor(more)}`] : others;
  const othersText = otherItems.length
    ? ` ${listNames(otherItems)} ${otherItems.length === 1 ? 'also has' : 'also have'} smaller estimated damage.`
    : '';

  let sentence: string;
  if (damaged.length === 1) {
    sentence = `All estimated damage is in ${top.name}; no other ${areaSingular} with a loss figure has any.`;
  } else if (top.share >= 0.5) {
    sentence = `Estimated damage is concentrated in ${top.name}, about ${sharePercent(top.share)} of the total.${othersText}`;
  } else {
    sentence = `Estimated damage is spread across ${damaged.length} ${areaPlural}; the largest share is ${top.name} (${sharePercent(top.share)}).`;
  }

  return {
    sentence,
    priorityAreas,
    damagedCount: damaged.length,
    knownCount: known.length,
    limitations,
  };
}
