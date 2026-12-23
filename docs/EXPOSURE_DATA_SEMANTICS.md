# Exposure data semantics: known zero, missing, invalid, not applicable (TD-016)

Status: implemented 2026-12-03 on `agent/claude/p0-correctness`. This note is the data contract the code follows.
It is an engineering decision made with the project's reviewer; it has not yet been checked against the REF
authors' own definition of their tables, which is listed as an open question below.

## The problem

Before this change every exposure figure was read with `num(value)`, which turned a missing column, a blank cell,
`null`, `NaN` and junk text into `0`. A region whose health-facility column was absent therefore read "0 health
facilities exposed", the same as a region where REF measured none. For a decision-support tool that is false
certainty: absence of data was presented as absence of exposure, and the priority rules, the totals and the
exports all inherited it.

## What the real data looks like (audited 2026-12-03, read-only, from the shared API)

22 REF tables from the Cook Islands and Samoa runs (regional summary 6, total exposed by country 5, total by wind
speed 5, total by track distance 6; 2,985 exposure cells in all), plus the 198 features of the regional-impacts
layers:

- **No exposure measure was blank, negative, NaN or non-numeric** in any table. Every column set was identical
  across runs.
- The only blank cells were the wind-speed columns (`Min/Max_WindSpeed_*`) of regions with no wind, which is
  legitimate ("no wind here") and was already read as `null`.
- REF spells "Facilities" as `Health_Facilties` in every table. The reader accepts both spellings; any other
  rename would have read as 0.
- **A zero can also mean "not in the inventory".** Cook Islands runs report `Health_Facilties` as 0 in every
  column of all 31 runs on the shared API (checked 2026-12-22), while every Samoa and Tonga run counts some and
  Cook Islands runs do count schools and evacuation centres. So the Cook Islands inventory has no health
  facilities, and its 0 is unknown, not zero. `NOT_IN_INVENTORY` (`src/utils/forecastExposure.ts`) lists such
  measures per country; they read as `null` with reason `not-in-inventory` and show "No data". Remove the entry
  when the inventory gains them.

So the defect is **latent**: nothing in today's data triggers it. What would: a partial or interrupted upload, a
renamed or dropped column, a future REF version, a table joined from another source. Those are exactly the cases
where a wrong "0" is most dangerous, because nothing else warns anyone.

## The semantics

| Input                                                                             | Meaning                   | Value      | `status`       |
| --------------------------------------------------------------------------------- | ------------------------- | ---------- | -------------- |
| a finite number `0`                                                               | known zero exposure       | `0`        | known          |
| a finite number `> 0` (or numeric text, with thousands separators)                | known exposure            | the number | known          |
| column absent, `null`, `undefined`, empty or blank text                           | unavailable               | `null`     | missing        |
| `NaN`, `±Infinity`, text that is not a number, a boolean or object                | invalid                   | `null`     | invalid        |
| a negative number (a population, asset count, length or value cannot be negative) | invalid                   | `null`     | invalid        |
| the text `n/a`, `na` or `not applicable` (any case)                               | explicitly not applicable | `null`     | not-applicable |

Rules that follow:

1. **`null` is never shown as `0`.** Tables, panels and exports print `—` (a dash) for missing and invalid values
   and `n/a` for not-applicable ones; a known zero prints `0`. `formatMeasure` is the one formatter for this.
2. **The reason is kept.** Each area carries `quality`, a map from a measure (`exposed.healthFacilities`,
   `populationInFloodplains`, …) to `missing | invalid | not-applicable`, so a table cell can say why it is a dash.
3. **Nothing is guessed.** No default, no neighbour value, no previous advisory is substituted.
4. **Aggregates disclose their coverage.** The sum of 300, 200 and an unavailable value is "500 across 2 of 3
   areas (1 unavailable)", never an unqualified 500. `sumMeasures` returns the total, how many areas were
   assessed and how many were not, and every place that adds areas up uses it.
5. **A total taken from REF's own national row is not a sum.** REF's national row is REF's figure for the country
   and is shown as it is; only dashboard-made sums carry coverage.
6. **Operational priority** (see `responsePriority.ts`): a rule that needs an unavailable value cannot be checked,
   and its result is _unknown_, not "not met". Known evidence still decides what it can:
   - a Red rule that is met stays Red whatever else is unavailable;
   - an Amber area with a Red rule that could not be checked is "at least Amber", marked incomplete;
   - an area where nothing is met but some Red or Amber rule could not be checked is **unknown (Grey)**, never
     Green;
   - Green means every enabled rule was checked and none was met.
     A condition that is known to fail settles its rule as not met even if another value in it is unavailable.
7. **Wind** is a measure too, and REF's convention matters. In real tables REF writes a **blank** `Overall_Winds`
   (and blank wind speeds) for an area with no wind: 10 of the 13 Cook Islands regions in a Xavier run, always
   beside known zeros. So a blank band is read as "Not exposed" **only when the same row reports nothing exposed**
   (population and buildings both known zero). A blank band beside real exposure, or beside an unavailable count,
   is unknown (`null`), and so is a band label this version does not recognise. This was found by checking the
   real data: the first draft read every blank as unknown, which would have turned every quiet region grey.

## The pipeline, and what changed at each stage

| Stage                    | File                                              | Before                                | After                                                                                         |
| ------------------------ | ------------------------------------------------- | ------------------------------------- | --------------------------------------------------------------------------------------------- |
| Ingestion of one REF row | `forecastExposure.ts` `toArea`, `totalsFrom`      | `num()`: anything unreadable became 0 | `readMeasure()`: `{value, status}`; values are `number \| null`; `quality` records the reason |
| Ingestion of band rows   | `buildForecastExposure` (wind and distance bands) | same                                  | same, per band                                                                                |
| Facility rows            | `toFacilities`                                    | counts, not measures                  | unchanged (a facility either is in the file or is not)                                        |
| Priority inputs          | `responsePriority.ts` `areaMetrics`               | numbers                               | `number \| null`; unavailable stays `null`                                                    |
| Priority rules           | `evaluateRule`, `evaluateArea`                    | met / not met                         | met / not met / unknown (TD-017 and TD-016 share this)                                        |
| Panels and tables        | `ForecastExposurePanels`, `ResponsePriorityPanel` | printed `0`                           | print `—` / `n/a`, with the reason as a tooltip                                               |
| Headline sentences       | `forecastInsight.ts`                              | "about 0 people"                      | say the figure is unavailable; never "no one"                                                 |
| Briefing and CSV         | `forecastBriefing.ts`, `forecastBrief.ts`         | `0`                                   | `—` in the brief; an empty cell (not `0`) in the CSV, plus a `Data_Quality` note              |
| Timeline and comparison  | `forecastTimeline.ts`, `forecastComparison.ts`    | arithmetic on 0                       | a change is computed only between two known values; otherwise "not comparable"                |
| Map shading              | `windDangerColor` (band label, not a measure)     | n/a                                   | unchanged; a missing wind band renders as the neutral "unknown" colour                        |

Each of these was found by changing the types to `number | null` and fixing every compiler error (59 across 8
production files at the start), so nothing that does arithmetic on an exposure measure was missed. What the
compiler cannot see (values passed as `unknown`, or read from GeoJSON properties directly) was audited by search.

## Not changed on purpose

- **Loss and damage tables** (post-disaster assessment, scenarios) use different readers and are outside this
  change. They have the same shape of problem and should be audited next.
- **REF's own national totals** are taken as given.
- **Facility lists** are lists, not measures.

## Open questions for the project (not resolved here)

1. Does REF ever write an explicit marker for "not applicable"? None appears in today's tables; `n/a`, `na` and
   `not applicable` are accepted in case it does. If REF uses another marker (`-`, `NA`, `null` as text), say so.
2. ~~Is a blank `Overall_Winds` meant to mean "no wind"?~~ Answered by the real tables: yes, in an area with nothing
   exposed (rule 7). Still to confirm with the REF authors: whether a blank beside real exposure can occur, and
   what it should mean.
3. Should a region whose exposure is entirely unavailable be listed in the exposure table at all, or only counted
   in the coverage line? Today it is listed, with dashes.
