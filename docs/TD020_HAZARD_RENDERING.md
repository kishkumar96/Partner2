# TD-020: hazard scenario layer rendering

Fixed in `b914c1e`, merged locally as `7952249`. Checked 2026-12-04. Not pushed or deployed.

## Cause

In each `probabilistic/{combined,tc,swell}/depth` array, four spatial tiles hold no finite value in the
source store and were never uploaded (48 of 192 chunks per array). The bucket's 404 carries no CORS
header, so a browser reports a failed request and the whole layer failed.

## Behaviour now

| Condition | Result |
| --- | --- |
| Declared empty tile fails or answers 404 | read as no data (NaN) |
| Any other depth chunk missing, blocked, refused, corrupt or wrongly sized | error shown |
| Dropped connection or HTTP 429/503 | retried, then error |

The declared tiles are listed in `src/utils/hazardEmptyChunks.ts`. Check the source again whenever the
catalogue is regenerated.

## Verification

- 78 depth planes read from the live bucket equal the source: all 72 probabilistic planes, and the first
  and last plane of historical, synthetic and swell-driven.
- 48 point readings (36 wet, 12 without data) through the depth probe equal the source, across all six
  products. Positions came from the source georeference, converted with pyproj.
- Production build, Chromium, Cook Islands: all six products (three probabilistic, synthetic cyclones,
  historical cyclones, historical swell) at the default selection and at 1 m with the last return period
  or event; "Show on map" off and on in both modes. No error banner and no unexpected failed request.
  These checks read the page and the network; they do not compare screen pixels with the source.
- Blocking a tile that does hold data brings the error banner back.
- Jest 2,058 passed, 8 skipped.

Not checked: the live site, phones, dark and satellite basemaps.

## Open question for the hazard modellers

The source marks cells without a depth as NaN, and the dashboard reads NaN as "No flooding modelled
here". Does NaN always mean dry, or can it also mean not modelled? This predates TD-020.

## Deferred to the cartography and performance work

- Phone performance with about 51,000 building points.
- Dark and satellite basemap compatibility.
- Map layer ordering.
- CORS headers on the bucket's 404 responses would remove the four expected console errors.
