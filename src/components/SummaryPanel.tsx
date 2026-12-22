'use client';

/**
 * ARCHITECTURAL NOTE: Cyclone Controls Encapsulation
 *
 * Current Implementation: The cyclone animation control state is managed by
 * the parent component and passed down through the left workspace.
 * This creates tight coupling between the parent page and SummaryPanel.
 *
 * Recommended Refactor: Create a dedicated <CycloneControlManager /> component that:
 * - Self-manages its active/inactive state internally
 * - Listens to map events for cyclone track clicks
 * - Renders the timeline controls directly (no portal needed)
 * - Is rendered within the cyclone workspace when data is available
 *
 * Benefits: Cleaner props interface, better separation of concerns, easier testing,
 * and improved maintainability.
 */

import { sectorLabel, sortSectorsUnclassifiedLast } from '@/utils/sectorDisplay';
import { areasHoldingShare } from '@/utils/damageConcentration';
import { useEffect, useMemo, useState, useCallback, type ReactNode } from 'react';
import { Bar, Doughnut } from 'react-chartjs-2';
import {
  BarChart3,
  CheckCircle2,
  DollarSign,
  Flame,
  Home,
  Hourglass,
  MapPin,
  Navigation,
  Target,
  TrendingUp,
  Users,
  Wind,
  Wheat,
  X,
  Maximize2,
  Info,
} from 'lucide-react';
import { createPortal } from 'react-dom';
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  BarElement,
  ArcElement,
  Title,
  Tooltip,
  Legend,
  Filler,
} from 'chart.js';
import {
  Event,
  SummaryStats,
  FilterState,
  District,
  Province,
  Sector,
  Hazard,
  RegionalSummary,
  RegionalSummaryBySector,
} from '@/types';
import { CountryCode, COUNTRIES } from '@/types/thredds';
import { formatCurrency, formatNumber } from '@/utils/formatters';
import { useT } from '@/i18n';
import {
  moneyPrefix,
  pricesLabel,
  toDisplayAmount,
  useDisplayCurrency,
} from '@/utils/displayCurrency';
import {
  csvTotalsOf,
  formatPercent,
  formatSummaryCurrency,
  formatSummaryNumber,
  formatSummaryPercent,
  knownNumber,
  knownTotal,
  scenarioTotalsOf,
} from '@/utils/lossFigures';
import { getFilteredData } from '../stores/filteredDataStore';
import { addKnownPopulation } from '@/utils/filterUtils';
import { COUNTRY_CONFIGS } from '@/data/countryConfigs';
import { HAZARD_LOSS_SCOPE_LABEL, type HazardLossScope } from '@/utils/hazardLossScope';
import {
  describeHazardScenario,
  HAZARD_MODELLED_AREA,
  type HazardScenarioSelection,
} from '@/data/realThreddsLayers';
import {
  areaMatchesSelection,
  normalizeEventAreaRows,
  normalizeSummaryAreaRows,
} from '@/utils/adminNormalization';
import AdvancedCharts from './AdvancedCharts';
import HeroMetric from './HeroMetric';
import AssessmentHeadline from './AssessmentHeadline';
import SectorClassificationNote, { sectorSplitTooThin } from './SectorClassificationNote';
import UnmappedRecordsNote from './UnmappedRecordsNote';
import SectorMapCoverageNote from './SectorMapCoverageNote';
import TopInsightsCards, { createDistrictInsights } from './TopInsightsCards';
import RankedDistrictsChart from './RankedDistrictsChart';
import { SECTOR_COLORS, UI_COLORS } from '@/theme/colors';

ChartJS.register(
  CategoryScale,
  LinearScale,
  BarElement,
  ArcElement,
  Title,
  Tooltip,
  Legend,
  Filler
);

/** The areas that have a loss figure (a known zero is one); the others cannot be ranked or shared */
function areasWithKnownLoss<T extends { totalEconomicDamage: number | null }>(
  areas: T[]
): Array<T & { totalEconomicDamage: number }> {
  return areas.filter(
    (area): area is T & { totalEconomicDamage: number } => area.totalEconomicDamage !== null
  );
}

/**
 * True when the road figures cannot mean anything: no road inventory (total missing or 0) and no
 * damaged length above 0. A "0 km damaged" there is not an assessed zero, so the card shows a dash.
 */
function roadsWithoutInventory(
  row: { Damaged_Road_km?: unknown; Total_Road_km?: unknown } | undefined
) {
  const total = knownNumber(row?.Total_Road_km);
  const damaged = knownNumber(row?.Damaged_Road_km);
  return (total === null || total === 0) && (damaged === null || damaged === 0);
}

interface SummaryPanelProps {
  /** Shown under the header title, e.g. a note that this assessment is for an older storm */
  notice?: ReactNode;
  events: Event[];
  filters: FilterState;
  districts: District[];
  provinces: Province[];
  sectors: Sector[];
  hazards: Hazard[];
  selectedCountry?: CountryCode | null;
  selectedRegion?: string | null;
  onRegionClear?: () => void;
  assetExposureData?: any;
  nationalSummary?: any[];
  regionalSummary?: RegionalSummary[];
  regionalSummaryBySector?: RegionalSummaryBySector[];
  impactBySector?: any[];
  /** National-level loss/exposure totals (RiskScenario) for the hazard
   * scenario currently selected on the map, e.g. { total_loss,
   * exposed_population, ... }. When present, takes priority over the
   * static csvTotals for the headline figures -- it has no per-region
   * breakdown, so the district count/label falls back to the existing
   * regional data rather than being replaced. */
  scenarioRiskSummary?: Record<string, unknown> | null;
  /** True when the map's "Hazard scenario" selector (SLR/return-period) has
   * a scenario picked for this country. Some countries only have the map
   * layer wired up (real WMS flood tiles) without RiskScenario rows behind
   * it, so scenarioRiskSummary stays null even though the selector is
   * live -- this flags that case so the headline figures can say plainly
   * that they aren't following the selector, instead of leaving it
   * ambiguous. */
  hazardScenarioMapActive?: boolean;
  /** Which hazard's share the risk figures show (from the Hazards filter) */
  hazardLossScope?: HazardLossScope;
  /** False when some risk data has no per-hazard columns */
  hazardLossScopeComplete?: boolean;
  /** Flood exposure adds coastal and river counts, which can overlap */
  hazardLossMayDoubleCount?: boolean;
  /** 'planning' shows only the selected scenario's figures (or that none exist) */
  viewMode?: 'event' | 'planning';
  /** The selected planning scenario, for its caption */
  hazardScenario?: HazardScenarioSelection | null;
  /** Shown in planning mode when no scenario loss figures exist */
  eventName?: string;
  /** The area map data: records in it without geometry are reported, not silently dropped */
  regionalImpacts?: GeoJSON.FeatureCollection | null;
}

function PopoutVisualization({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [overlayRoot, setOverlayRoot] = useState<HTMLElement | null>(null);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    Promise.resolve().then(() => {
      setOverlayRoot(document.getElementById('map-overlay-root'));
    });
  }, []);

  const overlay = (
    <div className="absolute inset-0 pointer-events-auto bg-slate-950/70 backdrop-blur-sm flex items-center justify-center">
      <div className="w-[min(1080px,94vw)] max-h-[88vh] rounded-2xl border border-slate-700/60 bg-slate-900/95 shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3 border-b border-slate-700/60">
          <div>
            <h3 className="text-sm font-semibold text-slate-100">{title}</h3>
            {subtitle && <p className="text-xs text-slate-400">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={() => setIsOpen(false)}
            className="text-xs px-2.5 py-1.5 rounded-md border border-slate-600/60 text-slate-200 bg-slate-900/60 hover:bg-slate-800/70 transition-colors"
            aria-label={`Close ${title}`}
          >
            Close
          </button>
        </div>
        <div className="p-4 overflow-auto max-h-[calc(88vh-60px)]">{children}</div>
      </div>
    </div>
  );

  return (
    <>
      <div className="flex items-end justify-end mb-2">
        <button
          type="button"
          onClick={() => setIsOpen(true)}
          className="inline-flex items-center gap-1.5 text-xs px-2.5 py-1.5 rounded-md border border-slate-600/60 text-slate-200 bg-slate-900/60 hover:bg-slate-800/70 transition-colors"
          aria-label={`Expand ${title}`}
        >
          <Maximize2 className="w-3.5 h-3.5" />
          Pop out
        </button>
      </div>
      {children}
      {isOpen &&
        (overlayRoot
          ? createPortal(overlay, overlayRoot)
          : createPortal(<div className="fixed inset-0 z-[90]">{overlay}</div>, document.body))}
    </>
  );
}

export default function SummaryPanel({
  notice,
  events,
  filters,
  districts,
  provinces,
  sectors,
  hazards,
  selectedCountry = null,
  selectedRegion = null,
  onRegionClear,
  assetExposureData = null,
  nationalSummary = [],
  regionalSummary = [],
  regionalSummaryBySector = [],
  impactBySector = [],
  scenarioRiskSummary = null,
  hazardScenarioMapActive = false,
  hazardLossScope = 'all',
  hazardLossScopeComplete = true,
  hazardLossMayDoubleCount = false,
  viewMode = 'event',
  hazardScenario = null,
  eventName,
  regionalImpacts,
}: SummaryPanelProps) {
  const t = useT();
  const geographyUi = selectedCountry
    ? COUNTRY_CONFIGS[selectedCountry].ui
    : {
        focusAreaSingular: 'District',
        focusAreaPlural: 'Districts',
        broaderAreaSingular: 'Region',
        broaderAreaPlural: 'Regions',
        nationalLabel: 'National',
      };
  const regionMatchesSelection = useCallback(
    (row: any, selection: string | null) => areaMatchesSelection(row, selection),
    []
  );
  const [activeTab, setActiveTab] = useState<'summary' | 'exposure' | 'damage' | 'analytics'>(
    'summary'
  );
  const [districtMetric, setDistrictMetric] = useState<'loss' | 'population'>('loss');
  const isSummaryTab = activeTab === 'summary';

  const { filteredEvents, aggregatedEventData } = useMemo(
    () =>
      getFilteredData({
        events,
        filters,
        districts,
        provinces,
      }),
    [events, filters, districts, provinces]
  );

  const normalizedEventAreaData = useMemo(
    () => normalizeEventAreaRows(aggregatedEventData as unknown as Record<string, unknown>[]),
    [aggregatedEventData]
  );

  // Hazard selections don't need event-derived areas: the risk rows arrive
  // already scoped to that hazard's share (see utils/hazardLossScope).
  const requiresEventDerivedAreas =
    filters.selectedEvents.length > 0 || !!filters.dateRange.start || !!filters.dateRange.end;

  const selectedSectorNames = useMemo(
    () =>
      filters.selectedSectors
        .map(id => sectors.find(sector => sector.id === id)?.name)
        .filter((name): name is string => !!name),
    [filters.selectedSectors, sectors]
  );

  // Filter CSV data based on sector filters (Tier 1 + Tier 2)
  const filteredImpactBySector = useMemo(() => {
    if (!impactBySector || impactBySector.length === 0) return [];
    if (selectedSectorNames.length === 0) return impactBySector;
    return impactBySector.filter(row => selectedSectorNames.includes(row.Sector));
  }, [impactBySector, selectedSectorNames]);

  const filteredRegionalSummaryBySector = useMemo(() => {
    if (!regionalSummaryBySector || regionalSummaryBySector.length === 0) return [];
    if (selectedSectorNames.length === 0) return regionalSummaryBySector;
    return regionalSummaryBySector.filter(row => selectedSectorNames.includes(row.Sector));
  }, [regionalSummaryBySector, selectedSectorNames]);

  // Derive regional totals from filtered sector data (Tier 2)
  const derivedRegionalSummary = useMemo(() => {
    if (filteredRegionalSummaryBySector.length === 0) return regionalSummary || [];

    // Build a lookup of population stats from the full regional summary,
    // because regional-summary-by-sector.csv has no population columns.
    const regionPopLookup: Record<
      string,
      { Total_Population: number; Population_Exposed_To_Any_Hazard: number }
    > = {};
    (regionalSummary || []).forEach((r: any) => {
      regionPopLookup[r.Region] = {
        Total_Population: Number(r.Total_Population) || 0,
        Population_Exposed_To_Any_Hazard: Number(r.Population_Exposed_To_Any_Hazard) || 0,
      };
    });

    const regionTotals = filteredRegionalSummaryBySector.reduce((acc: any, row: any) => {
      const region = row.Region;
      if (!acc[region]) {
        acc[region] = {
          Region: region,
          Total_Loss: 0,
          Total_Buildings: 0,
          Damaged_Buildings: 0,
          // Population from full regional summary (sector CSVs have no population columns)
          Total_Population: regionPopLookup[region]?.Total_Population ?? 0,
          Population_Exposed_To_Any_Hazard:
            regionPopLookup[region]?.Population_Exposed_To_Any_Hazard ?? 0,
        };
      }
      acc[region].Total_Loss += Number(row.Total_Loss || 0);
      acc[region].Total_Buildings += Number(row.Total_Number_Buildings || 0);
      acc[region].Damaged_Buildings += Number(row.Number_Damaged_Buildings || 0);
      return acc;
    }, {});

    return Object.values(regionTotals) as RegionalSummary[];
  }, [filteredRegionalSummaryBySector, regionalSummary]);

  const normalizedSummaryAreaData = useMemo(
    () => normalizeSummaryAreaRows(derivedRegionalSummary as unknown as Record<string, unknown>[]),
    [derivedRegionalSummary]
  );

  const displayAggregatedData = useMemo(() => {
    if (!requiresEventDerivedAreas && normalizedSummaryAreaData.length > 0) {
      return normalizedSummaryAreaData;
    }

    if (filteredEvents.length > 0 && normalizedEventAreaData.length > 0) {
      return normalizedEventAreaData;
    }

    return normalizedSummaryAreaData;
  }, [
    requiresEventDerivedAreas,
    normalizedSummaryAreaData,
    filteredEvents.length,
    normalizedEventAreaData,
  ]);

  const isUsingEventAreaData =
    filteredEvents.length > 0 && displayAggregatedData === normalizedEventAreaData;
  const areaLabelSingular = isUsingEventAreaData
    ? geographyUi.focusAreaSingular
    : geographyUi.broaderAreaSingular;
  const areaLabelPlural = isUsingEventAreaData
    ? geographyUi.focusAreaPlural
    : geographyUi.broaderAreaPlural;

  // Filter regional data by selected region
  const regionFilteredData = useMemo(() => {
    if (!selectedRegion) return derivedRegionalSummary;
    return derivedRegionalSummary.filter(row => regionMatchesSelection(row, selectedRegion));
  }, [selectedRegion, derivedRegionalSummary, regionMatchesSelection]);

  const scopeLabel = HAZARD_LOSS_SCOPE_LABEL[hazardLossScope];
  const scopePrefix =
    hazardLossScope === 'all'
      ? ''
      : `${scopeLabel.charAt(0).toUpperCase()}${scopeLabel.slice(1)} only · `;
  const scopePopulationPrefix = hazardLossScope === 'all' ? '' : `Exposed to ${scopeLabel} · `;

  // Calculate CSV-based totals (for when CSV data is available)
  const csvTotals = useMemo(() => {
    return csvTotalsOf({ selectedRegion, regionFilteredData, nationalSummary, regionalSummary });
  }, [selectedRegion, regionFilteredData, nationalSummary, regionalSummary]);

  // National totals for the currently-selected hazard scenario (SLR x
  // return-period/event), when RiskScenario data exists for it. Takes
  // priority over csvTotals for the headline figures below -- it's
  // national-only (no per-region breakdown), so it's ignored once a
  // specific region is selected, where the regional csvTotals is more
  // relevant than one fixed national number.
  // The damage-by-sector chart is not drawn when nearly all damage has no recognised sector
  const sectorLossRows = useMemo(
    () =>
      (filteredImpactBySector ?? []).map((row: any) => ({
        sector: row.Sector,
        loss: row.Total_Loss,
      })),
    [filteredImpactBySector]
  );
  const sectorSplitHidden = sectorSplitTooThin(sectorLossRows);

  const scenarioTotals = useMemo(() => {
    // Scenario losses are national. With an area selected this returned nothing, and the panel
    // said no figures were modelled next to the scenario's loss chart and sector table.
    return scenarioTotalsOf(scenarioRiskSummary);
  }, [scenarioRiskSummary]);

  // Check if filters are active (Tier 3)
  const hasActiveFilters = useMemo(
    () => filters.selectedSectors.length > 0 || filters.selectedHazards.length > 0,
    [filters.selectedSectors.length, filters.selectedHazards.length]
  );

  const activeFilterLabel = useMemo(() => {
    const selectedSectorNames = filters.selectedSectors
      .map(id => sectors.find(sector => sector.id === id)?.name)
      .filter((name): name is string => !!name);
    const selectedHazardNames = filters.selectedHazards
      .map(id => hazards.find(hazard => hazard.id === id)?.name || id)
      .filter(Boolean);

    return [...selectedSectorNames, ...selectedHazardNames].join(' • ');
  }, [filters.selectedHazards, filters.selectedSectors, hazards, sectors]);

  // Calculate summary statistics DIRECTLY from filtered events (not aggregated data)
  // This ensures stats are always accurate even when district/province IDs don't match
  const stats: SummaryStats = useMemo(
    () => ({
      totalEvents: filteredEvents.length,
      totalAffectedPopulation: filteredEvents.reduce<number | null>(
        (sum, e) => addKnownPopulation(sum, e.totalAffectedPopulation),
        null
      ),
      totalEconomicDamage: filteredEvents.reduce<number | null>(
        (sum, e) => addKnownPopulation(sum, e.totalEconomicDamage),
        null
      ),
    }),
    [filteredEvents]
  );
  // Entries are per area and sector, so their count overstates the areas
  const filteredAreaCount = useMemo(
    () => new Set(filteredEvents.map(e => e.districtId || e.provinceId || e.id)).size,
    [filteredEvents]
  );
  const populationAreaCount = csvTotals?.districtCount ?? filteredAreaCount;

  // Define sector colors using the centralized theme system
  // These colors complement the application's blue/purple/slate aesthetic
  const sectorColors: { [key: string]: string } = useMemo(
    () => ({
      Residential: SECTOR_COLORS.residential,
      Infrastructure: SECTOR_COLORS.infrastructure,
      Public: SECTOR_COLORS.government,
      Productive: SECTOR_COLORS.agriculture,
      Education: SECTOR_COLORS.education,
      Health: SECTOR_COLORS.health,
      Commercial: SECTOR_COLORS.commercial,
      Industrial: SECTOR_COLORS.industrial,
      Other: UI_COLORS.textMuted,
    }),
    []
  );

  // Shared doughnut chart tooltip configuration using theme colors
  const doughnutTooltipConfig = {
    backgroundColor: UI_COLORS.glassDark,
    titleColor: UI_COLORS.textPrimary,
    bodyColor: UI_COLORS.textSecondary,
    borderColor: UI_COLORS.borderMedium,
    borderWidth: 1,
    padding: 12,
    displayColors: true,
    boxWidth: 12,
    boxHeight: 12,
    boxPadding: 6,
  };

  // Helper function to create doughnut chart data
  const createDoughnutData = useCallback(
    (data: any[], valueField: string) => {
      if (!data || data.length === 0) return null;

      const validSectors = sortSectorsUnclassifiedLast(
        data.filter(s => (s[valueField] || 0) > 0),
        s => s.Sector,
        s => Number(s[valueField]) || 0
      );

      if (validSectors.length === 0) return null;

      const total = validSectors.reduce((sum, s) => sum + (Number(s[valueField]) || 0), 0);

      return {
        labels: validSectors.map(s => sectorLabel(s.Sector)),
        datasets: [
          {
            data: validSectors.map(s => (s[valueField] || 0) / 1000000),
            backgroundColor: validSectors.map(s => sectorColors[s.Sector] || UI_COLORS.textMuted),
            borderWidth: 3,
            borderColor: UI_COLORS.glassDark,
            hoverBorderColor: UI_COLORS.borderMedium,
            hoverBorderWidth: 3,
          },
        ],
        total: total / 1000000,
      };
    },
    [sectorColors]
  );

  const displayCurrency = useDisplayCurrency();
  const realSectorChartData = useMemo(() => {
    if (!filteredImpactBySector || filteredImpactBySector.length === 0) {
      return null;
    }

    const sortedSectors = sortSectorsUnclassifiedLast(
      filteredImpactBySector,
      s => s.Sector,
      s => s.Total_Loss || 0
    );

    return {
      labels: sortedSectors.map(s => sectorLabel(s.Sector)),
      datasets: [
        {
          label: `Economic Loss (Millions ${displayCurrency.code})`,
          data: sortedSectors.map(
            s => toDisplayAmount(s.Total_Loss || 0, displayCurrency) / 1000000
          ),
          backgroundColor: sortedSectors.map(s => sectorColors[s.Sector] || UI_COLORS.textMuted),
          borderRadius: 6,
        },
      ],
    };
  }, [filteredImpactBySector, sectorColors, displayCurrency]);

  // Doughnut chart data for Total Exposed Value by Sector
  const exposureDoughnutData = useMemo(
    () => createDoughnutData(filteredImpactBySector, 'Total_Exposed_Value'),
    [filteredImpactBySector, createDoughnutData]
  );

  // Doughnut chart data for Total Loss by Sector
  const damageDoughnutData = useMemo(
    () => createDoughnutData(filteredImpactBySector, 'Total_Loss'),
    [filteredImpactBySector, createDoughnutData]
  );

  // Asset type breakdown chart data
  const assetTypeChartData = useMemo(() => {
    if (
      !assetExposureData ||
      !assetExposureData.stats ||
      !assetExposureData.stats.byType ||
      typeof assetExposureData.stats.byType !== 'object'
    ) {
      return null;
    }

    const assetTypes = Object.entries(assetExposureData.stats.byType)
      .sort(([, a]: any, [, b]: any) => b - a)
      .slice(0, 5); // Top 5 asset types

    // Use theme colors for asset types
    const colors = [
      SECTOR_COLORS.agriculture,
      SECTOR_COLORS.residential,
      SECTOR_COLORS.commercial,
      SECTOR_COLORS.infrastructure,
      SECTOR_COLORS.industrial,
    ];

    return {
      labels: assetTypes.map(([type]) => type),
      datasets: [
        {
          data: assetTypes.map(([, count]) => count),
          backgroundColor: colors,
          borderWidth: 2,
          borderColor: UI_COLORS.glassDark,
        },
      ],
    };
  }, [assetExposureData]);

  // Process wind intensity data from national summary
  const windIntensityData = useMemo(() => {
    if (!nationalSummary || nationalSummary.length === 0) return null;

    const data = nationalSummary[0];
    const ranges = [
      {
        label: '<83',
        population: Number(data['Wind_Gusts_kmph.range_<_83.Population']) || 0,
      },
      {
        label: '83-125',
        population: Number(data['Wind_Gusts_kmph.range_83_125.Population']) || 0,
      },
      {
        label: '125-164',
        population: Number(data['Wind_Gusts_kmph.range_125_164.Population']) || 0,
      },
      {
        label: '164-224',
        population: Number(data['Wind_Gusts_kmph.range_164_224.Population']) || 0,
      },
      {
        label: '224-280',
        population: Number(data['Wind_Gusts_kmph.range_224_280.Population']) || 0,
      },
      {
        label: '280+',
        population: Number(data['Wind_Gusts_kmph.range_280_+.Population']) || 0,
      },
    ];

    return {
      labels: ranges.map(r => r.label),
      datasets: [
        {
          label: 'Population',
          data: ranges.map(r => r.population),
          backgroundColor: SECTOR_COLORS.industrial, // Purple-500 from theme
          borderRadius: 4,
        },
      ],
    };
  }, [nationalSummary]);

  // Regional impact comparison - economic loss by region
  const regionalComparisonData = useMemo(() => {
    if (!derivedRegionalSummary || derivedRegionalSummary.length === 0) {
      return null;
    }

    const sortedRegions = [...derivedRegionalSummary]
      .sort((a: RegionalSummary, b: RegionalSummary) => (b.Total_Loss || 0) - (a.Total_Loss || 0))
      .slice(0, 6); // Top 6 regions

    return {
      labels: sortedRegions.map((r: RegionalSummary) => r.Region || 'Unknown'),
      datasets: [
        {
          label: `Economic Loss (Millions ${displayCurrency.code})`,
          data: sortedRegions.map(
            (r: RegionalSummary) => toDisplayAmount(r.Total_Loss || 0, displayCurrency) / 1000000
          ),
          backgroundColor: [
            SECTOR_COLORS.residential,
            SECTOR_COLORS.infrastructure,
            SECTOR_COLORS.commercial,
            SECTOR_COLORS.agriculture,
            SECTOR_COLORS.education,
            SECTOR_COLORS.health,
          ],
          borderRadius: 4,
        },
      ],
    };
  }, [derivedRegionalSummary, displayCurrency]);

  const chartOptions = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: {
        display: false,
      },
    },
    scales: {
      y: {
        beginAtZero: true,
        grid: {
          color: UI_COLORS.borderSubtle,
        },
      },
      x: {
        grid: {
          display: false,
        },
      },
    },
  };

  // Show "No Data Available" state if no events and no CSV data exist
  const hasCSVData =
    (nationalSummary && nationalSummary.length > 0) ||
    (regionalSummary && regionalSummary.length > 0) ||
    (impactBySector && impactBySector.length > 0) ||
    (assetExposureData && Object.keys(assetExposureData).length > 0);

  // Planning mode: only the selected scenario's own figures, never the
  // event analysis -- so nothing here can disagree with the map.
  if (viewMode === 'planning') {
    const countryName = selectedCountry ? COUNTRIES[selectedCountry].name : 'this country';
    const modelledArea = selectedCountry ? HAZARD_MODELLED_AREA[selectedCountry] : undefined;
    return (
      <div
        className="w-full max-w-full h-full min-h-0 glass-panel border-l border-white/10 flex flex-col flex-shrink-0 overflow-hidden z-50 md:w-80 md:max-w-[min(320px,calc(100vw-40px))]"
        data-testid="summary-panel"
      >
        <div className="p-4 border-b border-borderGlow bg-surface/95 backdrop-blur-sm flex-shrink-0">
          <h2 className="text-lg font-semibold text-slate-100">Scenario Summary</h2>
          {hazardScenario && (
            <p className="text-xs text-slate-400 mt-1">
              {describeHazardScenario(hazardScenario).join(' · ')}
            </p>
          )}
        </div>
        <div className="flex-1 overflow-y-auto overscroll-contain p-4 space-y-3">
          {scenarioTotals ? (
            <>
              <HeroMetric
                label={t('summary.damage')}
                value={formatSummaryCurrency(scenarioTotals.totalLoss, displayCurrency)}
                subtitle={
                  modelledArea
                    ? `Loss on ${modelledArea}, the only island modelled`
                    : 'National loss for this scenario'
                }
                icon={DollarSign}
                color="red"
              />
              {selectedRegion && (
                <p role="note" className="text-xs leading-snug text-amber-200/90">
                  {modelledArea
                    ? `These figures are for ${modelledArea} as a whole: scenario losses are not split by area, so they do not change with the area you selected.`
                    : 'These are national figures: scenario losses are not split by area, so they do not change with the area you selected.'}
                </p>
              )}
              <HeroMetric
                label={t('summary.population')}
                value={formatSummaryNumber(scenarioTotals.affectedPopulation)}
                subtitle="People exposed in this scenario"
                icon={Users}
                color="orange"
              />
              {modelledArea && (
                <p
                  role="note"
                  className="text-xs leading-snug text-slate-300"
                  data-testid="scenario-modelled-area"
                >
                  Flood depths are modelled for {modelledArea} only, so the map opens there and the
                  other islands of {countryName} have no scenario figures.
                </p>
              )}
              <p className="text-xs text-slate-400 leading-snug">
                Loss by sector and asset type for this scenario is in the Data tabs.
              </p>
            </>
          ) : (
            <div
              role="note"
              className="rounded-lg border border-slate-600/50 bg-slate-800/40 p-4 space-y-2"
            >
              <p className="text-sm font-semibold text-slate-100">
                No loss figures modelled for this scenario
              </p>
              <p className="text-xs leading-snug text-slate-300">
                The map shows this scenario’s hazard. Impact modelling hasn’t been done for{' '}
                {countryName.endsWith('s') ? `${countryName}’` : `${countryName}’s`} planning
                scenarios, so there are no loss or exposure figures for it.
                {eventName
                  ? ` Switch to Post-disaster (modelled) to see the modelled impact of ${eventName}.`
                  : ''}
              </p>
            </div>
          )}
        </div>
      </div>
    );
  }

  if (events.length === 0 && !hasCSVData) {
    return (
      <aside className="w-full max-w-full flex flex-col flex-shrink-0 glass-panel border-l border-white/10 h-full min-h-0 overflow-hidden md:w-80 md:max-w-[min(320px,calc(100vw-40px))]">
        <div className="flex-1 overflow-y-auto p-6">
          <div className="glass-panel rounded-xl p-8 text-center space-y-4">
            <BarChart3 className="w-14 h-14 mx-auto text-slate-300" />
            <h3 className="text-xl font-semibold text-slate-200">No Impact Data Available</h3>
            <p className="text-sm text-slate-400 max-w-md mx-auto">
              {selectedCountry ? (
                <>
                  Pacific Disaster Impact & Exposure model outputs for{' '}
                  <span className="font-semibold text-slate-300">
                    {COUNTRIES[selectedCountry].name}
                  </span>{' '}
                  have not been processed yet. Only hazard visualization layers are currently
                  available.
                </>
              ) : (
                'Select a country to view impact data and analysis.'
              )}
            </p>
            <div className="pt-4 border-t border-slate-700">
              <div className="flex items-center gap-2 text-xs text-slate-400">
                <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                <span>Available: Cyclone track data and WMS hazard layers</span>
              </div>
              <div className="flex items-center gap-2 text-xs text-slate-400 mt-1">
                <Hourglass className="w-4 h-4 text-amber-400" />
                <span>Pending: Impact analysis and economic damage data</span>
              </div>
            </div>
          </div>
        </div>
      </aside>
    );
  }

  return (
    <div
      className="w-full max-w-full h-full min-h-0 glass-panel border-l border-white/10 flex flex-col flex-shrink-0 overflow-hidden z-50 md:w-80 md:max-w-[min(320px,calc(100vw-40px))]"
      data-testid="summary-panel"
      data-tour="summary-panel"
    >
      {/* Header */}
      <div className="p-4 space-y-3 border-b border-borderGlow bg-surface/95 backdrop-blur-sm flex-shrink-0">
        <div>
          <h2 className="text-lg font-semibold text-slate-100">{t('summary.title')}</h2>
          <p className="text-xs text-slate-400 mt-1">
            {csvTotals
              ? `${csvTotals.districtCount} ${csvTotals.districtCount === 1 ? areaLabelSingular : areaLabelPlural}`
              : filteredEvents.length === events.length
                ? `${filteredEvents.length} ${filteredEvents.length === 1 ? areaLabelSingular : areaLabelPlural}`
                : `${filteredEvents.length} of ${events.length} ${areaLabelPlural.toLowerCase()}`}
          </p>
          {notice && <div className="mt-2">{notice}</div>}
          {/* Active Filters Indicator */}
          {hasActiveFilters && (
            <div className="flex flex-wrap items-start gap-1.5 px-2 py-1 mt-2 bg-blue-500/10 border border-blue-500/30 rounded-md">
              <BarChart3 className="w-3 h-3 text-blue-400" />
              <span className="text-xs font-medium text-blue-300 break-words max-w-full">
                {activeFilterLabel}
              </span>
            </div>
          )}
        </div>

        {/* Tab Navigation */}
        <div className="grid grid-cols-4 gap-1 border-t border-slate-700/50 pt-3">
          {[
            { id: 'summary', label: 'Summary', icon: BarChart3 },
            { id: 'exposure', label: 'Exposure', icon: Home },
            { id: 'damage', label: 'Damage', icon: Flame },
            { id: 'analytics', label: 'Analytics', icon: TrendingUp },
          ].map(tab => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id as any)}
              className={`h-9 min-w-0 w-full flex items-center justify-center rounded-lg border text-slate-300 transition-colors ${
                activeTab === tab.id
                  ? 'bg-blue-500/20 border-blue-500/50 text-blue-300'
                  : 'bg-slate-700/20 border-transparent text-slate-400 hover:bg-slate-700/40 hover:text-slate-200'
              }`}
              aria-label={tab.label}
              title={tab.label}
            >
              <tab.icon className="w-3.5 h-3.5" />
              <span className="sr-only">{tab.label}</span>
            </button>
          ))}
        </div>

        {/* Region Selection Indicator */}
        {selectedRegion && (
          <div className="bg-neon-amber/10 border border-neon-amber/30 rounded-lg p-3 flex items-center justify-between">
            <div className="flex items-center gap-2 min-w-0">
              <span className="text-sm font-medium text-neon-amber flex items-center gap-2 min-w-0">
                <MapPin className="w-4 h-4 flex-shrink-0" />
                <span className="truncate">{selectedRegion}</span>
              </span>
              <span className="text-xs text-slate-400 truncate">Filtering by region</span>
            </div>
            {onRegionClear && (
              <button
                onClick={onRegionClear}
                className="text-slate-400 hover:text-slate-200 transition-colors"
                aria-label="Clear region selection"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        )}
      </div>

      {/* Content Area */}
      <div className="flex-1 overflow-y-auto overflow-x-hidden overscroll-contain p-4 space-y-4">
        {/* Summary Tab - Always mounted, visibility controlled by CSS */}
        <div className={isSummaryTab ? 'space-y-4' : 'hidden'}>
          <div className="space-y-4">
            {/* Data Scope Indicator */}
            <div className="flex items-center justify-between px-3 py-2 bg-gradient-to-r from-slate-800/50 to-slate-700/30 border border-slate-600/50 rounded-lg">
              <div className="flex items-center gap-2">
                <div
                  className={`w-2 h-2 rounded-full ${hasActiveFilters ? 'bg-blue-400 animate-pulse' : 'bg-slate-400'}`}
                />
                <span className="text-xs font-semibold text-slate-200">
                  {hasActiveFilters ? t('summary.filteredData') : t('summary.allData')}
                </span>
              </div>
              {hasActiveFilters && (
                <span className="text-xs text-blue-300 font-medium">
                  {csvTotals
                    ? `${csvTotals.districtCount} of ${regionalSummary?.length || 0} ${areaLabelPlural.toLowerCase()}`
                    : `${filteredEvents.length} of ${events.length} ${areaLabelPlural.toLowerCase()}`}
                </span>
              )}
            </div>

            {!scenarioTotals && displayAggregatedData.length > 0 && (
              <AssessmentHeadline
                areas={displayAggregatedData}
                sectorRows={(filteredImpactBySector ?? []).map((s: any) => ({
                  sector: s.Sector,
                  loss: s.Total_Loss,
                }))}
                areaSingular={areaLabelSingular}
                areaPlural={areaLabelPlural}
              />
            )}

            {/* Hero Metrics */}
            <div className="space-y-3">
              {/* Total Economic Damage, with the year whose prices it is in (TC09) */}
              <HeroMetric
                label={`${t('summary.damage')}${
                  !scenarioTotals && pricesLabel(displayCurrency)
                    ? ` (${pricesLabel(displayCurrency)})`
                    : ''
                }`}
                value={formatSummaryCurrency(
                  scenarioTotals
                    ? scenarioTotals.totalLoss
                    : (csvTotals?.totalLoss ?? stats.totalEconomicDamage),
                  displayCurrency
                )}
                subtitle={
                  scenarioTotals
                    ? scenarioTotals.totalLoss === null
                      ? 'Results unavailable for this scenario'
                      : 'For the selected hazard scenario'
                    : csvTotals
                      ? `${scopePrefix}Across ${csvTotals.districtCount} ${csvTotals.districtCount !== 1 ? areaLabelPlural.toLowerCase() : areaLabelSingular.toLowerCase()}${csvTotals.lossCoverage ? ` · partial: ${csvTotals.lossCoverage} have a loss figure` : ''}`
                      : `Across ${filteredAreaCount} ${filteredAreaCount !== 1 ? areaLabelPlural.toLowerCase() : areaLabelSingular.toLowerCase()}`
                }
                icon={DollarSign}
                color="red"
              />

              {/* Affected Population */}
              <HeroMetric
                label={t('summary.population')}
                value={formatSummaryNumber(
                  scenarioTotals
                    ? scenarioTotals.affectedPopulation
                    : (csvTotals?.affectedPopulation ?? stats.totalAffectedPopulation)
                )}
                subtitle={
                  scenarioTotals
                    ? scenarioTotals.affectedPopulation === null
                      ? 'Results unavailable for this scenario'
                      : 'For the selected hazard scenario'
                    : csvTotals?.populationCoverage
                      ? `${scopePopulationPrefix}Partial: ${csvTotals.populationCoverage} have a population figure`
                      : csvTotals && (csvTotals.totalPopulation ?? 0) > 0
                        ? `${scopePopulationPrefix}${formatSummaryPercent(csvTotals.affectedPopulation, csvTotals.totalPopulation)} of total population`
                        : // The same areas as the damage card above: counting rows (one per area and sector)
                          // said "31 provinces affected" beside "Across 6 provinces"
                          `${scopePopulationPrefix}Across ${populationAreaCount} ${populationAreaCount !== 1 ? areaLabelPlural.toLowerCase() : areaLabelSingular.toLowerCase()}`
                }
                icon={Users}
                color="orange"
              />
            </div>
            {filters.selectedSectors.length > 0 && !scenarioTotals && csvTotals && (
              <p role="note" className="text-xs text-slate-300">
                The two totals above cover all sectors: the sector filter does not change them.
              </p>
            )}
            <UnmappedRecordsNote regionalImpacts={regionalImpacts} />
            {filters.selectedSectors.length > 0 && !selectedRegion && (
              <SectorMapCoverageNote
                sectorEvents={events.filter(e => e.parentEventId && e.sectorId)}
                nationalLoss={csvTotals?.totalLoss ?? null}
              />
            )}

            {!scenarioTotals && hazardLossScope !== 'all' && (
              <div
                role="note"
                className="flex items-start gap-2 px-3 py-2 bg-cyan-500/10 border border-cyan-500/30 rounded-lg"
              >
                <Info className="w-3.5 h-3.5 text-cyan-300 flex-shrink-0 mt-0.5" />
                <p className="text-xs leading-snug text-cyan-100">
                  {hazardLossScopeComplete
                    ? `Figures show ${HAZARD_LOSS_SCOPE_LABEL[hazardLossScope]} only. Clear the Hazards filter to see all hazards.`
                    : `Some of this data isn't split by hazard, so parts of it still cover all hazards.`}
                  {hazardLossMayDoubleCount &&
                    ' People exposed to both coastal and river flooding may be counted twice.'}
                </p>
              </div>
            )}

            {hazardScenarioMapActive && !scenarioRiskSummary && (
              <div className="flex items-start gap-2 px-3 py-2 bg-amber-500/10 border border-amber-500/30 rounded-lg">
                <Hourglass className="w-3.5 h-3.5 text-amber-300 flex-shrink-0 mt-0.5" />
                <p className="text-xs leading-snug text-amber-200">
                  The map&apos;s hazard scenario selector (sea level rise / return period) changes
                  which flood layer is shown, but the figures above don&apos;t follow it yet for
                  this country -that needs loss modeling that hasn&apos;t been done here.
                </p>
              </div>
            )}

            {/* Sector Breakdown - Doughnut Charts */}
            {(exposureDoughnutData || damageDoughnutData) && (
              <div className="space-y-3">
                <h3 className="text-sm font-semibold text-blue-100 flex items-center gap-2">
                  <svg className="w-4 h-4" fill="currentColor" viewBox="0 0 20 20">
                    <path d="M2 10a8 8 0 018-8v8h8a8 8 0 11-16 0z" />
                    <path d="M12 2.252A8.014 8.014 0 0117.748 8H12V2.252z" />
                  </svg>
                  Sector Distribution
                </h3>
                <SectorClassificationNote
                  rows={sectorLossRows}
                  chartHidden={!!damageDoughnutData && sectorSplitHidden}
                />
                <div className="space-y-3">
                  {/* Exposure by Sector */}
                  {exposureDoughnutData && (
                    <div className="bg-slate-800/40 rounded-lg p-4 border border-slate-700/50">
                      <h4 className="text-xs font-medium text-slate-300">Exposure by Sector</h4>
                      <PopoutVisualization
                        title="Exposure by Sector"
                        subtitle="Sector share of exposed value"
                      >
                        <div className="relative" style={{ height: '220px' }}>
                          <Doughnut
                            aria-label="Doughnut chart: exposure by sector. The same figures are in the tables."
                            data={{
                              labels: exposureDoughnutData.labels,
                              datasets: exposureDoughnutData.datasets,
                            }}
                            options={{
                              responsive: true,
                              maintainAspectRatio: false,
                              plugins: {
                                legend: { display: false },
                                tooltip: {
                                  ...doughnutTooltipConfig,
                                  callbacks: {
                                    label: context => {
                                      const label = context.label || '';
                                      const value = context.parsed || 0;
                                      const total = exposureDoughnutData.total;
                                      const percentage =
                                        total > 0 ? formatPercent((value / total) * 100) : '0.00';
                                      return `${label}: ${formatCurrency(value * 1e6, displayCurrency)} (${percentage}%)`;
                                    },
                                  },
                                },
                              },
                            }}
                          />
                          <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                            <span className="text-3xl font-bold text-white">
                              {formatCurrency(exposureDoughnutData.total * 1e6, displayCurrency)}
                            </span>
                            <span className="text-xs text-slate-400 mt-1">Total Exposed</span>
                          </div>
                        </div>
                        {/* Legend */}
                        <div className="mt-3 space-y-2">
                          {exposureDoughnutData.labels.map((label: string, idx: number) => {
                            const value = exposureDoughnutData.datasets[0].data[idx];
                            const percentage =
                              exposureDoughnutData.total > 0
                                ? formatPercent((value / exposureDoughnutData.total) * 100)
                                : '0.00';
                            const color = exposureDoughnutData.datasets[0].backgroundColor[idx];
                            return (
                              <div key={idx} className="group">
                                <div className="flex items-center justify-between text-xs mb-1">
                                  <div className="flex items-center gap-2">
                                    <div
                                      className="w-3 h-3 rounded-sm shadow-md transition-transform group-hover:scale-110"
                                      style={{
                                        backgroundColor: color,
                                        boxShadow: `0 0 10px ${color}50`,
                                      }}
                                    />
                                    <span className="text-slate-200 font-medium">{label}</span>
                                  </div>
                                  <div className="flex items-baseline gap-1.5">
                                    <span className="text-slate-300 font-semibold">
                                      {formatCurrency(value * 1e6, displayCurrency)}
                                    </span>
                                    <span className="text-slate-400 text-xs">•</span>
                                    <span className="text-cyan-400 font-bold">{percentage}%</span>
                                  </div>
                                </div>
                                <div className="h-1 bg-slate-700/50 rounded-full overflow-hidden">
                                  <div
                                    className="h-full rounded-full transition-all duration-500"
                                    style={{
                                      width: `${percentage}%`,
                                      backgroundColor: color,
                                      boxShadow: `0 0 8px ${color}80`,
                                    }}
                                  />
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </PopoutVisualization>
                    </div>
                  )}

                  {/* Economic Damage by Sector */}
                  {damageDoughnutData && !sectorSplitHidden && (
                    <div className="bg-slate-800/40 rounded-lg p-4 border border-slate-700/50">
                      <h4 className="text-xs font-medium text-slate-300">
                        Economic Damage by Sector
                      </h4>
                      <PopoutVisualization
                        title="Economic Damage by Sector"
                        subtitle="Sector share of total losses"
                      >
                        <div className="relative" style={{ height: '220px' }}>
                          <Doughnut
                            aria-label="Doughnut chart: economic damage by sector. The same figures are in the tables."
                            data={{
                              labels: damageDoughnutData.labels,
                              datasets: damageDoughnutData.datasets,
                            }}
                            options={{
                              responsive: true,
                              maintainAspectRatio: false,
                              plugins: {
                                legend: { display: false },
                                tooltip: {
                                  ...doughnutTooltipConfig,
                                  callbacks: {
                                    label: context => {
                                      const label = context.label || '';
                                      const value = context.parsed || 0;
                                      const total = damageDoughnutData.total;
                                      const percentage =
                                        total > 0 ? formatPercent((value / total) * 100) : '0.00';
                                      return `${label}: ${formatCurrency(value * 1e6, displayCurrency)} (${percentage}%)`;
                                    },
                                  },
                                },
                              },
                            }}
                          />
                          <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                            <span className="text-3xl font-bold text-white">
                              {formatCurrency(damageDoughnutData.total * 1e6, displayCurrency)}
                            </span>
                            <span className="text-xs text-slate-400 mt-1">Total Damage</span>
                          </div>
                        </div>
                        {/* Legend */}
                        <div className="mt-3 space-y-2">
                          {damageDoughnutData.labels.map((label: string, idx: number) => {
                            const value = damageDoughnutData.datasets[0].data[idx];
                            const percentage =
                              damageDoughnutData.total > 0
                                ? formatPercent((value / damageDoughnutData.total) * 100)
                                : '0.00';
                            const color = damageDoughnutData.datasets[0].backgroundColor[idx];
                            return (
                              <div key={idx} className="group">
                                <div className="flex items-center justify-between text-xs mb-1">
                                  <div className="flex items-center gap-2">
                                    <div
                                      className="w-3 h-3 rounded-sm shadow-md transition-transform group-hover:scale-110"
                                      style={{
                                        backgroundColor: color,
                                        boxShadow: `0 0 10px ${color}50`,
                                      }}
                                    />
                                    <span className="text-slate-200 font-medium">{label}</span>
                                  </div>
                                  <div className="flex items-baseline gap-1.5">
                                    <span className="text-slate-300 font-semibold">
                                      {formatCurrency(value * 1e6, displayCurrency)}
                                    </span>
                                    <span className="text-slate-400 text-xs">•</span>
                                    <span className="text-cyan-400 font-bold">{percentage}%</span>
                                  </div>
                                </div>
                                <div className="h-1 bg-slate-700/50 rounded-full overflow-hidden">
                                  <div
                                    className="h-full rounded-full transition-all duration-500"
                                    style={{
                                      width: `${percentage}%`,
                                      backgroundColor: color,
                                      boxShadow: `0 0 8px ${color}80`,
                                    }}
                                  />
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </PopoutVisualization>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Filtered Analysis Section */}
            {hasActiveFilters && (
              <div className="flex items-center gap-2 px-3 py-2 bg-blue-500/10 border border-blue-500/30 rounded-lg">
                <div className="flex items-center gap-1.5">
                  <div className="w-2 h-2 rounded-full bg-blue-400 animate-pulse" />
                  <span className="text-xs font-semibold text-blue-300">FILTERED VIEW</span>
                </div>
                <span className="text-xs text-blue-200/80 ml-auto">
                  {filters.selectedSectors.length > 0 &&
                    `${filters.selectedSectors.length} sector${filters.selectedSectors.length !== 1 ? 's' : ''}`}
                  {filters.selectedSectors.length > 0 &&
                    filters.selectedHazards.length > 0 &&
                    ' • '}
                  {filters.selectedHazards.length > 0 &&
                    `${filters.selectedHazards.length} hazard${filters.selectedHazards.length !== 1 ? 's' : ''}`}
                </span>
              </div>
            )}

            {/* Summary Details - Collapsible */}
            <div className="space-y-4">
              <div className="space-y-4">
                {/* Top Insights - Analytical Highlights */}
                {displayAggregatedData && displayAggregatedData.length > 0 && (
                  <div className="glass-panel rounded-xl p-3 border border-slate-700/50 bg-slate-800/50">
                    <div className="flex items-center gap-2 mb-3">
                      <Target className="w-4 h-4 text-amber-300" aria-hidden="true" />
                      <h3 className="text-xs font-semibold text-slate-300 uppercase tracking-wide">
                        {t('summary.keyInsights')}
                      </h3>
                      {hasActiveFilters && (
                        <span className="ml-auto px-2 py-0.5 bg-blue-500/20 text-blue-300 text-xs font-bold rounded-full">
                          FILTERED
                        </span>
                      )}
                    </div>

                    <div className="space-y-3 text-xs">
                      {(() => {
                        // Only areas with a known loss can be ranked, shared or averaged
                        const knownAreas = areasWithKnownLoss(displayAggregatedData);
                        const missingAreas = displayAggregatedData.length - knownAreas.length;
                        if (knownAreas.length === 0) {
                          return (
                            <p className="text-slate-300">
                              Loss figures are unavailable for this view. This is not a finding of
                              no damage.
                            </p>
                          );
                        }
                        if (knownAreas.every(d => d.totalEconomicDamage === 0)) {
                          return (
                            <p className="text-slate-300">
                              {missingAreas === 0
                                ? 'No damage recorded in this view'
                                : `No damage recorded in the areas with a loss figure; ${missingAreas} without one`}
                            </p>
                          );
                        }
                        const topDistrict = [...knownAreas].sort(
                          (a, b) => b.totalEconomicDamage - a.totalEconomicDamage
                        )[0];
                        const totalDamage = knownAreas.reduce(
                          (sum, d) => sum + d.totalEconomicDamage,
                          0
                        );
                        const topDistrictShare =
                          totalDamage > 0
                            ? (topDistrict.totalEconomicDamage / totalDamage) * 100
                            : 0;
                        const hasEconomicDamage = totalDamage > 0;
                        // How few areas hold most of the damage. An average hides that: one
                        // island with 87% of the loss sets it far above every other area.
                        const areasForMostDamage = areasHoldingShare(
                          knownAreas.map(d => d.totalEconomicDamage),
                          0.9
                        );

                        return (
                          <>
                            {missingAreas > 0 && (
                              <p className="text-amber-200">
                                {missingAreas} of {displayAggregatedData.length} areas have no loss
                                figure and are left out below.
                              </p>
                            )}
                            <div className="flex items-start gap-2 p-2 bg-slate-800/50 rounded-lg">
                              <div className="w-1.5 h-1.5 rounded-full bg-red-400 mt-1.5 flex-shrink-0" />
                              <div>
                                <span className="text-slate-300 font-medium">
                                  {topDistrict.name}
                                </span>
                                <span className="text-slate-400"> accounts for </span>
                                <span className="text-red-400 font-bold">
                                  {formatPercent(topDistrictShare)}%
                                </span>
                                <span className="text-slate-400">
                                  {' '}
                                  of total damage
                                  {hasEconomicDamage
                                    ? ', the largest share'
                                    : ' (no recorded economic loss in this view)'}
                                </span>
                              </div>
                            </div>

                            {/* With one area holding 90%, this only repeats the line above */}
                            {(!hasEconomicDamage || areasForMostDamage > 1) && (
                              <div className="flex items-start gap-2 p-2 bg-slate-800/50 rounded-lg">
                                <div className="w-1.5 h-1.5 rounded-full bg-cyan-400 mt-1.5 flex-shrink-0" />
                                <div>
                                  {hasEconomicDamage ? (
                                    <>
                                      <span className="text-cyan-400 font-bold">
                                        {areasForMostDamage} of {knownAreas.length}{' '}
                                        {knownAreas.length === 1
                                          ? areaLabelSingular.toLowerCase()
                                          : areaLabelPlural.toLowerCase()}
                                      </span>
                                      <span className="text-slate-400">
                                        {' '}
                                        {areasForMostDamage === 1 ? 'holds' : 'hold'} 90% of the
                                        damage
                                      </span>
                                    </>
                                  ) : (
                                    <span className="text-slate-400">
                                      No damage recorded in this view
                                    </span>
                                  )}
                                </div>
                              </div>
                            )}
                          </>
                        );
                      })()}
                    </div>
                  </div>
                )}

                {displayAggregatedData && displayAggregatedData.length > 0 && (
                  <div>
                    <div className="flex items-center gap-2 mb-3">
                      <h4 className="text-xs font-semibold text-slate-400 uppercase tracking-wide">
                        {t('summary.highlights')}
                      </h4>
                      {hasActiveFilters && (
                        <span className="px-2 py-0.5 bg-blue-500/20 text-blue-300 text-xs font-bold rounded-full">
                          FILTERED
                        </span>
                      )}
                    </div>
                    <TopInsightsCards
                      insights={createDistrictInsights(displayAggregatedData, undefined, {
                        singular: areaLabelSingular.toLowerCase(),
                        plural: areaLabelPlural.toLowerCase(),
                      })}
                      className="grid-cols-1 md:grid-cols-1 lg:grid-cols-1 xl:grid-cols-1"
                    />
                  </div>
                )}

                {/* National Overview Section */}
                {nationalSummary && nationalSummary.length > 0 && (
                  <>
                    <div className="flex items-center gap-2 px-3 py-2 bg-slate-700/30 border border-slate-600/50 rounded-lg mt-4">
                      <div className="flex items-center gap-1.5">
                        <div className="w-2 h-2 rounded-full bg-slate-400" />
                        <span className="text-xs font-semibold text-slate-300">
                          NATIONAL OVERVIEW
                        </span>
                      </div>
                      <span className="text-xs text-slate-400 ml-auto">
                        {hazardLossScope === 'all'
                          ? nationalSummary[0]?.Data_Gaps
                            ? 'All sectors • Some areas have no figure'
                            : 'All sectors'
                          : 'All sectors • Not split by hazard'}
                      </span>
                    </div>
                    <div className="grid grid-cols-1 gap-3">
                      {/* A card only for a figure the dataset has: "— of — total (—)" said nothing */}
                      {knownNumber(nationalSummary[0]?.Exposed_Households) !== null && (
                        <div className="glass-panel rounded-xl p-3 border border-slate-700/50">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">
                                Households Affected
                              </p>
                              <p className="text-2xl font-bold text-blue-400 mt-1 tabular-nums">
                                {formatSummaryNumber(
                                  knownNumber(nationalSummary[0]?.Exposed_Households)
                                )}
                              </p>
                              {knownNumber(nationalSummary[0]?.Total_Households) !== null && (
                                <p className="text-xs text-slate-400 mt-1">
                                  of{' '}
                                  {formatSummaryNumber(
                                    knownNumber(nationalSummary[0]?.Total_Households)
                                  )}{' '}
                                  total
                                  <span className="text-blue-400 font-semibold ml-1">
                                    (
                                    {formatSummaryPercent(
                                      nationalSummary[0]?.Exposed_Households,
                                      nationalSummary[0]?.Total_Households
                                    )}
                                    )
                                  </span>
                                </p>
                              )}
                            </div>
                            <div className="w-9 h-9 rounded-lg bg-blue-400/10 text-blue-400 flex items-center justify-center flex-shrink-0">
                              <Home className="w-4 h-4" />
                            </div>
                          </div>
                        </div>
                      )}

                      <div className="glass-panel rounded-xl p-3 border border-slate-700/50">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">
                              Roads Damaged
                            </p>
                            {roadsWithoutInventory(nationalSummary[0]) ? (
                              <>
                                <p className="text-2xl font-bold text-orange-400 mt-1 tabular-nums">
                                  —
                                </p>
                                <p className="text-xs text-slate-400 mt-1">
                                  Not assessed: this dataset has no road network, so a 0 here would
                                  not mean no damage
                                </p>
                              </>
                            ) : (
                              <>
                                <p className="text-2xl font-bold text-orange-400 mt-1 tabular-nums">
                                  {formatSummaryNumber(
                                    knownNumber(nationalSummary[0]?.Damaged_Road_km)
                                  )}{' '}
                                  km
                                </p>
                                {knownNumber(nationalSummary[0]?.Total_Road_km) !== null && (
                                  <p className="text-xs text-slate-400 mt-1">
                                    of{' '}
                                    {formatSummaryNumber(
                                      knownNumber(nationalSummary[0]?.Total_Road_km)
                                    )}{' '}
                                    km total
                                    <span className="text-orange-400 font-semibold ml-1">
                                      (
                                      {formatSummaryPercent(
                                        nationalSummary[0]?.Damaged_Road_km,
                                        nationalSummary[0]?.Total_Road_km
                                      )}
                                      )
                                    </span>
                                  </p>
                                )}
                              </>
                            )}
                          </div>
                          <div className="w-9 h-9 rounded-lg bg-orange-400/10 text-orange-400 flex items-center justify-center flex-shrink-0">
                            <Navigation className="w-4 h-4" />
                          </div>
                        </div>
                      </div>

                      {knownNumber(nationalSummary[0]?.Crop_Loss) !== null && (
                        <div className="glass-panel rounded-xl p-3 border border-slate-700/50">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">
                                Agricultural Damage
                              </p>
                              <p className="text-2xl font-bold text-green-400 mt-1 tabular-nums">
                                {nationalSummary[0]?.Crop_Loss == null
                                  ? '—'
                                  : formatSummaryCurrency(
                                      nationalSummary[0].Crop_Loss,
                                      displayCurrency
                                    )}
                              </p>
                              {knownNumber(nationalSummary[0]?.Total_Crop_Value) !== null && (
                                <p className="text-xs text-slate-400 mt-1">
                                  of{' '}
                                  {formatSummaryCurrency(
                                    knownNumber(nationalSummary[0]?.Total_Crop_Value),
                                    displayCurrency
                                  )}{' '}
                                  value
                                  <span className="text-green-400 font-semibold ml-1">
                                    (
                                    {formatSummaryPercent(
                                      nationalSummary[0]?.Crop_Loss,
                                      nationalSummary[0]?.Total_Crop_Value
                                    )}
                                    )
                                  </span>
                                </p>
                              )}
                            </div>
                            <div className="w-9 h-9 rounded-lg bg-green-400/10 text-green-400 flex items-center justify-center flex-shrink-0">
                              <Wheat className="w-4 h-4" />
                            </div>
                          </div>
                        </div>
                      )}

                      {knownNumber(nationalSummary[0]?.Max_Wind_Gusts) !== null && (
                        <div className="glass-panel rounded-xl p-3 border border-slate-700/50">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">
                                Peak Wind Gust
                              </p>
                              <p className="text-2xl font-bold text-cyan-400 mt-1 tabular-nums">
                                {formatSummaryNumber(
                                  knownNumber(nationalSummary[0]?.Max_Wind_Gusts)
                                )}{' '}
                                km/h
                              </p>
                              <p className="text-xs text-slate-400 mt-1">Maximum modelled gusts</p>
                            </div>
                            <div className="w-9 h-9 rounded-lg bg-cyan-400/10 text-cyan-400 flex items-center justify-center flex-shrink-0">
                              <Wind className="w-4 h-4" />
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  </>
                )}

                {/* Top 5 Impacted Districts */}
                {displayAggregatedData &&
                  areasWithKnownLoss(displayAggregatedData).length > 0 &&
                  (() => {
                    const knownAreas = areasWithKnownLoss(displayAggregatedData);
                    const nationalTotal = knownAreas.reduce(
                      (sum, d) => sum + d.totalEconomicDamage,
                      0
                    );
                    // Only areas with damage above zero: a ranked zero reads like a finding
                    const top5Districts = knownAreas
                      .filter(d => d.totalEconomicDamage > 0)
                      .sort((a, b) => b.totalEconomicDamage - a.totalEconomicDamage)
                      .slice(0, 5);
                    const top5Total = top5Districts.reduce(
                      (sum, d) => sum + d.totalEconomicDamage,
                      0
                    );
                    const top5Share =
                      nationalTotal > 0 ? formatPercent((top5Total / nationalTotal) * 100) : '0.00';
                    // No area with damage: the Key Insights card already says so
                    if (top5Districts.length === 0) return null;

                    return (
                      <div className="glass-panel rounded-xl p-3 border border-slate-700/50 animate-fadeSlide">
                        <div className="flex items-center gap-2 mb-3">
                          <Target className="w-4 h-4 text-amber-400" />
                          <h4 className="text-xs font-semibold text-slate-300 uppercase tracking-wide">
                            {areaLabelPlural} with Estimated Damage
                          </h4>
                          {hasActiveFilters && (
                            <span className="px-2 py-0.5 bg-blue-500/20 text-blue-300 text-xs font-bold rounded-full">
                              FILTERED
                            </span>
                          )}
                        </div>

                        {/* Table Header */}
                        <div className="flex items-center justify-between text-xs font-semibold text-slate-400 uppercase tracking-wider pb-2 border-b border-slate-700">
                          <span>#</span>
                          <span className="ml-2">{areaLabelSingular}</span>
                          <span className="ml-auto">Damage</span>
                        </div>

                        {/* Table Rows */}
                        <div className="space-y-2 mt-2">
                          {top5Districts.map((district, idx) => {
                            const shareOfTotal =
                              nationalTotal > 0
                                ? formatPercent(
                                    (district.totalEconomicDamage / nationalTotal) * 100
                                  )
                                : '0.00';

                            return (
                              <div
                                key={district.id}
                                className="p-2 rounded-lg hover:bg-slate-700/30 transition-colors"
                              >
                                <div className="flex items-center gap-2 min-w-0">
                                  <span className="font-bold text-amber-400 text-sm w-4 text-center">
                                    {idx + 1}
                                  </span>
                                  <span
                                    className="text-slate-200 font-semibold text-sm truncate"
                                    title={district.name}
                                  >
                                    {district.name}
                                  </span>
                                  <span className="ml-auto text-red-400 font-bold text-sm whitespace-nowrap">
                                    {formatCurrency(district.totalEconomicDamage, displayCurrency)}
                                  </span>
                                </div>
                                <div className="mt-1 flex items-center justify-between text-xs">
                                  <span className="text-blue-400">
                                    {/* People affected, not the area's population (a review read "Pop. 0" that way) */}
                                    {formatNumber(district.totalAffectedPopulation)} people affected
                                  </span>
                                  <span
                                    className={`font-bold ${
                                      parseFloat(shareOfTotal) > 15
                                        ? 'text-red-400'
                                        : parseFloat(shareOfTotal) > 10
                                          ? 'text-orange-400'
                                          : parseFloat(shareOfTotal) > 5
                                            ? 'text-yellow-400'
                                            : 'text-green-400'
                                    }`}
                                  >
                                    {shareOfTotal}% share
                                  </span>
                                </div>
                              </div>
                            );
                          })}
                        </div>

                        {/* Totals Row */}
                        <div className="mt-2 pt-2 border-t border-slate-600">
                          <div className="p-2 bg-slate-700/50 rounded-lg">
                            <div className="flex items-center justify-between text-xs">
                              <span className="text-slate-300 font-bold">
                                {top5Districts.length === 1
                                  ? 'Total'
                                  : `Top ${top5Districts.length} total`}
                              </span>
                              <span className="text-white font-bold">
                                {formatCurrency(top5Total, displayCurrency)}
                              </span>
                            </div>
                            <div className="mt-1 flex items-center justify-between text-xs text-slate-400">
                              <span>
                                Pop.{' '}
                                {formatNumber(
                                  top5Districts.reduce<number | null>(
                                    (sum, d) => addKnownPopulation(sum, d.totalAffectedPopulation),
                                    null
                                  )
                                )}
                              </span>
                              <span className="text-cyan-400 font-bold">{top5Share}%</span>
                            </div>
                          </div>
                        </div>

                        {/* Legend */}
                        <div className="mt-3 pt-3 border-t border-slate-700 text-xs text-slate-400">
                          <div className="flex flex-col gap-1">
                            <div>
                              <span className="font-semibold">% Share:</span> Portion of national
                              damage
                              {knownAreas.length < displayAggregatedData.length &&
                                ` in the ${knownAreas.length} areas with a loss figure (of ${displayAggregatedData.length})`}
                            </div>
                            {nationalTotal <= 0 && (
                              <div>
                                <span className="text-slate-400">
                                  No economic loss values available for the current filters.
                                </span>
                              </div>
                            )}
                            <div>
                              <span className="text-amber-400 font-semibold">
                                {top5Districts.length === 1
                                  ? 'Shown'
                                  : `Top ${top5Districts.length}`}{' '}
                                = {top5Share}% of estimated damage
                              </span>
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })()}
              </div>
            </div>
          </div>
        </div>

        {/* Exposure Tab - Always mounted, visibility controlled by CSS */}
        <div className={activeTab === 'exposure' ? 'space-y-4' : 'hidden'}>
          {/* Data Scope Indicator */}
          <div className="flex items-center justify-between px-3 py-2 bg-gradient-to-r from-slate-800/50 to-slate-700/30 border border-slate-600/50 rounded-lg">
            <div className="flex items-center gap-2">
              <div
                className={`w-2 h-2 rounded-full ${hasActiveFilters ? 'bg-blue-400 animate-pulse' : 'bg-slate-400'}`}
              />
              <span className="text-xs font-semibold text-slate-200">
                {hasActiveFilters ? t('summary.filteredData') : t('summary.allData')}
              </span>
            </div>
            {hasActiveFilters && (
              <span className="text-xs text-blue-300 font-medium">
                {filteredEvents.length} of {events.length} {areaLabelPlural.toLowerCase()}
              </span>
            )}
          </div>

          {/* Regional Comparison Chart */}
          {regionalComparisonData && (
            <div>
              <h4 className="text-xs font-semibold text-slate-400 uppercase tracking-wide mb-3">
                Regions with Highest Estimated Damage
              </h4>
              <div className="text-xs text-slate-400 mb-2">
                Economic loss by administrative region
              </div>
              <PopoutVisualization
                title="Regions with Highest Estimated Damage"
                subtitle="Economic loss by administrative region"
              >
                <div className="h-48">
                  <Bar
                    aria-label="Bar chart: economic loss by administrative region. The same figures are in the tables."
                    data={regionalComparisonData}
                    options={{
                      responsive: true,
                      maintainAspectRatio: false,
                      plugins: {
                        legend: {
                          display: false,
                        },
                      },
                      scales: {
                        y: {
                          beginAtZero: true,
                          grid: { color: UI_COLORS.borderSubtle },
                          ticks: {
                            font: { size: 9 },
                            callback: function (value) {
                              return moneyPrefix(displayCurrency) + value + 'M';
                            },
                          },
                          title: {
                            display: true,
                            text: `Economic Damage (${displayCurrency.code})`,
                            font: { size: 10 },
                            color: UI_COLORS.textTertiary,
                          },
                        },
                        x: {
                          grid: { display: false },
                          ticks: { font: { size: 9 } },
                        },
                      },
                    }}
                  />
                </div>
              </PopoutVisualization>
            </div>
          )}

          {/* Asset Type Breakdown Chart */}
          {assetTypeChartData && (
            <div>
              <h4 className="text-xs font-semibold text-slate-400 uppercase tracking-wide mb-3">
                Exposed Assets by Type
              </h4>
              <div className="text-xs text-slate-400 mb-3">
                Showing {assetExposureData.stats.total} individual assets
              </div>
              <PopoutVisualization
                title="Exposed Assets by Type"
                subtitle={`Showing ${assetExposureData.stats.total} individual assets`}
              >
                <div className="h-40">
                  <Bar
                    aria-label="Bar chart: exposed assets by type. The same figures are in the tables."
                    data={assetTypeChartData}
                    options={{
                      responsive: true,
                      maintainAspectRatio: false,
                      indexAxis: 'y',
                      plugins: {
                        legend: {
                          display: false,
                        },
                      },
                      scales: {
                        x: {
                          beginAtZero: true,
                          grid: {
                            color: UI_COLORS.borderSubtle,
                          },
                          ticks: {
                            font: { size: 9 },
                          },
                        },
                        y: {
                          grid: {
                            display: false,
                          },
                          ticks: {
                            font: { size: 9 },
                          },
                        },
                      },
                    }}
                  />
                </div>
              </PopoutVisualization>
            </div>
          )}

          {/* Wind Exposure Distribution */}
          {assetExposureData && (
            <div className="glass-panel rounded-xl p-3 border border-slate-700/50">
              <h4 className="text-xs font-semibold text-slate-400 uppercase tracking-wide mb-3">
                Wind Exposure Levels
              </h4>
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-400">Extreme (&gt;200 km/h)</span>
                  <span className="text-red-400 font-semibold">
                    {assetExposureData.stats.windExposure.extreme}
                  </span>
                </div>
                <div className="w-full h-1.5 bg-slate-700 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-red-600"
                    style={{
                      width: `${(assetExposureData.stats.windExposure.extreme / assetExposureData.stats.total) * 100}%`,
                    }}
                  />
                </div>

                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-400">High (150-200)</span>
                  <span className="text-orange-400 font-semibold">
                    {assetExposureData.stats.windExposure.high}
                  </span>
                </div>
                <div className="w-full h-1.5 bg-slate-700 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-orange-600"
                    style={{
                      width: `${(assetExposureData.stats.windExposure.high / assetExposureData.stats.total) * 100}%`,
                    }}
                  />
                </div>

                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-400">Moderate (100-150)</span>
                  <span className="text-yellow-400 font-semibold">
                    {assetExposureData.stats.windExposure.moderate}
                  </span>
                </div>
                <div className="w-full h-1.5 bg-slate-700 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-yellow-600"
                    style={{
                      width: `${(assetExposureData.stats.windExposure.moderate / assetExposureData.stats.total) * 100}%`,
                    }}
                  />
                </div>

                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-400">Low (&lt;100 km/h)</span>
                  <span className="text-green-400 font-semibold">
                    {assetExposureData.stats.windExposure.low}
                  </span>
                </div>
                <div className="w-full h-1.5 bg-slate-700 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-green-600"
                    style={{
                      width: `${(assetExposureData.stats.windExposure.low / assetExposureData.stats.total) * 100}%`,
                    }}
                  />
                </div>
              </div>
            </div>
          )}

          {/* Wind Intensity Distribution Chart */}
          {windIntensityData && (
            <div>
              <h4 className="text-xs font-semibold text-slate-400 uppercase tracking-wide mb-3">
                Wind Intensity Distribution
              </h4>
              <div className="text-xs text-slate-400 mb-2">Population by wind speed</div>
              <PopoutVisualization
                title="Wind Intensity Distribution"
                subtitle="Population by wind speed"
              >
                <div className="h-56">
                  <Bar
                    aria-label="Bar chart: population by wind speed. The same figures are in the tables."
                    data={windIntensityData}
                    options={{
                      responsive: true,
                      maintainAspectRatio: false,
                      plugins: {
                        legend: {
                          position: 'bottom' as const,
                          labels: {
                            usePointStyle: true,
                            padding: 10,
                            font: { size: 9 },
                          },
                        },
                      },
                      scales: {
                        y: {
                          beginAtZero: true,
                          grid: {
                            color: UI_COLORS.borderSubtle,
                          },
                          ticks: {
                            font: { size: 9 },
                          },
                        },
                        x: {
                          grid: {
                            display: false,
                          },
                          ticks: {
                            font: { size: 9 },
                          },
                        },
                      },
                    }}
                  />
                </div>
              </PopoutVisualization>
            </div>
          )}
        </div>

        {/* Damage Tab - Always mounted, visibility controlled by CSS */}
        <div className={activeTab === 'damage' ? 'space-y-4' : 'hidden'}>
          {/* Data Scope Indicator */}
          <div className="flex items-center justify-between px-3 py-2 bg-gradient-to-r from-slate-800/50 to-slate-700/30 border border-slate-600/50 rounded-lg">
            <div className="flex items-center gap-2">
              <div
                className={`w-2 h-2 rounded-full ${hasActiveFilters ? 'bg-blue-400 animate-pulse' : 'bg-slate-400'}`}
              />
              <span className="text-xs font-semibold text-slate-200">
                {hasActiveFilters ? t('summary.filteredData') : t('summary.allData')}
              </span>
            </div>
            {hasActiveFilters && (
              <span className="text-xs text-blue-300 font-medium">
                {filteredEvents.length} of {events.length} {areaLabelPlural.toLowerCase()}
              </span>
            )}
          </div>
          {(filters.selectedHazards.length > 0 ||
            filters.dateRange.start ||
            filters.dateRange.end) && (
            <div className="text-xs text-slate-400">
              Pre-aggregated CSV damage metrics may remain broader than the active hazard/date
              filters when the source data has no matching event-level breakdown.
            </div>
          )}

          {/* Sector Analysis */}
          {realSectorChartData && (
            <div>
              <h4 className="text-xs font-semibold text-slate-400 uppercase tracking-wide mb-3">
                Impact by Sector
              </h4>
              <PopoutVisualization title="Impact by Sector" subtitle="Sector damage comparison">
                <div className="h-40 mb-4">
                  <Bar
                    aria-label="Bar chart: damage by sector. The same figures are in the tables."
                    data={realSectorChartData}
                    options={chartOptions}
                  />
                </div>
              </PopoutVisualization>
            </div>
          )}

          {/* Building Damage Distribution by Loss Range */}
          {filteredImpactBySector &&
            filteredImpactBySector.length > 0 &&
            // The 2026 PDIE outputs have no loss-range columns: drawing them gave an empty 0-1 chart
            // beside thousands of damaged buildings, so the chart shows only when the source has them
            filteredImpactBySector.some((sector: any) =>
              Object.keys(sector ?? {}).some(key => key.startsWith('By_Loss.'))
            ) &&
            (() => {
              const totalData = filteredImpactBySector.reduce(
                (acc: any, sector: any) => {
                  acc.range_1_100 += Number(sector['By_Loss.range_1_100.Number']) || 0;
                  acc.range_100_1000 += Number(sector['By_Loss.range_100_1000.Number']) || 0;
                  acc.range_1000_10000 += Number(sector['By_Loss.range_1000_10000.Number']) || 0;
                  acc.range_10000_100000 +=
                    Number(sector['By_Loss.range_10000_100000.Number']) || 0;
                  acc.range_100000_plus += Number(sector['By_Loss.range_100000_+.Number']) || 0;
                  return acc;
                },
                {
                  range_1_100: 0,
                  range_100_1000: 0,
                  range_1000_10000: 0,
                  range_10000_100000: 0,
                  range_100000_plus: 0,
                }
              );

              const lossRangeData = {
                labels: [
                  `${formatCurrency(1, displayCurrency)}-${formatCurrency(100, displayCurrency)}`,
                  `${formatCurrency(100, displayCurrency)}-${formatCurrency(1000, displayCurrency)}`,
                  `${formatCurrency(1000, displayCurrency)}-${formatCurrency(10000, displayCurrency)}`,
                  `${formatCurrency(10000, displayCurrency)}-${formatCurrency(100000, displayCurrency)}`,
                  `${formatCurrency(100000, displayCurrency)}+`,
                ],
                datasets: [
                  {
                    label: 'Buildings',
                    data: [
                      totalData.range_1_100,
                      totalData.range_100_1000,
                      totalData.range_1000_10000,
                      totalData.range_10000_100000,
                      totalData.range_100000_plus,
                    ],
                    backgroundColor: [
                      SECTOR_COLORS.agriculture, // Green for low damage
                      SECTOR_COLORS.commercial, // Blue for moderate
                      SECTOR_COLORS.education, // Amber for medium
                      SECTOR_COLORS.infrastructure, // Orange for high
                      SECTOR_COLORS.residential, // Red for critical
                    ],
                    borderRadius: 4,
                  },
                ],
              };

              return (
                <div>
                  <h4 className="text-xs font-semibold text-slate-400 uppercase tracking-wide mb-3">
                    Building Damage Distribution
                  </h4>
                  <PopoutVisualization
                    title="Building Damage Distribution"
                    subtitle="Buildings grouped by loss range"
                  >
                    <div className="h-40 mb-4">
                      <Bar
                        aria-label="Bar chart: buildings grouped by loss range. The same figures are in the tables."
                        data={lossRangeData}
                        options={{
                          ...chartOptions,
                          scales: {
                            ...chartOptions.scales,
                            y: {
                              ...chartOptions.scales.y,
                              title: {
                                display: true,
                                text: 'Number of Buildings',
                                font: { size: 10 },
                                color: 'rgba(255,255,255,0.6)',
                              },
                            },
                          },
                        }}
                      />
                    </div>
                  </PopoutVisualization>
                </div>
              );
            })()}

          {/* Building Exposure Status */}
          {filteredImpactBySector &&
            filteredImpactBySector.length > 0 &&
            (() => {
              // Unknown figures are left out, never read as 0 (TD-021). Without a building inventory the
              // shares cannot be worked out: they read "—", not 0%, and the total is "—", not 0.
              const inventory = knownTotal(
                filteredImpactBySector.map((s: any) => s.Total_Number_Buildings)
              );
              const totalBuildings = inventory !== null && inventory > 0 ? inventory : null;
              const exposedBuildings =
                knownTotal(filteredImpactBySector.map((s: any) => s.Number_Exposed_Buildings)) ?? 0;
              const damagedBuildings =
                knownTotal(filteredImpactBySector.map((s: any) => s.Number_Damaged_Buildings)) ?? 0;
              const shareOfBuildings = (part: number) =>
                totalBuildings === null ? '—' : `${formatPercent((part / totalBuildings) * 100)}%`;
              const unaffectedBuildings =
                totalBuildings === null ? null : Math.max(0, totalBuildings - exposedBuildings);

              const exposureData = {
                labels:
                  unaffectedBuildings === null
                    ? ['Damaged', 'Exposed (Undamaged)']
                    : ['Damaged', 'Exposed (Undamaged)', 'Unaffected'],
                datasets: [
                  {
                    label: 'Buildings',
                    data: [
                      damagedBuildings,
                      Math.max(0, exposedBuildings - damagedBuildings),
                      ...(unaffectedBuildings === null ? [] : [unaffectedBuildings]),
                    ],
                    backgroundColor: [
                      SECTOR_COLORS.residential, // Red for damaged
                      SECTOR_COLORS.infrastructure, // Orange for exposed
                      SECTOR_COLORS.agriculture, // Green for unaffected
                    ],
                    borderRadius: 4,
                  },
                ],
              };

              return (
                <div>
                  <h4 className="text-xs font-semibold text-slate-400 uppercase tracking-wide mb-3">
                    Building Exposure Status
                  </h4>
                  <div className="grid grid-cols-1 gap-2 mb-3">
                    <div className="bg-slate-800/50 rounded-lg p-3 border border-slate-700/50">
                      <div className="text-xs text-slate-400 mb-1">Damaged</div>
                      <div className="text-lg font-bold text-red-400">
                        {formatNumber(damagedBuildings)}
                      </div>
                      <div className="text-xs text-slate-400">
                        {shareOfBuildings(damagedBuildings)}
                      </div>
                    </div>
                    <div className="bg-slate-800/50 rounded-lg p-3 border border-slate-700/50">
                      <div className="text-xs text-slate-400 mb-1">Exposed</div>
                      <div className="text-lg font-bold text-amber-400">
                        {formatNumber(exposedBuildings)}
                      </div>
                      <div className="text-xs text-slate-400">
                        {shareOfBuildings(exposedBuildings)}
                      </div>
                    </div>
                    <div className="bg-slate-800/50 rounded-lg p-3 border border-slate-700/50">
                      <div className="text-xs text-slate-400 mb-1">Total inventory</div>
                      <div className="text-lg font-bold text-slate-300">
                        {totalBuildings === null ? '—' : formatNumber(totalBuildings)}
                      </div>
                      <div className="text-xs text-slate-400">
                        {totalBuildings === null ? 'not in the data' : '100%'}
                      </div>
                    </div>
                  </div>
                  {totalBuildings === null && (
                    <p className="text-xs text-slate-400 mb-3">
                      Shares of the building stock need the total inventory, which this data does
                      not include.
                    </p>
                  )}
                  <PopoutVisualization
                    title="Building Exposure Status"
                    subtitle="Damaged, exposed, and unaffected buildings"
                  >
                    <div className="h-40">
                      <Bar
                        aria-label="Bar chart: damaged, exposed and unaffected buildings. The same figures are in the tables."
                        data={exposureData}
                        options={chartOptions}
                      />
                    </div>
                  </PopoutVisualization>
                </div>
              );
            })()}

          {/* Asset Value at Risk */}
          {filteredImpactBySector &&
            filteredImpactBySector.length > 0 &&
            (() => {
              // Unknown figures are left out, never read as 0 (TD-021). A share of a zero or unknown
              // total is undefined: it reads "—", not 0%.
              const knownValue = knownTotal(filteredImpactBySector.map((s: any) => s.Total_Value));
              const totalValue = knownValue !== null && knownValue > 0 ? knownValue : null;
              const exposedValue = knownTotal(
                filteredImpactBySector.map((s: any) => s.Total_Exposed_Value)
              );
              const totalLoss = knownTotal(filteredImpactBySector.map((s: any) => s.Total_Loss));
              const shareText = (part: number | null, whole: number | null) =>
                part === null || whole === null || whole <= 0
                  ? '—'
                  : `${formatPercent((part / whole) * 100)}%`;
              const barWidth = (part: number | null, whole: number | null) =>
                part === null || whole === null || whole <= 0
                  ? '0%'
                  : `${Math.min(100, (part / whole) * 100)}%`;

              return (
                <div>
                  <h4 className="text-xs font-semibold text-slate-400 uppercase tracking-wide mb-3">
                    Asset Value Analysis
                  </h4>
                  {totalValue === null && (
                    <p className="text-xs text-slate-400 mb-3">
                      The total value of all assets is not in this data, so shares of it cannot be
                      worked out.
                    </p>
                  )}
                  <div className="space-y-3">
                    <div className="bg-slate-800/50 rounded-lg p-3 border border-slate-700/50">
                      <div className="flex items-center justify-between mb-2">
                        <span className="text-xs text-slate-400">Total Asset Value</span>
                        <span className="text-sm font-bold text-slate-200">
                          {formatCurrency(totalValue, displayCurrency)}
                        </span>
                      </div>
                      <div className="w-full bg-slate-700 rounded-full h-2">
                        <div
                          className="bg-slate-400 h-2 rounded-full"
                          style={{ width: '100%' }}
                        ></div>
                      </div>
                    </div>

                    <div className="bg-slate-800/50 rounded-lg p-3 border border-amber-500/30">
                      <div className="flex items-center justify-between mb-2">
                        <span className="text-xs text-amber-400">Exposed Value</span>
                        <span className="text-sm font-bold text-amber-300">
                          {formatCurrency(exposedValue, displayCurrency)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-xs text-slate-400 mb-2">
                        <span>{shareText(exposedValue, totalValue)} of total</span>
                      </div>
                      <div className="w-full bg-slate-700 rounded-full h-2">
                        <div
                          className="bg-amber-500 h-2 rounded-full transition-all"
                          style={{ width: barWidth(exposedValue, totalValue) }}
                        ></div>
                      </div>
                    </div>

                    <div className="bg-slate-800/50 rounded-lg p-3 border border-red-500/30">
                      <div className="flex items-center justify-between mb-2">
                        <span className="text-xs text-red-400">Total Loss</span>
                        <span className="text-sm font-bold text-red-300">
                          {formatCurrency(totalLoss, displayCurrency)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-xs text-slate-400 mb-2">
                        <span>{shareText(totalLoss, totalValue)} of total</span>
                        <span>{shareText(totalLoss, exposedValue)} of exposed</span>
                      </div>
                      <div className="w-full bg-slate-700 rounded-full h-2">
                        <div
                          className="bg-red-500 h-2 rounded-full transition-all"
                          style={{ width: barWidth(totalLoss, totalValue) }}
                        ></div>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })()}
        </div>

        {/* Analytics Tab - Always mounted, visibility controlled by CSS */}
        <div className={activeTab === 'analytics' ? 'space-y-4' : 'hidden'}>
          {/* Data Scope Indicator */}
          <div className="flex items-center justify-between px-3 py-2 bg-gradient-to-r from-slate-800/50 to-slate-700/30 border border-slate-600/50 rounded-lg">
            <div className="flex items-center gap-2">
              <div
                className={`w-2 h-2 rounded-full ${hasActiveFilters ? 'bg-blue-400 animate-pulse' : 'bg-slate-400'}`}
              />
              <span className="text-xs font-semibold text-slate-200">
                {hasActiveFilters ? t('summary.filteredData') : t('summary.allData')}
              </span>
            </div>
            {hasActiveFilters && (
              <span className="text-xs text-blue-300 font-medium">
                {filteredEvents.length} of {events.length} {areaLabelPlural.toLowerCase()}
              </span>
            )}
          </div>

          {displayAggregatedData && displayAggregatedData.length > 0 && (
            <div className="glass-panel rounded-xl p-3 border border-slate-700/50">
              <div className="flex items-center justify-between mb-3">
                <h4 className="text-xs font-semibold text-slate-400 uppercase tracking-wide">
                  Top {areaLabelPlural} by {districtMetric === 'loss' ? 'Loss' : 'Population'}
                </h4>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setDistrictMetric('loss')}
                    className={`px-2.5 py-1 text-xs rounded border transition-colors ${
                      districtMetric === 'loss'
                        ? 'bg-red-500/20 text-red-300 border-red-500/50'
                        : 'bg-slate-800/50 text-slate-400 border-slate-700 hover:border-slate-600'
                    }`}
                  >
                    Loss
                  </button>
                  <button
                    type="button"
                    onClick={() => setDistrictMetric('population')}
                    className={`px-2.5 py-1 text-xs rounded border transition-colors ${
                      districtMetric === 'population'
                        ? 'bg-blue-500/20 text-blue-300 border-blue-500/50'
                        : 'bg-slate-800/50 text-slate-400 border-slate-700 hover:border-slate-600'
                    }`}
                  >
                    Population
                  </button>
                </div>
              </div>
              <PopoutVisualization
                title={`Top ${areaLabelPlural} Ranking`}
                subtitle={`Top ${areaLabelPlural.toLowerCase()} by ${districtMetric === 'loss' ? 'economic loss' : 'affected population'}`}
              >
                <RankedDistrictsChart
                  data={displayAggregatedData}
                  metric={districtMetric}
                  topN={8}
                  areaLabelPlural={areaLabelPlural.toLowerCase()}
                />
              </PopoutVisualization>
            </div>
          )}

          <div className="glass-panel rounded-xl p-3 border border-slate-700/50">
            <h4 className="text-xs font-semibold text-slate-400 uppercase tracking-wide mb-3">
              Sector and Regional Structure
            </h4>
            {derivedRegionalSummary.length > 0 || filteredRegionalSummaryBySector.length > 0 ? (
              <PopoutVisualization
                title="Sector and Regional Structure"
                subtitle="Heatmap and bar analysis for regional economic distribution"
              >
                <AdvancedCharts
                  regionalSummary={derivedRegionalSummary}
                  regionalSummaryBySector={filteredRegionalSummaryBySector}
                />
              </PopoutVisualization>
            ) : (
              <p className="text-xs text-slate-400 text-center py-6 italic">
                No regional sector data available
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
