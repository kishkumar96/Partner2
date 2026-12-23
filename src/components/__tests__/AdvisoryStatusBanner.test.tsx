import { fireEvent, render, screen } from '@testing-library/react';
import AdvisoryStatusBanner from '../AdvisoryStatusBanner';
import type { AdvisoryStatus } from '@/utils/forecastInsight';

const age = { hours: 30, label: '1 day ago', stale: true };

describe('AdvisoryStatusBanner', () => {
  it('says plainly that a newer advisory exists and offers one button to it', () => {
    const status: AdvisoryStatus = {
      kind: 'older',
      issuedAt: '2026-10-17T12:00:00Z',
      age,
      newer: { issuedAt: '2026-10-19T12:00:00Z', count: 7 },
    };
    const onSwitch = jest.fn();
    render(<AdvisoryStatusBanner status={status} onSwitchToLatest={onSwitch} />);

    const banner = screen.getByTestId('advisory-banner');
    expect(banner).toHaveAttribute('data-state', 'older');
    expect(banner).toHaveTextContent('This is not the latest forecast');
    expect(banner).toHaveTextContent('issued 17 Oct 12:00 UTC (1 day ago)');
    expect(banner).toHaveTextContent(
      '7 newer ones have been issued; the latest is 19 Oct 12:00 UTC'
    );
    fireEvent.click(screen.getByRole('button', { name: 'Switch to the latest advisory' }));
    expect(onSwitch).toHaveBeenCalledTimes(1);
  });

  it('is one slim line with the same button as a bar for under the page header', () => {
    const status: AdvisoryStatus = {
      kind: 'older',
      issuedAt: '2026-10-19T06:00:00Z',
      age: { hours: 40, label: '40 hours ago', stale: true },
      newer: { issuedAt: '2026-10-19T12:00:00Z', count: 1 },
    };
    const onSwitch = jest.fn();
    render(<AdvisoryStatusBanner variant="bar" status={status} onSwitchToLatest={onSwitch} />);

    const banner = screen.getByTestId('advisory-banner');
    expect(banner).toHaveAttribute('data-variant', 'bar');
    expect(banner).toHaveAttribute('data-state', 'older');
    expect(banner).toHaveTextContent('Not the latest forecast.');
    expect(banner).toHaveTextContent('Issued 19 Oct 06:00 UTC (40 hours ago)');
    expect(banner).toHaveTextContent('1 newer, latest 19 Oct 12:00 UTC');
    const button = screen.getByRole('button', { name: 'Switch to latest' });
    expect(button.className).toContain('min-h-[44px]');
    fireEvent.click(button);
    expect(onSwitch).toHaveBeenCalledTimes(1);
  });

  it('uses the singular for one newer advisory, and has no button when it cannot switch', () => {
    const status: AdvisoryStatus = {
      kind: 'older',
      issuedAt: '2026-10-19T00:00:00Z',
      age,
      newer: { issuedAt: '2026-10-19T06:00:00Z', count: 1 },
    };
    render(<AdvisoryStatusBanner status={status} />);

    expect(screen.getByTestId('advisory-banner')).toHaveTextContent('A newer one has been issued');
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('warns when the newest advisory is itself getting old', () => {
    const status: AdvisoryStatus = {
      kind: 'latest-aging',
      issuedAt: '2026-10-18T12:00:00Z',
      age,
      newer: null,
    };
    render(<AdvisoryStatusBanner status={status} />);

    const banner = screen.getByTestId('advisory-banner');
    expect(banner).toHaveAttribute('data-state', 'aging');
    // What the dashboard knows, not an errand for the reader
    expect(banner).toHaveTextContent('No newer advisory received since 18 Oct 12:00 UTC');
    expect(banner).toHaveTextContent('Confirm with the issuing agency before acting');
    expect(banner).not.toHaveTextContent(/check for (a )?newer/i);
    // A day quiet is overdue, not yet "No active cyclone"
    expect(banner).not.toHaveTextContent('No active cyclone');
  });

  it('is a quiet line when this is the latest, recent advisory', () => {
    const status: AdvisoryStatus = {
      kind: 'latest',
      issuedAt: '2026-10-19T12:00:00Z',
      age: { hours: 1, label: '1 hour ago', stale: false },
      newer: null,
    };
    render(<AdvisoryStatusBanner status={status} />);

    const banner = screen.getByTestId('advisory-banner');
    expect(banner).toHaveAttribute('data-state', 'latest');
    expect(banner).toHaveTextContent('Latest advisory · issued 19 Oct 12:00 UTC (1 hour ago)');
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('says in one header line when even the newest advisory is old', () => {
    const status: AdvisoryStatus = {
      kind: 'latest-aging',
      issuedAt: '2026-10-19T12:00:00Z',
      age: { hours: 336, label: '14 days ago', stale: true },
      newer: null,
    };
    render(<AdvisoryStatusBanner variant="bar" status={status} />);

    const banner = screen.getByTestId('advisory-banner');
    expect(banner).toHaveAttribute('data-variant', 'bar');
    expect(banner).toHaveAttribute('data-state', 'no-active');
    expect(banner).toHaveTextContent('No active cyclone.');
    expect(banner).toHaveTextContent('Last advisory received 19 Oct 12:00 UTC (14 days ago)');
    expect(banner).toHaveTextContent('confirm with the issuing agency');
    // Neutral, not the amber of a late advisory
    expect(banner.className).not.toMatch(/amber/);
  });

  it('fits beside the event picker as a pill, with a way to the latest', () => {
    const status: AdvisoryStatus = {
      kind: 'older',
      issuedAt: '2026-10-19T00:00:00Z',
      age: { hours: 300, label: '13 days ago', stale: true },
      newer: { issuedAt: '2026-10-19T12:00:00Z', count: 2 },
    };
    const onSwitch = jest.fn();
    render(<AdvisoryStatusBanner variant="pill" status={status} onSwitchToLatest={onSwitch} />);
    const pill = screen.getByTestId('advisory-banner');
    expect(pill).toHaveAttribute('data-variant', 'pill');
    expect(pill).toHaveTextContent('Not the latest · 2 newer');
    expect(pill).toHaveAttribute('title', expect.stringContaining('latest 19 Oct 12:00 UTC'));
    fireEvent.click(screen.getByRole('button', { name: 'Switch to latest' }));
    expect(onSwitch).toHaveBeenCalledTimes(1);
  });

  it('the header pill says "No active cyclone" once past 48 h, and not "latest" or "check for newer"', () => {
    const quiet: AdvisoryStatus = {
      kind: 'latest-aging',
      issuedAt: '2026-10-14T12:00:00Z',
      age: { hours: 120, label: '5 days ago', stale: true },
      newer: null,
    };
    const { unmount } = render(<AdvisoryStatusBanner variant="pill" status={quiet} />);
    expect(screen.getByTestId('advisory-banner')).toHaveTextContent(
      'No active cyclone · last advisory 5 days ago · priorities may be out of date'
    );
    expect(screen.getByTestId('advisory-banner')).toHaveAttribute('data-state', 'no-active');
    expect(screen.getByTestId('advisory-banner').getAttribute('title')).toMatch(
      /Last advisory received/
    );
    unmount();

    const { unmount: unmount2 } = render(
      <AdvisoryStatusBanner
        variant="pill"
        status={{ ...quiet, age: { hours: 30, label: '1 day ago', stale: true } }}
      />
    );
    expect(screen.getByTestId('advisory-banner')).toHaveTextContent(
      'No newer advisory · issued 1 day ago · priorities may be out of date'
    );
    unmount2();

    const { unmount: unmount3 } = render(
      <AdvisoryStatusBanner
        variant="pill"
        status={{ ...quiet, age: { hours: 14, label: '14 hours ago', stale: true } }}
      />
    );
    expect(screen.getByTestId('advisory-banner')).toHaveTextContent(
      'No newer advisory · issued 14 hours ago'
    );
    expect(screen.getByTestId('advisory-banner')).not.toHaveTextContent(/unverified/);
    expect(screen.getByTestId('advisory-banner')).not.toHaveTextContent(/check for newer/i);
    unmount3();
  });
});
