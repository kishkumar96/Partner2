/**
 * Found in the browser review: with no loss data the summary read "US$0", "No damage recorded" and
 * "accounts for 0% of total damage". Unavailable is not zero.
 */
import { render, screen } from '@testing-library/react';
import SummaryPanel from '../SummaryPanel';
import { Event, FilterState } from '@/types';
import { normalizeEventAreaRows, normalizeSummaryAreaRows } from '@/utils/adminNormalization';

const filters: FilterState = {
  selectedHazards: [],
  selectedSectors: [],
  selectedEvents: [],
  dateRange: { start: '', end: '' },
  aggregationLevel: 'district',
};

const event = (loss: number | null) =>
  ({
    id: 'e',
    name: 'Gaua',
    date: '2024-01-01',
    hazardId: 'wind',
    districtId: 'gaua',
    totalAffectedPopulation: null,
    totalEconomicDamage: loss,
    affectedRegions: 1,
    severity: 'unknown',
    location: { lat: 0, lng: 0 },
  }) as unknown as Event;

const show = (loss: number | null) =>
  render(
    <SummaryPanel
      events={[event(loss)]}
      filters={filters}
      districts={[]}
      provinces={[]}
      sectors={[]}
      hazards={[]}
    />
  );

describe('summary with no loss figures', () => {
  it('claims neither $0 nor an absence of damage', () => {
    const { container } = show(null);
    const text = container.textContent ?? '';
    expect(text).not.toMatch(/US\$0/);
    expect(text).not.toMatch(/No damage recorded/);
    expect(text).not.toMatch(/accounts for/);
    expect(text).not.toMatch(/Top 5 Impacted/);
    expect(screen.getByText(/Loss figures are unavailable for this view/)).toBeInTheDocument();
  });

  it('a known zero is still a zero, said once', () => {
    const { container } = show(0);
    expect(container.textContent).toMatch(/US\$0/);
    expect(screen.getByText('No damage recorded in this view')).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/150% of average/);
  });
});

describe('area rows keep a missing figure missing', () => {
  it('summary rows', () => {
    const [missing, zero] = normalizeSummaryAreaRows([
      { Region: 'A', Total_Loss: '' },
      { Region: 'B', Total_Loss: 0 },
    ]);
    expect(missing.totalEconomicDamage).toBeNull();
    expect(missing.totalAffectedPopulation).toBeNull();
    expect(zero.totalEconomicDamage).toBe(0);
  });

  it('event rows', () => {
    const [row] = normalizeEventAreaRows([{ id: 'a', name: 'A', totalEconomicDamage: null }]);
    expect(row.totalEconomicDamage).toBeNull();
  });
});
