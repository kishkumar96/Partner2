import { advisoryAge } from './forecastBriefing';
import { windBandShortLabel } from './windScale';
import { COUNTRY_TIME_ZONES, timeZoneName } from './trackTimeLabels';
import type { CountryCode } from '@/types/thredds';
import { activeCurrency, currencyStatement, moneyPrefix, toDisplayAmount } from './displayCurrency';
import { reportGuide, type ReportGuide } from './reportGuide';
import { mapWidthNote } from './mapScale';
import { getReportContact } from '@/config/registry';
import {
  WIND_DANGER_ORDER,
  isExposedDanger,
  type ExposureArea,
  type ForecastExposure,
} from './forecastExposure';
import { isAdvisoryStale, type PriorityLevel, type PriorityResult } from './responsePriority';

/**
 * The content of the Rapid Exposure Forecast operational brief (two pages and a reading guide, an
 * A4 PDF): what it says, already formatted, so the template only lays it out
 * and the wording can be tested. It says "not recorded" for anything the data
 * does not carry rather than leaving a gap or implying certainty.
 */

export interface ForecastBriefInput {
  exposure: ForecastExposure;
  countryName: string;
  /** For the country's own time next to UTC. Without it the brief is in UTC only. */
  countryCode?: CountryCode;
  eventName: string;
  /** Advisory issue time (ISO) */
  issuedAt?: string;
  /** First to last forecast-track time in UTC, from the run's own track (`forecastWindowLabel`); absent when the track has no times */
  forecastWindow?: string | null;
  /** The run's identifier, e.g. 2026111818_Xavier, for traceability */
  advisoryId?: string;
  runCompletedAt?: string;
  /** The run's status as the API reports it, e.g. "complete", "superseded" */
  modelRunStatus?: string;
  /** What the map shows, e.g. "Wind swaths · Facilities" */
  layerSummary: string;
  priority: {
    results: PriorityResult[];
    counts: Record<PriorityLevel, number>;
    isCustom: boolean;
    staleAfterHours: number;
    ageHours: number | null;
    /** What was wrong with the saved thresholds, in words, so a printed brief says so */
    issues?: string[];
  } | null;
  areaLabel: string;
  /** What the run's coarser exposure table is by, e.g. "provinces" */
  regionLabel: string;
  generatedAt: Date;
  dashboardUrl?: string;
  /** Who issued the track the run used, when the data says (TC03, TC18) */
  trackAgency?: string | null;
  /** East-west width of the printed map, for its caption (the canvas grab has no scale bar) */
  mapWidthKm?: number | null;
}

export interface BriefFreshness {
  kind: 'superseded' | 'old' | 'unknown' | 'latest-known';
  text: string;
}

export interface ForecastBriefModel {
  kicker: string;
  heading: string;
  timesLine: string;
  /** "Forecast window: …" or "not recorded": the span the track covers, not a validity period */
  windowLine: string;
  freshness: BriefFreshness;
  mapCaption: string;
  /** Printed directly under the map and in each page footer */
  disclaimer: string;
  headline: Array<{ label: string; value: string }>;
  priorities: {
    show: boolean;
    heading: string;
    preliminary: string;
    rows: Array<{ level: PriorityLevel; text: string }>;
    overflow: string | null;
    /** The Red areas page 1 had no room for, with their people exposed, for page 2 */
    otherRed: { heading: string; text: string } | null;
    summary: string;
    unverified: string | null;
    thresholds: string;
  };
  operationalNote: string;
  areaTable: { title: string; headers: string[]; rows: string[][]; note?: string };
  windTable: { title: string; headers: string[]; rows: string[][] };
  context: string[];
  dashboardUrl: string | null;
  /** Page 3, "Reading this report": what it is, what it leaves out, a glossary and a contact (TC18) */
  guide: ReportGuide;
}

const NOT_RECORDED = 'not recorded';

const int = (n: number) => Math.round(n).toLocaleString('en-US');
/** A measure for print: a dash when unavailable, never 0 (TD-016) */
const measure = (n: number | null | undefined) => (n === null || n === undefined ? '—' : int(n));

/** A US-dollar amount in the active display currency (the country's own by default, TC08) */
function compactUsd(usd: number): string {
  const currency = activeCurrency();
  const prefix = moneyPrefix(currency, 'US$');
  const n = toDisplayAmount(usd, currency);
  if (n >= 1e9) return `${prefix}${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `${prefix}${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${prefix}${(n / 1e3).toFixed(0)}K`;
  return `${prefix}${int(n)}`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "08 Apr 2026 12:00 UTC" (date only when the time is unknown) */
export function formatUtc(value: string | Date | undefined): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const day = `${String(date.getUTCDate()).padStart(2, '0')} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
  const dateOnly = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
  return dateOnly
    ? day
    : `${day} ${String(date.getUTCHours()).padStart(2, '0')}:${String(date.getUTCMinutes()).padStart(2, '0')} UTC`;
}

const shortName = (name: string) => name.replace(/^Tropical Cyclone\s+/i, 'TC ').trim();

const shortWind = (winds: string | null) => (winds ? windBandShortLabel(winds) : '–');

const LEVEL_LABEL: Record<PriorityLevel, string> = {
  red: 'RED',
  amber: 'AMBER',
  green: 'GREEN',
  grey: 'GREY',
};

/**
 * What an export says about how old the advisory is, from the one shared age rule. The brief, the map PNG and
 * anything else that leaves the dashboard use this, so they cannot disagree. Age alone never says the storm is
 * active or the forecast valid: it says what the dashboard has received and when.
 */
export function advisoryFreshness(
  issuedAt: string | undefined,
  nowMs: number,
  modelRunStatus?: string
): BriefFreshness {
  const status = (modelRunStatus ?? '').toLowerCase();
  const age = advisoryAge(issuedAt, nowMs);
  if (status === 'superseded') {
    return {
      kind: 'superseded',
      text: 'SUPERSEDED: a newer advisory exists. Do not act on this brief.',
    };
  }
  if (!age) {
    return {
      kind: 'unknown',
      text: 'ADVISORY TIME NOT RECORDED: confirm this is the latest advisory.',
    };
  }
  if (age.stale) {
    return {
      kind: 'old',
      text: `ADVISORY ISSUED ${age.label.toUpperCase()}: a newer advisory may be available; check before acting.`,
    };
  }
  return {
    kind: 'latest-known',
    text: `Latest advisory known to this dashboard, issued ${age.label}.`,
  };
}

function freshnessOf(input: ForecastBriefInput): BriefFreshness {
  return advisoryFreshness(input.issuedAt, input.generatedAt.getTime(), input.modelRunStatus);
}

/**
 * " · 08:00 Wed 18 Nov Cook Islands time (UTC-10)": the advisory time as the country's own officers read it, with
 * the weekday (across the dateline a day is easy to get wrong). Empty without a country, or a time that is not one.
 */
function localTimeNote(
  issuedAt: string | undefined,
  countryCode: CountryCode | undefined,
  countryName: string
): string {
  const date = issuedAt ? new Date(issuedAt) : null;
  if (!date || Number.isNaN(date.getTime()) || !countryCode) return '';
  const timeZone = COUNTRY_TIME_ZONES[countryCode];
  if (!timeZone) return '';
  try {
    const parts = Object.fromEntries(
      new Intl.DateTimeFormat('en-GB', {
        timeZone,
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      })
        .formatToParts(date)
        .map(part => [part.type, part.value])
    );
    const zone = timeZoneName('local', countryCode, date);
    return ` · ${parts.hour}:${parts.minute} ${parts.weekday} ${parts.day} ${parts.month} ${countryName} time (${zone})`;
  } catch {
    return '';
  }
}

function areaRow(area: ExposureArea): string[] {
  return [
    area.name,
    shortWind(area.overallWinds),
    measure(area.exposed.population),
    measure(area.exposed.buildings),
    measure(area.exposed.healthFacilities),
    measure(area.populationInFloodplains),
  ];
}

/** One wording for the window wherever it is printed; never invents one when the track has no times */
export function forecastWindowLine(window: string | null | undefined): string {
  return `Forecast window: ${window ?? NOT_RECORDED}`;
}

export function buildForecastBrief(input: ForecastBriefInput): ForecastBriefModel {
  const { exposure } = input;
  const national = exposure.national;
  const issued = formatUtc(input.issuedAt);
  const generated = formatUtc(input.generatedAt) ?? '';
  const totals = national?.exposed;

  const priorityRows = (() => {
    if (!input.priority) return [] as Array<{ level: PriorityLevel; text: string }>;
    const byUnderlying = (level: PriorityResult['underlyingLevel']) =>
      input.priority!.results.filter(r => r.underlyingLevel === level);
    // An unavailable measure prints as a dash, never as 0 (TD-016)
    const measure = (n: number | null) => (n === null ? '—' : int(n));
    const describe = (r: PriorityResult) =>
      `${r.name}: ${measure(r.metrics.people)} people · ${measure(r.metrics.healthFacilities)} health · ${measure(r.metrics.evacuationCentres)} evacuation centres · ${shortWind(
        r.metrics.windBand !== null && r.metrics.windBand >= 0
          ? (WIND_DANGER_ORDER[r.metrics.windBand] ?? null)
          : null
      )}${r.incomplete ? ' · incomplete' : ''}`;
    const rows: Array<{ level: PriorityLevel; text: string }> = [];
    byUnderlying('red')
      .slice(0, 5)
      .forEach(r => rows.push({ level: 'red', text: describe(r) }));
    const amber = byUnderlying('amber');
    if (amber.length > 0) {
      rows.push({
        level: 'amber',
        text: `${amber.length} ${amber.length === 1 ? 'area' : 'areas'} to prepare: ${amber
          .slice(0, 3)
          .map(r => r.name)
          .join(', ')}${amber.length > 3 ? ' and others' : ''}`,
      });
    }
    const unknown = byUnderlying('unknown');
    if (unknown.length > 0) {
      rows.push({
        level: 'grey',
        text: `${unknown.length} ${unknown.length === 1 ? 'area' : 'areas'} cannot be classified from what is known (not Green): ${unknown
          .slice(0, 3)
          .map(r => r.name)
          .join(', ')}${unknown.length > 3 ? ' and others' : ''}`,
      });
    }
    const green = byUnderlying('green');
    if (green.length > 0) {
      rows.push({
        level: 'green',
        text: `${green.length} ${green.length === 1 ? 'area' : 'areas'}: monitor advisories`,
      });
    }
    return rows;
  })();

  const redCount = input.priority?.results.filter(r => r.underlyingLevel === 'red').length ?? 0;
  const stale =
    !!input.priority &&
    isAdvisoryStale(input.priority.ageHours, { staleAfterHours: input.priority.staleAfterHours });

  const areas = [...exposure.regions].sort(
    (a, b) => (b.exposed.population ?? -1) - (a.exposed.population ?? -1)
  );
  const exposedBands = exposure.byWindDanger.filter(band => isExposedDanger(band.label));
  // The table is for areas that matter: under forecast winds, or inside the track's uncertainty. A dozen rows of
  // zeros push the decision context down and bury the two that are not zero; the rest are counted in one line.
  // Only an area that is KNOWN to be quiet is left out: all three counts known and zero, and no wind band (REF
  // leaves the band blank for an area with no wind) or "Not exposed". An area with an unavailable figure stays
  // in the table, with dashes: it cannot be called quiet.
  const mattersForBrief = (area: ExposureArea) =>
    !(
      area.exposed.population === 0 &&
      area.exposed.buildings === 0 &&
      area.populationInTrackUncertainty === 0 &&
      (!area.overallWinds || area.overallWinds === 'Not exposed')
    );
  const tableAreas = areas.filter(mattersForBrief);
  const quietAreas = areas.length - tableAreas.length;

  const trackSource =
    exposure.layers.cycloneTrackSource === 'run'
      ? 'Rapid Exposure Forecast input track (the exact track used for this run)'
      : exposure.layers.cycloneTrackSource === 'event'
        ? 'Forecast track linked to this event (the run kept no copy of its own)'
        : 'No forecast track available';

  return {
    kicker: 'RAPID EXPOSURE FORECAST · OPERATIONAL BRIEF',
    heading: `${shortName(input.eventName)} · ${input.countryName}`,
    windowLine: forecastWindowLine(input.forecastWindow),
    timesLine: `${issued ? `Advisory issued: ${issued}${localTimeNote(input.issuedAt, input.countryCode, input.countryName)}` : 'Advisory issue time not recorded'} · Generated: ${generated}`,
    freshness: freshnessOf(input),
    mapCaption: `Forecast wind exposure. Map shows: ${input.layerSummary}. Track: ${trackSource}.${
      mapWidthNote(input.mapWidthKm) ? ` ${mapWidthNote(input.mapWidthKm)}` : ''
    }`,
    disclaimer:
      'Exposure forecast, not a damage estimate. Exposure is not a probability of damage or casualty.',
    headline: [
      { label: 'People exposed', value: measure(totals?.population) },
      { label: 'Buildings in forecast wind zones', value: measure(totals?.buildings) },
      {
        label: 'Building value potentially exposed',
        value:
          totals?.buildingValue === null || totals?.buildingValue === undefined
            ? '—'
            : compactUsd(totals.buildingValue),
      },
      { label: 'Health facilities', value: measure(totals?.healthFacilities) },
      { label: 'Schools', value: measure(totals?.schools) },
      { label: 'Evacuation centres', value: measure(totals?.evacuationCentres) },
    ],
    priorities: {
      show: !!input.priority && priorityRows.length > 0,
      heading: 'RESPONSE PRIORITIES',
      preliminary:
        'Operational priority (preliminary). Supports decisions; does not declare an emergency.',
      rows: priorityRows,
      overflow:
        redCount > 5
          ? `${redCount - 5} more Red ${redCount - 5 === 1 ? 'area' : 'areas'} listed on page 2`
          : null,
      otherRed:
        redCount > 5
          ? {
              heading: `OTHER RED AREAS (${redCount - 5})`,
              text: input
                .priority!.results.filter(r => r.underlyingLevel === 'red')
                .slice(5)
                .map(
                  r =>
                    `${r.name} (${r.metrics.people === null ? '—' : int(r.metrics.people)} people)`
                )
                .join(' · '),
            }
          : null,
      summary: input.priority
        ? `By ${input.areaLabel}: ${redCount} Red · ${
            input.priority.results.filter(r => r.underlyingLevel === 'amber').length
          } Amber · ${input.priority.results.filter(r => r.underlyingLevel === 'green').length} Green${
            input.priority.results.some(r => r.underlyingLevel === 'unknown')
              ? ` · ${input.priority.results.filter(r => r.underlyingLevel === 'unknown').length} Unknown`
              : ''
          }`
        : '',
      unverified:
        [
          stale
            ? 'Advisory too old to act on: these are the rules’ reading, shown for reference (priorities may be out of date).'
            : null,
          input.priority?.issues && input.priority.issues.length > 0
            ? `Some thresholds were not valid and were not used as written (${input.priority.issues.join('; ')}): areas they could change are unverified, not Green.`
            : null,
        ]
          .filter(Boolean)
          .join(' ') || null,
      thresholds: input.priority?.isCustom
        ? `Thresholds: custom for ${input.countryName}`
        : `Thresholds: starting defaults (not reviewed for ${input.countryName})`,
    },
    operationalNote: 'Verify local contacts, shelters and routes before deployment.',
    areaTable: {
      title: `EXPOSURE BY ${input.regionLabel.toUpperCase().replace(/S$/, '')}`,
      headers: ['Area', 'Strongest wind', 'People', 'Buildings', 'Health', 'In floodplain'],
      rows: tableAreas.map(areaRow),
      ...(quietAreas > 0
        ? {
            note: `${quietAreas} other ${quietAreas === 1 ? 'area' : 'areas'}: no forecast winds.`,
          }
        : {}),
    },
    windTable: {
      title: 'PEOPLE EXPOSED BY FORECAST WIND',
      headers: ['Forecast wind', 'People', 'Buildings'],
      rows: exposedBands.map(band => [
        shortWind(band.label),
        measure(band.totals.population),
        measure(band.totals.buildings),
      ]),
    },
    context: [
      'Source: Rapid Exposure Forecast',
      `Advisory issue time: ${issued ?? NOT_RECORDED}`,
      `Forecast window (first to last forecast-track time): ${input.forecastWindow ?? NOT_RECORDED}`,
      `Advisory run: ${input.advisoryId ?? NOT_RECORDED}`,
      `Run completed: ${formatUtc(input.runCompletedAt) ?? NOT_RECORDED}`,
      `Model run / version: ${NOT_RECORDED}`,
      `Exposure dataset date: ${NOT_RECORDED}`,
      `Forecast track: ${trackSource}`,
      `Track issued by: ${input.trackAgency ?? NOT_RECORDED}`,
      `${currencyStatement()} Price year of building values: ${NOT_RECORDED}.`,
      'Forecasts change; use the latest advisory. Small differences between advisories can be forecast movement, not real change.',
      'Exposure is not a probability of damage or casualty. Floodplain overlap marks where flooding is possible, not that it will occur.',
      'Population, buildings, facilities and evacuation centres come from static datasets and may be out of date.',
    ],
    dashboardUrl: input.dashboardUrl ?? null,
    guide: reportGuide({
      kind: 'forecast',
      countryName: input.countryName,
      eventName: shortName(input.eventName),
      trackAgency: input.trackAgency ?? null,
      contact: input.countryCode ? getReportContact(input.countryCode) : null,
    }),
  };
}

/** What the dashboard supplies about the forecast it is showing (the rest is derived) */
export type ForecastBriefContext = Omit<
  ForecastBriefInput,
  'exposure' | 'generatedAt' | 'dashboardUrl'
> & {
  /** Overlay ids switched on in the map, so the printed legend matches it */
  activeLayers: string[];
  /**
   * The priorities as they stand at a moment. When given, the brief uses it with the time it is generated, so
   * its priorities and its "unverified" statement reflect the moment of export, not the last screen tick.
   */
  priorityAt?: (nowMs: number) => ForecastBriefInput['priority'];
};
