import { formatFigure, renderAnswer, type AssistantContext } from '../assistantContext';
import {
  assessmentContextFigures,
  forecastContextFigures,
  scenarioContextFigures,
} from '../assistantContextBuilder';
import type { DisplayCurrency } from '../displayCurrency';

const context: AssistantContext = {
  country: 'Vanuatu',
  view: 'assessment',
  eventName: 'Tropical Cyclone Lola',
  advisory: null,
  status: null,
  currency: 'Values in VUV.',
  areaWord: 'Provinces',
  totals: { 'People exposed': 97564, 'Estimated economic damage (VUV, 2023 prices)': 3100000000 },
  areas: [
    {
      name: 'Shefa',
      figures: {
        'People exposed': 8710,
        'Estimated economic damage (VUV, 2023 prices)': 1310000000,
      },
    },
    { name: 'Malampa', figures: { 'People exposed': 39890 } },
  ],
  sectors: [],
  notes: [],
};

describe('the AI helper’s answers (TC13)', () => {
  const ctx: AssistantContext = {
    ...context,
    eventName: 'Tropical Cyclone Lola 2023',
    totals: { 'People exposed': 10000 },
    areas: [
      {
        name: 'Shefa',
        figures: { 'People exposed': 1000, 'Strongest forecast wind': 'Gale Winds' },
      },
      { name: 'Malampa', figures: { 'People exposed': 9000 } },
    ],
  };
  const value = (id: number, row: string | null, field = 'People exposed') => ({
    id,
    kind: 'value' as const,
    table: row ? ('areas' as const) : ('totals' as const),
    row,
    field,
    of: null,
    rows: null,
  });

  it('fills every figure from the data, and works out shares and sums itself', () => {
    const result = renderAnswer(
      {
        answer:
          'Shefa has [[1]] people exposed, [[2]] of the total. Shefa and Malampa together have [[3]]. In Shefa winds reach [[4]].',
        figures: [
          value(1, 'Shefa'),
          {
            id: 2,
            kind: 'share',
            table: 'areas',
            row: 'Shefa',
            field: 'People exposed',
            of: { table: 'totals', row: null, field: 'People exposed' },
            rows: null,
          },
          {
            id: 3,
            kind: 'sum',
            table: 'areas',
            row: null,
            field: 'People exposed',
            of: null,
            rows: ['Shefa', 'Malampa'],
          },
          value(4, 'Shefa', 'Strongest forecast wind'),
        ],
        unanswerable: false,
      },
      ctx
    );
    expect(result.answer).toBe(
      'Shefa has 1,000 people exposed, 10% of the total. Shefa and Malampa together have 10,000. In Shefa winds reach Gale Winds.'
    );
    expect(result.warnings).toEqual([]);
    expect(result.problems).toEqual([]);
  });

  it('catches a number the model wrote itself: "Shefa has 9,000" when that is Malampa’s', () => {
    const result = renderAnswer(
      { answer: 'Shefa has 9,000 people exposed.', figures: [], unanswerable: false },
      ctx
    );
    expect(result.problems.join()).toMatch(/numbers written without a placeholder: 9,000/);
    expect(result.warnings).toHaveLength(1);
  });

  it('catches a percentage the model wrote itself: "Shefa accounts for 99%"', () => {
    const result = renderAnswer(
      { answer: 'Shefa accounts for 99% of people exposed.', figures: [], unanswerable: false },
      ctx
    );
    expect(result.problems.join()).toMatch(/99%/);
  });

  it('catches one area’s figure put in a sentence about another', () => {
    const result = renderAnswer(
      {
        answer: 'Shefa has [[1]] people exposed.',
        figures: [value(1, 'Malampa')],
        unanswerable: false,
      },
      ctx
    );
    expect(result.problems.join()).toMatch(
      /Malampa's figure, in a sentence that does not name Malampa/
    );
  });

  it('says when a figure is not in the data, and never invents one', () => {
    const result = renderAnswer(
      {
        answer: 'Penama has [[1]] people exposed; [[2]] more.',
        figures: [value(1, 'Penama')],
        unanswerable: false,
      },
      ctx
    );
    expect(result.answer).toBe(
      'Penama has [figure not found] people exposed; [figure not found] more.'
    );
    expect(result.problems.join()).toMatch(/no figure "Penama · People exposed"/);
    expect(result.problems.join()).toMatch(/\[\[2\]\] is used but not listed/);
  });

  it('lets numbers that are part of the given names through: the event "TC Lola 2023"', () => {
    const result = renderAnswer(
      {
        answer: 'For Tropical Cyclone Lola 2023, Shefa had [[1]].',
        figures: [value(1, 'Shefa')],
        unanswerable: false,
      },
      ctx
    );
    expect(result.problems).toEqual([]);
    expect(formatFigure(1310000000)).toBe('1.31 billion');
  });
});

describe('what the helper is given', () => {
  const vuv: DisplayCurrency = {
    code: 'VUV',
    name: 'Vatu',
    symbol: 'VT',
    perUsd: 100,
    rateDate: '2026-12-17',
    rateSource: 'x',
    isUsd: false,
    priceYear: 2023,
  };

  it('labels money with its currency and price year, converts it, and leaves out what is unavailable', () => {
    const figures = assessmentContextFigures(
      {
        national: { Total_Loss: 2, Population_Exposed_To_Any_Hazard: '10' },
        regions: [{ Region: 'Shefa', Total_Loss: 1.5, Damaged_Buildings: null }, { Region: '' }],
        sectors: [{ Sector: 'Health', Total_Loss: 0 }],
      },
      vuv
    );
    expect(figures.totals).toEqual({
      'People exposed': 10,
      'Estimated economic damage (VUV, 2023 prices)': 200,
    });
    expect(figures.areas).toEqual([
      { name: 'Shefa', figures: { 'Estimated economic damage (VUV, 2023 prices)': 150 } },
    ]);
    expect(figures.sectors[0].figures['Estimated economic damage (VUV, 2023 prices)']).toBe(0);
  });

  it('gives a forecast’s areas and wind bands', () => {
    const totals = (population: number | null) => ({
      population,
      buildings: null,
      residentialBuildings: null,
      nonresidentialBuildings: null,
      buildingValue: 3,
      roadKm: null,
      roadValue: null,
      cropValue: null,
      infrastructureValue: null,
      evacuationCentres: null,
      healthFacilities: 2,
      schools: null,
    });
    const area = (name: string, population: number) =>
      ({
        name,
        overallWinds: 'Gale Winds',
        minWindKmph: null,
        maxWindKmph: null,
        exposed: totals(population),
        inFloodplains: totals(null),
        inTrackUncertainty: totals(null),
        total: totals(null),
        totalPopulation: null,
        totalBuildings: null,
        populationInFloodplains: null,
        populationInTrackUncertainty: 40,
        quality: {},
      }) as never;
    const figures = forecastContextFigures(
      {
        national: area('Vanuatu', 900),
        regions: [area('Shefa', 500)],
        byWindDanger: [{ label: 'Gale Winds', value: 34, totals: totals(900), quality: {} }],
        byTrackDistance: [],
        facilities: [],
        layers: {} as never,
      } as never,
      vuv
    );
    expect(figures.totals['People exposed to forecast winds']).toBe(900);
    expect(figures.totals['People under Gale Winds']).toBe(900);
    expect(figures.areas[0]).toEqual({
      name: 'Shefa',
      figures: {
        'Strongest forecast wind': 'Gale Winds',
        'People exposed to forecast winds': 500,
        'Building value potentially exposed (VUV, 2023 prices)': 300,
        'Health facilities exposed': 2,
        'People within the track uncertainty': 40,
      },
    });
  });

  it('gives a scenario’s national totals, sectors and asset types, and nothing while it loads', () => {
    const usd: DisplayCurrency = {
      code: 'USD',
      name: 'US dollar',
      symbol: '$',
      perUsd: 1,
      rateDate: null,
      rateSource: null,
      isUsd: true,
    };
    const row = (name: string, sector: string, totalLoss: number | null) => ({
      name,
      sector,
      totalLoss,
      exposedCount: null,
      exposedValue: null,
      averageInundationDepth: null,
    });
    const figures = scenarioContextFigures(
      { total_loss: 1000, exposed_population: 50 },
      { sectors: [row('Housing', '', 600)], assetTypes: [row('Houses', 'Housing', 550)] },
      usd
    );
    expect(figures.totals).toEqual({ 'Estimated loss (USD)': 1000, 'People exposed': 50 });
    expect(figures.areas).toEqual([]);
    expect(figures.sectors.map(s => s.name)).toEqual(['Housing', 'Housing: Houses']);
    expect(scenarioContextFigures(null, null, usd)).toEqual({ totals: {}, areas: [], sectors: [] });
  });
});
