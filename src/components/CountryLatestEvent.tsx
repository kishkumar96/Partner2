'use client';

import { useEffect, useState } from 'react';
import type { EventRecord } from '@/data/eventRecords';
import { prependBasePath } from '@/utils/basePath';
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

  useEffect(() => {
    const controller = new AbortController();
    fetch(prependBasePath(`/api/events?country=${countryCode}`), { signal: controller.signal })
      .then(response => (response.ok ? response.json() : null))
      .then(payload => {
        const events: EventRecord[] = Array.isArray(payload?.events) ? payload.events : [];
        const newest = [...events].sort((a, b) => (b.date || '').localeCompare(a.date || ''))[0];
        setState(newest ?? 'none');
      })
      .catch(() => {
        if (!controller.signal.aborted) setState('none');
      });
    return () => controller.abort();
  }, [countryCode]);

  if (state === 'loading') return <p className="mt-3 text-xs text-slate-500">Checking events…</p>;
  if (state === 'none') return <p className="mt-3 text-xs text-slate-500">No events yet</p>;
  const kind = state.eventKind ? KIND_LABEL[state.eventKind] : state.isForecast ? 'Forecast' : null;
  const status = landingEventStatus(state);
  const date = shortDate(state.date);
  return (
    <div className="mt-3 text-xs text-slate-300">
      <p>
        <span className="font-semibold text-slate-100">{state.name}</span>
        {kind ? ` · ${kind}` : ''}
      </p>
      {date && (
        <p className="mt-0.5 text-slate-400">
          {status.dateLabel} {date}
          {status.age ? ` (${status.age})` : ''}
        </p>
      )}
      {status.note && <p className="mt-0.5 font-medium text-amber-300">{status.note}</p>}
    </div>
  );
}
