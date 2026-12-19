/** TD-021E: records without geometry are reported, not dropped silently. */
import { render, screen } from '@testing-library/react';
import UnmappedRecordsNote from '../UnmappedRecordsNote';

const point = { type: 'Point', coordinates: [0, 0] };
const collection = (...features: object[]) =>
  ({ type: 'FeatureCollection', features }) as unknown as GeoJSON.FeatureCollection;

describe('UnmappedRecordsNote', () => {
  it('says nothing when every record can be mapped', () => {
    render(
      <UnmappedRecordsNote
        regionalImpacts={collection({ type: 'Feature', geometry: point, properties: {} })}
      />
    );
    expect(screen.queryByTestId('unmapped-records-note')).toBeNull();
  });

  it('reports named and unnamed records without geometry, and the loss they carry', () => {
    render(
      <UnmappedRecordsNote
        regionalImpacts={collection(
          { type: 'Feature', geometry: point, properties: { Region: 'A', Total_Loss: 100 } },
          { type: 'Feature', geometry: null, properties: { Region: 'National', Total_Loss: 900 } },
          { type: 'Feature', geometry: null, properties: { Total_Loss: 5 } }
        )}
      />
    );
    const text = screen.getByTestId('unmapped-records-note').textContent ?? '';
    expect(text).toMatch(/2 records in the area data could not be mapped/);
    expect(text).toMatch(/\(National\)/);
    expect(text).toMatch(/1 with no area name/);
    expect(text).toMatch(/not in the area totals/);
    expect(text).toMatch(/\$905/);
  });

  it('says the loss is unavailable when none of them has one, and does not write $0', () => {
    render(
      <UnmappedRecordsNote
        regionalImpacts={collection({
          type: 'Feature',
          geometry: null,
          properties: { Region: 'X', Total_Loss: '' },
        })}
      />
    );
    const text = screen.getByTestId('unmapped-records-note').textContent ?? '';
    expect(text).toMatch(/1 record in the area data/);
    expect(text).toMatch(/Loss they carry: unavailable/);
    expect(text).not.toMatch(/\$0/);
  });

  it('a known zero loss reads $0', () => {
    render(
      <UnmappedRecordsNote
        regionalImpacts={collection({
          type: 'Feature',
          geometry: null,
          properties: { Total_Loss: 0 },
        })}
      />
    );
    expect(screen.getByTestId('unmapped-records-note').textContent).toMatch(/Loss they carry: \$0/);
  });

  it('handles no data', () => {
    render(<UnmappedRecordsNote regionalImpacts={null} />);
    expect(screen.queryByTestId('unmapped-records-note')).toBeNull();
  });
});
