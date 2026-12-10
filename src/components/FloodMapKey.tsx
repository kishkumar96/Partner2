'use client';

import { useRef, useState } from 'react';
import { depthScaleGradient, noColourText } from './ZarrDepthLegend';
import { DEPTH_RAMP_MAX_M } from '@/utils/hazardZarr';
import { hazardZarrLayersOn, scenarioFloodAreas } from '@/utils/hazardZarrMapLayer';
import type { FloodArea } from '@/utils/floodAreas';

export interface FloodKeyMap {
  getLayer(id: string): unknown;
  getLayoutProperty(layerId: string, name: string): unknown;
  fitBounds(bounds: FloodArea, options: object): unknown;
}

interface FloodMapKeyProps {
  map: FloodKeyMap;
  /** Changes with the scenario, so the stepping starts again */
  scenarioKey: string;
  /** Water shallower than this is not painted (the flood-depth products: 0.1 m) */
  shallowestShownM?: number | null;
}

const TICKS = Array.from({ length: DEPTH_RAMP_MAX_M + 1 }, (_, metres) => metres);

/**
 * The key to the flood depths on the map, and a way to get close enough to see them: at island scale
 * a strip of water a few cells wide is narrower than a screen pixel.
 */
export default function FloodMapKey({ map, scenarioKey, shallowestShownM }: FloodMapKeyProps) {
  const [step, setStep] = useState<{ key: string; at: number; of: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ key: string; text: string } | null>(null);
  const areas = useRef<{ key: string; list: FloodArea[] } | null>(null);

  const zoomToFlooding = async () => {
    const shown = hazardZarrLayersOn(map).filter(
      ({ layerId }) =>
        Boolean(map.getLayer(layerId)) && map.getLayoutProperty(layerId, 'visibility') !== 'none'
    );
    const top = shown[shown.length - 1];
    if (!top) {
      setMessage({ key: scenarioKey, text: 'The flood layer is not on the map yet.' });
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      if (areas.current?.key !== top.layerId) {
        const list = await scenarioFloodAreas(top.scenario);
        areas.current = { key: top.layerId, list };
      }
      const { list } = areas.current;
      if (list.length === 0) {
        setMessage({ key: scenarioKey, text: 'No flooding is modelled in this scenario.' });
        return;
      }
      const at = step?.key === scenarioKey ? (step.at + 1) % list.length : 0;
      map.fitBounds(list[at], { padding: 60, maxZoom: 15.5, duration: 800 });
      setStep({ key: scenarioKey, at, of: list.length });
    } catch (error) {
      console.warn('Could not find the flooded areas of this scenario.', error);
      setMessage({ key: scenarioKey, text: 'Could not read the flood depths. Try again.' });
    } finally {
      setBusy(false);
    }
  };

  const current = step?.key === scenarioKey ? step : null;

  return (
    <div
      className="absolute bottom-12 left-3 z-[24] w-40 sm:w-56 rounded-lg border border-blue-500/40 bg-slate-900/90 px-3 py-2 text-xs text-slate-200 shadow-lg backdrop-blur"
      data-testid="flood-map-key"
    >
      <div className="font-semibold">Flood depth (m)</div>
      <div
        role="img"
        aria-label="Flood depth colour scale: cyan-blue at 0 metres, through blue to purple at 5 metres and deeper"
        className="mt-1 h-3 rounded border border-white/10"
        style={{ background: depthScaleGradient() }}
      />
      <div className="flex justify-between font-mono text-[10px] text-slate-300" aria-hidden="true">
        {TICKS.map(metres => (
          <span key={metres}>{metres === DEPTH_RAMP_MAX_M ? `${metres}+` : metres}</span>
        ))}
      </div>
      <p className="mt-1 hidden text-[10px] text-slate-400 sm:block">
        {noColourText(shallowestShownM)} Click the map for a depth.
      </p>
      <button
        type="button"
        onClick={() => void zoomToFlooding()}
        disabled={busy}
        className="mt-1 sm:mt-2 w-full rounded border border-blue-400/50 px-2 py-1.5 font-semibold text-blue-200 hover:bg-blue-500/20 disabled:opacity-60"
      >
        {busy ? 'Finding flooding…' : current ? 'Next flooded area' : 'Zoom to flooding'}
      </button>
      <p role="status" className="text-[10px] text-slate-400">
        {message?.key === scenarioKey
          ? message.text
          : current
            ? `Area ${current.at + 1} of ${current.of}, most flooded cells first.`
            : ''}
      </p>
    </div>
  );
}
