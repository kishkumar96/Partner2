"""Builds flood_store_mini/, a tiny flood-depth store made by the real build script (build_flood_zarr.py).

    python make_flood_store_mini.py        (needs zarr>=3, numcodecs, numpy; not netCDF4)

The chunk size is 4 instead of 512, so a 10 x 9 grid has several chunks and three pyramid levels.
Two coastal areas of Tonga, return periods "10" and "MHWS", sea-level rises 0 and 0.5 m:

  alpha: rows 0-3 hold water, depth = rp_index + slr_index * 0.5 + col * 0.1 (so column 0 of the
         first return period at 0 m SLR is a real 0: modelled, dry); rows 4-9 hold no data
  beta:  the same formula plus 10, in rows 6-9 only; its MHWS / 0.5 m file is missing, so that scenario
         stays incomplete there

alpha's cell centres start at (-175.0, -15.0), beta's at (-174.5, -15.5); cells are 0.001 degrees.
"""

import os
import shutil
import sys
import tempfile
from unittest import mock

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "..", "..", "..", "middleware"))
from runners import build_flood_zarr as b  # noqa: E402

OUT = os.path.join(HERE, "flood_store_mini")
H, W = 10, 9
RPS, SLRS = ["10", "MHWS"], ["0", "0.5"]
FILES = {}


class FakeRaster:
    def __init__(self, path):
        self._data, self.lat, self.lon = FILES[path]
        self.shape = self._data.shape

    def rows(self, start, stop):
        return self._data[start:stop].copy()

    def close(self):
        pass


def area_data(rp_i, slr_i, rows, plus):
    data = np.full((H, W), np.nan, np.float32)
    for r in rows:
        for c in range(W):
            data[r, c] = plus + rp_i + slr_i * 0.5 + c * 0.1
    return data


def main():
    shutil.rmtree(OUT, ignore_errors=True)
    with tempfile.TemporaryDirectory() as src:
        b.COASTAL_AREAS["TO"] = ["SLR/TO/Coastal/alpha", "SLR/TO/Coastal/beta"]
        for name, lat0, lon0, rows, plus in (("alpha", -15.0, -175.0, range(0, 4), 0.0),
                                              ("beta", -15.5, -174.5, range(6, 10), 10.0)):
            folder = os.path.join(src, "SLR/TO/Coastal", name)
            os.makedirs(folder)
            lat = lat0 - np.arange(H) * 0.001
            lon = lon0 + np.arange(W) * 0.001
            for rp_i, rp in enumerate(RPS):
                for slr_i, slr in enumerate(SLRS):
                    if name == "beta" and rp == "MHWS" and slr == "0.5":
                        continue
                    filename = f"FloodDepth_{name}_{rp}_{slr}.nc"
                    open(os.path.join(folder, filename), "w").close()
                    FILES[os.path.join(folder, filename)] = (area_data(rp_i, slr_i, rows, plus), lat, lon)
        with mock.patch.object(b, "CHUNK", 4), mock.patch.object(b, "Raster", FakeRaster):
            code = b.main(["--country", "TO", "--out", OUT, "--source-root", src, "--product", "coastal_flood",
                           "--workers", "1"])
    print("exit", code)


if __name__ == "__main__":
    import concurrent.futures

    b.cf.ProcessPoolExecutor = concurrent.futures.ThreadPoolExecutor  # the fake files live in this process
    main()
