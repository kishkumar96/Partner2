/**
 * A sum that says what it left out (TD-016): 300 + 200 + unavailable is "500 across 2 of 3 areas", not 500.
 */
import { describeCoverage, sumMeasures } from '../exposureCoverage';

describe('sumMeasures', () => {
  it('your example: 300 and 200 with one region unavailable is 500 across 2 of 3, not an unqualified 500', () => {
    const sum = sumMeasures([300, 200, null]);
    expect(sum).toEqual({ total: 500, assessed: 2, unavailable: 1, count: 3, complete: false });
    expect(describeCoverage(sum, 'area')).toBe('Across 2 of 3 areas; 1 unavailable');
  });

  it('is complete, and says nothing, when every value is known', () => {
    const sum = sumMeasures([300, 200, 5]);
    expect(sum).toMatchObject({ total: 505, assessed: 3, unavailable: 0, complete: true });
    expect(describeCoverage(sum)).toBeNull();
  });

  it('counts a known zero as assessed: it is a value, not a gap', () => {
    const sum = sumMeasures([0, 0, 0]);
    expect(sum).toMatchObject({ total: 0, assessed: 3, complete: true });
  });

  it('says "unavailable for all" when nothing is known, instead of reporting a 0 total as an answer', () => {
    const sum = sumMeasures([null, undefined, null]);
    expect(sum).toMatchObject({ total: 0, assessed: 0, unavailable: 3, complete: false });
    expect(describeCoverage(sum, 'area')).toBe('Unavailable for all 3 areas');
  });

  it('treats NaN and infinities as unavailable too, never adding them in', () => {
    const sum = sumMeasures([10, Number.NaN, Infinity, 5]);
    expect(sum).toMatchObject({ total: 15, assessed: 2, unavailable: 2 });
  });

  it('uses the singular for one', () => {
    expect(describeCoverage(sumMeasures([null]), 'area')).toBe('Unavailable for all 1 area');
    expect(describeCoverage(sumMeasures([5, null]), 'wind band')).toBe(
      'Across 1 of 2 wind bands; 1 unavailable'
    );
  });

  it('is complete for an empty list: there is nothing missing', () => {
    expect(sumMeasures([])).toMatchObject({ total: 0, count: 0, complete: true });
  });
});
