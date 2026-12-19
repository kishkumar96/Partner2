/**
 * Chunks of the hazard catalogue that are known to hold no data, so were never uploaded (TD-020).
 *
 * The bucket answers a missing object with a 404 that carries no CORS headers, so a browser sees a
 * failed request and cannot tell "never written" from a network or configuration fault. This list is
 * what tells them apart. It is not a guess from the bucket's listing: in the source store
 * (data/hazard_catalog.zarr, the one publish_hazard_catalog uploads from) these four tiles hold no
 * finite value, for every return period and sea-level rise, in all three probabilistic products.
 * Checked 2026-12-04.
 *
 * An entry applies only while the array keeps the shape and chunking it was checked with. If the
 * catalogue is regenerated, check the source again; a stale entry must not hide real data loss.
 */

const STORE = 'https://s3.ap-southeast-2.wasabisys.com/spc-zarr-file/hazard_catalog.zarr';

const PROBABILISTIC = {
  shape: [6, 4, 1992, 2468],
  chunks: [2, 1, 498, 617],
  /** (chunk row, chunk column) */
  emptyTiles: ['0.0', '1.2', '2.1', '2.2'],
};

const DECLARED: Record<string, typeof PROBABILISTIC> = {
  'probabilistic/combined/depth': PROBABILISTIC,
  'probabilistic/swell/depth': PROBABILISTIC,
  'probabilistic/tc/depth': PROBABILISTIC,
};

const same = (a: number[], b: number[]) => a.length === b.length && a.every((v, i) => v === b[i]);

/** True for a store whose depth chunks have all been accounted for: any other gap is data loss. */
export function isAccountedStore(baseUrl: string): boolean {
  return baseUrl.replace(/\/+$/, '') === STORE;
}

export function isDeclaredEmptyChunk(
  baseUrl: string,
  path: string,
  index: number[],
  meta: { shape: number[]; chunks: number[] }
): boolean {
  const entry = DECLARED[path];
  return (
    !!entry &&
    isAccountedStore(baseUrl) &&
    same(meta.shape, entry.shape) &&
    same(meta.chunks, entry.chunks) &&
    entry.emptyTiles.includes(index.slice(-2).join('.'))
  );
}
