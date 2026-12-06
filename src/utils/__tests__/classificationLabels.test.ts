import { assetTypeLabel, tidy } from '../classificationLabels';

describe('names shown in map popups', () => {
  it('names a road by its class, not the raw value', () => {
    expect(assetTypeLabel('primary', 'Road')).toBe('Primary road');
    expect(assetTypeLabel('residential', 'Road')).toBe('Residential road');
    expect(assetTypeLabel('track_grade3', 'Road')).toBe('Track, grade 3');
  });

  it('tidies a surface, building type or occupancy without inventing a meaning', () => {
    expect(tidy('unpaved')).toBe('Unpaved');
    expect(tidy('concrete_block')).toBe('Concrete block');
    expect(tidy('ECE')).toBe('ECE');
    expect(tidy('slab')).toBe('Slab');
  });
});
