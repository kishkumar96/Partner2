/**
 * TD-021A: the scenario hero cards. Known zeros are a result of zero; null, blank or absent values
 * are unavailable. The two must never look alike, and unavailable scenario results must not fall back
 * to the event's own totals under a "selected hazard scenario" caption.
 */
import { render, screen } from '@testing-library/react';
import SummaryPanel from '../SummaryPanel';
import { Event, FilterState } from '@/types';

const events = [
  {
    id: 'seed',
    name: 'Seed Event',
    date: '2024-01-01',
    hazardId: 'wind',
    totalAffectedPopulation: 50000,
    totalEconomicDamage: 1000000,
    affectedRegions: 1,
    severity: 'medium',
    location: { lat: 0, lng: 0 },
  } as Event,
];

const filters: FilterState = {
  selectedHazards: [],
  selectedSectors: [],
  selectedEvents: [],
  dateRange: { start: '', end: '' },
  aggregationLevel: 'district',
};

const show = (scenarioRiskSummary: Record<string, unknown> | null) =>
  render(
    <SummaryPanel
      events={events}
      filters={filters}
      districts={[]}
      provinces={[]}
      sectors={[]}
      hazards={[]}
      scenarioRiskSummary={scenarioRiskSummary}
    />
  );

describe('SummaryPanel scenario hero cards (TD-021A)', () => {
  it('known zeros read $0 and 0, with the scenario caption', () => {
    show({ total_loss: 0, exposed_population: 0 });
    expect(screen.getByText('US$0')).toBeInTheDocument();
    expect(screen.getByText('0')).toBeInTheDocument();
    expect(screen.getAllByText('For the selected hazard scenario')).toHaveLength(2);
    expect(screen.queryByText(/Results unavailable/)).toBeNull();
  });

  it('null values read as dashes with "Results unavailable", and do not show the event totals', () => {
    show({ total_loss: null, exposed_population: null });
    expect(screen.queryByText('US$0')).toBeNull();
    expect(screen.queryByText('US$1.0M')).toBeNull(); // the event's own loss
    expect(screen.queryByText('50,000')).toBeNull(); // the event's own population
    expect(screen.getAllByText('—').length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText('Results unavailable for this scenario')).toHaveLength(2);
  });

  it('the two states are never identical', () => {
    const zeros = show({ total_loss: 0, exposed_population: 0 });
    const zeroText = zeros.container.textContent;
    zeros.unmount();
    const nulls = show({ total_loss: null, exposed_population: null });
    expect(nulls.container.textContent).not.toEqual(zeroText);
  });

  it('a known loss beside an unavailable population shows each as it is', () => {
    show({ total_loss: 1500000 });
    expect(screen.getByText('US$1.5M')).toBeInTheDocument();
    expect(screen.getAllByText('—').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('Results unavailable for this scenario')).toHaveLength(1);
  });

  it('with no scenario row the event totals are shown as before', () => {
    show(null);
    expect(screen.getByText('US$1.0M')).toBeInTheDocument();
    expect(screen.getByText('50,000')).toBeInTheDocument();
  });
});

describe('SummaryPanel scenario scope', () => {
  const planning = (country: 'CK' | 'VU') =>
    render(
      <SummaryPanel
        events={events}
        filters={filters}
        districts={[]}
        provinces={[]}
        sectors={[]}
        hazards={[]}
        viewMode="planning"
        selectedCountry={country}
        scenarioRiskSummary={{ total_loss: 1500000, exposed_population: 120 }}
      />
    );

  it('says where a partly modelled country’s losses come from', () => {
    planning('CK');
    expect(screen.getByText('Loss on Rarotonga, the only island modelled')).toBeInTheDocument();
    expect(screen.getByTestId('scenario-modelled-area')).toHaveTextContent(
      'Flood depths are modelled for Rarotonga only'
    );
  });

  it('keeps the national wording where the whole country is modelled', () => {
    planning('VU');
    expect(screen.getByText('National loss for this scenario')).toBeInTheDocument();
    expect(screen.queryByTestId('scenario-modelled-area')).toBeNull();
  });
});
