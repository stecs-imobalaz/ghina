import type { CurrencyCode, Money } from './money.js';

/** Prices and FX rates used for a calculation, stored with it so it can be reproduced. */
export interface MarketData {
  /** When these prices were taken (ISO date-time). */
  asOf: string;
  baseCurrency: CurrencyCode;
  /** Price of one gram of pure (24k) gold, in the base currency. */
  goldPricePerGram: Money;
  /** Price of one gram of pure silver, in the base currency. */
  silverPricePerGram: Money;
  /** How many units of the base currency one unit of each currency buys. */
  fxRates: Record<CurrencyCode, number>;
}

/** Converts to the base currency. Both currencies are assumed to have two minor-unit digits. */
export function convert(m: Money, market: MarketData): Money {
  if (m.currency === market.baseCurrency) return m;
  const rate = market.fxRates[m.currency];
  if (rate === undefined) {
    throw new Error(`No FX rate from ${m.currency} to ${market.baseCurrency}`);
  }
  return { amount: Math.round(m.amount * rate), currency: market.baseCurrency };
}
