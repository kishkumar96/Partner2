/**
 * A link is external input (TD-018). Each parameter has a type, a range and a fallback; anything else is ignored,
 * recorded in `issues`, and never reaches MapLibre, deck.gl, an API query or a calculation as NaN, Infinity or
 * an arbitrary string.
 */
import { deserializeMapState, inspectMapState, serializeMapState } from '../urlState';
import { BASEMAP_STYLES } from '../basemaps';
import { advisoryPin, parseAdvisoryPin } from '../advisoryLink';

const inspect = (query: string) => inspectMapState(new URLSearchParams(query));
const read = (query: string) => inspect(query).state;
const refused = (query: string, param: string) =>
  inspect(query).issues.some(i => i.param === param);

describe('position and zoom', () => {
  it.each([
    ['lat=abc&lng=10', 'a word'],
    ['lat=200&lng=10', 'out of range'],
    ['lat=-90.0001&lng=10', 'just out of range'],
    ['lat=10&lng=181', 'longitude out of range'],
    ['lat=10&lng=NaN', 'NaN'],
    ['lat=Infinity&lng=10', 'Infinity'],
    ['lat=-Infinity&lng=10', '-Infinity'],
    ['lat=12abc&lng=10', 'partly numeric (parseFloat would read 12)'],
    ['lat=1e2&lng=10', 'exponential notation'],
    ['lat=0x10&lng=10', 'hexadecimal'],
    ['lat=1,5&lng=10', 'a decimal comma'],
    ['lat=&lng=10', 'empty'],
    ['lat=10', 'longitude missing'],
    ['lng=10', 'latitude missing'],
  ])('ignores the position for %s (%s), recording why', query => {
    expect(read(query).center).toBeUndefined();
    expect(inspect(query).issues.length).toBeGreaterThan(0);
  });

  it.each([
    ['lat=-90&lng=-180', -90, -180],
    ['lat=90&lng=180', 90, 180],
    ['lat=0&lng=0', 0, 0],
    ['lat=-21.2367&lng=-159.7777', -21.2367, -159.7777],
    ['lat=-0.5&lng=+10', -0.5, 10],
    ['lat=.5&lng=5.', 0.5, 5],
  ])('reads %s as a position', (query, lat, lng) => {
    expect(read(query).center).toEqual({ lat, lng });
  });

  it.each([
    ['zoom=Infinity'],
    ['zoom=-1'],
    ['zoom=23'],
    ['zoom=abc'],
    ['zoom=1e1'],
    ['zoom=10px'],
    ['zoom='],
  ])('ignores %s and leaves the supported default zoom', query => {
    expect(read(query).zoom).toBeUndefined();
    expect(refused(query, 'zoom')).toBe(true);
  });

  it.each([
    ['zoom=0', 0],
    ['zoom=11.5', 11.5],
    ['zoom=22', 22],
  ])('reads %s', (query, zoom) => {
    expect(read(query).zoom).toBe(zoom);
  });

  it('never yields a value that is not a finite number, whatever the link says', () => {
    const nasty =
      'lat=NaN&lng=Infinity&zoom=-Infinity&cyclone=NaN&hazProduct=tc&hazSlr=NaN&hazRp=Infinity';
    const state = read(nasty);
    for (const value of [
      state.center?.lat,
      state.center?.lng,
      state.zoom,
      state.cycloneIndex,
      state.hazardScenarioSlr,
      state.hazardScenarioReturnPeriod,
    ]) {
      expect(value === undefined || Number.isFinite(value)).toBe(true);
    }
  });
});

describe('repeated and empty parameters', () => {
  it('ignores a repeated parameter entirely: which one was meant is not known', () => {
    expect(read('lat=1&lat=2&lng=3').center).toBeUndefined();
    expect(read('zoom=5&zoom=6').zoom).toBeUndefined();
    expect(read('mode=event&mode=planning').viewMode).toBeUndefined();
    expect(read('advisory=34&advisory=35').advisory).toBeUndefined();
    expect(inspect('zoom=5&zoom=6').issues).toContainEqual({
      param: 'zoom',
      value: '5 | 6',
      reason: 'repeated',
    });
  });

  it('ignores an empty parameter', () => {
    expect(read('mode=&advisory=&region=&hazards=').viewMode).toBeUndefined();
    expect(read('advisory=').advisory).toBeUndefined();
    expect(refused('advisory=', 'advisory')).toBe(true);
  });
});

describe('the advisory parameter', () => {
  it.each([['34'], ['abc'], ['run_34-b'], ['2026111818_Xavier'], ['A'], ['x'.repeat(40)]])(
    '%s is a valid identifier',
    value => {
      expect(read(`advisory=${value}`).advisory).toBe(value);
      expect(parseAdvisoryPin(value)).toBe(value);
    }
  );

  it.each([
    ['-5'],
    ['-'],
    ['_x'],
    ['../etc'],
    ['<script>'],
    ['34;drop'],
    ['a b'],
    ['x'.repeat(41)],
    ['%00'],
    ['0x'.repeat(30)],
  ])(
    '%s is not, and is refused with a reason (so the page can say the default advisory is shown instead)',
    value => {
      const query = `advisory=${encodeURIComponent(value)}`;
      expect(read(query).advisory).toBeUndefined();
      expect(refused(query, 'advisory')).toBe(true);
    }
  );

  it('does not read an unknown but well-formed id as an error: it is looked up, and the page says when it is not found', () => {
    expect(read('advisory=99999').advisory).toBe('99999');
    expect(inspect('advisory=99999').issues).toEqual([]);
  });

  it('writes the pinned advisory only when it is a valid identifier', () => {
    expect(advisoryPin({ isForecast: true, forecastRunId: '34' })).toBe('34');
    expect(advisoryPin({ isForecast: true, forecastRunId: '-5' })).toBeUndefined();
  });
});

describe('words, flags and dates', () => {
  it('uses the documented default for a flag that is not exactly "true"', () => {
    for (const bad of ['invalid', 'TRUE', '1', 'yes', 'on', ' true x']) {
      const state = read(
        `map=${encodeURIComponent(bad)}&filters=${encodeURIComponent(bad)}&summary=${encodeURIComponent(bad)}&story=${encodeURIComponent(bad)}`
      );
      expect(state.showMapControls).toBeUndefined();
      expect(state.showFilters).toBeUndefined();
      expect(state.showSummary).toBeUndefined();
      expect(state.storyMode).toBeUndefined();
    }
    expect(refused('map=invalid', 'map')).toBe(true);
    const on = read('map=true&filters=true&summary=true&story=true');
    expect(on).toMatchObject({
      showMapControls: true,
      showFilters: true,
      showSummary: true,
      storyMode: true,
    });
  });

  it('ignores a word outside the allowed set', () => {
    expect(read('agg=galaxy&style=neon&mode=party&panel=filters').aggregation).toBeUndefined();
    expect(read('mode=planning').viewMode).toBe('planning');
    expect(read('agg=province').aggregation).toBe('province');
    expect(read('style=wind').mapStyle).toBe('wind');
  });

  it('reads only real YYYY-MM-DD dates', () => {
    expect(read('dateStart=2026-11-18&dateEnd=2026-11-30')).toMatchObject({
      dateStart: '2026-11-18',
      dateEnd: '2026-11-30',
    });
    for (const bad of [
      '2026-13-01',
      '2026-02-30',
      '18-11-2026',
      '2026-11-18T00:00:00Z',
      'tomorrow',
      '2026-1-1',
    ]) {
      expect(read(`dateStart=${bad}`).dateStart).toBeUndefined();
      expect(refused(`dateStart=${bad}`, 'dateStart')).toBe(true);
    }
  });

  it('reads the cyclone index as a whole number only', () => {
    expect(read('cyclone=12').cycloneIndex).toBe(12);
    for (const bad of ['-1', '1.5', '1e2', 'abc', '12abc', '999999999']) {
      expect(read(`cyclone=${bad}`).cycloneIndex).toBeUndefined();
    }
  });
});

describe('text, lists and the basemap', () => {
  it('drops list items that are not plain text, and caps the list', () => {
    expect(read('hazards=cyclone,<script>,flood').hazards).toEqual(['cyclone', 'flood']);
    expect(refused('hazards=cyclone,<script>', 'hazards')).toBe(true);
    const many = Array.from({ length: 80 }, (_, i) => `h${i}`).join(',');
    expect(read(`hazards=${many}`).hazards).toHaveLength(50);
    expect(read(`hazards=${'x'.repeat(101)}`).hazards).toBeUndefined();
  });

  it('refuses a region name with markup or control characters', () => {
    expect(read('region=Pukapuka').region).toBe('Pukapuka');
    expect(read(`region=${encodeURIComponent('<img src=x>')}`).region).toBeUndefined();
    expect(read('region=%00').region).toBeUndefined();
  });

  it('accepts a known basemap name or an https style address, and refuses everything else', () => {
    expect(read('basemap=dark').basemap).toBe(BASEMAP_STYLES.dark);
    expect(read(`basemap=${encodeURIComponent('https://example.org/style.json')}`).basemap).toBe(
      'https://example.org/style.json'
    );
    for (const bad of [
      'javascript:alert(1)',
      'data:text/html,x',
      'http://example.org/s.json',
      'ftp://x',
      '//example.org/s.json',
      'https://',
    ]) {
      expect(read(`basemap=${encodeURIComponent(bad)}`).basemap).toBeUndefined();
    }
    expect(read('basemap=%E0%A4%A').basemap).toBeUndefined(); // a malformed % escape does not throw
  });
});

describe('the hazard scenario', () => {
  it('ignores the whole scenario for an unknown product, rather than half of it', () => {
    const state = read('hazProduct=nonsense&hazSlr=0.5&hazRp=100&hazEvent=Event%201');
    expect(state.hazardScenarioProduct).toBeUndefined();
    expect(state.hazardScenarioSlr).toBeUndefined();
    expect(state.hazardScenarioReturnPeriod).toBeUndefined();
    expect(state.hazardScenarioEvent).toBeUndefined();
  });

  it('reads each known product', () => {
    for (const product of [
      'combined',
      'tc',
      'swell',
      'historical_tcs',
      'synthetic_tcs',
      'swell_driven',
    ]) {
      expect(read(`hazProduct=${product}`).hazardScenarioProduct).toBe(product);
    }
  });

  it('keeps SLR 0 (a real choice) and refuses a negative or huge one', () => {
    expect(read('hazProduct=tc&hazSlr=0').hazardScenarioSlr).toBe(0);
    expect(read('hazProduct=tc&hazSlr=10').hazardScenarioSlr).toBe(10);
    expect(read('hazProduct=tc&hazSlr=-0.5').hazardScenarioSlr).toBeUndefined();
    expect(read('hazProduct=tc&hazSlr=11').hazardScenarioSlr).toBeUndefined();
  });
});

describe('a link the app wrote is always accepted as written', () => {
  it('round-trips a full state with no issues', () => {
    const written = serializeMapState({
      center: { lat: -21.2367, lng: -159.7777 },
      zoom: 11,
      region: 'Pukapuka',
      hazards: ['cyclone'],
      events: ['9-run-34'],
      advisory: '34',
      dateStart: '2026-11-01',
      layers: ['track'],
      cycloneIndex: 3,
      showSummary: true,
      viewMode: 'planning',
      hazardScenarioProduct: 'synthetic_tcs',
      hazardScenarioSlr: 0.5,
      hazardScenarioEvent: '005',
    });
    const result = inspectMapState(new URLSearchParams(written.toString()));
    expect(result.issues).toEqual([]);
    expect(result.state.advisory).toBe('34');
    expect(result.state.hazardScenarioEvent).toBe('005');
  });

  it('never writes NaN or Infinity into a link', () => {
    const written = serializeMapState({
      center: { lat: Number.NaN, lng: 1 },
      zoom: Infinity,
      hazardScenarioProduct: 'tc',
      hazardScenarioSlr: Number.NaN,
      hazardScenarioReturnPeriod: Infinity,
    }).toString();
    expect(written).not.toMatch(/NaN|Infinity/);
    expect(deserializeMapState(new URLSearchParams(written)).zoom).toBeUndefined();
  });
});

describe('the page cannot receive a bad value from any link', () => {
  it('a link made of nothing but garbage yields an empty state, and lists every refusal', () => {
    const garbage =
      'lat=abc&lng=NaN&zoom=Infinity&advisory=-5&map=invalid&mode=party&cyclone=1e9&dateEnd=soon&basemap=javascript%3Aalert(1)&hazProduct=zzz';
    const { state, issues } = inspect(garbage);
    expect(state).toEqual({});
    expect(issues.map(i => i.param).sort()).toEqual(
      [
        'advisory',
        'basemap',
        'cyclone',
        'dateEnd',
        'hazProduct',
        'lat',
        'lng',
        'map',
        'mode',
        'zoom',
      ].sort()
    );
  });

  it('never throws, whatever the query string is', () => {
    for (const q of [
      '%',
      '%%%',
      '=&=&',
      '&&&',
      'lat',
      '=',
      'a=b=c',
      `lat=${'9'.repeat(5000)}`,
      'basemap=%E0%A4%A',
      '\u0000=1',
    ]) {
      expect(() => inspectMapState(new URLSearchParams(q))).not.toThrow();
    }
  });
});
