import {
  buildShareableUrl,
  countryDefaultView,
  deserializeMapState,
  serializeMapState,
} from '../urlState';

/** TC14: links leave out what the page would do anyway */
describe('short links', () => {
  const vanuatu = countryDefaultView({ center: [167.9592, -16.3767], zoom: 6.4 });

  it('reads a country config centre as [lng, lat]', () => {
    expect(vanuatu).toEqual({ center: { lat: -16.3767, lng: 167.9592 }, zoom: 6.4 });
  });

  it('leaves out the position when the map is at the country opening view', () => {
    const params = serializeMapState(
      { center: { lat: -16.3801, lng: 167.955 }, zoom: 6.45, showSummary: true },
      { defaultView: vanuatu }
    );
    expect(params.toString()).toBe('');
  });

  it('keeps the position once the map has moved or zoomed', () => {
    const moved = serializeMapState(
      { center: { lat: -17.7, lng: 168.3 }, zoom: 6.4 },
      { defaultView: vanuatu }
    );
    expect(moved.get('lat')).toBe('-17.7000');
    const zoomed = serializeMapState({ center: vanuatu.center, zoom: 9 }, { defaultView: vanuatu });
    expect(zoomed.get('zoom')).toBe('9.0');
  });

  it('writes the summary only when it is closed, and still reads old "summary=true" links', () => {
    expect(serializeMapState({ showSummary: true }).has('summary')).toBe(false);
    expect(serializeMapState({ showSummary: false }).get('summary')).toBe('off');
    expect(deserializeMapState(new URLSearchParams('summary=off')).showSummary).toBe(false);
    expect(deserializeMapState(new URLSearchParams('summary=true')).showSummary).toBe(true);
    expect(deserializeMapState(new URLSearchParams('')).showSummary).toBeUndefined();
  });

  it('shares the example view from the task as a bare short link', () => {
    // Was /partner2/vanuatu?lat=-15.3767&lng=166.9592&zoom=7.0&basemap=dark&summary=true at its opening view
    const url = buildShareableUrl(
      {
        center: { lat: -15.3767, lng: 166.9592 },
        zoom: 7,
        basemap: 'https://basemaps.cartocdn.com/gl/positron-gl-style/style.json',
        showSummary: true,
      },
      '/partner2/vu',
      'https://example.org',
      { center: { lat: -15.3767, lng: 166.9592 }, zoom: 7 }
    );
    expect(url).toBe('https://example.org/partner2/vu');
  });
});
