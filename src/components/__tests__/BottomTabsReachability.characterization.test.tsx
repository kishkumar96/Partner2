/** TD-021 audit: the regional damage and details tab bodies in BottomTabs have no tab button. */
import { fireEvent, render, screen } from '@testing-library/react';
import BottomTabs from '../BottomTabs';

jest.mock('../EnhancedRegionalTable', () => {
  const Stub = () => <div>regional-table</div>;
  Stub.displayName = 'EnhancedRegionalTable';
  return Stub;
});
jest.mock('../ComparativeAnalytics', () => () => null);
jest.mock('../BuildingsTable', () => () => null);
jest.mock('../RoadsTable', () => () => null);

const filters = {
  selectedHazards: [],
  selectedSectors: [],
  selectedEvents: [],
  dateRange: { start: '', end: '' },
  aggregationLevel: 'district',
} as never;

it('CURRENT: no tab leads to the regional damage table (its "Loss/Capita" column and CSV are unreachable)', () => {
  const { container } = render(
    <BottomTabs
      events={[]}
      hazards={[]}
      sectors={[]}
      exposureData={[]}
      economicDamageData={[]}
      filters={filters}
      districts={[]}
      provinces={[]}
      countryCode={'VU' as never}
      regionalSummary={[{ Region: 'A', Total_Loss: 1, Total_Population: 1, Total_Buildings: 1 }]}
    />
  );
  for (const button of screen.getAllByRole('button')) {
    fireEvent.click(button);
    expect(container.textContent).not.toMatch(/Loss\/Capita/);
    expect(screen.queryByText('regional-table')).toBeNull();
  }
});
