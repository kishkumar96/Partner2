import type { EventRecord } from '@/data/eventRecords';
import { parseForecastPointsFromGeometry } from '@/utils/cycloneAnimationLoader';
import { listForecastRuns } from '@/utils/forecastRuns';
import { formatDisplayStamp, showsLocalTime } from '@/utils/displayTime';

/**
 * Where each advisory of a storm begins.
 *
 * Every advisory is its own forecast run with its own track (see forecastRuns.ts). The first
 * point of that track is where the storm was when the advisory was issued, so plotting them
 * all shows how the agency's idea of the storm moved from release to release.
 */

export interface AdvisoryOriginProperties {
  /** The dashboard's record id for this advisory (what the run picker switches to) */
  runId: string;
  storm: string;
  /** When the advisory was issued, as the API gave it */
  issuedAt: string;
  /** `issuedAt` as drawn on the map, in UTC: "18 Nov 10Z" */
  label: string;
  /** `positionTime` in the same form, or null */
  positionLabel: string | null;
  /** ISO time of the track's first point, when the track carries times */
  positionTime: string | null;
  /** Mean wind at the first point (knots), when the track carries it */
  windKt: number | null;
  /** The newest advisory of its storm */
  isLatest: boolean;
  /** The run's status (a pending or failed run still has a track) */
  status: string | null;
  /** Who issued the track (RSMC Nadi, a national met service), when recorded (TC03) */
  agency?: string | null;
  /** Set by `selectAdvisoryOrigins` for the advisory on screen */
  selected?: boolean;
}

export type AdvisoryOriginCollection = GeoJSON.FeatureCollection<
  GeoJSON.Point,
  AdvisoryOriginProperties
>;

export interface AdvisoryTrackProperties extends AdvisoryOriginProperties {
  /** 0 for the storm's newest advisory, 1 for the one before, and so on */
  age?: number;
}

export type AdvisoryTrackCollection = GeoJSON.FeatureCollection<
  GeoJSON.LineString,
  AdvisoryTrackProperties
>;

/**
 * Everything the map shows about a storm's releases: where each advisory starts, and the whole
 * track each one forecast. Together they show how the forecast moved from one release to the next.
 */
export interface AdvisoryReleases {
  origins: AdvisoryOriginCollection;
  tracks: AdvisoryTrackCollection;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "18 Nov 10Z" for an ISO time; the input unchanged when it is not a date. */
export function formatUtcStamp(value: string | null | undefined): string {
  if (!value) return '';
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) return value;
  const d = new Date(ms);
  const hh = String(d.getUTCHours()).padStart(2, '0');
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${hh}Z`;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

/** Every Point of a track's geometry, for tracks the strict parser cannot read. */
function rawPositions(geometry: unknown): Array<[number, number]> {
  if (!isObject(geometry) || !Array.isArray(geometry.features)) return [];
  const out: Array<[number, number]> = [];
  for (const feature of geometry.features) {
    if (!isObject(feature) || !isObject(feature.geometry)) continue;
    const { type, coordinates } = feature.geometry as { type?: unknown; coordinates?: unknown };
    if (type !== 'Point' || !Array.isArray(coordinates)) continue;
    const [lon, lat] = coordinates as unknown[];
    if (typeof lon === 'number' && typeof lat === 'number' && Number.isFinite(lon + lat)) {
      out.push([lon, lat]);
    }
  }
  return out;
}

/**
 * The start point and the track of each advisory, read from its own track row. Advisories whose
 * track is missing or unreadable are left out (never guessed from another run's track).
 *
 * @param trackRows the country's `cyclone_track` rows, each with its `geometry`
 * @param records the dashboard's event records, one per run
 */
export function buildAdvisoryReleases(
  trackRows: Array<Record<string, unknown>>,
  records: EventRecord[],
  countryCode: string
): AdvisoryReleases | null {
  const rowsById = new Map<string, Record<string, unknown>>();
  for (const row of trackRows) {
    if (row.id !== undefined && row.id !== null) rowsById.set(String(row.id), row);
  }
  const runs = new Map(listForecastRuns(records, countryCode).map(run => [run.id, run]));
  const origins: GeoJSON.Feature<GeoJSON.Point, AdvisoryOriginProperties>[] = [];
  const tracks: GeoJSON.Feature<GeoJSON.LineString, AdvisoryTrackProperties>[] = [];

  for (const record of records) {
    const run = runs.get(record.id);
    if (!run || !record.backendCycloneTrackId) continue;
    // A run with no usable issue time has no place on a time scale: it is not drawn as an advisory origin (the
    // picker still lists it), rather than being given a guessed time
    if (run.issuedAt === null) continue;
    const row = rowsById.get(String(record.backendCycloneTrackId));
    if (!row) continue;

    const parsed = parseForecastPointsFromGeometry(row.geometry);
    const positions: Array<[number, number]> = parsed?.length
      ? parsed.map(point => [point.longitude, point.latitude])
      : rawPositions(row.geometry);
    if (positions.length === 0) continue;

    const first = parsed?.[0];
    const time =
      first?.time instanceof Date && !Number.isNaN(first.time.getTime()) ? first.time : null;
    const properties: AdvisoryOriginProperties = {
      runId: record.id,
      storm: run.storm ?? '',
      issuedAt: run.issuedAt,
      label: formatUtcStamp(run.issuedAt),
      positionLabel: time ? formatUtcStamp(time.toISOString()) : null,
      positionTime: time ? time.toISOString() : null,
      windKt: first && Number.isFinite(first.meanWind) ? first.meanWind : null,
      isLatest: run.isLatest,
      status: run.status ?? null,
      agency: run.agency ?? null,
    };
    origins.push({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: positions[0] },
      properties,
    });
    if (positions.length >= 2) {
      tracks.push({
        type: 'Feature',
        geometry: { type: 'LineString', coordinates: positions },
        properties: { ...properties },
      });
    }
  }

  return origins.length > 0
    ? {
        origins: { type: 'FeatureCollection', features: origins },
        tracks: { type: 'FeatureCollection', features: tracks },
      }
    : null;
}

/**
 * The releases of the storm the advisory on screen belongs to. Other storms are left out: their
 * advisories say nothing about how this forecast moved. The advisory on screen is marked
 * `selected`, and each track carries its `age` so older ones can be drawn fainter. The track of
 * the advisory on screen is left out of `tracks`: the forecast's own track layer draws it.
 *
 * Null when there is nothing to compare (a single advisory is just the track's start).
 */
export function selectAdvisoryReleases(
  releases: AdvisoryReleases | null,
  activeRunId: string | null
): AdvisoryReleases | null {
  if (!releases || !activeRunId) return null;
  const active = releases.origins.features.find(f => f.properties.runId === activeRunId);
  if (!active) return null;
  const storm = active.properties.storm.toLowerCase();
  const sameStorm = <P extends AdvisoryOriginProperties>(f: GeoJSON.Feature<GeoJSON.Geometry, P>) =>
    f.properties.storm.toLowerCase() === storm;

  const origins = releases.origins.features.filter(sameStorm);
  if (origins.length < 2) return null;
  // Newest first: age 0 is the latest advisory
  const age = new Map(
    [...origins]
      .sort((a, b) => Date.parse(b.properties.issuedAt) - Date.parse(a.properties.issuedAt))
      .map((f, index) => [f.properties.runId, index])
  );
  return {
    origins: {
      type: 'FeatureCollection',
      features: origins.map(f => ({
        ...f,
        properties: { ...f.properties, selected: f.properties.runId === activeRunId },
      })),
    },
    tracks: {
      type: 'FeatureCollection',
      features: releases.tracks.features
        .filter(sameStorm)
        .filter(f => f.properties.runId !== activeRunId)
        .map(f => ({
          ...f,
          properties: { ...f.properties, age: age.get(f.properties.runId) ?? 0 },
        })),
    },
  };
}

const agencyKey = (agency: string | null | undefined) => (agency ?? '').trim().toLowerCase();

/**
 * The other agencies' tracks of the storm on screen (TC03): when the regional centre and the country's met service
 * both issue tracks, both are drawn, the one on screen as the forecast track and the other with this.
 *
 * On the newest advisory of its agency, each other agency's newest track is shown, older or newer, so the two
 * current forecasts sit side by side. On an earlier advisory, each other agency's newest track issued no later
 * than it, so stepping back in time does not mix in a forecast that did not exist yet. Null when the advisory's
 * agency is not recorded (there is no telling which track is "other") or no other agency has a track.
 */
export function otherAgencyTracks(
  releases: AdvisoryReleases | null,
  activeRunId: string | null
): AdvisoryTrackCollection | null {
  if (!releases || !activeRunId) return null;
  const active = releases.origins.features.find(f => f.properties.runId === activeRunId);
  const own = agencyKey(active?.properties.agency);
  if (!active || !own) return null;
  const storm = active.properties.storm.toLowerCase();
  const time = (f: { properties: AdvisoryOriginProperties }) => Date.parse(f.properties.issuedAt);
  const sameStorm = releases.origins.features.filter(
    f => f.properties.storm.toLowerCase() === storm
  );
  const newestOfOwn = !sameStorm.some(
    f => agencyKey(f.properties.agency) === own && time(f) > time(active)
  );
  const cutoff = newestOfOwn ? Infinity : time(active);

  const newestByAgency = new Map<
    string,
    GeoJSON.Feature<GeoJSON.LineString, AdvisoryTrackProperties>
  >();
  for (const track of releases.tracks.features) {
    const agency = agencyKey(track.properties.agency);
    if (!agency || agency === own || track.properties.storm.toLowerCase() !== storm) continue;
    if (!(time(track) <= cutoff)) continue;
    const kept = newestByAgency.get(agency);
    if (!kept || time(track) > time(kept)) newestByAgency.set(agency, track);
  }
  if (newestByAgency.size === 0) return null;
  // Labelled in the time now shown, like the advisory starts (TC08)
  const stamp = showsLocalTime() ? formatDisplayStamp : formatUtcStamp;
  return {
    type: 'FeatureCollection',
    features: [...newestByAgency.values()]
      .sort((a, b) => agencyKey(a.properties.agency).localeCompare(agencyKey(b.properties.agency)))
      .map(track => ({
        ...track,
        properties: {
          ...track.properties,
          label: stamp(track.properties.issuedAt) || track.properties.label,
        },
      })),
  };
}

export interface ReleaseStep {
  runId: string;
  /** "18 Nov 10Z" */
  label: string;
  issuedAt: string;
  isLatest: boolean;
  selected: boolean;
}

/**
 * The same releases with their labels in the time now shown: the country's own ("18 Nov 21:00 UTC+11") by default
 * (TC08), or the compact UTC form ("18 Nov 10Z"). Labels are built at load in UTC; this redoes them for display.
 */
export function withDisplayLabels(releases: AdvisoryReleases | null): AdvisoryReleases | null {
  if (!releases) return releases;
  const stamp = showsLocalTime() ? formatDisplayStamp : formatUtcStamp;
  return {
    ...releases,
    origins: {
      ...releases.origins,
      features: releases.origins.features.map(feature => ({
        ...feature,
        properties: {
          ...feature.properties,
          label: stamp(feature.properties.issuedAt) || feature.properties.label,
          positionLabel: feature.properties.positionTime
            ? stamp(feature.properties.positionTime) || feature.properties.positionLabel
            : feature.properties.positionLabel,
        },
      })),
    },
  };
}

/** The storm's advisories oldest first, for stepping through them. */
export function releaseSteps(releases: AdvisoryReleases | null): ReleaseStep[] {
  if (!releases) return [];
  return releases.origins.features
    .map(f => ({
      runId: f.properties.runId,
      label: f.properties.label,
      issuedAt: f.properties.issuedAt,
      isLatest: f.properties.isLatest,
      selected: f.properties.selected === true,
    }))
    .sort((a, b) => Date.parse(a.issuedAt) - Date.parse(b.issuedAt));
}

export type AdvisoryPathCollection = GeoJSON.FeatureCollection<
  GeoJSON.LineString,
  { storm: string; count: number }
>;

/** When the storm was at an advisory's start point: the track's first time, else the issue time. */
function originTime(origin: GeoJSON.Feature<GeoJSON.Point, AdvisoryOriginProperties>): number {
  const position = origin.properties.positionTime
    ? Date.parse(origin.properties.positionTime)
    : NaN;
  return Number.isNaN(position) ? Date.parse(origin.properties.issuedAt) : position;
}

/**
 * One line through the start of each advisory, oldest first: where the storm was at each release,
 * joined up. It is the path the advisories reported, not an analysed best track. Two advisories
 * at the same place and time (a re-issue) count once.
 *
 * Null when fewer than two distinct starts are left (nothing to join).
 */
export function buildAdvisoryPath(
  origins: AdvisoryOriginCollection | null | undefined
): AdvisoryPathCollection | null {
  if (!origins) return null;
  const ordered = [...origins.features].sort((a, b) => originTime(a) - originTime(b));
  const coordinates: GeoJSON.Position[] = [];
  let lastKey = '';
  for (const origin of ordered) {
    const [lon, lat] = origin.geometry.coordinates;
    const key = `${originTime(origin)}|${lon}|${lat}`;
    if (key === lastKey) continue;
    lastKey = key;
    coordinates.push([lon, lat]);
  }
  if (coordinates.length < 2) return null;
  return {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        geometry: { type: 'LineString', coordinates },
        properties: { storm: ordered[0].properties.storm, count: coordinates.length },
      },
    ],
  };
}
