/**
 * The population card counts the same areas as the damage card. It counted event rows (one per area and
 * sector) and said "31 provinces affected" beside "Across 6 provinces" (Vanuatu, TC Lola run 52).
 */
import { render, screen } from '@testing-library/react';
import SummaryPanel from '../SummaryPanel';
import { Event, FilterState } from '@/types';

const filters: FilterState = {
  selectedHazards: [],
  selectedSectors: [],
  selectedEvents: [],
  dateRange: { start: '', end: '' },
  aggregationLevel: 'district',
};

const provinces = ['Malampa', 'Penama', 'Sanma', 'Shefa', 'Tafea', 'Torba'];
const regionalSummary = provinces.map((Region, index) => ({
  Region,
  Region_ID: `VUT.${index + 1}_1`,
  Total_Loss: 1_000_000 * (index + 1),
  Affected_Population: 1_000 * (index + 1),
}));
// Several rows per province, as the sector rows are
const events: Event[] = Array.from({ length: 31 }, (_, index) => ({
  id: `row-${index}`,
  name: `Row ${index}`,
  date: '2023-10-23',
  hazardId: 'wind',
  provinceId: provinces[index % provinces.length],
  totalAffectedPopulation: 10,
  totalEconomicDamage: 10,
  affectedRegions: 1,
  severity: 'low',
  location: { lat: 0, lng: 0 },
})) as unknown as Event[];

describe('SummaryPanel area counts', () => {
  it('the population card names the same number of areas as the damage card', () => {
    render(
      <SummaryPanel
        events={events}
        filters={filters}
        districts={[]}
        provinces={[]}
        sectors={[]}
        hazards={[]}
        regionalSummary={regionalSummary}
      />
    );
    const text = document.body.textContent ?? '';
    const damage = /Across (\d+) \w+/.exec(text);
    expect(damage).not.toBeNull();
    expect(text).not.toMatch(/31 \w+ affected/);
    const counts = [...text.matchAll(/Across (\d+) /g)].map(match => match[1]);
    expect(new Set(counts).size).toBe(1);
    expect(screen.getAllByText(new RegExp(`Across ${damage![1]} `)).length).toBeGreaterThanOrEqual(
      2
    );
  });
});
