'use client';

import T from '@/i18n/T';
import { reportGuide } from '@/utils/reportGuide';
import { mapWidthKm, type BoundsLike } from '@/utils/mapScale';
import { getReportContact, type CountryCode } from '@/config/registry';
import {
  ASSESSMENT_FIGURE_DEFINITIONS,
  ASSESSMENT_LIMITATIONS,
  assessmentInterpretation,
  assessmentMapCaption,
  assessmentMapKey,
  assessmentMethodRows,
  namedAreaCount,
} from '@/utils/assessmentReport';
import {
  csvCells,
  coverageOf,
  partialLabel,
  totalRowLabel,
  isAssetRecord,
  oneViewOfLoss,
  lossSourceNote,
  knownNumber,
  knownTotal,
  pdfFigure,
  pdfHeadlineTotals,
  situationNarrative as situationText,
} from '@/utils/lossFigures';
import { useEffect, useRef, useState, type ComponentType } from 'react';
import { createPortal } from 'react-dom';
import { menuPlacement } from '@/utils/menuPlacement';
import { currencyStatement, toDisplayAmount, useDisplayCurrency } from '@/utils/displayCurrency';
import { ChevronDown, Download, FileDown, FileSpreadsheet, Loader2 } from 'lucide-react';
import type { ForecastExposure } from '@/utils/forecastExposure';
import { forecastCsvRows, type ForecastExportMeta } from '@/utils/forecastBriefing';
import { briefDashboardLink } from '@/utils/briefLink';
import { withMapFramedOn } from '@/utils/briefMapFrame';
import { buildForecastBrief, type ForecastBriefContext } from '@/utils/forecastBrief';
import REFPDFTemplate from './REFPDFTemplate';
import { Event, ExposureData, EconomicDamageData, Hazard, Sector } from '@/types';
import QRCode from 'qrcode';
import { getCountrySlugFromCode } from '@/utils/countrySlug';
import { logger } from '@/utils/logger';
import {
  HAZARD_MODELLED_AREA,
  HazardScenarioSelection,
  describeHazardScenario,
} from '@/data/realThreddsLayers';
import PDFPreviewModal, { PDFTemplate } from './PDFPreviewModal';
import { depthLegendItems } from '@/utils/mapExport';
import { mapShowsScenario, scenarioCsvRows } from '@/utils/scenarioExport';
import ScenarioPDFTemplate from './ScenarioPDFTemplate';
import { buildScenarioReport, type ScenarioReport } from '@/utils/scenarioReport';
import type { HazardScenarioBreakdown } from '@/utils/realDataLoader';
import { showsScenarioDepths } from '@/utils/hazardZarrMapLayer';
import {
  PDF_TEMPLATE_CONFIG,
  getPdfContentBottomMm,
  getPdfContentWidthMm,
  getPdfKeyFigureIconLayout,
} from './pdfTemplateConfig';

const normalizeBasePath = (basePath?: string) => {
  if (!basePath || basePath === '/') {
    return '';
  }
  const withLeadingSlash = basePath.startsWith('/') ? basePath : `/${basePath}`;
  return withLeadingSlash.replace(/\/+$/, '');
};

const DEFAULT_PRODUCTION_BASE_PATH = '/partner2';
const resolvedBasePath =
  process.env.NEXT_PUBLIC_BASE_PATH ??
  (process.env.NODE_ENV === 'production' ? DEFAULT_PRODUCTION_BASE_PATH : undefined);
const BASE_PATH = normalizeBasePath(resolvedBasePath);

// Helper to create asset URLs with correct base path
const pdfAsset = (path: string) => {
  if (!path) return path;
  if (/^(?:[a-z]+:)?\/\//i.test(path)) return path;
  if (!path.startsWith('/')) return path;
  return `${BASE_PATH}${path}`;
};

// Mirrors HazardScenarioBadge's on-screen fields (dataset, SLR, return
// period/event) as a single caption line -- see the note on the
// `hazardScenario` prop above for why this can't just ride along in the
// captured map image.
function formatHazardScenarioCaption(scenario: HazardScenarioSelection | null): string | null {
  if (!scenario) return null;
  return `Scenario: ${describeHazardScenario(scenario).join(' | ')}`;
}

// OCHA colour palette (RGB tuples)
const OCHA_BLUE: [number, number, number] = [0, 124, 224];
const OCHA_DARK: [number, number, number] = [2, 64, 116];
const OCHA_ORANGE: [number, number, number] = [243, 154, 34];
const TEXT_DARK: [number, number, number] = [47, 47, 47];
const TEXT_MED: [number, number, number] = [84, 84, 84];
const STRIPE: [number, number, number] = [240, 246, 252];

// A4 page geometry (mm)
const PW = PDF_TEMPLATE_CONFIG.page.widthMm;
const PH = PDF_TEMPLATE_CONFIG.page.heightMm;
const MX = PDF_TEMPLATE_CONFIG.page.horizontalMarginMm;
const CONTENT_W = getPdfContentWidthMm();

// Sector table column boundary x-positions (mm from left page edge)
// Widths: [Sector 44, Exposed 34, Damaged 34, Bldg Loss 42, Total Loss 32] = 186
const TCOL_X = [MX, MX + 44, MX + 78, MX + 112, MX + 154, MX + 186];

const FOOTER_H = PDF_TEMPLATE_CONFIG.page.footerHeightMm;
const CONTENT_TOP = PDF_TEMPLATE_CONFIG.page.contentTopMm;
const CONTENT_BOTTOM = getPdfContentBottomMm();
const TEMPLATE_PAGE1_CONTENT_TOP = PDF_TEMPLATE_CONFIG.template.page1ContentTopMm;
const TEMPLATE_CONTINUATION_CONTENT_TOP = PDF_TEMPLATE_CONFIG.template.continuationContentTopMm;
const TEMPLATE_PAGE1_MAP_SLOT = PDF_TEMPLATE_CONFIG.map.slot;
const TEMPLATE_PAGE1_QR_SLOT = PDF_TEMPLATE_CONFIG.template.qrSlot;
const TEMPLATE_KEY_FIGURE_BOXES = PDF_TEMPLATE_CONFIG.keyFigures.boxes;
const MAP_MAX_DIMENSION_PX = 2200;
const MAP_CAPTURE_TIMEOUT_MS = 1500;
const ASSET_FETCH_TIMEOUT_MS = 10000; // Increased for large SVGs in production
const LARGE_SVG_TIMEOUT_MS = 15000; // Extra time for template backgrounds

/** Minimal map type -avoids importing all of maplibre-gl into this module */
type MapLike = {
  getCanvas: () => HTMLCanvasElement;
  getBounds?: () => BoundsLike;
  once?: (event: string, callback: () => void) => void;
  triggerRepaint?: () => void;
} | null;

const withTimeout = async <T,>(promise: Promise<T>, timeoutMs: number): Promise<T | undefined> => {
  return await Promise.race([
    promise,
    new Promise<undefined>(resolve => {
      setTimeout(() => resolve(undefined), timeoutMs);
    }),
  ]);
};

const getImageElementDimensions = async (src: string): Promise<{ width: number; height: number }> =>
  await new Promise((resolve, reject) => {
    const image = new window.Image();
    image.onload = () =>
      resolve({
        width: image.naturalWidth || image.width,
        height: image.naturalHeight || image.height,
      });
    image.onerror = () => reject(new Error('Failed to measure image'));
    image.src = src;
  });

const getContainRect = (
  sourceWidth: number,
  sourceHeight: number,
  boxWidth: number,
  boxHeight: number
) => {
  const scale = Math.min(boxWidth / sourceWidth, boxHeight / sourceHeight);
  const drawWidth = sourceWidth * scale;
  const drawHeight = sourceHeight * scale;

  return {
    width: drawWidth,
    height: drawHeight,
    offsetX: (boxWidth - drawWidth) / 2,
    offsetY: (boxHeight - drawHeight) / 2,
  };
};

interface ExportButtonsProps {
  /** Where each loss table came from: the repository's files, or the partner API (TD-021) */
  lossSources?: Record<string, 'file' | 'partner_api' | 'partner_api_derived'>;
  events: Event[];
  exposureData: ExposureData[];
  economicDamageData: EconomicDamageData[];
  hazards: Hazard[];
  sectors: Sector[];
  disabled?: boolean;
  // OCHA SitRep enrichment
  countryName?: string;
  fullCountryName?: string;
  countryCode?: string;
  cycloneEventName?: string;
  impactBySector?: any[];
  nationalSummary?: any[];
  /** One row per area, for the report's "what stands out" sentences */
  regionalSummary?: Array<Record<string, unknown>>;
  /** What the map is shaded by, for the report's map caption and key */
  mapStyle?: 'loss' | 'wind';
  /** For the report's method box; anything missing is printed as not stated */
  assessmentMeta?: {
    eventDate?: string | null;
    dataSource?: string | null;
    modelRunDate?: string | null;
    areaWord?: string;
    /** Who issued the track the assessment was modelled on, when the data says (TC03, TC18) */
    trackAgency?: string | null;
  };
  mapInstance?: MapLike;
  reportLocale?: string;
  includeMapInPdf?: boolean;
  // Modelled hazard scenario currently shown on the map (dataset, sea-level-rise
  // assumption, return period/event) -- printed alongside the map caption so a
  // report retains the same decision-record provenance the on-screen badge
  // gives a live viewer. The map image itself is a raw canvas grab (see
  // captureMapCanvas) that can't include the HTML overlay, so this is drawn
  // as its own text block rather than relying on the screenshot to carry it.
  hazardScenario?: HazardScenarioSelection | null;
  /** In Scenarios and Historical Events: the PDF is this scenario's report, not the event's */
  scenarioReport?: {
    scenario: HazardScenarioSelection;
    /** Whether the flood layer is switched on */
    floodLayerOn: boolean;
    /** False while the figures on screen are still those of the previous selection */
    ready: boolean;
    riskSummary: Record<string, unknown> | null;
    breakdown: HazardScenarioBreakdown | null;
    /** The captured map carries no attribution of its own */
    credits: string;
  } | null;
  /** A Rapid Exposure Forecast is showing: CSV exports its exposure tables (framed as a
   * planning signal) and the damage-based PDF report is unavailable. */
  forecastExposure?: ForecastExposure | null;
  forecastMeta?: ForecastExportMeta;
  /** With a forecast showing, the PDF is the exposure brief built from this (two pages and a reading guide) */
  forecastBrief?: ForecastBriefContext;
  /** Where the brief's map should be framed: the islands and the part of the track near them */
  getForecastFocusBounds?: () => unknown;
  /** 'inline' is the row of buttons; 'menu' folds them into one "Export" menu */
  layout?: 'inline' | 'menu';
  /** Further actions for the menu layout (for example the map image), each closing the menu on use */
  extraActions?: ExportMenuAction[];
}

export interface ExportMenuAction {
  id: string;
  label: string;
  hint?: string;
  icon: ComponentType<{ className?: string }>;
  onClick: () => void;
  busy?: boolean;
  disabled?: boolean;
  title?: string;
  ariaLabel?: string;
}

export default function ExportButtons({
  lossSources,
  regionalSummary,
  mapStyle,
  assessmentMeta,
  events,
  exposureData,
  economicDamageData,
  hazards,
  sectors,
  disabled = false,
  countryName = 'Pacific Island Country',
  fullCountryName,
  countryCode = '',
  cycloneEventName,
  impactBySector = [],
  nationalSummary = [],
  mapInstance = null,
  reportLocale,
  includeMapInPdf = true,
  hazardScenario = null,
  scenarioReport = null,
  forecastExposure = null,
  forecastMeta,
  forecastBrief,
  getForecastFocusBounds,
  layout = 'inline',
  extraActions = [],
}: ExportButtonsProps) {
  // The damage/loss PDF can't describe a forecast. With one showing, the PDF button
  // opens the dedicated exposure brief; without brief data it is unavailable.
  const isForecastBrief = !!forecastExposure && !!forecastBrief;
  const pdfUnavailableForForecast = !!forecastExposure && !forecastBrief;
  const [exportError, setExportError] = useState<string | null>(null);
  const [isExportingPDF, setIsExportingPDF] = useState(false);
  const [isExportingCSV, setIsExportingCSV] = useState(false);
  const [showPreview, setShowPreview] = useState(false);
  const [previewData, setPreviewData] = useState<any>(null);
  const previewTemplateRef = useRef<HTMLDivElement>(null);
  const briefTemplateRef = useRef<HTMLDivElement>(null);
  const [briefPreview, setBriefPreview] = useState<{
    model: ReturnType<typeof buildForecastBrief>;
    mapImageUrl?: string;
    qrCodeSrc?: string;
    activeLayers: string[];
  } | null>(null);
  const scenarioTemplateRef = useRef<HTMLDivElement>(null);
  const [scenarioPreview, setScenarioPreview] = useState<{
    report: ScenarioReport;
    mapImageUrl?: string;
    mapNote?: string;
    legend: Array<{ label: string; color: string }>;
  } | null>(null);
  const pdfExportInFlightRef = useRef(false);
  const csvExportInFlightRef = useRef(false);

  const locale =
    reportLocale ||
    (typeof navigator !== 'undefined' && navigator.language ? navigator.language : 'en-GB');
  const integerFormatter = new Intl.NumberFormat(locale);
  // The PDF shows money as the page does: the country's own currency by default (TC08). CSV columns stay in US$.
  const displayCurrency = useDisplayCurrency();
  const compactCurrencyFormatter = new Intl.NumberFormat(locale, {
    style: 'currency',
    currency: displayCurrency.code,
    notation: 'compact',
    maximumFractionDigits: 1,
  });
  const fullCurrencyFormatter = new Intl.NumberFormat(locale, {
    style: 'currency',
    currency: displayCurrency.code,
    maximumFractionDigits: 0,
  });

  const getHazardName = (hazardId: string) =>
    hazards.find(h => h.id === hazardId)?.name || hazardId;

  const getSectorName = (sectorId: string) =>
    sectors.find(s => s.id === sectorId)?.name || sectorId;

  const formatInteger = (value: number) => integerFormatter.format(value);

  const formatCompactUsd = (value: number) =>
    compactCurrencyFormatter.format(toDisplayAmount(value, displayCurrency));

  const formatUsd = (value: number) =>
    fullCurrencyFormatter.format(toDisplayAmount(value, displayCurrency));

  const sanitizeFilenamePart = (value: string) =>
    value
      .trim()
      .replace(/\s+/g, '-')
      .replace(/[^A-Za-z0-9_-]/g, '')
      .replace(/-+/g, '-');

  const buildPdfFilename = () => {
    const safeCountryName = sanitizeFilenamePart(countryName || 'country');
    const isoDate = new Date().toISOString().split('T')[0];
    return `PDIE-SitRep-${safeCountryName}-${isoDate}.pdf`;
  };

  const waitForMapRender = async (map: MapLike) => {
    if (!map) return;

    map.triggerRepaint?.();

    await new Promise<void>(resolve => {
      if (!map.once) {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
        return;
      }

      let resolved = false;
      const finish = () => {
        if (resolved) return;
        resolved = true;
        resolve();
      };

      try {
        map.once('idle', finish);
      } catch {
        // If event hooks are unavailable, fall back to frame sync.
      }

      setTimeout(finish, MAP_CAPTURE_TIMEOUT_MS);
    });
  };

  const captureMapCanvas = async (map: MapLike): Promise<HTMLCanvasElement | null> => {
    if (!map) return null;

    await waitForMapRender(map);
    const sourceCanvas = map.getCanvas();

    if (!sourceCanvas?.width || !sourceCanvas?.height) return null;

    const maxSide = Math.max(sourceCanvas.width, sourceCanvas.height);
    const scale = Math.min(2, MAP_MAX_DIMENSION_PX / maxSide);

    const exportCanvas = document.createElement('canvas');
    exportCanvas.width = Math.max(1, Math.round(sourceCanvas.width * scale));
    exportCanvas.height = Math.max(1, Math.round(sourceCanvas.height * scale));

    const ctx = exportCanvas.getContext('2d');
    if (!ctx) return sourceCanvas;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(sourceCanvas, 0, 0, exportCanvas.width, exportCanvas.height);

    return exportCanvas;
  };

  const fetchAssetDataUrl = async (
    path: string,
    options?:
      | number
      | {
          rasterizeWidthPx?: number;
          targetHeightPx?: number;
          fit?: 'contain' | 'cover';
          cropAnchorY?: 'top' | 'center';
        }
  ): Promise<string | undefined> => {
    try {
      const normalizedPath = pdfAsset(path);
      // URL-encode the path to handle spaces and special characters
      const encodedPath = path
        .split('/')
        .map(segment => encodeURIComponent(segment))
        .join('/');
      logger.debug(`Fetching asset: ${path} -> ${encodedPath}`);
      const response = await fetch(encodedPath);
      if (!response.ok) {
        logger.warn(`Failed to fetch asset ${path}: ${response.status} ${response.statusText}`);
        return undefined;
      }

      const isSvg = path.toLowerCase().endsWith('.svg');
      if (!isSvg) {
        const blob = await response.blob();
        return await new Promise<string>(resolve => {
          const reader = new FileReader();
          reader.onloadend = () => resolve(reader.result as string);
          reader.readAsDataURL(blob);
        });
      }

      const svgText = await response.text();
      const svgBlob = new Blob([svgText], { type: 'image/svg+xml' });
      const objectUrl = URL.createObjectURL(svgBlob);

      try {
        const image = await new Promise<HTMLImageElement>((resolve, reject) => {
          const img = new window.Image();
          img.onload = () => resolve(img);
          img.onerror = () => reject(new Error(`Failed to load SVG asset: ${path}`));
          img.src = objectUrl;
        });

        const normalizedOptions =
          typeof options === 'number' ? { rasterizeWidthPx: options } : (options ?? {});
        const width = normalizedOptions.rasterizeWidthPx || image.naturalWidth || 1600;
        const aspectRatio =
          image.naturalWidth && image.naturalHeight
            ? image.naturalHeight / image.naturalWidth
            : 0.714;
        const naturalHeight = Math.max(1, Math.round(width * aspectRatio));
        const height = Math.max(1, normalizedOptions.targetHeightPx || naturalHeight);

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;

        const context = canvas.getContext('2d');
        if (!context) return undefined;
        context.imageSmoothingEnabled = true;
        context.imageSmoothingQuality = 'high';

        if (
          normalizedOptions.fit === 'cover' &&
          image.naturalWidth > 0 &&
          image.naturalHeight > 0
        ) {
          const scale = Math.max(width / image.naturalWidth, height / image.naturalHeight);
          const drawWidth = image.naturalWidth * scale;
          const drawHeight = image.naturalHeight * scale;
          const dx = (width - drawWidth) / 2;
          const dy = normalizedOptions.cropAnchorY === 'top' ? 0 : (height - drawHeight) / 2;

          context.drawImage(image, dx, dy, drawWidth, drawHeight);
        } else {
          context.drawImage(image, 0, 0, width, height);
        }

        return canvas.toDataURL('image/png');
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
    } catch {
      return undefined;
    }
  };

  const downloadPDFFromPreview = async (
    rootRef: React.RefObject<HTMLDivElement | null> = previewTemplateRef,
    filename: string = buildPdfFilename()
  ) => {
    const templateRoot = rootRef.current;
    if (!templateRoot) {
      logger.warn('downloadPDFFromPreview: previewTemplateRef.current is null');
      return false;
    }

    const pageNodes = Array.from(templateRoot.children).filter(
      (node): node is HTMLDivElement => node instanceof HTMLDivElement
    );
    if (pageNodes.length === 0) {
      logger.warn('downloadPDFFromPreview: no page nodes found in template');
      return false;
    }

    try {
      logger.info(`downloadPDFFromPreview: capturing ${pageNodes.length} pages from preview`);

      const [{ jsPDF }, html2canvasModule] = await Promise.all([
        import('jspdf'),
        import('html2canvas'),
      ]);
      const html2canvas = html2canvasModule.default;
      const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });

      for (let index = 0; index < pageNodes.length; index += 1) {
        const pageNode = pageNodes[index];
        const canvas = await html2canvas(pageNode, {
          backgroundColor: '#ffffff',
          scale: 2,
          useCORS: true,
          logging: false,
          windowWidth: pageNode.scrollWidth,
          windowHeight: pageNode.scrollHeight,
        });

        const imageData = canvas.toDataURL('image/png');
        if (index > 0) {
          doc.addPage();
        }
        doc.addImage(imageData, 'PNG', 0, 0, PW, PH, undefined, 'FAST');
      }

      doc.save(filename);
      return true;
    } catch (error) {
      logger.error('downloadPDFFromPreview failed, will fall back to legacy rendering:', error);
      return false;
    }
  };

  /** The brief's legend names the facilities, so its map draws them whatever the zoom */
  const withAllFacilities = async <T,>(map: unknown, capture: () => Promise<T>): Promise<T> => {
    const layers = map as {
      getLayer(id: string): { minzoom?: number } | undefined;
      setLayerZoomRange?(id: string, min: number, max: number): void;
    };
    const minZoom = layers.getLayer?.('forecast-facilities')?.minzoom ?? 0;
    if (minZoom > 0) layers.setLayerZoomRange?.('forecast-facilities', 0, 24);
    try {
      return await capture();
    } finally {
      if (minZoom > 0) layers.setLayerZoomRange?.('forecast-facilities', minZoom, 24);
    }
  };

  // ─── Forecast brief (Rapid Exposure Forecast) ──────────────────────────────
  const openBriefPreview = async () => {
    if (!forecastExposure || !forecastBrief || pdfExportInFlightRef.current) return;
    pdfExportInFlightRef.current = true;
    setIsExportingPDF(true);
    try {
      setExportError(null);
      let mapImageUrl: string | undefined;
      if (includeMapInPdf && mapInstance) {
        try {
          // Framed on the forecast for the capture, then the officer's own view is put back
          mapImageUrl = (
            await withMapFramedOn(mapInstance as never, getForecastFocusBounds?.() ?? null, () =>
              withAllFacilities(mapInstance, () => captureMapCanvas(mapInstance))
            )
          )?.toDataURL('image/png');
        } catch (error) {
          logger.warn('Map capture skipped for forecast brief:', error);
        }
      }
      const dashboardUrl =
        typeof window !== 'undefined' ? briefDashboardLink(window.location.href) : undefined;
      const qrCodeSrc = dashboardUrl
        ? await QRCode.toDataURL(dashboardUrl, { width: 256, margin: 1 })
        : undefined;
      const generatedAt = new Date();
      const { priorityAt, ...briefContext } = forecastBrief;
      setBriefPreview({
        model: buildForecastBrief({
          ...briefContext,
          // Evaluated now, at the moment of export (TD-015), not as of the last time the screen ticked
          ...(priorityAt ? { priority: priorityAt(generatedAt.getTime()) } : {}),
          exposure: forecastExposure,
          generatedAt,
          dashboardUrl,
          mapWidthKm: mapWidthKm(mapInstance?.getBounds?.()),
        }),
        mapImageUrl,
        qrCodeSrc,
        activeLayers: forecastBrief.activeLayers,
      });
    } catch (error) {
      logger.error('Forecast brief preview failed:', error);
      setExportError('Failed to prepare the forecast brief. Please try again.');
      setTimeout(() => setExportError(null), 5000);
    } finally {
      pdfExportInFlightRef.current = false;
      setIsExportingPDF(false);
    }
  };

  const downloadBrief = async () => {
    const safeCountry = sanitizeFilenamePart(countryName || 'country');
    const isoDate = new Date().toISOString().split('T')[0];
    setIsExportingPDF(true);
    try {
      await downloadPDFFromPreview(
        briefTemplateRef,
        `Rapid-Exposure-Forecast-Brief-${safeCountry}-${isoDate}.pdf`
      );
    } catch (error) {
      logger.error('Forecast brief download failed:', error);
      setExportError('Failed to download the forecast brief. Please try again.');
      setTimeout(() => setExportError(null), 5000);
    } finally {
      setIsExportingPDF(false);
    }
  };

  // ─── Open PDF Preview Modal ────────────────────────────────────────────────
  // The selection on screen now, to catch a change made while an export was being drawn
  const latestScenarioRef = useRef(scenarioReport?.scenario);
  useEffect(() => {
    latestScenarioRef.current = scenarioReport?.scenario;
  }, [scenarioReport?.scenario]);

  const refuseExport = (message: string) => {
    setExportError(message);
    setTimeout(() => setExportError(null), 5000);
  };
  const STILL_LOADING = 'The figures for this scenario are still loading. Try again in a moment.';

  // ─── Flood scenario report ─────────────────────────────────────────────────
  const openScenarioPreview = async () => {
    if (!scenarioReport || pdfExportInFlightRef.current) return;
    if (!scenarioReport.ready) {
      refuseExport(STILL_LOADING);
      return;
    }
    const { scenario, floodLayerOn } = scenarioReport;
    const map = mapInstance as unknown as Parameters<typeof mapShowsScenario>[0] | null | undefined;
    const withMap = includeMapInPdf && !!map;
    const mapNotReady =
      'The map is not showing this scenario yet. Try again in a moment, or switch off the flood layer.';
    if (withMap && floodLayerOn && !mapShowsScenario(map, scenario)) {
      refuseExport(mapNotReady);
      return;
    }
    pdfExportInFlightRef.current = true;
    setIsExportingPDF(true);
    try {
      setExportError(null);
      let mapImageUrl: string | undefined;
      let legend: Array<{ label: string; color: string }> = [];
      if (withMap) {
        try {
          mapImageUrl = (await captureMapCanvas(mapInstance!))?.toDataURL('image/png');
          if (floodLayerOn) legend = depthLegendItems();
        } catch (error) {
          logger.warn('Map capture skipped for the scenario report:', error);
        }
        // the selection or the map may have moved on during the capture
        if (latestScenarioRef.current !== scenario) {
          refuseExport(STILL_LOADING);
          return;
        }
        if (floodLayerOn && !mapShowsScenario(map, scenario)) {
          refuseExport(mapNotReady);
          return;
        }
      }
      setScenarioPreview({
        report: buildScenarioReport({
          countryName: countryName ?? fullCountryName ?? 'Country',
          modelledArea: countryCode ? HAZARD_MODELLED_AREA[countryCode] : undefined,
          ...scenarioReport,
          generatedAt: new Date(),
        }),
        mapImageUrl,
        mapNote: !mapImageUrl
          ? 'No map is included in this report.'
          : floodLayerOn
            ? undefined
            : 'The flood layer was switched off: this map does not show flood depths.',
        legend,
      });
    } catch (error) {
      logger.error('Failed to build the scenario report:', error);
      refuseExport('Failed to build the scenario report. Please try again.');
    } finally {
      setIsExportingPDF(false);
      pdfExportInFlightRef.current = false;
    }
  };

  const downloadScenarioReport = async () => {
    const safeCountry = (countryName ?? 'country').replace(/[^A-Za-z0-9]+/g, '-');
    setIsExportingPDF(true);
    try {
      const done = await downloadPDFFromPreview(
        scenarioTemplateRef,
        `${scenarioPreview?.report.title.replace(/ /g, '-') ?? 'Hazard-Report'}-${safeCountry}-${new Date().toISOString().split('T')[0]}.pdf`
      );
      if (!done) {
        setExportError('Failed to download the scenario report. Please try again.');
        setTimeout(() => setExportError(null), 5000);
      }
    } finally {
      setIsExportingPDF(false);
    }
  };

  const openPDFPreview = async () => {
    if (scenarioReport) {
      await openScenarioPreview();
      return;
    }
    if (isForecastBrief) {
      await openBriefPreview();
      return;
    }
    if (pdfUnavailableForForecast) return;
    if (disabled) {
      setExportError('No data available to export');
      setTimeout(() => setExportError(null), 3000);
      return;
    }
    if (pdfExportInFlightRef.current) return;

    pdfExportInFlightRef.current = true;
    setIsExportingPDF(true);

    try {
      setExportError(null);

      const cFull = fullCountryName || countryName;
      const eventName = cycloneEventName || events[0]?.name || 'Tropical Cyclone Assessment';
      const reportDate = new Date().toLocaleDateString(locale, {
        day: 'numeric',
        month: 'long',
        year: 'numeric',
      });

      // Map country code to assets
      const countryHeaderMap: Record<string, string> = {
        VU: pdfAsset('/pdf-assets/country-headers/DashBoard_Header_Vanuatu.png'),
        CK: pdfAsset('/pdf-assets/country-headers/DashBoard_Header_Cook_Islands.png'),
        TO: pdfAsset('/pdf-assets/country-headers/DashBoard_Header_Tonga.png'),
        WS: pdfAsset('/pdf-assets/country-headers/DashBoard_Header_Samoa.png'),
      };
      const countryFlagMap: Record<string, string> = {
        VU: pdfAsset('/pdf-assets/Country_Flags/Flag_of_Vanuatu.svg.png'),
        CK: pdfAsset('/pdf-assets/Country_Flags/2000px-Flag_of_the_Cook_Islands.svg.png'),
        TO: pdfAsset('/pdf-assets/Country_Flags/Flag_of_Tonga.svg.png'),
        WS: pdfAsset('/pdf-assets/Country_Flags/Flag_of_Samoa.svg.png'),
        FJ: pdfAsset('/pdf-assets/Country_Flags/Flag_of_Fiji.svg.png'),
      };
      const countryHeaderPath = countryCode ? countryHeaderMap[countryCode] : undefined;
      const countryFlagPath = countryCode ? countryFlagMap[countryCode] : undefined;

      // Load assets including templates
      const [
        countryHeaderSrc,
        countryFlagSrc,
        templatePage1Src,
        templatePage2Src,
        personIconSrc,
        buildingIconSrc,
        tableFooterBannerSrc,
      ] = await Promise.all([
        countryHeaderPath
          ? withTimeout(fetchAssetDataUrl(countryHeaderPath), ASSET_FETCH_TIMEOUT_MS)
          : Promise.resolve(undefined),
        countryFlagPath
          ? withTimeout(fetchAssetDataUrl(countryFlagPath), ASSET_FETCH_TIMEOUT_MS)
          : Promise.resolve(undefined),
        withTimeout(
          fetchAssetDataUrl(pdfAsset('/pdf-assets/PDF1_SVG1.svg'), {
            rasterizeWidthPx: 2480,
            targetHeightPx: 3508,
            fit: 'cover',
            cropAnchorY: 'top',
          }),
          ASSET_FETCH_TIMEOUT_MS
        ),
        withTimeout(
          fetchAssetDataUrl(pdfAsset('/pdf-assets/PDF1_SVG2.svg'), {
            rasterizeWidthPx: 2480,
            targetHeightPx: 3508,
            fit: 'cover',
            cropAnchorY: 'top',
          }),
          ASSET_FETCH_TIMEOUT_MS
        ),
        withTimeout(
          fetchAssetDataUrl(pdfAsset('/pdf-assets/icons/person.png')),
          ASSET_FETCH_TIMEOUT_MS
        ),
        withTimeout(
          fetchAssetDataUrl(pdfAsset('/pdf-assets/icons/house.svg'), { rasterizeWidthPx: 128 }),
          ASSET_FETCH_TIMEOUT_MS
        ),
        withTimeout(
          fetchAssetDataUrl(pdfAsset('/pdf-assets/DashBoard_Header_Country3.png')),
          ASSET_FETCH_TIMEOUT_MS
        ),
      ]);

      // Capture map if available
      let mapImageUrl: string | undefined;
      if (includeMapInPdf && mapInstance) {
        try {
          const canvas = await captureMapCanvas(mapInstance);
          if (canvas) {
            mapImageUrl = canvas.toDataURL('image/png');
          }
        } catch (error) {
          logger.warn('Map capture skipped for preview:', error);
        }
      }

      // Prepare key figures
      const ns: Record<string, string> = nationalSummary?.[0] ?? {};
      const totalAffectedPop = knownNumber(ns.Population_Exposed_To_Any_Hazard);
      const exposedBuildings = knownNumber(ns.Buildings_Exposed_To_Any_Hazard);
      const damagedBuildings = knownNumber(ns.Damaged_Buildings);
      const totalLoss = knownNumber(ns.Total_Loss);

      const keyFigures = [
        {
          label: partialLabel('People Exposed', coverageOf(ns, 'Population_Exposed_To_Any_Hazard')),
          value: pdfFigure(totalAffectedPop, integerFormatter.format),
        },
        {
          label: partialLabel('Modelled Damaged Buildings', coverageOf(ns, 'Damaged_Buildings')),
          value: pdfFigure(damagedBuildings, integerFormatter.format),
        },
        {
          label: partialLabel(
            'Buildings Exposed',
            coverageOf(ns, 'Buildings_Exposed_To_Any_Hazard')
          ),
          value: pdfFigure(exposedBuildings, integerFormatter.format),
        },
        {
          label: partialLabel('Estimated Economic Damage', coverageOf(ns, 'Total_Loss')),
          value: pdfFigure(totalLoss, formatCompactUsd),
        },
        {
          label: 'Evacuation Centres',
          value: pdfFigure(knownNumber(ns.Total_Evacuation_Centres), integerFormatter.format),
        },
        {
          label: 'Max Modelled Wind (km/h)',
          value: pdfFigure(knownNumber(ns.Max_Wind_Gusts), String),
        },
      ];

      // Page 1 keeps the short overview; definitions, interpretation, map key and method are on the last page
      const situationNarrative = situationText({
        eventName,
        country: cFull,
        totalAffectedPop,
        damagedBuildings,
        exposedBuildings,
        totalLoss,
        formatInteger: integerFormatter.format,
        formatUsd: formatCompactUsd,
        partial: {
          people: coverageOf(ns, 'Population_Exposed_To_Any_Hazard'),
          damaged: coverageOf(ns, 'Damaged_Buildings'),
          loss: coverageOf(ns, 'Total_Loss'),
        },
      }).trim();
      const regions = regionalSummary ?? [];
      const areaWord = assessmentMeta?.areaWord ?? 'area';
      const explanation = {
        definitions: ASSESSMENT_FIGURE_DEFINITIONS,
        interpretation: assessmentInterpretation({
          regions,
          sectors: impactBySector ?? [],
          formatUsd: formatCompactUsd,
          areaWord,
        }),
        mapKey: assessmentMapKey(mapStyle),
        methodRows: assessmentMethodRows({
          eventName,
          eventDate: assessmentMeta?.eventDate,
          // The tables' own origin when the event record names none
          dataSource:
            assessmentMeta?.dataSource ??
            (Object.values(lossSources ?? {}).some(source => source.startsWith('partner_api'))
              ? 'SPC Pacific Disaster API'
              : null),
          modelRunDate: assessmentMeta?.modelRunDate,
          areaCount: namedAreaCount(regions) || null,
          areaWord,
          country: cFull,
          generated: reportDate,
        }),
        limitations: ASSESSMENT_LIMITATIONS,
        guide: reportGuide({
          kind: 'assessment',
          countryName: cFull,
          eventName,
          trackAgency: assessmentMeta?.trackAgency ?? null,
          contact: countryCode ? getReportContact(countryCode as CountryCode) : null,
        }),
        about:
          'Generated from the Pacific Disaster Impact & Exposure (PDIE) Dashboard using modelled hazard and exposure data provided by SPC.',
      };

      const countrySlug = countryCode ? getCountrySlugFromCode(countryCode) : null;
      const dashboardUrl = countrySlug
        ? `https://pdie-dashboard.spc.int/${countrySlug}`
        : 'https://pdie-dashboard.spc.int';
      const qrCodeSrc = await QRCode.toDataURL(dashboardUrl, {
        width: 256,
        margin: 1,
        color: { dark: '#000000', light: '#ffffff' },
      });

      const scenarioCaption = formatHazardScenarioCaption(hazardScenario);
      const mapKey = scenarioCaption
        ? {
            caption: scenarioCaption,
            legend:
              mapInstance &&
              showsScenarioDepths(
                mapInstance as unknown as Parameters<typeof showsScenarioDepths>[0]
              )
                ? depthLegendItems()
                : [],
          }
        : undefined;

      // Set preview data and open modal
      setPreviewData({
        mapKey,
        countryHeaderSrc,
        countryFlagSrc,
        templatePage1Src,
        templatePage2Src,
        reportDate,
        fullCountryName: cFull,
        cycloneEventName: eventName,
        mapImageUrl,
        sourceNote: lossSourceNote(lossSources) ?? undefined,
        keyFigures,
        impactBySector,
        nationalSummary,
        formatNumber: (n: number) => integerFormatter.format(n),
        formatCurrency: (n: number) => formatCompactUsd(n),
        personIconSrc,
        buildingIconSrc,
        situationNarrative,
        mapCaption: scenarioCaption
          ? undefined
          : assessmentMapCaption(cFull, mapStyle, mapWidthKm(mapInstance?.getBounds?.())),
        explanation: scenarioCaption ? undefined : explanation,
        qrCodeSrc,
        tableFooterBannerSrc,
      });
      // Log which assets failed to load
      const failedAssets = [];
      if (!templatePage1Src) failedAssets.push('Template Page 1');
      if (!templatePage2Src) failedAssets.push('Template Page 2');
      if (!personIconSrc) failedAssets.push('Person Icon');
      if (!buildingIconSrc) failedAssets.push('Building Icon');
      if (countryHeaderPath && !countryHeaderSrc) failedAssets.push('Country Header');
      if (countryFlagPath && !countryFlagSrc) failedAssets.push('Country Flag');

      if (failedAssets.length > 0) {
        logger.warn(`PDF assets failed to load: ${failedAssets.join(', ')}`);
      }

      setShowPreview(true);
    } catch (error) {
      logger.error('PDF preview failed:', error);
      setExportError('Failed to load PDF preview. Please try again.');
      setTimeout(() => setExportError(null), 5000);
    } finally {
      pdfExportInFlightRef.current = false;
      setIsExportingPDF(false);
    }
  };

  // ─── OCHA SitRep PDF (legacy jsPDF approach - kept for fallback) ───────────
  const downloadPDF = async () => {
    if (disabled) {
      setExportError('No data available to export');
      setTimeout(() => setExportError(null), 3000);
      return;
    }
    if (pdfExportInFlightRef.current) return;

    pdfExportInFlightRef.current = true;
    setIsExportingPDF(true);

    try {
      setExportError(null);

      const downloadedFromPreview = await downloadPDFFromPreview();
      if (downloadedFromPreview) {
        logger.info('PDF download completed using high-quality preview capture');
        return;
      }

      logger.warn('Preview-based download not available, using legacy jsPDF rendering');
      const { jsPDF } = await import('jspdf');
      const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });

      const cFull = fullCountryName || countryName;
      const eventName = cycloneEventName || events[0]?.name || 'Tropical Cyclone Assessment';
      const reportDate = new Date().toLocaleDateString(locale, {
        day: 'numeric',
        month: 'long',
        year: 'numeric',
      });

      // Map country code to header image
      const countryHeaderMap: Record<string, string> = {
        VU: pdfAsset('/pdf-assets/country-headers/DashBoard_Header_Vanuatu.png'),
        CK: pdfAsset('/pdf-assets/country-headers/DashBoard_Header_Cook_Islands.png'),
        TO: pdfAsset('/pdf-assets/country-headers/DashBoard_Header_Tonga.png'),
        WS: pdfAsset('/pdf-assets/country-headers/DashBoard_Header_Samoa.png'),
      };
      const countryFlagMap: Record<string, string> = {
        VU: pdfAsset('/pdf-assets/Country_Flags/Flag_of_Vanuatu.svg.png'),
        CK: pdfAsset('/pdf-assets/Country_Flags/2000px-Flag_of_the_Cook_Islands.svg.png'),
        TO: pdfAsset('/pdf-assets/Country_Flags/Flag_of_Tonga.svg.png'),
        WS: pdfAsset('/pdf-assets/Country_Flags/Flag_of_Samoa.svg.png'),
        FJ: pdfAsset('/pdf-assets/Country_Flags/Flag_of_Fiji.svg.png'),
      };
      const countryHeaderPath = countryCode ? countryHeaderMap[countryCode] : undefined;
      const countryFlagPath = countryCode ? countryFlagMap[countryCode] : undefined;

      // Load all assets including icons, QR code, and country header
      const [
        headerBackdropSrc,
        templatePage1Src,
        templatePage2Src,
        countryHeaderSrc,
        countryFlagSrc,
        tableFooterBannerSrc,
        personIconSrc,
        buildingIconSrc,
      ] = await Promise.all([
        withTimeout(
          fetchAssetDataUrl(pdfAsset('/pdf-assets/Topbackdrop.svg'), {
            rasterizeWidthPx: 2400,
            targetHeightPx: 460,
            fit: 'cover',
            cropAnchorY: 'top',
          }),
          ASSET_FETCH_TIMEOUT_MS
        ),
        withTimeout(
          fetchAssetDataUrl(pdfAsset('/pdf-assets/PDF1_SVG1.svg'), {
            rasterizeWidthPx: 2480,
            targetHeightPx: 3508,
            fit: 'cover',
            cropAnchorY: 'top',
          }),
          LARGE_SVG_TIMEOUT_MS
        ),
        withTimeout(
          fetchAssetDataUrl(pdfAsset('/pdf-assets/PDF1_SVG2.svg'), {
            rasterizeWidthPx: 2480,
            targetHeightPx: 3508,
            fit: 'cover',
            cropAnchorY: 'top',
          }),
          LARGE_SVG_TIMEOUT_MS
        ),
        // Load country header if available
        countryHeaderPath
          ? withTimeout(fetchAssetDataUrl(countryHeaderPath), ASSET_FETCH_TIMEOUT_MS)
          : Promise.resolve(undefined),
        countryFlagPath
          ? withTimeout(fetchAssetDataUrl(countryFlagPath), ASSET_FETCH_TIMEOUT_MS)
          : Promise.resolve(undefined),
        withTimeout(
          fetchAssetDataUrl(pdfAsset('/pdf-assets/DashBoard_Header_Country3.png')),
          ASSET_FETCH_TIMEOUT_MS
        ),
        withTimeout(
          fetchAssetDataUrl(pdfAsset('/pdf-assets/icons/person.png')),
          ASSET_FETCH_TIMEOUT_MS
        ),
        withTimeout(
          fetchAssetDataUrl(pdfAsset('/pdf-assets/icons/house.svg'), { rasterizeWidthPx: 128 }),
          ASSET_FETCH_TIMEOUT_MS
        ),
      ]);
      const useTemplateBackground = Boolean(templatePage1Src && templatePage2Src);

      doc.setProperties({
        title: `Pacific Disaster Impact & Exposure Situation Report - ${cFull}`,
        subject: eventName,
        author: 'SPC / OCHA Pacific',
        creator: 'Pacific Disaster Impact & Exposure Dashboard',
        keywords: 'PDIE, disaster, exposure, impact, sitrep',
      });

      // ── Capture map snapshot ──────────────────────────────────────────────
      let mapCanvas: HTMLCanvasElement | null = null;
      if (includeMapInPdf && mapInstance) {
        try {
          mapCanvas = await captureMapCanvas(mapInstance);
        } catch (error) {
          logger.warn('Map capture skipped for PDF export:', error);
        }
      }

      // ── Derive summary figures from nationalSummary CSV ───────────────────
      const ns: Record<string, string> = nationalSummary?.[0] ?? {};
      const sectorTotalsById = new Map<
        string,
        {
          exposedBuildings: number;
          damagedBuildings: number;
          directLoss: number;
          totalLoss: number;
        }
      >();

      exposureData.forEach(exp => {
        const existing = sectorTotalsById.get(exp.sectorId) ?? {
          exposedBuildings: 0,
          damagedBuildings: 0,
          directLoss: 0,
          totalLoss: 0,
        };
        existing.exposedBuildings += exp.buildingCount || 0;
        sectorTotalsById.set(exp.sectorId, existing);
      });

      // One view only: the asset records are the same loss again and would double the sector rows
      oneViewOfLoss(economicDamageData).forEach(damage => {
        const existing = sectorTotalsById.get(damage.sectorId) ?? {
          exposedBuildings: 0,
          damagedBuildings: 0,
          directLoss: 0,
          totalLoss: 0,
        };
        existing.directLoss += damage.directLoss || 0;
        existing.totalLoss += damage.totalLoss || 0;
        sectorTotalsById.set(damage.sectorId, existing);
      });

      const derivedSectorRows = Array.from(sectorTotalsById.entries())
        .map(([sectorId, totals]) => ({
          Sector: getSectorName(sectorId),
          Number_Exposed_Buildings: totals.exposedBuildings,
          Number_Damaged_Buildings: totals.damagedBuildings,
          Building_Loss: totals.directLoss,
          Total_Loss: totals.totalLoss,
        }))
        .sort((a, b) => Number(b.Total_Loss || 0) - Number(a.Total_Loss || 0));

      // Prefer the authoritative impact-by-sector CSV rows when available.
      // The derived rows are a fallback and do not carry damaged-building counts.
      const sectorRows =
        impactBySector && impactBySector.length > 0 ? impactBySector : derivedSectorRows;

      const { totalAffectedPop, damagedBuildings, exposedBuildings, totalLoss } = pdfHeadlineTotals(
        { events, economicDamageData, exposureData, sectorRows, nationalSummary: ns }
      );
      const evacuationCentres = knownNumber(ns.Total_Evacuation_Centres);
      const schoolsExposed = knownNumber(ns.Exposed_Schools);
      const maxWindKmph = knownNumber(ns.Max_Wind_Gusts);

      // Footer removed for PDF export.
      const drawFooter = (_page: number, _total: number) => {};

      // ════════════════════════════════════════════════════════════════════
      //  PAGE 1
      // ════════════════════════════════════════════════════════════════════

      let currentPage = 1;
      const drawTemplateBackground = (pageNumber: number) => {
        if (!useTemplateBackground) return;
        const templateSrc = pageNumber === 1 ? templatePage1Src : templatePage2Src;
        if (!templateSrc) return;
        doc.addImage(templateSrc, 'PNG', 0, 0, PW, PH, undefined, 'FAST');
      };

      const addReportPage = () => {
        doc.addPage();
        currentPage += 1;
        drawTemplateBackground(currentPage);
        return useTemplateBackground ? TEMPLATE_CONTINUATION_CONTENT_TOP : CONTENT_TOP;
      };

      drawTemplateBackground(currentPage);

      // Only draw header elements if NOT using template background
      if (!useTemplateBackground) {
        // ── Header band ─────────────────────────────────────────────────────
        if (headerBackdropSrc) {
          doc.addImage(headerBackdropSrc, 'PNG', 0, 0, PW, 40, undefined, 'FAST');
        } else {
          doc.setFillColor(...OCHA_BLUE);
          doc.rect(0, 0, PW, 40, 'F');

          // Accent bar
          doc.setFillColor(...OCHA_ORANGE);
          doc.rect(0, 34, PW, 3, 'F');
        }

        doc.setTextColor(255, 255, 255);

        // "SITUATION REPORT" label
        doc.setFontSize(8);
        doc.setFont('helvetica', 'bold');
        doc.text('SITUATION REPORT', MX, 10);

        // Report number / date (right)
        doc.setFont('helvetica', 'normal');
        doc.text(`${PDF_TEMPLATE_CONFIG.labels.reportPrefix} ${reportDate}`, PW - MX, 10, {
          align: 'right',
        });

        // Country full name
        doc.setFontSize(9.5);
        doc.setFont('helvetica', 'normal');
        doc.text(cFull, MX, 31);

        // Branding right
        doc.setFontSize(7.5);
        doc.text(PDF_TEMPLATE_CONFIG.labels.branding.replace(' | ', '  |  '), PW - MX, 31, {
          align: 'right',
        });

        // Add map if available (non-template layout)
        if (mapCanvas) {
          // This will be on page 2 if content overflows
          const mapH = 72;
          const mapY = 49; // Default starting Y for content

          // A simple check to see if we need a new page. This is not perfect.
          // A better implementation would track `y` position.
          // For now, we assume it goes on a new page if there's a lot of sector data.
          if (sectorRows.length > 10) {
            addReportPage();
          }

          doc.setFontSize(9.5);
          doc.setFont('helvetica', 'bold');
          doc.setTextColor(...TEXT_DARK);
          doc.text('HAZARD IMPACT MAP', MX, mapY);
          doc.setDrawColor(...OCHA_BLUE);
          doc.setLineWidth(0.5);
          doc.line(MX, mapY + 3, PW - MX, mapY + 3);
          doc.addImage(mapCanvas, 'PNG', MX, mapY + 7, CONTENT_W, mapH, undefined, 'FAST');
          doc.setFontSize(6.5);
          doc.setFont('helvetica', 'italic');
          doc.setTextColor(...OCHA_DARK);
          doc.text(PDF_TEMPLATE_CONFIG.map.captionText, MX, mapY + 7 + mapH + 3);
          const scenarioCaption = formatHazardScenarioCaption(hazardScenario);
          if (scenarioCaption) {
            doc.text(scenarioCaption, MX, mapY + 7 + mapH + 7);
          }
        }
      } else {
        // When using template, add dynamic text overlays
        doc.setTextColor(...OCHA_DARK);

        // Country header at the top of the page (above map slot)
        if (countryHeaderSrc) {
          const headerWidth = PW;
          const headerHeight = PDF_TEMPLATE_CONFIG.template.headerHeightMm;
          doc.setFillColor(255, 255, 255);
          doc.rect(0, 0, headerWidth, headerHeight, 'F');

          try {
            const { width, height } = await getImageElementDimensions(countryHeaderSrc);
            const fitted = getContainRect(width, height, headerWidth, headerHeight);
            doc.addImage(
              countryHeaderSrc,
              'PNG',
              fitted.offsetX,
              fitted.offsetY,
              fitted.width,
              fitted.height,
              undefined,
              'FAST'
            );
          } catch {
            doc.addImage(
              countryHeaderSrc,
              'PNG',
              0,
              0,
              headerWidth,
              headerHeight,
              undefined,
              'FAST'
            );
          }
        }

        // This rectangle provides a background for the text lines below.
        doc.setFillColor(236, 248, 252);
        doc.rect(
          0,
          PDF_TEMPLATE_CONFIG.template.headerBanner.topMm,
          PW,
          PDF_TEMPLATE_CONFIG.template.headerBanner.heightMm,
          'F'
        );
        doc.setDrawColor(...OCHA_BLUE);
        doc.setLineWidth(0.9);
        doc.line(0, PDF_TEMPLATE_CONFIG.map.slot.y, PW, PDF_TEMPLATE_CONFIG.map.slot.y);

        if (countryFlagSrc) {
          const flagX = 8;
          const flagY = 32;
          const flagW = 26;
          const flagH = 12;
          // Draw white background to cover any lines behind the flag
          doc.setFillColor(255, 255, 255);
          doc.rect(flagX, flagY, flagW, flagH, 'F');
          doc.addImage(countryFlagSrc, 'PNG', flagX, flagY, flagW, flagH, undefined, 'FAST');
        }

        // Report number / date
        doc.setFontSize(8.5);
        doc.setFont('helvetica', 'normal');
        doc.text(
          `${PDF_TEMPLATE_CONFIG.labels.reportPrefix} ${reportDate}`,
          PW - MX,
          PDF_TEMPLATE_CONFIG.template.reportDateTopMm,
          { align: 'right' }
        );

        // Branding line
        doc.setFontSize(8.5);
        doc.text(
          PDF_TEMPLATE_CONFIG.labels.branding,
          PW - MX,
          PDF_TEMPLATE_CONFIG.template.brandingTopMm,
          { align: 'right' }
        );

        // Add map to its designated slot on the template
        if (mapCanvas) {
          const { x, y, w, h } = TEMPLATE_PAGE1_MAP_SLOT;
          doc.setFillColor(223, 228, 231);
          doc.rect(x, y, w, h, 'F');
          const sourceW = mapCanvas.width;
          const sourceH = mapCanvas.height;
          const widthRatio = w / sourceW;
          const heightRatio = h / sourceH;
          const scale = Math.min(widthRatio, heightRatio);
          const drawW = sourceW * scale;
          const drawH = sourceH * scale;
          const drawX = x + (w - drawW) / 2;
          const drawY = y + (h - drawH) / 2;
          doc.addImage(mapCanvas, 'PNG', drawX, drawY, drawW, drawH, undefined, 'FAST');
          doc.setFontSize(8);
          doc.setFont('helvetica', 'normal');
          doc.setTextColor(...OCHA_DARK);
          doc.text(PDF_TEMPLATE_CONFIG.map.captionText, PW / 2, y + h + 3, { align: 'center' });
          const scenarioCaption = formatHazardScenarioCaption(hazardScenario);
          if (scenarioCaption) {
            doc.setFontSize(7);
            doc.text(scenarioCaption, PW / 2, y + h + 6.5, { align: 'center' });
          }
        }
      }

      // Page 1 template needs a lower content anchor than continuation pages.
      let y = useTemplateBackground ? TEMPLATE_PAGE1_CONTENT_TOP : 49;
      const ensureSpace = (requiredHeight: number) => {
        if (y + requiredHeight <= CONTENT_BOTTOM) return;
        y = addReportPage();
      };

      // ── KEY FIGURES ───────────────────────────────────────────────────────
      doc.setFontSize(16);
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(...OCHA_BLUE);
      doc.text(PDF_TEMPLATE_CONFIG.labels.keyFiguresTitle, PW / 2, y, { align: 'center' });
      y += useTemplateBackground ? 10 : 8;

      const figures: Array<{ label: string; value: string }> = [
        {
          label: 'People Exposed',
          value: pdfFigure(totalAffectedPop, formatInteger),
        },
        {
          label: 'Modelled Damaged Buildings',
          value: pdfFigure(damagedBuildings, formatInteger),
        },
        {
          label: 'Buildings Exposed',
          value: pdfFigure(exposedBuildings, formatInteger),
        },
        {
          label: 'Estimated Economic Damage',
          value: pdfFigure(totalLoss, formatCompactUsd),
        },
        {
          label: 'Evacuation Centres',
          value: pdfFigure(evacuationCentres, String),
        },
        {
          // The wind speed when the model supplied one above zero, otherwise the schools exposed
          label: (maxWindKmph ?? 0) > 0 ? 'Max Modelled Wind (km/h)' : 'Schools Exposed',
          value:
            (maxWindKmph ?? 0) > 0
              ? pdfFigure(maxWindKmph, v => v.toFixed(0))
              : pdfFigure(schoolsExposed, String),
        },
      ];

      if (useTemplateBackground) {
        TEMPLATE_KEY_FIGURE_BOXES.forEach((box, i) => {
          const fig = figures[i];
          const iconMap = [
            personIconSrc,
            undefined,
            buildingIconSrc,
            undefined,
            undefined,
            undefined,
          ];
          const iconSrc = iconMap[i];
          const iconLayout = getPdfKeyFigureIconLayout(i);
          const iconSize = iconLayout.iconSizeMm;
          const iconY = box.y + iconLayout.exportIconOffsetYmm;
          const valueY = box.y + iconLayout.exportValueOffsetYmm;
          const labelLines = doc.splitTextToSize(fig.label.toUpperCase(), box.w - 3);
          const labelStartY = box.y + iconLayout.exportLabelTopOffsetMm;

          if (iconSrc) {
            doc.addImage(
              iconSrc,
              'PNG',
              box.x + box.w / 2 - iconSize / 2,
              iconY,
              iconSize,
              iconSize,
              undefined,
              'FAST'
            );
          }

          // Draw value (number)
          doc.setFontSize(15);
          doc.setFont('helvetica', 'bold');
          doc.setTextColor(255, 255, 255);
          doc.text(fig.value, box.x + box.w / 2, valueY, { align: 'center' });

          // Draw label (description text)
          doc.setFontSize(8);
          doc.setFont('helvetica', 'normal');
          doc.setTextColor(255, 255, 255);
          doc.text(labelLines, box.x + box.w / 2, labelStartY, {
            align: 'center',
            baseline: 'top',
          });
        });

        y = Math.max(...TEMPLATE_KEY_FIGURE_BOXES.map(box => box.y + box.h)) + 22;
      } else {
        const BOX_COLS = 3;
        const BOX_GAP = 4;
        const BOX_W = (CONTENT_W - (BOX_COLS - 1) * BOX_GAP) / BOX_COLS; // ≈ 59.3 mm
        const BOX_H = 20;

        figures.forEach((fig, i) => {
          const col = i % BOX_COLS;
          const row = Math.floor(i / BOX_COLS);
          const bx = MX + col * (BOX_W + BOX_GAP);
          const by = y + row * (BOX_H + 3);

          doc.setFillColor(...STRIPE);
          doc.roundedRect(bx, by, BOX_W, BOX_H, 2, 2, 'F');

          doc.setFillColor(...OCHA_ORANGE);
          doc.rect(bx, by, 3, BOX_H, 'F');

          doc.setFontSize(13);
          doc.setFont('helvetica', 'bold');
          doc.setTextColor(...OCHA_DARK);
          doc.text(fig.value, bx + BOX_W / 2 + 1.5, by + BOX_H * 0.55, { align: 'center' });

          doc.setFontSize(6.5);
          doc.setFont('helvetica', 'normal');
          doc.setTextColor(...TEXT_MED);
          doc.text(fig.label.toUpperCase(), bx + BOX_W / 2 + 1.5, by + BOX_H * 0.83, {
            align: 'center',
          });
        });

        y += 2 * (BOX_H + 3) + 4;
      }

      // ── SITUATION OVERVIEW ────────────────────────────────────────────────
      doc.setFontSize(13);
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(...OCHA_BLUE);
      doc.text(PDF_TEMPLATE_CONFIG.labels.situationOverviewTitle, MX, y);
      y += 9;

      const narrative =
        situationText({
          eventName,
          country: cFull,
          totalAffectedPop,
          damagedBuildings,
          exposedBuildings,
          totalLoss,
          formatInteger,
          formatUsd,
        }) +
        `This Situation Report was generated from the Pacific Disaster Impact & Exposure (PDIE) ` +
        `Dashboard using satellite-derived and modelled hazard and exposure data provided by SPC.`;

      doc.setFontSize(11);
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(...OCHA_DARK);
      const narLines = doc.splitTextToSize(narrative, CONTENT_W);
      doc.text(narLines, MX, y, { maxWidth: CONTENT_W });
      y += narLines.length * 6.2 + 8;

      // ── FORCE PAGE BREAK: Move table to page 2 ────────────────────────────
      y = addReportPage();

      // ── SECTOR ANALYSIS TABLE ─────────────────────────────────────────────
      // Only draw section header if not using template (template has it built-in)
      if (!useTemplateBackground) {
        doc.setFontSize(11);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(...OCHA_BLUE);
        doc.text(PDF_TEMPLATE_CONFIG.labels.sectorAnalysisTitle, MX, y);
        y += 5;
      }

      const ROW_H = 7;
      const THEAD_H = 13;
      const TABLE_TITLE_SPACE = 15;
      const CELL_PAD_X = 2;
      const TABLE_X = MX;
      const TABLE_W = TCOL_X[5] - TCOL_X[0];
      const TABLE_RIGHT = TABLE_X + TABLE_W;
      const TABLE_BLUE: [number, number, number] = [0, 70, 173];
      const TABLE_FILL: [number, number, number] = [241, 248, 252];
      const TOTAL_FILL: [number, number, number] = [157, 211, 231];
      const TABLE_RULE: [number, number, number] = [98, 211, 241];
      const TABLE_TEXT: [number, number, number] = OCHA_DARK;
      const TABLE_BG: [number, number, number] = [255, 255, 255];
      const getRowsThatFit = (pageStartY: number, reserveTotalRow: boolean) => {
        const usableHeight = CONTENT_BOTTOM - (pageStartY + 2) - (reserveTotalRow ? ROW_H + 6 : 0);
        return Math.max(0, Math.floor(usableHeight / ROW_H));
      };
      const drawTableBackdrop = (rowsRemaining: number, forceTotalRow = false) => {
        const pageStartY = y;
        const rowsWithTotal = getRowsThatFit(pageStartY, true);
        const includeTotalRow = forceTotalRow || rowsRemaining <= rowsWithTotal;
        const rowsOnPage = Math.min(rowsRemaining, getRowsThatFit(pageStartY, includeTotalRow));
        const backdropTop = pageStartY - TABLE_TITLE_SPACE;
        const backdropHeight =
          TABLE_TITLE_SPACE + rowsOnPage * ROW_H + (includeTotalRow ? ROW_H : 0) + 7;

        doc.setFillColor(...TABLE_BG);
        doc.rect(TABLE_X - 1, backdropTop, TABLE_W + 2, backdropHeight, 'F');
      };
      const drawRowRule = (ruleY: number) => {
        doc.setDrawColor(...TABLE_RULE);
        doc.setLineWidth(0.35);
        doc.line(TABLE_X, ruleY, TABLE_RIGHT, ruleY);
      };
      const drawColumnRules = (topY: number, bottomY: number) => {
        doc.setDrawColor(...TABLE_RULE);
        doc.setLineWidth(0.35);
        TCOL_X.slice(1, -1).forEach(x => {
          doc.line(x, topY, x, bottomY);
        });
      };
      const drawSectorTableTitle = () => {
        doc.setFontSize(15);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(...TABLE_BLUE);
        doc.text(PDF_TEMPLATE_CONFIG.labels.sectorAnalysisTitle, PW / 2, y - 11, {
          align: 'center',
        });
      };
      const drawSectorTableHeader = () => {
        const headerTop = y - THEAD_H + 3;
        const headerCenterY = headerTop + THEAD_H / 2;
        const headerLineHeight = 2.9;
        doc.setFillColor(...TABLE_BLUE);
        doc.rect(TABLE_X, headerTop, TABLE_W, THEAD_H, 'F');
        doc.setFontSize(10.5);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(255, 255, 255);

        const tHeaders = [
          ['Sector'],
          ['Exposed', 'Bldgs'],
          ['Damaged', 'Bldgs'],
          ['Building Loss', `(${displayCurrency.code})`],
          [`Total Loss (${displayCurrency.code})`],
        ];
        tHeaders.forEach((lines, i) => {
          const centerX = (TCOL_X[i] + TCOL_X[i + 1]) / 2;
          const startY = headerCenterY - ((lines.length - 1) * headerLineHeight) / 2;
          lines.forEach((line, lineIndex) => {
            doc.text(line, centerX, startY + lineIndex * headerLineHeight, {
              align: 'center',
              baseline: 'middle',
            });
          });
        });
        y = headerTop + THEAD_H + 2;
      };

      drawTableBackdrop(sectorRows.length);
      drawSectorTableTitle();
      drawSectorTableHeader();

      // Figures are unavailable (a dash) when the row has none; the TOTAL adds the known ones only (TD-021F)
      const totalSectorLoss = knownTotal(
        sectorRows.map((row: Record<string, string>) => row.Total_Loss)
      );

      sectorRows.forEach((row: Record<string, string>, idx: number) => {
        const sLoss = knownNumber(row.Total_Loss);

        if (y + ROW_H + 2 > CONTENT_BOTTOM) {
          y = addReportPage();
          drawTableBackdrop(sectorRows.length - idx);
          drawSectorTableTitle();
          drawSectorTableHeader();
        }

        const rowTop = y - ROW_H + 2;
        const rowBottom = y + 2;
        doc.setFillColor(...TABLE_FILL);
        doc.rect(TABLE_X, rowTop, TABLE_W, ROW_H, 'F');
        drawRowRule(rowBottom);
        drawColumnRules(rowTop, rowBottom);

        doc.setFontSize(7);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(...TABLE_TEXT);

        const cells = [
          row.Sector || '—',
          pdfFigure(knownNumber(row.Number_Exposed_Buildings), formatInteger),
          pdfFigure(knownNumber(row.Number_Damaged_Buildings), formatInteger),
          // Cleared to null when a single hazard is selected (not split by hazard)
          pdfFigure(knownNumber(row.Building_Loss), formatUsd),
          pdfFigure(sLoss, formatUsd),
        ];
        cells.forEach((cell, i) => {
          if (i === 0) {
            doc.text(cell, TCOL_X[0] + CELL_PAD_X, y);
          } else {
            doc.text(cell, TCOL_X[i] + CELL_PAD_X, y);
          }
        });
        y += ROW_H;
      });

      // Total row
      if (sectorRows.length > 0) {
        if (y + ROW_H + 4 > CONTENT_BOTTOM) {
          y = addReportPage();
          drawTableBackdrop(0, true);
          drawSectorTableTitle();
          drawSectorTableHeader();
        }
        const totalTop = y - ROW_H + 2;
        const totalBottom = y + 2;
        doc.setFillColor(...TOTAL_FILL);
        doc.rect(TABLE_X, totalTop, TABLE_W, ROW_H, 'F');
        drawRowRule(totalBottom);
        drawColumnRules(totalTop, totalBottom);
        doc.setFontSize(7);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(...OCHA_DARK);
        doc.text(totalRowLabel(sectorRows), TCOL_X[0] + CELL_PAD_X, y);
        doc.text(pdfFigure(totalSectorLoss, formatUsd), TCOL_X[4] + CELL_PAD_X, y);
        y += ROW_H + -2;
      }

      // Data source note
      y += 2;
      doc.setFontSize(6.5);
      doc.setFont('helvetica', 'italic');
      doc.setTextColor(...TABLE_TEXT);
      doc.text(PDF_TEMPLATE_CONFIG.labels.dataSourceNote, PW / 2, y + 0.6, {
        align: 'center',
      });
      // Which currency, and the rate and its date when converted (TC08)
      y += 4;
      doc.text(currencyStatement(displayCurrency), PW / 2, y + 0.6, {
        align: 'center',
        maxWidth: PW - 20,
      });
      const pdfSourceNote = lossSourceNote(lossSources);
      if (pdfSourceNote) {
        y += 4;
        doc.text(pdfSourceNote, PW / 2, y + 0.6, { align: 'center' });
      }
      y += 10;

      // ── QR CODE ───────────────────────────────────────────────────────────
      try {
        // Generate country-specific URL for QR code
        const countrySlug = countryCode ? getCountrySlugFromCode(countryCode) : null;
        const dashboardUrl = countrySlug
          ? `https://pdie-dashboard.spc.int/${countrySlug}`
          : `https://pdie-dashboard.spc.int`;

        const qrDataUrl = await QRCode.toDataURL(dashboardUrl, {
          width: 256,
          margin: 1,
          color: { dark: '#000000', light: '#ffffff' },
        });

        // Add QR code to the reserved slot on page 1
        const qrSize = 20;
        doc.setPage(1);
        const qrX = useTemplateBackground ? TEMPLATE_PAGE1_QR_SLOT.x : PW - MX - qrSize - 2;
        const qrY = useTemplateBackground ? TEMPLATE_PAGE1_QR_SLOT.y : PH - FOOTER_H - qrSize - 8;
        const renderQrSize = useTemplateBackground ? TEMPLATE_PAGE1_QR_SLOT.size : qrSize;
        doc.addImage(qrDataUrl, 'PNG', qrX, qrY, renderQrSize, renderQrSize, undefined, 'FAST');
      } catch (error) {
        logger.warn('QR code generation skipped:', error);
      }

      // ── Footer on all pages ───────────────────────────────────────────────
      const pageCount = doc.getNumberOfPages();
      for (let p = 1; p <= pageCount; p++) drawFooter(p, pageCount);

      doc.save(buildPdfFilename());
    } catch (error) {
      logger.error('PDF export failed:', error);
      setExportError('Failed to export PDF. Please try again.');
      setTimeout(() => setExportError(null), 5000);
    } finally {
      pdfExportInFlightRef.current = false;
      setIsExportingPDF(false);
    }
  };

  const toCsvCell = (value: unknown): string => {
    const text = value === null || value === undefined ? '' : String(value);
    if (/[",\n]/.test(text)) {
      return `"${text.replace(/"/g, '""')}"`;
    }
    return text;
  };

  const downloadCSV = async () => {
    if (disabled) {
      setExportError('No data available to export');
      setTimeout(() => setExportError(null), 3000);
      return;
    }
    if (csvExportInFlightRef.current) return;
    // In Scenarios and Historical Events the data is the selection's, not the event's
    if (scenarioReport && !scenarioReport.ready) {
      refuseExport(STILL_LOADING);
      return;
    }
    csvExportInFlightRef.current = true;
    setIsExportingCSV(true);
    try {
      setExportError(null);
      const { saveAs } = await import('file-saver');

      if (scenarioReport) {
        const csv = scenarioCsvRows({
          countryName: countryName ?? fullCountryName ?? 'Country',
          ...scenarioReport,
          exportedAt: new Date().toISOString(),
        })
          .map(row => row.map(cell => toCsvCell(cell as string)).join(','))
          .join('\n');
        saveAs(
          new Blob([csv], { type: 'text/csv;charset=utf-8' }),
          `hazard-scenario-${(countryCode ?? 'country').toLowerCase()}-${scenarioReport.scenario.product}.csv`
        );
        return;
      }

      if (forecastExposure) {
        const forecastRows = forecastCsvRows(forecastExposure, {
          ...forecastMeta,
          exportedAt: new Date().toISOString(),
        });
        const forecastCsv = forecastRows
          .map(row => row.map(cell => toCsvCell(cell)).join(','))
          .join('\n');
        saveAs(
          new Blob([forecastCsv], { type: 'text/csv;charset=utf-8' }),
          `forecast-exposure-${(countryCode ?? 'country').toLowerCase()}.csv`
        );
        return;
      }

      const rows: string[][] = [
        [
          'dataset',
          'event_name',
          'event_date',
          'hazard',
          'sector',
          'severity',
          'severity_basis',
          'affected_population',
          'economic_damage_usd',
          'latitude',
          'longitude',
          'assets_at_risk_usd',
          'infrastructure_units',
          'wind_loss_usd',
          'flood_loss_usd',
          'total_loss_usd',
          'year',
          'data_unavailable',
        ],
      ];

      events.forEach(event => {
        rows.push(
          csvCells(
            [
              'event',
              event.name,
              event.date,
              getHazardName(event.hazardId),
              '',
              event.severity,
              event.severityBasis ?? '',
              event.totalAffectedPopulation,
              event.totalEconomicDamage,
              event.location.lat,
              event.location.lng,
              '',
              '',
              '',
              '',
              '',
              '',
            ],
            {
              affected_population: event.totalAffectedPopulation,
              economic_damage_usd: event.totalEconomicDamage,
            }
          )
        );
      });

      exposureData.forEach(exp => {
        rows.push(
          csvCells(
            [
              'exposure',
              '',
              '',
              getHazardName(exp.hazardId),
              getSectorName(exp.sectorId),
              '',
              '',
              exp.population,
              '',
              '',
              '',
              exp.assets,
              exp.infrastructure,
              '',
              '',
              '',
              '',
            ],
            {
              affected_population: exp.population,
              assets_at_risk_usd: exp.assets,
              infrastructure_units: exp.infrastructure,
            }
          )
        );
      });

      economicDamageData.forEach(damage => {
        rows.push(
          csvCells(
            [
              isAssetRecord(damage) ? 'economic_damage_by_asset' : 'economic_damage_by_sector',
              '',
              '',
              getHazardName(damage.hazardId),
              getSectorName(damage.sectorId),
              '',
              '',
              '',
              '',
              '',
              '',
              '',
              '',
              damage.directLoss,
              damage.indirectLoss,
              damage.totalLoss,
              damage.year,
            ],
            {
              wind_loss_usd: damage.directLoss,
              flood_loss_usd: damage.indirectLoss,
              total_loss_usd: damage.totalLoss,
              year: damage.year,
            }
          )
        );
      });

      // Notes a reader needs before adding a column up. Padded to the header's width.
      const notes = [
        lossSourceNote(lossSources),
        economicDamageData.length > 0
          ? 'economic_damage_by_sector and economic_damage_by_asset are two views of the same loss: do not add them together.'
          : null,
        events.some(event => event.parentEventId)
          ? 'event rows for sectors come from the by-area sector map, which may not carry every sector: they are not the national total.'
          : null,
      ];
      for (const note of notes) {
        if (note) {
          const cells = ['metadata', note, ...Array(rows[0].length - 3).fill('')];
          rows.push(csvCells(cells));
        }
      }

      const csvContent = rows.map(row => row.map(cell => toCsvCell(cell)).join(',')).join('\n');

      const blob = new Blob([csvContent], {
        type: 'text/csv;charset=utf-8',
      });
      saveAs(blob, 'climate-risk-data.csv');
    } catch (error) {
      logger.error('CSV export failed:', error);
      setExportError('Failed to export CSV. Please try again.');
      setTimeout(() => setExportError(null), 5000);
    } finally {
      csvExportInFlightRef.current = false;
      setIsExportingCSV(false);
    }
  };

  const menuLayout = layout === 'menu';
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [menuPosition, setMenuPosition] = useState<{ top: number; left: number } | null>(null);

  useEffect(() => {
    if (!menuOpen) return;
    // The header toolbar scrolls sideways, which clipped this menu to its own height; it is
    // drawn on the page instead, under the button (as the Tools menu is)
    const place = () => {
      const rect = triggerRef.current?.getBoundingClientRect();
      if (rect) setMenuPosition(menuPlacement(rect, 288));
    };
    place();
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (!menuRef.current?.contains(target) && !popupRef.current?.contains(target)) {
        setMenuOpen(false);
      }
    };
    // Capture phase, marked handled: the side panels also close on Escape, and should not here
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      setMenuOpen(false);
      triggerRef.current?.focus();
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('resize', place);
    return () => {
      window.removeEventListener('resize', place);
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [menuOpen]);

  const closeMenuThen = (action: () => unknown) => {
    setMenuOpen(false);
    void action();
  };
  const menuItemClass = (off: boolean) =>
    `flex min-h-[44px] w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-300 ${
      off ? 'cursor-not-allowed text-slate-500' : 'text-slate-100 hover:bg-slate-700/60'
    }`;
  const pdfTitle = isForecastBrief
    ? 'Preview the forecast exposure brief (not a damage report)'
    : pdfUnavailableForForecast
      ? 'The PDF report covers damage and loss, which a forecast does not have. Use CSV or Map PNG for forecast exposure.'
      : disabled
        ? 'No data available to export'
        : 'Preview & Export PDF';
  const csvTitle = disabled
    ? 'No data available to export'
    : forecastExposure
      ? 'Export forecast exposure as CSV (planning signal, not a damage estimate)'
      : 'Export as CSV';

  return (
    <>
      {menuLayout ? (
        <div ref={menuRef} className="relative flex-shrink-0">
          {exportError && (
            <span role="alert" className="sr-only">
              {exportError}
            </span>
          )}
          <button
            ref={triggerRef}
            type="button"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            aria-label="Export"
            title="Export: PDF, CSV or map image"
            onClick={() => setMenuOpen(open => !open)}
            className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-slate-600/60 bg-slate-700/35 px-3 py-1.5 text-sm font-medium text-slate-100 transition-colors hover:bg-slate-700/55 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-300"
          >
            <Download className="h-4 w-4" aria-hidden="true" />
            <span className="hidden 2xl:inline">
              <T k="header.export" />
            </span>
            <ChevronDown
              className={`h-4 w-4 transition-transform ${menuOpen ? 'rotate-180' : ''}`}
              aria-hidden="true"
            />
          </button>
          {menuOpen &&
            menuPosition &&
            createPortal(
              <div
                ref={popupRef}
                role="menu"
                aria-label="Export"
                style={{ position: 'fixed', top: menuPosition.top, left: menuPosition.left }}
                className="z-[70] w-72 max-w-[calc(100vw-1rem)] space-y-0.5 rounded-xl border border-slate-600/60 bg-slate-900 p-1.5 shadow-xl"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => closeMenuThen(openPDFPreview)}
                  disabled={disabled || isExportingPDF || pdfUnavailableForForecast}
                  aria-label={
                    isForecastBrief ? 'Preview forecast brief PDF' : 'Export data as PDF report'
                  }
                  title={pdfTitle}
                  className={menuItemClass(disabled || pdfUnavailableForForecast)}
                >
                  <FileDown className="h-4 w-4 flex-shrink-0" aria-hidden="true" />
                  <span className="min-w-0">
                    <span className="block">
                      {isExportingPDF
                        ? 'Loading…'
                        : isForecastBrief
                          ? 'Forecast brief (PDF)'
                          : 'PDF report'}
                    </span>
                    <span className="block text-xs font-normal text-slate-400">
                      {pdfUnavailableForForecast
                        ? 'Not available for a forecast'
                        : isForecastBrief
                          ? 'Exposure brief, with a reading guide'
                          : scenarioReport
                            ? 'Scenario impact report'
                            : 'Damage and loss report'}
                    </span>
                  </span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => closeMenuThen(downloadCSV)}
                  disabled={disabled || isExportingCSV}
                  aria-label="Export data as CSV file"
                  title={csvTitle}
                  className={menuItemClass(disabled)}
                >
                  <FileSpreadsheet className="h-4 w-4 flex-shrink-0" aria-hidden="true" />
                  <span className="min-w-0">
                    <span className="block">{isExportingCSV ? 'Exporting…' : 'Data (CSV)'}</span>
                    <span className="block text-xs font-normal text-slate-400">
                      {forecastExposure ? 'Exposure tables' : 'Results as a table'}
                    </span>
                  </span>
                </button>
                {extraActions.map(action => {
                  const Icon = action.busy ? Loader2 : action.icon;
                  return (
                    <button
                      key={action.id}
                      type="button"
                      role="menuitem"
                      onClick={() => closeMenuThen(action.onClick)}
                      disabled={action.disabled || action.busy}
                      aria-label={action.ariaLabel}
                      title={action.title}
                      className={menuItemClass(Boolean(action.disabled))}
                    >
                      <Icon
                        className={`h-4 w-4 flex-shrink-0 ${action.busy ? 'animate-spin' : ''}`}
                        aria-hidden="true"
                      />
                      <span className="min-w-0">
                        <span className="block">{action.busy ? 'Exporting…' : action.label}</span>
                        {action.hint && (
                          <span className="block text-xs font-normal text-slate-400">
                            {action.hint}
                          </span>
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>,
              document.body
            )}
        </div>
      ) : (
        <div className="flex gap-1.5 sm:gap-2 items-center flex-shrink-0">
          {exportError && (
            <span className="text-xs sm:text-sm text-red-600 dark:text-red-400 hidden lg:block">
              {exportError}
            </span>
          )}
          <button
            onClick={openPDFPreview}
            disabled={disabled || isExportingPDF || pdfUnavailableForForecast}
            aria-label={
              isForecastBrief ? 'Preview forecast brief PDF' : 'Export data as PDF report'
            }
            className={`group inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white rounded-lg border transition-transform duration-200 ease-out whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-900 will-change-transform ${
              disabled || pdfUnavailableForForecast
                ? 'bg-slate-800/60 border-slate-700/60 text-slate-300 cursor-not-allowed opacity-60'
                : 'border-slate-600/60 bg-slate-700/35 hover:bg-slate-700/55 focus-visible:ring-sky-300/70'
            }`}
            title={
              isForecastBrief
                ? 'Preview the forecast exposure brief (not a damage report)'
                : pdfUnavailableForForecast
                  ? 'The PDF report covers damage and loss, which a forecast does not have. Use CSV or Map PNG for forecast exposure.'
                  : disabled
                    ? 'No data available to export'
                    : 'Preview & Export PDF'
            }
          >
            <span className="inline-flex h-5 w-5 items-center justify-center rounded bg-white/15 border border-white/20 group-hover:bg-white/20 transition-colors">
              <FileDown className="w-3.5 h-3.5" />
            </span>
            <span className="hidden xl:inline">{isExportingPDF ? 'Loading' : 'Preview'}</span> PDF
          </button>
          <button
            onClick={downloadCSV}
            disabled={disabled || isExportingCSV}
            aria-label="Export data as CSV file"
            className={`group inline-flex items-center gap-2 px-3 py-2 text-sm font-medium text-white rounded-lg border transition-transform duration-200 ease-out whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-900 will-change-transform ${
              disabled
                ? 'bg-slate-800/60 border-slate-700/60 text-slate-300 cursor-not-allowed opacity-60'
                : 'border-slate-600/60 bg-slate-700/35 hover:bg-slate-700/55 focus-visible:ring-sky-300/70'
            }`}
            title={
              disabled
                ? 'No data available to export'
                : forecastExposure
                  ? 'Export forecast exposure as CSV (planning signal, not a damage estimate)'
                  : 'Export as CSV'
            }
          >
            <span className="inline-flex h-5 w-5 items-center justify-center rounded bg-white/15 border border-white/20 group-hover:bg-white/20 transition-colors">
              <FileSpreadsheet className="w-3.5 h-3.5" />
            </span>
            <span className="hidden xl:inline">{isExportingCSV ? 'Exporting' : 'Export'}</span> CSV
          </button>
        </div>
      )}

      {briefPreview && (
        <PDFPreviewModal
          isOpen
          onClose={() => setBriefPreview(null)}
          onDownload={downloadBrief}
          title="Forecast Exposure Brief Preview"
          isGenerating={isExportingPDF}
        >
          <REFPDFTemplate
            ref={briefTemplateRef}
            brief={briefPreview.model}
            mapImageUrl={briefPreview.mapImageUrl}
            qrCodeSrc={briefPreview.qrCodeSrc}
            activeLayers={briefPreview.activeLayers}
          />
        </PDFPreviewModal>
      )}

      {scenarioPreview && (
        <PDFPreviewModal
          isOpen
          onClose={() => setScenarioPreview(null)}
          onDownload={downloadScenarioReport}
          title={`${scenarioPreview.report.title} Preview`}
          isGenerating={isExportingPDF}
        >
          <ScenarioPDFTemplate
            ref={scenarioTemplateRef}
            report={scenarioPreview.report}
            mapImageUrl={scenarioPreview.mapImageUrl}
            mapNote={scenarioPreview.mapNote}
            legend={scenarioPreview.legend}
            credits={scenarioReport?.credits ?? ''}
          />
        </PDFPreviewModal>
      )}

      {/* PDF Preview Modal */}
      {showPreview && previewData && (
        <PDFPreviewModal
          isOpen={showPreview}
          onClose={() => {
            setShowPreview(false);
            setPreviewData(null);
          }}
          onDownload={downloadPDF}
          title="PDF Report Preview"
          isGenerating={isExportingPDF}
        >
          <PDFTemplate
            ref={previewTemplateRef}
            countryHeaderSrc={previewData.countryHeaderSrc}
            countryFlagSrc={previewData.countryFlagSrc}
            templatePage1Src={previewData.templatePage1Src}
            templatePage2Src={previewData.templatePage2Src}
            tableFooterBannerSrc={previewData.tableFooterBannerSrc}
            reportDate={previewData.reportDate}
            fullCountryName={previewData.fullCountryName}
            cycloneEventName={previewData.cycloneEventName}
            sourceNote={previewData.sourceNote}
            mapImageUrl={previewData.mapImageUrl}
            mapKey={previewData.mapKey}
            keyFigures={previewData.keyFigures}
            impactBySector={previewData.impactBySector}
            nationalSummary={previewData.nationalSummary}
            formatNumber={previewData.formatNumber}
            formatCurrency={previewData.formatCurrency}
            personIconSrc={previewData.personIconSrc}
            buildingIconSrc={previewData.buildingIconSrc}
            situationNarrative={previewData.situationNarrative}
            mapCaption={previewData.mapCaption}
            explanation={previewData.explanation}
            qrCodeSrc={previewData.qrCodeSrc}
          />
        </PDFPreviewModal>
      )}
    </>
  );
}
