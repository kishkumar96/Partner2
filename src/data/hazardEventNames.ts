/**
 * Storm names for the dated events in the Cook Islands hazard store (`historical_tcs`), whose
 * labels are only dates. Matched against IBTrACS v04r01 (South Pacific list, NOAA NCEI): the
 * storm whose best track came nearest a Cook Islands atoll within two days of the date, kept only
 * when it passed within 300 km and the next storm was at least half as far again. Distances are
 * to the nearest of Rarotonga, Aitutaki, Mangaia, Manihiki, Penrhyn and Pukapuka.
 * 01-Mar-1987 is an unnamed storm in IBTrACS (1987059S12196), so it keeps its date only.
 */
export const HISTORICAL_TC_NAMES: Readonly<Record<string, string>> = {
  '22-Feb-1981': 'Daman',
  '09-Mar-1981': 'Tahmar',
  '02-Jan-1987': 'Sally',
  '26-Feb-1989': 'Judy',
  '15-Feb-1990': 'Peni',
  '17-Mar-1992': 'Gene',
  '02-Jan-1995': 'William',
  '15-Jun-1997': 'Keli',
  '09-Dec-1997': 'Pam',
  '16-Mar-1999': 'Hali',
  '05-Mar-2000': 'Leo',
  '06-Feb-2005': 'Meena',
  '16-Feb-2005': 'Nancy',
  '06-Mar-2005': 'Rae',
  '10-Feb-2010': 'Pat',
  '19-Mar-2014': 'Mike',
};

const EVENT_NAMES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  historical_tcs: HISTORICAL_TC_NAMES,
};

/** The storm's name for an event label, when it is known. */
export function hazardEventName(product: string | undefined, eventLabel: string): string | null {
  if (!product) return null;
  return EVENT_NAMES[product]?.[eventLabel] ?? null;
}

/**
 * How to show an event: "TC Sally · 02-Jan-1987" for a named cyclone, "Event 001" for a
 * synthetic one, and the date alone for a swell event.
 */
export function hazardEventDisplay(product: string | undefined, eventLabel: string): string {
  const name = hazardEventName(product, eventLabel);
  if (name) return `TC ${name} · ${eventLabel}`;
  return /^\d+$/.test(eventLabel) ? `Event ${eventLabel}` : eventLabel;
}

/** Whether an event matches typed search text (name, date, year or month, any case). */
export function hazardEventMatches(
  product: string | undefined,
  eventLabel: string,
  query: string
): boolean {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const text = hazardEventDisplay(product, eventLabel).toLowerCase();
  return words.every(word => text.includes(word));
}
