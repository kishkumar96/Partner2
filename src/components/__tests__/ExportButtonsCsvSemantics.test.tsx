/**
 * TD-021F: the loss and damage CSV. An unavailable figure is an empty cell (never 0, "null" or
 * "undefined"), a known zero is 0, and the last column names what is unavailable.
 */
import type { ComponentProps } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AlertTriangle, Factory } from 'lucide-react';
import ExportButtons from '../ExportButtons';

const saveAs = jest.fn();
jest.mock('file-saver', () => ({ saveAs: (...args: unknown[]) => saveAs(...args) }));
jest.mock('qrcode', () => ({ toDataURL: jest.fn() }));
jest.mock('html2canvas', () => ({ __esModule: true, default: jest.fn() }));
jest.mock('jspdf', () => ({ jsPDF: jest.fn() }));

const props = {
  events: [
    {
      id: 'e1',
      name: 'Known zero',
      date: '2023-10-01',
      hazardId: 'cyclone',
      totalAffectedPopulation: 0,
      totalEconomicDamage: 0,
      affectedRegions: 1,
      severity: 'low' as const,
      location: { lat: -17, lng: 168 },
    },
    {
      id: 'e2',
      name: 'Unavailable',
      date: '2023-10-02',
      hazardId: 'cyclone',
      totalAffectedPopulation: null,
      totalEconomicDamage: null,
      affectedRegions: 1,
      severity: 'low' as const,
      location: { lat: -17, lng: 168 },
    },
  ],
  exposureData: [],
  economicDamageData: [
    {
      id: 'd1',
      hazardId: 'cyclone',
      sectorId: 'health',
      directLoss: 0,
      indirectLoss: null,
      totalLoss: null,
      year: null,
    },
  ],
  hazards: [{ id: 'cyclone', name: 'Cyclone', color: '#ef4444', icon: AlertTriangle }],
  sectors: [{ id: 'health', name: 'Health', color: '#22c55e', icon: Factory }],
};

function readBlob(blob: Blob): Promise<string> {
  return new Promise(resolve => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.readAsText(blob);
  });
}

describe('loss CSV export (TD-021F)', () => {
  it('writes empty cells and names what is unavailable; a known zero stays 0', async () => {
    render(<ExportButtons {...(props as unknown as ComponentProps<typeof ExportButtons>)} />);
    fireEvent.click(screen.getByRole('button', { name: /csv/i }));
    await waitFor(() => expect(saveAs).toHaveBeenCalled());
    const csv = await readBlob(saveAs.mock.calls[0][0] as Blob);
    const lines = csv.split('\n');
    expect(lines[0]).toMatch(/wind_loss_usd,flood_loss_usd,total_loss_usd,year,data_unavailable$/);
    expect(csv).not.toMatch(/null|undefined/);

    const known = lines.find(line => line.includes('Known zero'))!;
    expect(known).toMatch(/,0,0,/); // known zero population and loss
    expect(known.endsWith(',')).toBe(true); // nothing unavailable

    const unavailable = lines.find(line => line.includes('Unavailable'))!;
    expect(unavailable).toMatch(/affected_population; economic_damage_usd$/);
    expect(unavailable).not.toMatch(/,0,0,/);

    const economic = lines.find(line => line.startsWith('economic_damage'))!;
    expect(economic).toMatch(/,0,,,,flood_loss_usd; total_loss_usd; year$/); // wind 0 known; the rest blank
  });

  it('says where each loss table came from in a metadata row', async () => {
    saveAs.mockClear();
    render(
      <ExportButtons
        {...(props as unknown as ComponentProps<typeof ExportButtons>)}
        lossSources={{ nationalSummary: 'partner_api', impactByAsset: 'file' }}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /csv/i }));
    await waitFor(() => expect(saveAs).toHaveBeenCalled());
    const csv = await readBlob(saveAs.mock.calls[0][0] as Blob);
    expect(csv).toMatch(
      /metadata,"?Loss table sources: asset table from repository files; national summary from the Partner API/
    );
  });

  it('every data row has the same number of columns as the header', async () => {
    saveAs.mockClear();
    const withExposure = {
      ...props,
      exposureData: [
        {
          id: 'x',
          hazardId: 'cyclone',
          sectorId: 'health',
          population: 5,
          assets: 6,
          infrastructure: 7,
        },
      ],
    };
    render(
      <ExportButtons {...(withExposure as unknown as ComponentProps<typeof ExportButtons>)} />
    );
    fireEvent.click(screen.getByRole('button', { name: /csv/i }));
    await waitFor(() => expect(saveAs).toHaveBeenCalled());
    const lines = (await readBlob(saveAs.mock.calls[0][0] as Blob)).split('\n');
    const columns = lines[0].split(',').length;
    expect(lines.length).toBeGreaterThan(4);
    for (const line of lines) expect(line.split(',')).toHaveLength(columns);
  });
});
