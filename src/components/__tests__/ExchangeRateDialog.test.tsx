import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import ExchangeRateDialog from '../ExchangeRateDialog';
import { useDisplayPrefsStore } from '@/stores/displayPrefsStore';

const realFetch = global.fetch;
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '');
  };
  useDisplayPrefsStore.getState().setCountry('VU');
});
afterEach(() => {
  useDisplayPrefsStore.getState().setCountry(null);
  global.fetch = realFetch;
});

it('applies a manually entered dated rate and identifies its source', async () => {
  const onClose = jest.fn();
  render(<ExchangeRateDialog onClose={onClose} />);
  fireEvent.change(screen.getByLabelText('Rate source'), { target: { value: 'manual' } });
  fireEvent.change(screen.getByLabelText('Rate date'), { target: { value: '2020-01-01' } });
  fireEvent.change(screen.getByLabelText('VUV per US$1'), { target: { value: '125' } });
  fireEvent.change(screen.getByLabelText('Source or reference'), {
    target: { value: 'RBV bulletin' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Apply rate' }));
  await waitFor(() => expect(onClose).toHaveBeenCalled());
  expect(useDisplayPrefsStore.getState().exchangeRate).toEqual({
    perUsd: 125,
    rateDate: '2020-01-01',
    rateSource: 'Manual: RBV bulletin',
  });
});

it('keeps the existing rate on lookup failure and shows the error', async () => {
  const selection = { perUsd: 125, rateDate: '2020-01-01', rateSource: 'Manual: RBV' };
  useDisplayPrefsStore.getState().setExchangeRate(selection);
  global.fetch = jest
    .fn()
    .mockResolvedValue({ ok: false, json: async () => ({ error: 'Rate service unavailable' }) });
  render(<ExchangeRateDialog onClose={jest.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: 'Apply rate' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Rate service unavailable');
  expect(useDisplayPrefsStore.getState().exchangeRate).toEqual(selection);
});
