'use client';

import { useEffect, useState } from 'react';
import { useNow } from '@/utils/useNow';
import { issueTimeMs, stableIdOrder } from '@/utils/forecastRuns';
import type { EventRecord } from '@/data/eventRecords';
import { prependBasePath } from '@/utils/basePath';
import { utcStamp } from '@/utils/forecastInsight';
import { landingEventStatus } from '@/utils/landingEventStatus';

const KIND_LABEL: Record<string, string> = {
  forecast: 'Forecast',
  observed: 'Post-disaster',
  scenario: 'Scenario',
};

function shortDate(date: string): string {
  const ms = Date.parse(date);
  return Number.isNaN(ms)
    ? ''
    : new Date(ms).toLocaleDateString('en-GB', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        timeZone: 'UTC',
      });
}

/** A country's newest event on the landing page, so the list says where there is something to see */
export default function CountryLatestEvent({ countryCode }: { countryCode: string }) {
  const [state, setState] = useState<'loading' | 'none' | EventRecord>('loading');
  const now = useNow();

  useEffect(() => {
    const controller = new AbortController();
    fetch(prependBasePath(`/api/events?country=${countryCode}`), { signal: controller.signal })
      .then(response => (response.ok ? response.json() : null))
      .then(payload => {
        const events: EventRecord[] = Array.isArray(payload?.events) ? payload.events : [];
        // Newest by advisory issue time where there is one: `date` is a whole day, so two runs can tie
        // A forecast is ordered by its advisory issue time and never by the event's date; one with no usable
        // issue time ranks last, and ties are settled in a fixed id order, not the order the API returned them
        const key = (e: EventRecord) =>
          e.isForecast || e.eventKind === 'forecast'
            ? (issueTimeMs(e) ?? Number.NEGATIVE_INFINITY)
            : Date.parse(e.date || '') || Number.NEGATIVE_INFINITY;
        const newest = [...events].sort((a, b) =>
          key(a) === key(b) ? stableIdOrder(a.id, b.id) : key(b) > key(a) ? 1 : -1
        )[0];
        setState(newest ?? 'none');
      })
      .catch(() => {
        if (!controller.signal.aborted) setState('none');
      });
    return () => controller.abort();
  }, [countryCode]);

  if (state === 'loading') return <p className="mt-3 text-xs text-slate-500">Checking events…</p>;
  if (state === 'none') return <p className="mt-3 text-xs text-slate-500">No events yet</p>;
  const status = landingEventStatus(state, now, countryCode);
  const ended = status.state === 'quiet';
  const kind = ended
    ? 'Past storm'
    : state.eventKind
      ? KIND_LABEL[state.eventKind]
      : state.isForecast
        ? 'Forecast'
        : null;
  const unavailable = status.dateLabel === 'Advisory issue time unavailable';
  const issued = status.state !== null ? state.trackIssuedTime : undefined;
  // With no issue time the card says so and shows no date: the event's date must not stand in for it (TD-013)
  const date = unavailable ? '' : issued ? utcStamp(issued) : shortDate(state.date);
  return (
    <div className="mt-3 text-xs text-slate-300" data-testid="country-latest-event">
      {status.headline && (
        <p className="mb-0.5 font-semibold text-emerald-200" data-testid="no-active-cyclone">
          {status.headline}
        </p>
      )}
      <p className={ended ? 'text-slate-400' : undefined}>
        {ended ? 'Last: ' : ''}
        <span className={ended ? 'text-slate-300' : 'font-semibold text-slate-100'}>
          {state.name}
        </span>
        {kind ? ` · ${kind}` : ''}
      </p>
      {(date || unavailable) && (
        <p className="mt-0.5 text-slate-400">
          {status.dateLabel}
          {date ? ` ${date}` : ''}
          {status.age ? ` (${status.age})` : ''}
        </p>
      )}
      {status.note && <p className="mt-0.5 font-medium text-amber-300">{status.note}</p>}
    </div>
  );
}
