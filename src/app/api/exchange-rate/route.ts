import { NextRequest, NextResponse } from 'next/server';
import { validRateDate } from '@/utils/exchangeRates';

const CURRENCIES = new Set(['VUV', 'WST', 'TOP', 'NZD']);

export async function GET(request: NextRequest) {
  const currency = request.nextUrl.searchParams.get('currency') ?? '';
  const date = request.nextUrl.searchParams.get('date');
  if (!CURRENCIES.has(currency) || (date !== null && !validRateDate(date))) {
    return NextResponse.json(
      { error: 'Choose a supported currency and a valid past date.' },
      { status: 400 }
    );
  }
  const url = new URL('https://api.frankfurter.dev/v2/rates');
  url.searchParams.set('base', 'USD');
  url.searchParams.set('quotes', currency);
  if (date) url.searchParams.set('date', date);
  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(10000),
      next: { revalidate: 3600 },
    });
    if (!response.ok) throw new Error('Rate provider unavailable');
    const rows: unknown = await response.json();
    if (!Array.isArray(rows)) throw new Error('Invalid rate response');
    const row = rows.find(item => item?.base === 'USD' && item?.quote === currency);
    if (
      !row ||
      !Number.isFinite(row.rate) ||
      row.rate <= 0 ||
      !validRateDate(row.date) ||
      (date && row.date > date)
    ) {
      throw new Error('Rate unavailable for this date');
    }
    return NextResponse.json(
      {
        perUsd: row.rate,
        rateDate: row.date,
        rateSource: 'Frankfurter reference rate (combined providers)',
      },
      { headers: { 'Cache-Control': 'public, max-age=3600' } }
    );
  } catch {
    return NextResponse.json(
      { error: 'Exchange rate unavailable. Keep the current rate or enter a dated rate manually.' },
      { status: 502 }
    );
  }
}
