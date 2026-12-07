import {
  assessmentInterpretation,
  assessmentMapCaption,
  assessmentMapKey,
  assessmentMethodRows,
  namedAreaCount,
  NOT_STATED,
} from '../assessmentReport';
import { returnPeriodNote } from '../scenarioReport';

const usd = (value: number) => `US$${(value / 1e6).toFixed(1)}M`;

describe('assessment report interpretation', () => {
  const regions = [
    { Region: 'Penama', Total_Loss: 60e6 },
    { Region: 'Malampa', Total_Loss: 30e6 },
    { Region: 'Sanma', Total_Loss: 6e6 },
    { Region: 'Shefa', Total_Loss: 4e6 },
    { Region: 'Tafea', Total_Loss: null },
  ];

  it('names the areas with most of the loss and their share of the known total', () => {
    const [first] = assessmentInterpretation({
      regions,
      sectors: [],
      formatUsd: usd,
      areaWord: 'province',
    });
    expect(first).toBe(
      'Three of 4 provinces account for 96% of the modelled loss: Penama (US$60.0M), Malampa (US$30.0M) and Sanma (US$6.0M).'
    );
  });

  it('says an unavailable area is left out, not counted as zero', () => {
    const text = assessmentInterpretation({
      regions,
      sectors: [],
      formatUsd: usd,
      areaWord: 'province',
    });
    expect(text[1]).toMatch(
      /unavailable for 1 province; it is left out of these shares, not counted as zero/
    );
  });

  it('discloses loss with no recognised sector and leaves it out of the sector shares', () => {
    const sectors = [
      { Sector: 'Unknown', Total_Loss: 92 },
      { Sector: 'Residential', Total_Loss: 6 },
      { Sector: 'Education', Total_Loss: 2 },
    ];
    const text = assessmentInterpretation({ regions: [], sectors, formatUsd: usd });
    expect(text[0]).toMatch(
      /largest modelled losses are in Residential \(6% of the modelled loss\) and Education \(2% of the modelled loss\)/
    );
    expect(text[1]).toBe(
      '92% of the modelled loss has no recognised sector (given as Unknown or not given), so the sector split describes only the remaining 8%.'
    );
  });

  it('says nothing it cannot support: no rows, no sentences', () => {
    expect(assessmentInterpretation({ regions: [], sectors: [], formatUsd: usd })).toEqual([]);
  });

  it('never rounds a part up to 100%', () => {
    const [first] = assessmentInterpretation({
      regions: [
        { Region: 'A', Total_Loss: 996 },
        { Region: 'B', Total_Loss: 2 },
        { Region: 'C', Total_Loss: 1 },
        { Region: 'D', Total_Loss: 1 },
      ],
      sectors: [],
      formatUsd: String,
    });
    expect(first).toMatch(/account for more than 99% of the modelled loss/);
  });

  it('counts only named areas', () => {
    expect(namedAreaCount([{ Region: '' }, { Region: 'Penama' }, { Region: 'Sanma' }])).toBe(2);
  });

  it('a small unclassified share is not called out', () => {
    const sectors = [
      { Sector: 'Unknown', Total_Loss: 1 },
      { Sector: 'Residential', Total_Loss: 99 },
    ];
    const text = assessmentInterpretation({ regions: [], sectors, formatUsd: usd });
    expect(text.join(' ')).not.toMatch(/no recognised sector/);
  });
});

describe('assessment report map and method', () => {
  it('captions the map by what it is shaded with and points to the key', () => {
    expect(assessmentMapCaption('Vanuatu', 'loss')).toMatch(
      /^Fig\. 1: Modelled economic damage by area, Vanuatu\./
    );
    expect(assessmentMapCaption('Vanuatu', 'wind')).toMatch(/Modelled maximum wind by area/);
    expect(assessmentMapKey('loss').join(' ')).toMatch(/grey area has no loss figure/);
  });

  it('prints "not stated" for what the source data does not give, never a guess', () => {
    const rows = assessmentMethodRows({
      eventName: 'TC Lola',
      eventDate: '2023-10-24',
      country: 'Vanuatu',
      areaCount: 7,
      areaWord: 'province',
      generated: '7 December 2026',
    });
    const value = (label: string) => rows.find(row => row.label === label)?.value;
    expect(value('Event date')).toBe('2023-10-24');
    expect(value('Model and version')).toBe(NOT_STATED);
    expect(value('Valuation year')).toBe(NOT_STATED);
    expect(value('Data source')).toBe(NOT_STATED);
    expect(value('Coverage')).toBe('7 provinces of Vanuatu in the model run');
  });
});

describe('scenario return period in plain words', () => {
  it('is a chance per year, not a schedule', () => {
    expect(returnPeriodNote(100)).toBe(
      'A 100-year return period means an event at least this large has about a 1 in 100 (1%) chance of happening in any one year. It does not mean once every 100 years.'
    );
    expect(returnPeriodNote(250)).toMatch(/1 in 250 \(0\.4%\)/);
  });
});
