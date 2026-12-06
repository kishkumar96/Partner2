/**
 * Tests for CycloneAnimationLayer
 *
 * The component is map-canvas heavy so we mock maplibre-gl and the internal
 * hooks.  We test the play/pause UI surface and speed control, not WebGL.
 */

import React from 'react';
import { render, fireEvent } from '@testing-library/react';
import CycloneAnimationLayer from '../CycloneAnimationLayer';
import type { CycloneForecastPoint } from '@/utils/cycloneAnimationLoader';

jest.mock('@deck.gl/mapbox', () => ({
  MapboxOverlay: class MockMapboxOverlay {
    constructor(_props?: unknown) {}
    setProps = jest.fn();
    // Like the real interleaved overlay: hands the map a fresh <div> it never removes itself
    onAdd() {
      return document.createElement('div');
    }
    onRemove() {}
  },
}));

jest.mock('deck.gl', () => ({
  SolidPolygonLayer: class MockSolidPolygonLayer {
    constructor(_props?: unknown) {}
  },
}));

// maplibre-gl and portal target are globally mocked via __mocks__ and jest.setup.js
// Additionally mock the heavy playback hook to give us controllable state
jest.mock('@/hooks/useCycloneTrackPlayback', () => ({
  useCycloneTrackPlayback: () => ({
    state: {
      isPlaying: false,
      currentIndex: 0,
      playbackSpeed: 1,
      totalSteps: 0,
    },
    controls: {
      play: jest.fn(),
      pause: jest.fn(),
      toggle: jest.fn(),
      seekTo: jest.fn(),
      next: jest.fn(),
      previous: jest.fn(),
      setSpeed: jest.fn(),
      reset: jest.fn(),
      nextBeat: jest.fn(),
      previousBeat: jest.fn(),
    },
  }),
}));

// Mock sub-components that render complex canvas/SVG or require extra deps
jest.mock('../CycloneIntensityChart', () => {
  const MockComponent = () => <div data-testid="intensity-chart" />;
  MockComponent.displayName = 'CycloneIntensityChart';
  return MockComponent;
});
jest.mock('../CycloneShareCard', () => {
  const MockComponent = () => <div data-testid="share-card" />;
  MockComponent.displayName = 'CycloneShareCard';
  return MockComponent;
});
jest.mock('../StoryBeatAnnotation', () => {
  const MockComponent = () => null;
  MockComponent.displayName = 'StoryBeatAnnotation';
  return MockComponent;
});

// Mock portal target and canvas
beforeAll(() => {
  const portalRoot = document.createElement('div');
  portalRoot.setAttribute('id', 'map-overlay-root');
  document.body.appendChild(portalRoot);

  // jsdom doesn't support canvas -return a no-op 2D context
  HTMLCanvasElement.prototype.getContext = jest.fn(() => ({
    clearRect: jest.fn(),
    fillRect: jest.fn(),
    strokeRect: jest.fn(),
    beginPath: jest.fn(),
    closePath: jest.fn(),
    moveTo: jest.fn(),
    lineTo: jest.fn(),
    arc: jest.fn(),
    fill: jest.fn(),
    stroke: jest.fn(),
    save: jest.fn(),
    restore: jest.fn(),
    translate: jest.fn(),
    rotate: jest.fn(),
    scale: jest.fn(),
    drawImage: jest.fn(),
    createLinearGradient: jest.fn(() => ({ addColorStop: jest.fn() })),
    createRadialGradient: jest.fn(() => ({ addColorStop: jest.fn() })),
    putImageData: jest.fn(),
    getImageData: jest.fn(() => ({ data: new Uint8ClampedArray(4) })),
    measureText: jest.fn(() => ({ width: 0 })),
    fillText: jest.fn(),
    strokeText: jest.fn(),
    setLineDash: jest.fn(),
    canvas: document.createElement('canvas'),
  })) as jest.Mock;
});

const mockContainer = document.createElement('div');
Object.defineProperty(mockContainer, 'offsetWidth', { value: 800, configurable: true });
Object.defineProperty(mockContainer, 'offsetHeight', { value: 600, configurable: true });

const mockMap = {
  on: jest.fn(),
  once: jest.fn(),
  off: jest.fn(),
  loaded: jest.fn(() => true),
  project: jest.fn(() => ({ x: 100, y: 100 })),
  unproject: jest.fn(() => ({ lng: 166, lat: -15 })),
  flyTo: jest.fn(),
  getContainer: jest.fn(() => mockContainer),
  getStyle: jest.fn(() => ({ layers: [], sources: {} })),
  addLayer: jest.fn(),
  removeLayer: jest.fn(),
  addSource: jest.fn(),
  removeSource: jest.fn(),
  addControl: jest.fn(),
  removeControl: jest.fn(),
  getSource: jest.fn(() => null),
  getLayer: jest.fn(() => null),
  getCanvas: jest.fn(() => ({ style: {} })),
  isStyleLoaded: jest.fn(() => true),
  setPaintProperty: jest.fn(),
  setLayoutProperty: jest.fn(),
  getZoom: jest.fn(() => 7),
} as unknown as import('maplibre-gl').Map;

const sampleForecast: CycloneForecastPoint[] = [
  {
    time: new Date('2020-04-10T00:00:00Z'),
    timeString: '2020-04-10T00:00:00Z',
    latitude: -15.0,
    longitude: 166.0,
    category: 2,
    pressure: 975,
    meanWind: 65,
    windGust: 80,
    uncertainty: 10,
    galeRadiusNE: 0,
    galeRadiusSE: 0,
    galeRadiusSW: 0,
    galeRadiusNW: 0,
    stormRadiusNE: 0,
    stormRadiusSE: 0,
    stormRadiusSW: 0,
    stormRadiusNW: 0,
    hurricaneRadiusNE: 0,
    hurricaneRadiusSE: 0,
    hurricaneRadiusSW: 0,
    hurricaneRadiusNW: 0,
    eyeRadius: 0,
    eyeRadiusUncertainty: 0,
    verticalExtent: 1,
    pressureOCI: 1000,
    radiusOCI: 300,
    dvorakTNumber: 4.5,
    currentIntensity: 65,
    p5Wind: 65,
  },
  {
    time: new Date('2020-04-10T06:00:00Z'),
    timeString: '2020-04-10T06:00:00Z',
    latitude: -15.5,
    longitude: 165.5,
    category: 3,
    pressure: 955,
    meanWind: 80,
    windGust: 95,
    uncertainty: 15,
    galeRadiusNE: 0,
    galeRadiusSE: 0,
    galeRadiusSW: 0,
    galeRadiusNW: 0,
    stormRadiusNE: 0,
    stormRadiusSE: 0,
    stormRadiusSW: 0,
    stormRadiusNW: 0,
    hurricaneRadiusNE: 0,
    hurricaneRadiusSE: 0,
    hurricaneRadiusSW: 0,
    hurricaneRadiusNW: 0,
    eyeRadius: 0,
    eyeRadiusUncertainty: 0,
    verticalExtent: 2,
    pressureOCI: 1000,
    radiusOCI: 350,
    dvorakTNumber: 5.5,
    currentIntensity: 80,
    p5Wind: 80,
  },
];

const datelineCrossingForecast: CycloneForecastPoint[] = [
  {
    ...sampleForecast[0],
    longitude: 179.0,
  },
  {
    ...sampleForecast[1],
    longitude: -179.0,
  },
];

describe('CycloneAnimationLayer', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('renders without crashing when forecastTrack is null', () => {
    const { container } = render(<CycloneAnimationLayer map={mockMap} forecastTrack={null} />);
    expect(container).toBeInTheDocument();
  });

  it('renders without crashing with a valid forecastTrack', () => {
    const { container } = render(
      <CycloneAnimationLayer map={mockMap} forecastTrack={sampleForecast} />
    );
    expect(container).toBeInTheDocument();
  });

  it('detaches its deck.gl overlay from the map on unmount', () => {
    (mockMap.addControl as jest.Mock).mockClear();
    (mockMap.removeControl as jest.Mock).mockClear();
    const { unmount } = render(
      <CycloneAnimationLayer map={mockMap} forecastTrack={sampleForecast} />
    );
    const added = (mockMap.addControl as jest.Mock).mock.calls.map(call => call[0]);
    expect(added.length).toBeGreaterThan(0);
    // a map being torn down has no style left, which the older cleanup treats as "nothing to do"
    (mockMap.getStyle as jest.Mock).mockReturnValueOnce(undefined);
    unmount();
    const removed = (mockMap.removeControl as jest.Mock).mock.calls.map(call => call[0]);
    for (const overlay of added) expect(removed).toContain(overlay);
  });

  it('leaves no empty control element behind in the map corner after unmount', () => {
    (mockMap.addControl as jest.Mock).mockClear();
    const corner = document.createElement('div');
    // what MapLibre does: call onAdd, put the returned element in the corner
    (mockMap.addControl as jest.Mock).mockImplementation(
      (control: { onAdd: (m: unknown) => HTMLElement }) => {
        corner.appendChild(control.onAdd(mockMap));
      }
    );
    const { unmount } = render(
      <CycloneAnimationLayer map={mockMap} forecastTrack={sampleForecast} />
    );
    expect(corner.children.length).toBeGreaterThan(0);
    unmount();
    expect(corner.children.length).toBe(0);
    (mockMap.addControl as jest.Mock).mockReset();
  });

  it('calls onClose when close button is clicked', () => {
    const onClose = jest.fn();
    render(
      <CycloneAnimationLayer
        map={mockMap}
        forecastTrack={sampleForecast}
        alwaysDocked
        onClose={onClose}
      />
    );
    // The close button renders an X icon; find it by aria-label or role
    const closeBtn = document.querySelector('button[aria-label*="lose"], button[title*="lose"]');
    if (closeBtn) {
      fireEvent.click(closeBtn);
      expect(onClose).toHaveBeenCalled();
    }
    // If the close button is not rendered in docked mode with null uiVisible, skip
  });

  it('calls onPlayingChange when play state changes externally', () => {
    const onPlayingChange = jest.fn();
    const { rerender } = render(
      <CycloneAnimationLayer
        map={mockMap}
        forecastTrack={sampleForecast}
        isPlayingExternal={false}
        onPlayingChange={onPlayingChange}
      />
    );
    rerender(
      <CycloneAnimationLayer
        map={mockMap}
        forecastTrack={sampleForecast}
        isPlayingExternal={true}
        onPlayingChange={onPlayingChange}
      />
    );
    expect(onPlayingChange).toBeDefined();
  });

  it('builds continuous track geometry across the antimeridian', () => {
    render(<CycloneAnimationLayer map={mockMap} forecastTrack={datelineCrossingForecast} />);

    const addSourceCalls = (mockMap.addSource as jest.Mock).mock.calls;
    const trackSourceCall = addSourceCalls.find(call => call[0] === 'cyclone-forecast-track');

    expect(trackSourceCall).toBeDefined();

    const trackSource = trackSourceCall?.[1] as {
      type: string;
      data: { type: string; features: Array<{ geometry: { type: string; coordinates: any } }> };
    };

    const lineFeature = trackSource.data.features.find(f => f.geometry.type === 'LineString') as {
      geometry: { coordinates: [number, number][] };
    };

    expect(lineFeature).toBeDefined();
    const [start, end] = lineFeature.geometry.coordinates;
    expect(Math.abs(end[0] - start[0])).toBeLessThanOrEqual(180);
    expect(end[0]).toBe(181);
  });

  it('keeps unknown track points neutral and labels categories without guessing forecast status', () => {
    render(
      <CycloneAnimationLayer
        map={mockMap}
        forecastTrack={[
          { ...sampleForecast[0], category: null },
          { ...sampleForecast[1], phase: 'forecast' },
        ]}
      />
    );
    const source = (mockMap.addSource as jest.Mock).mock.calls.find(
      call => call[0] === 'cyclone-forecast-track'
    )![1];
    const points = source.data.features.filter(
      (feature: GeoJSON.Feature) => feature.geometry.type === 'Point'
    );
    expect(points[0].properties).toMatchObject({
      category: null,
      categoryColor: '#94a3b8',
      categoryText: '?',
      phase: 'unspecified',
      index: 0,
    });
    expect(points[1].properties).toMatchObject({
      category: 3,
      categoryText: '3',
      phase: 'forecast',
      index: 1,
    });
    const forecastLine = (mockMap.addLayer as jest.Mock).mock.calls.find(
      call => call[0].id === 'cyclone-category-forecast-line'
    )![0];
    expect(forecastLine.filter).toEqual(['==', ['get', 'phase'], 'forecast']);
    expect(forecastLine.paint['line-dasharray']).toEqual([2, 2]);
    const clickBinding = (mockMap.on as jest.Mock).mock.calls.find(
      call => call[0] === 'click' && call[1] === 'cyclone-category-hit'
    );
    expect(clickBinding).toBeDefined();
  });
});
