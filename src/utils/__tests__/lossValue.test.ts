import {
  formatLoss,
  isKnown,
  lossReason,
  ratioLoss,
  readLoss,
  readLossColumn,
  sumLoss,
} from '../lossValue';

const money = (n: number) => `$${n}`;

describe('readLoss: the agreed provisional semantics', () => {
  it.each([
    [0, 'known', 0],
    [250000, 'known', 250000],
    ['250000', 'known', 250000],
    [' 12.5 ', 'known', 12.5],
  ])('%p is a known value', (raw, status, value) => {
    expect(readLoss(raw)).toEqual({ status, value });
  });

  it.each([[null], [undefined], [''], ['   ']])('%p is missing, never zero', raw => {
    expect(readLoss(raw).status).toBe('missing');
  });

  it.each([['abc'], [NaN], [Infinity], [-Infinity], [{}], [true], [[1]]])('%p is invalid', raw => {
    expect(readLoss(raw).status).toBe('invalid');
  });

  it('a negative loss is invalid unless the methodology allows it', () => {
    expect(readLoss(-5).status).toBe('invalid');
    expect(readLoss(-5, { allowNegative: true })).toEqual({ status: 'known', value: -5 });
  });

  it.each([['n/a'], ['N/A'], ['NA'], ['Not applicable']])('%p is not applicable', raw => {
    expect(readLoss(raw).status).toBe('not_applicable');
  });

  it('a known zero and an unavailable value are never equal', () => {
    expect(readLoss(0)).not.toEqual(readLoss(null));
    expect(readLoss(0)).not.toEqual(readLoss(''));
  });

  it('keeps the reason', () => {
    expect(lossReason(readLoss(''))).toMatch(/blank/);
    expect(lossReason(readLoss('abc'))).toMatch(/not a number/);
    expect(lossReason(readLoss(5))).toBeNull();
  });
});

describe('readLossColumn', () => {
  it('a column the row lacks is unavailable, apart from a null in the column', () => {
    expect(readLossColumn({ a: 1 }, 'b')).toMatchObject({
      status: 'missing',
      reason: 'column b absent',
    });
    expect(readLossColumn({ b: null }, 'b')).toMatchObject({
      status: 'missing',
      reason: 'no value (null)',
    });
    expect(readLossColumn(null, 'b').status).toBe('missing');
    expect(readLossColumn({ b: 0 }, 'b')).toEqual({ status: 'known', value: 0 });
  });
});

describe('formatLoss', () => {
  it('shows $0 for a known zero, a dash for unavailable and invalid, N/A for not applicable', () => {
    expect(formatLoss(readLoss(0), money)).toBe('$0');
    expect(formatLoss(readLoss(250000), money)).toBe('$250000');
    expect(formatLoss(readLoss(null), money)).toBe('—');
    expect(formatLoss(readLoss('abc'), money)).toBe('—');
    expect(formatLoss(readLoss('n/a'), money)).toBe('N/A');
  });
});

describe('sumLoss: unavailable values are never counted as 0', () => {
  it('a complete sum', () => {
    expect(sumLoss([readLoss(1), readLoss(2)])).toMatchObject({
      total: 3,
      known: 2,
      unavailable: 0,
      complete: true,
    });
  });

  it('an incomplete sum says so', () => {
    const sum = sumLoss([readLoss(300), readLoss(200), readLoss(null)]);
    expect(sum).toMatchObject({ total: 500, known: 2, unavailable: 1, complete: false });
    expect(sum.reasons).toHaveLength(1);
  });

  it('nothing known gives no total (not 0), and a known zero gives a total of 0', () => {
    expect(sumLoss([readLoss(null), readLoss('x')]).total).toBeNull();
    expect(sumLoss([]).total).toBeNull();
    expect(sumLoss([readLoss(0)])).toMatchObject({ total: 0, complete: true });
  });
});

describe('ratioLoss: loss per person, per building, damage ratio', () => {
  const loss = (n: unknown) => readLoss(n);

  it('known positive over known positive: calculated', () => {
    expect(ratioLoss(loss(2_500_000), loss(1000))).toEqual({ status: 'known', value: 2500 });
  });

  it('known zero over known positive: zero', () => {
    expect(ratioLoss(loss(0), loss(1000))).toEqual({ status: 'known', value: 0 });
  });

  it('known loss over a missing population: unavailable, never the whole loss', () => {
    for (const denominator of [null, '', undefined]) {
      const result = ratioLoss(loss(2_500_000), loss(denominator));
      expect(result.status).toBe('missing');
      expect(isKnown(result)).toBe(false);
    }
  });

  it('known loss over a zero population: undefined (invalid), not infinity and not the loss', () => {
    expect(ratioLoss(loss(2_500_000), loss(0))).toMatchObject({ status: 'invalid' });
    expect(lossReason(ratioLoss(loss(5), loss(0)))).toMatch(/zero/);
  });

  it('known loss over an invalid population: invalid', () => {
    expect(ratioLoss(loss(5), loss('abc')).status).toBe('invalid');
  });

  it('a missing loss over a known population: unavailable', () => {
    expect(ratioLoss(loss(null), loss(1000)).status).toBe('missing');
  });
});
