'use client';

import { useEffect, useRef, useState } from 'react';
import { useDisplayPrefsStore } from '@/stores/displayPrefsStore';
import { exchangeRateNote, useDisplayCurrency } from '@/utils/displayCurrency';
import { validateExchangeRate, type ExchangeRateSelection } from '@/utils/exchangeRates';
import { prependBasePath } from '@/utils/basePath';

export default function ExchangeRateDialog({ onClose }: { onClose: () => void }) {
  const currency = useDisplayCurrency();
  const dialog = useRef<HTMLDialogElement>(null);
  const pending = useRef<AbortController | null>(null);
  const [mode, setMode] = useState('current');
  const [date, setDate] = useState(currency.rateDate ?? '');
  const [rate, setRate] = useState(String(currency.perUsd));
  const [source, setSource] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    dialog.current?.showModal();
    return () => pending.current?.abort();
  }, []);

  async function apply() {
    setError('');
    setBusy(true);
    const controller = new AbortController();
    pending.current = controller;
    try {
      let selection: ExchangeRateSelection;
      if (mode === 'manual') {
        selection = {
          perUsd: Number(rate),
          rateDate: date,
          rateSource: `Manual: ${source.trim()}`,
        };
        if (!source.trim() || !validateExchangeRate(selection))
          throw new Error('Enter a positive rate, a valid past date and its source.');
      } else {
        const query = new URLSearchParams({ currency: currency.code });
        if (mode === 'historical') query.set('date', date);
        const response = await fetch(prependBasePath(`/api/exchange-rate?${query}`), {
          signal: controller.signal,
        });
        const result = await response.json();
        if (!response.ok || !validateExchangeRate(result))
          throw new Error(result.error ?? 'Exchange rate unavailable.');
        selection = result;
      }
      if (controller.signal.aborted) return;
      useDisplayPrefsStore.getState().setExchangeRate(selection);
      onClose();
    } catch (cause) {
      if (!controller.signal.aborted)
        setError(cause instanceof Error ? cause.message : 'Exchange rate unavailable.');
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      onCancel={onClose}
      aria-labelledby="exchange-rate-title"
      className="m-auto w-full max-w-lg rounded-xl border border-slate-600 bg-slate-900 p-6 text-slate-100 backdrop:bg-black/60"
    >
      <h2 id="exchange-rate-title" className="text-lg font-semibold">
        Exchange rate
      </h2>
      <p className="my-3 text-sm">{exchangeRateNote(currency)}</p>
      <form
        onSubmit={event => {
          event.preventDefault();
          void apply();
        }}
        className="flex flex-col gap-4"
      >
        <label>
          Rate source
          <select
            value={mode}
            onChange={event => setMode(event.target.value)}
            disabled={busy}
            className="block w-full bg-slate-800 p-2"
          >
            <option value="current">Latest available reference rate</option>
            <option value="historical">Reference rate for a date</option>
            <option value="manual">Enter rate manually</option>
          </select>
        </label>
        {mode !== 'current' && (
          <label>
            Rate date
            <input
              type="date"
              required
              value={date}
              max={new Date().toISOString().slice(0, 10)}
              onChange={event => setDate(event.target.value)}
              disabled={busy}
              className="block w-full bg-slate-800 p-2"
            />
          </label>
        )}
        {mode === 'manual' && (
          <>
            <label>
              {currency.code} per US$1
              <input
                type="number"
                step="any"
                min="0"
                required
                value={rate}
                onChange={event => setRate(event.target.value)}
                disabled={busy}
                className="block w-full bg-slate-800 p-2"
              />
            </label>
            <label>
              Source or reference
              <input
                required
                value={source}
                onChange={event => setSource(event.target.value)}
                disabled={busy}
                className="block w-full bg-slate-800 p-2"
              />
            </label>
          </>
        )}
        <p className="text-sm text-slate-300">
          API rates are Frankfurter reference rates. The returned date may precede the requested
          date. This choice applies to this country page for this visit and is included in reports.
        </p>
        {error && (
          <p role="alert" className="text-red-300">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-3">
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" disabled={busy} className="rounded bg-blue-600 px-4 py-2">
            {busy ? 'Loading…' : 'Apply rate'}
          </button>
        </div>
      </form>
    </dialog>
  );
}
