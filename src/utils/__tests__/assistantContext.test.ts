import { checkAnswer, numbersInText, type AssistantContext } from '../assistantContext';
import { assessmentContextFigures, forecastContextFigures } from '../assistantContextBuilder';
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

describe('the AI helper’s answer check (TC13)', () => {
  it('reads numbers as written, leaving out years, times and small counts', () => {
    expect(
      numbersInText(
        'About 8,710 people in Shefa; VT 1.31B; 42% of 2023 losses at 11:00 in 3 provinces'
      ).map(n => n.value)
    ).toEqual([8710, 1.31e9, 42]);
    expect(numbersInText('1.3 million people')[0].value).toBe(1.3e6);
  });

  it('ticks figures found in the data and has nothing to warn about', () => {
    const result = checkAnswer(
      {
        answer: 'Shefa has about 8,710 people exposed and about VT 1.31B of estimated damage.',
        figures: [
          { table: 'areas', row: 'Shefa', field: 'People exposed', value: 8710 },
          {
            table: 'areas',
            row: 'shefa',
            field: 'Estimated economic damage (VUV, 2023 prices)',
            value: 1310000000,
          },
        ],
        unanswerable: false,
      },
      context
    );
    expect(result.figures.every(f => f.verified)).toBe(true);
    expect(result.warnings).toEqual([]);
  });

  it('warns about a figure the data does not have, or a different value', () => {
    const result = checkAnswer(
      {
        answer: 'Penama has 5,000 people exposed.',
        figures: [
          { table: 'areas', row: 'Penama', field: 'People exposed', value: 5000 },
          { table: 'areas', row: 'Malampa', field: 'People exposed', value: 12000 },
        ],
        unanswerable: false,
      },
      context
    );
    expect(result.figures.map(f => f.verified)).toEqual([false, false]);
    expect(result.warnings[0]).toMatch(/2 figures in this answer could not be found/);
    expect(result.warnings[1]).toMatch(/not found in the data on screen \(5,000\)/);
  });

  it('accepts rounding in the text, and totals it worked out from the data', () => {
    const result = checkAnswer(
      {
        answer: 'Nearly 97,600 people were exposed, about 3.1 billion vatu.',
        figures: [],
        unanswerable: false,
      },
      context
    );
    expect(result.warnings).toEqual([]);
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
});
