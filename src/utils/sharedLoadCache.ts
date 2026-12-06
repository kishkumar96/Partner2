/**
 * Loads that are shared while they run and kept for a while once they have finished.
 *
 * Used for the country bundle (the partner API's events, risk rows and hazard layers for one selection),
 * which can hold a 30 MB damage file that takes a minute to fetch and parse. Without this, going from the
 * assessment to the forecast and back downloaded and parsed the same bundle every time.
 *
 * - One load per key: callers asking while it runs share it. The load has its own AbortController, never a
 *   caller's signal, and is cancelled only when every caller has left, so one caller giving up (a restarted
 *   page load) does not hand the others an aborted answer.
 * - A finished load is kept only if `retain` says it is a real answer. A failed load, or one that answered
 *   with the empty fallback, is dropped at once so the next caller asks again.
 * - Kept loads are bounded: at most `maxSettled`, least recently used out first, and each expires after
 *   `ttlMs(value)` (short for live forecasts, longer for past events).
 * - The parsed value is kept as it is, with no second copy. Callers share it and must not edit it.
 *
 * The key must name everything that decides the answer; the cache cannot tell two selections apart.
 */
export interface SharedLoadOptions<T> {
  /** The most finished loads to keep */
  maxSettled: number;
  /** How long a finished load is handed out, from its value */
  ttlMs: (value: T) => number;
  /** Whether a finished value is a real answer worth keeping (false for a fallback or empty result) */
  retain: (value: T) => boolean;
  now?: () => number;
}

interface Entry<T> {
  promise: Promise<T>;
  controller: AbortController;
  subscribers: number;
  settled: boolean;
  /** Set when the finished value is kept */
  kept?: { value: T; at: number; ttl: number };
}

export class SharedLoadCache<T> {
  private readonly entries = new Map<string, Entry<T>>();
  private readonly now: () => number;

  constructor(private readonly options: SharedLoadOptions<T>) {
    this.now = options.now ?? Date.now;
  }

  /** Entries held, running or kept */
  get size(): number {
    return this.entries.size;
  }

  has(key: string): boolean {
    return this.entries.has(key);
  }

  /** Move a kept load to another key (one value, one slot), unless that key is already held */
  rename(from: string, to: string): void {
    const entry = this.entries.get(from);
    if (!entry?.kept || this.entries.has(to)) return;
    this.entries.delete(from);
    this.entries.set(to, entry);
  }

  /** Drop kept loads (and stop unwanted running ones) whose key matches; all of them without a predicate */
  clear(matches: (key: string) => boolean = () => true): void {
    for (const [key, entry] of [...this.entries]) {
      if (!matches(key)) continue;
      this.entries.delete(key);
      if (!entry.settled) entry.controller.abort();
    }
  }

  load(key: string, start: (signal: AbortSignal) => Promise<T>, signal?: AbortSignal): Promise<T> {
    this.expire();
    let entry = this.entries.get(key);
    if (entry?.kept) {
      // Most recently used goes last, so the oldest is first out
      this.entries.delete(key);
      this.entries.set(key, entry);
      return Promise.resolve(entry.kept.value);
    }
    if (!entry) {
      const controller = new AbortController();
      const created: Entry<T> = {
        promise: Promise.resolve(undefined as unknown as T),
        controller,
        subscribers: 0,
        settled: false,
      };
      created.promise = start(controller.signal).then(
        value => {
          created.settled = true;
          if (this.entries.get(key) === created) {
            if (this.options.retain(value)) {
              created.kept = { value, at: this.now(), ttl: this.options.ttlMs(value) };
              this.trim();
            } else {
              this.entries.delete(key);
            }
          }
          return value;
        },
        error => {
          created.settled = true;
          if (this.entries.get(key) === created) this.entries.delete(key);
          throw error;
        }
      );
      this.entries.set(key, created);
      entry = created;
    }

    const shared = entry;
    shared.subscribers += 1;
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      shared.subscribers -= 1;
      if (shared.subscribers > 0 || shared.settled) return;
      if (this.entries.get(key) === shared) this.entries.delete(key);
      shared.controller.abort();
    };
    if (signal?.aborted) {
      release();
    } else if (signal) {
      signal.addEventListener('abort', release, { once: true });
      const done = () => signal.removeEventListener('abort', release);
      void shared.promise.then(done, done);
    }
    return shared.promise;
  }

  private expire(): void {
    const now = this.now();
    for (const [key, entry] of [...this.entries]) {
      if (entry.kept && now - entry.kept.at >= entry.kept.ttl) this.entries.delete(key);
    }
  }

  private trim(): void {
    const kept = [...this.entries].filter(([, entry]) => entry.kept);
    for (const [key] of kept.slice(0, Math.max(0, kept.length - this.options.maxSettled))) {
      this.entries.delete(key);
    }
  }
}
