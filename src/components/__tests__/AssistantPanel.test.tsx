import { act, fireEvent, render, screen } from '@testing-library/react';
import AssistantPanel from '../AssistantPanel';

/** TC13: a reply belongs to the view it was asked about */
describe('AssistantPanel', () => {
  const realFetch = global.fetch;
  afterEach(() => {
    global.fetch = realFetch;
  });
  const context = () => ({}) as never;
  const reply = (answer: string) =>
    ({
      ok: true,
      json: async () => ({ answer, figures: [], unanswerable: false, warnings: [] }),
    }) as Response;

  it('cancels a question when the view changes, and never shows its late reply', async () => {
    let resolve!: (r: Response) => void;
    let signal: AbortSignal | undefined;
    global.fetch = jest.fn((_url: string, init: RequestInit) => {
      signal = init.signal ?? undefined;
      return new Promise<Response>(r => (resolve = r));
    }) as unknown as typeof fetch;

    const { rerender } = render(
      <AssistantPanel
        countryCode="VU"
        open
        onClose={() => {}}
        getContext={context}
        viewKey="VU:forecast:1"
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /most people exposed/ }));
    expect(screen.getByText('Reading the figures…')).toBeInTheDocument();

    rerender(
      <AssistantPanel
        countryCode="VU"
        open
        onClose={() => {}}
        getContext={context}
        viewKey="VU:assessment:2"
      />
    );
    expect(signal?.aborted).toBe(true);
    await act(async () => {
      resolve(reply('An answer about the old view.'));
    });
    expect(screen.queryByText('An answer about the old view.')).toBeNull();
    expect(screen.queryByText('Reading the figures…')).toBeNull();
  });

  it('shows the reply for the view it was asked about', async () => {
    global.fetch = jest.fn(async () => reply('About 900 people.')) as unknown as typeof fetch;
    render(
      <AssistantPanel
        countryCode="VU"
        open
        onClose={() => {}}
        getContext={context}
        viewKey="VU:forecast:1"
      />
    );
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /most people exposed/ }));
    });
    expect(await screen.findByText('About 900 people.')).toBeInTheDocument();
  });
});
