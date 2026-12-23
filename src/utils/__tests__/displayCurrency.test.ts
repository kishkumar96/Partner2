import { useDisplayPrefsStore } from '@/stores/displayPrefsStore';
import {
  activeCurrency,
  currencyStatement,
  exchangeRateNote,
  localCurrencyOf,
  moneyPrefix,
  US_DOLLARS,
} from '@/utils/displayCurrency';
import { formatCurrency, formatMillionsUsd } from '@/utils/formatters';
import { formatSummaryCurrency } from '@/utils/lossFigures';
import { getCountryByCode } from '@/config/registry';

const reset = () => useDisplayPrefsStore.setState({ country: null, currencyMode: 'local' });

describe('display currency (TC08)', () => {
  afterEach(reset);

  it('is US dollars outside a country page, so existing output is unchanged', () => {
    reset();
    expect(activeCurrency()).toBe(US_DOLLARS);
    expect(formatCurrency(1_250_000)).toBe('$1.25M');
    expect(formatSummaryCurrency(1_250_000)).toBe('US$1.3M');
    expect(formatMillionsUsd(2.5)).toBe('$2.5M');
  });

  it('each configured country has a currency of its own with a rate, date and source', () => {
    for (const code of ['VU', 'WS', 'TO', 'CK']) {
      const currency = localCurrencyOf(code);
      expect(currency.isUsd).toBe(false);
      expect(currency.perUsd).toBeGreaterThan(0);
      expect(currency.rateDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(currency.rateSource).toBeTruthy();
    }
    expect(localCurrencyOf('VU').code).toBe('VUV');
    expect(localCurrencyOf('WS').code).toBe('WST');
    expect(localCurrencyOf('TO').code).toBe('TOP');
    expect(localCurrencyOf('CK').code).toBe('NZD');
  });

  it("a country page starts in the country's own currency, converted at the configured rate", () => {
    useDisplayPrefsStore.getState().setCountry('VU');
    const rate = getCountryByCode('VU')!.currency.perUsd;
    expect(activeCurrency().code).toBe('VUV');
    expect(formatCurrency(1_000_000)).toBe(`VT ${Number(rate.toPrecision(3))}M`);
    expect(formatSummaryCurrency(1_000_000)).toBe(`VT ${rate.toFixed(1)}M`);
    expect(formatCurrency(0)).toBe('VT 0');
    expect(formatCurrency(null)).toBe('—');
  });

  it('switches to US dollars and back, and a new country starts in its own currency again', () => {
    const store = useDisplayPrefsStore.getState();
    store.setCountry('WS');
    store.setCurrencyMode('usd');
    expect(formatCurrency(1_000_000)).toBe('$1M');
    store.setCurrencyMode('local');
    expect(formatCurrency(1_000_000).startsWith('WS$')).toBe(true);
    store.setCurrencyMode('usd');
    useDisplayPrefsStore.getState().setCountry('TO');
    expect(activeCurrency().code).toBe('TOP');
  });

  it('shows small local amounts in whole units, as model estimates', () => {
    const nzd = localCurrencyOf('CK');
    expect(formatCurrency(1.25 / nzd.perUsd, nzd)).toBe('NZ$1');
    expect(formatCurrency(0.4 / nzd.perUsd, nzd)).toBe('<NZ$1');
    const vuv = localCurrencyOf('VU');
    expect(formatCurrency(1.25 / vuv.perUsd, vuv)).toBe('VT 1');
  });

  it('an explicit currency does not change with global preferences', () => {
    useDisplayPrefsStore.getState().setCountry('VU');
    expect(formatCurrency(25, US_DOLLARS)).toBe('$25');
    expect(formatMillionsUsd(2, US_DOLLARS)).toBe('$2.0M');
  });

  it('writes the prefix the way each currency is written', () => {
    expect(moneyPrefix(localCurrencyOf('VU'))).toBe('VT ');
    expect(moneyPrefix(localCurrencyOf('CK'))).toBe('NZ$');
    expect(moneyPrefix(US_DOLLARS, 'US$')).toBe('US$');
  });

  it('names the rate and its date beside converted figures, and nothing for US dollars', () => {
    const vatu = localCurrencyOf('VU');
    expect(exchangeRateNote(vatu)).toMatch(/^VUV at [\d.]+ per US\$ \(.+, \d{1,2} \w{3} \d{4}\)$/);
    expect(currencyStatement(vatu)).toContain('converted from US dollars');
    expect(exchangeRateNote(US_DOLLARS)).toBe('');
    expect(currencyStatement(US_DOLLARS)).toBe('Values in USD.');
  });

  it('shows large local amounts in billions rather than thousands of millions', () => {
    useDisplayPrefsStore.getState().setCountry('VU');
    expect(formatMillionsUsd(20)).toMatch(/^VT \d+\.\d{2}B$/);
  });
});
