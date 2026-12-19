'use client';

import { useEffect, useState } from 'react';
import type { GeoJSONSource, Map as MapLibreMap } from 'maplibre-gl';
import { damagedAreaPoints } from '@/utils/damagedAreaPoints';
import { whenStyleReady } from '@/utils/whenStyleReady';

const SOURCE = 'damaged-area-points';
const RING = 'damaged-area-ring';
const LABEL = 'damaged-area-label';
/** Closer in than this the areas' own shading and the basemap's names do the job */
const MAX_ZOOM = 9;

function remove(map: MapLibreMap) {
  try {
    for (const layer of [LABEL, RING]) if (map.getLayer(layer)) map.removeLayer(layer);
    if (map.getSource(SOURCE)) map.removeSource(SOURCE);
  } catch {
    // The map or its style is already gone
  }
}

/** Rings and names for the hardest-hit areas in Post-disaster Assessment. */
export default function DamagedAreaLabels({
  map,
  areas,
}: {
  map: MapLibreMap | null;
  /** The shaded areas; null when loss is not what the map shows */
  areas: GeoJSON.FeatureCollection | null;
}) {
  const [farOut, setFarOut] = useState(false);
  const marked = damagedAreaPoints(areas).features.length > 0;
  useEffect(() => {
    if (!map || !marked) return;
    const update = () => setFarOut(map.getZoom() < MAX_ZOOM);
    update();
    map.on('zoomend', update);
    return () => {
      map.off('zoomend', update);
    };
  }, [map, marked]);

  useEffect(() => {
    if (!map) return;
    const data = damagedAreaPoints(areas);
    if (data.features.length === 0) return;
    const stop = whenStyleReady(map, () => {
      const source = map.getSource(SOURCE) as GeoJSONSource | undefined;
      if (source) {
        source.setData(data);
        return;
      }
      map.addSource(SOURCE, { type: 'geojson', data });
      map.addLayer({
        id: RING,
        type: 'circle',
        source: SOURCE,
        maxzoom: MAX_ZOOM,
        paint: {
          'circle-radius': 11,
          'circle-opacity': 0,
          'circle-stroke-color': '#7f1d1d',
          'circle-stroke-width': 2,
        },
      });
      if (!map.getStyle()?.glyphs) return;
      map.addLayer({
        id: LABEL,
        type: 'symbol',
        source: SOURCE,
        maxzoom: MAX_ZOOM,
        layout: {
          'text-field': ['get', 'label'],
          'text-font': ['Open Sans Bold', 'Arial Unicode MS Bold'],
          'text-size': 12,
          // tried on each side, so neighbouring atolls' names do not hide one another
          'text-variable-anchor': ['top', 'bottom', 'left', 'right'],
          'text-radial-offset': 1.3,
        },
        paint: { 'text-color': '#450a0a', 'text-halo-color': '#ffffff', 'text-halo-width': 1.8 },
      });
    });
    return () => {
      stop();
      remove(map);
    };
  }, [map, areas]);

  // Overlapping areas are skipped, so the rings are not a ranking
  return marked && farOut ? (
    <p className="pointer-events-none absolute left-2 top-2 z-[5] max-w-[16rem] rounded bg-slate-900/85 px-2 py-1 text-left text-[10px] leading-snug text-slate-200">
      Rings mark some of the hardest-hit areas. The table lists every area.
    </p>
  ) : null;
}
