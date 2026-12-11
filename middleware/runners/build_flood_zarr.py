#!/usr/bin/env python3
"""Builds a country's flood-depth Zarr store from the per-scenario NetCDF files on THREDDS.

    python build_flood_zarr.py --country TO --out /data/flood_to.zarr
    python build_flood_zarr.py --country TO --out /data/flood_to.zarr --area eua --area niuafoou --workers 6
    python build_flood_zarr.py --country VU --product fluvial_flood --out /data/flood_vu.zarr
    python build_flood_zarr.py --country TO --out ... --source-root /mnt/thredds/POP/Partner2   # files on disk

Standalone: needs numpy, zarr 3.1, numcodecs and netCDF4 (runners/requirements-hazard.txt), not Django.
Run it again after a failure or an interruption: finished scenarios are skipped, unfinished ones are
written again from the start. ``--force`` rewrites everything selected.

What it reads
-------------
THREDDS holds one uncompressed NetCDF per scenario (about 2.5 TB for the three countries):

  coastal_flood  SLR/<CC>/.../<area>/FloodDepth_<area>_<5|10|25|50|100|250|MHWS>_<slr>.nc
                 return period x sea-level rise 0-2.0 m, for VU, TO and WS
  fluvial_flood  case_study2/hazard/vu_hazard/Fluvial/Pluvial-Fluvial_<area>[_12hr]_ARI<n>_hmax.nc
                 return period only, Vanuatu only (Malekula has GeoTIFFs only and is left out,
                 as the THREDDS import leaves it out)

Each file is ``Depth[time=1][lat][lon]``, float32 metres, -9999 for no data, on a regular EPSG:4326 grid.

What it writes (schema ``partner2-flood-depth/1``, Zarr v2, every array zstd, no filters)
------------------------------------------------------------------------------------------
  /.zattrs                     schema, country, the products and areas the store holds
  /<product>/<area>/.zattrs    title, epsg 4326, model_transformation (level 0, cell centres), levels
    lat, lon                   float64 cell-centre coordinates of level 0
    slr                        float64 metres                       ([0.0] for fluvial_flood)
    return_period              <U8 labels: "5", "10", ... and "MHWS" (mean high water springs, no storm)
    depth_<k>                  float32 [return_period, slr, y, x], chunks (1, 1, 512, 512), NaN = no data,
                               row 0 = the northern edge. depth_0 holds the source values unchanged;
                               depth_<k> is 2^k times coarser, each cell the deepest of the cells it covers
                               (so a narrow flooded strip stays visible when zoomed out)
    present_<k>                uint8 [return_period, slr, chunk rows, chunk cols]: 1 where depth_<k> has a
                               chunk. Chunks holding no data are not written at all; a reader asks this
                               index instead of requesting them (a missing object answers 404 without CORS
                               headers, which a browser cannot tell from a network failure)
    wet_cells, max_depth       int64 / float32 [return_period, slr]: cells deeper than 0 m, and the deepest
    negative_cells             int64 [return_period, slr]: negative depths stored as no data (only with
                               --negative-as-nodata; otherwise a file with any is refused)
    complete                   uint8 [return_period, slr]: 1 once that scenario was written and read back;
                               a reader offers only complete scenarios

Every scenario is checked before it is marked complete: the grid must equal the area's grid exactly,
and sampled chunks (with data and without) are read back from the store and compared value for value
with the source.
"""

from __future__ import annotations

import argparse
import concurrent.futures as cf
import datetime as dt
import json
import math
import os
import random
import re
import shutil
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
import zlib
from dataclasses import dataclass, field

import numcodecs
import numpy as np
import zarr

SCHEMA = "partner2-flood-depth/1"
CHUNK = 512
ZSTD_LEVEL = 5
THREDDS = "https://gemthreddshpc.spc.int/thredds"
PARTNER2_ROOT = "POP/Partner2"
REQUEST_TIMEOUT_S = 60
NS = {"c": "http://www.unidata.ucar.edu/namespaces/thredds/InvCatalog/v1.0"}

# The same folders the THREDDS imports read (hazard_information/management/commands/import_*.py)
COASTAL_AREAS = {
    "WS": ["SLR/WS/upolu", "SLR/WS/savai'i"],
    "VU": [f"SLR/VU/Coastal/{p}_province" for p in ("malampa", "penama", "sanma", "shefa", "tafea", "torba")],
    "TO": [
        f"SLR/TO/Coastal/{a}"
        for a in ("eua", "haapai_group", "niuafoou", "niuatoputapu_tafahi_islands", "tongatapu", "vavau_group")
    ],
}
FLUVIAL_FOLDER = {"VU": "case_study2/hazard/vu_hazard/Fluvial"}

COASTAL_RE = re.compile(r"^FloodDepth_(?P<area>.+?)_(?P<rp>\d+|MHWS)_(?P<slr>\d+(?:\.\d+)?)\.nc$")
FLUVIAL_RE = re.compile(r"^Pluvial-Fluvial_(?P<area>[A-Za-z]+)(?:_12hr)?_ARI(?P<rp>\d+)_hmax\.nc$")


class BuildError(Exception):
    pass


# ---------------------------------------------------------------------------------------------- inventory


@dataclass
class Scenario:
    rp: str  # "100", or "MHWS"
    slr: float
    path: str  # relative to the Partner2 root, e.g. SLR/TO/Coastal/eua/FloodDepth_eua_100_0.5.nc


@dataclass
class Area:
    product: str
    key: str  # group name: lower case, letters, digits and _ only
    title: str
    # every source file of the area starts with this path (relative to the Partner2 root); the dashboard
    # uses it to tell which THREDDS rows the store replaces
    source_prefix: str = ""
    scenarios: list[Scenario] = field(default_factory=list)

    @property
    def group(self) -> str:
        return f"{self.product}/{self.key}"

    def return_periods(self) -> list[str]:
        labels = {s.rp for s in self.scenarios}
        numeric = sorted((label for label in labels if label.isdigit()), key=int)
        return numeric + sorted(label for label in labels if not label.isdigit())

    def slrs(self) -> list[float]:
        return sorted({s.slr for s in self.scenarios})


def group_key(name: str) -> str:
    key = re.sub(r"[^a-z0-9]+", "_", name.lower().replace("'", "")).strip("_")
    if not key:
        raise BuildError(f"cannot make a group name from {name!r}")
    return key


def area_title(name: str) -> str:
    words = re.sub(r"_(province|group|islands?)$", "", name).replace("_", " ")
    return " ".join(w[:1].upper() + w[1:] for w in words.split())


def http_get(url: str) -> bytes:
    request = urllib.request.Request(url, headers={"User-Agent": "partner2-build-flood-zarr"})
    for attempt in range(1, 6):
        try:
            with urllib.request.urlopen(request, timeout=REQUEST_TIMEOUT_S) as response:
                return response.read()
        except urllib.error.HTTPError:
            raise
        except (urllib.error.URLError, OSError, TimeoutError):
            if attempt == 5:
                raise
            time.sleep(2 * attempt)
    raise AssertionError("unreachable")


def list_folder(folder: str, source_root: str | None) -> list[str]:
    """File names in one folder: from disk, or from the THREDDS catalogue."""
    if source_root:
        return sorted(os.listdir(os.path.join(source_root, folder)))
    url = f"{THREDDS}/catalog/{PARTNER2_ROOT}/{urllib.parse.quote(folder)}/catalog.xml"
    root = ET.fromstring(http_get(url))
    return sorted({d.get("name", "") for d in root.iter(f"{{{NS['c']}}}dataset") if d.get("urlPath")})


def inventory(country: str, products: list[str], source_root: str | None, only: set[str] | None) -> list[Area]:
    areas: list[Area] = []
    if "coastal_flood" in products:
        for folder in COASTAL_AREAS.get(country, []):
            name = folder.rsplit("/", 1)[-1]
            area = Area("coastal_flood", group_key(name), area_title(name), f"{folder}/")
            areas.append(area)
            if only and area.key not in only:
                continue  # not asked for: its folder is not listed
            for filename in list_folder(folder, source_root):
                match = COASTAL_RE.match(filename)
                if match:
                    area.scenarios.append(Scenario(match["rp"], float(match["slr"]), f"{folder}/{filename}"))
    if "fluvial_flood" in products and country in FLUVIAL_FOLDER:
        folder = FLUVIAL_FOLDER[country]
        by_area: dict[str, Area] = {}
        for filename in list_folder(folder, source_root):
            match = FLUVIAL_RE.match(filename)
            if match:
                key = group_key(match["area"])
                area = by_area.setdefault(key, Area("fluvial_flood", key, match["area"], f"{folder}/Pluvial-Fluvial_{match['area']}_"))
                area.scenarios.append(Scenario(match["rp"], 0.0, f"{folder}/{filename}"))
        areas.extend(by_area[k] for k in sorted(by_area))
    if only:
        unknown = only - {a.key for a in areas}
        if unknown:
            raise BuildError(f"no such area for {country}: {', '.join(sorted(unknown))}")
        areas = [a for a in areas if a.key in only]
    for area in areas:
        if not area.scenarios:
            raise BuildError(f"{area.group}: no scenario files found")
        seen = {(s.rp, s.slr) for s in area.scenarios}
        if len(seen) != len(area.scenarios):
            raise BuildError(f"{area.group}: two files describe the same scenario")
    return areas


# ---------------------------------------------------------------------------------------------- sources


class Raster:
    """One scenario file: its grid, and its depths read a band of rows at a time."""

    def __init__(self, path: str):
        import netCDF4  # only the build needs it

        self._ds = netCDF4.Dataset(path)
        self._ds.set_auto_mask(False)
        var = self._ds.variables["Depth"]
        if var.dimensions != ("time", "lat", "lon") or var.shape[0] != 1:
            raise BuildError(f"{path}: Depth is {var.dimensions} {var.shape}, expected (time=1, lat, lon)")
        self._var = var
        self.lat = np.asarray(self._ds.variables["lat"][:], dtype=np.float64)
        self.lon = np.asarray(self._ds.variables["lon"][:], dtype=np.float64)
        self.shape = (int(var.shape[1]), int(var.shape[2]))
        self.nodata = {
            float(v) for v in (getattr(var, "_FillValue", None), getattr(var, "missing_value", None)) if v is not None
        }

    def rows(self, start: int, stop: int) -> np.ndarray:
        band = np.asarray(self._var[0, start:stop, :], dtype=np.float32)
        for value in self.nodata:
            band[band == value] = np.nan
        return band

    def close(self) -> None:
        self._ds.close()


def fetch(relative: str, source_root: str | None, scratch: str) -> tuple[str, bool]:
    """A local path to the file, and whether it is a downloaded copy to delete afterwards.

    A dropped connection resumes where it stopped (HTTP Range), so a 4 GB Vanuatu file is not fetched
    from the start each time THREDDS closes a connection. It gives up after five failures in a row
    without progress.
    """
    if source_root:
        return os.path.join(source_root, relative), False
    url = f"{THREDDS}/fileServer/{PARTNER2_ROOT}/{urllib.parse.quote(relative)}"
    fd, target = tempfile.mkstemp(suffix=".nc", dir=scratch)
    os.close(fd)
    total: int | None = None
    stalls = 0
    try:
        while True:
            have = os.path.getsize(target)
            if total is not None and have == total:
                return target, True
            headers = {"User-Agent": "partner2-build-flood-zarr"}
            if have:
                headers["Range"] = f"bytes={have}-"
            try:
                with urllib.request.urlopen(urllib.request.Request(url, headers=headers),
                                            timeout=REQUEST_TIMEOUT_S) as response:
                    if have and response.status != 206:
                        have = 0  # the server sent the whole file again: start over
                    length = int(response.headers.get("Content-Length") or -1)
                    content_range = response.headers.get("Content-Range") or ""
                    if content_range.rpartition("/")[2].isdigit():
                        total = int(content_range.rpartition("/")[2])
                    elif length >= 0:
                        total = have + length
                    with open(target, "r+b" if have else "wb") as out:
                        out.seek(have)
                        out.truncate()
                        shutil.copyfileobj(response, out, length=8 << 20)
                if total is None or os.path.getsize(target) == total:
                    return target, True
                raise OSError(f"short download: {os.path.getsize(target)} of {total} bytes")
            except urllib.error.HTTPError:
                raise
            except (urllib.error.URLError, OSError, TimeoutError, ConnectionError):
                stalls = 0 if os.path.getsize(target) > have else stalls + 1
                if stalls >= 5:
                    raise
                time.sleep(3 * max(stalls, 1))
    except BaseException:
        os.unlink(target)
        raise


# ---------------------------------------------------------------------------------------------- grid


def regular_step(values: np.ndarray, what: str) -> float:
    if values.size < 2:
        raise BuildError(f"{what} has fewer than two cells")
    steps = np.diff(values)
    step = float((values[-1] - values[0]) / (values.size - 1))
    if not np.allclose(steps, step, rtol=1e-6, atol=0):
        raise BuildError(f"{what} is not evenly spaced")
    return step


def georeference(lat: np.ndarray, lon: np.ndarray) -> list[float]:
    """GeoTIFF-style model transformation at cell centres: lon = a*col + tx, lat = e*row + ty."""
    a = regular_step(lon, "longitude")
    e = regular_step(lat, "latitude")
    if a <= 0:
        raise BuildError("longitudes must increase eastward")
    if not (-180 <= lon[0] and lon[-1] <= 180):
        raise BuildError("longitudes must lie within -180..180 (an area across the antimeridian is not handled)")
    return [a, 0.0, 0.0, float(lon[0]), 0.0, e, 0.0, float(lat[0]), 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0]


def level_shapes(shape: tuple[int, int]) -> list[tuple[int, int]]:
    """Level 0, then halved (rounding up) until the whole raster fits in one chunk."""
    shapes = [shape]
    while max(shapes[-1]) > CHUNK:
        h, w = shapes[-1]
        shapes.append(((h + 1) // 2, (w + 1) // 2))
    return shapes


def level_transform(transform: list[float], factor: int) -> list[float]:
    """The model transformation of a level whose cells are ``factor`` times larger."""
    t = list(transform)
    a, e = t[0], t[5]
    t[3] = t[3] - a / 2 + a * factor / 2
    t[7] = t[7] - e / 2 + e * factor / 2
    t[0], t[5] = a * factor, e * factor
    return t


def downsample_max(band: np.ndarray) -> np.ndarray:
    """Each 2x2 block to its deepest value, ignoring NaN; an all-NaN block stays NaN. Odd edges are padded."""
    h, w = band.shape
    if h % 2 or w % 2:
        padded = np.full((h + h % 2, w + w % 2), np.nan, dtype=band.dtype)
        padded[:h, :w] = band
        band = padded
    return np.fmax(np.fmax(band[0::2, 0::2], band[0::2, 1::2]), np.fmax(band[1::2, 0::2], band[1::2, 1::2]))


# ---------------------------------------------------------------------------------------------- store layout


def compressor():
    return numcodecs.Zstd(level=ZSTD_LEVEL)


def small_array(group, name, data, dims, chunks=None):
    arr = group.create_array(
        name, shape=data.shape, chunks=chunks or data.shape, dtype=data.dtype, fill_value=None,
        compressors=compressor(), filters=None, attributes={"_ARRAY_DIMENSIONS": dims},
        config={"write_empty_chunks": True}, overwrite=True,
    )
    arr[...] = data
    return arr


def describe_area(area: Area) -> dict:
    """The area's descriptive attributes, which may be refreshed without touching its data."""
    return {
        "title": area.title, "product": area.product, "epsg": 4326, "units": "m",
        "downsample": "max of each 2x2 block, NaN ignored", "row_order": "north to south",
        "source": f"{THREDDS}/catalog/{PARTNER2_ROOT}", "source_prefix": f"{PARTNER2_ROOT}/{area.source_prefix}",
    }


def prepare_area(root, area: Area, first: "Raster | None", force: bool) -> None:
    """Creates the area's group and arrays from its first file, or checks an existing group against the inventory.

    An existing group needs no file: every scenario is checked against the stored grid when it is written.
    """
    rps, slrs = area.return_periods(), area.slrs()
    existing = root.get(area.group)
    if existing is not None and not force:
        if list(existing["return_period"][:]) != rps or [float(v) for v in existing["slr"][:]] != slrs:
            raise BuildError(f"{area.group} exists with other scenarios; rebuild it with --force")
        existing.attrs.update(describe_area(area))
        if "negative_cells" not in existing:  # stores made before it was counted
            small_array(existing, "negative_cells", np.zeros((len(rps), len(slrs)), np.int64),
                        ["return_period", "slr"], (1, 1))
        return
    if first is None:
        raise BuildError(f"{area.group}: a new group needs its first file")
    transform = georeference(first.lat, first.lon)
    shapes = level_shapes(first.shape)
    levels = [
        {"array": f"depth_{k}", "presence": f"present_{k}", "factor": 2**k, "shape": list(s),
         "model_transformation": level_transform(transform, 2**k)}
        for k, s in enumerate(shapes)
    ]
    attrs = {**describe_area(area), "model_transformation": transform, "levels": levels}
    group = root.require_group(area.product).create_group(area.key, overwrite=True)
    group.attrs.update(attrs)
    small_array(group, "lat", first.lat, ["lat"])
    small_array(group, "lon", first.lon, ["lon"])
    small_array(group, "slr", np.asarray(slrs, dtype=np.float64), ["slr"])
    small_array(group, "return_period", np.asarray(rps, dtype="<U8"), ["return_period"])
    n_rp, n_slr = len(rps), len(slrs)
    per_plane = (1, 1)
    small_array(group, "complete", np.zeros((n_rp, n_slr), np.uint8), ["return_period", "slr"], per_plane)
    small_array(group, "wet_cells", np.zeros((n_rp, n_slr), np.int64), ["return_period", "slr"], per_plane)
    small_array(group, "max_depth", np.full((n_rp, n_slr), np.nan, np.float32), ["return_period", "slr"], per_plane)
    small_array(group, "negative_cells", np.zeros((n_rp, n_slr), np.int64), ["return_period", "slr"], per_plane)
    for k, (h, w) in enumerate(shapes):
        y, x = ("lat", "lon") if k == 0 else (f"y_{k}", f"x_{k}")
        group.create_array(
            f"depth_{k}", shape=(n_rp, n_slr, h, w), chunks=(1, 1, CHUNK, CHUNK), dtype="float32",
            fill_value=np.nan, compressors=compressor(), filters=None,
            attributes={"_ARRAY_DIMENSIONS": ["return_period", "slr", y, x], "units": "m",
                        "long_name": "flood depth", "factor": 2**k},
            config={"write_empty_chunks": False},
        )
        ch, cw = math.ceil(h / CHUNK), math.ceil(w / CHUNK)
        group.create_array(
            f"present_{k}", shape=(n_rp, n_slr, ch, cw), chunks=(1, 1, ch, cw), dtype="uint8", fill_value=None,
            compressors=compressor(), filters=None,
            attributes={"_ARRAY_DIMENSIONS": ["return_period", "slr", f"chunk_row_{k}", f"chunk_col_{k}"]},
            config={"write_empty_chunks": True},
        )


# ---------------------------------------------------------------------------------------------- one scenario


class Pyramid:
    """Receives level-0 rows in order and writes every level, a full chunk row at a time."""

    def __init__(self, group, i_rp: int, i_slr: int, shapes: list[tuple[int, int]]):
        self.group, self.at, self.shapes = group, (i_rp, i_slr), shapes
        self.buffers: list[list[np.ndarray]] = [[] for _ in shapes]
        self.written = [0] * len(shapes)
        self.present = [np.zeros((math.ceil(h / CHUNK), math.ceil(w / CHUNK)), np.uint8) for h, w in shapes]

    def push(self, level: int, rows: np.ndarray) -> None:
        self.buffers[level].append(rows)
        held = sum(b.shape[0] for b in self.buffers[level])
        remaining = self.shapes[level][0] - self.written[level]
        while held >= CHUNK or (held and held >= remaining):
            stacked = np.concatenate(self.buffers[level]) if len(self.buffers[level]) > 1 else self.buffers[level][0]
            take = min(CHUNK, remaining)
            self._write(level, stacked[:take])
            rest = stacked[take:]
            self.buffers[level] = [rest] if rest.shape[0] else []
            held, remaining = rest.shape[0], self.shapes[level][0] - self.written[level]

    def _write(self, level: int, rows: np.ndarray) -> None:
        start = self.written[level]
        chunk_row = start // CHUNK
        for col in range(self.present[level].shape[1]):
            if np.isfinite(rows[:, col * CHUNK:(col + 1) * CHUNK]).any():
                self.present[level][chunk_row, col] = 1
        self.group[f"depth_{level}"][self.at[0], self.at[1], start:start + rows.shape[0], :] = rows
        self.written[level] += rows.shape[0]
        if level + 1 < len(self.shapes):
            self.push(level + 1, downsample_max(rows))

    def finish(self) -> None:
        for level, (h, _) in enumerate(self.shapes):
            if self.written[level] != h:
                raise BuildError(f"level {level}: wrote {self.written[level]} of {h} rows")
            self.group[f"present_{level}"][self.at[0], self.at[1]] = self.present[level]


def verify_plane(group, raster: Raster, i_rp: int, i_slr: int, present: np.ndarray, samples: int, seed: int,
                 clean=lambda band: band) -> int:
    """Reads chunks back from the store and compares them, value for value, with the source."""
    rng = random.Random(seed)
    filled = [tuple(c) for c in np.argwhere(present == 1)]
    empty = [tuple(c) for c in np.argwhere(present == 0)]
    picks = rng.sample(filled, min(samples, len(filled))) + rng.sample(empty, min(2, len(empty)))
    h, w = raster.shape
    for row, col in picks:
        r0, c0 = row * CHUNK, col * CHUNK
        source = clean(raster.rows(r0, min(r0 + CHUNK, h)))[:, c0:min(c0 + CHUNK, w)]
        stored = group["depth_0"][i_rp, i_slr, r0:r0 + source.shape[0], c0:c0 + source.shape[1]]
        if not np.array_equal(source, stored, equal_nan=True):
            raise BuildError(f"{group.path} [{i_rp},{i_slr}] chunk {row}.{col} differs from the source after writing")
    return len(picks)


def negatives_to_nodata(band: np.ndarray) -> np.ndarray:
    band = band.copy()
    band[band < 0] = np.nan
    return band


def build_plane(store_path: str, area_group: str, scenario: Scenario, source_root: str | None, scratch: str,
                samples: int, negative_as_nodata: bool = False) -> dict:
    """Writes one scenario. A negative depth is refused, unless ``negative_as_nodata``: then it is stored
    as no data and counted in ``negative_cells`` (seen on Tanna's river flooding: values such as -9998.6
    and -5500 at the edge of the data, the -9999 no-data value blended in when the GeoTIFFs were converted)."""
    root = zarr.open_group(store_path, mode="r+", zarr_format=2, use_consolidated=False)
    group = root[area_group]
    rps = list(group["return_period"][:])
    slrs = [float(v) for v in group["slr"][:]]
    i_rp, i_slr = rps.index(scenario.rp), slrs.index(scenario.slr)
    shapes = [tuple(level["shape"]) for level in group.attrs["levels"]]
    started = time.time()
    path, downloaded = fetch(scenario.path, source_root, scratch)
    try:
        raster = Raster(path)
        try:
            if raster.shape != shapes[0]:
                raise BuildError(f"{scenario.path}: grid {raster.shape}, the area's grid is {shapes[0]}")
            if not (np.array_equal(raster.lat, group["lat"][:]) and np.array_equal(raster.lon, group["lon"][:])):
                raise BuildError(f"{scenario.path}: coordinates differ from the area's grid")
            pyramid = Pyramid(group, i_rp, i_slr, shapes)
            wet, deepest, negative = 0, -np.inf, 0
            for start in range(0, shapes[0][0], CHUNK):
                band = raster.rows(start, min(start + CHUNK, shapes[0][0]))
                finite = band[np.isfinite(band)]
                wet += int((finite > 0).sum())
                below = int((finite < 0).sum())
                if below and not negative_as_nodata:
                    raise BuildError(f"{scenario.path}: cells with a negative depth (pass --negative-as-nodata "
                                     "if they are known no-data artefacts)")
                negative += below
                if finite.size:
                    deepest = max(deepest, float(finite.max()))
                pyramid.push(0, negatives_to_nodata(band) if below else band)
            pyramid.finish()
            clean = negatives_to_nodata if negative_as_nodata else (lambda band: band)
            checked = verify_plane(group, raster, i_rp, i_slr, pyramid.present[0], samples,
                                   zlib.crc32(scenario.path.encode()), clean)
        finally:
            raster.close()
    finally:
        if downloaded:
            os.unlink(path)
    group["wet_cells"][i_rp, i_slr] = wet
    group["negative_cells"][i_rp, i_slr] = negative
    group["max_depth"][i_rp, i_slr] = deepest if np.isfinite(deepest) else np.nan
    group["complete"][i_rp, i_slr] = 1  # last: only now is the scenario offered
    return {"path": scenario.path, "wet": wet, "max": deepest, "negative": negative,
            "chunks": int(pyramid.present[0].sum()),
            "checked": checked, "seconds": round(time.time() - started, 1)}


# ---------------------------------------------------------------------------------------------- main


def describe_root(root, country: str) -> None:
    """The root's list of products and areas, and each area's table of finished scenarios.

    The table (``complete`` attribute, [return_period][slr] of 0/1) copies the ``complete`` array into the
    consolidated metadata, so a browser learns every area's scenarios from the one .zmetadata request
    instead of one request per scenario. It is written here, by the one process, after the workers.
    """
    products: dict[str, list[str]] = {}
    for product_name, product in root.groups():
        products[product_name] = sorted(name for name, _ in product.groups())
        for _, area in product.groups():
            area.attrs["complete"] = area["complete"][:].astype(int).tolist()
    root.attrs.update({"schema": SCHEMA, "country": country, "products": products,
                       "updated": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")})


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--country", required=True, choices=sorted(set(COASTAL_AREAS) | set(FLUVIAL_FOLDER)))
    ap.add_argument("--out", required=True, help="the store folder to create or complete")
    ap.add_argument("--product", action="append", choices=["coastal_flood", "fluvial_flood"],
                    help="default: every product the country has")
    ap.add_argument("--area", action="append", help="only these areas (group names, e.g. eua, shefa_province)")
    ap.add_argument("--source-root", help="read files from this folder (the Partner2 root) instead of THREDDS")
    ap.add_argument("--scratch", default=None, help="where downloads wait to be converted (default: system temp)")
    ap.add_argument("--workers", type=int, default=4)
    ap.add_argument("--samples", type=int, default=4, help="chunks with data read back per scenario")
    ap.add_argument("--force", action="store_true", help="rewrite the selected areas from scratch")
    ap.add_argument("--negative-as-nodata", action="store_true",
                    help="store negative depths as no data (counted in negative_cells) instead of refusing the file")
    ap.add_argument("--list", action="store_true", help="only show what would be built")
    args = ap.parse_args(argv)

    products = args.product or ["coastal_flood", "fluvial_flood"]
    areas = inventory(args.country, products, args.source_root, set(args.area) if args.area else None)
    for area in areas:
        rps, slrs = area.return_periods(), area.slrs()
        missing = len(rps) * len(slrs) - len(area.scenarios)
        print(f"{area.group}: {len(area.scenarios)} scenarios, return periods {rps}, "
              f"{len(slrs)} SLR steps {slrs[0]}-{slrs[-1]} m" + (f", {missing} combinations missing" if missing else ""))
    if args.list:
        return 0

    scratch = args.scratch or tempfile.gettempdir()
    os.makedirs(scratch, exist_ok=True)
    root = zarr.open_group(args.out, mode="a", zarr_format=2, use_consolidated=False)
    jobs = []
    for area in areas:
        if root.get(area.group) is not None and not args.force:
            prepare_area(root, area, None, False)
        else:
            path, downloaded = fetch(area.scenarios[0].path, args.source_root, scratch)
            try:
                first = Raster(path)
                prepare_area(root, area, first, args.force)
                first.close()
            finally:
                if downloaded:
                    os.unlink(path)
        group = root[area.group]
        rps = list(group["return_period"][:])
        slrs = [float(v) for v in group["slr"][:]]
        done = group["complete"][:]
        for s in area.scenarios:
            if not done[rps.index(s.rp), slrs.index(s.slr)]:
                jobs.append((area.group, s))
    describe_root(root, args.country)
    zarr.consolidate_metadata(args.out, zarr_format=2)
    print(f"{len(jobs)} scenarios to write with {args.workers} workers", flush=True)

    failures = 0
    with cf.ProcessPoolExecutor(max_workers=args.workers) as pool:
        futures = {pool.submit(build_plane, args.out, g, s, args.source_root, scratch, args.samples,
                               args.negative_as_nodata): (g, s)
                   for g, s in jobs}
        for n, future in enumerate(cf.as_completed(futures), 1):
            g, s = futures[future]
            try:
                r = future.result()
                dropped = f"{r['negative']} negative cells set to no data, " if r["negative"] else ""
                print(f"[{n}/{len(jobs)}] {g} rp={s.rp} slr={s.slr}: {r['wet']} wet cells, max {r['max']:.2f} m, "
                      f"{dropped}{r['chunks']} chunks, {r['checked']} read back, {r['seconds']} s", flush=True)
            except Exception as error:  # one bad file must not stop the others; it stays incomplete
                failures += 1
                print(f"[{n}/{len(jobs)}] FAILED {g} rp={s.rp} slr={s.slr}: {error}", file=sys.stderr, flush=True)
    describe_root(zarr.open_group(args.out, mode="r+", zarr_format=2, use_consolidated=False), args.country)
    zarr.consolidate_metadata(args.out, zarr_format=2)
    report = summary(zarr.open_group(args.out, mode="r", zarr_format=2))
    print(json.dumps(report, indent=1))
    return 1 if failures or any(a["complete"] < a["scenarios"] for a in report["areas"]) else 0


def summary(root) -> dict:
    areas = []
    for product_name, product in root.groups():
        for key, group in product.groups():
            complete = group["complete"][:]
            areas.append({"group": f"{product_name}/{key}", "scenarios": int(complete.size),
                          "complete": int(complete.sum()), "levels": len(group.attrs["levels"]),
                          "shape": group.attrs["levels"][0]["shape"]})
    return {"schema": root.attrs.get("schema"), "country": root.attrs.get("country"), "areas": areas}


if __name__ == "__main__":
    sys.exit(main())
