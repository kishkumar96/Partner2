/** @jest-environment node */
import { NextRequest } from 'next/server';
import { GET } from '../route';

const realFetch = global.fetch;
afterEach(() => {
  global.fetch = realFetch;
});
const request = (query: string) => new NextRequest(`http://localhost/api/exchange-rate?${query}`);

it('returns a dated USD reference rate and requests only the chosen currency', async () => {
  const fetchMock = jest
    .fn()
    .mockResolvedValue(
      new Response(JSON.stringify([{ base: 'USD', quote: 'VUV', rate: 120, date: '2020-01-03' }]))
    );
  global.fetch = fetchMock;
  const result = await GET(request('currency=VUV&date=2020-01-04'));
  expect(result.status).toBe(200);
  expect(await result.json()).toEqual({
    perUsd: 120,
    rateDate: '2020-01-03',
    rateSource: 'Frankfurter reference rate (combined providers)',
  });
  const url = fetchMock.mock.calls[0][0] as URL;
  expect(url.origin).toBe('https://api.frankfurter.dev');
  expect(url.searchParams.get('base')).toBe('USD');
  expect(url.searchParams.get('date')).toBe('2020-01-04');
});

it.each(['currency=EUR', 'currency=VUV&date=2020-02-30', 'currency=VUV&date=2099-01-01'])(
  'rejects unsupported or invalid input: %s',
  async query => {
    global.fetch = jest.fn();
    expect((await GET(request(query))).status).toBe(400);
    expect(global.fetch).not.toHaveBeenCalled();
  }
);

it.each([
  [{ base: 'NZD', quote: 'VUV', rate: 120, date: '2020-01-03' }],
  [{ base: 'USD', quote: 'VUV', rate: -1, date: '2020-01-03' }],
  [{ base: 'USD', quote: 'VUV', rate: 120, date: '2020-01-05' }],
])('rejects unusable provider data', async row => {
  global.fetch = jest.fn().mockResolvedValue(new Response(JSON.stringify([row])));
  expect((await GET(request('currency=VUV&date=2020-01-04'))).status).toBe(502);
});

it('reports outages without substituting a made-up rate', async () => {
  global.fetch = jest.fn().mockRejectedValue(new Error('offline'));
  expect((await GET(request('currency=WST'))).status).toBe(502);
});
