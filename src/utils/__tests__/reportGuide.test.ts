import { contactLine, reportGuide } from '../reportGuide';
import { mapWidthKm, mapWidthNote } from '../mapScale';

/** TC18: a PDF that stands on its own */
describe('reportGuide', () => {
  it('says what a forecast brief is, what it leaves out and who issued the track', () => {
    const guide = reportGuide({
      kind: 'forecast',
      countryName: 'Vanuatu',
      eventName: 'TC Xavier',
      trackAgency: 'RSMC Nadi',
    });
    expect(guide.purpose[0]).toContain('Rapid Exposure Forecast for TC Xavier in Vanuatu');
    expect(guide.purpose[0]).toContain('not a damage estimate');
    expect(guide.purpose[1]).toBe('The storm track was issued by RSMC Nadi.');
    expect(guide.notIncluded.join(' ')).toMatch(/Storm surge/);
    expect(guide.glossary.map(g => g.term)).toEqual(
      expect.arrayContaining(['Advisory', 'Exposure', 'Response priority', 'Price year'])
    );
    expect(guide.glossary.map(g => g.term)).not.toContain('Modelled damage');
  });

  it('explains an assessment as modelled damage, not a field survey, with its own terms', () => {
    const guide = reportGuide({ kind: 'assessment', countryName: 'Tonga', eventName: 'TC Gita' });
    expect(guide.purpose.join(' ')).toMatch(/post-disaster assessment of TC Gita in Tonga/);
    expect(guide.purpose[1]).toMatch(/not recorded/);
    expect(guide.notIncluded.join(' ')).toMatch(/Indirect losses/);
    expect(guide.glossary.map(g => g.term)).toEqual(
      expect.arrayContaining(['Modelled damage', 'Economic loss', 'Final track'])
    );
    expect(guide.glossary.map(g => g.term)).not.toContain('Response priority');
  });

  it('names the contact, or says none is set, never inventing one', () => {
    expect(
      contactLine(
        { name: 'A. Person', organisation: 'NDMO', email: 'a@example.org', phone: '+678 1' },
        'Vanuatu'
      )
    ).toBe('A. Person, NDMO, a@example.org · +678 1');
    expect(contactLine(null, 'Samoa')).toBe(
      'No contact has been set for Samoa yet. Ask the person or office that shared this report.'
    );
  });
});

describe('map width for the printed caption', () => {
  const bounds = (west: number, east: number, south: number, north: number) => ({
    getWest: () => west,
    getEast: () => east,
    getSouth: () => south,
    getNorth: () => north,
  });

  it('measures east-west at the middle latitude', () => {
    // 4 degrees of longitude at the equator is about 445 km
    expect(mapWidthKm(bounds(166, 170, -1, 1))).toBeCloseTo(445.3, 0);
    expect(mapWidthNote(445.3)).toBe('Map width about 450 km.');
    expect(mapWidthNote(87.4)).toBe('Map width about 87 km.');
    expect(mapWidthNote(1234)).toBe('Map width about 1,200 km.');
  });

  it('copes with the antimeridian and says nothing without bounds', () => {
    expect(mapWidthKm(bounds(178, -178, -1, 1))).toBeCloseTo(445.3, 0);
    expect(mapWidthKm(null)).toBeNull();
    expect(mapWidthNote(null)).toBe('');
  });
});
