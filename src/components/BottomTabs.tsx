'use client';

import { districtImpactRows } from '@/utils/districtImpactRows';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import ScenarioBreakdownTable, { ScenarioBaselineNotice } from './ScenarioBreakdownTable';
import SectorClassificationNote from './SectorClassificationNote';
import dynamic from 'next/dynamic';
import {
  Event,
  Hazard,
  Sector,
  ExposureData,
  EconomicDamageData,
  FilterState,
  District,
  Province,
} from '@/types';
import { CountryCode } from '@/types/thredds';
import type { HazardScenarioSelection } from '@/data/realThreddsLayers';
import type { HazardScenarioBreakdown } from '@/utils/realDataLoader';
import {
  HAZARD_LOSS_SCOPE_LABEL,
  MULTI_HAZARD_ID,
  type HazardLossScope,
} from '@/utils/hazardLossScope';
import {
  COUNTRY_CONFIGS,
  getAggregationLabel as getCountryAggregationLabel,
} from '@/data/countryConfigs';
import { formatCurrency, formatNumber } from '@/utils/formatters';
import { aggregateSectorRows, knownTotal, regionalDamageFigures } from '@/utils/lossFigures';
import { formatLoss, isKnown, lossReason } from '@/utils/lossValue';
import { addKnownPopulation } from '@/utils/filterUtils';
import { areaMatchesSelection } from '@/utils/adminNormalization';
import { getFilteredData } from '../stores/filteredDataStore';
import { aggregateEventsByLevel, filterEconomicDamageData } from '@/utils/filterUtils';
import {
  AlertCircle,
  AlertTriangle,
  Building2,
  Download,
  Info,
  MapPin,
  Construction,
} from 'lucide-react';

const EnhancedRegionalTable = dynamic(() => import('./EnhancedRegionalTable'), {
  loading: () => <div className="text-xs text-slate-400">Loading regional table...</div>,
});

const ComparativeAnalytics = dynamic(() => import('./ComparativeAnalytics'), {
  loading: () => <div className="text-xs text-slate-400">Loading analytics...</div>,
});

const BuildingsTable = dynamic(() => import('./BuildingsTable'), {
  loading: () => <div className="text-xs text-slate-400">Loading buildings...</div>,
});

const RoadsTable = dynamic(() => import('./RoadsTable'), {
  loading: () => <div className="text-xs text-slate-400">Loading roads...</div>,
});

interface BottomTabsProps {
  events: Event[];
  hazards: Hazard[];
  sectors: Sector[];
  exposureData: ExposureData[];
  economicDamageData: EconomicDamageData[]; // Combined for backward compatibility
  sectorEconomicData?: any[]; // Sector-level economic data
  assetEconomicData?: any[]; // Asset-level economic data
  impactByAssetType?: any[];
  impactBySector?: any[];
  regionalSummary?: any[];
  regionalSummaryBySector?: any[]; // Regional breakdown by sector - filterable
  filters: FilterState;
  districts: District[];
  provinces: Province[];
  selectedRegion?: string | null;
  damagedBuildings?: GeoJSON.FeatureCollection | null;
  damagedRoads?: GeoJSON.FeatureCollection | null;
  onZoomToAsset?: (coordinates: [number, number], zoom?: number) => void;
  onRequestDamageData?: (type: 'buildings' | 'roads') => void;
  countryCode: CountryCode;
  /** Hazard scenario shown on the map, if the country has a scenario catalog */
  hazardScenario?: HazardScenarioSelection | null;
  /** That scenario's national risk_scenario row */
  scenarioRiskSummary?: Record<string, unknown> | null;
  /** That scenario's loss by sector and asset type */
  scenarioBreakdown?: HazardScenarioBreakdown | null;
  /** Which hazard's share the risk figures show (from the Hazards filter) */
  hazardLossScope?: HazardLossScope;
  /** False when some risk data has no per-hazard columns */
  hazardLossScopeComplete?: boolean;
  /** 'planning' shows only the selected scenario's breakdowns, never event data */
  viewMode?: 'event' | 'planning';
  /** The run's regional-impacts features (district / area-council level) */
  regionalImpacts?: GeoJSON.FeatureCollection | null;
}

const percentText = (value: number) =>
  `${value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 6 })}%`;

type TabType =
  | 'exposure'
  | 'economic-sector'
  | 'economic-asset'
  | 'events'
  | 'details'
  | 'damage'
  | 'analytics'
  | 'buildings'
  | 'roads';

export default function BottomTabs({
  events,
  hazards,
  sectors,
  exposureData,
  economicDamageData,
  sectorEconomicData = [],
  assetEconomicData = [],
  impactByAssetType = [],
  impactBySector = [],
  regionalSummary = [],
  regionalSummaryBySector = [],
  filters,
  districts,
  provinces,
  selectedRegion = null,
  damagedBuildings = null,
  damagedRoads = null,
  onZoomToAsset,
  onRequestDamageData,
  countryCode,
  hazardScenario = null,
  scenarioRiskSummary = null,
  scenarioBreakdown = null,
  hazardLossScope = 'all',
  hazardLossScopeComplete = true,
  viewMode = 'event',
  regionalImpacts = null,
}: BottomTabsProps) {
  const [activeTab, setActiveTab] = useState<TabType>('events');
  const isPlanning = viewMode === 'planning';
  // Planning mode only has the scenario's sector / asset breakdowns
  useEffect(() => {
    if (isPlanning && activeTab !== 'economic-sector' && activeTab !== 'economic-asset') {
      setActiveTab('economic-sector');
    }
  }, [isPlanning, activeTab]);
  const geographyUi = COUNTRY_CONFIGS[countryCode].ui;

  // Only where the country distinguishes a finer "district" level from its
  // broader one (Vanuatu: area-council districts vs provinces). Elsewhere the
  // summary CSV already is the district level, and finer features would
  // contradict the totals shown in the summary.
  const hasFinerDistrictLevel = geographyUi.focusAreaSingular !== geographyUi.broaderAreaSingular;
  const districtRows = useMemo(
    () => (hasFinerDistrictLevel ? districtImpactRows(regionalImpacts) : []),
    [hasFinerDistrictLevel, regionalImpacts]
  );

  const regionMatchesSelection = (row: any, selection: string | null) =>
    areaMatchesSelection(row, selection);

  useEffect(() => {
    if (activeTab === 'roads' && !damagedRoads) {
      onRequestDamageData?.('roads');
    }
    if (activeTab === 'buildings' && !damagedBuildings) {
      onRequestDamageData?.('buildings');
    }
  }, [activeTab, damagedRoads, damagedBuildings, onRequestDamageData]);

  // Export to CSV helper function
  const exportToCSV = (data: any[], filename: string, headers: string[]) => {
    const csvContent = [
      headers.join(','),
      ...data.map(row =>
        headers
          .map(h => {
            const value = row[h] ?? '';
            return typeof value === 'string' && value.includes(',') ? `"${value}"` : value;
          })
          .join(',')
      ),
    ].join('\n');

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `${filename}_${new Date().toISOString().split('T')[0]}.csv`;
    link.click();
  };

  // Helper functions (defined before useMemo hooks that use them)
  const getHazardName = (hazardId: string) =>
    hazardId === MULTI_HAZARD_ID
      ? 'All hazards'
      : hazards.find(h => h.id === hazardId)?.name || hazardId;

  const getSectorName = (sectorId: string) =>
    sectors.find(s => s.id === sectorId)?.name || sectorId;

  const getHazardColor = (hazardId: string) =>
    hazards.find(h => h.id === hazardId)?.color || '#64748b';

  const selectedSectorNames = useMemo(
    () =>
      filters.selectedSectors
        .map(id => sectors.find(sector => sector.id === id)?.name)
        .filter((name): name is string => !!name),
    [filters.selectedSectors, sectors]
  );

  const getAggregationLabel = () => {
    if (filters.aggregationLevel === 'district') {
      return districtRows.length > 0
        ? geographyUi.focusAreaSingular
        : geographyUi.broaderAreaSingular;
    }
    return getCountryAggregationLabel(countryCode, filters.aggregationLevel);
  };

  const {
    filteredEvents,
    filteredExposureData,
    filteredSectorEconomicData,
    filteredAssetEconomicData,
  } = useMemo(() => {
    const result = getFilteredData({
      events,
      exposureData,
      economicDamageData,
      filters,
      districts,
      provinces,
    });

    // Filter sector and asset economic data using the same logic
    const filteredSector = filterEconomicDamageData(
      sectorEconomicData as EconomicDamageData[],
      filters
    ) as typeof sectorEconomicData;
    const filteredAsset = filterEconomicDamageData(
      assetEconomicData as EconomicDamageData[],
      filters
    ) as typeof assetEconomicData;

    return {
      ...result,
      filteredSectorEconomicData: filteredSector,
      filteredAssetEconomicData: filteredAsset,
    };
  }, [
    events,
    exposureData,
    economicDamageData,
    sectorEconomicData,
    assetEconomicData,
    filters,
    districts,
    provinces,
  ]);

  // Whether any meaningful filter that changes the data breakdown is active.
  // When hazard or sector filters are active, ignore raw CSV totals and use
  // filtered event data so the table reflects the current filter selection.
  // A hazard selection doesn't count: the risk rows arrive already scoped to
  // that hazard's share (hazardLossScope), so the CSV tables stay usable.
  const hasActiveDataFilters = filters.selectedSectors.length > 0;
  const hasEventOrDateFilters =
    filters.selectedEvents.length > 0 || !!filters.dateRange.start || !!filters.dateRange.end;
  const hasHazardEventOrDateFilters = hasEventOrDateFilters;

  // Impact data based on current aggregation level (respects filters)
  const impactData = useMemo(() => {
    // Use CSV data for the unfiltered province/national view -it has the best accuracy.
    // When hazard/sector filters are active we fall back to event-based aggregation
    // so the numbers reflect what the user filtered.
    const canUseCSV =
      !hasActiveDataFilters &&
      !hasEventOrDateFilters &&
      regionalSummary &&
      regionalSummary.length > 0;

    if (canUseCSV) {
      // CSV contains province-level data (Malampa, Penama, Sanma, Shefa, Tafea, Torba)
      const isDistrictSelected =
        selectedRegion &&
        !regionalSummary.some((row: any) => regionMatchesSelection(row, selectedRegion));

      // Only filter if selectedRegion matches a province name
      const filteredData =
        selectedRegion && !isDistrictSelected
          ? regionalSummary.filter((row: any) => regionMatchesSelection(row, selectedRegion))
          : regionalSummary;

      const provinceRows = filteredData
        .filter((row: any) => {
          const regionName = typeof row.Region === 'string' ? row.Region.trim() : row.Region;
          return !!regionName;
        })
        .map((row: any) => ({
          id: row.Region_ID || row.Region,
          name: typeof row.Region === 'string' ? row.Region.trim() : row.Region,
          totalEvents: 1, // Each region is one entry
          totalAffectedPopulation: Number(row.Population_Exposed_To_Any_Hazard) || 0,
          totalEconomicDamage: Number(row.Total_Loss) || 0,
        }));

      if (filters.aggregationLevel === 'national') {
        // Aggregate all provinces into one national row
        return [
          {
            id: 'national',
            name: geographyUi.nationalLabel,
            totalEvents: 1,
            totalAffectedPopulation: provinceRows.reduce(
              (sum, r) => sum + r.totalAffectedPopulation,
              0
            ),
            totalEconomicDamage: provinceRows.reduce((sum, r) => sum + r.totalEconomicDamage, 0),
          },
        ];
      }
      // District: the regional-impacts features carry the finer level the map is
      // shaded from, so list those rather than only the provinces.
      if (filters.aggregationLevel === 'district' && districtRows.length > 0) {
        const wanted = selectedRegion?.trim().toLowerCase();
        const selected = wanted
          ? districtRows.filter(
              row => row.id.toLowerCase() === wanted || row.name.toLowerCase() === wanted
            )
          : [];
        return selected.length > 0 ? selected : districtRows;
      }
      // Province: the summary CSV rows, biggest loss first (the CSV's own order is by region id)
      return [...provinceRows].sort((a, b) => b.totalEconomicDamage - a.totalEconomicDamage);
    }

    // Event-based aggregation -used when filters are active or CSV is absent.
    // The sector events store province-level IDs as their provinceId, so
    // district-level breakdown is not available; fall back to province in that case.
    const effectiveLevel =
      filters.aggregationLevel === 'district' ? 'province' : filters.aggregationLevel;
    return aggregateEventsByLevel(filteredEvents, effectiveLevel, districts, provinces, false).sort(
      // Unknown losses sort as the smallest; they are shown as dashes, not as $0
      (a, b) => (b.totalEconomicDamage ?? 0) - (a.totalEconomicDamage ?? 0)
    );
  }, [
    hasActiveDataFilters,
    hasEventOrDateFilters,
    regionalSummary,
    districtRows,
    selectedRegion,
    filteredEvents,
    filters.aggregationLevel,
    districts,
    provinces,
    geographyUi,
  ]);

  // Calculate national totals for summary cards
  const nationalSummary = useMemo(() => {
    const totalPopulation = impactData.reduce<number | null>(
      (sum, d) => addKnownPopulation(sum, d.totalAffectedPopulation),
      null
    );
    const totalLoss = knownTotal(impactData.map(d => d.totalEconomicDamage));
    const totalEvents = impactData.reduce((sum, d) => sum + d.totalEvents, 0);
    return { totalPopulation, totalLoss, totalEvents, regionCount: impactData.length };
  }, [impactData]);

  // Display data is always the impactData (aggregated by FilterPanel's aggregation level)
  const displayData = impactData;

  // Exposure data: aggregate by region based on aggregation level
  const { exposureDisplayData, exposureTotals } = useMemo(() => {
    if (filters.aggregationLevel === 'national') {
      // Aggregate all exposure data to national level by sector
      const sectorMap = new Map<string, ExposureData>();
      filteredExposureData.forEach(exp => {
        const existing = sectorMap.get(exp.sectorId);
        if (existing) {
          existing.population = (existing.population || 0) + (exp.population || 0);
          existing.buildingCount = (existing.buildingCount || 0) + (exp.buildingCount || 0);
          existing.infrastructure = (existing.infrastructure || 0) + (exp.infrastructure || 0);
          existing.assets = (existing.assets || 0) + (exp.assets || 0);
        } else {
          sectorMap.set(exp.sectorId, {
            ...exp,
            id: `national-${exp.sectorId}`,
            region: 'National',
            population: exp.population || 0,
            buildingCount: exp.buildingCount || 0,
            infrastructure: exp.infrastructure || 0,
            assets: exp.assets || 0,
          });
        }
      });
      const aggregatedData = Array.from(sectorMap.values());
      return {
        exposureDisplayData: aggregatedData,
        exposureTotals: {
          population: aggregatedData.reduce((sum, d) => sum + (d.population || 0), 0),
          buildings: aggregatedData.reduce(
            (sum, d) => sum + (d.buildingCount || d.infrastructure || 0),
            0
          ),
          assets: aggregatedData.reduce((sum, d) => sum + (d.assets || 0), 0),
        },
      };
    } else {
      // Province or district level: show detailed view
      return {
        exposureDisplayData: filteredExposureData,
        exposureTotals: {
          population: filteredExposureData.reduce((sum, d) => sum + (d.population || 0), 0),
          buildings: filteredExposureData.reduce(
            (sum, d) => sum + (d.buildingCount || d.infrastructure || 0),
            0
          ),
          assets: filteredExposureData.reduce((sum, d) => sum + (d.assets || 0), 0),
        },
      };
    }
  }, [filteredExposureData, filters.aggregationLevel]);

  // Economic totals and percentages
  // Sums of the known figures: null when none is known, never 0 for "nothing known" (TD-021C)
  const sectorEconomicTotals = useMemo(
    () => ({
      directLoss: knownTotal(filteredSectorEconomicData.map(d => d.directLoss)),
      totalLoss: knownTotal(filteredSectorEconomicData.map(d => d.totalLoss)),
      buildings: knownTotal(filteredSectorEconomicData.map(d => d.buildingCount)),
    }),
    [filteredSectorEconomicData]
  );

  const assetEconomicTotals = useMemo(
    () => ({
      directLoss: knownTotal(filteredAssetEconomicData.map(d => d.directLoss)),
      totalLoss: knownTotal(filteredAssetEconomicData.map(d => d.totalLoss)),
      assetCount: knownTotal(filteredAssetEconomicData.map(d => d.assetCount)),
    }),
    [filteredAssetEconomicData]
  );

  // Filtered data for Details tab (respecting filters)
  const filteredImpactByAssetType = useMemo(() => {
    if (!impactByAssetType || impactByAssetType.length === 0) return [];
    return impactByAssetType; // CSV doesn't contain sector/hazard fields for filtering
  }, [impactByAssetType]);

  const filteredImpactBySector = useMemo(() => {
    // Use regional-summary-by-sector data if available (filterable by all dimensions)
    // Otherwise fall back to national impact-by-sector (only filterable by sector)
    if (regionalSummaryBySector && regionalSummaryBySector.length > 0) {
      let filtered = regionalSummaryBySector;

      // Filter by sector
      if (selectedSectorNames.length > 0) {
        filtered = filtered.filter((row: any) => {
          const sectorName = row.Sector || '';
          return selectedSectorNames.includes(sectorName);
        });
      }

      // Filter by region (if a specific region is selected)
      if (selectedRegion) {
        filtered = filtered.filter((row: any) => {
          const regionName = row.Region || '';
          return regionName === selectedRegion;
        });
      }

      // Aggregate by sector (sum across all regions)
      return aggregateSectorRows(filtered);
    }

    // Fallback to national impact-by-sector (only sector filter applies)
    if (!impactBySector || impactBySector.length === 0) return [];
    if (selectedSectorNames.length > 0) {
      return impactBySector.filter((row: any) => {
        const sectorName = row.Sector || '';
        return selectedSectorNames.includes(sectorName);
      });
    }

    return impactBySector;
  }, [regionalSummaryBySector, impactBySector, selectedSectorNames, selectedRegion]);

  // Filtered regional summary for Damage tab
  const filteredRegionalSummary = useMemo(() => {
    if (!regionalSummary || regionalSummary.length === 0) return [];
    // Note: regionalSummary.csv is pre-aggregated across all sectors/hazards
    // It doesn't contain sector/hazard breakdown, so we can't filter by those dimensions
    // This represents total damage regardless of filter selections
    return regionalSummary;
  }, [regionalSummary]);

  // States which hazard's share the figures show, when the Hazards filter narrows them
  const hazardScopeNote =
    hazardLossScope === 'all' ? null : (
      <div
        role="note"
        className="flex items-start gap-2 rounded-md border border-cyan-500/30 bg-cyan-500/10 px-3 py-2 text-xs text-cyan-100"
      >
        <Info className="w-4 h-4 flex-shrink-0 mt-0.5 text-cyan-300" aria-hidden="true" />
        <span>
          {hazardLossScopeComplete
            ? `Showing loss and exposure from ${HAZARD_LOSS_SCOPE_LABEL[hazardLossScope]} only. Clear the Hazards filter to see all hazards.`
            : `Some of this data isn't split by hazard, so parts of it still cover all hazards, not ${HAZARD_LOSS_SCOPE_LABEL[hazardLossScope]} only.`}
        </span>
      </div>
    );

  const tabs: { id: TabType; label: ReactNode }[] = [
    {
      id: 'events',
      label: `Impact (${displayData.length || 0})`,
    },
    {
      id: 'exposure',
      label:
        filteredExposureData.length === exposureData.length
          ? `Exposure (${filteredExposureData.length})`
          : `Exposure (${filteredExposureData.length}/${exposureData.length})`,
    },
    {
      id: 'economic-sector',
      label: scenarioBreakdown
        ? `Economic Damage $ by Sector (${scenarioBreakdown.sectors.length})`
        : isPlanning
          ? 'Economic Damage $ by Sector'
          : filteredSectorEconomicData.length === sectorEconomicData.length
            ? `Economic Damage $ by Sector (${filteredSectorEconomicData.length})`
            : `Economic Damage $ by Sector (${filteredSectorEconomicData.length}/${sectorEconomicData.length})`,
    },
    {
      id: 'economic-asset',
      label: scenarioBreakdown
        ? `Economic Damage $ by Asset (${scenarioBreakdown.assetTypes.length})`
        : isPlanning
          ? 'Economic Damage $ by Asset'
          : filteredAssetEconomicData.length === assetEconomicData.length
            ? `Economic Damage $ by Asset (${filteredAssetEconomicData.length})`
            : `Economic Damage $ by Asset (${filteredAssetEconomicData.length}/${assetEconomicData.length})`,
    },
    {
      id: 'roads',
      label: (
        <span className="inline-flex items-center gap-1">
          <Construction className="w-3 h-3" aria-hidden="true" />
          Roads
        </span>
      ),
    },
  ];

  return (
    <div
      className="h-[clamp(10rem,35vh,20rem)] glass-panel border-t border-white/10 flex flex-col overflow-hidden min-h-0"
      data-tour="data-workspace-panel"
    >
      {/* Tab Headers - Reduced padding */}
      <div
        className="flex overflow-x-auto border-b border-white/10 px-2 sm:px-4"
        data-tour="asset-tabs"
      >
        {(isPlanning
          ? tabs.filter(tab => tab.id === 'economic-sector' || tab.id === 'economic-asset')
          : tabs
        ).map(tab => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id)}
            className={`flex-shrink-0 whitespace-nowrap px-3 py-2 text-xs font-medium border-b-2 transition-colors sm:px-4 min-w-[120px] ${
              activeTab === tab.id
                ? 'border-blue-400 text-blue-400'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Tab Content - Consistent spacing */}
      <div className="flex-1 overflow-auto p-3 space-y-4 sm:p-4">
        {activeTab === 'events' && (
          <div className="space-y-4">
            {hazardScopeNote}
            {hazardScenario && (
              <ScenarioBaselineNotice
                scenario={hazardScenario}
                scenarioRiskSummary={scenarioRiskSummary}
                subject={`${getAggregationLabel().toLowerCase()} figures`}
                reason={`Scenario results are only available nationally, not per ${getAggregationLabel().toLowerCase()}.`}
              />
            )}
            {/* Header with Export Button */}
            <div className="flex items-center justify-between">
              <div>
                <div className="text-sm font-semibold text-slate-200">
                  Impact Breakdown by {getAggregationLabel()}
                </div>
                {filters.aggregationLevel === 'district' &&
                  hasFinerDistrictLevel &&
                  districtRows.length === 0 && (
                    <div className="text-[10px] text-slate-400 mt-0.5">
                      {geographyUi.focusAreaSingular}-level data unavailable, showing{' '}
                      {geographyUi.broaderAreaPlural.toLowerCase()} totals
                    </div>
                  )}
              </div>
              {displayData.length > 0 && (
                <button
                  onClick={() => {
                    const dataToExport = displayData.map(data => ({
                      [getAggregationLabel()]: data.name,
                      Population: data.totalAffectedPopulation,
                      'Economic Loss': data.totalEconomicDamage,
                    }));
                    exportToCSV(
                      dataToExport,
                      `impact-by-${filters.aggregationLevel}`,
                      Object.keys(dataToExport[0] || {})
                    );
                  }}
                  className="px-3 py-1 text-xs rounded border bg-emerald-500/10 text-emerald-300 border-emerald-500/50 hover:bg-emerald-500/20 transition-colors"
                  title="Export to CSV"
                >
                  <span className="inline-flex items-center gap-1">
                    <Download className="w-3 h-3" aria-hidden="true" />
                    Export
                  </span>
                </button>
              )}
            </div>

            {/* Empty State */}
            {displayData.length === 0 && (
              <div className="glass-panel rounded-xl p-8 text-center space-y-4">
                <AlertCircle className="w-12 h-12 mx-auto text-slate-400" />
                <div>
                  <h3 className="text-lg font-semibold text-slate-200 mb-2">
                    No Impact Data Available
                  </h3>
                  <div className="text-sm text-slate-400 space-y-2">
                    {selectedRegion && (
                      <div className="flex items-center justify-center gap-2">
                        <MapPin className="w-4 h-4 text-amber-400" />
                        <span>
                          Region filter: <strong>{selectedRegion}</strong>
                        </span>
                      </div>
                    )}
                    {filters.selectedSectors.length > 0 && (
                      <div className="flex items-center justify-center gap-2">
                        <Construction className="w-4 h-4 text-blue-400" />
                        <span>
                          Sector filter: <strong>{filters.selectedSectors.join(', ')}</strong>
                        </span>
                      </div>
                    )}
                    {filters.selectedHazards.length > 0 && (
                      <div className="flex items-center justify-center gap-2">
                        <AlertTriangle className="w-4 h-4 text-orange-400" />
                        <span>
                          Hazard filter: <strong>{filters.selectedHazards.join(', ')}</strong>
                        </span>
                      </div>
                    )}
                    {/* Users read this, not developers: it says what is missing, not which file */}
                    {regionalSummary && regionalSummary.length === 0 && (
                      <div className="mt-4 p-3 bg-amber-500/10 border border-amber-500/30 rounded-lg">
                        <p className="text-amber-300 text-xs">No area figures for this view yet.</p>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* Multi-Row Breakdown Table */}
            {displayData.length > 0 && (
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-slate-700/60">
                  <thead>
                    <tr>
                      <th className="px-4 py-2 text-left text-xs font-medium text-slate-400 uppercase tracking-wider">
                        {getAggregationLabel()}
                      </th>
                      <th
                        className="px-4 py-2 text-right text-xs font-medium text-slate-400 uppercase tracking-wider"
                        title="Population exposed, as supplied by the model. A dash means the data has no population figure; it is not estimated."
                      >
                        Population
                      </th>
                      <th className="px-4 py-2 text-right text-xs font-medium text-slate-400 uppercase tracking-wider">
                        Economic Damage
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-700/60">
                    {displayData.map(data => (
                      <tr key={data.id} className="hover:bg-white/5">
                        <td className="px-4 py-3 text-sm text-slate-100 font-medium">
                          {data.name}
                        </td>
                        <td className="px-4 py-3 text-sm text-slate-100 text-right">
                          {formatNumber(data.totalAffectedPopulation)}
                        </td>
                        <td className="px-4 py-3 text-sm text-slate-100 text-right font-medium">
                          {formatCurrency(data.totalEconomicDamage)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  {displayData.length > 1 && (
                    <tfoot className="bg-slate-900/40 border-t-2 border-slate-700">
                      <tr>
                        <td className="px-4 py-3 text-sm font-bold text-slate-100">TOTAL</td>
                        <td className="px-4 py-3 text-sm font-bold text-slate-100 text-right">
                          {formatNumber(nationalSummary.totalPopulation)}
                        </td>
                        <td className="px-4 py-3 text-sm font-bold text-slate-100 text-right">
                          {formatCurrency(nationalSummary.totalLoss)}
                        </td>
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
            )}
          </div>
        )}

        {activeTab === 'exposure' && (
          <div className="space-y-4">
            {hazardLossScope !== 'all' && (
              <div
                role="note"
                className="flex items-start gap-2 rounded-md border border-cyan-500/30 bg-cyan-500/10 px-3 py-2 text-xs text-cyan-100"
              >
                <Info className="w-4 h-4 flex-shrink-0 mt-0.5 text-cyan-300" aria-hidden="true" />
                <span>These exposure figures cover all hazards; they aren’t split by hazard.</span>
              </div>
            )}
            {hazardScenario && (
              <ScenarioBaselineNotice
                scenario={hazardScenario}
                scenarioRiskSummary={scenarioRiskSummary}
                subject="exposure figures"
                reason="Exposure here is the baseline asset inventory, not the assets exposed in that scenario."
              />
            )}
            {/* Header with Export Button */}
            <div className="flex items-center justify-between">
              <div className="text-sm font-semibold text-slate-200">
                Exposure Data ({exposureDisplayData.length} entries)
                {hasEventOrDateFilters && (
                  <div className="text-[10px] text-slate-400 mt-1">
                    Event and date filters are applied using the active event metadata.
                  </div>
                )}
              </div>
              <button
                onClick={() => {
                  const dataToExport = exposureDisplayData.map(exp => ({
                    Region: exp.region,
                    Sector: getSectorName(exp.sectorId),
                    Hazard: exp.hazardId === 'aggregated' ? 'All' : getHazardName(exp.hazardId),
                    Population: exp.population,
                    Buildings: exp.buildingCount,
                    'Value at Risk': exp.assets,
                  }));
                  exportToCSV(dataToExport, 'exposure-data', Object.keys(dataToExport[0] || {}));
                }}
                className="px-3 py-1 text-xs rounded border bg-emerald-500/10 text-emerald-300 border-emerald-500/50 hover:bg-emerald-500/20 transition-colors"
                title="Export to CSV"
              >
                <span className="inline-flex items-center gap-1">
                  <Download className="w-3 h-3" aria-hidden="true" />
                  Export
                </span>
              </button>
            </div>

            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-700/60">
                <thead>
                  <tr>
                    <th className="px-4 py-2 text-left text-xs font-medium text-slate-400 uppercase tracking-wider">
                      Region
                    </th>
                    <th className="px-4 py-2 text-left text-xs font-medium text-slate-400 uppercase tracking-wider">
                      Sector
                    </th>
                    <th className="px-4 py-2 text-left text-xs font-medium text-slate-400 uppercase tracking-wider">
                      Hazard
                    </th>
                    <th className="px-4 py-2 text-right text-xs font-medium text-slate-400 uppercase tracking-wider">
                      Population
                    </th>
                    <th className="px-4 py-2 text-right text-xs font-medium text-slate-400 uppercase tracking-wider">
                      Buildings
                    </th>
                    <th className="px-4 py-2 text-right text-xs font-medium text-slate-400 uppercase tracking-wider">
                      Value at Risk
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-700/60">
                  {exposureDisplayData.map((exposure, index) => (
                    <tr key={exposure.id || `exposure-${index}`} className="hover:bg-white/5">
                      <td className="px-4 py-3 text-sm text-slate-100 font-medium">
                        {exposure.region || 'Unknown'}
                      </td>
                      <td className="px-4 py-3 text-sm text-slate-200">
                        {getSectorName(exposure.sectorId)}
                      </td>
                      <td className="px-4 py-3 text-sm text-slate-100">
                        <span
                          className="inline-block w-2.5 h-2.5 rounded-full mr-2 align-middle"
                          style={{ backgroundColor: getHazardColor(exposure.hazardId) }}
                          aria-hidden="true"
                        />
                        {getHazardName(exposure.hazardId)}
                      </td>
                      <td className="px-4 py-3 text-sm text-slate-100 text-right">
                        {formatNumber(exposure.population)}
                      </td>
                      <td className="px-4 py-3 text-sm text-slate-100 text-right">
                        {formatNumber(exposure.buildingCount || (exposure as any).infrastructure)}
                      </td>
                      <td className="px-4 py-3 text-sm text-slate-100 text-right font-medium">
                        {formatCurrency(exposure.assets)}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="bg-slate-900/40 border-t-2 border-slate-700">
                  <tr>
                    <td className="px-4 py-3 text-sm font-bold text-slate-100">TOTAL</td>
                    <td className="px-4 py-3"></td>
                    <td className="px-4 py-3"></td>
                    <td className="px-4 py-3 text-sm font-bold text-slate-100 text-right">
                      {formatNumber(exposureTotals.population)}
                    </td>
                    <td className="px-4 py-3 text-sm font-bold text-slate-100 text-right">
                      {formatNumber(exposureTotals.buildings)}
                    </td>
                    <td className="px-4 py-3 text-sm font-bold text-slate-100 text-right">
                      {formatCurrency(exposureTotals.assets)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        )}

        {activeTab === 'economic-sector' && hazardScenario && scenarioBreakdown && (
          <ScenarioBreakdownTable
            dimension="sector"
            rows={scenarioBreakdown.sectors}
            scenario={hazardScenario}
            scenarioTotalLoss={scenarioRiskSummary?.total_loss}
            onExport={exportToCSV}
          />
        )}

        {activeTab === 'economic-sector' && isPlanning && !scenarioBreakdown && (
          <div
            role="note"
            className="rounded-lg border border-slate-600/50 bg-slate-800/40 p-4 text-sm text-slate-300"
          >
            No loss by sector has been modelled for this scenario.
          </div>
        )}

        {activeTab === 'economic-sector' &&
          !isPlanning &&
          !(hazardScenario && scenarioBreakdown) && (
            <div className="space-y-4">
              {hazardScopeNote}
              {hazardScenario && (
                <ScenarioBaselineNotice
                  scenario={hazardScenario}
                  scenarioRiskSummary={scenarioRiskSummary}
                  subject="sector figures"
                  reason="No sector breakdown is available for this scenario."
                />
              )}
              <SectorClassificationNote
                rows={filteredSectorEconomicData.map(d => ({
                  sector: d.sectorId,
                  loss: d.totalLoss,
                }))}
              />
              <div className="flex items-center justify-between px-4 py-2">
                <div className="text-sm text-slate-400">
                  Economic Damage aggregated by sector. For asset-specific details, see the
                  &ldquo;Economic by Asset&rdquo; tab.
                  {hasHazardEventOrDateFilters && (
                    <div className="text-[10px] text-slate-400 mt-1">
                      Hazard, event, date, and sector filters are applied to these event-linked
                      economic records.
                    </div>
                  )}
                </div>
                <button
                  onClick={() => {
                    const dataToExport = filteredSectorEconomicData.map(damage => ({
                      Region: damage.region || geographyUi.nationalLabel,
                      Sector: getSectorName(damage.sectorId),
                      'Wind Loss': damage.directLoss,
                      'Total Loss': damage.totalLoss,
                      'Damaged Buildings': damage.buildingCount ?? '',
                    }));
                    exportToCSV(
                      dataToExport,
                      'economic-sector',
                      Object.keys(dataToExport[0] || {})
                    );
                  }}
                  className="px-3 py-1 text-xs rounded border bg-emerald-500/10 text-emerald-300 border-emerald-500/50 hover:bg-emerald-500/20 transition-colors"
                  title="Export to CSV"
                >
                  <span className="inline-flex items-center gap-1">
                    <Download className="w-3 h-3" aria-hidden="true" />
                    Export
                  </span>
                </button>
              </div>
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-slate-700/60">
                  <thead>
                    <tr>
                      <th className="px-4 py-2 text-left text-xs font-medium text-slate-400 uppercase tracking-wider">
                        Region
                      </th>
                      <th className="px-4 py-2 text-left text-xs font-medium text-slate-400 uppercase tracking-wider">
                        Sector
                      </th>
                      <th className="px-4 py-2 text-right text-xs font-medium text-slate-400 uppercase tracking-wider">
                        Wind Damage
                      </th>
                      <th className="px-4 py-2 text-right text-xs font-medium text-slate-400 uppercase tracking-wider">
                        Total Damage
                      </th>
                      <th className="px-4 py-2 text-right text-xs font-medium text-slate-400 uppercase tracking-wider">
                        Damaged buildings
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-700/60">
                    {filteredSectorEconomicData.map((damage, index) => (
                      <tr key={damage.id || `damage-sector-${index}`} className="hover:bg-white/5">
                        <td className="px-4 py-3 text-sm text-slate-100 font-medium">
                          {damage.region || geographyUi.nationalLabel}
                        </td>
                        <td className="px-4 py-3 text-sm text-slate-200">
                          {getSectorName(damage.sectorId)}
                        </td>
                        <td className="px-4 py-3 text-sm text-slate-100 text-right">
                          {formatCurrency(damage.directLoss)}
                        </td>
                        <td className="px-4 py-3 text-sm text-slate-100 text-right font-bold">
                          {formatCurrency(damage.totalLoss)}
                        </td>
                        <td className="px-4 py-3 text-sm text-slate-200 text-right">
                          {formatNumber(damage.buildingCount)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="bg-slate-900/40 border-t-2 border-slate-700">
                    <tr>
                      <td className="px-4 py-3 text-sm font-bold text-slate-100" colSpan={2}>
                        TOTAL
                      </td>
                      <td className="px-4 py-3 text-sm font-bold text-slate-100 text-right">
                        {formatCurrency(sectorEconomicTotals.directLoss)}
                      </td>
                      <td className="px-4 py-3 text-sm font-bold text-slate-100 text-right">
                        {formatCurrency(sectorEconomicTotals.totalLoss)}
                      </td>
                      <td className="px-4 py-3 text-sm font-bold text-slate-100 text-right">
                        {formatNumber(sectorEconomicTotals.buildings)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
          )}

        {activeTab === 'economic-asset' && hazardScenario && scenarioBreakdown && (
          <ScenarioBreakdownTable
            dimension="asset_type"
            rows={scenarioBreakdown.assetTypes}
            scenario={hazardScenario}
            scenarioTotalLoss={scenarioRiskSummary?.total_loss}
            onExport={exportToCSV}
          />
        )}

        {activeTab === 'economic-asset' && isPlanning && !scenarioBreakdown && (
          <div
            role="note"
            className="rounded-lg border border-slate-600/50 bg-slate-800/40 p-4 text-sm text-slate-300"
          >
            No loss by asset type has been modelled for this scenario.
          </div>
        )}

        {activeTab === 'economic-asset' &&
          !isPlanning &&
          !(hazardScenario && scenarioBreakdown) && (
            <div className="space-y-4">
              {hazardScopeNote}
              {hazardScenario && (
                <ScenarioBaselineNotice
                  scenario={hazardScenario}
                  scenarioRiskSummary={scenarioRiskSummary}
                  subject="asset figures"
                  reason="No asset-type breakdown is available for this scenario."
                />
              )}
              <div className="flex items-center justify-between px-4 py-2">
                <div className="text-sm text-slate-400">
                  Economic damage aggregated by individual asset type. For sector-level aggregates,
                  see the &ldquo;Economic by Sector&rdquo; tab.
                  {hasHazardEventOrDateFilters && (
                    <div className="text-[10px] text-slate-400 mt-1">
                      Hazard, event, date, and sector filters are applied to these event-linked
                      economic records.
                    </div>
                  )}
                </div>
                <button
                  onClick={() => {
                    const dataToExport = filteredAssetEconomicData.map(damage => ({
                      'Asset Type': damage.assetType || 'Unknown',
                      Sector: getSectorName(damage.sectorId),
                      'Damaged Count': damage.assetCount ?? '',
                      'Wind Loss': damage.directLoss,
                      'Total Loss': damage.totalLoss,
                    }));
                    exportToCSV(dataToExport, 'economic-asset', Object.keys(dataToExport[0] || {}));
                  }}
                  className="px-3 py-1 text-xs rounded border bg-emerald-500/10 text-emerald-300 border-emerald-500/50 hover:bg-emerald-500/20 transition-colors"
                  title="Export to CSV"
                >
                  <span className="inline-flex items-center gap-1">
                    <Download className="w-3 h-3" aria-hidden="true" />
                    Export
                  </span>
                </button>
              </div>
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-slate-700/60">
                  <thead>
                    <tr>
                      <th className="px-4 py-2 text-left text-xs font-medium text-slate-400 uppercase tracking-wider">
                        Asset Type
                      </th>
                      <th className="px-4 py-2 text-left text-xs font-medium text-slate-400 uppercase tracking-wider">
                        Sector
                      </th>
                      <th className="px-4 py-2 text-right text-xs font-medium text-slate-400 uppercase tracking-wider">
                        Damaged count
                      </th>
                      <th className="px-4 py-2 text-right text-xs font-medium text-slate-400 uppercase tracking-wider">
                        Wind Damage
                      </th>
                      <th className="px-4 py-2 text-right text-xs font-medium text-slate-400 uppercase tracking-wider">
                        Total Damage
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-700/60">
                    {filteredAssetEconomicData.map((damage, index) => (
                      <tr key={damage.id || `damage-asset-${index}`} className="hover:bg-white/5">
                        <td className="px-4 py-3 text-sm text-slate-100 font-medium">
                          {damage.assetType || 'Unknown'}
                        </td>
                        <td className="px-4 py-3 text-sm text-slate-200">
                          {getSectorName(damage.sectorId)}
                        </td>
                        <td className="px-4 py-3 text-sm text-slate-100 text-right">
                          {formatNumber(damage.assetCount)}
                        </td>
                        <td className="px-4 py-3 text-sm text-slate-100 text-right">
                          {formatCurrency(damage.directLoss)}
                        </td>
                        <td className="px-4 py-3 text-sm text-slate-100 text-right font-bold">
                          {formatCurrency(damage.totalLoss)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="bg-slate-900/40 border-t-2 border-slate-700">
                    <tr>
                      <td className="px-4 py-3 text-sm font-bold text-slate-100" colSpan={2}>
                        TOTAL
                      </td>
                      <td className="px-4 py-3 text-sm font-bold text-slate-100 text-right">
                        {formatNumber(assetEconomicTotals.assetCount)}
                      </td>
                      <td className="px-4 py-3 text-sm font-bold text-slate-100 text-right">
                        {formatCurrency(assetEconomicTotals.directLoss)}
                      </td>
                      <td className="px-4 py-3 text-sm font-bold text-slate-100 text-right">
                        {formatCurrency(assetEconomicTotals.totalLoss)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
          )}

        {activeTab === 'details' && (
          <div className="space-y-4">
            {/* Warning when incompatible filters are active */}
            {hasHazardEventOrDateFilters && (
              <div className="text-xs px-4 py-2 bg-amber-500/10 border border-amber-500/30 rounded flex items-start gap-2">
                <AlertCircle
                  className="w-4 h-4 text-amber-400 flex-shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <div className="text-amber-200">
                  <strong>Limited Filter Support:</strong> This tab shows pre-aggregated CSV data.
                  {hasEventOrDateFilters && (
                    <div className="mt-1">
                      • Event/Date filters are <strong>not applied</strong> (data contains all
                      events)
                    </div>
                  )}
                  <div className="mt-1.5 text-[10px] text-amber-300/80">
                    For fully filtered results, use the &quot;Economic by Sector&quot; or
                    &quot;Economic by Asset&quot; tabs.
                  </div>
                </div>
              </div>
            )}

            <div className="text-xs text-slate-400 px-4 py-2 bg-slate-900/30 rounded border border-slate-700/50">
              <span className="inline-flex items-center gap-1">
                <Info className="w-3.5 h-3.5" aria-hidden="true" />
                <strong>Data Source:</strong>
              </span>{' '}
              This tab displays national-level CSV aggregates.{' '}
              {regionalSummaryBySector && regionalSummaryBySector.length > 0 ? (
                <>
                  <strong>Sector and region filters apply.</strong> Other filters (hazard, date,
                  event) do not affect this data as the CSV lacks that granularity.
                </>
              ) : (
                <>
                  <strong>Only sector filter applies.</strong> Hazard, date, and event filters do
                  not affect this data as the CSV lacks that granularity.
                </>
              )}
            </div>
            {filteredImpactByAssetType && filteredImpactByAssetType.length > 0 && (
              <div className="overflow-x-auto">
                <div className="flex items-center justify-between mb-2">
                  <div className="text-sm font-semibold text-slate-200">Impact by Asset Type</div>
                  <button
                    onClick={() => {
                      const dataToExport = filteredImpactByAssetType.map(row => ({
                        Asset: row.Asset || 'Unknown',
                        'Total Loss': Number(row.Total_Loss) || 0,
                      }));
                      exportToCSV(dataToExport, 'impact-by-asset', ['Asset', 'Total Loss']);
                    }}
                    className="px-3 py-1 text-xs rounded border bg-emerald-500/10 text-emerald-300 border-emerald-500/50 hover:bg-emerald-500/20 transition-colors"
                    title="Export to CSV"
                  >
                    <span className="inline-flex items-center gap-1">
                      <Download className="w-3 h-3" aria-hidden="true" />
                      Export
                    </span>
                  </button>
                </div>
                <table className="min-w-full divide-y divide-slate-700/60">
                  <thead>
                    <tr>
                      <th className="px-4 py-2 text-left text-xs font-medium text-slate-400 uppercase tracking-wider">
                        Asset
                      </th>
                      <th className="px-4 py-2 text-right text-xs font-medium text-slate-400 uppercase tracking-wider">
                        Loss
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-700/60">
                    {[...filteredImpactByAssetType]
                      .sort((a, b) => (Number(b.Total_Loss) || 0) - (Number(a.Total_Loss) || 0))
                      .map((row, idx) => (
                        <tr key={row.Asset || `asset-${idx}`} className="hover:bg-white/5">
                          <td className="px-4 py-3 text-sm text-slate-100">
                            {row.Asset || 'Unknown'}
                          </td>
                          <td className="px-4 py-3 text-sm text-slate-100 text-right font-semibold">
                            {formatCurrency(Number(row.Total_Loss) || 0)}
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            )}

            {filteredImpactBySector && filteredImpactBySector.length > 0 && (
              <div className="overflow-x-auto">
                {/* Title and Export Button */}
                <div className="flex items-center justify-between mb-4">
                  <h3 className="text-2xl font-bold text-blue-600 uppercase tracking-wide">
                    Sector Analysis
                  </h3>
                  <button
                    onClick={() => {
                      const dataToExport = filteredImpactBySector.map(row => ({
                        Sector: row.Sector || 'Unknown',
                        'Exposed Buildings': Number(row.Number_Exposed_Buildings) || 0,
                        'Damaged Buildings': Number(row.Number_Damaged_Buildings) || 0,
                        'Building Loss': Number(row.Building_Loss) || 0,
                        'Total Loss': Number(row.Total_Loss) || 0,
                      }));
                      exportToCSV(dataToExport, 'impact-by-sector', [
                        'Sector',
                        'Exposed Buildings',
                        'Damaged Buildings',
                        'Building Loss',
                        'Total Loss',
                      ]);
                    }}
                    className="px-3 py-1 text-xs rounded border bg-emerald-500/10 text-emerald-300 border-emerald-500/50 hover:bg-emerald-500/20 transition-colors"
                    title="Export to CSV"
                  >
                    <span className="inline-flex items-center gap-1">
                      <Download className="w-3 h-3" aria-hidden="true" />
                      Export
                    </span>
                  </button>
                </div>

                {/* Table */}
                <div className="bg-white rounded-lg overflow-hidden shadow-lg border border-gray-200">
                  <table className="min-w-full">
                    <thead>
                      <tr className="bg-blue-700">
                        <th className="px-6 py-4 text-left text-sm font-bold text-white uppercase tracking-wider border-r border-blue-600">
                          Sector
                        </th>
                        <th className="px-6 py-4 text-center text-sm font-bold text-white uppercase tracking-wider border-r border-blue-600">
                          Exposed
                          <br />
                          Buildings
                        </th>
                        <th className="px-6 py-4 text-center text-sm font-bold text-white uppercase tracking-wider border-r border-blue-600">
                          Damaged
                          <br />
                          Buildings
                        </th>
                        <th className="px-6 py-4 text-center text-sm font-bold text-white uppercase tracking-wider border-r border-blue-600">
                          Building Loss
                          <br />
                          (USD)
                        </th>
                        <th className="px-6 py-4 text-center text-sm font-bold text-white uppercase tracking-wider">
                          Total Damage (USD)
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {[...filteredImpactBySector]
                        .sort((a, b) => (Number(b.Total_Loss) || 0) - (Number(a.Total_Loss) || 0))
                        .map((row, idx) => (
                          <tr
                            key={row.Sector || `sector-${idx}`}
                            className={`${
                              idx % 2 === 0 ? 'bg-cyan-50/30' : 'bg-white'
                            } hover:bg-blue-50/50 transition-colors border-b border-cyan-200`}
                          >
                            <td className="px-6 py-4 text-sm text-blue-600 font-semibold border-r border-cyan-200">
                              {row.Sector || 'Unknown'}
                            </td>
                            <td className="px-6 py-4 text-sm text-blue-700 text-center tabular-nums border-r border-cyan-200">
                              {formatNumber(Number(row.Number_Exposed_Buildings) || 0)}
                            </td>
                            <td className="px-6 py-4 text-sm text-blue-700 text-center tabular-nums border-r border-cyan-200">
                              {formatNumber(Number(row.Number_Damaged_Buildings) || 0)}
                            </td>
                            <td className="px-6 py-4 text-sm text-blue-700 text-center tabular-nums border-r border-cyan-200">
                              {formatCurrency(Number(row.Building_Loss) || 0)}
                            </td>
                            <td className="px-6 py-4 text-sm text-blue-700 text-center font-semibold tabular-nums">
                              {formatCurrency(Number(row.Total_Loss) || 0)}
                            </td>
                          </tr>
                        ))}
                      {filteredImpactBySector.length > 0 && (
                        <tr className="bg-cyan-200/60 font-bold border-t-2 border-blue-400">
                          <td className="px-6 py-4 text-sm text-blue-900 uppercase tracking-wide border-r border-cyan-300">
                            Total
                          </td>
                          <td className="px-6 py-4 text-sm text-blue-900 text-center tabular-nums border-r border-cyan-300">
                            {formatNumber(
                              filteredImpactBySector.reduce(
                                (sum, row) => sum + (Number(row.Number_Exposed_Buildings) || 0),
                                0
                              )
                            )}
                          </td>
                          <td className="px-6 py-4 text-sm text-blue-900 text-center tabular-nums border-r border-cyan-300">
                            {formatNumber(
                              filteredImpactBySector.reduce(
                                (sum, row) => sum + (Number(row.Number_Damaged_Buildings) || 0),
                                0
                              )
                            )}
                          </td>
                          <td className="px-6 py-4 text-sm text-blue-900 text-center tabular-nums border-r border-cyan-300">
                            {formatCurrency(
                              filteredImpactBySector.reduce(
                                (sum, row) => sum + (Number(row.Building_Loss) || 0),
                                0
                              )
                            )}
                          </td>
                          <td className="px-6 py-4 text-sm text-blue-900 text-center font-bold tabular-nums">
                            {formatCurrency(
                              filteredImpactBySector.reduce(
                                (sum, row) => sum + (Number(row.Total_Loss) || 0),
                                0
                              )
                            )}
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}

        {activeTab === 'damage' && (
          <div className="space-y-6">
            <div className="flex items-center justify-between">
              <div className="text-xs text-slate-400 px-4 py-2 bg-slate-900/30 rounded border border-slate-700/50">
                <span className="inline-flex items-center gap-1">
                  <Info className="w-3.5 h-3.5" aria-hidden="true" />
                  <strong>Note:</strong>
                </span>{' '}
                This tab shows regional damage totals (buildings, roads, roads) from pre-aggregated
                CSV data. <strong>Sector, hazard, and date filters do not apply</strong> as the
                source data doesn&apos;t contain that granularity. Shows total damage across all
                sectors and hazards for each region.
              </div>
              <button
                onClick={() => {
                  const dataToExport = filteredRegionalSummary
                    .filter((r: any) => r.Region && r.Region.trim() !== '')
                    .map((r: any) => {
                      const f = regionalDamageFigures(r);
                      const blank = (v: number | null) => v ?? '';
                      // A blank cell is unavailable; a zero is a known zero (TD-021C)
                      return {
                        Region: r.Region,
                        Population: blank(f.population),
                        'Total Buildings': blank(f.totalBuildings),
                        'Damaged Buildings': blank(f.damagedBuildings),
                        'Road km': blank(f.roadKm),
                        'Total Loss': blank(f.totalLoss),
                        'Loss per Capita': isKnown(f.lossPerCapita) ? f.lossPerCapita.value : '',
                        'Damage %': formatLoss(f.damagePercent, percentText),
                        'Unavailable reason': [
                          lossReason(f.lossPerCapita),
                          lossReason(f.damagePercent),
                        ]
                          .filter(Boolean)
                          .join('; '),
                      };
                    });
                  exportToCSV(dataToExport, 'regional-damage', Object.keys(dataToExport[0] || {}));
                }}
                className="px-3 py-1 text-xs rounded border bg-emerald-500/10 text-emerald-300 border-emerald-500/50 hover:bg-emerald-500/20 transition-colors"
                title="Export to CSV"
              >
                <span className="inline-flex items-center gap-1">
                  <Download className="w-3 h-3" aria-hidden="true" />
                  Export
                </span>
              </button>
            </div>
            {/* Enhanced Regional Table with Derived Metrics */}
            {filteredRegionalSummary && filteredRegionalSummary.length > 0 && (
              <EnhancedRegionalTable
                data={filteredRegionalSummary
                  .filter((r: any) => r.Region && r.Region.trim() !== '')
                  .map((r: any) => ({
                    id: r.Region_ID || r.Region,
                    name: r.Region,
                    economicLoss: Number(r.Total_Loss) || 0,
                    populationAffected: Number(r.Total_Population) || 0,
                    assetsExposed: Number(r.Total_Buildings) || 0,
                    assetsDamaged: Number(r.Damaged_Buildings) || 0,
                    area: 100, // Placeholder - would need actual area data
                    totalPopulation: Number(r.Total_Population) || 0,
                  }))}
                nationalTotal={filteredRegionalSummary.reduce(
                  (sum: number, r: any) => sum + (Number(r.Total_Loss) || 0),
                  0
                )}
                showDerivedMetrics={true}
              />
            )}

            {/* Regional Summary Table with Normalized Metrics */}
            {filteredRegionalSummary && filteredRegionalSummary.length > 0 ? (
              <>
                <div className="overflow-x-auto">
                  <div className="text-sm font-semibold text-slate-200 mb-3 flex items-center justify-between">
                    <span>Regional Damage Assessment</span>
                    <span className="text-xs font-normal text-slate-400">
                      {filteredRegionalSummary.length} regions analyzed
                    </span>
                  </div>
                  <table className="min-w-full divide-y divide-slate-700/60 text-xs">
                    <thead className="bg-slate-900/60">
                      <tr>
                        <th className="px-3 py-2 text-left text-xs font-semibold text-slate-200 uppercase tracking-wider sticky left-0 bg-slate-900/60">
                          Region
                        </th>
                        <th className="px-3 py-2 text-right text-xs font-semibold text-slate-200 uppercase tracking-wider">
                          Population
                        </th>
                        <th className="px-3 py-2 text-right text-xs font-semibold text-slate-200 uppercase tracking-wider">
                          Buildings
                        </th>
                        <th className="px-3 py-2 text-right text-xs font-semibold text-slate-200 uppercase tracking-wider">
                          Damaged
                        </th>
                        <th className="px-3 py-2 text-right text-xs font-semibold text-slate-200 uppercase tracking-wider">
                          Road km
                        </th>
                        <th className="px-3 py-2 text-right text-xs font-semibold text-slate-200 uppercase tracking-wider">
                          Total Loss
                        </th>
                        <th className="px-3 py-2 text-right text-xs font-semibold text-slate-200 uppercase tracking-wider bg-blue-500/10">
                          Loss/Capita
                        </th>
                        <th className="px-3 py-2 text-right text-xs font-semibold text-slate-200 uppercase tracking-wider bg-blue-500/10">
                          Damage %
                        </th>
                      </tr>
                    </thead>
                    <tbody className="glass-panel divide-y divide-slate-700">
                      {filteredRegionalSummary
                        .filter((r: any) => r.Region && r.Region.trim() !== '')
                        .sort(
                          (a: any, b: any) =>
                            (Number(b.Total_Loss) || 0) - (Number(a.Total_Loss) || 0)
                        )
                        .map((region: any, idx: number) => {
                          const figures = regionalDamageFigures(region);
                          const damagePercent = figures.damagePercent;
                          const percentValue = isKnown(damagePercent) ? damagePercent.value : null;

                          return (
                            <tr
                              key={region.Region_ID || `region-${idx}`}
                              className="hover:bg-white/5/50 transition-colors"
                            >
                              <td className="px-3 py-2 text-sm font-medium text-slate-100 sticky left-0 bg-slate-900/95 backdrop-blur-sm">
                                {region.Region || 'Unknown'}
                              </td>
                              <td className="px-3 py-2 text-sm text-slate-200 text-right tabular-nums">
                                {formatNumber(figures.population)}
                              </td>
                              <td className="px-3 py-2 text-sm text-slate-200 text-right tabular-nums">
                                {formatNumber(figures.totalBuildings)}
                              </td>
                              <td className="px-3 py-2 text-sm text-right tabular-nums">
                                <span className="font-semibold text-red-600 dark:text-red-400">
                                  {formatNumber(figures.damagedBuildings)}
                                </span>
                              </td>
                              <td className="px-3 py-2 text-sm text-slate-200 text-right tabular-nums">
                                {formatNumber(figures.roadKm)}
                              </td>
                              <td className="px-3 py-2 text-sm text-right tabular-nums">
                                <span className="font-semibold text-red-600 dark:text-red-400">
                                  {formatCurrency(figures.totalLoss)}
                                </span>
                              </td>
                              <td className="px-3 py-2 text-sm text-slate-200 text-right tabular-nums bg-blue-500/10">
                                {formatLoss(figures.lossPerCapita, formatCurrency)}
                              </td>
                              <td className="px-3 py-2 text-sm text-right tabular-nums bg-blue-500/10">
                                <span
                                  className={`font-semibold ${
                                    percentValue === null
                                      ? 'text-slate-400'
                                      : percentValue > 75
                                        ? 'text-red-600 dark:text-red-400'
                                        : percentValue > 50
                                          ? 'text-orange-600 dark:text-orange-400'
                                          : percentValue > 25
                                            ? 'text-yellow-600 dark:text-yellow-400'
                                            : 'text-green-600 dark:text-green-400'
                                  }`}
                                >
                                  {formatLoss(damagePercent, percentText)}
                                </span>
                              </td>
                            </tr>
                          );
                        })}
                    </tbody>
                  </table>
                </div>
              </>
            ) : (
              <div className="text-center py-8 text-slate-400">
                No regional summary data available
              </div>
            )}
          </div>
        )}

        {/* Analytics Tab */}
        {activeTab === 'analytics' && (
          <div className="p-4 overflow-y-auto">
            <ComparativeAnalytics regionalData={regionalSummary} sectorData={impactBySector} />
          </div>
        )}

        {/* Buildings Tab */}
        {activeTab === 'buildings' && (
          <div className="overflow-y-auto">
            {damagedBuildings && onZoomToAsset ? (
              <BuildingsTable
                data={damagedBuildings}
                onZoom={onZoomToAsset}
                maxHeight="calc(100vh - 400px)"
              />
            ) : (
              <div className="glass-panel rounded-lg p-8 text-center">
                <Building2 className="w-12 h-12 mx-auto mb-3 text-slate-400" />
                <p className="text-slate-200 font-medium">No building damage data available</p>
                <p className="text-sm text-slate-400 mt-1">
                  Building data will appear here when loaded
                </p>
              </div>
            )}
          </div>
        )}

        {/* Roads Tab */}
        {activeTab === 'roads' && (
          <div className="overflow-y-auto">
            {damagedRoads && onZoomToAsset ? (
              <RoadsTable
                data={damagedRoads}
                onZoom={onZoomToAsset}
                maxHeight="calc(100vh - 400px)"
              />
            ) : (
              <div className="glass-panel rounded-lg p-8 text-center">
                <Construction className="w-12 h-12 mx-auto mb-3 text-slate-400" />
                <p className="text-slate-200 font-medium">No road damage data available</p>
                <p className="text-sm text-slate-400 mt-1">
                  Road data will appear here when loaded
                </p>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
