/**
 * Saved thresholds are checked as they are read and as they are saved (TD-017): nothing is repaired in silence,
 * and an invalid configuration is never written.
 */
import { loadThresholds, priorityStorageKey, saveThresholds } from '../priorityStorage';
import { defaultThresholds } from '../responsePriority';

const fakeStorage = (initial: Record<string, string> = {}) => {
  const data = new Map<string, string>(Object.entries(initial));
  return {
    getItem: jest.fn((k: string) => data.get(k) ?? null),
    setItem: jest.fn((k: string, v: string) => void data.set(k, v)),
    removeItem: jest.fn((k: string) => void data.delete(k)),
    data,
  };
};
const KEY = priorityStorageKey('CK');

describe('loading', () => {
  it('reports saved thresholds that are not valid JSON, and uses the starting thresholds', () => {
    const storage = fakeStorage({ [KEY]: '{not json' });
    const { thresholds, isCustom } = loadThresholds('CK', storage);
    expect(isCustom).toBe(false);
    expect(thresholds.red).toEqual(defaultThresholds().red);
    expect(thresholds.issues?.[0].message).toContain('could not be read');
  });

  it('lists what is wrong with a saved rule and keeps that rule as written, marked unusable', () => {
    const saved = JSON.parse(JSON.stringify(defaultThresholds()));
    saved.red[0].conditions[1].min = -10;
    const storage = fakeStorage({ [KEY]: JSON.stringify(saved) });
    const { thresholds, isCustom } = loadThresholds('CK', storage);
    expect(isCustom).toBe(true); // it is still the country's own saved choice
    expect(thresholds.red[0].conditions[1].min).toBe(-10);
    expect(thresholds.red[0].problems).toBeDefined();
    expect(thresholds.issues?.map(i => i.where)).toEqual([`Red rule "${saved.red[0].label}"`]);
  });

  it('reads a saved NaN (stored as null) as a missing threshold, not as 0', () => {
    const saved = JSON.parse(JSON.stringify(defaultThresholds()));
    saved.amber[0].conditions[1].min = null;
    const { thresholds } = loadThresholds('CK', fakeStorage({ [KEY]: JSON.stringify(saved) }));
    expect(thresholds.amber[0].problems?.[0]).toContain('is missing');
    expect(thresholds.amber[0].conditions[1].min).not.toBe(0);
  });

  it('has no issues for a clean saved configuration', () => {
    const storage = fakeStorage({ [KEY]: JSON.stringify(defaultThresholds()) });
    expect(loadThresholds('CK', storage).thresholds.issues).toBeUndefined();
  });

  it('uses the defaults, with nothing to report, when storage is blocked or empty', () => {
    const blocked = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: jest.fn(),
      removeItem: jest.fn(),
    };
    expect(loadThresholds('CK', blocked).thresholds).toEqual(defaultThresholds());
    expect(loadThresholds('CK', fakeStorage()).thresholds).toEqual(defaultThresholds());
  });
});

describe('saving', () => {
  it('saves a clean configuration without the in-memory issues field', () => {
    const storage = fakeStorage();
    expect(saveThresholds('CK', { ...defaultThresholds(), issues: [] }, storage)).toBe(true);
    expect(JSON.parse(storage.data.get(KEY)!)).toEqual(defaultThresholds());
  });

  it.each([
    [
      'a negative threshold',
      (t: ReturnType<typeof defaultThresholds>) => (t.red[0].conditions[1].min = -1),
    ],
    [
      'a zero threshold',
      (t: ReturnType<typeof defaultThresholds>) => (t.red[0].conditions[1].min = 0),
    ],
    [
      'a NaN threshold',
      (t: ReturnType<typeof defaultThresholds>) => (t.red[0].conditions[1].min = Number.NaN),
    ],
    [
      'an infinite threshold',
      (t: ReturnType<typeof defaultThresholds>) => (t.amber[0].conditions[1].min = Infinity),
    ],
    ['an unusable age limit', (t: ReturnType<typeof defaultThresholds>) => (t.staleAfterHours = 0)],
  ])('refuses %s: nothing is written and the previous saved value is kept', (_what, corrupt) => {
    const storage = fakeStorage({ [KEY]: JSON.stringify(defaultThresholds()) });
    const bad = defaultThresholds();
    corrupt(bad);
    expect(saveThresholds('CK', bad, storage)).toBe(false);
    expect(storage.setItem).not.toHaveBeenCalled();
    expect(JSON.parse(storage.data.get(KEY)!)).toEqual(defaultThresholds());
  });
});
