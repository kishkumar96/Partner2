# Moving hazard layers off THREDDS (TC16)

THREDDS renders map tiles from large uncompressed NetCDF files on request, and struggles with many users at
once. Zarr stores in object storage are read by the browser directly, a chunk at a time, with no server
rendering. This note says what has moved, what has not, and how to finish.

## Where things stand (December 2026)

| Layers | Source | Status |
|---|---|---|
| Coastal flood depth, VU / TO / WS (return period × sea-level rise) | Zarr on Wasabi, `spc-zarr-file/flood_depth/flood_<cc>.zarr` | **Moved.** Built by `middleware/runners/build_flood_zarr.py`, read by `src/utils/floodDepthStore.ts` |
| Fluvial flood depth, Vanuatu | same store (`fluvial_flood`) | **Moved** |
| Cook Islands hazard catalogue (TC, swell, combined; probabilistic and events) | Zarr, via the API's `hazard_zarr` | **Moved** (`docs/HAZARD_CATALOG_ZARR.md`) |
| Past-event wind and inundation: TC Lola (VU, 3 layers), TC Gita (WS, 2), TC Harold (TO, 2), TC Meena (CK, 3) | NetCDF on THREDDS, WMS (`config/layers/*.json`) | **Not moved** |
| Hazard outputs of new post-disaster runs (QuickSurge surge, TCRM wind) | NetCDF (where they are published was not checked for this note) | **Not moved**: the pipelines still write NetCDF |

The ten past-event layers are the dashboard's only remaining THREDDS calls; the proxy caps them at a few at a
time (`src/utils/threddsGate.ts`).

## The switch

`THREDDS_ENABLED=false` (server) and `NEXT_PUBLIC_THREDDS_ENABLED=false` (browser, set at build) turn THREDDS
off: WMS layers are no longer listed and the proxy answers THREDDS paths with 410 without calling upstream.
Leave it on until the steps below are done; then switching it off is how "the app no longer calls THREDDS"
is made true and checked.

## Steps to finish

1. **Convert the ten event layers.** Each is one variable (`Depth`, which for the wind files holds wind
   speed) on a regular EPSG:4326 grid, the same shape `build_flood_zarr.py` already handles. Add an
   `event_hazard` product to it: area = event layer id, a single "event" in place of the return period,
   `slr = [0]`, plus the units and colour range now in each layer's `styleConfig`. Write to
   `spc-zarr-file/event_hazard/<cc>.zarr`, compare every chunk with the source as the builder already does,
   and keep the NetCDF on THREDDS (or the bucket) as the download.
2. **Read them in the dashboard**: give each layer in `config/layers` a `zarr` address and draw it with the
   flood-depth reader, adapted for a single scenario per area and for the wind colour scale (not yet tried).
3. **Pipelines write Zarr**: after QuickSurge and TCRM, run the same builder on their outputs and post a
   `hazard_information` row with `protocol: "zarr"`; the dashboard already lists those from the store.
4. **Switch THREDDS off** in staging, check every country's Post-disaster and Historical Events views, then
   production.
5. **Load test**: 50 simulated users panning and zooming the hazard layers for 10 minutes
   (`npm run perf:playwright` can drive it), no errors and no rise in tile time. With Zarr the load falls on
   the bucket, not on a server.

## Answers to the task's questions

- **Where are the Zarr files stored?** Already in the Wasabi bucket `spc-zarr-file` (ap-southeast-2), public
  read, CORS set for the dashboard.
- **Which map server reads them?** None: the browser reads the chunks it needs and draws them
  (`src/utils/zarrReader.ts`, `floodDepthStore.ts`).
- **Does anything else rely on THREDDS?** In this app's code, only the ten layers (and the pipelines'
  NetCDF output, if it is published there).
  The Sea Level Rise portal and other SPC tools use the same THREDDS server; that is for their teams.
- **The same for the Sea Level Rise portal?** Its coastal flood rasters are the files the flood stores were
  built from, so it could read the same stores.
