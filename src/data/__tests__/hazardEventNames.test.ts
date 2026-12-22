import { hazardEventDisplay, hazardEventMatches, hazardEventName } from '../hazardEventNames';
import { describeHazardScenario } from '../realThreddsLayers';

describe('hazard event names', () => {
  it('names a historical cyclone and keeps its date', () => {
    expect(hazardEventName('historical_tcs', '02-Jan-1987')).toBe('Sally');
    expect(hazardEventDisplay('historical_tcs', '02-Jan-1987')).toBe('TC Sally · 02-Jan-1987');
  });

  it('keeps the date alone for an unnamed storm and for swell events', () => {
    expect(hazardEventDisplay('historical_tcs', '01-Mar-1987')).toBe('01-Mar-1987');
    expect(hazardEventDisplay('swell_driven', '02-Jan-1987')).toBe('02-Jan-1987');
  });

  it('numbers synthetic events', () => {
    expect(hazardEventDisplay('synthetic_tcs', '042')).toBe('Event 042');
  });

  it('searches by name, year or month, ignoring case', () => {
    expect(hazardEventMatches('historical_tcs', '06-Feb-2005', 'meena')).toBe(true);
    expect(hazardEventMatches('swell_driven', '01-Aug-1990', '1990')).toBe(true);
    expect(hazardEventMatches('swell_driven', '01-Aug-1990', 'aug 1990')).toBe(true);
    expect(hazardEventMatches('swell_driven', '01-Aug-1990', 'jan')).toBe(false);
    expect(hazardEventMatches('swell_driven', '01-Aug-1990', '  ')).toBe(true);
  });

  it('shows the name in the scenario description', () => {
    expect(
      describeHazardScenario({
        product: 'historical_tcs',
        slrScenarioM: 0,
        returnPeriodYears: null,
        eventLabel: '10-Feb-2010',
      })
    ).toContain('event: TC Pat · 10-Feb-2010');
  });
});
