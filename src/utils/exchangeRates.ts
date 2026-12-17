export interface ExchangeRateSelection {
  perUsd: number;
  rateDate: string;
  rateSource: string;
}

export function validRateDate(value: string): boolean {
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value &&
    value <= new Date().toISOString().slice(0, 10)
  );
}

export function validateExchangeRate(rate: ExchangeRateSelection): boolean {
  return (
    Number.isFinite(rate.perUsd) &&
    rate.perUsd > 0 &&
    validRateDate(rate.rateDate) &&
    rate.rateSource.trim().length > 0
  );
}
