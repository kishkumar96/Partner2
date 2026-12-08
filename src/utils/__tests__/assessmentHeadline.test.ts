import { buildAssessmentHeadline, sharePercent } from '../assessmentHeadline';

const area = (name: string, loss: number | null, pop: number | null = 0) => ({
  name,
  totalEconomicDamage: loss,
  totalAffectedPopulation: pop,
});

// Shaped like the Xavier result: one atoll with almost all the loss, two small ones, the rest zero
const xavierLike = [
  area('Atoll A', 34430, 55),
  area('Atoll B', 322, 0),
  area('Atoll C', 289, 9),
  ...Array.from({ length: 10 }, (_, i) => area(`Zero ${i}`, 0)),
];

describe('buildAssessmentHeadline', () => {
  it('names where the damage is concentrated and the smaller areas', () => {
    const h = buildAssessmentHeadline({
      areas: xavierLike,
      sectorRows: [],
      areaSingular: 'island',
      areaPlural: 'islands',
    })!;
    expect(h.sentence).toBe(
      'Estimated damage is concentrated in Atoll A, about 98.3% of the total. Atoll B and Atoll C also have smaller estimated damage.'
    );
    expect(h.priorityAreas.map(a => a.name)).toEqual(['Atoll A', 'Atoll B', 'Atoll C']);
    expect(h.damagedCount).toBe(3);
    expect(h.knownCount).toBe(13);
  });

  it('never ranks a zero-damage area as a priority', () => {
    const h = buildAssessmentHeadline({
      areas: xavierLike,
      sectorRows: [],
      areaSingular: 'island',
      areaPlural: 'islands',
    })!;
    expect(h.priorityAreas.every(a => a.loss > 0)).toBe(true);
  });

  it('states the unclassified share when most damage has no sector', () => {
    const h = buildAssessmentHeadline({
      areas: xavierLike,
      sectorRows: [
        { sector: 'Unknown', loss: 34295 },
        { sector: 'Residential', loss: 746 },
      ],
      areaSingular: 'island',
      areaPlural: 'islands',
    })!;
    expect(h.limitations.join(' ')).toMatch(/97\.9% of estimated damage has no recognised sector/);
  });

  it('always says the figures are model estimates', () => {
    const h = buildAssessmentHeadline({
      areas: [area('A', 10)],
      sectorRows: [],
      areaSingular: 'island',
      areaPlural: 'islands',
    })!;
    expect(h.limitations[0]).toMatch(/model estimates, not observed damage/);
  });

  it('counts areas without a loss figure, not as zero', () => {
    const h = buildAssessmentHeadline({
      areas: [area('A', 100), area('B', null), area('C', 0)],
      sectorRows: [],
      areaSingular: 'island',
      areaPlural: 'islands',
    })!;
    expect(h.knownCount).toBe(2);
    expect(h.limitations.join(' ')).toMatch(/1 of 3 islands have no loss figure/);
    expect(h.sentence).toMatch(/All estimated damage is in A/);
  });

  it('says no damage when every known figure is zero', () => {
    const h = buildAssessmentHeadline({
      areas: [area('A', 0), area('B', 0)],
      sectorRows: [],
      areaSingular: 'island',
      areaPlural: 'islands',
    })!;
    expect(h.sentence).toBe(
      'No direct damage is estimated in any of the 2 islands with a loss figure.'
    );
    expect(h.priorityAreas).toEqual([]);
  });

  it('is null when no area has a loss figure', () => {
    expect(
      buildAssessmentHeadline({
        areas: [area('A', null)],
        sectorRows: [],
        areaSingular: 'island',
        areaPlural: 'islands',
      })
    ).toBeNull();
  });

  it('describes spread damage without calling it concentrated', () => {
    const h = buildAssessmentHeadline({
      areas: [area('A', 40), area('B', 35), area('C', 25)],
      sectorRows: [],
      areaSingular: 'island',
      areaPlural: 'islands',
    })!;
    expect(h.sentence).toBe(
      'Estimated damage is spread across 3 islands; the largest share is A (40%).'
    );
  });
});

describe('sharePercent', () => {
  it.each([
    [0.9826, '98.3%'],
    [0.00919, '0.9%'],
    [0.0000005, '<0.1%'],
    [0.99999, '>99.9%'],
    [1, '100%'],
  ])('%p -> %p', (share, expected) => expect(sharePercent(share)).toBe(expected));
});
