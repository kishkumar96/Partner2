/**
 * @jest-environment node
 *
 * TD-020: a chunk known to be empty may fail and read as no data; every other failure is an error.
 */
import { ZarrHttpStore } from '../zarrReader';

const STORE = 'https://s3.ap-southeast-2.wasabisys.com/spc-zarr-file/hazard_catalog.zarr';
const PATH = 'probabilistic/tc/depth';

// the real shape and chunk grid; one value per chunk is enough to know it was read
const meta = {
  shape: [6, 4, 1992, 2468],
  chunks: [2, 1, 498, 617],
  dtype: '<f4',
  fill_value: 'NaN',
  order: 'C',
  filters: null,
  compressor: null,
  zarr_format: 2,
};
const chunk = () => new Response(new Float32Array(2 * 498 * 617).fill(1.5).buffer);
const EMPTY = ['0.0', '1.2', '2.1', '2.2'];
const tileOf = (url: string) => url.split('.').slice(-2).join('.');

type Answer = (url: string) => Response;
const corsBlocked: Answer = () => {
  throw new TypeError('Failed to fetch');
};

/** Every chunk is served, except the ones `answer` is asked to handle. */
function store(tiles: string[], answer: Answer, base = STORE, arrayMeta = meta) {
  const fetchMock = jest.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith('.zmetadata')) {
      return new Response(JSON.stringify({ metadata: { [`${PATH}/.zarray`]: arrayMeta } }));
    }
    return tiles.includes(tileOf(url)) ? answer(url) : chunk();
  });
  return { reader: new ZarrHttpStore(base, fetchMock as unknown as typeof fetch), fetchMock };
}

const at = (data: Float32Array, row: number, col: number) => data[row * 498 * 2468 + col * 617];

describe('declared empty chunks', () => {
  const originalDelays = ZarrHttpStore.retryDelaysMs;
  beforeAll(() => {
    ZarrHttpStore.retryDelaysMs = [0, 0];
  });
  afterAll(() => {
    ZarrHttpStore.retryDelaysMs = originalDelays;
  });

  it.each([
    ['a request the browser blocks', corsBlocked],
    ['a 404', () => new Response('', { status: 404 })],
  ])('reads %s on those tiles as no data, and the rest as published', async (_, answer) => {
    const { reader, fetchMock } = store(EMPTY, answer);
    const { data } = await reader.plane(PATH, [5, 3]);
    expect(at(data, 0, 0)).toBeNaN();
    expect(at(data, 2, 2)).toBeNaN();
    expect(at(data, 0, 1)).toBe(1.5);
    // metadata and sixteen chunks, with no retry of the expected gaps
    expect(fetchMock).toHaveBeenCalledTimes(17);
  });

  it('draws a declared tile if it is published later', async () => {
    const { reader } = store([], corsBlocked);
    expect(at((await reader.plane(PATH, [0, 0])).data, 0, 0)).toBe(1.5);
  });

  it.each([
    ['blocked or dropped', corsBlocked, 'network or access failure'],
    ['missing', () => new Response('', { status: 404 }), 'incomplete hazard data'],
    ['refused', () => new Response('', { status: 403 }), 'HTTP 403'],
    ['a server fault', () => new Response('', { status: 500 }), 'HTTP 500'],
    ['corrupt', () => new Response(new Uint8Array(3)), 'holds 3 bytes'],
  ])('fails when any other chunk is %s', async (_, answer, message) => {
    await expect(store(['3.3'], answer).reader.plane(PATH, [0, 0])).rejects.toThrow(message);
  });

  it.each([403, 500])('fails when a declared tile answers HTTP %i', async status => {
    const { reader } = store(['0.0'], () => new Response('', { status }));
    await expect(reader.plane(PATH, [0, 0])).rejects.toThrow(`HTTP ${status}`);
  });

  it('retries a dropped connection and then reads the chunk', async () => {
    let calls = 0;
    const { reader } = store(['3.3'], url => (calls++ === 0 ? corsBlocked(url) : chunk()));
    expect(at((await reader.plane(PATH, [0, 0])).data, 3, 3)).toBe(1.5);
    expect(calls).toBe(2);
  });

  it('does not apply to another store, or to a regenerated array', async () => {
    const elsewhere = store(EMPTY, corsBlocked, 'https://example.org/hazard_catalog.zarr');
    await expect(elsewhere.reader.plane(PATH, [0, 0])).rejects.toThrow('network or access');
    const regenerated = store(EMPTY, corsBlocked, STORE, { ...meta, shape: [8, 4, 1992, 2468] });
    await expect(regenerated.reader.plane(PATH, [0, 0])).rejects.toThrow('network or access');
  });

  it('does not take a cancelled request for an empty chunk', async () => {
    const { reader } = store(EMPTY, () => {
      throw Object.assign(new Error('cancelled'), { name: 'AbortError' });
    });
    await expect(reader.plane(PATH, [0, 0])).rejects.toThrow('cancelled');
  });
});
