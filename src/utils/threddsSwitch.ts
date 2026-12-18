/**
 * Whether the dashboard may call THREDDS at all (TC16). Hazard layers are moving from NetCDF served by
 * THREDDS (WMS) to Zarr stores in object storage; once every layer has a Zarr copy, THREDDS_ENABLED=false (and
 * NEXT_PUBLIC_THREDDS_ENABLED=false for the browser) turns the last calls off: WMS layers are not listed, and
 * the proxy refuses THREDDS paths without asking upstream. On by default.
 */
export function threddsEnabled(): boolean {
  const flag = process.env.NEXT_PUBLIC_THREDDS_ENABLED ?? process.env.THREDDS_ENABLED;
  return flag !== 'false';
}

/** A layer drawn by THREDDS (WMS), as opposed to tiles or a Zarr store */
export function isThreddsLayer(layer: {
  tileUrlTemplate?: string;
  zarrScenario?: unknown;
}): boolean {
  return !layer.tileUrlTemplate && !layer.zarrScenario;
}
