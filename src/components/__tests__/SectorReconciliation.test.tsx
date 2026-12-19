/**
 * TD-021D: a partial sector breakdown is not 100% of the total, and loss with no recognised sector
 * is disclosed, not redistributed.
 */
import { render, screen } from '@testing-library/react';
import ScenarioBreakdownTable from '../ScenarioBreakdownTable';
import SectorClassificationNote from '../SectorClassificationNote';

const scenario = {
  product: 'combined',
  slrScenarioM: 0,
  returnPeriodYears: 100,
  eventLabel: null,
} as never;

const row = (name: string, totalLoss: number | null) => ({
  name,
  sector: '',
  totalLoss,
  exposedCount: null,
  exposedValue: null,
  averageInundationDepth: null,
});

const table = (rows: ReturnType<typeof row>[], scenarioTotalLoss: unknown) =>
  render(
    <ScenarioBreakdownTable
      dimension="sector"
      rows={rows}
      scenario={scenario}
      scenarioTotalLoss={scenarioTotalLoss}
      onExport={jest.fn()}
    />
  );

describe('ScenarioBreakdownTable reconciliation', () => {
  it('a breakdown of $6M against a $10M scenario is 60%, with $4M shown as not accounted for', () => {
    table(
      [
        row('Buildings', 3_000_000),
        row('Infrastructure', 2_000_000),
        row('Agriculture', 1_000_000),
      ],
      10_000_000
    );
    expect(screen.getByText('Share of scenario total')).toBeInTheDocument();
    expect(screen.getByText('LISTED IN THIS BREAKDOWN')).toBeInTheDocument();
    expect(screen.getByText('60.0%')).toBeInTheDocument();
    const unreconciled = screen.getByTestId('scenario-unreconciled');
    expect(unreconciled.textContent).toMatch(/\$4M/);
    expect(unreconciled.textContent).toMatch(/40\.0%/);
    expect(screen.getByText('SCENARIO TOTAL')).toBeInTheDocument();
    expect(screen.getByRole('note').textContent).toMatch(/accounts for 60\.0% of the scenario/);
    expect(screen.queryByText('TOTAL')).toBeNull(); // never presented as the whole
  });

  it('a breakdown that adds to the total is complete: TOTAL, 100%, no unreconciled row', () => {
    table([row('Buildings', 6_000_000), row('Infrastructure', 4_000_000)], 10_000_000);
    expect(screen.getByText('TOTAL')).toBeInTheDocument();
    expect(screen.getAllByText('100.0%').length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByTestId('scenario-unreconciled')).toBeNull();
  });

  it('rows larger than the total say they cannot be reconciled and invent no difference', () => {
    table([row('Buildings', 15_000_000)], 10_000_000);
    expect(screen.getByRole('note').textContent).toMatch(/cannot be reconciled/);
    expect(screen.queryByTestId('scenario-unreconciled')).toBeNull();
    expect(screen.getByText('Share of listed')).toBeInTheDocument();
  });

  it('an unavailable scenario total says so, and shares are of the listed rows only', () => {
    table([row('Buildings', 1_000_000), row('Infrastructure', 1_000_000)], null);
    expect(screen.getByRole('note').textContent).toMatch(/total loss is unavailable/);
    expect(screen.getByText('Share of listed')).toBeInTheDocument();
    expect(screen.getAllByText('50.0%')).toHaveLength(2);
  });

  it('a row with no usable loss shows a dash and adds nothing', () => {
    table([row('Buildings', 1_000_000), row('Infrastructure', null)], 1_000_000);
    expect(screen.getAllByText('—').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('TOTAL')).toBeInTheDocument();
  });
});

describe('SectorClassificationNote', () => {
  it('states the incomplete classification when most loss is Unknown (the Vanuatu pattern)', () => {
    render(
      <SectorClassificationNote
        rows={[
          { sector: 'Unknown', loss: 213_636_015 },
          { sector: 'Residential', loss: 8_610_481 },
          { sector: 'Infrastructure', loss: 5_576_735 },
          { sector: 'Other', loss: 3_913_623 },
        ]}
      />
    );
    const note = screen.getByTestId('sector-classification-note');
    expect(note.textContent).toMatch(/Sector classification is incomplete: 92% of modelled loss/);
    expect(note.textContent).toMatch(/not shared out among the other sectors/);
  });

  it('states the share without the warning when it is small, and shows nothing when there is none', () => {
    const { rerender } = render(
      <SectorClassificationNote
        rows={[
          { sector: 'Unknown', loss: 5 },
          { sector: 'Health', loss: 95 },
        ]}
      />
    );
    expect(screen.getByTestId('sector-classification-note').textContent).toMatch(
      /^5\.0% of modelled loss/
    );
    rerender(<SectorClassificationNote rows={[{ sector: 'Health', loss: 95 }]} />);
    expect(screen.queryByTestId('sector-classification-note')).toBeNull();
  });

  it('counts a row with no sector as unclassified too', () => {
    render(
      <SectorClassificationNote
        rows={[
          { sector: undefined, loss: 60 },
          { sector: 'Health', loss: 40 },
        ]}
      />
    );
    expect(screen.getByTestId('sector-classification-note').textContent).toMatch(/60%/);
  });
});
