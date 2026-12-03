import {
  MISSING_SECTOR_KEY,
  classifiedShare,
  isUnclassifiedSector,
  reconcileBreakdown,
  sectorKey,
} from '../sectorLoss';

describe('sector keys', () => {
  it('a supplied "Unknown" and a missing sector are different keys', () => {
    expect(sectorKey('Unknown')).toBe('Unknown');
    expect(sectorKey('')).toBe(MISSING_SECTOR_KEY);
    expect(sectorKey(null)).toBe(MISSING_SECTOR_KEY);
    expect(sectorKey(undefined)).toBe(MISSING_SECTOR_KEY);
    expect(sectorKey('Unknown')).not.toBe(sectorKey(undefined));
  });

  it('an unrecognised name is kept as it is', () => {
    expect(sectorKey('  Tourism ')).toBe('Tourism');
  });

  it('both Unknown and no sector have no recognised classification; named sectors do', () => {
    expect(isUnclassifiedSector('Unknown')).toBe(true);
    expect(isUnclassifiedSector('unknown')).toBe(true);
    expect(isUnclassifiedSector(null)).toBe(true);
    expect(isUnclassifiedSector('Residential')).toBe(false);
    expect(isUnclassifiedSector('Tourism')).toBe(false);
  });
});

describe('classifiedShare: the Vanuatu pattern, 92% Unknown', () => {
  it('discloses the share of loss with no recognised sector', () => {
    const rows = [
      { sector: 'Unknown', loss: 213_636_015 },
      { sector: 'Residential', loss: 8_610_481 },
      { sector: 'Infrastructure', loss: 5_576_735 },
      { sector: 'Other', loss: 1_795_117 },
      { sector: 'Productive', loss: 1_420_159 },
      { sector: 'Public', loss: 635_828 },
      { sector: 'Education', loss: 62_519 },
    ];
    const result = classifiedShare(rows);
    expect(result.total).toBe(231_736_854);
    expect(result.share).toBeGreaterThan(0.92);
    expect(result.share).toBeLessThan(0.923);
  });

  it('a row with no sector counts as unclassified, with its own key, and is not redistributed', () => {
    const result = classifiedShare([
      { sector: undefined, loss: 30 },
      { sector: 'Health', loss: 70 },
    ]);
    expect(result).toMatchObject({ total: 100, unclassified: 30, share: 0.3 });
  });

  it('unavailable losses are not counted, and are reported', () => {
    const result = classifiedShare([
      { sector: 'Unknown', loss: null },
      { sector: 'Health', loss: 70 },
      { sector: 'Health', loss: '' },
    ]);
    expect(result).toMatchObject({ total: 70, unclassified: 0, share: 0, unavailableRows: 2 });
  });

  it('nothing known gives no share (not 0)', () => {
    expect(classifiedShare([{ sector: 'Unknown', loss: null }]).share).toBeNull();
    expect(classifiedShare([]).total).toBeNull();
  });
});

describe('reconcileBreakdown: a partial breakdown is not 100% of the total', () => {
  it('the reviewer example: $10M national, $6M in the breakdown', () => {
    const r = reconcileBreakdown({
      total: 10_000_000,
      parts: [3_000_000, 2_000_000, 1_000_000],
      comparable: true,
    });
    expect(r).toMatchObject({
      status: 'partial',
      breakdownTotal: 6_000_000,
      unreconciled: 4_000_000,
      shareOfTotal: 0.6,
    });
  });

  it('a breakdown that adds to the total (within rounding) is complete', () => {
    expect(
      reconcileBreakdown({ total: 231_736_853, parts: [231_736_854], comparable: true }).status
    ).toBe('complete');
  });

  it('a breakdown larger than the total is not directly comparable, and no difference is invented', () => {
    const r = reconcileBreakdown({ total: 100, parts: [150], comparable: true });
    expect(r).toMatchObject({ status: 'exceeds', unreconciled: null });
  });

  it('when the two are not known to be comparable, nothing is computed', () => {
    const r = reconcileBreakdown({ total: 100, parts: [60], comparable: false });
    expect(r).toEqual({
      status: 'not_comparable',
      total: 100,
      breakdownTotal: 60,
      unreconciled: null,
      shareOfTotal: null,
    });
  });

  it('an unavailable total or no known parts is said, not treated as zero', () => {
    expect(reconcileBreakdown({ total: null, parts: [5], comparable: true }).status).toBe(
      'national_unavailable'
    );
    expect(reconcileBreakdown({ total: 100, parts: [null, ''], comparable: true }).status).toBe(
      'no_parts'
    );
    expect(reconcileBreakdown({ total: 0, parts: [0], comparable: true }).status).toBe('complete');
  });
});
