/**
 * A shared link must reproduce exactly what the sender saw, and a damaged or hostile link must not break the
 * page (TD-002, P1: state management and malformed input).
 */
import {
  buildShareableUrl,
  copyShareableUrl,
  deserializeMapState,
  getZoomToDataState,
  serializeMapState,
  type MapURLState,
} from '@/utils/urlState';
import { BASEMAP_STYLES } from '@/utils/basemaps';

const read = (query: string) => deserializeMapState(new URLSearchParams(query));
const roundTrip = (state: MapURLState) =>
  deserializeMapState(new URLSearchParams(serializeMapState(state).toString()));

describe('round trip: what is written is what is read back', () => {
  it('reproduces a full forecast view, including the pinned advisory and the selected storm', () => {
    const state: MapURLState = {
      center: { lat: -21.2367, lng: -159.7777 },
      zoom: 11,
      region: 'Pukapuka',
      hazards: ['cyclone', 'flood'],
      sectors: ['health'],
      events: ['9-run-34'],
      advisory: '34',
      dateStart: '2026-11-01',
      dateEnd: '2026-11-30',
      aggregation: 'province',
      layers: ['track', 'swaths'],
      mapStyle: 'wind',
      basemap: BASEMAP_STYLES.dark,
      cycloneIndex: 3,
      storyMode: true,
      showFilters: true,
      showMapControls: true,
      // Open is the default and is not written; closed is (TC14)
      showSummary: false,
      viewMode: 'event',
      mobilePanel: 'impacts',
      eezVisible: false,
      hazardScenarioProduct: 'synthetic_tcs',
      hazardScenarioSlr: 0.5,
      hazardScenarioReturnPeriod: 100,
      hazardScenarioEvent: 'Event 12',
    };
    expect(roundTrip(state)).toEqual(state);
  });

  it('rounds the map position to 4 decimals (about 11 m) and the zoom to 1, as written', () => {
    const back = roundTrip({ center: { lat: -21.23671234, lng: -159.77774321 }, zoom: 10.96 });
    expect(back.center).toEqual({ lat: -21.2367, lng: -159.7777 });
    expect(back.zoom).toBe(11);
  });

  it('writes nothing for defaults, so links stay short and older links still open the same view', () => {
    const params = serializeMapState({
      aggregation: 'district',
      mapStyle: 'loss',
      basemap: BASEMAP_STYLES.positron,
      cycloneIndex: 0,
      eezVisible: true,
      hazards: [],
      showFilters: false,
    });
    expect(params.toString()).toBe('');
    expect(read('')).toEqual({});
  });

  it('writes the scenario choice only when a product is chosen, with only the parts that are set', () => {
    expect(serializeMapState({ hazardScenarioSlr: 1 }).toString()).toBe('');
    const only = serializeMapState({ hazardScenarioProduct: 'tc', hazardScenarioReturnPeriod: 50 });
    expect(only.toString()).toBe('hazProduct=tc&hazRp=50');
    // a scenario with SLR 0 is a real choice and must survive (0 is not "absent")
    expect(roundTrip({ hazardScenarioProduct: 'tc', hazardScenarioSlr: 0 }).hazardScenarioSlr).toBe(
      0
    );
  });

  it('keeps a custom basemap address intact, and the three known ones as short names', () => {
    const custom = 'https://example.org/style.json?key=a b&x=1';
    expect(roundTrip({ basemap: custom }).basemap).toBe(custom);
    expect(serializeMapState({ basemap: BASEMAP_STYLES.voyager }).get('basemap')).toBe('voyager');
    expect(read('basemap=dark').basemap).toBe(BASEMAP_STYLES.dark);
  });
});

describe('a damaged or hostile link', () => {
  it('ignores values outside the allowed set instead of passing them on', () => {
    const state = read('agg=galaxy&style=neon&mode=party&panel=filters&eez=maybe');
    expect(state).toEqual({});
  });

  it('turns EEZ outlines off for off, 0 and false only', () => {
    for (const value of ['off', '0', 'false']) expect(read(`eez=${value}`).eezVisible).toBe(false);
    expect(read('eez=on').eezVisible).toBeUndefined();
  });

  it('takes an advisory pin only if it is a plain id, so nothing odd reaches a lookup', () => {
    expect(read('advisory=34').advisory).toBe('34');
    expect(read('advisory=run_34-b').advisory).toBe('run_34-b');
    for (const hostile of ['../x', '<script>', '34;drop', 'a b', '', 'x'.repeat(41)]) {
      expect(read(`advisory=${encodeURIComponent(hostile)}`).advisory).toBeUndefined();
    }
  });

  it('drops empty entries from lists', () => {
    expect(read('hazards=cyclone,,flood,').hazards).toEqual(['cyclone', 'flood']);
    expect(read('layers=,').layers).toBeUndefined(); // nothing usable in it
  });

  it('needs both lat and lng for a position', () => {
    expect(read('lat=1').center).toBeUndefined();
    expect(read('lng=1').center).toBeUndefined();
    expect(read('lat=1&lng=2').center).toEqual({ lat: 1, lng: 2 });
  });

  it('ignores a number that cannot be read instead of passing NaN on (TD-018; see urlState.validation.test.ts)', () => {
    const state = read('lat=north&lng=2&zoom=big&cyclone=x&hazProduct=tc&hazSlr=wet&hazRp=soon');
    expect(state.center).toBeUndefined(); // lat is unreadable, so no position at all
    expect(state.zoom).toBeUndefined();
    expect(state.cycloneIndex).toBeUndefined();
    expect(state.hazardScenarioSlr).toBeUndefined();
    expect(state.hazardScenarioReturnPeriod).toBeUndefined();
    expect(state.hazardScenarioProduct).toBe('tc');
  });

  it('reads a return period as a whole number of years only, and a scenario SLR as a decimal', () => {
    const state = read('hazProduct=tc&hazRp=100&hazSlr=0.25');
    expect(state.hazardScenarioReturnPeriod).toBe(100);
    expect(state.hazardScenarioSlr).toBe(0.25);
    expect(read('hazProduct=tc&hazRp=100.9').hazardScenarioReturnPeriod).toBeUndefined();
  });

  it('reads the flood-depth products of Vanuatu, Samoa and Tonga, MHWS included', () => {
    const state = read('hazProduct=coastal_flood&hazSlr=0.5&hazEvent=MHWS');
    expect(state.hazardScenarioProduct).toBe('coastal_flood');
    expect(state.hazardScenarioSlr).toBe(0.5);
    expect(state.hazardScenarioEvent).toBe('MHWS');
    expect(read('hazProduct=fluvial_flood&hazRp=50').hazardScenarioProduct).toBe('fluvial_flood');
  });
});

describe('sharing', () => {
  it('builds a link from the origin, path and state, and no "?" when there is no state', () => {
    expect(buildShareableUrl({}, '/cook-islands', 'https://host')).toBe(
      'https://host/cook-islands'
    );
    expect(buildShareableUrl({ advisory: '34' }, '/cook-islands', 'https://host/partner2')).toBe(
      'https://host/partner2/cook-islands?advisory=34'
    );
  });

  it('copies the link when the clipboard works, and says it could not when it does not', async () => {
    const writeText = jest.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    await expect(copyShareableUrl({ advisory: '34' }, '/x')).resolves.toBe(true);
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining('/x?advisory=34'));

    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    writeText.mockRejectedValueOnce(new Error('denied'));
    await expect(copyShareableUrl({}, '/x')).resolves.toBe(false);
    spy.mockRestore();

    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
    await expect(copyShareableUrl({}, '/x')).resolves.toBe(false);
  });

  it('zooms to a data type at street level with only that layer on', () => {
    expect(getZoomToDataState('roads', { lat: 1, lng: 2 })).toEqual({
      center: { lat: 1, lng: 2 },
      zoom: 14,
      layers: ['roads'],
      mapStyle: 'loss',
    });
  });
});

describe('panel state in a shared link', () => {
  it('keeps closed map controls closed', () => {
    const state = { showMapControls: false, showFilters: true };
    expect(roundTrip(state as MapURLState)).toMatchObject(state);
  });

  it('reads map=off, and still reads map=true', () => {
    expect(read('map=off').showMapControls).toBe(false);
    expect(read('map=true').showMapControls).toBe(true);
  });

  it('reads zoom 0 as a zoom, not as no zoom', () => {
    expect(read('lat=-10&lng=170&zoom=0').zoom).toBe(0);
  });
});
