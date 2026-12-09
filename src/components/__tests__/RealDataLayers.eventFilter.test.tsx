/**
 * Picking an API event in the event filter must not hide its country's hazard layers.
 *
 * The check that skips a country outside the selected events only knew the built-in placeholder
 * event (Cook Islands' `tc-ck-event`), so choosing TC Xavier (API event 13) there drew no wind or
 * flooding at all. The partner API's layers are already the selected event's when the data loads.
 */
import React from 'react';
import { act, render } from '@testing-library/react';
import RealDataLayers from '../RealDataLayers';
import { buildPartnerHazardLayers } from '@/utils/realDataLoader';

jest.mock('@/utils/cycloneAnimationLoader', () => ({
  loadCycloneForecastTrack: jest.fn().mockResolvedValue([]),
}));
jest.mock('@/utils/forecastCone', () => ({
  generateForecastCone: jest.fn().mockReturnValue({ type: 'FeatureCollection', features: [] }),
}));

const makeMap = () =>
  ({
    on: jest.fn(),
    off: jest.fn(),
    addLayer: jest.fn(),
    removeLayer: jest.fn(),
    addSource: jest.fn(),
    removeSource: jest.fn(),
    getSource: jest.fn(() => null),
    getLayer: jest.fn(() => null),
    getStyle: jest.fn(() => ({ layers: [] })),
    getCanvas: jest.fn(() => document.createElement('canvas')),
    getContainer: jest.fn(() => document.createElement('div')),
    getCenter: jest.fn(() => ({ lng: -165.8, lat: -10.9 })),
    isStyleLoaded: jest.fn(() => true),
    setPaintProperty: jest.fn(),
    setLayoutProperty: jest.fn(),
    getZoom: jest.fn(() => 11),
    once: jest.fn(),
    loaded: jest.fn(() => true),
  }) as unknown as { addSource: jest.Mock };

const xavierFlood = buildPartnerHazardLayers(
  'CK',
  [
    {
      id: 12,
      title: 'TC Xavier PROVISIONAL coastal flood hazard',
      protocol: 'wms',
      url: 'https://gemthreddshpc.spc.int/thredds/wms/POP/Partner2/ck/TC/Xavier/north_merged.nc?service=WMS',
      hazard_type: 2,
      min: 0,
      max: 1.7,
      layer_name: 'Depth',
      country: 3,
      model_run: 55,
    },
  ],
  [
    {
      id: '13',
      countryCode: 'CK',
      name: 'Tropical Cyclone Xavier',
      date: '2026-11-17',
      hazardId: 'tropical-cyclone',
      backendModelRunIds: ['55'],
      location: { lat: -10.9, lng: -165.8 },
      bbox: [-166.5, -14, -157, -8],
      source: 'partner_api',
    },
  ],
  '13'
);

const filtersFor = (selectedEvents: string[]) =>
  ({
    selectedHazards: [],
    selectedSectors: [],
    selectedEvents,
    dateRange: { start: '', end: '' },
    aggregationLevel: 'district',
  }) as never;

const settle = () => act(async () => new Promise(resolve => setTimeout(resolve, 150)));

beforeEach(() => {
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => jest.restoreAllMocks());

it.each([
  ['opened from the Assessment mode', []],
  ['picked in the event filter', ['13']],
])('draws TC Xavier’s flooding when Xavier is %s', async (_how, selectedEvents) => {
  const map = makeMap();
  render(
    <RealDataLayers
      map={map as never}
      countryCode="CK"
      visible
      filters={filtersFor(selectedEvents)}
      partnerHazardLayers={xavierFlood}
      dataReady
      hazardLayerMode="event"
      showInundationLayer
    />
  );
  await settle();
  const sources = map.addSource.mock.calls.map(call => call[0]);
  expect(sources).toContain('wms-partner-ck-12-flood');
});
