"""Tests for build_flood_zarr: grid maths, the pyramid, the store it writes, resuming and refusing bad input.

Runs without netCDF4 and without the network: a fake raster stands in for a NetCDF file, and the chunk size is
made small so a few cells exercise several chunks and levels.
"""

import json
import os
import tempfile
import unittest
from unittest import mock

import numpy as np
import zarr

from runners import build_flood_zarr as b


class FakeRaster:
    """Stands in for one NetCDF file: a north-up grid with NaN for no data."""

    files: dict = {}

    def __init__(self, path):
        data, lat, lon = self.files[path]
        self._data, self.lat, self.lon = data, lat, lon
        self.shape = data.shape

    def rows(self, start, stop):
        return self._data[start:stop].copy()

    def close(self):
        pass


def grid(h, w):
    lat = -15.0 - np.arange(h) * 0.001  # north to south
    lon = -175.0 + np.arange(w) * 0.001
    return lat, lon


def depths(h, w, seed, wet_rows=slice(0, 3)):
    """Mostly dry, some water in the first rows, one chunk-sized block left all NaN."""
    rng = np.random.default_rng(seed)
    data = np.full((h, w), np.nan, np.float32)
    data[wet_rows] = rng.uniform(0, 3, size=data[wet_rows].shape).astype(np.float32)
    data[wet_rows][:, 0] = 0.0  # modelled but dry
    return data


class GridMaths(unittest.TestCase):
    def test_levels_halve_until_one_chunk(self):
        with mock.patch.object(b, "CHUNK", 4):
            self.assertEqual(b.level_shapes((10, 9)), [(10, 9), (5, 5), (3, 3)])
            self.assertEqual(b.level_shapes((4, 3)), [(4, 3)])

    def test_level_transform_keeps_the_outer_edge(self):
        t = b.georeference(*grid(10, 9))
        t2 = b.level_transform(t, 2)
        # the west and north edges (centre minus half a cell) stay where they were
        self.assertAlmostEqual(t[3] - t[0] / 2, t2[3] - t2[0] / 2)
        self.assertAlmostEqual(t[7] - t[5] / 2, t2[7] - t2[5] / 2)
        self.assertAlmostEqual(t2[0], 2 * t[0])
        self.assertLess(t2[5], 0)

    def test_downsample_takes_the_deepest_and_ignores_nan(self):
        band = np.array([[1, np.nan, np.nan], [0.5, 2, np.nan], [np.nan, np.nan, 4]], np.float32)
        out = b.downsample_max(band)
        np.testing.assert_array_equal(out, np.array([[2, np.nan], [np.nan, 4]], np.float32))

    def test_uneven_or_reversed_grids_are_refused(self):
        lat, lon = grid(5, 5)
        with self.assertRaises(b.BuildError):
            b.georeference(lat, lon[::-1].copy())
        bent = lon.copy()
        bent[3] += 0.0004
        with self.assertRaises(b.BuildError):
            b.georeference(lat, bent)

    def test_group_keys_and_titles(self):
        self.assertEqual(b.group_key("savai'i"), "savaii")
        self.assertEqual(b.group_key("niuatoputapu_tafahi_islands"), "niuatoputapu_tafahi_islands")
        self.assertEqual(b.area_title("shefa_province"), "Shefa")
        self.assertEqual(b.area_title("vavau_group"), "Vavau")


class Inventory(unittest.TestCase):
    def test_reads_coastal_and_fluvial_names(self):
        with tempfile.TemporaryDirectory() as root:
            eua = os.path.join(root, "SLR/TO/Coastal/eua")
            os.makedirs(eua)
            for name in ("FloodDepth_eua_100_0.5.nc", "FloodDepth_eua_MHWS_0.nc", "FloodDepth_eua_5_0.nc",
                         "FloodDepth_eua_100_0.5.tif", "catalog.xml"):
                open(os.path.join(eua, name), "w").close()
            for folder in b.COASTAL_AREAS["TO"][1:]:
                os.makedirs(os.path.join(root, folder))
                open(os.path.join(root, folder, "FloodDepth_x_10_0.nc"), "w").close()
            areas = b.inventory("TO", ["coastal_flood"], root, {"eua"})
            self.assertEqual([a.group for a in areas], ["coastal_flood/eua"])
            self.assertEqual(areas[0].return_periods(), ["5", "100", "MHWS"])
            self.assertEqual(areas[0].slrs(), [0.0, 0.5])

            vu = os.path.join(root, b.FLUVIAL_FOLDER["VU"])
            os.makedirs(vu)
            for name in ("Pluvial-Fluvial_Efate_ARI100_hmax.nc", "Pluvial-Fluvial_Tanna_12hr_ARI10_hmax.nc",
                         "Pluvial-Fluvial_Malekula_12hr_ARI10_hmax.tiff"):
                open(os.path.join(vu, name), "w").close()
            fluvial = b.inventory("VU", ["fluvial_flood"], root, None)
            self.assertEqual([(a.group, a.return_periods(), a.slrs()) for a in fluvial],
                             [("fluvial_flood/efate", ["100"], [0.0]), ("fluvial_flood/tanna", ["10"], [0.0])])

    def test_unknown_area_is_an_error(self):
        with tempfile.TemporaryDirectory() as root:
            for folder in b.COASTAL_AREAS["WS"]:
                os.makedirs(os.path.join(root, folder))
                open(os.path.join(root, folder, "FloodDepth_a_10_0.nc"), "w").close()
            with self.assertRaises(b.BuildError):
                b.inventory("WS", ["coastal_flood"], root, {"nowhere"})


class Build(unittest.TestCase):
    H, W = 10, 9

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = os.path.join(self.tmp.name, "src")
        self.out = os.path.join(self.tmp.name, "flood_to.zarr")
        folder = os.path.join(self.root, "SLR/TO/Coastal/eua")
        os.makedirs(folder)
        lat, lon = grid(self.H, self.W)
        FakeRaster.files = {}
        self.data = {}
        for i, (rp, slr) in enumerate([(rp, slr) for rp in ("10", "100", "MHWS") for slr in ("0", "0.5")]):
            name = f"FloodDepth_eua_{rp}_{slr}.nc"
            open(os.path.join(folder, name), "w").close()
            data = depths(self.H, self.W, i)
            if rp == "MHWS":
                data[:] = np.nan  # a scenario with no water at all
            self.data[(rp, float(slr))] = data
            FakeRaster.files[os.path.join(self.root, "SLR/TO/Coastal/eua", name)] = (data, lat, lon)
        for patch in (mock.patch.object(b, "CHUNK", 4), mock.patch.object(b, "Raster", FakeRaster),
                      mock.patch.object(b.cf, "ProcessPoolExecutor", ThreadPool)):
            patch.start()
            self.addCleanup(patch.stop)

    def run_build(self, *extra):
        with open(os.devnull, "w") as quiet, mock.patch("sys.stdout", new=quiet), mock.patch("sys.stderr", new=quiet):
            return b.main(["--country", "TO", "--out", self.out, "--source-root", self.root, "--area", "eua",
                           "--product", "coastal_flood", "--workers", "2", "--samples", "3", *extra])

    def test_store_holds_the_source_exactly_with_a_pyramid_and_an_index(self):
        self.assertEqual(self.run_build(), 0)
        root = zarr.open_group(self.out, mode="r", zarr_format=2)
        self.assertEqual(root.attrs["schema"], b.SCHEMA)
        self.assertEqual(root.attrs["products"], {"coastal_flood": ["eua"]})
        g = root["coastal_flood/eua"]
        self.assertEqual(list(g["return_period"][:]), ["10", "100", "MHWS"])
        self.assertEqual(list(g["slr"][:]), [0.0, 0.5])
        self.assertEqual(g.attrs["epsg"], 4326)
        self.assertEqual(g.attrs["source_prefix"], "POP/Partner2/SLR/TO/Coastal/eua/")
        self.assertEqual([lv["shape"] for lv in g.attrs["levels"]], [[10, 9], [5, 5], [3, 3]])
        self.assertTrue(g["complete"][:].all())
        # the same table, in the consolidated metadata a browser reads first
        self.assertEqual(g.attrs["complete"], [[1, 1], [1, 1], [1, 1]])
        for (rp, slr), data in self.data.items():
            i, j = ["10", "100", "MHWS"].index(rp), [0.0, 0.5].index(slr)
            np.testing.assert_array_equal(g["depth_0"][i, j], data)
            np.testing.assert_array_equal(g["depth_1"][i, j], b.downsample_max(data))
            np.testing.assert_array_equal(g["depth_2"][i, j], b.downsample_max(b.downsample_max(data)))
            self.assertEqual(g["wet_cells"][i, j], int((np.nan_to_num(data, nan=-1) > 0).sum()))
            # the index says exactly which chunks exist, and empty ones were never written
            present = g["present_0"][i, j]
            for r in range(present.shape[0]):
                for c in range(present.shape[1]):
                    block = data[r * 4:(r + 1) * 4, c * 4:(c + 1) * 4]
                    on_disk = os.path.exists(os.path.join(self.out, "coastal_flood/eua/depth_0", f"{i}.{j}.{r}.{c}"))
                    self.assertEqual(bool(present[r, c]), bool(np.isfinite(block).any()))
                    self.assertEqual(on_disk, bool(present[r, c]))
        mhws = g["max_depth"][2, 0]
        self.assertTrue(np.isnan(mhws))
        # v2 metadata a browser can read: one .zmetadata for the whole store
        with open(os.path.join(self.out, ".zmetadata")) as f:
            meta = json.load(f)["metadata"]
        self.assertEqual(meta["coastal_flood/eua/depth_0/.zarray"]["compressor"]["id"], "zstd")
        self.assertIsNone(meta["coastal_flood/eua/depth_0/.zarray"]["filters"])

    def test_a_second_run_skips_finished_scenarios(self):
        self.assertEqual(self.run_build(), 0)
        with mock.patch.object(b, "build_plane", side_effect=AssertionError("rebuilt")):
            self.assertEqual(self.run_build(), 0)

    def test_an_area_can_be_added_to_a_finished_store(self):
        self.assertEqual(self.run_build(), 0)
        # a second island, in a store whose consolidated metadata does not know it yet
        folder = os.path.join(self.root, "SLR/TO/Coastal/vavau_group")
        os.makedirs(folder)
        lat, lon = grid(self.H, self.W)
        for rp in ("10", "MHWS"):
            name = f"FloodDepth_vavau_group_{rp}_0.nc"
            open(os.path.join(folder, name), "w").close()
            FakeRaster.files[os.path.join(folder, name)] = (depths(self.H, self.W, 7), lat - 1, lon)
        with open(os.devnull, "w") as quiet, mock.patch("sys.stdout", new=quiet), mock.patch("sys.stderr", new=quiet):
            code = b.main(["--country", "TO", "--out", self.out, "--source-root", self.root, "--area", "eua",
                           "--area", "vavau_group", "--product", "coastal_flood", "--workers", "2"])
        self.assertEqual(code, 0)
        root = zarr.open_group(self.out, mode="r", zarr_format=2)
        self.assertEqual(root.attrs["products"], {"coastal_flood": ["eua", "vavau_group"]})
        self.assertEqual(root["coastal_flood/vavau_group"].attrs["complete"], [[1], [1]])
        self.assertEqual(root["coastal_flood/eua"].attrs["complete"], [[1, 1], [1, 1], [1, 1]])

    def test_a_file_on_another_grid_stays_incomplete(self):
        # not the first file listed, which sets the area's grid
        bad = os.path.join(self.root, "SLR/TO/Coastal/eua", "FloodDepth_eua_MHWS_0.5.nc")
        data, lat, lon = FakeRaster.files[bad]
        FakeRaster.files[bad] = (data, lat, lon + 0.01)
        self.assertEqual(self.run_build(), 1)
        g = zarr.open_group(self.out, mode="r", zarr_format=2)["coastal_flood/eua"]
        self.assertEqual(int(g["complete"][2, 1]), 0)
        self.assertEqual(g.attrs["complete"], [[1, 1], [1, 1], [1, 0]])
        self.assertEqual(int(g["complete"][:].sum()), 5)

    def test_negative_depths_are_refused(self):
        bad = os.path.join(self.root, "SLR/TO/Coastal/eua", "FloodDepth_eua_10_0.nc")
        FakeRaster.files[bad][0][0, 1] = -0.5
        self.assertEqual(self.run_build(), 1)

    def test_negative_depths_can_be_stored_as_no_data_and_are_counted(self):
        bad = os.path.join(self.root, "SLR/TO/Coastal/eua", "FloodDepth_eua_10_0.nc")
        data = FakeRaster.files[bad][0]
        data[0, 1], data[2, 2] = -9998.6, -5500.0  # no data blended in by a resampling
        self.assertEqual(self.run_build("--negative-as-nodata"), 0)
        g = zarr.open_group(self.out, mode="r", zarr_format=2)["coastal_flood/eua"]
        stored = g["depth_0"][0, 0]
        self.assertTrue(np.isnan(stored[0, 1]) and np.isnan(stored[2, 2]))
        expected = data.copy()
        expected[expected < 0] = np.nan
        np.testing.assert_array_equal(stored, expected)
        np.testing.assert_array_equal(g["depth_1"][0, 0], b.downsample_max(expected))
        self.assertEqual(int(g["negative_cells"][0, 0]), 2)
        self.assertEqual(int(g["negative_cells"][:].sum()), 2)


class Download(unittest.TestCase):
    """fetch() against a local server that drops the connection part-way, as THREDDS does."""

    PAYLOAD = bytes(range(256)) * 4096  # 1 MiB

    def serve(self, cut_after, honour_range=True, fail_every_time=False):
        import http.server
        import threading

        payload, requests = self.PAYLOAD, []

        class Handler(http.server.BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_GET(self):
                requests.append(self.headers.get("Range"))
                start = 0
                rng = self.headers.get("Range")
                if rng and honour_range:
                    start = int(rng.split("=")[1].rstrip("-"))
                    self.send_response(206)
                    self.send_header("Content-Range", f"bytes {start}-{len(payload) - 1}/{len(payload)}")
                else:
                    self.send_response(200)
                body = payload[start:]
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                if fail_every_time or len(requests) == 1:
                    self.wfile.write(body[:cut_after])
                    self.wfile.flush()
                    self.connection.shutdown(2)  # the connection drops mid-file
                    return
                self.wfile.write(body)

        server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        return f"http://127.0.0.1:{server.server_address[1]}", requests

    def fetch(self, base):
        scratch = tempfile.mkdtemp()
        self.addCleanup(lambda: __import__("shutil").rmtree(scratch))
        with mock.patch.object(b, "THREDDS", base), mock.patch.object(b.time, "sleep"):
            return b.fetch("SLR/x.nc", None, scratch), scratch

    def test_a_dropped_download_resumes_where_it_stopped(self):
        base, requests = self.serve(cut_after=300_000)
        (path, downloaded), _ = self.fetch(base)
        with open(path, "rb") as f:
            self.assertEqual(f.read(), self.PAYLOAD)
        self.assertTrue(downloaded)
        self.assertEqual(requests, [None, "bytes=300000-"])

    def test_a_server_without_ranges_is_read_again_from_the_start(self):
        base, requests = self.serve(cut_after=300_000, honour_range=False)
        (path, _), _ = self.fetch(base)
        with open(path, "rb") as f:
            self.assertEqual(f.read(), self.PAYLOAD)

    def test_it_gives_up_when_nothing_arrives_and_leaves_no_file(self):
        base, _ = self.serve(cut_after=0, fail_every_time=True)
        scratch = tempfile.mkdtemp()
        self.addCleanup(lambda: __import__("shutil").rmtree(scratch))
        with mock.patch.object(b, "THREDDS", base), mock.patch.object(b.time, "sleep"):
            with self.assertRaises(OSError):
                b.fetch("SLR/x.nc", None, scratch)
        self.assertEqual(os.listdir(scratch), [])


class ThreadPool:
    """ProcessPoolExecutor's interface on threads, so patches reach the workers in tests."""

    def __init__(self, max_workers):
        import concurrent.futures

        self._pool = concurrent.futures.ThreadPoolExecutor(max_workers)

    def __enter__(self):
        return self._pool.__enter__()

    def __exit__(self, *exc):
        return self._pool.__exit__(*exc)


if __name__ == "__main__":
    unittest.main()
