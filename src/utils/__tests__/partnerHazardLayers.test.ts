/**
 * A country with two storms shows only the open storm's hazard layers.
 *
 * The shared API cannot list an event's hazards, so a hazard row names its event through its
 * `model_run`. Cook Islands has TC Meena (event 2, run 16) and TC Xavier (event 13, run 55); before
 * this, opening Xavier drew Meena's two wind layers on top of Xavier's.
 */
import type { EventRecord } from '@/data/eventRecords';
import { getLayersForCountry } from '@/data/realThreddsLayers';
import { buildPartnerHazardLayers } from '../realDataLoader';

const THREDDS = 'https://gemthreddshpc.spc.int/thredds/wms/POP/Partner2';
const caps = '?service=WMS&version=1.3.0&request=GetCapabilities';

const event = (id: string, name: string, runs: string[]): EventRecord => ({
  id,
  countryCode: 'CK',
  name,
  date: '2026-11-17',
  hazardId: 'tropical-cyclone',
  backendModelRunIds: runs,
  location: { lat: -10.9, lng: -165.8 },
  bbox: [-166.5, -14, -157, -8],
  source: 'partner_api',
});

const MEENA = event('2', 'Cyclone Meena', ['16']);
const XAVIER = event('13', 'Tropical Cyclone Xavier', ['55']);

const row = (id: number, title: string, path: string, run: number | null) => ({
  id,
  title,
  protocol: 'wms',
  url: `${THREDDS}/${path}${caps}`,
  hazard_type: title.includes('wind') ? 1 : 2,
  min: 0.1,
  max: 44,
  layer_name: 'Depth',
  style: 'default-scalar/x-Sst',
  country: 3,
  model_run: run,
});

const meenaWind1 = (run: number | null) =>
  row(3, 'TC Meena Wind Hazard', 'case_study2/ck/TC/Meena/_CK_subdomain_1_local_wind.nc', run);
const meenaWind2 = (run: number | null) =>
  row(
    4,
    'Tropical cyclone Meena wind 2',
    'case_study2/ck/TC/Meena/_CK_subdomain_2_local_wind.nc',
    run
  );
const xavierFlood = (run: number | null) =>
  row(12, 'TC Xavier PROVISIONAL coastal flood hazard', 'ck/TC/Xavier/north_merged.nc', run);
const xavierWind = (run: number | null) =>
  row(13, 'TC Xavier PROVISIONAL wind hazard', 'ck/TC/Xavier/local_wind.nc', run);

const linkedRows = [meenaWind1(16), meenaWind2(16), xavierFlood(55), xavierWind(55)];
const files = (layers: ReturnType<typeof buildPartnerHazardLayers>) =>
  layers.map(layer => layer.ncFile).sort();

describe('hazard layers of a country with two storms', () => {
  it("shows only Xavier's wind and flooding when Xavier is open", () => {
    const layers = buildPartnerHazardLayers('CK', linkedRows, [MEENA, XAVIER], '13');
    expect(files(layers)).toEqual(['local_wind.nc', 'north_merged.nc']);
    expect(layers.map(layer => layer.eventId)).toEqual(['13', '13']);
  });

  it("shows only Meena's wind when Meena is open", () => {
    const layers = buildPartnerHazardLayers('CK', linkedRows, [MEENA, XAVIER], '2');
    expect(files(layers)).toEqual([
      '_CK_subdomain_1_local_wind.nc',
      '_CK_subdomain_2_local_wind.nc',
    ]);
  });

  it('treats an event run’s layers as the event’s own, not as planning scenarios', () => {
    const layers = buildPartnerHazardLayers('CK', linkedRows, [MEENA, XAVIER], '13');
    expect(layers.every(layer => layer.hazardScenario === undefined)).toBe(true);
    // the post-disaster view draws them
    expect(files(getLayersForCountry('CK', layers, [], null, 'event'))).toEqual([
      'local_wind.nc',
      'north_merged.nc',
    ]);
  });

  it('keeps showing rows that name no run, for every event (the API before the runs are set)', () => {
    const rows = [meenaWind1(null), meenaWind2(null), xavierFlood(null), xavierWind(null)];
    expect(buildPartnerHazardLayers('CK', rows, [MEENA, XAVIER], '13')).toHaveLength(4);
  });

  it('keeps a run no event lists as a scenario of its own', () => {
    const [layer] = buildPartnerHazardLayers('CK', [xavierWind(99)], [MEENA, XAVIER], '13');
    expect(layer.hazardScenario).toMatchObject({
      product: 'rapid_impact_assessment',
      eventLabel: 'Run #99',
    });
    expect(layer.eventId).toBeUndefined();
  });

  it('shows every event’s layers when no event is open', () => {
    expect(buildPartnerHazardLayers('CK', linkedRows, [MEENA, XAVIER])).toHaveLength(4);
  });
});
