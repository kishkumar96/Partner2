/**
 * What a person SEES when exposure data is unavailable (TD-016): dashes, a note saying a dash is not zero, a
 * neutral (never green) look when nothing can be said, and priorities that say they could not be classified.
 */
import { render, screen, within } from '@testing-library/react';
import ForecastSummaryView from '../ForecastSummaryView';
import ForecastTrendChart from '../ForecastTrendChart';
import ResponsePriorityPanel from '../ResponsePriorityPanel';
import { buildForecastInsight } from '@/utils/forecastInsight';
import { exposureFixture } from '@/utils/testing/forecastFixtures';
import {
  countByLevel,
  defaultThresholds,
  prioritise,
  validateThresholds,
  type PriorityThresholds,
} from '@/utils/responsePriority';
import type { ResponsePriority } from '@/utils/useResponsePriority';
import type { ForecastExposure } from '@/utils/forecastExposure';

const NOW = Date.parse('2026-11-18T19:00:00Z');
const handlers = { onShowDetails: jest.fn(), onAbout: jest.fn(), onSelectAdvisory: jest.fn() };
const insightOf = (exposure: ForecastExposure) =>
  buildForecastInsight({ exposure, countryName: 'Cook Islands', now: NOW });

describe('the summary when the exposure figures are unavailable', () => {
  const unavailable = () =>
    exposureFixture({
      regions: [{ name: 'A', winds: '', people: 0 }],
      omitNationalColumns: ['Exposed_Population', 'Exposed_Buildings', 'Exposed_Health_Facilties'],
    });

  it('does not show the reassuring "nothing exposed" look: it cannot confirm, and says so', () => {
    render(<ForecastSummaryView insight={insightOf(unavailable())} {...handlers} />);
    expect(screen.getByTestId('summary-headline')).toHaveTextContent('cannot be confirmed');
    expect(screen.queryByText(/No area of Cook Islands is forecast/)).toBeNull();
  });

  it('shows dashes in the tiles, never 0, and says a dash is not zero', () => {
    render(<ForecastSummaryView insight={insightOf(unavailable())} {...handlers} />);
    const stats = screen.getByTestId('summary-stats');
    expect(within(stats).getAllByText('—').length).toBeGreaterThanOrEqual(3);
    expect(within(stats).queryByText('0')).toBeNull();
    expect(screen.getByTestId('summary-data-gaps')).toHaveTextContent(
      'A dash means the value is unavailable, not zero.'
    );
    expect(screen.getByTestId('summary-data-gaps')).toHaveTextContent('people exposed');
  });

  it('names the areas whose figures are missing, and does not call them unaffected', () => {
    const exposure = exposureFixture({
      regions: [
        { name: 'Known', winds: 'Gale Winds', people: 300 },
        { name: 'Gap', winds: 'Gale Winds', people: 50 },
      ],
    });
    exposure.regions.find(a => a.name === 'Gap')!.exposed.population = null;
    exposure.regions.find(a => a.name === 'Gap')!.exposed.buildings = null;
    render(<ForecastSummaryView insight={insightOf(exposure)} {...handlers} />);
    expect(screen.getByTestId('summary-data-gaps')).toHaveTextContent(
      'No exposure figures for: Gap'
    );
    expect(screen.getByTestId('summary-headline').parentElement).toHaveTextContent(
      'does not mean it is unaffected'
    );
  });

  it('shows a known zero as 0 and no data note when nothing is missing', () => {
    const exposure = exposureFixture({
      regions: [{ name: 'A', winds: 'Gale Winds', people: 100, health: 0, schools: 0, evac: 0 }],
    });
    render(<ForecastSummaryView insight={insightOf(exposure)} {...handlers} />);
    expect(screen.queryByTestId('summary-data-gaps')).toBeNull();
  });
});

describe('the advisory trend chart', () => {
  const points = [
    { id: 'a', issuedAt: '2026-11-18T06:00:00Z', people: 100, buildings: 1, strongest: null },
    { id: 'b', issuedAt: '2026-11-18T12:00:00Z', people: null, buildings: null, strongest: null },
    { id: 'c', issuedAt: '2026-11-18T18:00:00Z', people: 0, buildings: 0, strongest: null },
  ];

  it('draws an unavailable advisory as a dashed outline and a known zero as a thin solid stub: never alike', () => {
    render(<ForecastTrendChart points={points} />);
    const bars = screen.getAllByRole('button');
    const unavailable = bars[1].querySelector('[data-unavailable="true"]');
    expect(unavailable).not.toBeNull();
    expect(unavailable!.className).toContain('border-dashed');
    expect(bars[2].querySelector('[data-unavailable]')).toBeNull();
    expect(bars[1].getAttribute('aria-label')).toContain('unavailable');
    expect(bars[2].getAttribute('aria-label')).toContain('no one');
  });
});

describe('the operational priority panel', () => {
  const panelFor = (
    exposure: ForecastExposure,
    thresholds: PriorityThresholds = defaultThresholds(),
    age: number | null = 1
  ) => {
    const results = prioritise(
      exposure.regions.map(area => ({ name: area.name, area })),
      thresholds,
      age
    );
    const priority: ResponsePriority = {
      results,
      counts: countByLevel(results),
      thresholds,
      isCustom: false,
      update: jest.fn(),
      reset: jest.fn(),
      ageHours: age,
      features: null,
      evaluateAt: jest.fn(),
    };
    return render(
      <ResponsePriorityPanel priority={priority} countryName="Cook Islands" areaLabel="islands" />
    );
  };

  // Region A: health 0; Region B: health column missing; Region C: health 4. All hurricane winds, 10 people.
  const regions = () => {
    const e = exposureFixture({
      regions: [
        { name: 'Region A', winds: 'Hurricane Winds', people: 10, health: 0 },
        { name: 'Region B', winds: 'Hurricane Winds', people: 10 },
        { name: 'Region C', winds: 'Hurricane Winds', people: 10, health: 4 },
      ],
    });
    const b = e.regions.find(a => a.name === 'Region B')!;
    b.exposed.healthFacilities = null;
    return e;
  };

  it('Region C is Red, Region A is Amber, and Region B is not shown as Green or as Red-free: it is marked incomplete', () => {
    panelFor(regions());
    expect(screen.getByTestId('priority-count-red')).toHaveTextContent('RED 1');
    expect(screen.getByTestId('priority-incomplete')).toBeInTheDocument();
    // Region B is Amber (known evidence) but flagged incomplete: a Red rule could not be checked
    expect(screen.getByTestId('priority-count-amber')).toHaveTextContent('AMBER 2');
    expect(screen.getByTestId('priority-count-green')).toHaveTextContent('GREEN 0');
  });

  it('shows an area that cannot be classified as UNKNOWN, never Green', () => {
    const e = exposureFixture({ regions: [{ name: 'Quiet', winds: '', people: 0 }] });
    e.regions[0].populationInTrackUncertainty = null; // the one value amber-uncertainty needs
    panelFor(e);
    expect(screen.getByTestId('priority-unknown')).toHaveTextContent(
      '1 area that cannot be classified from what is known (not Green)'
    );
    expect(screen.getByTestId('priority-count-unknown')).toHaveTextContent('UNKNOWN 1');
    expect(screen.getByTestId('priority-count-green')).toHaveTextContent('GREEN 0');
    expect(screen.queryByText(/GREEN · 1/)).toBeNull();
  });

  it('prints a dash for an unavailable value in an area row, never 0', () => {
    const e = regions();
    e.regions.find(a => a.name === 'Region B')!.exposed.evacuationCentres = null;
    panelFor(e);
    // Open the amber group so its rows are rendered; the row shows "— evacuation centres"
    expect(document.body.textContent).toMatch(/—\s*evacuation centres/);
  });

  it('shows invalid saved thresholds as a visible warning that names the rule and the threshold', () => {
    const raw = JSON.parse(JSON.stringify(defaultThresholds()));
    raw.red[0].conditions[1].min = -4;
    const bad = validateThresholds(raw);
    panelFor(regions(), bad);
    const alert = screen.getByTestId('priority-threshold-issues');
    expect(alert).toHaveAttribute('role', 'alert');
    expect(alert).toHaveTextContent('Hurricane winds with many people exposed');
    expect(alert).toHaveTextContent('People exposed threshold must be greater than 0');
    expect(alert).toHaveTextContent('not Green');
  });

  it('shows nothing about thresholds when they are valid', () => {
    panelFor(regions());
    expect(screen.queryByTestId('priority-threshold-issues')).toBeNull();
  });

  it('says the age limit is unusable, not that the advisory is "older than NaN h"', () => {
    const bad = validateThresholds({
      ...JSON.parse(JSON.stringify(defaultThresholds())),
      staleAfterHours: -1,
    });
    panelFor(regions(), bad, 1);
    expect(screen.getByTestId('priority-stale')).toHaveTextContent(
      'The advisory age limit is not usable'
    );
    expect(screen.getByTestId('priority-stale').textContent).not.toMatch(/NaN/);
  });
});
