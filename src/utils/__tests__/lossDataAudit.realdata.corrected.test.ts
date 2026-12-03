/**
 * TD-021G: the corrected loss pipeline against the sample files in the repository root (one Vanuatu
 * cyclone run, read only). Every figure here is for these files only; nothing is established for Cook
 * Islands, Samoa or any other country, or for the loss model itself. Skipped when the files are absent.
 */
import fs from 'fs';
import path from 'path';
import { districtImpactRows } from '@/utils/districtImpactRows';
import {
  aggregateSectorRows,
  csvTotalsOf,
  pdfHeadlineTotals,
  regionalDamageFigures,
} from '@/utils/lossFigures';
import { isKnown } from '@/utils/lossValue';
import {
  convertRegionalImpactsBySectorToEvents,
  convertRegionalImpactsToRegionalImpacts,
  summariseUnmappedFeatures,
} from '@/utils/realDataLoader';
import { classifiedShare, reconcileBreakdown } from '@/utils/sectorLoss';

const root = path.resolve(__dirname, '../../..');
const file = (name: string) => path.join(root, name);
const names = [
  'national-summary (1).csv',
  'regional-summary (1).csv',
  'impact-by-sector (1).csv',
  'regional-summary-by-sector (1).csv',
  'regional-impacts (1).geojson',
  'regional-impacts-by-sector (1).geojson',
];
const describeIfPresent = names.every(name => fs.existsSync(file(name))) ? describe : describe.skip;

function csv(name: string): Record<string, string>[] {
  const [head, ...lines] = fs
    .readFileSync(file(name), 'utf8')
    .replace(/^﻿/, '')
    .trim()
    .split(/\r?\n/);
  const cols = head.split(',');
  return lines.map(line => {
    const cells = line.split(',');
    return Object.fromEntries(cols.map((c, i) => [c, cells[i] ?? '']));
  });
}
const geo = (name: string) =>
  JSON.parse(fs.readFileSync(file(name), 'utf8')) as GeoJSON.FeatureCollection;

describeIfPresent('TD-021G corrected pipeline on the Vanuatu sample', () => {
  const national = csv('national-summary (1).csv');
  const regional = csv('regional-summary (1).csv');
  const bySector = csv('impact-by-sector (1).csv');
  const regionalBySector = csv('regional-summary-by-sector (1).csv');
  const areas = geo('regional-impacts (1).geojson');
  const sectorMap = geo('regional-impacts-by-sector (1).geojson');

  beforeAll(() => {
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
  });

  it('the event totals are the national row, unchanged by the missing-value rules (no blank values here)', () => {
    expect(
      csvTotalsOf({
        selectedRegion: null,
        regionFilteredData: [],
        nationalSummary: national,
        regionalSummary: regional,
      })
    ).toMatchObject({ totalLoss: 231736853, affectedPopulation: 89139 });
  });

  it('the area rows sum to the national loss and every area keeps a known loss; none is turned into null here', () => {
    const rows = convertRegionalImpactsToRegionalImpacts(areas, 'e1');
    expect(rows.length).toBe(66);
    expect(rows.every(r => r.economicDamage !== null)).toBe(true);
    const total = rows.reduce((s, r) => s + (r.economicDamage ?? 0), 0);
    expect(Math.abs(total - 231736853)).toBeLessThan(2);
    const district = districtImpactRows(areas);
    expect(
      Math.abs(district.reduce((s, r) => s + (r.totalEconomicDamage ?? 0), 0) - 231736853)
    ).toBeLessThan(2);
  });

  it('the one record without geometry is reported: unnamed, no loss', () => {
    expect(summariseUnmappedFeatures(areas)).toEqual({
      count: 1,
      named: [],
      unnamed: 1,
      knownLoss: 0,
    });
  });

  it('the sector table keeps Unknown as its own sector: 92% of the loss has no recognised sector', () => {
    const rows = aggregateSectorRows(regionalBySector);
    expect(rows.map(r => r.Sector)).toContain('Unknown');
    const total = rows.reduce((s, r) => s + (r.Total_Loss ?? 0), 0);
    expect(Math.abs(total - 231736854)).toBeLessThan(2);
    const share = classifiedShare(bySector.map(r => ({ sector: r.Sector, loss: r.Total_Loss })));
    expect(share.share).toBeGreaterThan(0.92);
    expect(share.share).toBeLessThan(0.923);
  });

  it('the by-area sector map covers 7.8% of the national loss; it is partial, not a complete breakdown', () => {
    const events = convertRegionalImpactsBySectorToEvents(sectorMap, 'VU');
    const sectors = [...new Set(events.map(e => e.sectorId))].sort();
    expect(sectors).not.toContain('Unknown'); // the file has no Unknown sector
    expect(sectors.length).toBe(6);
    const reconciliation = reconcileBreakdown({
      total: 231736853,
      parts: events.map(e => e.totalEconomicDamage),
      comparable: true,
    });
    expect(reconciliation.status).toBe('partial');
    expect(reconciliation.shareOfTotal).toBeGreaterThan(0.07);
    expect(reconciliation.shareOfTotal).toBeLessThan(0.09);
    // and the population is not invented
    expect(events.every(e => e.totalAffectedPopulation === null)).toBe(true);
  });

  it('each region has a loss per person by the agreed rules, and none uses a denominator of 1', () => {
    for (const row of regional.filter(r => r.Region)) {
      const f = regionalDamageFigures(row);
      expect(f.population === null || f.population >= 0).toBe(true);
      if (f.population && f.population > 0 && f.totalLoss !== null) {
        expect(isKnown(f.lossPerCapita)).toBe(true);
        if (isKnown(f.lossPerCapita)) {
          expect(f.lossPerCapita.value).toBeCloseTo(f.totalLoss / f.population, 6);
        }
      } else if (f.population === 0) {
        expect(f.lossPerCapita.status).toBe('invalid'); // undefined: the population is zero
      }
    }
  });

  it('the PDF headline takes the national row, and a known zero would not fall through', () => {
    const ns = national[0];
    const t = pdfHeadlineTotals({
      events: [],
      economicDamageData: [],
      exposureData: [],
      sectorRows: bySector,
      nationalSummary: ns,
    });
    expect(t.totalLoss).toBe(231736853);
    expect(t.totalAffectedPop).toBe(89139);
  });
});
