/** The scenario PDF says what the screen says, and never fills a gap with an event's figures or zero. */
import { buildScenarioReport } from '../scenarioReport';
import type { HazardScenarioSelection } from '@/data/realThreddsLayers';

const scenario = {
  product: 'probabilistic_combined',
  slrScenarioM: 0.5,
  returnPeriodYears: 100,
  eventLabel: null,
} as unknown as HazardScenarioSelection;

const row = (name: string, totalLoss: number | null) => ({
  name,
  sector: name,
  totalLoss,
  exposedCount: 1,
  exposedValue: 1,
  averageInundationDepth: 1,
});

const build = (
  riskSummary: Record<string, unknown> | null,
  sectors: ReturnType<typeof row>[] = []
) =>
  buildScenarioReport({
    countryName: 'Cook Islands',
    scenario,
    riskSummary,
    breakdown: { sectors, assetTypes: [] },
    generatedAt: new Date('2026-12-05T01:02:00Z'),
  });

describe('buildScenarioReport', () => {
  it('gives the scenario totals and says what the rows leave out', () => {
    const report = build({ total_loss: 1000, exposed_population: 1381 }, [
      row('residential', 600),
      row('other', null),
    ]);
    expect(report.figures[0].value).not.toBe('—');
    expect(report.figures[1].value).toContain('1,381');
    expect(report.noFigures).toBeNull();
    expect(report.tables).toHaveLength(1);
    expect(report.tables[0].shareHeading).toBe('Share of scenario total');
    expect(report.tables[0].rows[1]).toMatchObject({ loss: '—', share: '—' });
    expect(report.tables[0].note).toContain('not broken down');
    expect(report.generated).toBe('2026-12-05 01:02 UTC');
  });

  it('shows dashes and says so when the scenario has no loss figures', () => {
    const report = build(null, [row('residential', 600)]);
    expect(report.figures.map(f => f.value)).toEqual(['—', '—']);
    expect(report.noFigures).toContain('No loss figures');
    expect(report.tables).toEqual([]);
  });
});
