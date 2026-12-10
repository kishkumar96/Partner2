import { storeFor } from './hazardZarr';
import {
  FLOOD_TILE_PROTOCOL,
  FLOOD_TILE_SIZE,
  floodCatalogOf,
  floodScenarioOf,
  parseFloodTileUrl,
  shallowestShownM,
  tileDepths,
  tileRgba,
} from './floodDepthStore';

/**
 * The `p2flood://` tiles of the flood-depth stores, made in the browser. MapLibre asks for a tile as
 * for any raster source; this reads the depths under it from the store and hands back a PNG.
 */

type Encoder = (rgba: Uint8ClampedArray, size: number) => Promise<ArrayBuffer>;

/** A PNG of the pixels, drawn on a canvas: off the page where the browser has one, on a detached element otherwise. */
export const encodeTilePng: Encoder = async (rgba, size) => {
  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(size, size);
    const context = canvas.getContext('2d');
    if (!context) throw new Error('this browser cannot draw a canvas');
    context.putImageData(new ImageData(new Uint8ClampedArray(rgba), size, size), 0, 0);
    return (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer();
  }
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('this browser cannot draw a canvas');
  const pixels = context.createImageData(size, size);
  pixels.data.set(rgba);
  context.putImageData(pixels, 0, 0);
  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('the canvas could not make a PNG');
  return blob.arrayBuffer();
};

let emptyTile: Promise<ArrayBuffer> | null = null;

/** A fully transparent tile, made once: for a tile with no water under it. */
function transparentTile(encode: Encoder): Promise<ArrayBuffer> {
  if (!emptyTile) {
    emptyTile = encode(
      new Uint8ClampedArray(FLOOD_TILE_SIZE * FLOOD_TILE_SIZE * 4),
      FLOOD_TILE_SIZE
    );
    emptyTile.catch(() => {
      emptyTile = null;
    });
  }
  return emptyTile;
}

/** One tile as PNG bytes. Throws for an address that is not a flood tile, or a store that cannot be read. */
export async function renderFloodTile(
  url: string,
  signal?: AbortSignal,
  encode: Encoder = encodeTilePng
): Promise<ArrayBuffer> {
  const parsed = parseFloodTileUrl(url);
  if (!parsed) throw new Error(`not a flood tile address: ${url}`);
  const store = storeFor(parsed.ref.storeUrl);
  const catalog = await floodCatalogOf(store);
  const depths = await tileDepths(store, catalog, floodScenarioOf(parsed.ref), parsed.tile);
  if (signal?.aborted) throw new DOMException('the tile is no longer wanted', 'AbortError');
  const shallowest = shallowestShownM(parsed.ref.source) ?? 0;
  if (!depths || !depths.some(value => value > 0 && value >= shallowest)) {
    return transparentTile(encode);
  }
  return encode(tileRgba(depths, shallowest), FLOOD_TILE_SIZE);
}

type AddProtocol = (
  name: string,
  load: (
    request: { url: string },
    abortController: AbortController
  ) => Promise<{ data: ArrayBuffer }>
) => void;

let registered = false;

/** Lets MapLibre load `p2flood://` tiles; safe to call more than once. */
export function registerFloodTileProtocol(addProtocol: AddProtocol): void {
  if (registered) return;
  addProtocol(FLOOD_TILE_PROTOCOL, async (request, abortController) => ({
    data: await renderFloodTile(request.url, abortController.signal),
  }));
  registered = true;
}

/** For tests */
export function resetFloodTileProtocol(): void {
  registered = false;
  emptyTile = null;
}
