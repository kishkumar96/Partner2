# Currency and time display

Country pages default to local currency and civil time. USD and UTC are available in Tools. Source model values and `_usd` CSV columns remain USD.

A country page requests the latest available USD reference rate through `/api/exchange-rate`, cached for one hour. The provider is [Frankfurter v2](https://frankfurter.dev/). Its combined-provider reference rate is not labelled as the country's central-bank rate. Each quote retains its actual publication date; the four currencies need not have the same date.

Tools → Exchange rate offers latest available, a chosen historical date, or manual entry. Manual entry requires a positive number of local units per USD, publication date and source. The choice applies to this visit's country page and resets when leaving it. A late automatic response does not replace a user's selection. The rate and date are printed in reports. A historical request may return an earlier observation; the actual date is displayed.

If a lookup fails, the current selection remains. On initial load, a dated fallback in `config/countries/*.json` is used until the API succeeds. Those fallbacks were read from Frankfurter on 17 December 2026 and are labelled as configured fallbacks. Refresh them through config generation when needed; they are not country-approved official rates.

The API supports only VUV, WST, TOP and NZD with USD as base. It validates provider output, bounds the request to ten seconds and does not accept an arbitrary upstream URL. Currency conversion does not adjust inflation or change model valuation dates.
