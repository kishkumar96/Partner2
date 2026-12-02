/**
 * What the dashboard SAYS when exposure data is unavailable (TD-016): never "nothing is exposed", never a 0 that
 * was not measured, and always a note of what is left out.
 */
import { buildForecastInsight } from '../forecastInsight';
import { compareForecasts } from '../forecastComparison';
import { exposedBuildings, exposedPeople, buildForecastTimeline } from '../forecastTimeline';
import { exposureFixture } from '../testing/forecastFixtures';
import { buildForecastExposure, type ForecastExposure } from '../forecastExposure';

const NATIONAL_PEOPLE = ['Exposed_Population'];
const insightOf = (exposure: ForecastExposure) =>
  buildForecastInsight({ exposure, countryName: 'Cook Islands' });

describe('a forecast with nothing exposed, and one where that cannot be told', () => {
  it('says "No area ... is forecast to see gale-force winds" only when every count is known and zero', () => {
    const none = exposureFixture({ regions: [{ name: 'A', winds: '', people: 0 }] });
    const insight = insightOf(none);
    expect(insight.level).toBe('none');
    expect(insight.headline).toBe('No area of Cook Islands is forecast to see gale-force winds.');
  });

  it('does NOT say that when the national people and buildings figures are unavailable', () => {
    const gap = exposureFixture({
      regions: [{ name: 'A', winds: '', people: 0 }],
      omitNationalColumns: [...NATIONAL_PEOPLE, 'Exposed_Buildings'],
    });
    const insight = insightOf(gap);
    expect(insight.level).toBe('unknown');
    expect(insight.headline).toContain('cannot be confirmed');
    expect(insight.headline).not.toMatch(/No area of/);
    expect(insight.detail).toContain('not the same as nothing being exposed');
  });

  it('does not say it when one area is unavailable, even if the national row says zero', () => {
    const gap = exposureFixture({
      regions: [
        { name: 'A', winds: '', people: 0 },
        { name: 'B', winds: '', people: 0 },
      ],
      omitRegionalColumns: [],
    });
    // make B's counts unavailable
    gap.regions[1].exposed.population = null;
    gap.regions[1].exposed.buildings = null;
    const insight = insightOf(gap);
    expect(insight.level).toBe('unknown');
    expect(insight.unavailableAreas).toEqual(['B']);
  });

  it('shows dashes in the figures, not 0, for an unknown forecast', () => {
    const gap = exposureFixture({
      regions: [{ name: 'A', winds: '', people: 0 }],
      omitNationalColumns: ['Exposed_Population', 'Exposed_Buildings', 'Exposed_Health_Facilties'],
    });
    const insight = insightOf(gap);
    expect(insight.people.text).toBe('—');
    expect(insight.people.exposed).toBeNull();
    expect(insight.buildings.text).toBe('—');
    expect(insight.facilities.health).toBeNull();
    expect(insight.facilities.total).toBeNull();
    expect(insight.dataGaps).toEqual(
      expect.arrayContaining(['people exposed', 'buildings exposed', 'health facilities'])
    );
  });
});

describe('a forecast with known exposure and some figures unavailable', () => {
  const partial = () =>
    exposureFixture({
      regions: [
        { name: 'Known', winds: 'Gale Winds', people: 300 },
        { name: 'Other', winds: 'Gale Winds', people: 200 },
        { name: 'Gap', winds: 'Gale Winds', people: 50 },
      ],
    });

  it('still reports the exposure that is known, and lists areas whose figures are missing', () => {
    const exposure = partial();
    const gap = exposure.regions.find(area => area.name === 'Gap')!;
    gap.exposed.population = null;
    gap.exposed.buildings = null;
    const insight = insightOf(exposure);
    expect(insight.level).toBe('forecast'); // known evidence decides what it can
    expect(insight.areas.map(area => area.name).sort()).toEqual(['Known', 'Other']);
    expect(insight.unavailableAreas).toEqual(['Gap']);
    expect(insight.detail).toContain('Exposure figures are unavailable for Gap');
    expect(insight.detail).toContain('does not mean it is unaffected');
  });

  it('says the number of people is unavailable instead of "0 people" when the national figure is missing', () => {
    const exposure = exposureFixture({
      regions: [{ name: 'Known', winds: 'Gale Winds', people: 300 }],
      omitNationalColumns: ['Exposed_Population'],
    });
    const insight = insightOf(exposure);
    expect(insight.level).toBe('forecast'); // an area is known exposed
    expect(insight.people.exposed).toBeNull();
    expect(insight.detail).toContain('number of people in areas under these winds is unavailable');
    expect(insight.detail).not.toMatch(/\b0 people/);
  });

  it('does not give a confirmed/possible split when a band count is unavailable', () => {
    const exposure = partial();
    exposure.byWindDanger = [
      { label: 'Gale Winds', value: 34, totals: { ...exposure.regions[0].exposed }, quality: {} },
      {
        label: 'Possible Gale Winds',
        value: 34,
        totals: { ...exposure.regions[0].exposed, population: null },
        quality: { 'band.population': 'missing' },
      },
    ];
    const insight = insightOf(exposure);
    expect(insight.people.confirmed).toBeNull();
    expect(insight.people.possible).toBeNull();
  });

  it('gives the facilities total only when all three are known', () => {
    const known = insightOf(
      exposureFixture({
        regions: [{ name: 'A', winds: 'Gale Winds', people: 5, health: 1, schools: 2, evac: 3 }],
      })
    );
    expect(known.facilities).toMatchObject({
      health: 1,
      schools: 2,
      evacuationCentres: 3,
      total: 6,
    });
    const gap = insightOf(
      exposureFixture({
        regions: [{ name: 'A', winds: 'Gale Winds', people: 5, health: 1, schools: 2, evac: 3 }],
        omitNationalColumns: ['Exposed_Schools'],
      })
    );
    expect(gap.facilities).toMatchObject({
      health: 1,
      schools: null,
      evacuationCentres: 3,
      total: null,
    });
  });
});

describe('exposedPeople and exposedBuildings never invent a number', () => {
  it('use the national row, and are null when it has no value (not replaced by a sum of areas)', () => {
    const exposure = exposureFixture({
      regions: [{ name: 'A', winds: 'Gale Winds', people: 100 }],
      omitNationalColumns: ['Exposed_Population'],
    });
    expect(exposedPeople(exposure)).toBeNull();
    expect(exposedBuildings(exposure)).toBe(exposure.national!.exposed.buildings);
  });

  it('without a national row, sum the areas only when every area is known', () => {
    const full = buildForecastExposure({
      national: [],
      regional: [
        { Region: 'A', Exposed_Population: 300, Exposed_Buildings: 1 },
        { Region: 'B', Exposed_Population: 200, Exposed_Buildings: 1 },
      ],
      byWindSpeed: [],
      byTrackDistance: [],
    })!;
    expect(exposedPeople(full)).toBe(500);
    const gap = buildForecastExposure({
      national: [],
      regional: [
        { Region: 'A', Exposed_Population: 300, Exposed_Buildings: 1 },
        { Region: 'B', Exposed_Population: 200, Exposed_Buildings: 1 },
        { Region: 'C', Exposed_Buildings: 1 }, // people missing
      ],
      byWindSpeed: [],
      byTrackDistance: [],
    })!;
    expect(exposedPeople(gap)).toBeNull(); // never an unqualified 500
    expect(exposedBuildings(gap)).toBe(3);
  });
});

describe('comparing two advisories', () => {
  const advisory = (people: number | null, aPeople: number) => {
    const exposure = exposureFixture({
      regions: [{ name: 'A', winds: 'Gale Winds', people: aPeople }],
      ...(people === null ? { omitNationalColumns: ['Exposed_Population'] } : {}),
    });
    if (people !== null) exposure.national!.exposed.population = people;
    return exposure;
  };

  it('computes a change only between two known figures', () => {
    expect(compareForecasts(advisory(120, 120), advisory(100, 100)).people).toBe(20);
    expect(compareForecasts(advisory(80, 80), advisory(100, 100)).people).toBe(-20);
    expect(compareForecasts(advisory(100, 100), advisory(100, 100)).people).toBe(0);
  });

  it('reports "not comparable" (null), never a made-up change, when either advisory has no value', () => {
    expect(compareForecasts(advisory(null, 100), advisory(100, 100)).people).toBeNull();
    expect(compareForecasts(advisory(100, 100), advisory(null, 100)).people).toBeNull();
  });

  it('is never "unchanged" when a figure could not be compared', () => {
    const change = compareForecasts(advisory(null, 100), advisory(100, 100));
    expect(change.unchanged).toBe(false);
    expect(compareForecasts(advisory(100, 100), advisory(100, 100)).unchanged).toBe(true);
  });

  it('does not claim an area is newly exposed, or no longer exposed, from an unavailable count', () => {
    const before = exposureFixture({
      regions: [
        { name: 'A', winds: 'Gale Winds', people: 50 },
        { name: 'B', winds: 'Gale Winds', people: 50 },
      ],
    });
    const after = exposureFixture({
      regions: [
        { name: 'A', winds: 'Gale Winds', people: 50 },
        { name: 'B', winds: 'Gale Winds', people: 50 },
      ],
    });
    after.regions.find(area => area.name === 'B')!.exposed.population = null;
    after.regions.find(area => area.name === 'B')!.exposed.buildings = null;
    const change = compareForecasts(after, before);
    expect(change.noLongerExposed).toEqual([]); // B is unknown now, not "no longer exposed"
    expect(change.newlyExposed).toEqual([]);
    // and the reverse: B unknown before, known exposed now: not "newly exposed" either
    const reverse = compareForecasts(before, after);
    expect(reverse.newlyExposed).toEqual([]);
  });

  it('still reports a genuine change: known zero to known exposed is newly exposed', () => {
    const before = exposureFixture({ regions: [{ name: 'A', winds: '', people: 0 }] });
    const after = exposureFixture({ regions: [{ name: 'A', winds: 'Gale Winds', people: 40 }] });
    expect(compareForecasts(after, before).newlyExposed).toEqual(['A']);
    expect(compareForecasts(before, after).noLongerExposed).toEqual(['A']);
  });
});

describe('the advisory trend leaves out advisories it cannot measure', () => {
  const point = (id: string, hour: number, people: number | null) => ({
    id,
    issuedAt: `2026-11-18T${String(hour).padStart(2, '0')}:00:00Z`,
    people,
    buildings: people,
    strongest: null,
  });

  it('does not plot an unavailable advisory as 0, and says how many were left out', () => {
    const exposure = exposureFixture({
      regions: [{ name: 'A', winds: 'Gale Winds', people: 100 }],
    });
    const insight = buildForecastInsight({
      exposure,
      countryName: 'X',
      issuedAt: '2026-11-18T18:00:00Z',
      latestIssuedAt: '2026-11-18T18:00:00Z',
      timeline: [point('a', 6, 100), point('b', 12, null), point('c', 18, 300)],
    });
    expect(insight.trend?.peak.people).toBe(300);
    expect(insight.trend?.summary).toContain(
      '1 advisory is left out of this comparison: exposure unavailable'
    );
    expect(insight.trend?.summary).not.toMatch(/\b0 people|no one/);
  });

  it('has no trend when fewer than two advisories can be measured', () => {
    const exposure = exposureFixture({
      regions: [{ name: 'A', winds: 'Gale Winds', people: 100 }],
    });
    const insight = buildForecastInsight({
      exposure,
      countryName: 'X',
      timeline: [point('a', 6, 100), point('b', 12, null)],
    });
    expect(insight.trend).toBeNull();
  });

  it('does not claim a direction when the latest figure is unavailable', () => {
    const exposure = exposureFixture({
      regions: [{ name: 'A', winds: 'Gale Winds', people: 100 }],
    });
    const insight = buildForecastInsight({
      exposure,
      countryName: 'X',
      issuedAt: '2026-11-18T18:00:00Z',
      timeline: [point('a', 6, 100), point('b', 12, 400), point('c', 18, null)],
    });
    expect(insight.trend?.summary).not.toMatch(/rising|falling/);
  });

  it('timeline points carry null, not 0, for a run with no figure', () => {
    const noFigure = exposureFixture({
      regions: [{ name: 'A', winds: 'Gale Winds', people: 100 }],
      omitNationalColumns: ['Exposed_Population'],
    });
    const points = buildForecastTimeline(
      [
        {
          id: 'r1',
          isForecast: true,
          countryCode: 'CK',
          name: 'Xavier',
          cycloneName: '2026111818_Xavier',
          trackIssuedTime: '2026-11-18T18:00:00Z',
          modelRunStatus: 'complete',
        } as never,
      ],
      { countryCode: 'CK', name: 'Xavier', cycloneName: '2026111818_Xavier' },
      () => noFigure
    );
    expect(points[0].people).toBeNull();
  });
});
