/** TD-021C: a total that leaves rows out says so. */
import { render, screen } from '@testing-library/react';
import PartialTotalNote from '../PartialTotalNote';

const note = () => screen.queryByTestId('partial-total-note');

describe('PartialTotalNote', () => {
  it('says how many rows the total adds', () => {
    render(<PartialTotalNote values={[300, 200, null]} />);
    expect(note()?.textContent).toMatch(/Partial total: 2 of 3 rows have a loss figure/);
    expect(note()?.textContent).toMatch(/not counted as zero/);
  });

  it('says there is no total when no row has a figure', () => {
    render(<PartialTotalNote values={[null, '']} noun="asset types" />);
    expect(note()?.textContent).toMatch(/None of the 2 asset types has a loss figure/);
  });

  it('says nothing when every row is known (zeros included) or there are no rows', () => {
    const { rerender } = render(<PartialTotalNote values={[0, 5]} />);
    expect(note()).toBeNull();
    rerender(<PartialTotalNote values={[]} />);
    expect(note()).toBeNull();
  });
});
