# Flood-depth Zarr stores (Vanuatu, Samoa, Tonga)

The coastal flood scenarios of Vanuatu, Samoa and Tonga, and Vanuatu's river and rain flooding, are
on THREDDS as one uncompressed NetCDF per scenario: 2,073 files, about 2.5 TB. This page covers
turning them into one Zarr store per country that the dashboard reads straight from Wasabi, as it
already does for the Cook Islands catalogue ([`HAZARD_CATALOG_ZARR.md`](HAZARD_CATALOG_ZARR.md)).

```
THREDDS NetCDF ──build_flood_zarr.py──▶ flood_<cc>.zarr ──publish_flood_zarr.py──▶ Wasabi
                                                                                    ▲
API hazard_information: one row per country, protocol zarr, url = the store ────────┘
Dashboard: scenario list from the store's metadata; tiles drawn in the browser
```

## What is on THREDDS

| Product | Areas | Scenarios per area | Files | Size |
|---|---|---|---|---|
| `coastal_flood` VU | Malampa, Penama, Sanma, Shefa, Tafea, Torba | 7 return periods (5, 10, 25, 50, 100, 250, MHWS) x 21 sea-level rises (0-2.0 m) | 882 | ~2.0 TB |
| `coastal_flood` TO | 'Eua, Ha'apai, Niuafo'ou, Niuatoputapu, Tongatapu, Vava'u | same | 882 | ~0.39 TB |
| `coastal_flood` WS | Upolu, Savai'i | same | 294 | ~0.15 TB |
| `fluvial_flood` VU | Efate, Santo (2-200 yr), Tanna (10-100 yr, 12-hour) | return period | 15 | 2 GB |

Malekula's river flooding exists only as GeoTIFF and is left out, as the THREDDS import leaves it out.
Each file is `Depth[time=1][lat][lon]`, float32 metres, -9999 for no data, on a regular EPSG:4326
grid of about 5 m (0.0000472 degrees). Grids are large: Tafea is 36,665 x 28,053 cells (1.03 billion,
4.1 GB a scenario), Upolu 8,027 x 16,385.

**The shared API has none of these as rows.** It holds 12 hazard rows (storm layers and the Cook
Islands pointer); the per-scenario THREDDS rows exist only in this repo's middleware. Live, the
Scenarios view of Vanuatu, Samoa and Tonga has no coastal flood scenarios. One pointer row per
country makes all of them available.

## The store (schema `partner2-flood-depth/1`)

Zarr v2, every array zstd-compressed with no filters: the reader in `src/utils/zarrReader.ts` reads
exactly that. Per area, `<product>/<area>/`:

| Array | Shape | Meaning |
|---|---|---|
| `lat`, `lon` | cells | level-0 cell centres |
| `slr` | 21 (1 for fluvial) | metres |
| `return_period` | 7 | labels: `"5"` ... `"250"`, `"MHWS"` (mean high water springs, no storm) |
| `depth_0` | [rp, slr, y, x] | the source values unchanged; NaN = no data; row 0 is the northern edge; chunks 1 x 1 x 512 x 512 |
| `depth_1` ... `depth_n` | | each level half the resolution of the one before, each cell the **deepest** of the 2 x 2 it covers, down to one chunk |
| `present_<k>` | [rp, slr, chunk rows, chunk cols] | 1 where `depth_<k>` has a chunk |
| `wet_cells`, `max_depth` | [rp, slr] | cells deeper than 0 m, and the deepest |
| `complete` | [rp, slr] | 1 once the scenario was written and read back |

Group attributes: `title`, `epsg` (4326), `model_transformation` (lon = a*col + tx, lat = e*row + ty
at cell centres), `levels` (array names, factors, shapes and transformations), `source_prefix` (the
THREDDS folder the area came from) and `complete` (the same table as the array, so the browser learns
every scenario from the one `.zmetadata` request). The root says `schema`, `country` and `products`.

Why these choices:
- **Chunks that hold no water are not written**, and `present_<k>` says which exist. Most of a grid
  is ocean. A missing object on Wasabi answers 404 without CORS headers, which a browser cannot tell
  from a network failure (TD-020), so the reader never asks for one.
- **Deepest, not mean, when coarsening.** At island scale a flooded strip a few cells wide is narrower
  than a screen pixel; a mean would fade it away. Zoomed in, and for every click, the full-resolution
  `depth_0` is read, so no figure comes from a coarse level.
- **No reprojection.** The grids stay on their own EPSG:4326 cells; nothing is resampled.

## Building

Run near the data if possible: from a home connection THREDDS gives about 5-8 MB/s in total, so
2.5 TB takes days; converting is quick (a 24-million-cell 'Eua scenario takes 4.5 s and 230 MB of
memory). With the files on disk use `--source-root`.

```bash
pip install -r middleware/runners/requirements-hazard.txt
python middleware/runners/build_flood_zarr.py --country TO --out /data/flood_to.zarr --list    # inventory only
python middleware/runners/build_flood_zarr.py --country TO --out /data/flood_to.zarr --workers 8
python middleware/runners/build_flood_zarr.py --country VU --out /data/flood_vu.zarr --source-root /mnt/thredds/POP/Partner2
```

Run it again after a failure or an interruption: finished scenarios are skipped. A scenario is marked
complete only after its grid matched the area's grid exactly, no depth was negative, and sampled
chunks (with water and without) were read back from the store and compared value for value with the
source. A file that fails stays incomplete and is reported; the others go on.

## Publishing

```bash
set -a; . ./wasabi.env; set +a          # never print it
python middleware/runners/publish_flood_zarr.py /data/flood_to.zarr s3://spc-zarr-file/flood_depth/flood_to.zarr --dry-run
python middleware/runners/publish_flood_zarr.py /data/flood_to.zarr s3://spc-zarr-file/flood_depth/flood_to.zarr
```

It refuses a store with unfinished scenarios (unless `--allow-incomplete`) or a stale `complete`
table, skips objects already there with the same size and MD5, sends chunks before metadata and the
root `.zmetadata` last, then lists the bucket and compares every name, size and MD5. `--prune` deletes
objects the store no longer has. **The bucket is public**: everything in `spc-zarr-file` can be read
by anyone with the address.

Then one row per country on the API (protocol `zarr`, `url` the store's https address, `country` the
country's id: VU 2, TO 4, WS 5), as for the Cook Islands row (id 10).

## In the dashboard

- `loadZarrHazardLayers` (`hazardZarrCatalog.ts`) tells a flood store from the Cook Islands catalogue
  by the root's `schema`, and `buildFloodStoreLayers` makes one layer per scenario. A layer covers
  every area that holds the scenario and carries the same `hazardScenario` as the THREDDS rows
  (`coastal_flood` / `fluvial_flood`, SLR, return period, or event `MHWS`), so the existing selector,
  URL (`hazProduct=coastal_flood&hazSlr=1&hazRp=100`, or `hazEvent=MHWS`) and exports work unchanged.
- **Tiles made in the browser** (`floodDepthStore.ts`, `floodTileProtocol.ts`). The layer is a
  MapLibre raster source with `p2flood://` tiles, limited to the areas' bounds. For each tile the
  handler picks the coarsest level that still has a cell per screen pixel, reads only the chunks
  under the tile that `present_<k>` lists (64 decoded chunks are kept), colours depths deeper than
  0 m with the ramp the legend uses (`depthRgb`), and returns a PNG. A 0 m cell is modelled and dry:
  it is not painted, and a click says so.
- **Clicks and "Zoom to flooding"** read the full-resolution cell, or a coarse level (up to 2048
  cells a side) ranked in ~1 km blocks across areas.
- **THREDDS rows give way only where the store covers them** (`mergeHazardLayers`): a row is dropped
  when the store has its scenario **and** its path lies under one of the layer's `source_prefix`
  folders. A store holding three of Tonga's six areas leaves the other three on THREDDS.
- `NEXT_PUBLIC_HAZARD_ZARR_DIRECT=false` turns all of this off, as for the Cook Islands store.

## Checked

- Python: `python -m unittest runners.tests_build_flood_zarr runners.tests_publish_flood_zarr`
  (grid maths, the pyramid against numpy, the store against its source, resuming, refusing a moved
  grid or negative depths, upload order, re-runs, pruning, refusing an unfinished store).
- Jest: `floodDepthStore.test.ts`, `floodTileProtocol.test.ts`, against a store made by the real build
  script (`fixtures/make_flood_store_mini.py`), including that no absent chunk is ever requested.
- Browser: `next dev` with the shared API's hazard rows plus one local `zarr` row; see WORKING.md.
