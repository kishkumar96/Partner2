'use client';

import { districtImpactRows } from '@/utils/districtImpactRows';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import ScenarioBreakdownTable, { ScenarioBaselineNotice } from './ScenarioBreakdownTable';
import SectorClassificationNote from './SectorClassificationNote';
import PartialTotalNote from './PartialTotalNote';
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
import { HAZARD_MODELLED_AREA, type HazardScenarioSelection } from '@/data/realThreddsLayers';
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
import { knownNumber, knownTotal } from '@/utils/lossFigures';
import { addKnownPopulation } from '@/utils/filterUtils';
import { areaMatchesSelection } from '@/utils/adminNormalization';
import { getFilteredData } from '../stores/filteredDataStore';
import { aggregateEventsByLevel, filterEconomicDamageData } from '@/utils/filterUtils';
import { AlertCircle, AlertTriangle, Download, Info, MapPin, Construction } from 'lucide-react';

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
  damagedRoads?: GeoJSON.FeatureCollection | null;
  onZoomToAsset?: (coordinates: [number, number], zoom?: number) => void;
  onRequestDamageData?: (type: 'roads') => void;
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

type TabType = 'exposure' | 'economic-sector' | 'economic-asset' | 'events' | 'roads';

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
  const districtRows = useMemo(() => {
    if (!hasFinerDistrictLevel) return [];
    const rows = districtImpactRows(regionalImpacts);
    // The 2026 PDIE map is drawn per province, not per district: its rows are the provinces again, and
    // were listed under a "District" header. Only a map with more areas than the summary is finer.
    const provinceCount = (regionalSummary ?? []).filter(
      (row: any) => typeof row?.Region === 'string' && row.Region.trim() !== ''
    ).length;
    return provinceCount > 0 && rows.length <= provinceCount ? [] : rows;
  }, [hasFinerDistrictLevel, regionalImpacts, regionalSummary]);

  const regionMatchesSelection = (row: any, selection: string | null) =>
    areaMatchesSelection(row, selection);

  useEffect(() => {
    if (activeTab === 'roads' && !damagedRoads) {
      onRequestDamageData?.('roads');
    }
  }, [activeTab, damagedRoads, onRequestDamageData]);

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
          totalAffectedPopulation: knownNumber(row.Population_Exposed_To_Any_Hazard),
          totalEconomicDamage: knownNumber(row.Total_Loss),
        }));

      if (filters.aggregationLevel === 'national') {
        // Aggregate all provinces into one national row
        return [
          {
            id: 'national',
            name: geographyUi.nationalLabel,
            totalEvents: 1,
            totalAffectedPopulation: knownTotal(provinceRows.map(r => r.totalAffectedPopulation)),
            totalEconomicDamage: knownTotal(provinceRows.map(r => r.totalEconomicDamage)),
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
      return [...provinceRows].sort(
        (a, b) => (b.totalEconomicDamage ?? -1) - (a.totalEconomicDamage ?? -1)
      );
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
                    <div className="text-xs text-slate-400 mt-0.5">
                      {geographyUi.focusAreaSingular}-level data unavailable, showing totals by{' '}
                      {geographyUi.broaderAreaSingular.toLowerCase()}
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
                  <div className="text-xs text-slate-400 mt-1">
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
            modelledArea={HAZARD_MODELLED_AREA[countryCode]}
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
              <PartialTotalNote values={filteredSectorEconomicData.map(d => d.totalLoss)} />
              <div className="flex items-center justify-between px-4 py-2">
                <div className="text-sm text-slate-400">
                  Economic Damage aggregated by sector. For asset-specific details, see the
                  &ldquo;Economic by Asset&rdquo; tab.
                  {hasHazardEventOrDateFilters && (
                    <div className="text-xs text-slate-400 mt-1">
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
            modelledArea={HAZARD_MODELLED_AREA[countryCode]}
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
              <PartialTotalNote
                values={filteredAssetEconomicData.map(d => d.totalLoss)}
                noun="asset types"
              />
              <div className="flex items-center justify-between px-4 py-2">
                <div className="text-sm text-slate-400">
                  Economic damage aggregated by individual asset type. For sector-level aggregates,
                  see the &ldquo;Economic by Sector&rdquo; tab.
                  {(() => {
                    // The asset files hold buildings and roads; the sector table holds every loss.
                    // Say so when they differ, rather than leave two totals side by side unexplained.
                    const assetTotal = knownTotal(
                      filteredAssetEconomicData.map(damage => damage.totalLoss)
                    );
                    const sectorTotal = knownTotal(
                      filteredSectorEconomicData.map(damage => damage.totalLoss)
                    );
                    if (
                      assetTotal === null ||
                      sectorTotal === null ||
                      sectorTotal <= 0 ||
                      Math.abs(sectorTotal - assetTotal) / sectorTotal < 0.01
                    ) {
                      return null;
                    }
                    return (
                      <div
                        className="text-xs text-amber-200/90 mt-1"
                        data-testid="asset-total-note"
                      >
                        These assets add up to {formatCurrency(assetTotal)} of the{' '}
                        {formatCurrency(sectorTotal)} total: losses to assets not in the asset files
                        are in the sector table only.
                      </div>
                    );
                  })()}
                  {hasHazardEventOrDateFilters && (
                    <div className="text-xs text-slate-400 mt-1">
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
