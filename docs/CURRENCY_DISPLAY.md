# Currency and time display

Country pages default to local currency and civil time. USD and UTC are available in Tools. Source model values and `_usd` CSV columns remain USD.

A country page requests the latest available USD reference rate through `/api/exchange-rate`, cached for one hour. The provider is [Frankfurter v2](https://frankfurter.dev/). Its combined-provider reference rate is not labelled as the country's central-bank rate. Each quote retains its actual publication date; the four currencies need not have the same date.

Tools → Exchange rate offers latest available, a chosen historical date, or manual entry. Manual entry requires a positive number of local units per USD, publication date and source. The choice applies to this visit's country page and resets when leaving it. A late automatic response does not replace a user's selection. The rate and date are printed in reports. A historical request may return an earlier observation; the actual date is displayed.

If a lookup fails, the current selection remains. On initial load, a dated fallback in `config/countries/*.json` is used until the API succeeds. Those fallbacks were read from Frankfurter on 17 December 2026 and are labelled as configured fallbacks. Refresh them through config generation when needed; they are not country-approved official rates.

The API supports only VUV, WST, TOP and NZD with USD as base. It validates provider output, bounds the request to ten seconds and does not accept an arbitrary upstream URL. Currency conversion does not adjust inflation or change model valuation dates.

## Inflation adjustment (TC09)

A past event's money can be shown in the latest year's prices. Tools → "Show values in 2025 prices" appears
on a Post-disaster or Historical Events view when the country's currency is shown and the country has a price
index covering the event's year. Forecasts (today's asset values), planning scenarios (no event year) and
US dollars are never adjusted.

- **Index:** `priceIndex` in `config/countries/<slug>.json`: the consumer price index (2010 = 100) from the
  World Bank (World Development Indicators, FP.CPI.TOTL), copied on 18 Dec 2026, latest year 2025. Vanuatu,
  Samoa and Tonga have one. The World Bank has no series for the Cook Islands, so it has none and shows no
  toggle; add its own index (Cook Islands Statistics Office) to enable it.
- **Method:** amount in the country's currency (US dollars × exchange rate) × index(latest year) ÷
  index(event year). Adjusting before or after conversion gives the same number, because both are
  multiplications; what matters is which index is used, and this uses the country's own.
- **Price year:** the data does not state the year its values are priced in, so the event's year is taken
  for it. The legend and the damage figure show the year ("VUV, 2023 prices"); the PDF's currency line says
  which year, and that it was taken from the event.
- **CSV:** stays in US dollars as modelled (columns ending `_usd`), with the event date, so nothing in a
  data export is adjusted.
- **Open:** each country to confirm the index and its source, and whether the event year is the right price
  year for its data.
