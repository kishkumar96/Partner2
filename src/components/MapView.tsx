'use client';

import { useRef, useEffect, useState, useMemo, useCallback } from 'react';
import maplibregl, { type StyleSpecification } from 'maplibre-gl';
import { HazardLayerMode, HazardScenarioSelection, LegendSettings } from '@/data/realThreddsLayers';
import 'maplibre-gl/dist/maplibre-gl.css';
import { Event, Hazard, FilterState, DistrictGeoProperties } from '@/types';
import type { BuildingProperties, RoadProperties } from '@/types/realData';
import { CountryCode, COUNTRIES } from '@/types/thredds';
import { HAZARD_MODELLED_AREA, RealWMSLayer } from '@/data/realThreddsLayers';
import { formatCurrency, formatNumber, getHazardColor } from '@/utils/formatters';
import { filterEvents } from '@/utils/filterUtils';
import { districtsGeoJSON } from '@/data/districtsGeo';
import {
  LAYER_OPACITY,
  createScaleDependentOpacity,
  createLossColorExpression,
  createWindColorExpression,
} from '@/utils/colorSystem';
import { debugLogger } from '@/utils/debugLogger';
import { logger } from '@/utils/logger';
import { whenStyleReady } from '@/utils/whenStyleReady';
import { enforceLayerStack } from '@/utils/layerStack';
import type { CycloneForecastPoint } from '@/utils/cycloneAnimationLoader';
import type { StoryBeat } from '@/utils/cycloneStory';
import HazardScenarioBadge from './HazardScenarioBadge';
import FloodMapKey from './FloodMapKey';
import { shallowestShownM } from '@/utils/floodDepthStore';
import RealDataLayers, { type HazardLayerIssue } from './RealDataLayers';
import DamagedAreaLabels from './DamagedAreaLabels';
import RegionalImpactsLayer, { type RegionalImpactsDebugState } from './RegionalImpactsLayer';
import DamagedBuildingsLayer from './DamagedBuildingsLayer';
import DamagedRoadsLayer from './DamagedRoadsLayer';
import PacificEezLayer from './PacificEezLayer';
import { applyMapViewCommand, type EezStatus, type MapViewCommand } from '@/utils/pacificEez';
import CycloneAnimationLayer from './CycloneAnimationLayer';
import CycloneAnimationToggle from './CycloneAnimationToggle';
import CycloneStoryOverlay from './CycloneStoryOverlay';

// Layer IDs for district polygons
const DISTRICTS_SOURCE_ID = 'districts-source';
const DISTRICTS_FILL_LAYER_ID = 'districts-fill';
const DISTRICTS_OUTLINE_LAYER_ID = 'districts-outline';
const DISTRICTS_HOVER_LAYER_ID = 'districts-hover';
const REGIONAL_IMPACTS_SOURCE_ID = 'regional-impacts';
const REGIONAL_EXTRUSION_LAYER_ID = 'regional-impacts-extrusion';
const REALISTIC_BUILDING_FALLBACK_HEIGHT = 8;
const REALISTIC_BUILDING_MAX_HEIGHT = 70;
const BUILDING_EXTRUSION_MIN_ZOOM = 12;
const STRONG_BUILDING_EXTRUSION_MIN_ZOOM = 2;

// Hazard zone layer configuration (unused - removed to avoid linter/TS warnings)

/**
 * Shared mapping between hazard IDs and their exposure property names.
 * Used in both popup HTML generation and filter sync logic.
 */
const HAZARD_EXPOSURE_FIELDS: Record<string, keyof DistrictGeoProperties> = {
  wind: 'windExposure',
  cyclone_track: 'cycloneTrackExposure',
  inundation: 'inundationExposure',
};

/**
 * Maps UI hazard IDs to internal map exposure field keys.
 * This bridges the gap between user-facing hazard names (e.g., "tropical-cyclone")
 * and the technical exposure property names used in district data.
 */
const UI_HAZARD_TO_EXPOSURE_MAP: Record<string, string[]> = {
  'tropical-cyclone': ['wind', 'cyclone_track'], // Tropical cyclones generate both wind and track exposure
  flood: ['inundation'], // Flooding maps to inundation
  wind: ['wind'], // Direct mapping for legacy compatibility
  cyclone_track: ['cyclone_track'],
  inundation: ['inundation'],
};

/**
 * Creates a MapLibre expression for hazard-based color matching.
 * Reused for fill layer, outline layer, and default expression.
 */
function createHazardColorExpression(): maplibregl.ExpressionSpecification {
  return [
    'match',
    ['get', 'primaryHazard'],
    'wind',
    getHazardColor('wind'),
    'cyclone_track',
    getHazardColor('cyclone_track'),
    'inundation',
    getHazardColor('inundation'),
    '#6B7280', // default gray
  ];
}

function createDistrictOutlineColorExpression(): maplibregl.ExpressionSpecification {
  return [
    'case',
    ['boolean', ['feature-state', 'hover'], false],
    'rgba(248, 250, 252, 0.9)',
    'rgba(148, 163, 184, 0.12)',
  ];
}

function createDistrictOutlineWidthExpression(): maplibregl.ExpressionSpecification {
  return [
    'interpolate',
    ['linear'],
    ['zoom'],
    5,
    ['case', ['boolean', ['feature-state', 'hover'], false], 0.9, 0.12],
    8,
    ['case', ['boolean', ['feature-state', 'hover'], false], 1.2, 0.2],
    12,
    ['case', ['boolean', ['feature-state', 'hover'], false], 1.6, 0.3],
  ];
}

/**
 * Creates styled HTML for the district popup.
 */
function createDistrictPopupNode(
  props: DistrictGeoProperties,
  selectedHazards: string[],
  hazards: Hazard[]
): HTMLElement {
  const hazard = hazards.find(h => h.id === props.primaryHazard);
  const normalizeHazardLabel = (value: string) =>
    value.replace(/_/g, ' ').replace(/\b\w/g, match => match.toUpperCase());
  const hazardName =
    hazard?.name || (props.primaryHazard ? normalizeHazardLabel(props.primaryHazard) : 'Unknown');
  const districtName = props.name || 'Unknown';
  const toNumber = (value: unknown, fallback = 0) => {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : fallback;
  };

  // Build exposure info using shared HAZARD_EXPOSURE_FIELDS mapping
  const exposureMap: Record<string, { label: string; value: number }> = {};
  for (const [hazardId, fieldName] of Object.entries(HAZARD_EXPOSURE_FIELDS)) {
    const rawValue = props[fieldName];
    const numericValue = Number(rawValue ?? 0);
    const clampedValue = Math.max(0, Math.min(1, numericValue));

    exposureMap[hazardId] = {
      label: normalizeHazardLabel(hazardId),
      value: clampedValue,
    };
  }

  // Determine which hazards to show (filtered or all)
  // Map UI hazard IDs to exposure field keys
  const mappedHazards = selectedHazards.flatMap(
    uiHazardId => UI_HAZARD_TO_EXPOSURE_MAP[uiHazardId] || []
  );
  const uniqueMappedHazards = Array.from(new Set(mappedHazards));
  const hazardsToShow =
    uniqueMappedHazards.length > 0 ? uniqueMappedHazards : Object.keys(exposureMap);

  const createEl = (tag: string, className?: string) => {
    const el = document.createElement(tag);
    if (className) el.className = className;
    return el;
  };

  const root = createEl('div', 'popup-content');
  const title = createEl('h3', 'popup-title');
  title.textContent = districtName;
  root.appendChild(title);

  const body = createEl('div', 'popup-body');
  const field = createEl('div', 'popup-field');
  const label = createEl('span', 'popup-label');
  label.textContent = 'Primary Hazard:';
  field.appendChild(label);

  const badge = createEl('span', 'popup-badge');
  const hazardColor = getHazardColor(props.primaryHazard);
  badge.style.background = `${hazardColor}33`;
  badge.style.color = hazardColor;

  const badgeDot = createEl('span', 'popup-badge-dot');
  badgeDot.style.background = hazardColor;
  badge.appendChild(badgeDot);
  badge.appendChild(document.createTextNode(hazardName));
  field.appendChild(badge);
  body.appendChild(field);
  root.appendChild(body);

  const statsGrid = createEl('div', 'popup-stats-grid');
  const addStat = (labelText: string, valueText: string) => {
    const stat = createEl('div', 'popup-stat-card');
    const statLabel = createEl('div', 'popup-stat-label');
    statLabel.textContent = labelText;
    const statValue = createEl('div', 'popup-stat-value');
    statValue.textContent = valueText;
    stat.appendChild(statLabel);
    stat.appendChild(statValue);
    statsGrid.appendChild(stat);
  };

  addStat('Population', formatNumber(toNumber(props.population)));
  addStat('Economic Damage', formatCurrency(toNumber(props.economicDamageUSD)));
  addStat('Buildings', formatNumber(toNumber(props.buildingCount)));
  addStat('Infrastructure', formatNumber(toNumber(props.infrastructureCount)));
  root.appendChild(statsGrid);

  const exposureSection = createEl('div', 'popup-section');
  const exposureTitle = createEl('div', 'popup-section-title');
  exposureTitle.textContent = 'Hazard Exposure';
  exposureSection.appendChild(exposureTitle);

  hazardsToShow.forEach(hazardId => {
    const exp = exposureMap[hazardId];
    if (!exp) return;
    const color = getHazardColor(hazardId);
    const pct = Math.round(exp.value * 100);
    const container = createEl('div', 'popup-progress-container');
    const header = createEl('div', 'popup-progress-header');
    const headerLabel = createEl('span');
    headerLabel.textContent = exp.label;
    const headerValue = createEl('span');
    headerValue.textContent = `${pct}%`;
    header.appendChild(headerLabel);
    header.appendChild(headerValue);
    const bar = createEl('div', 'popup-progress-bar');
    const fill = createEl('div', 'popup-progress-fill');
    fill.style.width = `${pct}%`;
    fill.style.background = color;
    bar.appendChild(fill);
    container.appendChild(header);
    container.appendChild(bar);
    exposureSection.appendChild(container);
  });

  root.appendChild(exposureSection);
  return root;
}

interface MapViewProps {
  events: Event[];
  hazards: Hazard[];
  filters: FilterState;
  onEventSelect?: (event: Event | null) => void;
  selectedRegion?: string | null;
  onRegionSelect?: (regionId: string | null) => void;

  selectedCountry?: CountryCode | null;
  mapStyle?: 'loss' | 'wind';
  basemapStyle?: string | StyleSpecification;
  is3DView?: boolean;
  extrusionMode?: 'none' | 'loss' | 'wind';
  extrusionExaggeration?: number;
  showWindLayer?: boolean;
  showInundationLayer?: boolean;
  onLayersLoadingChange?: (isLoading: boolean) => void;
  /** A hazard scenario that could not be drawn, or null once one is (see HazardLayerStatus) */
  onHazardLayerIssue?: (issue: HazardLayerIssue | null) => void;
  /** Bump to try the hazard layers again after a failed read */
  hazardRetryKey?: number;
  onActiveWmsLayersChange?: (layers: RealWMSLayer[]) => void;
  partnerHazardLayers?: RealWMSLayer[];
  /** Hold hazard raster requests until the dashboard data has loaded */
  dataReady?: boolean;
  hazardScenarioSelection?: HazardScenarioSelection | null;
  /** Shade areas by the event's modelled damage (off in planning mode) */
  showImpactShading?: boolean;
  /** Shade areas by Rapid Exposure Forecast wind band instead of loss */
  forecastDanger?: boolean;
  /** Pacific EEZ outlines under the data overlays. Off unless the dashboard turns them on. */
  showEez?: boolean;
  onEezStatusChange?: (status: EezStatus) => void;
  /** Bump to try the EEZ files again after a failure */
  eezRetryKey?: number;
  /** A view change asked for by the controls: Pacific overview, back to the country, or its EEZ */
  viewCommand?: MapViewCommand | null;
  /** Event layers only, planning-scenario layers only, or both */
  hazardLayerMode?: HazardLayerMode;
  damagedBuildings?: GeoJSON.FeatureCollection<GeoJSON.Geometry, BuildingProperties> | null;
  damagedRoads?: GeoJSON.FeatureCollection<GeoJSON.LineString, RoadProperties> | null;
  regionalImpactsData?: GeoJSON.FeatureCollection | null;
  regionalSummaryData?: Array<Record<string, unknown>>;
  cycloneTrackData?: GeoJSON.FeatureCollection | null;
  cycloneForecast?: CycloneForecastPoint[] | null;
  aggregationLevel?: string;
  showOverlays?: boolean;
  onCycloneTimestepChange?: (
    timestep: CycloneForecastPoint | null,
    index: number,
    totalSteps: number
  ) => void;
  showCycloneAnimation?: boolean;
  onCycloneAnimationChange?: (visible: boolean) => void;
  isCyclonePlaying?: boolean;
  onCyclonePlayingChange?: (isPlaying: boolean) => void;
  showCycloneToggle?: boolean;
  cycloneControlsHost?: HTMLElement | null;
  isLeftPanelOpen?: boolean;
  isRightPanelOpen?: boolean;
  storyMode?: boolean;
  storyBeats?: StoryBeat[];
  currentCycloneIndex?: number;
  onStoryModeChange?: (enabled: boolean) => void;
  onMapReady?: (map: maplibregl.Map) => void;
  onStoryIndexChange?: (index: number) => void;
  legendSettings?: LegendSettings;
  /** 0–100 opacity scale applied to all hazard/data layers */
  layerOpacity?: number;
}

export default function MapView({
  events,
  hazards,
  filters,
  selectedRegion = null,
  onRegionSelect,
  selectedCountry = null,
  mapStyle = 'loss',
  basemapStyle = 'https://basemaps.cartocdn.com/gl/positron-gl-style/style.json',
  is3DView = false,
  extrusionMode = 'none',
  extrusionExaggeration = 1,
  showWindLayer = true,
  showInundationLayer = true,
  onLayersLoadingChange,
  onHazardLayerIssue,
  hazardRetryKey = 0,
  onActiveWmsLayersChange,
  partnerHazardLayers = [],
  dataReady = true,
  hazardScenarioSelection,
  showImpactShading = true,
  forecastDanger = false,
  showEez = false,
  onEezStatusChange,
  eezRetryKey = 0,
  viewCommand = null,
  hazardLayerMode = 'all',
  damagedBuildings,
  damagedRoads,
  regionalImpactsData = null,
  regionalSummaryData = [],
  cycloneTrackData = null,
  cycloneForecast,
  showOverlays = true,
  onCycloneTimestepChange,
  showCycloneAnimation = true,
  onCycloneAnimationChange,
  isCyclonePlaying,
  onCyclonePlayingChange,
  showCycloneToggle = true,
  cycloneControlsHost = null,
  isLeftPanelOpen = false,
  isRightPanelOpen = false,
  storyMode = false,
  storyBeats = [],
  currentCycloneIndex = 0,
  onStoryModeChange,
  onMapReady,
  onStoryIndexChange,
  layerOpacity = 70,
  legendSettings,
}: MapViewProps) {
  const mapContainer = useRef<HTMLDivElement>(null);
  const map = useRef<maplibregl.Map | null>(null);
  const popupRef = useRef<maplibregl.Popup | null>(null);
  const [mapInstance, setMapInstance] = useState<maplibregl.Map | null>(null);
  const [mapLoaded, setMapLoaded] = useState(false);
  const [styleChangeCounter, setStyleChangeCounter] = useState(0); // Track style changes to trigger layer reload
  const [isAnimationPlaying, setIsAnimationPlaying] = useState(false);
  const [wmsWarning, setWmsWarning] = useState<string | null>(null);
  const [basemapError, setBasemapError] = useState<string | null>(null);
  const [regionalImpactsDebug, setRegionalImpactsDebug] =
    useState<RegionalImpactsDebugState | null>(null);
  const tileErrorCountRef = useRef(0);
  const styleLoadAttemptsRef = useRef(0);
  const mapStyleRef = useRef(mapStyle);
  const appliedBasemapStyleRef = useRef<string | StyleSpecification | null>(null);
  // For the effect that creates the map, which must not rerun on a basemap change
  const basemapStyleRef = useRef(basemapStyle);
  useEffect(() => {
    basemapStyleRef.current = basemapStyle;
  }, [basemapStyle]);
  const skipNextCountryFlyToRef = useRef(false);
  const lastFlownCountryRef = useRef<CountryCode | null>(null);
  // Opt-in (?regionalDebug=1) on localhost: always-on, it covers the forecast legend
  const showRegionalDebugPanel =
    typeof window !== 'undefined' &&
    (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') &&
    new URLSearchParams(window.location.search).has('regionalDebug');

  const handleStorySelect = useCallback(
    (index: number) => {
      if (index === currentCycloneIndex) return;
      onStoryIndexChange?.(index);
    },
    [currentCycloneIndex, onStoryIndexChange]
  );
  const handleCyclonePlayingChange = useCallback(
    (isPlaying: boolean) => {
      setIsAnimationPlaying(prev => (prev === isPlaying ? prev : isPlaying));
      onCyclonePlayingChange?.(isPlaying);
    },
    [onCyclonePlayingChange]
  );
  const hasAnimatedCycloneForecast = !!cycloneForecast && cycloneForecast.length > 0;
  const hasStaticCycloneTrack =
    !!cycloneTrackData &&
    Array.isArray((cycloneTrackData as GeoJSON.FeatureCollection).features) &&
    (cycloneTrackData as GeoJSON.FeatureCollection).features.length > 0;
  const basemapRequestIdRef = useRef(0);
  const pendingStyleLoadHandlerRef = useRef<(() => void) | null>(null);

  // Filter events based on current filters using shared utility
  const filteredEvents = useMemo(() => filterEvents(events, filters), [events, filters]);

  const attachMapEventHandlers = useCallback(
    (
      instance: maplibregl.Map,
      styleUrl: string | StyleSpecification,
      center: [number, number],
      zoom: number
    ) => {
      debugLogger.info('Map initialized', 'map-initialization', {
        center,
        zoom,
        style: typeof styleUrl === 'string' ? styleUrl : styleUrl.name || 'custom',
      });

      onMapReady?.(instance);
      appliedBasemapStyleRef.current = styleUrl;

      instance.addControl(new maplibregl.NavigationControl(), 'top-right');
      instance.addControl(new maplibregl.ScaleControl(), 'bottom-left');

      instance.on('load', () => {
        setMapLoaded(true);
      });

      instance.on('error', (e: any) => {
        // Suppress expected WMS/THREDDS network errors (external server issues are common)
        const errorMessage = e?.error?.message || String(e?.error || e);

        // Capture additional error context for debugging
        const errorContext = {
          message: errorMessage,
          sourceId: e?.sourceId,
          sourceType: e?.source?.type,
          type: e?.type,
          target: e?.target?.id || 'unknown',
        };

        const isWMSError =
          errorMessage.includes('thredds') ||
          errorMessage.includes('WMS') ||
          errorMessage.includes('Failed to fetch');

        // Suppress style diff and filesystem warnings (non-critical MapLibre internal warnings)
        const isStyleDiffWarning =
          errorMessage.includes('style diff') || errorMessage.includes('setState');
        const isFileSystemWarning =
          errorMessage.includes('filesystem') || errorMessage.includes('illegal path');

        // Detect basemap tile/resource loading errors
        const isTileError =
          errorMessage.includes('tile') ||
          errorMessage.includes('sprite') ||
          errorMessage.includes('glyph') ||
          errorMessage.includes('style');
        const isNetworkError =
          errorMessage.includes('network') ||
          errorMessage.includes('NetworkError') ||
          errorMessage.includes('fetch');
        const isCORSError = errorMessage.includes('CORS') || errorMessage.includes('Cross-Origin');

        if (isWMSError && !isTileError) {
          setWmsWarning(prev => prev ?? 'Hazard layer unavailable. Check THREDDS connectivity.');
          return;
        }

        if (isStyleDiffWarning || isFileSystemWarning) {
          // Silently ignore - these are expected warnings that don't affect functionality
          return;
        }

        // NEW: Specifically handle JSON parsing errors which often indicate a 404 HTML page was returned
        const isJsonParseError = errorMessage.includes('not valid JSON');
        if (isJsonParseError) {
          debugLogger.error('Basemap JSON parse error', 'map-initialization', errorContext);
          setBasemapError(
            'A map resource (e.g., style, fonts) failed to load. The server may have returned an error page. Please check the basemap URL or your network connection.'
          );
          // Don't show the generic console.error for this case
          return;
        }

        // Critical basemap errors - notify user
        if (isTileError || isNetworkError || isCORSError) {
          tileErrorCountRef.current += 1;
          const basemapErrorDetails = {
            ...errorContext,
            errorCount: tileErrorCountRef.current,
          };

          // A single missing external tile is usually transient and self-recovers.
          // Keep it visible in dev tools without surfacing it as a hard runtime error.
          if (tileErrorCountRef.current < 3) {
            debugLogger.warn(
              'Transient basemap fetch failure',
              'map-initialization',
              basemapErrorDetails
            );
            return;
          }

          debugLogger.error(
            'Basemap error threshold exceeded',
            'map-initialization',
            basemapErrorDetails
          );

          // Show error to user after multiple failures
          if (tileErrorCountRef.current >= 3) {
            let errorMsg = 'Basemap tiles failed to load. ';
            if (isCORSError) {
              errorMsg += 'CORS configuration issue detected.';
            } else if (isNetworkError) {
              errorMsg += 'Check your internet connection.';
            } else {
              errorMsg += 'Please try switching to a different basemap.';
            }
            setBasemapError(errorMsg);
          }
          return;
        }

        // Log other critical errors
        if (e?.error) {
          logger.error('Map error:', e.error.message || e.error);
        } else if (e && typeof e === 'object' && 'sourceId' in e) {
          logger.error(`Map source error (${(e as any).sourceId}):`, e);
        } else {
          logger.warn('Map warning:', e);
        }
      });

      instance.on('sourcedataloading', e => {
        if (e.sourceId && e.sourceId.includes('riskscape')) {
          logger.log(`Loading RiskScape layer: ${e.sourceId}`);
        }
      });
    },
    [onMapReady]
  );

  const createMapInstance = useCallback(
    ({
      styleUrl,
      center,
      zoom,
      bearing,
      pitch,
    }: {
      styleUrl: string | StyleSpecification;
      center: [number, number];
      zoom: number;
      bearing?: number;
      pitch?: number;
    }) => {
      if (!mapContainer.current) return;

      // Defensive check to prevent maplibre from crashing on invalid center coordinates.
      const safeCenter: [number, number] =
        Array.isArray(center) &&
        center.length === 2 &&
        Number.isFinite(center[0]) &&
        Number.isFinite(center[1])
          ? center
          : [175.0, -18.0]; // A safe fallback.

      if (safeCenter !== center) {
        logger.error('MapView: Invalid center provided, falling back to default.', { center });
      }

      // Validate zoom parameter
      const safeZoom = Number.isFinite(zoom) && zoom > 0 ? zoom : 5;
      if (safeZoom !== zoom) {
        logger.error('MapView: Invalid zoom provided, falling back to 5.', { zoom });
      }

      // Validate bearing and pitch
      const safeBearing = Number.isFinite(bearing) ? bearing : 0;
      const safePitch = Number.isFinite(pitch) ? pitch : 0;

      const instance = new maplibregl.Map({
        container: mapContainer.current,
        style: styleUrl,
        center: safeCenter,
        zoom: safeZoom,
        bearing: safeBearing,
        pitch: safePitch,
        canvasContextAttributes: { preserveDrawingBuffer: true },
        maxTileCacheSize: 100,
        transformRequest: (url, resourceType) => {
          if (resourceType === 'Tile' || resourceType === 'Source') {
            debugLogger.debug(`Loading ${resourceType}: ${url}`);
            return {
              url,
              credentials: 'same-origin',
            };
          }
          return { url };
        },
      });

      map.current = instance;
      setMapInstance(instance);
      attachMapEventHandlers(instance, styleUrl, safeCenter, safeZoom);
    },
    [attachMapEventHandlers]
  );

  const getFallbackCenter = useCallback((): [number, number] => {
    // Guard against undefined COUNTRIES object or invalid country code
    if (!selectedCountry || !COUNTRIES || !COUNTRIES[selectedCountry]) {
      if (selectedCountry && !COUNTRIES[selectedCountry]) {
        logger.warn('MapView: Invalid selectedCountry value:', selectedCountry);
      }
      return [175.0, -18.0];
    }

    const countryData = COUNTRIES[selectedCountry];
    const center = countryData?.center;

    if (
      Array.isArray(center) &&
      center.length === 2 &&
      Number.isFinite(center[0]) &&
      Number.isFinite(center[1])
    ) {
      return [center[0], center[1]];
    }

    logger.warn('MapView: Country data has invalid center:', {
      selectedCountry,
      center,
    });
    return [175.0, -18.0];
  }, [selectedCountry]);

  // Initialize map
  useEffect(() => {
    if (map.current) return;

    // Safely get country center, with fallback if country is invalid
    const countryData = selectedCountry && COUNTRIES ? COUNTRIES[selectedCountry] : null;
    let initialCenter = getFallbackCenter();
    let initialZoom = countryData?.zoom ?? 5;

    // Final safety check: ensure we have valid finite numbers
    if (
      !Array.isArray(initialCenter) ||
      initialCenter.length !== 2 ||
      !Number.isFinite(initialCenter[0]) ||
      !Number.isFinite(initialCenter[1])
    ) {
      logger.error('MapView: Invalid initialCenter detected, using hardcoded fallback', {
        initialCenter,
        selectedCountry,
      });
      initialCenter = [175.0, -18.0];
    }

    if (!Number.isFinite(initialZoom) || initialZoom <= 0) {
      logger.error('MapView: Invalid initialZoom detected, using fallback', {
        initialZoom,
        selectedCountry,
      });
      initialZoom = 5;
    }

    createMapInstance({
      styleUrl: basemapStyleRef.current,
      center: initialCenter as [number, number],
      zoom: initialZoom,
    });

    return () => {
      if (map.current) {
        map.current.remove();
        map.current = null;
        setMapInstance(null);
      }
    };
    // Not basemapStyle: this cleanup runs before the layer components' effects, so they would
    // restart against a removed map and crash the page. The effect below changes the basemap.
  }, [createMapInstance, getFallbackCenter, selectedCountry]);

  // Handle country-based map positioning when real data is enabled
  useEffect(() => {
    if (!map.current || !mapLoaded || !selectedCountry) return;
    if (skipNextCountryFlyToRef.current) {
      skipNextCountryFlyToRef.current = false;
      return;
    }

    // The map is created at the country's own view, so a first load has nowhere to fly to.
    // Flying there anyway overwrote the view restored from a reload or a shared link, and the
    // view the dashboard framed on the storm. Only a change of country needs a flight.
    if (lastFlownCountryRef.current === null || lastFlownCountryRef.current === selectedCountry) {
      lastFlownCountryRef.current = selectedCountry;
      return;
    }
    lastFlownCountryRef.current = selectedCountry;

    const country = COUNTRIES[selectedCountry];
    if (country) {
      map.current.flyTo({
        center: country.center,
        zoom: country.zoom,
        duration: 2000,
      });
    }
  }, [selectedCountry, mapLoaded]);

  // View changes asked for by the Map Controls. Each request carries a nonce, so asking for the same view
  // twice (after panning away) still moves the map. The command already handled on mount is not replayed.
  const handledViewCommandRef = useRef<number | null>(viewCommand?.nonce ?? null);
  useEffect(() => {
    if (!viewCommand || !mapLoaded || !map.current) return;
    if (handledViewCommandRef.current === viewCommand.nonce) return;
    handledViewCommandRef.current = viewCommand.nonce;
    void applyMapViewCommand(
      map.current,
      viewCommand.kind,
      selectedCountry ?? null,
      viewCommand.bounds
    );
  }, [viewCommand, mapLoaded, selectedCountry]);

  useEffect(() => {
    if (typeof isCyclonePlaying !== 'boolean') return;
    setIsAnimationPlaying(prev => (prev === isCyclonePlaying ? prev : isCyclonePlaying));
  }, [isCyclonePlaying]);

  useEffect(() => {
    mapStyleRef.current = mapStyle;
  }, [mapStyle]);

  useEffect(() => {
    if (!wmsWarning) return;
    const id = window.setTimeout(() => setWmsWarning(null), 7000);
    return () => window.clearTimeout(id);
  }, [wmsWarning]);

  // Recreate the map on basemap change to avoid flaky style swap behavior.
  useEffect(() => {
    if (!map.current || !mapLoaded) return;

    // Compare basemap styles - handle both string URLs and style objects
    const isSameBasemap =
      appliedBasemapStyleRef.current === basemapStyle ||
      (typeof appliedBasemapStyleRef.current === 'object' &&
        typeof basemapStyle === 'object' &&
        JSON.stringify(appliedBasemapStyleRef.current) === JSON.stringify(basemapStyle));

    if (isSameBasemap) return;

    logger.log('[Basemap] Recreating map for basemap change', {
      from:
        typeof appliedBasemapStyleRef.current === 'string'
          ? appliedBasemapStyleRef.current
          : (appliedBasemapStyleRef.current as any)?.name || 'custom',
      to: typeof basemapStyle === 'string' ? basemapStyle : (basemapStyle as any)?.name || 'custom',
    });

    tileErrorCountRef.current = 0;
    setBasemapError(null);
    styleLoadAttemptsRef.current = 0;

    const currentCenter = map.current.getCenter();
    const safeCenter: [number, number] =
      Number.isFinite(currentCenter.lng) && Number.isFinite(currentCenter.lat)
        ? [currentCenter.lng, currentCenter.lat]
        : getFallbackCenter();
    const currentZoom = map.current.getZoom();
    const countryData = selectedCountry ? COUNTRIES[selectedCountry] : null;
    const safeZoom = Number.isFinite(currentZoom) ? currentZoom : (countryData?.zoom ?? 5);
    const currentBearing = map.current.getBearing();
    const safeBearing = Number.isFinite(currentBearing) ? currentBearing : 0;
    const currentPitch = map.current.getPitch();
    const safePitch = Number.isFinite(currentPitch) ? currentPitch : 0;

    if (safeCenter[0] !== currentCenter.lng || safeCenter[1] !== currentCenter.lat) {
      logger.error('MapView: Invalid current center during basemap recreation, using fallback.', {
        currentCenter,
        safeCenter,
      });
    }

    skipNextCountryFlyToRef.current = true;
    setMapLoaded(false);
    map.current.remove();
    map.current = null;
    setMapInstance(null);

    createMapInstance({
      styleUrl: basemapStyle,
      center: safeCenter,
      zoom: safeZoom,
      bearing: safeBearing,
      pitch: safePitch,
    });
    setStyleChangeCounter(prev => prev + 1);
  }, [basemapStyle, mapLoaded, createMapInstance, getFallbackCenter, selectedCountry]);

  // Apply 2D/3D camera and best-effort basemap building extrusions.
  useEffect(() => {
    if (!map.current || !mapLoaded) return;

    const m = map.current;

    const apply3DMode = () => {
      if (!m || !m.isStyleLoaded()) return;

      const layers = m.getStyle()?.layers || [];
      const customExtrusionLayerId = 'copilot-3d-buildings';
      const nativeExtrusionLayerIds = layers
        .filter(
          layer =>
            layer.type === 'fill-extrusion' &&
            layer.id !== customExtrusionLayerId &&
            layer.id !== REGIONAL_EXTRUSION_LAYER_ID
        )
        .map(layer => layer.id);
      const setLayerVisibilityIfNeeded = (layerId: string, visibility: 'visible' | 'none') => {
        if (!m.getLayer(layerId)) return;
        const currentVisibility = m.getLayoutProperty(layerId, 'visibility');
        const normalizedCurrent = currentVisibility === 'none' ? 'none' : 'visible';
        if (normalizedCurrent !== visibility) {
          m.setLayoutProperty(layerId, 'visibility', visibility);
        }
      };
      const targetPitch = is3DView ? 52 : 0;
      const targetBearing = is3DView ? -15 : 0;
      const pitchDelta = Math.abs(m.getPitch() - targetPitch);
      const bearingDelta = Math.abs(((((m.getBearing() - targetBearing) % 360) + 540) % 360) - 180);

      if (pitchDelta > 0.2 || bearingDelta > 0.2) {
        // Cancel queued camera transitions to keep 2D/3D switching responsive.
        m.stop();
        m.easeTo({ pitch: targetPitch, bearing: targetBearing, duration: 350, essential: true });
      }

      if (is3DView) {
        // Hide native extrusion layers and render a stronger custom layer for
        // consistent 3D readability across different basemap styles.
        nativeExtrusionLayerIds.forEach(layerId => {
          setLayerVisibilityIfNeeded(layerId, 'none');
        });

        // Create/update custom extrusion from a building source-layer when available.
        const candidateLayer = layers.find(layer => {
          const sourceLayer = (layer as any)['source-layer'];
          return (
            typeof sourceLayer === 'string' &&
            /building/i.test(sourceLayer) &&
            typeof (layer as any).source === 'string'
          );
        }) as
          | (maplibregl.LayerSpecification & {
              source?: string;
              'source-layer'?: string;
            })
          | undefined;

        if (candidateLayer?.source && candidateLayer['source-layer']) {
          const beforeId = layers.find(layer => layer.type === 'symbol')?.id;
          const baseHeightExpr: maplibregl.ExpressionSpecification = [
            'min',
            [
              'coalesce',
              ['to-number', ['get', 'height']],
              ['to-number', ['get', 'render_height']],
              ['*', ['to-number', ['get', 'building:levels']], 3.2],
              REALISTIC_BUILDING_FALLBACK_HEIGHT,
            ],
            REALISTIC_BUILDING_MAX_HEIGHT,
          ];

          const extrusionHeightExpr: maplibregl.ExpressionSpecification = [
            'interpolate',
            ['linear'],
            ['zoom'],
            STRONG_BUILDING_EXTRUSION_MIN_ZOOM,
            ['max', ['*', baseHeightExpr, ['*', 1.35, extrusionExaggeration]], 8],
            14,
            ['max', ['*', baseHeightExpr, ['*', 1.65, extrusionExaggeration]], 14],
            16,
            ['max', ['*', baseHeightExpr, ['*', 1.9, extrusionExaggeration]], 20],
          ];

          const extrusionLayer: maplibregl.AddLayerObject = {
            id: customExtrusionLayerId,
            type: 'fill-extrusion',
            source: candidateLayer.source,
            'source-layer': candidateLayer['source-layer'],
            minzoom: STRONG_BUILDING_EXTRUSION_MIN_ZOOM,
            paint: {
              'fill-extrusion-color': '#8fa5bf',
              'fill-extrusion-height': extrusionHeightExpr,
              'fill-extrusion-base': [
                'coalesce',
                ['to-number', ['get', 'min_height']],
                ['*', ['to-number', ['get', 'building:min_level']], 3.2],
                0,
              ],
              'fill-extrusion-opacity': 0.86,
            },
          };

          if (!m.getLayer(customExtrusionLayerId)) {
            if (beforeId) {
              m.addLayer(extrusionLayer, beforeId);
            } else {
              m.addLayer(extrusionLayer);
            }
          } else {
            m.setPaintProperty(
              customExtrusionLayerId,
              'fill-extrusion-height',
              extrusionHeightExpr
            );
            m.setPaintProperty(customExtrusionLayerId, 'fill-extrusion-opacity', 0.86);
          }
        }

        setLayerVisibilityIfNeeded(customExtrusionLayerId, 'visible');
      } else {
        nativeExtrusionLayerIds.forEach(layerId => {
          setLayerVisibilityIfNeeded(layerId, 'none');
        });
        setLayerVisibilityIfNeeded(customExtrusionLayerId, 'none');
      }
    };

    if (m.isStyleLoaded()) {
      apply3DMode();
    } else {
      m.once('style.load', apply3DMode);
      return () => {
        m.off('style.load', apply3DMode);
      };
    }
  }, [is3DView, mapLoaded, styleChangeCounter]);

  // Add district polygon layers after map loads
  useEffect(() => {
    if (!map.current || !mapLoaded) return;

    const m = map.current;
    const hazardColorExpression = createHazardColorExpression();
    const districtOutlineColorExpression = createDistrictOutlineColorExpression();
    const districtOutlineWidthExpression = createDistrictOutlineWidthExpression();

    const addDistrictLayers = () => {
      logger.log(
        '[Districts] Adding district layers (styleChangeCounter:',
        styleChangeCounter,
        ')'
      );

      // Remove existing layers and source if they exist (handles both initial load and basemap changes)
      try {
        if (m.getLayer(DISTRICTS_HOVER_LAYER_ID)) m.removeLayer(DISTRICTS_HOVER_LAYER_ID);
        if (m.getLayer(DISTRICTS_OUTLINE_LAYER_ID)) m.removeLayer(DISTRICTS_OUTLINE_LAYER_ID);
        if (m.getLayer(DISTRICTS_FILL_LAYER_ID)) m.removeLayer(DISTRICTS_FILL_LAYER_ID);
        if (m.getSource(DISTRICTS_SOURCE_ID)) m.removeSource(DISTRICTS_SOURCE_ID);
      } catch (e) {
        logger.warn('[Districts] Cleanup error (expected on first load):', e);
      }

      // Add source for district polygons
      m.addSource(DISTRICTS_SOURCE_ID, {
        type: 'geojson',
        data: districtsGeoJSON as GeoJSON.FeatureCollection,
        promoteId: 'id', // Required for feature state
      });

      // Find first symbol layer for proper z-ordering
      // District polygons should render BELOW roads, buildings, and cyclone layers
      // but ABOVE the basemap
      const layers = m.getStyle()?.layers || [];
      const firstSymbolLayer = layers.find(layer => layer.type === 'symbol');
      const beforeId = firstSymbolLayer?.id;

      // Add fill layer for districts with scale-dependent opacity
      m.addLayer(
        {
          id: DISTRICTS_FILL_LAYER_ID,
          type: 'fill',
          source: DISTRICTS_SOURCE_ID,
          paint: {
            'fill-color': hazardColorExpression,
            'fill-opacity': createScaleDependentOpacity(LAYER_OPACITY.district.fill),
            'fill-opacity-transition': { duration: 300 },
          },
        },
        beforeId
      );

      // Add outline layer for clean borders
      m.addLayer(
        {
          id: DISTRICTS_OUTLINE_LAYER_ID,
          type: 'line',
          source: DISTRICTS_SOURCE_ID,
          paint: {
            'line-color': districtOutlineColorExpression,
            'line-width': districtOutlineWidthExpression,
            'line-opacity': LAYER_OPACITY.district.outline,
          },
        },
        beforeId
      );

      // Add hover highlight layer (initially invisible)
      m.addLayer(
        {
          id: DISTRICTS_HOVER_LAYER_ID,
          type: 'fill',
          source: DISTRICTS_SOURCE_ID,
          paint: {
            'fill-color': '#ffffff',
            'fill-opacity': ['case', ['boolean', ['feature-state', 'hover'], false], 0.3, 0],
          },
        },
        beforeId
      );

      logger.log('[Districts] District layers added successfully');
    };

    return whenStyleReady(m, addDistrictLayers);
  }, [mapLoaded, styleChangeCounter]); // Re-run when style changes

  // Whatever order the layers arrived in, draw them in the one order (see layerStack).
  useEffect(() => {
    const m = map.current;
    if (!m || !mapLoaded) return;
    const apply = () => enforceLayerStack(m);
    apply();
    m.on('styledata', apply);
    return () => {
      m.off('styledata', apply);
    };
  }, [mapLoaded, styleChangeCounter]);

  // Update regional impacts 3D extrusion based on selected metric.
  useEffect(() => {
    if (!map.current || !mapLoaded) return;

    const m = map.current;
    let rafId = 0;

    const ensureRegionalExtrusionLayer = () => {
      // Guard against stale map references after map recreation
      if (!m || !m.getStyle() || !m.isStyleLoaded()) return;
      if (!m.getSource(REGIONAL_IMPACTS_SOURCE_ID)) return;

      const beforeId = m.getStyle()?.layers?.find(layer => layer.type === 'symbol')?.id;

      if (!m.getLayer(REGIONAL_EXTRUSION_LAYER_ID)) {
        const layer: maplibregl.AddLayerObject = {
          id: REGIONAL_EXTRUSION_LAYER_ID,
          type: 'fill-extrusion',
          source: REGIONAL_IMPACTS_SOURCE_ID,
          layout: {
            visibility: 'none',
          },
          paint: {
            'fill-extrusion-color': '#f43f5e',
            'fill-extrusion-opacity': 0.82,
            'fill-extrusion-base': 0,
            'fill-extrusion-height': 0,
          },
        };

        if (beforeId) {
          m.addLayer(layer, beforeId);
        } else {
          m.addLayer(layer);
        }
      }
    };

    const applyRegionalExtrusion = () => {
      // Guard against stale map references after map recreation
      if (!m || !m.getStyle() || !m.isStyleLoaded()) return;

      ensureRegionalExtrusionLayer();
      if (!m.getLayer(REGIONAL_EXTRUSION_LAYER_ID)) return;

      if (!is3DView || extrusionMode === 'none') {
        const currentVisibility = m.getLayoutProperty(REGIONAL_EXTRUSION_LAYER_ID, 'visibility');
        if (currentVisibility !== 'none') {
          m.setLayoutProperty(REGIONAL_EXTRUSION_LAYER_ID, 'visibility', 'none');
        }
        return;
      }

      let rawExtrusionHeight: maplibregl.ExpressionSpecification;
      if (extrusionMode === 'loss') {
        const lossStops =
          selectedCountry === 'WS'
            ? [0, 0, 50000, 50, 250000, 150, 750000, 360, 3000000, 900]
            : [0, 0, 100000, 40, 1000000, 120, 10000000, 380, 100000000, 900];
        rawExtrusionHeight = [
          'interpolate',
          ['linear'],
          ['to-number', ['get', 'Total_Loss']],
          ...lossStops,
        ];
      } else {
        rawExtrusionHeight = [
          'interpolate',
          ['linear'],
          ['to-number', ['get', 'Max_Wind_Gusts']],
          0,
          0,
          60,
          120,
          120,
          360,
          180,
          780,
          240,
          1300,
        ];
      }

      // Keep bars readable when zoomed in, but avoid unrealistic spikes at country-scale zoom.
      // MapLibre requires ["zoom"] to be the input of a top-level step/interpolate expression.
      const extrusionHeight: maplibregl.ExpressionSpecification = [
        'interpolate',
        ['linear'],
        ['zoom'],
        5,
        ['*', rawExtrusionHeight, ['*', 0.2, extrusionExaggeration]],
        7,
        ['*', rawExtrusionHeight, ['*', 0.35, extrusionExaggeration]],
        9,
        ['*', rawExtrusionHeight, ['*', 0.55, extrusionExaggeration]],
        11,
        ['*', rawExtrusionHeight, ['*', 0.8, extrusionExaggeration]],
        13,
        ['*', rawExtrusionHeight, extrusionExaggeration],
      ];

      const extrusionColorExpression =
        mapStyleRef.current === 'wind'
          ? createWindColorExpression()
          : createLossColorExpression(selectedCountry);

      m.setLayoutProperty(REGIONAL_EXTRUSION_LAYER_ID, 'visibility', 'visible');
      m.setPaintProperty(REGIONAL_EXTRUSION_LAYER_ID, 'fill-extrusion-height', extrusionHeight);
      m.setPaintProperty(
        REGIONAL_EXTRUSION_LAYER_ID,
        'fill-extrusion-color',
        extrusionColorExpression
      );
      m.setPaintProperty(REGIONAL_EXTRUSION_LAYER_ID, 'fill-extrusion-opacity', 0.72);
    };

    const scheduleRegionalExtrusionUpdate = () => {
      // Guard against scheduling updates after map has been destroyed
      if (!m || !m.getStyle()) return;
      if (rafId) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = 0;
        applyRegionalExtrusion();
      });
    };

    // Only schedule initial update if style is loaded
    if (m.isStyleLoaded()) {
      scheduleRegionalExtrusionUpdate();
    }

    m.on('styledata', scheduleRegionalExtrusionUpdate);
    m.on('sourcedata', scheduleRegionalExtrusionUpdate);

    return () => {
      if (rafId) {
        window.cancelAnimationFrame(rafId);
      }
      m.off('styledata', scheduleRegionalExtrusionUpdate);
      m.off('sourcedata', scheduleRegionalExtrusionUpdate);
    };
  }, [
    mapLoaded,
    is3DView,
    extrusionMode,
    extrusionExaggeration,
    styleChangeCounter,
    selectedCountry,
  ]);

  // Keep extrusion colors aligned with map mode changes without altering the main effect signature.
  useEffect(() => {
    if (!map.current || !mapLoaded || !is3DView || extrusionMode === 'none') return;
    if (!map.current.getLayer(REGIONAL_EXTRUSION_LAYER_ID)) return;

    const colorExpression =
      mapStyle === 'wind'
        ? createWindColorExpression()
        : createLossColorExpression(selectedCountry);
    map.current.setPaintProperty(
      REGIONAL_EXTRUSION_LAYER_ID,
      'fill-extrusion-color',
      colorExpression
    );
  }, [mapLoaded, is3DView, extrusionMode, mapStyle, selectedCountry]);

  // Handle district hover and click interactions
  useEffect(() => {
    if (!map.current || !mapLoaded) return;

    const m = map.current;
    let hoveredDistrictId: string | number | null = null;

    // Change cursor on hover
    const handleMouseEnter = () => {
      m.getCanvas().style.cursor = 'pointer';
    };

    const handleMouseLeave = () => {
      m.getCanvas().style.cursor = '';
      if (hoveredDistrictId !== null) {
        m.setFeatureState({ source: DISTRICTS_SOURCE_ID, id: hoveredDistrictId }, { hover: false });
        hoveredDistrictId = null;
      }
    };

    const handleMouseMove = (e: maplibregl.MapLayerMouseEvent) => {
      if (e.features && e.features.length > 0) {
        const feature = e.features[0];
        const featureId = feature.id;

        if (hoveredDistrictId !== null && hoveredDistrictId !== featureId) {
          m.setFeatureState(
            { source: DISTRICTS_SOURCE_ID, id: hoveredDistrictId },
            { hover: false }
          );
        }

        if (featureId !== undefined && featureId !== null) {
          hoveredDistrictId = featureId;
          m.setFeatureState({ source: DISTRICTS_SOURCE_ID, id: featureId }, { hover: true });
        }
      }
    };

    const handleClick = (e: maplibregl.MapLayerMouseEvent) => {
      if (e.features && e.features.length > 0) {
        const feature = e.features[0];
        const props = feature.properties as unknown as DistrictGeoProperties;

        // Close existing popup using ref
        if (popupRef.current) {
          popupRef.current.remove();
        }

        // Create styled popup and store in ref
        popupRef.current = new maplibregl.Popup({
          closeButton: true,
          closeOnClick: true,
          maxWidth: '280px',
          className: 'district-popup',
        })
          .setLngLat(e.lngLat)
          .setDOMContent(createDistrictPopupNode(props, filters.selectedHazards, hazards))
          .addTo(m);
      }
    };

    // Register event handlers
    m.on('mouseenter', DISTRICTS_FILL_LAYER_ID, handleMouseEnter);
    m.on('mouseleave', DISTRICTS_FILL_LAYER_ID, handleMouseLeave);
    m.on('mousemove', DISTRICTS_FILL_LAYER_ID, handleMouseMove);
    m.on('click', DISTRICTS_FILL_LAYER_ID, handleClick);

    return () => {
      m.off('mouseenter', DISTRICTS_FILL_LAYER_ID, handleMouseEnter);
      m.off('mouseleave', DISTRICTS_FILL_LAYER_ID, handleMouseLeave);
      m.off('mousemove', DISTRICTS_FILL_LAYER_ID, handleMouseMove);
      m.off('click', DISTRICTS_FILL_LAYER_ID, handleClick);
      if (popupRef.current) {
        popupRef.current.remove();
        popupRef.current = null;
      }
    };
  }, [mapLoaded, filters.selectedHazards, hazards]);

  // District fill should only visualize hazard filtering.
  // Regional impacts owns the loss/wind choropleth, so keep district fill out of the way
  // when no hazard filter is active.
  useEffect(() => {
    if (!map.current || !mapLoaded) return;

    const m = map.current;

    if (!m.getLayer(DISTRICTS_FILL_LAYER_ID)) return;

    if (filters.selectedHazards.length === 0) {
      // No hazard filter selected: let the regional layer remain visually dominant.
      m.setPaintProperty(DISTRICTS_FILL_LAYER_ID, 'fill-color', createHazardColorExpression());
      m.setPaintProperty(DISTRICTS_FILL_LAYER_ID, 'fill-opacity', 0);
      m.setPaintProperty(
        DISTRICTS_OUTLINE_LAYER_ID,
        'line-opacity',
        Math.max(0.06, LAYER_OPACITY.district.outline * 0.45)
      );
    } else {
      const opacityScale = layerOpacity / 100;

      // Build case expression for selected hazards
      // Map UI hazard IDs to exposure field keys first
      const selectedMappedHazards = Array.from(
        new Set(
          filters.selectedHazards.flatMap(uiHazardId => UI_HAZARD_TO_EXPOSURE_MAP[uiHazardId] || [])
        )
      );

      // TypeScript assertions needed due to MapLibre's complex expression types
      const caseArgs: (maplibregl.ExpressionSpecification | string)[] = [];
      for (const hazard of selectedMappedHazards) {
        caseArgs.push([
          '==',
          ['get', 'primaryHazard'],
          hazard,
        ] as maplibregl.ExpressionSpecification);
        caseArgs.push(getHazardColor(hazard));
      }
      caseArgs.push('#9CA3AF'); // fallback for non-matching

      // Type assertion required for dynamic case expression construction
      const colorExpression = ['case', ...caseArgs] as maplibregl.ExpressionSpecification;

      m.setPaintProperty(DISTRICTS_FILL_LAYER_ID, 'fill-color', colorExpression);

      // Build max exposure expression for selected hazards using shared mapping
      // Reuse selectedMappedHazards already defined above
      const exposureExpressions = selectedMappedHazards
        .filter(h => HAZARD_EXPOSURE_FIELDS[h])
        .map(h => ['get', HAZARD_EXPOSURE_FIELDS[h]] as maplibregl.ExpressionSpecification);

      if (exposureExpressions.length > 0) {
        // Type assertion required for dynamic max expression construction
        const maxExposure: maplibregl.ExpressionSpecification =
          exposureExpressions.length === 1
            ? exposureExpressions[0]
            : (['max', ...exposureExpressions] as maplibregl.ExpressionSpecification);

        // Opacity based on exposure level
        const opacityExpression: maplibregl.ExpressionSpecification = [
          'interpolate',
          ['linear'],
          maxExposure,
          0,
          0.15 * opacityScale,
          0.5,
          0.4 * opacityScale,
          1,
          0.6 * opacityScale,
        ];

        m.setPaintProperty(DISTRICTS_FILL_LAYER_ID, 'fill-opacity', opacityExpression);
      } else {
        // No valid exposure fields for selected hazards, use low opacity
        m.setPaintProperty(DISTRICTS_FILL_LAYER_ID, 'fill-opacity', 0.15 * (layerOpacity / 100));
      }
    }
  }, [filters.selectedHazards, mapLoaded, layerOpacity]);

  // Note: Mock hazard zones and event markers removed - now using real data from THREDDS server via RealData Layers

  return (
    <div className="relative flex-1 h-full">
      <div ref={mapContainer} className="w-full h-full" />
      <div id="map-overlay-root" className="absolute inset-0 z-[60] pointer-events-none" />

      {showOverlays && selectedCountry && (
        <HazardScenarioBadge
          selection={hazardScenarioSelection ?? null}
          countryName={COUNTRIES[selectedCountry]?.name ?? selectedCountry}
          visible={showInundationLayer}
          modelledArea={HAZARD_MODELLED_AREA[selectedCountry]}
        />
      )}

      {showOverlays && showInundationLayer && hazardScenarioSelection && mapInstance && (
        <FloodMapKey
          map={mapInstance}
          scenarioKey={JSON.stringify(hazardScenarioSelection)}
          shallowestShownM={shallowestShownM(hazardScenarioSelection.product)}
        />
      )}

      {showOverlays && wmsWarning && (
        <div className="absolute top-4 right-4 z-[25] max-w-[calc(100vw-2rem)] rounded-lg border border-amber-500/40 bg-slate-900/90 px-3 py-2 text-xs text-amber-200 shadow-lg backdrop-blur">
          {wmsWarning}
        </div>
      )}

      {showRegionalDebugPanel && regionalImpactsDebug && (
        <div className="pointer-events-none absolute bottom-4 left-4 z-[26] max-w-[min(24rem,calc(100vw-2rem))] rounded-lg border border-cyan-400/30 bg-slate-950/90 px-3 py-2 text-xs text-slate-100 shadow-xl backdrop-blur">
          <div className="mb-1 font-semibold text-cyan-300">Regional Debug</div>
          <div className="grid grid-cols-2 gap-x-3 gap-y-1 font-mono text-xs">
            <span className="text-slate-400">country</span>
            <span>{regionalImpactsDebug.countryCode ?? 'null'}</span>
            <span className="text-slate-400">style</span>
            <span>{regionalImpactsDebug.mapStyle}</span>
            <span className="text-slate-400">loading</span>
            <span>{regionalImpactsDebug.loading ? 'true' : 'false'}</span>
            <span className="text-slate-400">error</span>
            <span className="truncate">{regionalImpactsDebug.error ?? 'none'}</span>
            <span className="text-slate-400">features</span>
            <span>{regionalImpactsDebug.featureCount}</span>
            <span className="text-slate-400">sector</span>
            <span>{regionalImpactsDebug.sectorFeatureCount}</span>
            <span className="text-slate-400">Total_Loss</span>
            <span>{regionalImpactsDebug.hasTotalLoss ? 'yes' : 'no'}</span>
            <span className="text-slate-400">Max_Wind_Gusts</span>
            <span>{regionalImpactsDebug.hasMaxWindGusts ? 'yes' : 'no'}</span>
            <span className="text-slate-400">selected</span>
            <span className="truncate">{regionalImpactsDebug.selectedRegion ?? 'none'}</span>
          </div>
        </div>
      )}

      {showOverlays && showCycloneAnimation && storyMode && mapInstance && (
        <CycloneStoryOverlay
          map={mapInstance}
          forecastTrack={cycloneForecast ?? null}
          storyBeats={storyBeats}
          currentIndex={currentCycloneIndex}
          onSelect={handleStorySelect}
          onExit={() => onStoryModeChange?.(false)}
        />
      )}

      {/* Map Title Overlay */}
      {/* MapTitleOverlay removed - info now in UnifiedMapLegend and top controls */}
      {/* Real Data Layers */}
      {mapInstance && (
        <>
          <RealDataLayers
            key={`real-data-${selectedCountry}-${basemapStyle}-${styleChangeCounter}-${hazardRetryKey}`}
            map={mapInstance}
            countryCode={selectedCountry}
            visible={true}
            cycloneTrackData={cycloneTrackData}
            // Always render static track when it exists (historical cyclone track)
            // The animated forecast and historical track are independent features
            showCycloneTrack={hasStaticCycloneTrack}
            mapStyle={mapStyle}
            basemapStyle={basemapStyle}
            styleChangeCounter={styleChangeCounter}
            filters={filters}
            showWindLayer={showWindLayer}
            showInundationLayer={showInundationLayer}
            onLoadingChange={onLayersLoadingChange}
            onHazardLayerIssue={onHazardLayerIssue}
            onActiveLayersChange={onActiveWmsLayersChange}
            partnerHazardLayers={partnerHazardLayers}
            dataReady={dataReady}
            hazardScenarioSelection={hazardScenarioSelection}
            hazardLayerMode={hazardLayerMode}
            layerOpacityScale={layerOpacity}
            legendSettings={legendSettings}
          />
          <RegionalImpactsLayer
            key={`regional-impacts-${selectedCountry}-${basemapStyle}-${styleChangeCounter}`}
            map={mapInstance}
            visible={showImpactShading}
            mapStyle={mapStyle}
            styleChangeCounter={styleChangeCounter}
            selectedRegion={selectedRegion}
            onRegionSelect={onRegionSelect}
            countryCode={selectedCountry}
            regionalImpactsData={regionalImpactsData}
            regionalSummaryData={regionalSummaryData}
            legendSettings={legendSettings}
            layerOpacityScale={layerOpacity}
            forecastDanger={forecastDanger}
            onDebugStateChange={setRegionalImpactsDebug}
          />
          <DamagedAreaLabels
            key={`damaged-labels-${selectedCountry}-${basemapStyle}-${styleChangeCounter}`}
            map={mapInstance}
            areas={
              showImpactShading && (forecastDanger || mapStyle === 'loss')
                ? regionalImpactsData
                : null
            }
            measure={forecastDanger ? 'people' : 'loss'}
          />
          <DamagedBuildingsLayer
            key={`damaged-buildings-${selectedCountry}-${basemapStyle}-${styleChangeCounter}`}
            map={mapInstance}
            data={damagedBuildings ?? null}
            thresholds={legendSettings?.buildings}
            visible={!!damagedBuildings}
            styleChangeCounter={styleChangeCounter}
          />
          <PacificEezLayer
            key={`pacific-eez-${basemapStyle}-${styleChangeCounter}`}
            map={mapInstance}
            visible={showEez}
            selectedCountry={selectedCountry ?? ''}
            dark={typeof basemapStyle === 'string' && /dark/i.test(basemapStyle)}
            retryKey={eezRetryKey}
            onStatusChange={onEezStatusChange}
          />
          <DamagedRoadsLayer
            key={`damaged-roads-${selectedCountry}-${basemapStyle}-${styleChangeCounter}`}
            map={mapInstance}
            thresholds={legendSettings?.roads}
            data={damagedRoads ?? null}
            visible={!!damagedRoads}
            styleChangeCounter={styleChangeCounter}
          />
          {hasAnimatedCycloneForecast && (
            <CycloneAnimationLayer
              map={mapInstance}
              forecastTrack={cycloneForecast}
              isVisible={showCycloneAnimation}
              uiVisible={showOverlays && showCycloneAnimation}
              onClose={() => onCycloneAnimationChange?.(false)}
              onPlayingChange={handleCyclonePlayingChange}
              onTimestepChange={onCycloneTimestepChange}
              isLeftPanelOpen={isLeftPanelOpen}
              isRightPanelOpen={isRightPanelOpen}
              controlsContainer={cycloneControlsHost}
              isPlayingExternal={isCyclonePlaying}
              alwaysDocked={true}
              storyMode={storyMode}
              storyBeats={storyBeats}
              onStoryModeChange={onStoryModeChange}
              currentIndexExternal={currentCycloneIndex}
              onCurrentIndexChange={handleStorySelect}
              showStoryBeatCard={false}
            />
          )}
        </>
      )}
      {/* PDIEDataLayers disabled - using local data files instead of THREDDS PDIE output */}
      {/* <PDIEDataLayers
        map={map.current}
        countryCode="VU"
        visible={true}
      /> */}

      {/* Cyclone Animation Toggle Button */}
      {hasAnimatedCycloneForecast && showOverlays && showCycloneToggle && (
        <CycloneAnimationToggle
          isVisible={showCycloneAnimation}
          isPlaying={isAnimationPlaying}
          onToggleVisibility={() => onCycloneAnimationChange?.(!showCycloneAnimation)}
        />
      )}

      {/* Basemap Error Notification */}
      {basemapError && (
        <div className="absolute top-20 left-1/2 -translate-x-1/2 z-[60] pointer-events-auto">
          <div className="glass-panel px-6 py-4 rounded-lg border-2 border-amber-500/50 bg-amber-900/30 backdrop-blur-sm max-w-md animate-fadeSlide">
            <div className="flex items-start gap-3">
              <div className="flex-shrink-0 w-6 h-6 rounded-full bg-amber-500/20 flex items-center justify-center">
                <span className="text-amber-400 text-lg">⚠️</span>
              </div>
              <div className="flex-1">
                <h4 className="text-sm font-semibold text-amber-300 mb-1">Basemap Loading Issue</h4>
                <p className="text-xs text-amber-200/90 mb-3">{basemapError}</p>
                <div className="flex gap-2">
                  <button
                    onClick={() => {
                      setBasemapError(null);
                      tileErrorCountRef.current = 0;
                      // Force reload by incrementing counter
                      setStyleChangeCounter(prev => prev + 1);
                    }}
                    className="px-3 py-1.5 bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 text-xs font-medium rounded transition-colors"
                  >
                    Retry
                  </button>
                  <button
                    onClick={() => setBasemapError(null)}
                    className="px-3 py-1.5 bg-slate-700/50 hover:bg-slate-700 text-slate-300 text-xs font-medium rounded transition-colors"
                  >
                    Dismiss
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
