"""
Bring GeoJSON to lon/lat (WGS84) for the dashboard, keeping shapes that cross the antimeridian whole.

Two problems this solves (see docs/GEOJSON_CRS_AND_DATELINE.md):

1. A GeoJSON file can say, in a `crs` member, that its coordinates are not lon/lat (the model writes
   EPSG:3832, a Pacific-centred Mercator, in metres). Stored as it is, the dashboard draws nothing.
   `to_lonlat` reprojects such a file and replaces the member with CRS84.

2. Putting each vertex into [-180, 180] on its own turns a polygon that crosses 180 degrees into one
   with an edge that runs the long way round the world (about +179.9 to about -166). GIS software
   draws it stretched, and reprojecting it back gives wedge-shaped gaps. `make_continuous` instead
   walks each ring and keeps every vertex next to the previous one, so such a ring has longitudes
   past 180 (e.g. 172 to 189), with its westernmost vertex in [-180, 180). The dashboard, GDAL and QGIS all draw that as one shape.

No Django import here, so it can be tested alone.
"""

from __future__ import annotations

import copy
import re
from typing import Any

CRS84 = "urn:ogc:def:crs:OGC:1.3:CRS84"
_WGS84_NAMES = {"CRS84", "OGC:CRS84", "EPSG:4326", "URN:OGC:DEF:CRS:OGC:1.3:CRS84", "URN:OGC:DEF:CRS:EPSG::4326"}


class UnsupportedCrsError(ValueError):
    """The file names a coordinate system that cannot be understood; it is not stored as lon/lat."""


def declared_crs(collection: Any) -> str | None:
    """The coordinate system a GeoJSON file declares, or None when it declares none."""
    crs = collection.get("crs") if isinstance(collection, dict) else None
    if not crs:
        return None
    properties = crs.get("properties") if isinstance(crs, dict) else None
    name = properties.get("name") if isinstance(properties, dict) else None
    if not isinstance(name, str) or not name.strip():
        raise UnsupportedCrsError(f"The crs member has no usable name: {crs!r}")
    return name.strip()


def is_wgs84(name: str | None) -> bool:
    """No declaration means lon/lat, as RFC 7946 says."""
    return name is None or name.upper() in _WGS84_NAMES


def _epsg_code(name: str) -> str:
    """'urn:ogc:def:crs:EPSG::3832', 'urn:ogc:def:crs:EPSG:6.6:3832' and 'EPSG:3832' all give 'EPSG:3832'."""
    match = re.search(r"EPSG:+(?:[\d.]*:)?(\d+)\s*$", name, re.IGNORECASE)
    if match:
        return f"EPSG:{match.group(1)}"
    raise UnsupportedCrsError(f"Cannot read the coordinate system {name!r}")


# ---- continuity ---------------------------------------------------------------------------------


def _unwrap(coords: list[list[float]]) -> list[list[float]]:
    """Keep each vertex within 180 degrees of the one before it (extra ordinates are kept)."""
    if not coords:
        return coords
    out = [list(coords[0])]
    for point in coords[1:]:
        offset = round((out[-1][0] - point[0]) / 360) * 360
        out.append([point[0] + offset, *point[1:]] if offset else list(point))
    return out


def _centre(coords: list[list[float]]) -> float:
    xs = [p[0] for p in coords]
    return (min(xs) + max(xs)) / 2


def _canonical(coords: list[list[float]]) -> list[list[float]]:
    """Shifted by whole turns so the westernmost vertex is in [-180, 180): only the part past 180 is above 180."""
    if not coords:
        return coords
    low = min(p[0] for p in coords)
    return _shift(coords, -360 * ((low + 180) // 360))


def _shift(coords: list[list[float]], by: float) -> list[list[float]]:
    return coords if not by else [[p[0] + by, *p[1:]] for p in coords]


def _polygon(rings: list[list[list[float]]]) -> list[list[list[float]]]:
    """Outer ring continuous and centred in [-180, 180]; each hole continuous and beside the outer ring."""
    if not rings:
        return rings
    outer = _canonical(_unwrap(rings[0]))
    centre = _centre(outer)
    out = [outer]
    for hole in rings[1:]:
        hole = _unwrap(hole)
        out.append(_shift(hole, 360 * round((centre - _centre(hole)) / 360)))
    return out


def _normalise_longitude(x: float) -> float:
    return x - 360 * round(x / 360)


def make_continuous_geometry(geometry: dict | None) -> dict | None:
    """The geometry with every line and ring continuous across the antimeridian. Input is not changed."""
    if not geometry or "coordinates" not in geometry and geometry.get("type") != "GeometryCollection":
        return geometry
    kind = geometry["type"]
    if kind == "Point":
        p = list(geometry["coordinates"])
        return {**geometry, "coordinates": [_normalise_longitude(p[0]), *p[1:]]}
    if kind == "MultiPoint":
        return {**geometry, "coordinates": [[_normalise_longitude(p[0]), *p[1:]] for p in geometry["coordinates"]]}
    if kind == "LineString":
        return {**geometry, "coordinates": _canonical(_unwrap(geometry["coordinates"]))}
    if kind == "MultiLineString":
        lines = []
        for line in geometry["coordinates"]:
            lines.append(_canonical(_unwrap(line)))
        return {**geometry, "coordinates": lines}
    if kind == "Polygon":
        return {**geometry, "coordinates": _polygon(geometry["coordinates"])}
    if kind == "MultiPolygon":
        # Parts of one shape must sit on the same copy of the world: a part just west of 180 and its
        # neighbour just east of it (stored as -179) are placed beside each other, not 360 apart.
        polygons = [_polygon(polygon) for polygon in geometry["coordinates"] if polygon]
        if polygons:
            anchor = _centre(polygons[0][0])
            polygons = [
                [_shift(ring, 360 * round((anchor - _centre(polygon[0])) / 360)) for ring in polygon]
                for polygon in polygons
            ]
        return {**geometry, "coordinates": polygons}
    if kind == "GeometryCollection":
        return {**geometry, "geometries": [make_continuous_geometry(g) for g in geometry.get("geometries", [])]}
    return geometry


def make_continuous(collection: dict) -> dict:
    """A FeatureCollection (or Feature or geometry) with shapes kept whole across the antimeridian."""
    out = copy.copy(collection)
    kind = collection.get("type")
    if kind == "FeatureCollection":
        out["features"] = [make_continuous(f) for f in collection.get("features", [])]
    elif kind == "Feature":
        out["geometry"] = make_continuous_geometry(collection.get("geometry"))
    else:
        return make_continuous_geometry(collection) or collection
    return out


# ---- reprojection -------------------------------------------------------------------------------


def _map_positions(geometry: dict | None, convert) -> dict | None:
    if not geometry:
        return geometry
    if geometry.get("type") == "GeometryCollection":
        return {**geometry, "geometries": [_map_positions(g, convert) for g in geometry.get("geometries", [])]}

    def walk(node):
        if node and isinstance(node[0], (int, float)):
            return convert(node)
        return [walk(child) for child in node]

    return {**geometry, "coordinates": walk(geometry["coordinates"])}


def to_lonlat(collection: dict) -> dict:
    """
    The file as lon/lat. A file with no crs member, or one naming WGS84, is returned as it is
    (it is not rewritten, so existing data is unchanged). A file in another system is reprojected,
    kept continuous across the antimeridian, and its crs member is set to CRS84.
    Raises UnsupportedCrsError when the named system cannot be understood.
    """
    name = declared_crs(collection)
    if is_wgs84(name):
        return collection

    from pyproj import CRS, Transformer
    from pyproj.exceptions import CRSError

    try:
        source = CRS.from_user_input(_epsg_code(name))
    except (CRSError, UnsupportedCrsError) as error:
        raise UnsupportedCrsError(f"Cannot read the coordinate system {name!r}") from error
    transformer = Transformer.from_crs(source, "EPSG:4326", always_xy=True)

    def convert(position):
        lon, lat = transformer.transform(position[0], position[1])
        return [lon, lat, *position[2:]]

    def project(node: dict) -> dict:
        if node.get("type") == "FeatureCollection":
            return {**node, "features": [project(f) for f in node.get("features", [])]}
        if node.get("type") == "Feature":
            return {**node, "geometry": _map_positions(node.get("geometry"), convert)}
        return _map_positions(node, convert) or node

    projected = project(collection)
    projected["crs"] = {"type": "name", "properties": {"name": CRS84}}
    return make_continuous(projected)
