/**
 * How many requests this server has open to THREDDS at once, across every viewer.
 *
 * Each map tile is a GetMap that THREDDS (ncWMS) renders from the source NetCDF, and the
 * hazard grids are large (1-arcsec, uncompressed), so a few dozen tiles at once can exhaust
 * its memory. Panning and zooming ask for a new set of tiles every time. Without a cap the
 * proxy passed every one straight through, so a handful of viewers moving the map could
 * bring THREDDS down. Requests past the cap wait their turn; a request whose viewer has gone
 * leaves the queue; when the queue itself is full the request is turned away at once.
 */

export class ThreddsBusyError extends Error {
  constructor() {
    super('THREDDS request queue is full');
    this.name = 'ThreddsBusyError';
  }
}

export interface ThreddsGate {
  /** Wait for a free slot; the returned function gives it back (call it exactly once). */
  acquire(signal?: AbortSignal): Promise<() => void>;
  readonly active: number;
  readonly waiting: number;
}

export function createThreddsGate(maxActive: number, maxWaiting: number): ThreddsGate {
  let active = 0;
  const queue: Array<{ grant: () => void }> = [];

  const releaseOne = () => {
    active -= 1;
    const next = queue.shift();
    if (next) next.grant();
  };

  const makeRelease = () => {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      releaseOne();
    };
  };

  return {
    get active() {
      return active;
    },
    get waiting() {
      return queue.length;
    },
    acquire(signal) {
      if (signal?.aborted) {
        return Promise.reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
      }
      if (active < maxActive) {
        active += 1;
        return Promise.resolve(makeRelease());
      }
      if (queue.length >= maxWaiting) {
        return Promise.reject(new ThreddsBusyError());
      }
      return new Promise((resolve, reject) => {
        const entry = {
          grant: () => {
            signal?.removeEventListener('abort', onAbort);
            active += 1;
            resolve(makeRelease());
          },
        };
        const onAbort = () => {
          const index = queue.indexOf(entry);
          if (index >= 0) queue.splice(index, 1);
          reject(signal?.reason ?? new DOMException('Aborted', 'AbortError'));
        };
        signal?.addEventListener('abort', onAbort, { once: true });
        queue.push(entry);
      });
    },
  };
}

function positiveInt(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

/** The one gate the proxy uses: THREDDS_MAX_CONCURRENT open, THREDDS_MAX_QUEUED waiting. */
export const threddsGate = createThreddsGate(
  positiveInt(process.env.THREDDS_MAX_CONCURRENT, 6),
  positiveInt(process.env.THREDDS_MAX_QUEUED, 48)
);
