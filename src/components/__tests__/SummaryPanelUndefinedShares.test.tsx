/**
 * Figures from a run like Cook Islands Xavier: no building inventory, no total asset value, and sector losses of
 * a few hundred dollars. A share of an unknown or zero total is undefined ("—"), not 0%, and a small positive loss
 * is shown at its own size, never as "$0.0M".
 */
import { render, screen, within } from '@testing-library/react';
import SummaryPanel from '../SummaryPanel';
import { Event, FilterState } from '@/types';

const filters: FilterState = {
  selectedHazards: [],
  selectedSectors: [],
  selectedEvents: [],
  dateRange: { start: '', end: '' },
  aggregationLevel: 'district',
};

const events: Event[] = [
  {
    id: 'xavier',
    name: 'Tropical Cyclone Xavier',
    date: '2026-11-17',
    hazardId: 'wind',
    totalAffectedPopulation: 64,
    totalEconomicDamage: 35_040,
    affectedRegions: 1,
    severity: 'low',
    location: { lat: 0, lng: 0 },
  } as Event,
];

const impactBySector = [
  {
    Sector: 'Residential',
    Number_Exposed_Buildings: 100,
    Number_Damaged_Buildings: 50,
    Total_Value: 0,
    Total_Exposed_Value: 3_000_000,
    Total_Loss: 417,
  },
  {
    Sector: 'Infrastructure',
    Number_Exposed_Buildings: 37,
    Number_Damaged_Buildings: 15,
    Total_Value: 0,
    Total_Exposed_Value: 760_000,
    Total_Loss: 322,
  },
  {
    Sector: 'Unknown',
    Total_Value: 0,
    Total_Exposed_Value: 0,
    Total_Loss: 34_301,
  },
];

const renderPanel = (sectorRows = impactBySector) =>
  render(
    <SummaryPanel
      events={events}
      filters={filters}
      districts={[]}
      provinces={[]}
      sectors={[]}
      hazards={[]}
      impactBySector={sectorRows}
    />
  );

describe('SummaryPanel shares of unknown totals and small losses', () => {
  it('building shares read "—" without an inventory, and the inventory is not shown as 0', () => {
    renderPanel();
    const heading = screen.getAllByText('Building Exposure Status')[0];
    const section = heading.closest('div') as HTMLElement;
    const text = section.textContent ?? '';
    expect(text).toMatch(/Damaged\s*65\s*—/);
    expect(text).toMatch(/Exposed\s*137\s*—/);
    expect(text).toMatch(/Total inventory\s*—\s*not in the data/);
    expect(text).not.toMatch(/\b0%/);
    expect(
      screen.getByText(/need the total inventory, which this data does not/)
    ).toBeInTheDocument();
  });

  it('asset shares of a zero total read "—"; loss as a share of exposed value is still given', () => {
    renderPanel();
    const section = screen.getByText('Asset Value Analysis').closest('div') as HTMLElement;
    const text = section.textContent ?? '';
    expect(text).toMatch(/— of total/);
    expect(text).not.toMatch(/0(\.0+)?% of total/);
    expect(text).toMatch(/0\.93\d*% of exposed/);
    expect(
      within(section).getByText(/total value of all assets is not in this data/)
    ).toBeInTheDocument();
  });

  it('small sector losses are shown at their own size, never as $0.0M', () => {
    // Without the Unknown row, so the sector chart is drawn
    renderPanel(impactBySector.filter(row => row.Sector !== 'Unknown'));
    expect(document.body.textContent).not.toMatch(/\$0\.0M/);
    expect(screen.getAllByText('$417').length).toBeGreaterThan(0);
    expect(screen.getAllByText('$322').length).toBeGreaterThan(0);
  });

  it('draws no damage-by-sector chart when nearly all damage has no recognised sector', () => {
    // 34,301 of 35,040 is Unknown (98%): a review found such a split shown as if it meant something
    renderPanel();
    expect(screen.queryAllByText('$417')).toHaveLength(0);
    expect(screen.getByTestId('sector-classification-note')).toHaveTextContent(
      'no sector chart is drawn'
    );
  });
});
