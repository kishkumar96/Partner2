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

describe('ScenarioBaselineNotice with incomplete scenario rows (TD-021A)', () => {
  it('a known loss is shown', () => {
    show({ total_loss: 1_500_000, exposed_population: 20 });
    expect(screen.getByRole('note').textContent).toMatch(/\$1\.5M/);
  });

  it('known zeros read as results of zero', () => {
    show({ total_loss: 0, exposed_population: 0 });
    const text = screen.getByRole('note').textContent ?? '';
    expect(text).toMatch(/\$0\s*loss/);
    expect(text).toMatch(/0\s*people exposed/);
    expect(text).not.toMatch(/unavailable/);
  });

  it('null values read as unavailable, never as $0 or 0 people (TD-021A)', () => {
    show({ total_loss: null, exposed_population: null });
    const text = screen.getByRole('note').textContent ?? '';
    expect(text).toMatch(/results unavailable for this scenario/);
    expect(text).not.toMatch(/\$0/);
    expect(text).not.toMatch(/people exposed/);
  });

  it('a known loss beside an unavailable population says the population is unavailable', () => {
    show({ total_loss: 1_500_000 });
    const text = screen.getByRole('note').textContent ?? '';
    expect(text).toMatch(/\$1\.5M/);
    expect(text).toMatch(/people exposed unavailable/);
    expect(text).not.toMatch(/0\s*people exposed/);
  });

  it('a scenario row with no values at all is unavailable too', () => {
    show({});
    expect(screen.getByRole('note').textContent).toMatch(/results unavailable for this scenario/);
  });
});
