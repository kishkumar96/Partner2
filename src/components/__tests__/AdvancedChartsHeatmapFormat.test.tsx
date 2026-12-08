import { render, screen } from '@testing-library/react';
import AdvancedCharts from '../AdvancedCharts';
import type { RegionalSummary, RegionalSummaryBySector } from '@/types';

jest.mock('react-chartjs-2', () => ({ Bar: () => null }));

// Small losses keep their own size: "<$0.1M" made $7 and $34,300 look the same
describe('AdvancedCharts heatmap', () => {
  const bySector = [
    { Region: 'Atoll A', Sector: 'Unknown', Total_Loss: 34430 },
    { Region: 'Atoll A', Sector: 'Residential', Total_Loss: 7 },
    { Region: 'Atoll B', Sector: 'Unknown', Total_Loss: 0 },
  ] as unknown as RegionalSummaryBySector[];
  const regional = [{ Region: 'Atoll A' }, { Region: 'Atoll B' }] as unknown as RegionalSummary[];

  it('shows each cell at its own magnitude, $0 for an assessed zero and a dash for no figure', () => {
    render(<AdvancedCharts regionalSummary={regional} regionalSummaryBySector={bySector} />);
    expect(screen.getByText('$34.43K')).toBeInTheDocument();
    expect(screen.getByText('$7')).toBeInTheDocument();
    expect(screen.getByText('$0')).toBeInTheDocument(); // Atoll B, Unknown: a figure of 0
    expect(screen.getByText('—')).toBeInTheDocument(); // Atoll B, Residential: no row
    expect(screen.queryByText('<$0.1M')).not.toBeInTheDocument();
  });
});
