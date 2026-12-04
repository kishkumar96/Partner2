/**
 * Impact severity and what it is calculated from. It is not an overall disaster rating: area events are
 * rated from wind gusts alone, sector events from modelled loss. A missing or invalid input is "unknown",
 * never "low". The thresholds are the ones the application already used.
 */
import { readLoss } from '@/utils/lossValue';

export type Severity = 'low' | 'medium' | 'high' | 'critical' | 'unknown';
export type SeverityBasis = 'wind' | 'loss';

/** From the area's maximum wind gust in km/h: over 200 critical, over 150 high, over 100 medium */
export function windSeverity(maxWindGusts: unknown): Severity {
  const wind = readLoss(maxWindGusts);
  if (wind.status !== 'known') return 'unknown';
  if (wind.value > 200) return 'critical';
  if (wind.value > 150) return 'high';
  return wind.value > 100 ? 'medium' : 'low';
}

/** From a sector's modelled loss: over $1M critical, over $100K high, over $10K medium */
export function lossSeverity(loss: unknown): Severity {
  const value = readLoss(loss);
  if (value.status !== 'known') return 'unknown';
  if (value.value > 1_000_000) return 'critical';
  if (value.value > 100_000) return 'high';
  return value.value > 10_000 ? 'medium' : 'low';
}

/**
 * One rating for an event from its areas. A critical area settles it. Otherwise, if any area is unknown
 * (or there are no areas) the event is unknown: the unrated area could be the worst one.
 */
export function overallSeverity(areas: ReadonlyArray<Severity>): Severity {
  if (areas.includes('critical')) return 'critical';
  if (areas.length === 0 || areas.includes('unknown')) return 'unknown';
  const high = areas.filter(area => area === 'high').length;
  if (high > areas.length / 2) return 'high';
  return high > 0 ? 'medium' : 'low';
}

/** "Wind severity: unknown"; without a basis, "Severity: unknown" */
export function severityLabel(severity: Severity, basis?: SeverityBasis): string {
  const name = basis === 'wind' ? 'Wind severity' : basis === 'loss' ? 'Loss severity' : 'Severity';
  return `${name}: ${severity}`;
}
