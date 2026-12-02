/** TD-021 characterization: what the scenario banner says when the API row has no total. */
import { render, screen } from '@testing-library/react';
import { ScenarioBaselineNotice } from '@/components/ScenarioBreakdownTable';

const scenario = {
  product: 'combined',
  slrScenarioM: 0,
  returnPeriodYears: 100,
  eventLabel: null,
} as never;
const show = (row: Record<string, unknown> | null) =>
  render(
    <ScenarioBaselineNotice
      scenario={scenario}
      scenarioRiskSummary={row}
      subject="figures"
      reason="r"
    />
  );

describe('ScenarioBaselineNotice with incomplete scenario rows (TD-021)', () => {
  it('a known loss is shown', () => {
    show({ total_loss: 1_500_000, exposed_population: 20 });
    expect(screen.getByRole('note').textContent).toMatch(/\$1\.5M/);
  });

  it('CURRENT: a null total_loss is shown as "$0 loss" and a null exposed_population as "0 people exposed"', () => {
    show({ total_loss: null, exposed_population: null });
    const text = screen.getByRole('note').textContent ?? '';
    expect(text).toMatch(/\$0\s*loss/);
    expect(text).toMatch(/0\s*people exposed/);
  });

  it('an absent total_loss shows no scenario line at all (the safe case)', () => {
    show({ exposed_population: 20 });
    expect(screen.getByRole('note').textContent).not.toMatch(/loss/i);
  });
});
