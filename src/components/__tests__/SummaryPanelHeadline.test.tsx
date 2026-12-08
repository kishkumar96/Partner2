/**
 * The summary opens with the finding and its limits, ranks only areas with damage, and does not show
 * "0 km" of roads when the dataset has no road network (post-disaster review, 2026-12-08).
 */
import { render, screen, within } from '@testing-library/react';
import SummaryPanel from '../SummaryPanel';
import { FilterState } from '@/types';

const filters: FilterState = {
  selectedHazards: [],
  selectedSectors: [],
  selectedEvents: [],
  dateRange: { start: '', end: '' },
  aggregationLevel: 'district',
};

const losses: Array<[string, number, number]> = [
  ['Atoll A', 34430, 55],
  ['Atoll B', 322, 0],
  ['Atoll C', 289, 9],
  ['Atoll D', 0, 0],
  ['Atoll E', 0, 0],
];
const regionalSummary = losses.map(([Region, Total_Loss, Affected_Population], index) => ({
  Region,
  Region_ID: `CK.${index + 1}`,
  Total_Loss,
  Affected_Population,
}));
const nationalSummary = [{ Total_Loss: 35041, Damaged_Road_km: 0 }];

function renderPanel() {
  return render(
    <SummaryPanel
      events={[]}
      filters={filters}
      districts={[]}
      provinces={[]}
      sectors={[]}
      hazards={[]}
      regionalSummary={regionalSummary as any}
      nationalSummary={nationalSummary as any}
    />
  );
}

describe('SummaryPanel headline', () => {
  it('states where the estimated damage is and that it is a model estimate', () => {
    renderPanel();
    const headline = screen.getByTestId('assessment-headline');
    expect(headline).toHaveTextContent(/concentrated in Atoll A, about 98\.3% of the total/);
    expect(headline).toHaveTextContent(/model estimates, not observed damage/);
    expect(within(headline).queryByText('Atoll D')).not.toBeInTheDocument();
  });

  it('labels the headline figures as estimates', () => {
    renderPanel();
    expect(screen.getByText('Estimated Direct Economic Damage')).toBeInTheDocument();
    expect(screen.getByText('Estimated Affected Population')).toBeInTheDocument();
  });

  it('ranks only areas with damage above zero', () => {
    renderPanel();
    const text = document.body.textContent ?? '';
    expect(text).toMatch(/with Estimated Damage/);
    expect(text).not.toMatch(/Top 5 Impacted/);
    expect(text).toMatch(/Top 3 total/);
  });

  it('shows a dash, not 0 km, for roads when there is no road network', () => {
    renderPanel();
    expect(screen.getByText(/Not assessed: this dataset has no road network/)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/0 km/);
  });
});
