/**
 * What the person sees when advisories cannot be ordered cleanly (TD-013, TD-014).
 */
import { render, screen, within } from '@testing-library/react';
import AdvisoryStatusBanner from '../AdvisoryStatusBanner';
import ForecastRunSelector from '../ForecastRunSelector';
import { buildAdvisoryStatus } from '@/utils/forecastInsight';
import { mapStatusLine } from '@/utils/advisoryWording';
import type { ForecastRun } from '@/utils/forecastRuns';

const NOW = Date.parse('2026-11-18T19:00:00Z');
const run = (
  id: string,
  issuedAt: string | null,
  over: Partial<ForecastRun> = {}
): ForecastRun => ({
  id,
  storm: 'Xavier',
  issuedAt,
  isLatest: false,
  status: 'complete',
  ...over,
});

describe('the advisory picker', () => {
  it('lists an advisory with no issue time as "Issue time unavailable ... cannot be ordered", and not as Latest', () => {
    const runs = [
      run('b', '2026-11-18T18:00:00Z', { isLatest: true }),
      run('a', '2026-11-18T06:00:00Z'),
      run('bad', null),
    ];
    render(<ForecastRunSelector runs={runs} activeRunId="b" onSelect={jest.fn()} now={NOW} />);
    const list = screen.getByRole('list');
    const rows = within(list).getAllByRole('button');
    expect(rows).toHaveLength(3);
    expect(rows[2]).toHaveTextContent('Issue time unavailable');
    expect(within(rows[2]).getByTestId('advisory-time-unavailable')).toHaveTextContent(
      'cannot be ordered'
    );
    expect(rows[2]).not.toHaveTextContent('Latest');
    expect(screen.getByTestId('advisory-order-notes')).toHaveTextContent(
      '1 advisory has no usable issue time and cannot be ordered'
    );
  });

  it('says the latest cannot be established when no advisory has a usable issue time', () => {
    const runs = [run('x', null), run('y', null)];
    render(<ForecastRunSelector runs={runs} activeRunId="x" onSelect={jest.fn()} now={NOW} />);
    expect(screen.getByTestId('advisory-order-notes')).toHaveTextContent(
      'The latest advisory cannot be established'
    );
    expect(screen.queryByText('Latest')).toBeNull();
  });

  it('says tied advisories share the latest issue time, instead of ranking them', () => {
    const runs = [
      run('x', '2026-11-18T18:00:00Z', { isLatest: true, sharesLatestIssueTime: true }),
      run('y', '2026-11-18T18:00:00Z', { isLatest: true, sharesLatestIssueTime: true }),
      run('o', '2026-11-18T06:00:00Z'),
    ];
    render(<ForecastRunSelector runs={runs} activeRunId="x" onSelect={jest.fn()} now={NOW} />);
    expect(screen.getByTestId('advisory-order-notes')).toHaveTextContent(
      '2 advisories share the latest issue time; their order cannot be established.'
    );
    expect(screen.getAllByText(/shares this issue time/)).toHaveLength(2);
  });

  it('shows no ordering note when everything can be ordered', () => {
    const runs = [
      run('b', '2026-11-18T18:00:00Z', { isLatest: true }),
      run('a', '2026-11-18T06:00:00Z'),
    ];
    render(<ForecastRunSelector runs={runs} activeRunId="b" onSelect={jest.fn()} now={NOW} />);
    expect(screen.queryByTestId('advisory-order-notes')).toBeNull();
  });
});

describe('an advisory with no usable issue time, once selected', () => {
  const status = buildAdvisoryStatus({
    issuedAt: null,
    latestIssuedAt: '2026-11-18T18:00:00Z',
    now: NOW,
  });

  it('says so in the header pill, and that priorities may be out of date', () => {
    render(<AdvisoryStatusBanner status={status} variant="pill" />);
    const pill = screen.getByTestId('advisory-banner');
    expect(pill).toHaveAttribute('data-state', 'unknown-time');
    expect(pill).toHaveTextContent(
      'Advisory issue time unavailable · priorities may be out of date'
    );
    expect(pill.textContent).not.toMatch(/latest|current/i);
  });

  it('says in the full banner that it cannot tell whether it is the latest or how old it is', () => {
    render(<AdvisoryStatusBanner status={status} />);
    expect(screen.getByTestId('advisory-banner')).toHaveTextContent(
      'cannot tell whether this is the latest advisory or how old it is; priorities may be out of date'
    );
  });

  it('puts the same words on the map status line, so a screenshot cannot pass it off as current', () => {
    expect(mapStatusLine(status)).toBe(
      'Advisory issue time unavailable · priorities may be out of date'
    );
  });
});
