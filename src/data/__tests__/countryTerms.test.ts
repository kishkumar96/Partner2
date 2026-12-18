import { COUNTRY_CONFIGS, getAggregationLabel, renamed } from '../countryConfigs';

/** TC06: each country page uses its own words */
describe('country terms', () => {
  it('names each country’s areas as the data has them (proposed until the focal point approves)', () => {
    expect(getAggregationLabel('VU', 'district')).toBe('Area councils');
    expect(getAggregationLabel('VU', 'province')).toBe('Provinces');
    expect(getAggregationLabel('WS', 'district')).toBe('Districts');
    expect(getAggregationLabel('TO', 'province')).toBe('Divisions');
    expect(getAggregationLabel('CK', 'province')).toBe('Islands');
  });

  it('renames only the sectors or hazards a country lists, keeping ids', () => {
    const items = [
      { id: 'Emergency management', name: 'Emergency management' },
      { id: 'Health', name: 'Health' },
    ];
    expect(renamed(items, { 'Emergency management': 'Disaster management' })).toEqual([
      { id: 'Emergency management', name: 'Disaster management' },
      { id: 'Health', name: 'Health' },
    ]);
    expect(renamed(items, undefined)).toBe(items);
  });

  it('gives every country the standard sectors and hazards when it lists no names of its own', () => {
    for (const config of Object.values(COUNTRY_CONFIGS)) {
      expect(config.sectors.length).toBeGreaterThan(0);
      expect(config.hazards.map(h => h.id)).toEqual(['tropical-cyclone', 'flood']);
    }
  });
});
