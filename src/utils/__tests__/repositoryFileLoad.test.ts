/**
 * Controlled fixture: the partner API switched off, so the loader reads the repository-file path. The files
 * served are the Vanuatu sample files in the repository root. It checks that tables are attributed to files,
 * and that the sector and asset breakdowns are each the national loss (and so must never be added).
 *
 * @jest-environment jsdom
 */
import fs from 'fs';
import path from 'path';
import { lossSourceNote, oneViewOfLoss, isAssetRecord } from '@/utils/lossFigures';
import { loadAllRealData } from '@/utils/realDataLoader';

const root = path.resolve(__dirname, '../../..');
/** The repository-file path asks `/api/data/<name>` for these, the files' own names in the root */
const needed = [
  'national-summary (1).csv',
  'regional-summary (1).csv',
  'impact-by-sector (1).csv',
  'impact-by-asset-type (1).csv',
  'regional-summary-by-sector (1).csv',
  'regional-impacts (1).geojson',
  'regional-impacts-by-sector (1).geojson',
];
const present = needed.every(name => fs.existsSync(path.join(root, name)));
const describeIfPresent = present ? describe : describe.skip;

describeIfPresent('loading from repository files (fixture: partner API off)', () => {
  const originalFetch = global.fetch;
  const originalEnv = { ...process.env };

  beforeAll(() => {
    delete process.env.NEXT_PUBLIC_ENABLE_PARTNER_API;
    delete process.env.PARTNER_API_ENABLED;
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  // Set per test: the shared setup replaces fetch before each one
  beforeEach(() => {
    global.fetch = jest.fn(async (input: unknown) => {
      const name = decodeURIComponent(String(input).split('?')[0].split('/').pop() ?? '');
      const sample = needed.includes(name) ? name : undefined;
      const body = sample ? fs.readFileSync(path.join(root, sample), 'utf8') : '';
      return {
        ok: !!sample,
        status: sample ? 200 : 404,
        headers: { get: () => null },
        text: async () => body,
        json: async () => JSON.parse(body.replace(/^﻿/, '')),
        clone() {
          return this;
        },
      } as unknown as Response;
    }) as typeof fetch;
  });

  afterAll(() => {
    global.fetch = originalFetch;
    process.env = originalEnv;
  });

  it('attributes the tables to repository files, and each breakdown is the national loss', async () => {
    const result = await loadAllRealData({
      countryCode: 'VU',
      includeSupplementaryData: true,
      includeDamagedAssets: false,
    });

    expect(result.lossSources).toEqual({
      regionalSummary: 'file',
      nationalSummary: 'file',
      impactByAsset: 'file',
      impactBySector: 'file',
      regionalSummaryBySector: 'file',
    });
    expect(lossSourceNote(result.lossSources)).toMatch(/from repository files\.$/);

    const national = Number(
      (result.nationalSummary[0] as unknown as Record<string, unknown>).Total_Loss
    );
    expect(national).toBe(231736853);

    const sum = (records: Array<{ totalLoss?: number | null }>) =>
      records.reduce((total, record) => total + (record.totalLoss ?? 0), 0);
    const all = result.economicDamageData as Array<{ id: string; totalLoss: number | null }>;
    const bySector = all.filter(record => !isAssetRecord(record));
    const byAsset = all.filter(isAssetRecord);
    expect(Math.abs(sum(bySector) - national)).toBeLessThan(2);
    expect(Math.abs(sum(byAsset) - national)).toBeLessThan(2);
    expect(Math.abs(sum(all) - 2 * national)).toBeLessThan(3); // adding both doubles it
    expect(Math.abs(sum(oneViewOfLoss(all)) - national)).toBeLessThan(2);
  });
});
