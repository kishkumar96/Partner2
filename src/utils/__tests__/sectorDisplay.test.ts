import { sectorLabel, sortSectorsUnclassifiedLast } from '@/utils/sectorDisplay';

describe('sectorDisplay', () => {
  it('names the model’s Unknown sector Unclassified, and a missing one differently (TD-021D)', () => {
    expect(sectorLabel('Unknown')).toBe('Unclassified');
    expect(sectorLabel('')).toBe('No sector given');
    expect(sectorLabel(null)).toBe('No sector given');
    expect(sectorLabel('Residential')).toBe('Residential');
    expect(sectorLabel('Tourism')).toBe('Tourism'); // a name never seen before is kept
  });

  it('lists a missing-sector row after the real sectors too', () => {
    const sorted = sortSectorsUnclassifiedLast(
      [
        { s: undefined, v: 99 },
        { s: 'Health', v: 1 },
      ],
      r => r.s,
      r => r.v
    );
    expect(sorted.map(r => r.s)).toEqual(['Health', undefined]);
  });

  it('keeps unclassified loss, after the real sectors, so the parts add up to the total', () => {
    // TC Meena: unclassified is the second-largest share, but still listed last
    const rows = [
      { Sector: 'Commercial', Total_Loss: 3 },
      { Sector: 'Unknown', Total_Loss: 10.89 },
      { Sector: 'Residential', Total_Loss: 22.9 },
    ];
    const sorted = sortSectorsUnclassifiedLast(
      rows,
      r => r.Sector,
      r => r.Total_Loss
    );
    expect(sorted.map(r => r.Sector)).toEqual(['Residential', 'Commercial', 'Unknown']);
    expect(sorted.reduce((sum, r) => sum + r.Total_Loss, 0)).toBeCloseTo(36.79);
  });
});
