/** Confirmed rules are final; PendingBoard rules await Shariah Board confirmation. */
export type RuleStatus = 'confirmed' | 'pending_board';

export interface Rule<T> {
  readonly value: T;
  readonly status: RuleStatus;
  readonly note?: string;
}

export type NisabBasis = 'lower' | 'gold' | 'silver';
export type DebtDeduction = 'none' | 'all';
export type HeldForSaleTreatment = 'on_sale' | 'annual_value';
export type MixedWateringTreatment = 'dominant_or_average';

/**
 * Every rate, threshold and treatment the engine uses. Models hold no rules:
 * changing a Shariah ruling means publishing a new RuleSet version, never editing code.
 */
export interface RuleSet {
  readonly version: string;
  readonly pooledRate: Rule<number>;
  readonly nisabGoldGrams: Rule<number>;
  readonly nisabSilverGrams: Rule<number>;
  readonly poolNisabBasis: Rule<NisabBasis>;
  readonly debtDeduction: Rule<DebtDeduction>;
  readonly cryptoTraded: Rule<'annual_market_value'>;
  readonly cryptoLongTerm: Rule<'on_sale'>;
  readonly realEstateHeldForSale: Rule<HeldForSaleTreatment>;
  readonly realEstateIncome: Rule<'income_held_as_cash'>;
  readonly tradeGoods: Rule<'annual_market_value'>;
  readonly personalReceivable: Rule<'one_year_on_receipt'>;
  readonly ownClockAssets: Rule<'hawl_from_receipt'>;
  readonly harvestNisabKg: Rule<number>;
  readonly harvestRainRate: Rule<number>;
  readonly harvestIrrigatedRate: Rule<number>;
  readonly harvestMixed: Rule<MixedWateringTreatment>;
  readonly rikazRate: Rule<number>;
  readonly miningRate: Rule<number>;
  readonly livestockTables: Rule<'maliki_v1'>;
}

const confirmed = <const T>(value: T, note?: string): Rule<T> => ({
  value,
  status: 'confirmed',
  note,
});
const pending = <const T>(value: T, note: string): Rule<T> => ({
  value,
  status: 'pending_board',
  note,
});

export const RULESET_V1: RuleSet = Object.freeze({
  version: '2026.12-v1',
  pooledRate: confirmed(0.025),
  nisabGoldGrams: confirmed(85, '20 mithqal'),
  nisabSilverGrams: confirmed(595, '200 dirhams'),
  poolNisabBasis: confirmed<NisabBasis>(
    'lower',
    'The lower of the gold and silver Nisab is recommended',
  ),
  debtDeduction: pending<DebtDeduction>(
    'none',
    'Debts are recorded but not deducted until confirmed',
  ),
  cryptoTraded: pending('annual_market_value', 'Traded crypto: full market value each Hawl'),
  cryptoLongTerm: pending('on_sale', 'Long-term crypto: Zakat only on sale proceeds'),
  realEstateHeldForSale: pending<HeldForSaleTreatment>(
    'on_sale',
    'PRD says on sale; the Shariah Advisor table says annual on full value',
  ),
  realEstateIncome: pending(
    'income_held_as_cash',
    'Only income still held as cash; principal excluded',
  ),
  tradeGoods: pending(
    'annual_market_value',
    'Treatment of supplier debts against stock is pending',
  ),
  personalReceivable: confirmed('one_year_on_receipt', "One year's Zakat when received"),
  ownClockAssets: confirmed('hawl_from_receipt', 'Inheritance, gifts, Waqf and pension lump sums'),
  harvestNisabKg: confirmed(609.84),
  harvestRainRate: confirmed(0.1),
  harvestIrrigatedRate: confirmed(0.05),
  harvestMixed: pending<MixedWateringTreatment>(
    'dominant_or_average',
    'Rate of the dominant watering method, or the average when equal',
  ),
  rikazRate: confirmed(0.2),
  miningRate: confirmed(0.025),
  livestockTables: confirmed('maliki_v1'),
});
