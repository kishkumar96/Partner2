import { getLayersForCountry, type RealWMSLayer } from '@/data/realThreddsLayers';
import { isThreddsLayer, threddsEnabled } from '../threddsSwitch';

/** TC16: one switch to stop every call to THREDDS once the layers read from Zarr */
describe('THREDDS switch', () => {
  afterEach(() => {
    delete process.env.NEXT_PUBLIC_THREDDS_ENABLED;
  });

  it('is on unless set to "false"', () => {
    expect(threddsEnabled()).toBe(true);
    process.env.NEXT_PUBLIC_THREDDS_ENABLED = 'false';
    expect(threddsEnabled()).toBe(false);
  });

  it('tells WMS layers from tile and Zarr layers', () => {
    expect(isThreddsLayer({})).toBe(true);
    expect(isThreddsLayer({ tileUrlTemplate: '/t/{z}/{x}/{y}.png' })).toBe(false);
    expect(isThreddsLayer({ zarrScenario: {} })).toBe(false);
  });

  it('lists no WMS layer once switched off, and keeps the Zarr ones', () => {
    const zarr = {
      id: 'z',
      countryCode: 'VU',
      name: 'Flood depth',
      zarrScenario: { storeUrl: 's', source: 'tc', slr: 0, selector: '10' },
    } as unknown as RealWMSLayer;
    const on = getLayersForCountry('VU', [zarr]);
    expect(on).toContain(zarr);
    const staticWms = getLayersForCountry('VU', []);
    expect(staticWms.some(isThreddsLayer)).toBe(true);

    process.env.NEXT_PUBLIC_THREDDS_ENABLED = 'false';
    expect(getLayersForCountry('VU', [zarr])).toEqual([zarr]);
    expect(getLayersForCountry('VU', [])).toEqual([]);
  });
});
