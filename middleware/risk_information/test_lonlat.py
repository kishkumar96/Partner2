"""Lon/lat conversion: a GeoJSON in EPSG:3832, and shapes that cross the antimeridian (synthetic polygons)."""

import io
import json
import os
import tempfile

from django.test import SimpleTestCase
from pyproj import Transformer

from .lonlat import CRS84, UnsupportedCrsError, make_continuous, to_lonlat
from .utils import convert_uploaded_file_to_geometry

TO_3832 = Transformer.from_crs("EPSG:4326", "EPSG:3832", always_xy=True)

# An invented polygon straddling 180 degrees, 172E to 171W, as lon/lat with longitudes past 180
ACROSS = [(172, -14), (176, -13), (180, -13.5), (184, -13), (188, -14.5), (189, -18), (185, -20), (180, -19.5), (176, -20), (172, -18), (172, -14)]


def lon_lat_span(ring):
    xs = [p[0] for p in ring]
    return max(xs) - min(xs)


def in_3832(points, crs_name="urn:ogc:def:crs:EPSG::3832"):
    ring = [list(TO_3832.transform(lon, lat)) for lon, lat in points]
    return {
        "type": "FeatureCollection",
        "name": "wind-swaths",
        "crs": {"type": "name", "properties": {"name": crs_name}},
        "features": [{"type": "Feature", "properties": {"Wind": 83}, "geometry": {"type": "Polygon", "coordinates": [ring]}}],
    }


class ToLonLatTests(SimpleTestCase):
    def test_a_file_in_epsg_3832_is_reprojected_and_stays_in_one_piece_across_180(self):
        out = to_lonlat(in_3832(ACROSS))
        ring = out["features"][0]["geometry"]["coordinates"][0]
        self.assertEqual(out["crs"]["properties"]["name"], CRS84)
        self.assertLess(lon_lat_span(ring), 20)  # not about 350 degrees round the world
        self.assertGreater(max(p[0] for p in ring), 180)
        for (lon, lat), (want_lon, want_lat) in zip(ring, ACROSS):
            self.assertAlmostEqual(lon, want_lon, places=4)
            self.assertAlmostEqual(lat, want_lat, places=4)

    def test_the_name_may_be_written_several_ways(self):
        for name in ("urn:ogc:def:crs:EPSG::3832", "urn:ogc:def:crs:EPSG:6.6:3832", "EPSG:3832", "epsg:3832"):
            ring = to_lonlat(in_3832(ACROSS, name))["features"][0]["geometry"]["coordinates"][0]
            self.assertAlmostEqual(ring[0][1], -14, places=4, msg=name)

    def test_a_file_without_a_crs_member_or_naming_wgs84_is_not_touched(self):
        plain = {"type": "FeatureCollection", "features": [{"type": "Feature", "properties": {}, "geometry": {"type": "Point", "coordinates": [179.9, -15]}}]}
        self.assertIs(to_lonlat(plain), plain)
        named = {**plain, "crs": {"type": "name", "properties": {"name": CRS84}}}
        self.assertIs(to_lonlat(named), named)
        epsg = {**plain, "crs": {"type": "name", "properties": {"name": "EPSG:4326"}}}
        self.assertIs(to_lonlat(epsg), epsg)

    def test_a_name_that_cannot_be_read_raises_rather_than_storing_metres(self):
        for crs in ({"type": "name", "properties": {"name": "SOMETHING:ELSE"}}, {"type": "name", "properties": {}}, {"type": "name", "properties": {"name": "EPSG:99999999"}}):
            with self.assertRaises(UnsupportedCrsError):
                to_lonlat({**in_3832(ACROSS), "crs": crs})

    def test_points_lines_and_extra_ordinates(self):
        x, y = TO_3832.transform(-175, -20)
        collection = {
            "type": "FeatureCollection",
            "crs": {"type": "name", "properties": {"name": "EPSG:3832"}},
            "features": [
                {"type": "Feature", "properties": {}, "geometry": {"type": "Point", "coordinates": [x, y, 7.5]}},
                {"type": "Feature", "properties": {}, "geometry": {"type": "LineString", "coordinates": [list(TO_3832.transform(178, -15)), list(TO_3832.transform(184, -16))]}},
            ],
        }
        point, line = [f["geometry"] for f in to_lonlat(collection)["features"]]
        self.assertAlmostEqual(point["coordinates"][0], -175, places=4)
        self.assertEqual(point["coordinates"][2], 7.5)
        self.assertAlmostEqual(line["coordinates"][1][0], 184, places=4)  # continuous, not -176

    def test_the_input_is_not_changed(self):
        source = in_3832(ACROSS)
        before = json.dumps(source)
        to_lonlat(source)
        self.assertEqual(json.dumps(source), before)


class MakeContinuousTests(SimpleTestCase):
    def test_a_ring_stored_the_long_way_round_is_made_whole(self):
        stretched = [[lon if lon <= 180 else lon - 360, lat] for lon, lat in ACROSS]
        self.assertGreater(lon_lat_span(stretched), 340)
        out = make_continuous({"type": "Polygon", "coordinates": [stretched]})
        self.assertLess(lon_lat_span(out["coordinates"][0]), 20)

    def test_a_polygon_wholly_east_of_180_is_shifted_into_range(self):
        out = make_continuous({"type": "Polygon", "coordinates": [[[190, -10], [195, -10], [195, -12], [190, -10]]]})
        self.assertAlmostEqual(out["coordinates"][0][0][0], -170)

    def test_a_hole_stays_beside_its_outer_ring(self):
        outer = [[lon if lon <= 180 else lon - 360, lat] for lon, lat in ACROSS]
        hole = [[-178, -16], [-178, -17], [-179, -17], [-178, -16]]  # given in [-180, 180]; the outer ring is centred near 180
        out = make_continuous({"type": "Polygon", "coordinates": [outer, hole]})
        rings = out["coordinates"]
        self.assertLess(abs((min(p[0] for p in rings[1]) + max(p[0] for p in rings[1])) / 2 - (min(p[0] for p in rings[0]) + max(p[0] for p in rings[0])) / 2), 20)

    def test_data_that_does_not_cross_is_unchanged(self):
        geometry = {"type": "Polygon", "coordinates": [[[-160, -20], [-159, -20], [-159, -19], [-160, -20]]]}
        self.assertEqual(make_continuous(geometry), geometry)


class UploadTests(SimpleTestCase):
    def test_a_geojson_upload_in_epsg_3832_is_stored_as_lon_lat(self):
        raw = json.dumps(in_3832(ACROSS)).encode()
        stored = convert_uploaded_file_to_geometry(file_obj=io.BytesIO(raw), filename="wind-swaths.geojson")
        ring = stored["features"][0]["geometry"]["coordinates"][0]
        self.assertAlmostEqual(ring[0][0], 172, places=4)
        self.assertLess(lon_lat_span(ring), 20)

    def test_a_geojson_upload_with_no_crs_is_stored_as_it_came(self):
        plain = {"type": "FeatureCollection", "features": []}
        stored = convert_uploaded_file_to_geometry(file_obj=io.BytesIO(json.dumps(plain).encode()), filename="x.geojson")
        self.assertEqual(stored, plain)

    def test_a_geopackage_across_180_comes_out_whole(self):
        try:
            import geopandas as gpd
            from shapely.geometry import Polygon
            from shapely.ops import transform
        except ImportError:
            self.skipTest("geopandas is not installed")
        metres = Polygon([TO_3832.transform(lon, lat) for lon, lat in ACROSS])
        with tempfile.TemporaryDirectory() as folder:
            path = os.path.join(folder, "wind-swaths.gpkg")
            gpd.GeoDataFrame({"Wind": [83]}, geometry=[metres], crs=3832).to_file(path)
            with open(path, "rb") as handle:
                stored = convert_uploaded_file_to_geometry(file_obj=handle, filename="wind-swaths.gpkg", file_path=path)
        ring = stored["features"][0]["geometry"]["coordinates"][0]
        self.assertLess(lon_lat_span(ring), 20)


class MultiPolygonTests(SimpleTestCase):
    def test_parts_either_side_of_180_are_placed_beside_each_other(self):
        # An invented shape cut into three parts the way a model writes it: one stretched ring, two parts stored near -170
        west_part = [[175, -10], [179.9, -10], [-179.9, -12], [-175, -12], [-175, -16], [175, -16], [175, -10]]
        east_part = [[-175, -5], [-170, -5], [-170, -9], [-175, -9], [-175, -5]]
        out = make_continuous({"type": "MultiPolygon", "coordinates": [[west_part], [east_part]]})
        first, second = out["coordinates"]
        self.assertLess(lon_lat_span(first[0]), 20)
        self.assertGreater(min(p[0] for p in second[0]), 180)  # moved next to the first part, not 360 away
        self.assertLess(max(p[0] for p in second[0]) - min(p[0] for p in first[0]), 30)
