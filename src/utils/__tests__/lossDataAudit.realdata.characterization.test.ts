/**
 * TD-021 characterization against the sample files in the repository root (a Vanuatu cyclone run,
 * read only). They pin the figures quoted in docs/LOSS_DAMAGE_AUDIT.md. They describe these files
 * only: that they reconcile says nothing about other countries or about the loss model itself.
 * Skipped when the sample files are absent.
 */
import fs from 'fs';
import path from 'path';
import { districtImpactRows } from '@/utils/districtImpactRows';
import { scopeRiskRow, scopeRiskRows } from '@/utils/hazardLossScope';
import { convertRegionalImpactsBySectorToEvents } from '@/utils/realDataLoader';

const root = path.resolve(__dirname, '../../..');
const file = (name: string) => path.join(root, name);
const present = [
  'national-summary (1).csv',
  'impact-by-sector (1).csv',
  'regional-impacts (1).geojson',
  'regional-impacts-by-sector (1).geojson',
].every(name => fs.existsSync(file(name)));
const describeIfPresent = present ? describe : describe.skip;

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
const n = (v: unknown) => Number(v) || 0;

describeIfPresent('TD-021 sample run (Vanuatu)', () => {
  const national = csv('national-summary (1).csv')[0];
  const sectors = csv('impact-by-sector (1).csv');

  it('national total, sector table and map areas reconcile to within $2', () => {
    const nationalLoss = n(national.Total_Loss);
    expect(Math.abs(sectors.reduce((s, r) => s + n(r.Total_Loss), 0) - nationalLoss)).toBeLessThan(
      2
    );
    const areas = districtImpactRows(geo('regional-impacts (1).geojson'));
    expect(
      Math.abs(areas.reduce((s, r) => s + (r.totalEconomicDamage ?? 0), 0) - nationalLoss)
    ).toBeLessThan(2);
  });

  it('the Unknown sector holds 92% of the loss (the sector split explains 8%)', () => {
    const total = sectors.reduce((s, r) => s + n(r.Total_Loss), 0);
    const unknown = n(sectors.find(r => r.Sector === 'Unknown')?.Total_Loss);
    expect(unknown / total).toBeGreaterThan(0.91);
    expect(unknown / total).toBeLessThan(0.93);
  });

  it('CURRENT: the by-area sector map has no Unknown sector, so its sector events carry only 7.8% of the national loss', () => {
    const events = convertRegionalImpactsBySectorToEvents(
      geo('regional-impacts-by-sector (1).geojson'),
      'VU'
    );
    const sectorEventLoss = events.reduce((s, e) => s + (e.totalEconomicDamage ?? 0), 0);
    const nationalLoss = n(national.Total_Loss);
    expect(sectorEventLoss / nationalLoss).toBeGreaterThan(0.07);
    expect(sectorEventLoss / nationalLoss).toBeLessThan(0.09);
  });

  it('in these files Total_Loss equals wind + coastal + fluvial in every area (additive), unlike the methodology page, which says max()', () => {
    for (const feature of geo('regional-impacts (1).geojson').features) {
      const p = (feature.properties ?? {}) as Record<string, unknown>;
      expect(
        Math.abs(
          n(p.Total_Loss) -
            (n(p.Total_Wind_Loss) + n(p.Total_Coastal_Loss) + n(p.Total_Fluvial_Loss))
        )
      ).toBeLessThan(2);
    }
  });

  it('CURRENT: Total_Loss is not Building + Road + Crop in some areas, so rebuilding a total from those three parts (the removed fallback) would have understated it', () => {
    const differing = geo('regional-impacts (1).geojson').features.filter(f => {
      const p = (f.properties ?? {}) as Record<string, unknown>;
      return Math.abs(n(p.Total_Loss) - (n(p.Building_Loss) + n(p.Road_Loss) + n(p.Crop_Loss))) > 1;
    });
    expect(differing.length).toBeGreaterThan(0);
  });

  it('the null-geometry area is unnamed and carries no loss; it is the only feature the event conversion drops', () => {
    const features = geo('regional-impacts (1).geojson').features;
    const noGeometry = features.filter(f => !f.geometry);
    expect(noGeometry).toHaveLength(1);
    expect(n((noGeometry[0].properties as Record<string, unknown>).Total_Loss)).toBe(0);
  });
});

describe('TD-021 hazard scoping (the existing pattern that keeps missing apart from zero)', () => {
  it('a row that lacks the columns to split its total is returned unsplit and the set is flagged incomplete', () => {
    const row = { Total_Loss: 100, Total_Coastal_Loss: 10 };
    expect(scopeRiskRow(row, 'wind').split).toBe(false);
    expect(scopeRiskRows([row], 'wind').complete).toBe(false);
  });

  it('a wind scope reads Total_Wind_Loss; it assumes the parts add up to the total', () => {
    const { row } = scopeRiskRow(
      {
        Total_Loss: 100,
        Total_Wind_Loss: 60,
        Total_Coastal_Loss: 40,
        Total_Fluvial_Loss: 0,
        Building_Loss: 90,
      },
      'wind'
    );
    expect(row.Total_Loss).toBe(60);
    expect(row.Building_Loss).toBeNull();
  });
});
