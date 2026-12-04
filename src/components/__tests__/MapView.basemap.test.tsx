/**
 * Changing the basemap replaces the map. No layer component may start work on one already removed:
 * that crashed the whole dashboard.
 */
import { act, render } from '@testing-library/react';
import { useEffect } from 'react';
import MapView from '../MapView';

type FakeMap = { removed: boolean; style: string; handlers: Record<string, () => void> };

const maps: FakeMap[] = [];
const startedOnRemovedMap = jest.fn();
let latestMap: FakeMap | null = null;

jest.mock('../CycloneAnimationLayer', () => () => null);
jest.mock('../RealDataLayers', () => () => null);
jest.mock('../RegionalImpactsLayer', () => () => null);
jest.mock('../DamagedRoadsLayer', () => () => null);
jest.mock('../PacificEezLayer', () => () => null);
jest.mock('../DamagedBuildingsLayer', () => {
  const Probe = ({ map }: { map: FakeMap }) => {
    useEffect(() => {
      latestMap = map;
      if (map.removed) startedOnRemovedMap();
    }, [map]);
    return null;
  };
  // the real component is keyed by basemap, so it restarts when the basemap changes
  return Probe;
});

jest.mock('maplibre-gl', () => ({
  Map: jest.fn(({ style }: { style: string }) => {
    const map = {
      removed: false,
      style,
      handlers: {} as Record<string, () => void>,
      on: jest.fn((type: string, handler: () => void) => {
        map.handlers[type] = handler;
      }),
      off: jest.fn(),
      once: jest.fn(),
      remove: jest.fn(() => {
        map.removed = true;
      }),
      addControl: jest.fn(),
      addLayer: jest.fn(),
      addSource: jest.fn(),
      getSource: jest.fn(),
      getLayer: jest.fn(),
      getStyle: jest.fn(() => ({ layers: [] })),
      isStyleLoaded: jest.fn(() => false),
      moveLayer: jest.fn(),
      setStyle: jest.fn(),
      flyTo: jest.fn(),
      easeTo: jest.fn(),
      getCenter: () => ({ lng: 167.4, lat: -16.06 }),
      getZoom: () => 12,
      getBearing: () => 0,
      getPitch: () => 0,
    };
    maps.push(map);
    return map;
  }),
  NavigationControl: jest.fn(),
  ScaleControl: jest.fn(),
  FullscreenControl: jest.fn(),
}));

const view = (basemapStyle: string) => (
  <MapView
    events={[]}
    hazards={[]}
    filters={{
      selectedHazards: [],
      selectedSectors: [],
      selectedEvents: [],
      dateRange: { start: '', end: '' },
      aggregationLevel: 'district',
    }}
    basemapStyle={basemapStyle}
  />
);

it('hands layers only a live map across a basemap change, and keeps the view', () => {
  const { rerender } = render(view('https://example.org/light.json'));
  act(() => maps.at(-1)!.handlers.load?.());
  rerender(view('https://example.org/dark.json'));
  act(() => maps.at(-1)!.handlers.load?.());

  expect(startedOnRemovedMap).not.toHaveBeenCalled();
  expect(maps.map(m => m.style)).toEqual([
    'https://example.org/light.json',
    'https://example.org/dark.json',
  ]);
  expect(maps[0].removed).toBe(true);
  expect(latestMap).toBe(maps[1]);
  const options = (jest.requireMock('maplibre-gl').Map as jest.Mock).mock.calls[1][0];
  expect([options.center, options.zoom]).toEqual([[167.4, -16.06], 12]);
});
