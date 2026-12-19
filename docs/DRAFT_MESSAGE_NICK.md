# Draft message to Nick: gaps in the saved Track Uncertainty polygon

Not sent. For the project lead to review and send.

> Hi Nick, Tim said you could help while he is away. We have a question about the Track Uncertainty polygon for TC Xavier, forecast issued 2026-11-16 12:00 UTC (the input is cyclone_track 228).
>
> The saved output (WGS84 GeoJSON) is one MultiPolygon in three parts. With the longitudes made continuous across 180° it covers about 168.6 square degrees, and there are two wedge-shaped gaps of about 5.2 and 3.7 square degrees (about 5% of the shape). The main part touches the other two only at points. The gaps are in the saved file itself, not only when it is reprojected to EPSG:3832 in QGIS.
>
> Could you check two things?
>
> 1. Where in the model is the polygon split at 180°, and could that step be leaving the gaps?
> 2. Are the Track Uncertainty exposure figures sampled from the polygon in EPSG:3832 before that step, or from the saved one? Tim expected before, and suggested testing it.
>
> One way to test: run the same sampling on a dateline-continuous polygon and compare the figures. Happy to send the file and our measurements.

Basis: `GEOJSON_CRS_AND_DATELINE.md`. The cause of the gaps is not known and the message does not propose one.
