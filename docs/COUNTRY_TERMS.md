# Country terms (TC06)

Each country page uses that country's own words for its areas, and can use its own names for sectors and
hazards. The words live in `config/countries/<slug>.json` under `terminology`; run `npm run config:generate`
after changing them.

```json
"terminology": {
  "focusAreaSingular": "Area council",
  "focusAreaPlural": "Area councils",
  "broaderAreaSingular": "Province",
  "broaderAreaPlural": "Provinces",
  "nationalLabel": "National",
  "sectors": { "Emergency management": "Disaster management" },
  "hazards": { "tropical-cyclone": "Tropical cyclone" },
  "status": "proposed",
  "approvedBy": "NDMO focal point, 2027-01-15"
}
```

- `focusArea*` is the finer level (the map's areas), `broaderArea*` the level the summary tables use. Where a
  country has only one level, both are the same word.
- `sectors` and `hazards` map an id to the name shown; anything not listed keeps its standard name. Ids are
  in `src/data/vanuatuHazards.ts` (`vanuatuSectors`, `vanuatuHazards`).
- `status` is `proposed` until the country's focal point approves the terms; then set `approved` and
  `approvedBy`.

## Current terms (all proposed, December 2026)

| Country | Finer areas | Summary areas | Why |
|---|---|---|---|
| Vanuatu | Area councils | Provinces | The finer areas in the data are area councils (Gaua, Vanua Lava, Torres); the table rows are the six provinces. Was "Districts". |
| Samoa | Districts | Districts | Unchanged. |
| Tonga | Divisions | Divisions | The tables have five areas, which matches Tonga's five divisions (Tongatapu, Vava'u, Ha'apai, 'Eua, Ongo Niua); the area names were not checked against the data. Was "Districts". |
| Cook Islands | Islands | Islands | The 13 areas are islands (Aitutaki, Manihiki, Nassau, Pukapuka, ...). Was "Regions". |

No country has its own sector or hazard names yet.

## To confirm with each focal point

1. The area words above, singular and plural.
2. Any sector or hazard names the country uses differently (for example "Disaster management" for
   "Emergency management").
3. Wording that was unclear in review: "priorities unverified" now reads "priorities may be out of date"
   (the response priorities were worked out for an advisory more than 24 hours old, or of unknown age).
