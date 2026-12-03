/**
 * TD-021 Batch 0: characterization of the loss figures extracted (unchanged) from SummaryPanel,
 * BottomTabs and ExportButtons, and of the two converters in realDataLoader that were private.
 * "CURRENT:" tests reproduce a defect listed in docs/LOSS_DAMAGE_AUDIT.md on purpose. When the
 * defect is corrected (TD-021A to F), replace the expectation with the approved semantics; do not
 * keep the wrong behaviour to keep the test green.
 */
import {
  aggregateSectorRows,
  csvTotalsOf,
  formatSummaryCurrency,
  formatSummaryNumber,
  formatSummaryPercent,
  pdfHeadlineTotals,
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
    ).toEqual({ totalLoss: 10, totalPopulation: 100, affectedPopulation: 5, districtCount: 2 });
    expect(
      csvTotalsOf({
        selectedRegion: null,
        regionFilteredData: [],
        nationalSummary: [{ Total_Loss: '99' }],
        regionalSummary: regions,
      })
    ).toEqual({ totalLoss: 99, totalPopulation: 0, affectedPopulation: 0, districtCount: 2 });
  });

  it('CURRENT: a region with blank loss adds 0 and the sum looks complete (no coverage)', () => {
    const totals = csvTotalsOf({
      selectedRegion: 'A',
      regionFilteredData: regions,
      nationalSummary: [],
      regionalSummary: regions,
    });
    expect(totals).not.toHaveProperty('coverage');
    expect(totals?.totalLoss).toBe(10);
  });

  it('CURRENT: a blank national loss is a known $0', () => {
    expect(
      csvTotalsOf({
        selectedRegion: null,
        regionFilteredData: [],
        nationalSummary: [{ Total_Loss: '' }],
        regionalSummary: [],
      })?.totalLoss
    ).toBe(0);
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

describe('regionalDamageFigures (L-20; note: the tab that shows it is unreachable, see the audit)', () => {
  it('known values', () => {
    const f = regionalDamageFigures({
      Total_Population: 1000,
      Total_Buildings: 200,
      Damaged_Buildings: 50,
      Total_Loss: 2_000_000,
      Damaged_Road_km: 3,
    });
    expect(f.lossPerCapita).toBe(2000);
    expect(f.damagePercent).toBe(25);
    expect(f.csv.lossPerCapita).toBe(2000);
  });

  it('CURRENT: a missing population is shown as 1 and loss per capita equals the whole loss', () => {
    const f = regionalDamageFigures({
      Total_Population: '',
      Total_Buildings: 200,
      Damaged_Buildings: 50,
      Total_Loss: 2_500_000,
    });
    expect(f.tablePopulation).toBe(1);
    expect(f.lossPerCapita).toBe(2_500_000);
    expect(f.csv.population).toBe(0); // the CSV shows 0 for the same cell, and still divides by 1
    expect(f.csv.lossPerCapita).toBe(2_500_000);
  });

  it('CURRENT: missing buildings give damage % = damaged x 100; a zero-population region is treated as missing', () => {
    expect(
      regionalDamageFigures({ Total_Buildings: '', Damaged_Buildings: 7, Total_Loss: 1 })
        .damagePercent
    ).toBe(700);
    expect(regionalDamageFigures({ Total_Population: 0, Total_Loss: 8 }).lossPerCapita).toBe(8);
  });

  it('CURRENT: road km: the table keeps junk text as NaN, the CSV turns it into 0', () => {
    const f = regionalDamageFigures({ Damaged_Road_km: 'abc' });
    expect(Number.isNaN(f.tableRoadKm)).toBe(true);
    expect(f.csv.roadKm).toBe(0);
  });
});

describe('aggregateSectorRows (L-21)', () => {
  it('sums sectors across regions', () => {
    const rows = aggregateSectorRows([
      { Sector: 'Health', Region: 'A', Total_Loss: 3, Number_Damaged_Buildings: 1 },
      { Sector: 'Health', Region: 'B', Total_Loss: 4, Number_Damaged_Buildings: 2 },
    ]);
    expect(rows).toEqual([
      {
        Sector: 'Health',
        Number_Exposed_Buildings: 0,
        Number_Damaged_Buildings: 3,
        Building_Loss: 0,
        Total_Loss: 7,
      },
    ]);
  });

  it('CURRENT: a missing sector name is merged into a supplied "Unknown"; blank numbers add 0', () => {
    const rows = aggregateSectorRows([
      { Sector: 'Unknown', Total_Loss: 10 },
      { Sector: '', Total_Loss: 5 },
      { Total_Loss: '' },
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ Sector: 'Unknown', Total_Loss: 15 });
  });
});

describe('pdfHeadlineTotals (L-22)', () => {
  const base = {
    events: [],
    economicDamageData: [],
    exposureData: [],
    sectorRows: [],
    nationalSummary: {},
  };

  it('takes the first source with a value', () => {
    expect(
      pdfHeadlineTotals({
        ...base,
        economicDamageData: [{ totalLoss: 5 }],
        events: [{ totalEconomicDamage: 9 }],
        nationalSummary: { Total_Loss: 11 },
      }).totalLoss
    ).toBe(5);
  });

  it('CURRENT: a known zero in the first source falls through to the next source', () => {
    const t = pdfHeadlineTotals({
      ...base,
      economicDamageData: [{ totalLoss: 0 }], // the authoritative source says 0
      events: [{ totalEconomicDamage: 9 }],
      nationalSummary: { Total_Loss: 11 },
    });
    expect(t.totalLoss).toBe(9);
    expect(
      pdfHeadlineTotals({
        ...base,
        economicDamageData: [{ totalLoss: 0 }],
        events: [{ totalEconomicDamage: 0 }],
        nationalSummary: { Total_Loss: 11 },
      }).totalLoss
    ).toBe(11);
  });

  it('CURRENT: zero damaged buildings in the sector rows falls through to the national figure', () => {
    expect(
      pdfHeadlineTotals({
        ...base,
        sectorRows: [{ Number_Damaged_Buildings: 0 }],
        nationalSummary: { Damaged_Buildings: 40 },
      }).damagedBuildings
    ).toBe(40);
  });

  it('CURRENT: nothing anywhere is $0 and 0 people', () => {
    const t = pdfHeadlineTotals(base);
    expect([t.totalLoss, t.totalAffectedPop, t.damagedBuildings, t.exposedBuildings]).toEqual([
      0, 0, 0, 0,
    ]);
  });
});

describe('convertSectorEconomicData / convertAssetEconomicData (L-21, L-24, L-25)', () => {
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

  it('CURRENT: zero damaged buildings shows the exposed count in the same field', () => {
    const [row] = convertSectorEconomicData(
      [{ Sector: 'Health', Number_Damaged_Buildings: 0, Number_Exposed_Buildings: 500 }],
      record
    );
    expect(row.buildingCount).toBe(500);
    const [asset] = convertAssetEconomicData(
      [{ Asset: 'House', Number_Damaged: 0, Number_Exposed: 500 }],
      record
    );
    expect(asset.assetCount).toBe(500);
  });

  it('CURRENT: a missing sector is "Unknown"; missing losses are 0; flood loss is labelled indirect', () => {
    const [row] = convertSectorEconomicData(
      [{ Total_Fluvial_Loss: 2, Total_Coastal_Loss: 3 }],
      record
    );
    expect(row.sectorId).toBe('Unknown');
    expect(row.totalLoss).toBe(0);
    expect(row.indirectLoss).toBe(5);
  });

  it('CURRENT: an unusable event date falls back to the hard-coded year 2023', () => {
    const [row] = convertSectorEconomicData([{ Sector: 'Health' }], { ...record, date: 'unknown' });
    expect(row.year).toBe(2023);
  });

  it('CURRENT: a missing flood component makes indirect loss 0 even when the other is known', () => {
    const [row] = convertSectorEconomicData([{ Sector: 'Health', Total_Fluvial_Loss: 2 }], record);
    expect(row.indirectLoss).toBe(0); // 2 + NaN is NaN, then || 0
  });

  it('a non-array gives no rows', () => {
    expect(convertSectorEconomicData(null, record)).toEqual([]);
  });
});
