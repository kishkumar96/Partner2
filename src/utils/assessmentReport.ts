/**
 * The words the post-disaster assessment PDF needs to stand alone: what each figure means, what the results
 * show, what the map shows, and how the figures were made and what they leave out.
 *
 * Everything here is worded from the data the report already has. Where the source data does not say
 * something (the model version, the valuation year), the report says so instead of guessing.
 */
import { readLoss } from '@/utils/lossValue';
import { mapWidthNote } from '@/utils/mapScale';
import { activeCurrency, exchangeRateNote } from '@/utils/displayCurrency';
import { formatCurrency } from '@/utils/formatters';
import { classifiedShare, isUnclassifiedSector } from '@/utils/sectorLoss';

/** Said wherever the source data does not give a value */
export const NOT_STATED = 'Not stated in the source data';

/** What each key figure on page 1 means. The labels match the tiles. */
export const ASSESSMENT_FIGURE_DEFINITIONS: ReadonlyArray<{ label: string; meaning: string }> = [
  {
    label: 'People Exposed',
    meaning:
      'People living in the areas the modelled hazard reached. Exposed is not the same as injured, displaced or in need.',
  },
  {
    label: 'Modelled Damaged Buildings',
    meaning:
      'Buildings the model estimates were damaged. A model estimate, not a count from a damage survey.',
  },
  {
    label: 'Buildings Exposed',
    meaning: 'Buildings in the areas the modelled hazard reached, damaged or not.',
  },
  {
    label: 'Estimated Economic Damage',
    meaning:
      'The modelled loss to the assets in the model, in the currency shown (converted from US dollars; see Currency below). An estimate, not a measured or reported loss.',
  },
  {
    label: 'Evacuation Centres',
    meaning: 'Evacuation centres the data lists in the assessed areas.',
  },
  {
    label: 'Max Modelled Wind (km/h)',
    meaning: 'The strongest modelled wind gust in the assessed areas.',
  },
];

export const ASSESSMENT_LIMITATIONS: readonly string[] = [
  'All figures are model estimates. They have not been checked against a field damage assessment.',
  'They cover only the areas and the assets included in the model run.',
  'A dash (—) means the figure is unavailable. It is never counted as zero.',
];

type Row = Record<string, unknown>;

const regionName = (row: Row): string | null => {
  const name = row.Region ?? row.region_name ?? row.Region_ID;
  return typeof name === 'string' && name.trim() ? name.trim() : null;
};

const percent = (share: number): string => {
  const value = share * 100;
  // A part that is not the whole never rounds to 100%, nor a non-zero part to 0%
  if (value < 100 && value >= 99.5) return 'more than 99%';
  if (value > 0 && value < 0.05) return 'less than 0.1%';
  // 96%, 6%, 0.4%: one decimal only below 10, and never a trailing ".0"
  return value >= 10 ? `${Math.round(value)}%` : `${Number(value.toFixed(1))}%`;
};

/** The areas that have a name: a blank row (the data has one for Vanuatu) is not an area */
export function namedAreaCount(regions: ReadonlyArray<Row>): number {
  return regions.filter(row => regionName(row) !== null).length;
}

/** Plain-language list: "A", "A and B", "A, B and C" */
function listOf(items: string[]): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/**
 * Two to four sentences on what the results show: the areas and sectors with most of the loss, and how much
 * of it has no sector or no figure. Shares are of the known figures only; an unavailable figure is left out,
 * never read as zero.
 */
export function assessmentInterpretation(args: {
  regions: ReadonlyArray<Row>;
  sectors: ReadonlyArray<Row>;
  formatUsd: (value: number) => string;
  /** "province" or "district", for the sentence */
  areaWord?: string;
}): string[] {
  const sentences: string[] = [];
  const area = args.areaWord ?? 'area';

  const knownRegions = args.regions
    .map(row => ({ name: regionName(row), loss: readLoss(row.Total_Loss) }))
    .filter(
      (row): row is { name: string; loss: { status: 'known'; value: number } } =>
        row.name !== null && row.loss.status === 'known'
    )
    .map(row => ({ name: row.name, value: row.loss.value }));
  const regionTotal = knownRegions.reduce((sum, row) => sum + row.value, 0);
  const unavailableRegions = args.regions.filter(
    row => regionName(row) !== null && readLoss(row.Total_Loss).status !== 'known'
  ).length;
  if (regionTotal > 0) {
    const top = [...knownRegions].sort((a, b) => b.value - a.value).slice(0, 3);
    const share = top.reduce((sum, row) => sum + row.value, 0) / regionTotal;
    const named = listOf(top.map(row => `${row.name} (${args.formatUsd(row.value)})`));
    sentences.push(
      top.length === knownRegions.length
        ? `The modelled loss is spread over ${knownRegions.length} ${area}${knownRegions.length === 1 ? '' : 's'}: ${named}.`
        : `${top.length === 1 ? 'One' : top.length === 2 ? 'Two' : 'Three'} of ${knownRegions.length} ${area}s account for ${percent(share)} of the modelled loss: ${named}.`
    );
  }
  if (unavailableRegions > 0) {
    sentences.push(
      `The loss is unavailable for ${unavailableRegions} ${area}${unavailableRegions === 1 ? '' : 's'}; ${unavailableRegions === 1 ? 'it is' : 'they are'} left out of these shares, not counted as zero.`
    );
  }

  const sectorRows = args.sectors.map(row => ({ sector: row.Sector, loss: row.Total_Loss }));
  const classified = classifiedShare(sectorRows);
  if (classified.total !== null && classified.total > 0) {
    const known = args.sectors
      .filter(row => !isUnclassifiedSector(row.Sector))
      .map(row => ({ name: String(row.Sector).trim(), loss: readLoss(row.Total_Loss) }))
      .filter(row => row.loss.status === 'known' && row.loss.value > 0)
      .map(row => ({ name: row.name, value: (row.loss as { value: number }).value }))
      .sort((a, b) => b.value - a.value)
      .slice(0, 2);
    if (known.length > 0) {
      sentences.push(
        `Among sectors, the largest modelled losses are in ${listOf(
          known.map(
            row => `${row.name} (${percent(row.value / classified.total!)} of the modelled loss)`
          )
        )}.`
      );
    }
    if (classified.share !== null && classified.share >= 0.05) {
      sentences.push(
        `${percent(classified.share)} of the modelled loss has no recognised sector (given as Unknown or not given), so the sector split describes only the remaining ${percent(1 - classified.share)}.`
      );
    }
  }
  return sentences;
}

/** One line under the map on page 1: what the map shows; the full key is on the explanation page */
export function assessmentMapCaption(
  country: string,
  mapStyle: 'loss' | 'wind' | undefined,
  widthKm?: number | null
): string {
  const what =
    mapStyle === 'wind' ? 'Modelled maximum wind by area' : 'Modelled economic damage by area';
  const scale = mapWidthNote(widthKm);
  return `Fig. 1: ${what}, ${country}.${scale ? ` ${scale}` : ''} Map key and coverage: see "About these figures".`;
}

/** The map key, in words, for the explanation page */
export function assessmentMapKey(mapStyle: 'loss' | 'wind' | undefined): string[] {
  const shading =
    mapStyle === 'wind'
      ? 'Area shading: the strongest modelled wind in each area, from pale grey (below tropical-storm strength) through blue, yellow and peach to red and purple (strongest).'
      : 'Area shading: the modelled economic damage in each area, from green (smallest) through yellow and peach to red (largest). A barely tinted area has a recorded loss of ' +
        formatCurrency(0) +
        '; a grey area has no loss figure.';
  return [
    shading,
    'Other symbols, where shown: rings mark the hardest-hit areas; a purple line with dots is the cyclone track; clusters and points are modelled damaged buildings; coloured lines are modelled damaged roads.',
    'Coverage: only the areas in the model run are shaded. Unshaded land was not assessed.',
  ];
}

export interface AssessmentMeta {
  eventName: string;
  eventDate?: string | null;
  dataSource?: string | null;
  modelRunDate?: string | null;
  modelVersion?: string | null;
  valuationYear?: string | null;
  areaCount?: number | null;
  areaWord?: string;
  country: string;
  generated: string;
}

/** "US dollars", or the local currency with the rate it was converted at */
function currencyRowValue(): string {
  const currency = activeCurrency();
  return currency.isUsd
    ? 'US dollars'
    : `${currency.name} (${currency.code}), converted from US dollars: ${exchangeRateNote(currency)}`;
}

/** The method box: each line says the value, or that the source data does not state it */
export function assessmentMethodRows(
  meta: AssessmentMeta
): Array<{ label: string; value: string }> {
  const given = (value: string | null | undefined) =>
    typeof value === 'string' && value.trim() ? value.trim() : NOT_STATED;
  const coverage =
    meta.areaCount && meta.areaCount > 0
      ? `${meta.areaCount} ${meta.areaWord ?? 'area'}${meta.areaCount === 1 ? '' : 's'} of ${meta.country} in the model run`
      : NOT_STATED;
  return [
    { label: 'Event', value: given(meta.eventName) },
    { label: 'Event date', value: given(meta.eventDate) },
    { label: 'Data source', value: given(meta.dataSource) },
    { label: 'Model run date', value: given(meta.modelRunDate) },
    { label: 'Model and version', value: given(meta.modelVersion) },
    { label: 'Valuation year', value: given(meta.valuationYear) },
    { label: 'Currency', value: currencyRowValue() },
    { label: 'Coverage', value: coverage },
    { label: 'Report generated', value: meta.generated },
  ];
}
