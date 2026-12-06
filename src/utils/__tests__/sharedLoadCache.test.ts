import { SharedLoadCache } from '../sharedLoadCache';

type Bundle = { id: string; live?: boolean; ok?: boolean };

function makeCache(clock = { t: 0 }, maxSettled = 3) {
  return {
    clock,
    cache: new SharedLoadCache<Bundle>({
      maxSettled,
      retain: b => b.ok !== false,
      ttlMs: b => (b.live ? 15_000 : 600_000),
      now: () => clock.t,
    }),
  };
}

const loader = (b: Bundle) => jest.fn(() => Promise.resolve(b));

describe('SharedLoadCache', () => {
  it('reuses a finished load between mode switches: the second ask does not start another', async () => {
    const { cache } = makeCache();
    const start = loader({ id: 'assessment' });
    const first = await cache.load('VU:a', start);
    const second = await cache.load('VU:a', start);
    expect(start).toHaveBeenCalledTimes(1);
    expect(second).toBe(first); // the parsed object itself, not a copy
  });

  it('keeps a past event for ten minutes, then loads it again', async () => {
    const { cache, clock } = makeCache();
    const start = loader({ id: 'past' });
    await cache.load('VU:a', start);
    clock.t = 599_000;
    await cache.load('VU:a', start);
    expect(start).toHaveBeenCalledTimes(1);
    clock.t = 600_000;
    await cache.load('VU:a', start);
    expect(start).toHaveBeenCalledTimes(2);
  });

  it('keeps a live forecast for only 15 seconds, so a newer advisory shows up', async () => {
    const { cache, clock } = makeCache();
    const start = loader({ id: 'ref', live: true });
    await cache.load('CK:f', start);
    clock.t = 14_999;
    await cache.load('CK:f', start);
    expect(start).toHaveBeenCalledTimes(1);
    clock.t = 15_000;
    await cache.load('CK:f', start);
    expect(start).toHaveBeenCalledTimes(2);
  });

  it('does not keep a failed load, and the next ask tries again', async () => {
    const { cache } = makeCache();
    const failing = jest.fn(() => Promise.reject(new Error('network')));
    await expect(cache.load('VU:a', failing)).rejects.toThrow('network');
    expect(cache.size).toBe(0);
    const good = loader({ id: 'ok' });
    await expect(cache.load('VU:a', good)).resolves.toEqual({ id: 'ok' });
    expect(failing).toHaveBeenCalledTimes(1);
    expect(good).toHaveBeenCalledTimes(1);
  });

  it('does not keep an empty fallback answer as a success', async () => {
    const { cache } = makeCache();
    const empty = loader({ id: 'empty', ok: false });
    await cache.load('VU:a', empty);
    await cache.load('VU:a', empty);
    expect(empty).toHaveBeenCalledTimes(2);
    expect(cache.size).toBe(0);
  });

  it('keeps countries and events apart by key', async () => {
    const { cache } = makeCache();
    const vu = loader({ id: 'vu' });
    const ck = loader({ id: 'ck' });
    const vuOther = loader({ id: 'vu-other-event' });
    expect((await cache.load('VU:["1"]:null', vu)).id).toBe('vu');
    expect((await cache.load('CK:["1"]:null', ck)).id).toBe('ck');
    expect((await cache.load('VU:["2"]:null', vuOther)).id).toBe('vu-other-event');
    expect((await cache.load('VU:["1"]:null', vu)).id).toBe('vu');
    expect(vu).toHaveBeenCalledTimes(1);
  });

  it('forgets what matches when cleared, for a dataset change or another country', async () => {
    const { cache } = makeCache();
    await cache.load('VU:a', loader({ id: 'vu' }));
    await cache.load('CK:a', loader({ id: 'ck' }));
    cache.clear(key => key.startsWith('VU:'));
    expect(cache.has('VU:a')).toBe(false);
    expect(cache.has('CK:a')).toBe(true);
    const again = loader({ id: 'vu2' });
    await cache.load('VU:a', again);
    expect(again).toHaveBeenCalledTimes(1);
    cache.clear();
    expect(cache.size).toBe(0);
  });

  it('evicts the least recently used finished load beyond the limit', async () => {
    const { cache } = makeCache({ t: 0 }, 2);
    const a = loader({ id: 'a' });
    await cache.load('a', a);
    await cache.load('b', loader({ id: 'b' }));
    await cache.load('a', a); // a is now the most recently used
    await cache.load('c', loader({ id: 'c' })); // b goes
    expect(cache.has('a')).toBe(true);
    expect(cache.has('b')).toBe(false);
    expect(cache.has('c')).toBe(true);
    expect(cache.size).toBe(2);
  });

  it('shares one running load between concurrent callers', async () => {
    const { cache } = makeCache();
    let resolve!: (b: Bundle) => void;
    const start = jest.fn(() => new Promise<Bundle>(r => (resolve = r)));
    const first = cache.load('VU:a', start);
    const second = cache.load('VU:a', start);
    resolve({ id: 'one' });
    expect(await first).toBe(await second);
    expect(start).toHaveBeenCalledTimes(1);
  });

  it('survives a restarted load: the first caller leaving does not cancel it for the second', async () => {
    const { cache } = makeCache();
    let seen!: AbortSignal;
    let resolve!: (b: Bundle) => void;
    const start = jest.fn((signal: AbortSignal) => {
      seen = signal;
      return new Promise<Bundle>(r => (resolve = r));
    });
    const first = new AbortController();
    cache.load('VU:a', start, first.signal);
    const second = cache.load('VU:a', start, new AbortController().signal);
    first.abort();
    expect(seen.aborted).toBe(false);
    resolve({ id: 'one' });
    await expect(second).resolves.toEqual({ id: 'one' });
  });

  it('cancels a running load when every caller has left, and starts afresh next time', async () => {
    const { cache } = makeCache();
    let seen!: AbortSignal;
    const start = jest.fn((signal: AbortSignal) => {
      seen = signal;
      return new Promise<Bundle>(() => undefined);
    });
    const only = new AbortController();
    void cache.load('VU:a', start, only.signal);
    only.abort();
    expect(seen.aborted).toBe(true);
    expect(cache.has('VU:a')).toBe(false);
    const fresh = loader({ id: 'fresh' });
    await expect(cache.load('VU:a', fresh)).resolves.toEqual({ id: 'fresh' });
  });

  it('rapid switching: an older load that finishes late never replaces a newer selection', async () => {
    const { cache } = makeCache();
    let finishOld!: (b: Bundle) => void;
    const oldLoad = new Promise<Bundle>(r => (finishOld = r));
    const forEvent1 = cache.load('VU:["1"]', () => oldLoad);
    const forEvent2 = await cache.load('VU:["2"]', () => Promise.resolve({ id: 'event2' }));
    finishOld({ id: 'event1' });
    expect((await forEvent1).id).toBe('event1');
    // each key still answers with its own bundle
    expect((await cache.load('VU:["2"]', loader({ id: 'x' }))).id).toBe('event2');
    expect((await cache.load('VU:["1"]', loader({ id: 'x' }))).id).toBe('event1');
    expect(forEvent2.id).toBe('event2');
  });

  it('can move a kept load to the key of the event it resolved to, in one slot', async () => {
    const { cache, clock } = makeCache();
    const bundle = await cache.load('VU:[]', loader({ id: 'assessment-1' }));
    cache.rename('VU:[]', 'VU:["1"]');
    expect(cache.size).toBe(1);
    expect(cache.has('VU:[]')).toBe(false);
    const named = loader({ id: 'should-not-load' });
    expect(await cache.load('VU:["1"]', named)).toBe(bundle);
    expect(named).not.toHaveBeenCalled();
    clock.t = 600_000;
    expect(await cache.load('VU:["1"]', named)).not.toBe(bundle);
  });

  it('does not rename over a key it already holds, or a load that is still running', async () => {
    const { cache } = makeCache();
    await cache.load('a', loader({ id: 'a' }));
    await cache.load('b', loader({ id: 'b' }));
    cache.rename('a', 'b');
    expect(cache.has('a')).toBe(true);
    void cache.load('running', () => new Promise<Bundle>(() => undefined));
    cache.rename('running', 'elsewhere');
    expect(cache.has('elsewhere')).toBe(false);
  });
});
