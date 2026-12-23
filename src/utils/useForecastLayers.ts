import { applyLayerTokens, FORECAST_DEFAULT_LAYERS } from '@/utils/overlayLayers';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useDisplayPrefsStore } from '@/stores/displayPrefsStore';
import { fetchPartnerRiskInformationGeometry } from '@/utils/realDataLoader';
import type { ForecastExposure } from '@/utils/forecastExposure';
import type { CountryCode } from '@/types/thredds';
import { forecastPeriod, forecastWindowLabel } from '@/utils/forecastPeriod';
import {
  releaseSteps,
  selectAdvisoryReleases,
  withDisplayLabels,
  type AdvisoryReleases,
  type ReleaseStep,
  buildAdvisoryPath,
  otherAgencyTracks,
} from '@/utils/advisoryReleases';
import {
  buildWindRadiiAt,
  windRadiiSteps,
  windRadiiStepLabel,
  type WindRadiiPoint,
  type WindRadiiShape,
} from '@/utils/windRadiiOverlay';
import {
  buildTrackTimeLabels,
  COUNTRY_TIME_ZONES,
  timeZoneName,
  type TimeZoneMode,
  type TrackTimePoint,
} from '@/utils/trackTimeLabels';

export type ForecastOverlayId =
  | 'track'
  | 'swaths'
  | 'rings'
  | 'facilities'
  | 'floodplain'
  | 'priority'
  | 'origins'
  | 'path'
  | 'releases'
  | 'times'
  | 'radii'
  | 'agencies';

/** Shown beside a layer that arrived but cannot be drawn (e.g. its coordinates are in metres) */
function notDrawn(reason: string | undefined): string | undefined {
  return reason ? `Not drawn: ${reason}.` : undefined;
}
export interface ForecastLayerOption {
  id: ForecastOverlayId;
  label: string;
  /** Short name for the collapsed summary, e.g. "Wind swaths" */
  short: string;
  available: boolean;
  /** Shown but cannot be switched on, with `note` saying why */
  disabled?: boolean;
  note?: string;
}

export interface ForecastLayerControls {
  shown: Record<ForecastOverlayId, boolean>;
  toggle: (id: ForecastOverlayId) => void;
  /** Only the overlays this run has data for */
  options: ForecastLayerOption[];
  /** GeoJSON for each overlay (floodplain only once it has been fetched) */
  data: Record<ForecastOverlayId, GeoJSON.FeatureCollection | null>;
  floodplainState: 'idle' | 'loading' | 'failed';
  /** How many available overlays are switched on */
  activeCount: number;
  /** e.g. "Wind swaths · Facilities", or "None shown" */
  summary: string;
  /** Whether date and time labels are in UTC or the country's own time */
  /** The storm's advisories, oldest first, for the release scrubber (empty with fewer than two) */
  releaseSteps: ReleaseStep[];
  /** The wind-radii time control: which advisory point's rings are drawn, and how */
  windRadii: {
    /** One label per point with radii, oldest first; empty when the advisory gave none */
    steps: string[];
    step: number;
    setStep: (step: number) => void;
    shape: WindRadiiShape;
    setShape: (shape: WindRadiiShape) => void;
  };
  timeZoneMode: TimeZoneMode;
  setTimeZoneMode: (mode: TimeZoneMode) => void;
  /** "UTC" or e.g. "UTC+13", for the switch and legend */
  timeZoneName: string;
  /** What period the wind shading covers, e.g. "18 Nov 18:00 – 24 Nov 00:00 UTC"; null without a timed track */
  period: string | null;
  /** The same span in UTC with years, for exports ("18 Nov 2026 18:00 UTC – 24 Nov 2026 00:00 UTC"); null without a timed track */
  windowUtc: string | null;
}

/** What the advisory and time-label overlays are drawn from. */
export interface ForecastLayerExtras {
  /** The start of every advisory of the country's storms */
  advisoryReleases: AdvisoryReleases | null;
  /** The advisory on screen (its start point is highlighted) */
  activeRunId: string | null;
  /** The shown run's track points, with times */
  trackPoints: Array<TrackTimePoint & Partial<WindRadiiPoint>> | null;
}

const DEFAULT_SHOWN: Record<ForecastOverlayId, boolean> = {
  track: true,
  swaths: true,
  rings: false,
  facilities: true,
  floodplain: false,
  priority: false,
  // The comparison and detail layers start off: the first screen is the selected track and its wind
  // swaths, and the rest are one switch away under Map Controls
  origins: false,
  path: false,
  releases: false,
  times: false,
  radii: false,
  // Both agencies' tracks are shown when both exist (TC03)
  agencies: true,
};

/** Which overlays start on: the page's defaults, changed by what a shared link asked for */
function shownFrom(linked: readonly string[] | undefined): Record<ForecastOverlayId, boolean> {
  if (!linked) return DEFAULT_SHOWN;
  const on = applyLayerTokens(FORECAST_DEFAULT_LAYERS, linked);
  return Object.fromEntries(
    (Object.keys(DEFAULT_SHOWN) as ForecastOverlayId[]).map(id => [id, on.has(id)])
  ) as Record<ForecastOverlayId, boolean>;
}

/**
 * The state behind a Rapid Exposure Forecast's map overlays, shared by the
 * switches in Map Controls and the layers drawn on the map. The floodplain
 * layer is several MB, so it is fetched the first time it is switched on.
 */
export function useForecastLayers(
  exposure: ForecastExposure | null,
  countryCode: CountryCode,
  /** The areas with their operational priority, for the outline layer */
  priorityFeatures: GeoJSON.FeatureCollection | null = null,
  extras: ForecastLayerExtras | null = null,
  /** Overlay changes a shared link asked for (see applyLayerTokens), kept until the first forecast has loaded */
  linkedLayers: readonly string[] | undefined = undefined
): ForecastLayerControls | null {
  const layers = exposure?.layers ?? null;
  const floodplainRowId = layers?.floodplainRowId ?? null;
  // A shared link's overlays: the start of the first forecast, before it is replaced by the page's defaults
  const linkedLayersRef = useRef(linkedLayers);
  const startShown = useCallback(() => shownFrom(linkedLayersRef.current), []);
  const [shown, setShown] = useState(() => shownFrom(linkedLayers));
  const [floodplain, setFloodplain] = useState<GeoJSON.FeatureCollection | null>(null);
  const [floodplainState, setFloodplainState] = useState<'idle' | 'loading' | 'failed'>('idle');
  const floodplainRequested = useRef(false);
  // Shared with the rest of the page: the country's own time by default (TC08), switched in Tools or here
  const timeZoneMode = useDisplayPrefsStore(state => state.timeZoneMode);
  const setTimeZoneMode = useDisplayPrefsStore(state => state.setTimeZoneMode);

  const releases = useMemo(
    () =>
      withDisplayLabels(
        selectAdvisoryReleases(extras?.advisoryReleases ?? null, extras?.activeRunId ?? null)
      ),
    // The labels follow the time zone shown (TC08)
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [extras?.advisoryReleases, extras?.activeRunId, timeZoneMode, countryCode]
  );
  const advisoryPath = useMemo(() => buildAdvisoryPath(releases?.origins), [releases]);
  const agencyTracks = useMemo(
    () => otherAgencyTracks(extras?.advisoryReleases ?? null, extras?.activeRunId ?? null),
    // The labels follow the time zone shown (TC08)
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [extras?.advisoryReleases, extras?.activeRunId, timeZoneMode, countryCode]
  );
  const timeLabels = useMemo(
    () => buildTrackTimeLabels(extras?.trackPoints, { mode: timeZoneMode, countryCode }),
    [extras?.trackPoints, timeZoneMode, countryCode]
  );
  const radiiPoints = useMemo(
    () => windRadiiSteps(extras?.trackPoints as WindRadiiPoint[] | null | undefined),
    [extras?.trackPoints]
  );
  const [radiiStep, setRadiiStep] = useState(0);
  const [radiiShape, setRadiiShape] = useState<WindRadiiShape>('sector');
  const radiiIndex = Math.min(radiiStep, Math.max(0, radiiPoints.length - 1));
  const windRadii = useMemo(
    () => buildWindRadiiAt(radiiPoints[radiiIndex], radiiShape),
    [radiiPoints, radiiIndex, radiiShape]
  );
  const zoneName = useMemo(
    () => timeZoneName(timeZoneMode, countryCode),
    [timeZoneMode, countryCode]
  );
  const period = useMemo(
    () => forecastPeriod(extras?.trackPoints, timeZoneMode, countryCode)?.label ?? null,
    [extras?.trackPoints, timeZoneMode, countryCode]
  );

  const windowUtc = useMemo(
    () => forecastWindowLabel(forecastPeriod(extras?.trackPoints, 'utc', countryCode)),
    [extras?.trackPoints, countryCode]
  );

  const radiiLabels = useMemo(
    () =>
      radiiPoints.map(point =>
        windRadiiStepLabel(
          point.time,
          timeZoneMode === 'local' ? COUNTRY_TIME_ZONES[countryCode] : null,
          zoneName
        )
      ),
    [radiiPoints, timeZoneMode, countryCode, zoneName]
  );

  // A different forecast starts from its defaults and must not keep the
  // previous forecast's multi-megabyte floodplain geometry.
  useEffect(() => {
    floodplainRequested.current = false;
    setShown(startShown());
    // Once a forecast with its floodplain row has loaded the link has been applied; later forecasts start plain
    if (floodplainRowId) linkedLayersRef.current = undefined;
    setRadiiStep(0);
    setFloodplain(null);
    setFloodplainState('idle');
  }, [countryCode, floodplainRowId, startShown]);

  useEffect(() => {
    if (!shown.floodplain || floodplainRequested.current || !floodplainRowId) return;
    floodplainRequested.current = true;
    setFloodplainState('loading');
    const controller = new AbortController();
    void fetchPartnerRiskInformationGeometry(countryCode, floodplainRowId, controller.signal)
      .then(result => {
        if (controller.signal.aborted) return;
        setFloodplain(result);
        setFloodplainState(result ? 'idle' : 'failed');
      })
      .catch(() => setFloodplainState('failed'));
    return () => controller.abort();
  }, [shown.floodplain, floodplainRowId, countryCode]);

  const toggle = useCallback((id: ForecastOverlayId) => {
    linkedLayersRef.current = undefined;
    setShown(current => ({ ...current, [id]: !current[id] }));
  }, []);

  return useMemo(() => {
    if (!exposure || !layers) return null;
    const facilityCount = exposure.facilities.length;
    const floodplainFacilities = exposure.facilities.filter(f => f.inFloodplain).length;
    const all: ForecastLayerOption[] = [
      {
        id: 'track',
        label:
          layers.cycloneTrackSource === 'run'
            ? 'Rapid Exposure Forecast input track'
            : 'Forecast track',
        short: 'Track',
        available: !!layers.cycloneTrack,
        note:
          notDrawn(layers.unreadable?.forecastCycloneTrack) ??
          (layers.cycloneTrackSource === 'run'
            ? 'The exact track used for this forecast run'
            : 'The forecast track linked to this event (the run kept no copy of its own)'),
      },
      {
        id: 'swaths',
        label: 'Peak winds over the forecast window (swaths)',
        short: 'Wind swaths',
        available: !!layers.windSwaths,
        note: notDrawn(layers.unreadable?.forecastWindSwaths),
      },
      {
        id: 'facilities',
        label: `Facilities (${facilityCount})`,
        short: 'Facilities',
        available: !!layers.facilities && facilityCount > 0,
        note: floodplainFacilities
          ? `${floodplainFacilities} in floodplains (blue ring)`
          : undefined,
      },
      {
        id: 'floodplain',
        label: 'Floodplain exposure',
        short: 'Floodplains',
        available: !!layers.floodplainRowId,
        note:
          floodplainState === 'loading'
            ? 'Loading…'
            : floodplainState === 'failed'
              ? 'Couldn’t load'
              : undefined,
      },
      {
        id: 'priority',
        label: 'Response priority (preliminary)',
        short: 'Priority',
        available: !!priorityFeatures,
        note: 'Outlines each area Red / Amber / Green. See Operational priority for why.',
      },
      {
        id: 'rings',
        label: 'Distance from track (25 km rings)',
        short: 'Distance rings',
        available: !!layers.trackDistance,
        note: notDrawn(layers.unreadable?.forecastTrackDistance),
      },
    ];
    all.push(
      {
        id: 'origins',
        label: 'Start of each advisory',
        short: 'Advisory starts',
        available: !!releases,
        note: 'Where the storm was when each advisory was issued. Click one to open it.',
      },
      {
        id: 'path',
        label: 'Line joining the advisory starts',
        short: 'Advisory path',
        available: !!advisoryPath,
        note: 'The storm’s position at each advisory, joined oldest to newest: the path the advisories reported so far (not an analysed best track).',
      },
      {
        id: 'releases',
        label: 'Earlier forecast tracks',
        short: 'Earlier tracks',
        available: !!releases && releases.tracks.features.length > 0,
        note: 'Each earlier advisory’s whole track, fainter the older it is.',
      },
      {
        id: 'agencies',
        label: agencyTracks
          ? `Track from ${agencyTracks.features.map(f => f.properties.agency).join(' and ')}`
          : 'Track from the other agency',
        short: 'Other agency',
        available: !!agencyTracks,
        note: agencyTracks
          ? `The same storm forecast by another agency, issued ${agencyTracks.features
              .map(f => f.properties.label)
              .join(' and ')}. The figures are for the track on screen only.`
          : undefined,
      },
      {
        id: 'times',
        label: 'Dates and times along the track',
        short: 'Track times',
        available: !!timeLabels,
        note: 'Hour labels every 6 hours, and a marker at each midnight where the date changes.',
      },
      {
        id: 'radii',
        label: 'Wind extent at the selected time (radii by quadrant)',
        short: 'Wind radii',
        available: !!extras?.trackPoints?.length,
        disabled: radiiPoints.length === 0,
        note:
          radiiPoints.length === 0
            ? 'This advisory gave no wind radii, so there is nothing to draw.'
            : 'How far gale (34 kt), storm (48 kt) and hurricane (64 kt) winds reach in each quadrant, at the time chosen below. Each is the farthest reach within its quadrant.',
      }
    );
    const options = all.filter(option => option.available);
    if (options.length === 0) return null;
    const active = options.filter(option => shown[option.id] && !option.disabled);
    return {
      shown,
      toggle,
      options,
      data: {
        track: layers.cycloneTrack,
        swaths: layers.windSwaths,
        rings: layers.trackDistance,
        facilities: layers.facilities,
        floodplain,
        priority: priorityFeatures,
        origins: releases?.origins ?? null,
        path: advisoryPath,
        releases: releases && releases.tracks.features.length > 0 ? releases.tracks : null,
        times: timeLabels,
        radii: windRadii,
        agencies: agencyTracks,
      },
      floodplainState,
      activeCount: active.length,
      summary: active.length > 0 ? active.map(option => option.short).join(' · ') : 'None shown',
      releaseSteps: releaseSteps(releases),
      windRadii: {
        steps: radiiLabels,
        step: radiiIndex,
        setStep: setRadiiStep,
        shape: radiiShape,
        setShape: setRadiiShape,
      },
      timeZoneMode,
      setTimeZoneMode,
      timeZoneName: zoneName,
      period,
      windowUtc,
    };
  }, [
    exposure,
    layers,
    shown,
    toggle,
    floodplain,
    floodplainState,
    priorityFeatures,
    releases,
    advisoryPath,
    agencyTracks,
    timeLabels,
    windRadii,
    radiiPoints,
    radiiLabels,
    radiiIndex,
    radiiShape,
    extras?.trackPoints,
    period,
    windowUtc,
    timeZoneMode,
    setTimeZoneMode,
    zoneName,
  ]);
}
