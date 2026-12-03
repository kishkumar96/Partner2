import { TOTAL_LOSS_NOTE, noteComponentsAboveTotal } from '@/utils/lossTotals';

// The areas' shapes don't matter here, so the geometry is a stand-in point
const area = (props: Record<string, unknown>): GeoJSON.Feature => ({
  type: 'Feature',
  geometry: { type: 'Point', coordinates: [0, 0] },
  properties: props,
});
const collection = (...features: GeoJSON.Feature[]) =>
  ({ type: 'FeatureCollection', features }) as GeoJSON.FeatureCollection;

describe('noteComponentsAboveTotal (TD-021C: the source total is never rebuilt from its parts)', () => {
  it('Cyclone Meena, Rarotonga: a source total of 0 beside $39.6M of building loss stays 0, with a note', () => {
    const out = noteComponentsAboveTotal(
      collection(
        area({
          Region: 'Rarotonga',
          Total_Loss: 0,
          Building_Loss: 39572542,
          Road_Loss: 200000,
          Crop_Loss: 27458,
        })
      )
    );
    const props = out.features[0].properties as Record<string, unknown>;
    expect(props.Total_Loss).toBe(0); // as reported, not 39,800,000
    expect(props[TOTAL_LOSS_NOTE]).toMatch(/below the sum of its building, road and crop losses/);
    expect(props[TOTAL_LOSS_NOTE]).toMatch(/39,800,000/);
    expect(props.Building_Loss).toBe(39572542); // the components are kept beside it
  });

  it('a missing total stays missing; it is not filled from the parts', () => {
    const out = noteComponentsAboveTotal(collection(area({ Total_Loss: null, Building_Loss: 10 })));
    const props = out.features[0].properties as Record<string, unknown>;
    expect(props.Total_Loss).toBeNull();
    expect(props[TOTAL_LOSS_NOTE]).toBeUndefined();
  });

  it('a total at or above its known parts, or with unknown parts, is returned untouched', () => {
    const input = collection(
      area({ Total_Loss: 5, Building_Loss: 3 }),
      area({ Total_Loss: 3, Building_Loss: 3 }),
      area({ Total_Loss: 0, Building_Loss: 0 }),
      area({ Total_Loss: 4, Building_Loss: '', Road_Loss: null })
    );
    expect(noteComponentsAboveTotal(input)).toBe(input);
  });

  it('unknown parts add nothing', () => {
    const out = noteComponentsAboveTotal(
      collection(area({ Total_Loss: 5, Building_Loss: 9, Road_Loss: 'abc', Crop_Loss: null }))
    );
    expect((out.features[0].properties as Record<string, unknown>)[TOTAL_LOSS_NOTE]).toMatch(
      /\(9\)/
    );
  });
});
