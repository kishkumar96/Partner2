/** TD-021D: the by-area sector map is said to be partial, not presented as the whole. */
import { render, screen } from '@testing-library/react';
import SectorMapCoverageNote from '../SectorMapCoverageNote';
import { lossSourceNote } from '@/utils/lossFigures';

const events = (...losses: Array<number | null>) =>
  losses.map(totalEconomicDamage => ({ totalEconomicDamage }));

describe('SectorMapCoverageNote', () => {
  it('says the Vanuatu pattern: $18.1M of $231.7M is 7.8%', () => {
    render(<SectorMapCoverageNote sectorEvents={events(18_100_836)} nationalLoss={231_736_853} />);
    const text = screen.getByTestId('sector-map-coverage-note').textContent ?? '';
    expect(text).toMatch(/The sector map is partial/);
    expect(text).toMatch(/7\.8% of the national loss/);
    expect(text).toMatch(/not shown as a sector/);
  });

  it('says nothing when the map accounts for the national loss, when there are no sector events, or when the national loss is unknown', () => {
    const { rerender } = render(
      <SectorMapCoverageNote sectorEvents={events(100)} nationalLoss={100} />
    );
    expect(screen.queryByTestId('sector-map-coverage-note')).toBeNull();
    rerender(<SectorMapCoverageNote sectorEvents={[]} nationalLoss={100} />);
    expect(screen.queryByTestId('sector-map-coverage-note')).toBeNull();
    rerender(<SectorMapCoverageNote sectorEvents={events(50)} nationalLoss={null} />);
    expect(screen.queryByTestId('sector-map-coverage-note')).toBeNull();
  });

  it('unavailable sector losses are not counted as zero', () => {
    render(<SectorMapCoverageNote sectorEvents={events(40, null)} nationalLoss={100} />);
    expect(screen.getByTestId('sector-map-coverage-note').textContent).toMatch(
      /40\.0% of the national loss/
    );
  });
});

describe('lossSourceNote', () => {
  it('attributes repository and Partner API tables, grouped by origin', () => {
    expect(
      lossSourceNote({
        regionalSummary: 'file',
        nationalSummary: 'partner_api_derived',
        impactByAsset: 'partner_api',
        impactBySector: 'file',
      })
    ).toBe(
      "Loss table sources: regional summary, sector table from repository files; asset table from the Partner API; national summary summed from the Partner API's regional rows."
    );
  });

  it('is null when there is no information', () => {
    expect(lossSourceNote({})).toBeNull();
    expect(lossSourceNote(undefined)).toBeNull();
    expect(lossSourceNote(null)).toBeNull();
  });
});
