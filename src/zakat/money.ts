/** ISO 4217 currency code, e.g. "NGN", "USD". */
export type CurrencyCode = string;

/** An amount in integer minor units (kobo, cents) so sums never drift. */
export interface Money {
  readonly amount: number;
  readonly currency: CurrencyCode;
}

export function money(major: number, currency: CurrencyCode): Money {
  return { amount: Math.round(major * 100), currency };
}

export function zero(currency: CurrencyCode): Money {
  return { amount: 0, currency };
}

function assertSameCurrency(a: Money, b: Money): void {
  if (a.currency !== b.currency) {
    throw new Error(`Currency mismatch: ${a.currency} vs ${b.currency}`);
  }
}

export function add(a: Money, b: Money): Money {
  assertSameCurrency(a, b);
  return { amount: a.amount + b.amount, currency: a.currency };
}

export function subtract(a: Money, b: Money): Money {
  assertSameCurrency(a, b);
  return { amount: a.amount - b.amount, currency: a.currency };
}

export function sum(items: readonly Money[], currency: CurrencyCode): Money {
  return items.reduce((acc, m) => add(acc, m), zero(currency));
}

/** Multiplies and rounds half away from zero to the nearest minor unit. */
export function multiply(m: Money, factor: number): Money {
  return { amount: Math.round(m.amount * factor), currency: m.currency };
}

export function min(a: Money, b: Money): Money {
  assertSameCurrency(a, b);
  return a.amount <= b.amount ? a : b;
}

export function toMajor(m: Money): number {
  return m.amount / 100;
}

export function formatMoney(m: Money): string {
  return new Intl.NumberFormat('en-NG', {
    style: 'currency',
    currency: m.currency,
    maximumFractionDigits: 2,
    minimumFractionDigits: 0,
  }).format(toMajor(m));
}
