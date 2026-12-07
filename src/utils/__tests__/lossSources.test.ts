/**
 * TD-021C: source totals and source precedence. A known zero is a figure and does not trigger a second
 * source; an absent table does. A national row built from regional rows says how many regions it covers.
 * The damaged-asset table invents no hazard split.
 */
import {
  buildNationalSummaryFromRegionalRows,
  extractPartnerImpactByAssetRows,
  definedSources,
  hasKnownLoss,
  lossTableOrigin,
} from '@/utils/realDataLoader';

describe('hasKnownLoss: when the other source may be used', () => {
  it('a known zero is a loss figure: the table is not replaced', () => {
    expect(hasKnownLoss([{ Total_Loss: 0 }])).toBe(true);
    expect(hasKnownLoss([{ Total_Loss: '0' }])).toBe(true);
  });

  it('a positive loss in any row counts', () => {
    expect(hasKnownLoss([{ Total_Loss: null }, { Total_Loss: 5 }])).toBe(true);
  });

  it('an absent table, an empty one, or one with no usable loss may be replaced', () => {
    expect(hasKnownLoss(null)).toBe(false);
    expect(hasKnownLoss(undefined)).toBe(false);
    expect(hasKnownLoss([])).toBe(false);
    expect(hasKnownLoss([{}])).toBe(false);
    expect(hasKnownLoss([{ Total_Loss: '' }, { Total_Loss: 'abc' }, { Total_Loss: null }])).toBe(
      false
    );
    expect(hasKnownLoss([{ Total_Loss: -5 }])).toBe(false);
  });
});

describe('buildNationalSummaryFromRegionalRows: coverage', () => {
  const rows = [
    { Region: 'A', Total_Loss: 300, Total_Population: 100, Max_Wind_Gusts: 120 },
    { Region: 'B', Total_Loss: 200, Total_Population: '', Max_Wind_Gusts: 150 },
    { Region: 'C', Total_Loss: null, Total_Population: 50, Max_Wind_Gusts: '' },
  ];

  it('sums the known figures and says how many regions had one (300 + 200 + unavailable is "2 of 3", not 500)', () => {
    const [national] = buildNationalSummaryFromRegionalRows(rows);
    expect(national.Total_Loss).toBe(500);
    expect(national.Data_Gaps).toMatchObject({
      Total_Loss: { known: 2, of: 3 },
      Total_Population: { known: 2, of: 3 },
      Max_Wind_Gusts: { known: 2, of: 3 },
    });
    expect(national.Max_Wind_Gusts).toBe(150);
  });

  it('a field no region has is unavailable (null), not 0, and is named as a gap', () => {
    const [national] = buildNationalSummaryFromRegionalRows(rows);
    expect(national.Damaged_Buildings).toBeNull();
    expect(national.Crop_Loss).toBeNull();
    expect((national.Data_Gaps as Record<string, unknown>).Crop_Loss).toEqual({ known: 0, of: 3 });
  });

  it('a field every region has is a complete sum with no gap; a known zero is a value', () => {
    const [national] = buildNationalSummaryFromRegionalRows([
      { Region: 'A', Total_Loss: 0 },
      { Region: 'B', Total_Loss: 0 },
    ]);
    expect(national.Total_Loss).toBe(0);
    expect((national.Data_Gaps as Record<string, unknown>).Total_Loss).toBeUndefined();
  });

  it('no regional rows give no national row', () => {
    expect(buildNationalSummaryFromRegionalRows([])).toEqual([]);
  });
});

describe('extractPartnerImpactByAssetRows: no invented hazard split', () => {
  const risk = (...properties: Record<string, unknown>[]) => [
    {
      geometry: {
        type: 'FeatureCollection',
        features: properties.map(p => ({ type: 'Feature', properties: p, geometry: null })),
      },
    },
  ];

  it('builds asset totals without wind, fluvial or coastal columns', () => {
    const [row] = extractPartnerImpactByAssetRows(risk({ Asset: 'House', Total_Loss: 10 }));
    expect(row).toMatchObject({ Asset: 'House', Total_Loss: 10 });
    expect('Total_Wind_Loss' in row).toBe(false);
    expect('Total_Fluvial_Loss' in row).toBe(false);
    expect('Total_Coastal_Loss' in row).toBe(false);
  });
});

describe('lossTableOrigin: where the rows actually came from', () => {
  it('Partner API rows are attributed to the API, even with no fallback', () => {
    expect(lossTableOrigin([{ Total_Loss: 1 }], [{ Total_Loss: 1 }])).toBe('partner_api');
  });

  it('rows used when the API had none are the repository file; an empty table has no origin', () => {
    expect(lossTableOrigin([], [{ Total_Loss: 1 }])).toBe('file');
    expect(lossTableOrigin([], [])).toBeUndefined();
    expect(lossTableOrigin([], null)).toBeUndefined();
  });

  it('undefined origins are dropped so a later pass cannot erase an earlier one', () => {
    expect(definedSources({ a: 'file', b: undefined })).toEqual({ a: 'file' });
  });
});
