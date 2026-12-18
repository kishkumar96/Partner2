# Track sources: RSMC and national met services (TC03)

## What works now

- **Any agency's track can be run.** A track posted to `partner_api/v1/cyclone_track/` with its
  `issued_agency` (e.g. `"VMGD"`) queues runs like an RSMC track does (`model/queueing.py`). The RiskScape
  import (`ingest_riskscape_run`, `model_run/import/`) reads `issued_agency` from the track and records
  "RSMC" when the track names none.
- **Two agencies, one advisory time.** Both tracks have the same advisory name (`2026101818_Wati`); the import
  now tells them apart by agency, so the second is no longer taken for the first.
- **The dashboard names the agency** everywhere a forecast is shown or exported: the advisory list ("track by
  RSMC Nadi", or per advisory when a storm has tracks from more than one agency), the event picker, the status
  line under the header ("track issued 5 Dec 11:00 UTC+11 by RSMC Nadi"), the forecast details, the forecast
  brief and the assessment PDF ("Track issued by"), and the forecast CSV (`forecast_track_issued_by`). Where
  the data has no agency it says "not recorded", never "Partner API".
- Agency codes shown with a full name: `RSMC`/`FMS` → RSMC Nadi, `VMGD` → Vanuatu Meteorology and Geo-hazards
  Department (`src/utils/partnerEvents.ts`). Any other code is shown as written; add names there.

## Choosing and comparing

When one storm has tracks from two agencies, the advisory list shows every advisory with its agency, so a
user can open either. Both forecasts' figures can be compared by switching between them; drawing both tracks
on the map at once is not built.

## Open questions (from the task)

1. Which national met services have a machine-readable track feed, and in what format? Their tracks are
   posted the same way as RSMC tracks once someone (or a fetcher) has them.
2. The default source per country. Today the newest advisory opens, whichever agency issued it; a
   per-country default would pick between two advisories issued at the same time.
3. Whether to draw both tracks at once, and what to say when they differ by more than a set distance.
