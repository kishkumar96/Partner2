"""Tests for publish_flood_zarr, against fsspec's in-memory filesystem standing in for the bucket."""

import io
import os
import shutil
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout

import fsspec

from runners import publish_flood_zarr as p
from runners import tests_build_flood_zarr as build_tests


class Publish(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        # a real store, made by the build script's own test fixture
        builder = build_tests.Build("test_store_holds_the_source_exactly_with_a_pyramid_and_an_index")
        builder.setUp()
        try:
            assert builder.run_build() == 0
            cls.tmp = tempfile.mkdtemp()
            cls.store = os.path.join(cls.tmp, "flood_to.zarr")
            shutil.copytree(builder.out, cls.store)
        finally:
            builder.doCleanups()

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.tmp)

    def setUp(self):
        self.fs = fsspec.filesystem("memory")
        self.fs.store.clear()
        self.fs.pseudo_dirs.clear()
        self.fs.pseudo_dirs.append("")
        self.dest = "memory://bucket/flood_depth/flood_to.zarr"

    def run_publish(self, *extra, store=None):
        out = io.StringIO()
        with redirect_stdout(out), redirect_stderr(out):
            code = p.main([store or self.store, self.dest, *extra])
        return code, out.getvalue()

    def remote(self):
        return set(p.remote_files(self.fs, "/bucket/flood_depth/flood_to.zarr"))

    def test_uploads_everything_and_checks_it(self):
        code, out = self.run_publish()
        self.assertEqual(code, 0, out)
        self.assertEqual(self.remote(), set(p.local_files(self.store)))
        self.assertIn("names and sizes match", out)

    def test_dry_run_uploads_nothing(self):
        code, _ = self.run_publish("--dry-run")
        self.assertEqual(code, 0)
        self.assertEqual(self.remote(), set())

    def test_a_second_run_sends_only_metadata(self):
        self.run_publish()
        code, out = self.run_publish()
        self.assertEqual(code, 0)
        metadata = [f for f in p.local_files(self.store) if f.rsplit("/", 1)[-1] in p.METADATA]
        self.assertIn(f"{len(metadata)} to upload", out)

    def test_chunks_go_before_metadata_and_the_root_listing_last(self):
        order = p.upload_order([".zmetadata", ".zgroup", "a/b/.zarray", "a/b/0.0", "a/.zattrs", "a/b/1.0"])
        self.assertEqual(order[:2], ["a/b/0.0", "a/b/1.0"])
        self.assertEqual(order[-1], ".zmetadata")
        self.assertEqual(order[-2], ".zgroup")

    def test_leftover_objects_are_kept_unless_pruned(self):
        self.run_publish()
        self.fs.pipe("/bucket/flood_depth/flood_to.zarr/coastal_flood/eua/depth_0/9.9.9.9", b"old")
        code, out = self.run_publish()
        self.assertEqual(code, 0)
        self.assertIn("1 at the destination the store lacks (kept", out)
        code, _ = self.run_publish("--prune")
        self.assertEqual(code, 0)
        self.assertEqual(self.remote(), set(p.local_files(self.store)))

    def test_an_incomplete_store_is_refused(self):
        import zarr

        broken = os.path.join(self.tmp, "broken.zarr")
        shutil.rmtree(broken, ignore_errors=True)
        shutil.copytree(self.store, broken)
        area = zarr.open_group(broken, mode="r+", zarr_format=2)["coastal_flood/eua"]
        area["complete"][0, 0] = 0
        # the table in the metadata is stale until the build refreshes it: refused even when allowed
        with self.assertRaises(SystemExit):
            self.run_publish("--allow-incomplete", store=broken)
        area.attrs["complete"] = area["complete"][:].astype(int).tolist()
        zarr.consolidate_metadata(broken, zarr_format=2)
        with self.assertRaises(SystemExit):
            self.run_publish(store=broken)
        code, _ = self.run_publish("--allow-incomplete", store=broken)
        self.assertEqual(code, 0)

    def test_etag_md5_only_for_single_part_uploads(self):
        self.assertEqual(p.etag_md5({"ETag": '"0123456789abcdef0123456789abcdef"'}), "0123456789abcdef0123456789abcdef")
        self.assertIsNone(p.etag_md5({"ETag": '"0123456789abcdef0123456789abcdef-3"'}))
        self.assertIsNone(p.etag_md5({}))


if __name__ == "__main__":
    unittest.main()
