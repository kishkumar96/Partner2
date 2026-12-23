'use client';

import { useCurrencyPopup } from '@/utils/useCurrencyPopup';
import { tidy } from '@/utils/classificationLabels';
import { asPointFeatures } from '@/utils/asPointFeatures';
import { whenStyleReady } from '@/utils/whenStyleReady';
import { formatLoss, readLossColumn } from '@/utils/lossValue';
import { formatCurrency } from '@/utils/formatters';
import { knownLossValue, whenLossKnown } from '@/utils/lossPaint';
import { useEffect } from 'react';
import maplibregl, { Map as MapLibreMap, MapMouseEvent } from 'maplibre-gl';
import { LegendThreshold } from '@/data/realThreddsLayers';
import { BUILDING_DAMAGE_COLORS } from '@/theme/colors';
import type { BuildingProperties } from '@/types/realData';

interface DamagedBuildingsLayerProps {
  map: MapLibreMap | null;
  data: GeoJSON.FeatureCollection<GeoJSON.Geometry, BuildingProperties> | null;
  thresholds?: LegendThreshold[];
  visible?: boolean;
  styleChangeCounter?: number;
}

/**
 * Component to render damaged buildings on the map
 * Color-coded by damage severity (Wind_Loss)
 * Uses clustering for performance with 51k+ buildings
 *
 * Performance optimization: Uses separate effects to avoid recreating layers/sources
 * when data changes - only updates the source data using setData()
 */
export default function DamagedBuildingsLayer({
  map,
  data,
  thresholds,
  visible = true,
  styleChangeCounter = 0,
}: DamagedBuildingsLayerProps) {
  const sourceId = 'damaged-buildings';
  const layerId = 'damaged-buildings-layer';
  const clusterLayerId = 'damaged-buildings-clusters';
  const clusterCountLayerId = 'damaged-buildings-cluster-count';

  // Effect 1: Initial setup - add sources, layers, and event handlers
  // Only runs on mount/unmount or when style changes
  const currencyPopup = useCurrencyPopup();
  useEffect(() => {
    if (!map) return;

    // Define event handlers
    const handleClick = (e: MapMouseEvent & { features?: maplibregl.MapGeoJSONFeature[] }) => {
      if (!e.features || e.features.length === 0) return;

      const feature = e.features[0];
      const props = feature.properties as BuildingProperties;

      const container = document.createElement('div');
      container.className = 'p-2';

      const title = document.createElement('h3');
      title.className = 'font-bold text-sm mb-1';
      title.textContent = 'Damaged Building';
      container.appendChild(title);

      const damageP = document.createElement('p');
      damageP.className = 'text-xs';
      const damageStrong = document.createElement('strong');
      damageStrong.textContent = 'Wind damage:';
      damageP.appendChild(damageStrong);
      damageP.appendChild(
        document.createTextNode(
          ' ' + formatLoss(readLossColumn(props as never, 'Wind_Loss'), formatCurrency)
        )
      );
      container.appendChild(damageP);

      const exposureP = document.createElement('p');
      exposureP.className = 'text-xs';
      const exposureStrong = document.createElement('strong');
      exposureStrong.textContent = 'Exposure:';
      exposureP.appendChild(exposureStrong);
      exposureP.appendChild(
        document.createTextNode(
          // The model's features may not carry this: a dash then, never "$0"
          ' ' + formatLoss(readLossColumn(props as never, 'Exposure'), formatCurrency)
        )
      );
      container.appendChild(exposureP);

      const damageRatioP = document.createElement('p');
      damageRatioP.className = 'text-xs';
      const damageRatioStrong = document.createElement('strong');
      damageRatioStrong.textContent = 'Damage Ratio:';
      damageRatioP.appendChild(damageRatioStrong);
      damageRatioP.appendChild(
        document.createTextNode(
          ' ' +
            formatLoss(
              readLossColumn(props as never, 'Damage_Ratio'),
              n => (n * 100).toFixed(1) + '%'
            )
        )
      );
      container.appendChild(damageRatioP);

      const buildingTypeP = document.createElement('p');
      buildingTypeP.className = 'text-xs';
      const buildingTypeStrong = document.createElement('strong');
      buildingTypeStrong.textContent = 'Building Type:';
      buildingTypeP.appendChild(buildingTypeStrong);
      const rawBuildingType = props.Building_Type || props.BTypeCat;
      const buildingTypeText = rawBuildingType ? tidy(String(rawBuildingType)) : 'Unknown';
      buildingTypeP.appendChild(document.createTextNode(` ${buildingTypeText}`));
      container.appendChild(buildingTypeP);

      const occupancyP = document.createElement('p');
      occupancyP.className = 'text-xs';
      const occupancyStrong = document.createElement('strong');
      occupancyStrong.textContent = 'Occupancy:';
      occupancyP.appendChild(occupancyStrong);
      const occupancyText = props.Occupancy ? tidy(String(props.Occupancy)) : 'Unknown';
      occupancyP.appendChild(document.createTextNode(` ${occupancyText}`));
      container.appendChild(occupancyP);

      currencyPopup.current = new maplibregl.Popup()
        .setLngLat(e.lngLat)
        .setDOMContent(container)
        .addTo(map);
    };

    const handleMouseEnter = () => {
      map.getCanvas().style.cursor = 'pointer';
    };

    const handleMouseLeave = () => {
      map.getCanvas().style.cursor = '';
    };

    const handleClusterClick = async (
      e: MapMouseEvent & { features?: maplibregl.MapGeoJSONFeature[] }
    ) => {
      const features = map.queryRenderedFeatures(e.point, {
        layers: [clusterLayerId],
      });

      if (!features.length) return;

      const clusterId = features[0].properties?.cluster_id;
      const source = map.getSource(sourceId) as maplibregl.GeoJSONSource;

      try {
        const zoom = await source.getClusterExpansionZoom(clusterId);
        const geometry = features[0].geometry as GeoJSON.Point;
        map.easeTo({
          center: geometry.coordinates as [number, number],
          zoom: zoom + 0.5,
        });
      } catch (err) {
        // Ignore errors (cluster may have changed)
        if (process.env.NODE_ENV !== 'production') {
          console.warn('Failed to expand cluster:', err);
        }
      }
    };

    // Function to add layers and sources
    const addLayers = () => {
      // Add source with clustering enabled (with empty data initially)
      if (!map.getSource(sourceId)) {
        map.addSource(sourceId, {
          type: 'geojson',
          data: { type: 'FeatureCollection', features: [] },
          cluster: true,
          clusterMaxZoom: 14, // Max zoom to cluster points
          clusterRadius: 50, // Radius of each cluster
        });
      }

      // If data is already available when layers initialize, hydrate source immediately.
      const source = map.getSource(sourceId) as maplibregl.GeoJSONSource | undefined;
      if (source && source.setData && data) {
        source.setData(asPointFeatures(data as GeoJSON.FeatureCollection));
      }

      // Build color expression from thresholds
      let colorExpression: maplibregl.ExpressionSpecification;
      if (thresholds && thresholds.length > 0) {
        const stops: (string | number)[] = [];
        const sorted = [...thresholds].sort((a, b) => a.value - b.value);
        sorted.forEach(t => {
          if (isFinite(t.value)) {
            stops.push(t.value, t.color);
          }
        });
        const fallbackColor =
          sorted.find(t => !isFinite(t.value))?.color || BUILDING_DAMAGE_COLORS.severe;
        colorExpression = whenLossKnown('Wind_Loss', [
          'step',
          knownLossValue('Wind_Loss'),
          fallbackColor,
          ...stops,
        ]);
      } else {
        // Fallback to original hardcoded expression
        colorExpression = whenLossKnown('Wind_Loss', [
          'step',
          knownLossValue('Wind_Loss'),
          BUILDING_DAMAGE_COLORS.minimal,
          10000,
          BUILDING_DAMAGE_COLORS.moderate,
          50000,
          BUILDING_DAMAGE_COLORS.substantial,
          100000,
          BUILDING_DAMAGE_COLORS.severe,
          500000,
          BUILDING_DAMAGE_COLORS.catastrophic,
        ]);
      }

      // Add cluster circle layer - MUST render above regional polygons
      if (!map.getLayer(clusterLayerId)) {
        map.addLayer({
          id: clusterLayerId,
          type: 'circle',
          source: sourceId,
          filter: ['has', 'point_count'],
          paint: {
            // Size based on point count - LARGE for visibility
            'circle-radius': [
              'step',
              ['get', 'point_count'],
              22, // radius for clusters with < 100 points (increased from 18)
              100,
              28, // radius for clusters with >= 100 points (increased from 24)
              750,
              35, // radius for clusters with >= 750 points (increased from 30)
            ],
            // Color clusters by severity
            'circle-color': [
              'step',
              ['get', 'point_count'],
              BUILDING_DAMAGE_COLORS.moderate, // yellow for smaller clusters
              100,
              BUILDING_DAMAGE_COLORS.substantial, // orange for medium clusters
              750,
              BUILDING_DAMAGE_COLORS.severe, // red for large clusters
            ],
            // Reduced opacity to prevent overwhelming regional fills and basemap
            'circle-opacity': 0.85,
            'circle-stroke-width': 4, // Very thick stroke (increased from 3)
            'circle-stroke-color': '#ffffff',
            // Reduced stroke opacity for better visual hierarchy
            'circle-stroke-opacity': 0.85,
          },
        }); // On top: under the first symbol layer put it beneath the area shading
      }

      // Add cluster count label layer
      if (!map.getLayer(clusterCountLayerId)) {
        map.addLayer({
          id: clusterCountLayerId,
          type: 'symbol',
          source: sourceId,
          filter: ['has', 'point_count'],
          layout: {
            'text-field': '{point_count_abbreviated}',
            'text-font': ['Open Sans Bold', 'Arial Unicode MS Bold'],
            'text-size': 12,
          },
          paint: {
            'text-color': '#ffffff',
          },
        });
      }

      // Add circle layer for individual buildings (unclustered points)
      if (!map.getLayer(layerId)) {
        map.addLayer({
          id: layerId,
          type: 'circle',
          source: sourceId,
          filter: ['!', ['has', 'point_count']], // Only show unclustered points
          paint: {
            // Size based on damage - larger for visibility
            'circle-radius': [
              'interpolate',
              ['linear'],
              ['get', 'Wind_Loss'],
              0,
              7,
              10000,
              9,
              50000,
              11,
              100000,
              14,
            ],
            // Color by damage severity - using theme colors
            'circle-color': colorExpression,
            // Reduced opacity for better integration with regional context
            'circle-opacity': 0.9,
            'circle-stroke-width': 2.5,
            'circle-stroke-color': '#ffffff',
            // Softer stroke for less visual competition
            'circle-stroke-opacity': 0.85,
          },
        }); // On top: under the first symbol layer put it beneath the area shading
      }

      // Add event listeners
      map.on('click', layerId, handleClick);
      map.on('mouseenter', layerId, handleMouseEnter);
      map.on('mouseleave', layerId, handleMouseLeave);
      map.on('click', clusterLayerId, handleClusterClick);
      map.on('mouseenter', clusterLayerId, handleMouseEnter);
      map.on('mouseleave', clusterLayerId, handleMouseLeave);

      // Apply current visibility immediately to avoid style-load race.
      const visibility = visible ? 'visible' : 'none';
      [layerId, clusterLayerId, clusterCountLayerId].forEach(id => {
        if (map.getLayer(id)) {
          map.setLayoutProperty(id, 'visibility', visibility);
        }
      });
    };

    const stopWaiting = whenStyleReady(map, addLayers);

    // Cleanup on unmount or style change
    return () => {
      // Check if map still exists before cleanup
      stopWaiting();
      if (!map || !map.getStyle()) return;

      try {
        // Remove event listeners
        map.off('click', layerId, handleClick);
        map.off('mouseenter', layerId, handleMouseEnter);
        map.off('mouseleave', layerId, handleMouseLeave);
        map.off('click', clusterLayerId, handleClusterClick);
        map.off('mouseenter', clusterLayerId, handleMouseEnter);
        map.off('mouseleave', clusterLayerId, handleMouseLeave);

        // Remove layers
        if (map.getLayer(layerId)) {
          map.removeLayer(layerId);
        }
        if (map.getLayer(clusterLayerId)) {
          map.removeLayer(clusterLayerId);
        }
        if (map.getLayer(clusterCountLayerId)) {
          map.removeLayer(clusterCountLayerId);
        }
        // Remove source
        if (map.getSource(sourceId)) {
          map.removeSource(sourceId);
        }
      } catch (_e) {
        // Silently ignore cleanup errors when map is destroyed
      }
    };
  }, [map, styleChangeCounter, visible, data, thresholds, currencyPopup]); // Re-run if thresholds change

  // Effect 2: Update data in existing source when data changes
  // This avoids recreating layers/sources and eliminates flicker
  useEffect(() => {
    if (!map || !data) return;

    const applyData = () => {
      const source = map.getSource(sourceId) as maplibregl.GeoJSONSource | undefined;
      if (source && source.setData) {
        // Update the existing source with new data - much faster than recreating
        source.setData(asPointFeatures(data as GeoJSON.FeatureCollection));
      }
    };

    return whenStyleReady(map, applyData);
  }, [map, data]); // Only depend on map and data

  // Effect 3: Handle visibility changes
  useEffect(() => {
    if (!map) return;

    return whenStyleReady(map, () => {
      const visibility = visible ? 'visible' : 'none';
      [layerId, clusterLayerId, clusterCountLayerId].forEach(id => {
        if (map.getLayer(id)) {
          map.setLayoutProperty(id, 'visibility', visibility);
        }
      });
    });
  }, [map, visible]); // Only depend on map and visible

  return null;
}
