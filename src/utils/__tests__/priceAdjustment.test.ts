import { useDisplayPrefsStore } from '@/stores/displayPrefsStore';
import {
  activeCurrency,
  canAdjustPrices,
  currencyStatement,
  priceIndexOf,
  pricesLabel,
  toDisplayAmount,
} from '../displayCurrency';
import { formatCurrency } from '../formatters';

/** TC09: a past event's money in the latest year's prices, with the country's own price index */
describe('inflation adjustment', () => {
  beforeEach(() => {
    useDisplayPrefsStore.setState({
      country: 'VU',
      currencyMode: 'local',
      exchangeRate: null,
      priceMode: 'original',
      priceYear: 2023,
    });
  });
  afterAll(() => useDisplayPrefsStore.getState().setCountry(null));

  it('reads each country’s index from config; the Cook Islands has none yet', () => {
    expect(priceIndexOf('VU')?.latestYear).toBe(2025);
    expect(priceIndexOf('VU')?.values.get(2023)).toBe(149.76);
    expect(priceIndexOf('WS')).not.toBeNull();
    expect(priceIndexOf('TO')).not.toBeNull();
    expect(priceIndexOf('CK')).toBeNull();
  });

  it('adjusts only an earlier year the index has', () => {
    expect(canAdjustPrices('VU', 2023)).toBe(true);
    expect(canAdjustPrices('VU', 2025)).toBe(false);
    expect(canAdjustPrices('VU', 1990)).toBe(false);
    expect(canAdjustPrices('VU', null)).toBe(false);
    expect(canAdjustPrices('CK', 2023)).toBe(false);
  });

  it('shows the event year’s prices by default and says the year is taken from the event', () => {
    const currency = activeCurrency();
    expect(currency.priceFactor).toBe(1);
    expect(pricesLabel(currency)).toBe('2023 prices');
    expect(currencyStatement(currency)).toMatch(
      /In 2023 prices: the event's year, taken as the price year of the data/
    );
  });

  it('scales by the index ratio once switched, after the exchange rate', () => {
    const original = toDisplayAmount(1000);
    useDisplayPrefsStore.getState().setPriceMode('latest');
    const currency = activeCurrency();
    expect(currency.priceFactor).toBeCloseTo(152.47 / 149.76, 6);
    expect(toDisplayAmount(1000)).toBeCloseTo(original * (152.47 / 149.76), 6);
    expect(pricesLabel(currency)).toBe('2025 prices');
    expect(currencyStatement(currency)).toMatch(/In 2025 prices, adjusted from 2023/);
    expect(currencyStatement(currency)).toMatch(/World Bank/);
    // The rate note still shows the exchange rate alone, not the rate times the factor
    expect(currencyStatement(currency)).toContain(`${currency.perUsd} per US$`);
    expect(formatCurrency(1_000_000)).not.toBe(
      formatCurrency(1_000_000, { ...currency, priceFactor: 1 })
    );
  });

  it('leaves US dollars and forecasts as they are', () => {
    useDisplayPrefsStore.setState({ priceMode: 'latest', currencyMode: 'usd' });
    expect(activeCurrency().priceFactor).toBe(1);
    useDisplayPrefsStore.setState({ currencyMode: 'local', priceYear: null });
    expect(activeCurrency().priceFactor ?? 1).toBe(1);
    expect(pricesLabel(activeCurrency())).toBe('');
  });

  it('starts a new country page in the original prices', () => {
    useDisplayPrefsStore.setState({ priceMode: 'latest' });
    useDisplayPrefsStore.getState().setCountry('WS');
    expect(useDisplayPrefsStore.getState()).toMatchObject({
      priceMode: 'original',
      priceYear: null,
    });
  });
});
