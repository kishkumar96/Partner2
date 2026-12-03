/**
 * TD-021 Batch 0: characterization of the loss figures extracted (unchanged) from SummaryPanel,
 * BottomTabs and ExportButtons, and of the two converters in realDataLoader that were private.
 * "CURRENT:" tests reproduce a defect listed in docs/LOSS_DAMAGE_AUDIT.md on purpose. When the
 * defect is corrected (TD-021A to F), replace the expectation with the approved semantics; do not
 * keep the wrong behaviour to keep the test green.
 */
import {
  aggregateSectorRows,
  csvCells,
  csvTotalsOf,
  formatSummaryCurrency,
  formatSummaryNumber,
  formatSummaryPercent,
  knownTotal,
  pdfFigure,
  pdfHeadlineTotals,
  situationNarrative,
  regionalDamageFigures,
  scenarioTotalsOf,
} from '@/utils/lossFigures';
import { convertAssetEconomicData, convertSectorEconomicData } from '@/utils/realDataLoader';

describe('formatters (L-18, corrected in TD-021A)', () => {
  it('format known values', () => {
    expect(formatSummaryCurrency(1_500_000)).toBe('US$1.5M');
    expect(formatSummaryCurrency(0)).toBe('US$0');
    expect(formatSummaryNumber(12345)).toBe('12,345');
    expect(formatSummaryNumber(0)).toBe('0');
    expect(formatSummaryPercent(1, 4)).toBe('25%');
    expect(formatSummaryPercent(0, 4)).toBe('0%'); // a known zero over a known denominator
  });

  it('unavailable values are a dash, never zero', () => {
    for (const missing of [null, undefined, '', NaN, 'abc', Infinity]) {
      expect(formatSummaryCurrency(missing as never)).toBe('—');
      expect(formatSummaryNumber(missing as never)).toBe('—');
    }
    expect(formatSummaryPercent(5, 0)).toBe('—'); // undefined: zero denominator
    expect(formatSummaryPercent(5, undefined)).toBe('—'); // missing denominator
    expect(formatSummaryPercent(undefined, 5)).toBe('—'); // missing numerator
  });
});

describe('scenarioTotalsOf (L-17, corrected in TD-021A)', () => {
  it('known values pass through', () => {
    expect(scenarioTotalsOf({ total_loss: 5, exposed_population: 7 })).toEqual({
      totalLoss: 5,
      affectedPopulation: 7,
      status: 'available',
      reasons: [],
    });
  });

  it('known zeros are a result of zero, not an unavailable result', () => {
    const zeros = scenarioTotalsOf({ total_loss: 0, exposed_population: 0 });
    expect(zeros).toMatchObject({ totalLoss: 0, affectedPopulation: 0, status: 'available' });
  });

  it('null, blank, invalid and absent values are unavailable, and never look like the zeros', () => {
    const zeros = scenarioTotalsOf({ total_loss: 0, exposed_population: 0 });
    for (const row of [
      { total_loss: null, exposed_population: null },
      { total_loss: '', exposed_population: '' },
      { total_loss: 'abc', exposed_population: NaN },
      {},
    ]) {
      const totals = scenarioTotalsOf(row);
      expect(totals).toMatchObject({
        totalLoss: null,
        affectedPopulation: null,
        status: 'unavailable',
      });
      expect(totals).not.toEqual(zeros);
      expect(totals?.reasons).toHaveLength(2);
    }
  });

  it('one unavailable value stays unavailable beside a known one', () => {
    expect(scenarioTotalsOf({ total_loss: 1500000 })).toMatchObject({
      totalLoss: 1500000,
      affectedPopulation: null,
      status: 'partial',
    });
  });

  it('no row gives no scenario totals, so the event totals are used', () => {
    expect(scenarioTotalsOf(null)).toBeNull();
    expect(scenarioTotalsOf(undefined)).toBeNull();
  });
});

describe('csvTotalsOf (L-2, L-19)', () => {
  const regions = [
    {
      Region: 'A',
      Total_Loss: '10',
      Total_Population: '100',
      Population_Exposed_To_Any_Hazard: '5',
    },
    { Region: 'B', Total_Loss: '', Total_Population: '', Population_Exposed_To_Any_Hazard: '' },
  ];

  it('uses the selected regions when one is selected, else the national row', () => {
    expect(
      csvTotalsOf({
        selectedRegion: 'A',
        regionFilteredData: regions,
        nationalSummary: [],
        regionalSummary: regions,
      })
    ).toEqual({
      totalLoss: 10,
      totalPopulation: 100,
      affectedPopulation: 5,
      districtCount: 2,
      lossCoverage: '1 of 2', // region B has no loss figure: the sum is labelled partial
    });
    expect(
      csvTotalsOf({
        selectedRegion: null,
        regionFilteredData: [],
        nationalSummary: [{ Total_Loss: '99' }],
        regionalSummary: regions,
      })
    ).toMatchObject({
      totalLoss: 99,
      totalPopulation: null, // the national row has none: unavailable, not 0
      affectedPopulation: null,
      districtCount: 2,
    });
  });

  it('a region with a blank loss is not a zero: the sum is labelled partial, and a complete one is not', () => {
    const partial = csvTotalsOf({
      selectedRegion: 'A',
      regionFilteredData: regions,
      nationalSummary: [],
      regionalSummary: regions,
    });
    expect(partial?.lossCoverage).toBe('1 of 2');
    const complete = csvTotalsOf({
      selectedRegion: 'A',
      regionFilteredData: [regions[0]],
      nationalSummary: [],
      regionalSummary: regions,
    });
    expect(complete?.lossCoverage).toBeUndefined();
  });

  it('a blank national loss is unavailable, not a known $0 (TD-021C)', () => {
    expect(
      csvTotalsOf({
        selectedRegion: null,
        regionFilteredData: [],
        nationalSummary: [{ Total_Loss: '' }],
        regionalSummary: [],
      })?.totalLoss
    ).toBeNull();
  });

  it('nothing at all gives no totals', () => {
    expect(
      csvTotalsOf({
        selectedRegion: null,
        regionFilteredData: [],
        nationalSummary: [],
        regionalSummary: [],
      })
    ).toBeNull();
  });
});

describe('regionalDamageFigures (L-20, corrected in TD-021C; its tab is unreachable, see the audit)', () => {
  it('known values give the ratios', () => {
    const f = regionalDamageFigures({
      Total_Population: 1000,
      Total_Buildings: 200,
      Damaged_Buildings: 50,
      Total_Loss: 2_000_000,
      Damaged_Road_km: 3,
    });
    expect(f.lossPerCapita).toEqual({ status: 'known', value: 2000 });
    expect(f.damagePercent).toEqual({ status: 'known', value: 25 });
    expect(f.roadKm).toBe(3);
  });

  it('a known zero loss over a known population is a known zero', () => {
    expect(regionalDamageFigures({ Total_Population: 1000, Total_Loss: 0 }).lossPerCapita).toEqual({
      status: 'known',
      value: 0,
    });
  });

  it('a missing population gives no loss per capita (never the whole loss) and no population of 1', () => {
    for (const population of [undefined, '', null]) {
      const f = regionalDamageFigures({
        Total_Population: population,
        Total_Buildings: 200,
        Damaged_Buildings: 50,
        Total_Loss: 2_500_000,
      });
      expect(f.population).toBeNull();
      expect(f.lossPerCapita.status).toBe('missing');
      expect(f.totalLoss).toBe(2_500_000);
    }
  });

  it('a zero population makes the ratio undefined, not the loss', () => {
    const f = regionalDamageFigures({ Total_Population: 0, Total_Loss: 8 });
    expect(f.lossPerCapita).toMatchObject({ status: 'invalid' });
  });

  it('missing buildings give no damage percentage (not damaged x 100); a zero building count is undefined', () => {
    expect(
      regionalDamageFigures({ Total_Buildings: '', Damaged_Buildings: 7 }).damagePercent.status
    ).toBe('missing');
    expect(
      regionalDamageFigures({ Total_Buildings: 0, Damaged_Buildings: 7 }).damagePercent.status
    ).toBe('invalid');
  });

  it('a missing loss over a known population is unavailable', () => {
    expect(
      regionalDamageFigures({ Total_Population: 100, Total_Loss: '' }).lossPerCapita.status
    ).toBe('missing');
  });

  it('junk road km is unavailable (not NaN, not 0)', () => {
    expect(regionalDamageFigures({ Damaged_Road_km: 'abc' }).roadKm).toBeNull();
    expect(regionalDamageFigures({ Damaged_Road_km: 0 }).roadKm).toBe(0);
  });
});

describe('aggregateSectorRows (L-21, corrected in TD-021C and D)', () => {
  it('sums known values across regions; a figure no row has is unavailable, not 0', () => {
    const rows = aggregateSectorRows([
      { Sector: 'Health', Region: 'A', Total_Loss: 3, Number_Damaged_Buildings: 1 },
      { Sector: 'Health', Region: 'B', Total_Loss: 4, Number_Damaged_Buildings: 2 },
    ]);
    expect(rows).toEqual([
      {
        Sector: 'Health',
        Number_Exposed_Buildings: null,
        Number_Damaged_Buildings: 3,
        Building_Loss: null,
        Total_Loss: 7,
      },
    ]);
  });

  it('a missing sector is its own key and is not merged into a supplied "Unknown"', () => {
    const rows = aggregateSectorRows([
      { Sector: 'Unknown', Total_Loss: 10 },
      { Sector: '', Total_Loss: 5 },
      { Total_Loss: '' },
    ]);
    expect(rows.map(r => [r.Sector, r.Total_Loss])).toEqual([
      ['Unknown', 10],
      ['(no sector given)', 5],
    ]);
  });

  it('an unavailable loss adds nothing, and a sector with none known has none', () => {
    const rows = aggregateSectorRows([
      { Sector: 'Health', Total_Loss: '' },
      { Sector: 'Health', Total_Loss: null },
      { Sector: 'Education', Total_Loss: 0 },
    ]);
    expect(rows.find(r => r.Sector === 'Health')?.Total_Loss).toBeNull();
    expect(rows.find(r => r.Sector === 'Education')?.Total_Loss).toBe(0);
  });

  it('a sector name never seen before is kept', () => {
    expect(aggregateSectorRows([{ Sector: 'Tourism', Total_Loss: 2 }])[0].Sector).toBe('Tourism');
  });
});

describe('pdfHeadlineTotals (L-22, corrected in TD-021C)', () => {
  const base = {
    events: [],
    economicDamageData: [],
    exposureData: [],
    sectorRows: [],
    nationalSummary: {},
  };

  it('takes the first source with a known value', () => {
    expect(
      pdfHeadlineTotals({
        ...base,
        economicDamageData: [{ totalLoss: 5 }],
        events: [{ totalEconomicDamage: 9 }],
        nationalSummary: { Total_Loss: 11 },
      }).totalLoss
    ).toBe(5);
  });

  it('a known zero in the first source stays zero and does not fall through to another source', () => {
    const t = pdfHeadlineTotals({
      ...base,
      economicDamageData: [{ totalLoss: 0 }],
      events: [{ totalEconomicDamage: 9 }],
      nationalSummary: { Total_Loss: 11 },
    });
    expect(t.totalLoss).toBe(0);
  });

  it('an unavailable first source does fall through to the next source that knows', () => {
    expect(
      pdfHeadlineTotals({
        ...base,
        economicDamageData: [{ totalLoss: null }],
        events: [{ totalEconomicDamage: 9 }],
        nationalSummary: { Total_Loss: 11 },
      }).totalLoss
    ).toBe(9);
    expect(
      pdfHeadlineTotals({
        ...base,
        economicDamageData: [{ totalLoss: null }],
        nationalSummary: { Total_Loss: 11 },
      }).totalLoss
    ).toBe(11);
  });

  it('known zero damaged buildings in the sector rows stays zero (it is not the national figure)', () => {
    expect(
      pdfHeadlineTotals({
        ...base,
        sectorRows: [{ Number_Damaged_Buildings: 0 }],
        nationalSummary: { Damaged_Buildings: 40 },
      }).damagedBuildings
    ).toBe(0);
  });

  it('a blank sector figure is unavailable and falls to the national figure', () => {
    expect(
      pdfHeadlineTotals({
        ...base,
        sectorRows: [{ Number_Damaged_Buildings: '' }],
        nationalSummary: { Damaged_Buildings: 40 },
      }).damagedBuildings
    ).toBe(40);
  });

  it('nothing known anywhere is null for every figure, not 0', () => {
    const t = pdfHeadlineTotals(base);
    expect(t).toEqual({
      totalLoss: null,
      totalAffectedPop: null,
      damagedBuildings: null,
      exposedBuildings: null,
    });
  });
});

describe('PDF figures and narrative (TD-021C)', () => {
  const fmt = (n: number) => n.toLocaleString('en-US');

  it('pdfFigure: a dash when unavailable, the number (zero included) when known', () => {
    expect(pdfFigure(null, fmt)).toBe('—');
    expect(pdfFigure(0, fmt)).toBe('0');
    expect(pdfFigure(1234, fmt)).toBe('1,234');
  });

  const narrative = (over: object) =>
    situationNarrative({
      eventName: 'TC Test',
      country: 'Vanuatu',
      totalAffectedPop: null,
      damagedBuildings: null,
      exposedBuildings: null,
      totalLoss: null,
      formatInteger: fmt,
      formatUsd: n => `$${fmt(n)}`,
      ...over,
    });

  it('claims damage only when a known loss or damaged count above zero supports it', () => {
    expect(narrative({})).not.toMatch(/damage/);
    expect(narrative({ totalLoss: 0, damagedBuildings: 0 })).not.toMatch(/damage across/);
    expect(narrative({ totalLoss: 250000 })).toMatch(/modelled damage across the areas assessed/);
    expect(narrative({ totalLoss: 250000 })).toMatch(/\$250,000/);
  });

  it('leaves out an unavailable figure instead of writing 0, and names the exposed count only when known', () => {
    expect(narrative({ damagedBuildings: 12 })).toMatch(/12 buildings were damaged\. /);
    expect(narrative({ damagedBuildings: 12, exposedBuildings: 500 })).toMatch(
      /12 buildings were damaged out of 500 in the exposed area/
    );
    expect(narrative({ totalAffectedPop: null })).not.toMatch(/people were exposed/);
    expect(narrative({ totalAffectedPop: 3000 })).toMatch(/3,000 people were exposed/);
  });
});

describe('convertSectorEconomicData / convertAssetEconomicData (L-21, L-24, L-25; corrected in TD-021C)', () => {
  const record = { id: 'e1', date: '2024-02-03', countryCode: 'VU' as const };
  const noise = jest.spyOn(console, 'log').mockImplementation(() => undefined);
  afterAll(() => noise.mockRestore());

  it('known values', () => {
    const [row] = convertSectorEconomicData(
      [
        {
          Sector: 'Health',
          Total_Loss: 10,
          Total_Wind_Loss: 6,
          Total_Fluvial_Loss: 1,
          Total_Coastal_Loss: 3,
          Number_Damaged_Buildings: 4,
          Number_Exposed_Buildings: 9,
        },
      ],
      record
    );
    expect(row).toMatchObject({
      sectorId: 'Health',
      totalLoss: 10,
      directLoss: 6,
      indirectLoss: 4,
      buildingCount: 4,
      year: 2024,
    });
  });

  it('zero damaged buildings stays zero; the exposed count is never substituted', () => {
    const [row] = convertSectorEconomicData(
      [{ Sector: 'Health', Number_Damaged_Buildings: 0, Number_Exposed_Buildings: 500 }],
      record
    );
    expect(row.buildingCount).toBe(0);
    const [asset] = convertAssetEconomicData(
      [{ Asset: 'House', Number_Damaged: 0, Number_Exposed: 500 }],
      record
    );
    expect(asset.assetCount).toBe(0);
  });

  it('a missing damaged count is unavailable (null), not the exposed count', () => {
    const [row] = convertSectorEconomicData(
      [{ Sector: 'Health', Number_Damaged_Buildings: '', Number_Exposed_Buildings: 500 }],
      record
    );
    expect(row.buildingCount).toBeNull();
    const [asset] = convertAssetEconomicData([{ Asset: 'House', Number_Exposed: 500 }], record);
    expect(asset.assetCount).toBeNull();
  });

  it('missing losses are unavailable (null), not 0, and a known zero stays 0', () => {
    const [missing] = convertSectorEconomicData(
      [{ Sector: 'Health', Total_Loss: '', Total_Wind_Loss: null }],
      record
    );
    expect(missing.totalLoss).toBeNull();
    expect(missing.directLoss).toBeNull();
    const [zero] = convertSectorEconomicData([{ Sector: 'Health', Total_Loss: 0 }], record);
    expect(zero.totalLoss).toBe(0);
  });

  it('flood loss is unavailable unless both the coastal and fluvial parts are known', () => {
    const rows = convertSectorEconomicData(
      [
        { Sector: 'A', Total_Fluvial_Loss: 2 },
        { Sector: 'B', Total_Fluvial_Loss: 2, Total_Coastal_Loss: 3 },
        { Sector: 'C', Total_Fluvial_Loss: 0, Total_Coastal_Loss: 0 },
      ],
      record
    );
    expect(rows.map(row => row.indirectLoss)).toEqual([null, 5, 0]);
  });

  it('a missing sector is still "Unknown" here (sector handling is TD-021D)', () => {
    const [row] = convertSectorEconomicData([{ Total_Loss: 1 }], record);
    expect(row.sectorId).toBe('Unknown');
  });

  it('an unusable event date gives no year (there is no default year)', () => {
    const [row] = convertSectorEconomicData([{ Sector: 'Health' }], {
      ...record,
      date: 'unknown',
    });
    expect(row.year).toBeNull();
    const [asset] = convertAssetEconomicData([{ Asset: 'House' }], { ...record, date: '' });
    expect(asset.year).toBeNull();
  });

  it('a non-array gives no rows', () => {
    expect(convertSectorEconomicData(null, record)).toEqual([]);
  });
});

describe('csvCells and knownTotal (TD-021F)', () => {
  it('an unavailable cell is empty and named in the last column; a known zero is 0', () => {
    const cells = csvCells(['row', 0, null, undefined, 'x'], {
      a: 0,
      b: null,
      c: undefined,
      d: '',
      e: 5,
    });
    expect(cells).toEqual(['row', '0', '', '', 'x', 'b; c; d']);
  });

  it('names nothing when every watched value is known', () => {
    expect(csvCells([1], { a: 0, b: 1 }).at(-1)).toBe('');
  });

  it('knownTotal adds the known values only and is null when none is known', () => {
    expect(knownTotal([1, '2', null, '', 'abc'])).toBe(3);
    expect(knownTotal([null, ''])).toBeNull();
    expect(knownTotal([0])).toBe(0);
  });
});
