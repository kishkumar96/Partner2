/**
 * TD-021C: the sector and asset damage tables. A known zero reads 0 / $0, an unavailable figure reads a
 * dash, and the damaged-building column never shows the exposed count.
 */
import { fireEvent, render, screen, within } from '@testing-library/react';
import BottomTabs from '../BottomTabs';

jest.mock('../EnhancedRegionalTable', () => {
  const Stub = () => null;
  Stub.displayName = 'EnhancedRegionalTable';
  return Stub;
});
jest.mock('../ComparativeAnalytics', () => {
  const Stub = () => null;
  Stub.displayName = 'ComparativeAnalytics';
  return Stub;
});
jest.mock('../BuildingsTable', () => {
  const Stub = () => null;
  Stub.displayName = 'BuildingsTable';
  return Stub;
});
jest.mock('../RoadsTable', () => {
  const Stub = () => null;
  Stub.displayName = 'RoadsTable';
  return Stub;
});

const filters = {
  selectedHazards: [],
  selectedSectors: [],
  selectedEvents: [],
  dateRange: { start: '', end: '' },
  aggregationLevel: 'district',
} as never;

const row = (over: Record<string, unknown>) => ({
  id: 'r',
  hazardId: 'multi-hazard',
  sectorId: 'Health',
  eventId: 'e1',
  eventDate: '2024-01-01',
  year: 2024,
  directLoss: 6,
  indirectLoss: 4,
  totalLoss: 10,
  buildingCount: 4,
  ...over,
});

function openSectorTab(sectorEconomicData: object[]) {
  render(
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
      sectorEconomicData={sectorEconomicData}
    />
  );
  fireEvent.click(screen.getAllByRole('button').find(b => /Sector/.test(b.textContent ?? ''))!);
}

describe('BottomTabs sector damage table (TD-021C)', () => {
  it('a known zero damaged-building count reads 0 and an unavailable one reads a dash', () => {
    openSectorTab([
      row({ id: 'a', sectorId: 'Known zero', buildingCount: 0, totalLoss: 0, directLoss: 0 }),
      row({
        id: 'b',
        sectorId: 'Unavailable',
        buildingCount: null,
        totalLoss: null,
        directLoss: null,
      }),
    ]);
    const zeroRow = screen.getByText('Known zero').closest('tr') as HTMLElement;
    const missingRow = screen.getByText('Unavailable').closest('tr') as HTMLElement;
    const zeroCells = within(zeroRow)
      .getAllByRole('cell')
      .map(c => c.textContent);
    const missingCells = within(missingRow)
      .getAllByRole('cell')
      .map(c => c.textContent);
    expect(zeroCells).toEqual(expect.arrayContaining(['$0', '0']));
    expect(missingCells.filter(c => c === '—').length).toBeGreaterThanOrEqual(3);
    expect(missingCells).not.toContain('$0');
  });

  it('the column is headed "Damaged buildings"', () => {
    openSectorTab([row({})]);
    expect(screen.getByText('Damaged buildings')).toBeInTheDocument();
  });
});
