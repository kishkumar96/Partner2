/**
 * What a person sees changes by itself as the advisory ages, with the page left open and nothing touched
 * (TD-015). Each test sets the browser clock, renders once, then only lets time pass.
 */
import { act, render, screen, waitFor } from '@testing-library/react';
import CountryLatestEvent from '../CountryLatestEvent';
import ForecastRunSelector from '../ForecastRunSelector';
import type { ForecastRun } from '@/utils/forecastRuns';

const HOUR = 3_600_000;
const ISSUED = '2026-11-18T18:00:00Z';
const issuedMs = Date.parse(ISSUED);

describe('live freshness on screen', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  const pass = (ms: number) =>
    act(() => {
      jest.advanceTimersByTime(ms);
    });

  describe('the landing card (12 h: "No newer advisory received")', () => {
    const mockEvents = () => {
      global.fetch = jest.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          events: [
            {
              id: '9',
              name: 'Tropical Cyclone Xavier',
              date: '2026-11-18',
              trackIssuedTime: ISSUED,
              eventKind: 'forecast',
              isForecast: true,
            },
          ],
        }),
      }) as unknown as typeof fetch;
    };

    it('shows no warning at 11.9 h and shows it a few minutes after 12 h, with no reload', async () => {
      jest.setSystemTime(issuedMs + 11.9 * HOUR);
      mockEvents();
      render(<CountryLatestEvent countryCode="CK" />);
      await act(async () => {
        await Promise.resolve();
      });
      await waitFor(() => expect(screen.getByText(/Tropical Cyclone Xavier/)).toBeInTheDocument());
      expect(screen.queryByText('No newer advisory received')).toBeNull();

      pass(3 * 60_000); // 11.95 h
      expect(screen.queryByText('No newer advisory received')).toBeNull();
      pass(7 * 60_000); // 12.07 h
      expect(screen.getByText('No newer advisory received')).toBeInTheDocument();
    });
  });

  describe('the advisory picker (72 h: "Latest" becomes "Last received")', () => {
    const runs: ForecastRun[] = [
      { id: '2', storm: 'Xavier', issuedAt: ISSUED, isLatest: true, status: 'complete' },
      {
        id: '1',
        storm: 'Xavier',
        issuedAt: '2026-11-18T12:00:00Z',
        isLatest: false,
        status: 'complete',
      },
    ];

    it('says Latest at 71.9 h and Last received once the clock passes 72 h, on its own', () => {
      jest.setSystemTime(issuedMs + 71.9 * HOUR);
      render(<ForecastRunSelector runs={runs} activeRunId="2" onSelect={jest.fn()} />);
      expect(screen.getByText('Latest')).toBeInTheDocument();
      expect(screen.queryByText('Last received')).toBeNull();

      pass(5 * 60_000); // 71.98 h
      expect(screen.getByText('Latest')).toBeInTheDocument();
      pass(10 * 60_000); // 72.15 h
      expect(screen.getByText('Last received')).toBeInTheDocument();
      expect(screen.queryByText('Latest')).toBeNull();
    });

    it('moves each storm from active to earlier events as it crosses 72 h, one after the other', () => {
      jest.setSystemTime(issuedMs + 71.9 * HOUR);
      const withTwo: ForecastRun[] = [
        ...runs,
        // Wati's newest advisory is an hour newer than Xavier's, so it crosses 72 h an hour later
        {
          id: 'w',
          storm: 'Wati',
          issuedAt: '2026-11-18T19:00:00Z',
          isLatest: true,
          status: 'complete',
        },
      ];
      render(<ForecastRunSelector runs={withTwo} activeRunId="2" onSelect={jest.fn()} />);
      expect(screen.queryByText(/Earlier cyclone events/)).toBeNull(); // both still active

      pass(15 * 60_000); // Xavier is past 72 h, Wati is not
      expect(screen.getByText(/Earlier cyclone events \(1\)/)).toBeInTheDocument();
      pass(60 * 60_000); // now Wati too: the most recent storm stays on show, only Xavier is earlier
      expect(screen.getByText(/Earlier cyclone events \(1\)/)).toBeInTheDocument();
      expect(screen.queryByText(/Earlier cyclone events \(2\)/)).toBeNull();
    });
  });
});
