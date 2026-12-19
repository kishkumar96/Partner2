import { useDisplayPrefsStore } from '@/stores/displayPrefsStore';
import { activeCurrency } from '@/utils/displayCurrency';
import { validateExchangeRate } from '@/utils/exchangeRates';

afterEach(() => useDisplayPrefsStore.getState().setCountry(null));

it('applies manual rates only to the current country and preserves the selection while showing USD', () => {
  const store = useDisplayPrefsStore.getState();
  store.setCountry('VU');
  store.setExchangeRate({
    perUsd: 120,
    rateDate: '2020-01-01',
    rateSource: 'Manual: RBV bulletin',
  });
  expect(activeCurrency().perUsd).toBe(120);
  store.setCurrencyMode('usd');
  expect(activeCurrency().perUsd).toBe(1);
  store.setCurrencyMode('local');
  expect(activeCurrency().rateSource).toBe('Manual: RBV bulletin');
  store.setCountry('WS');
  expect(useDisplayPrefsStore.getState().exchangeRate).toBeNull();
});

it('rejects invalid manual rates before they replace the current selection', () => {
  expect(validateExchangeRate({ perUsd: 0, rateDate: '2020-01-01', rateSource: 'test' })).toBe(
    false
  );
  expect(() =>
    useDisplayPrefsStore
      .getState()
      .setExchangeRate({ perUsd: NaN, rateDate: '2020-01-01', rateSource: 'test' })
  ).toThrow();
});
