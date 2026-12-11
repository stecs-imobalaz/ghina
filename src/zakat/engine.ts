import { randomUUID } from 'node:crypto';
import {
  HARVEST_UNIT_KG,
  type AgriculturalProduce,
  type Liability,
  type Livestock,
  type LivestockAnimal,
  type SaleEvent,
  type WindfallMining,
  type ZakatAsset,
  type ZakatCategory,
} from './assets.js';
import { addHijriYears, daysBetween, formatHijri, toHijri, type IsoDate } from './dates.js';
import {
  LIVESTOCK_NISAB,
  NOT_ACCEPTED_AS_PAYMENT,
  livestockDue,
  type AnimalDue,
} from './livestock.js';
import { convert, type MarketData } from './market-data.js';
import { add, min, multiply, subtract, sum, zero, type Money } from './money.js';
import type { NisabBasis, Rule, RuleSet, RuleStatus } from './ruleset.js';

export interface ZakatInput {
  userId: string;
  /** The day the calculation is for. */
  asOf: IsoDate;
  /** When the shared wealth pool first reached Nisab, as set by the user. */
  hawlStartDate: IsoDate | null;
  assets: ZakatAsset[];
  liabilities: Liability[];
  market: MarketData;
  rules: RuleSet;
}

/** The sections the summary screen groups the shared pool into. */
export type PoolGroup = 'money' | 'investments' | 'business' | 'receivables';

export interface BreakdownLine {
  assetId: string;
  category: ZakatCategory;
  label: string;
  group: PoolGroup | null;
  /** Value counted, in the base currency. Zero for excluded lines without a value. */
  value: Money;
  /** The value in its original currency, when that differs from the base. */
  original?: Money;
  included: boolean;
  /** Plain-language reason, shown for every excluded line and some included ones. */
  reason?: string;
  ruleStatus: RuleStatus;
}

export interface LiabilityLine {
  liabilityId: string;
  label: string;
  amount: Money;
  deducted: Money;
  reason: string;
}

export type ZakatStatus = 'not_eligible' | 'hawl_in_progress' | 'due';

export interface HawlInfo {
  start: IsoDate;
  end: IsoDate;
  startHijri: string;
  endHijri: string;
  complete: boolean;
  daysRemaining: number;
  /** 0–1 share of the Hawl elapsed. */
  progress: number;
}

export interface NisabInfo {
  gold: Money;
  silver: Money;
  basis: NisabBasis;
  applied: 'gold' | 'silver';
  threshold: Money;
}

export interface PoolResult {
  lines: BreakdownLine[];
  gross: Money;
  liabilities: LiabilityLine[];
  deducted: Money;
  net: Money;
  meetsNisab: boolean;
  rate: number;
  /** Per-group totals and Zakat, for the summary screen. */
  groups: { group: PoolGroup; total: Money; zakat: Money }[];
  /** 2.5% of the net pool, whether or not the Hawl is complete. */
  estimated: Money;
  /** What is owed now: the estimate once the Hawl is complete and Nisab is met, otherwise zero. */
  due: Money;
}

export interface LivestockResult {
  assetId: string;
  label: string;
  animal: LivestockAnimal;
  headCount: number;
  ownedCount: number;
  nisab: number;
  hawl: HawlInfo;
  status: 'below_nisab' | 'hawl_in_progress' | 'due';
  due: AnimalDue[];
  notAcceptedAsPayment: readonly string[];
}

export interface HarvestResult {
  assetId: string;
  label: string;
  crop: string;
  quantityKg: number;
  nisabKg: number;
  rate: number;
  status: 'below_nisab' | 'due';
  dueKg: number;
  dueValue?: Money;
  ruleStatus: RuleStatus;
}

export interface WindfallResult {
  assetId: string;
  label: string;
  obtainedBy: 'found' | 'mined';
  rate: number;
  status: 'below_nisab' | 'due';
  /** Due in grams of metal, for mined gold or silver given by weight. */
  dueGrams?: number;
  dueValue: Money;
}

/** An immutable record of one calculation: everything needed to show or reproduce it. */
export interface ZakatCalculation {
  id: string;
  createdAt: string;
  userId: string;
  asOf: IsoDate;
  baseCurrency: string;
  ruleSetVersion: string;
  status: ZakatStatus;
  hawl: HawlInfo | null;
  nisab: NisabInfo;
  pool: PoolResult;
  livestock: LivestockResult[];
  harvests: HarvestResult[];
  windfalls: WindfallResult[];
  /** Total owed in money now: the pool plus windfalls. Livestock and crops are due in kind. */
  totalDueInMoney: Money;
  /** Names of RuleSet entries this result relied on that await Shariah Board confirmation. */
  pendingRules: string[];
  inputs: {
    hawlStartDate: IsoDate | null;
    assets: ZakatAsset[];
    liabilities: Liability[];
    market: MarketData;
  };
}

class RuleTracker {
  readonly pending = new Set<string>();
  constructor(private readonly rules: RuleSet) {}

  use<K extends keyof RuleSet>(key: K): RuleSet[K] {
    const rule = this.rules[key];
    if (typeof rule === 'object' && (rule as Rule<unknown>).status === 'pending_board') {
      this.pending.add(key);
    }
    return rule;
  }
}

function hawlInfo(start: IsoDate, asOf: IsoDate): HawlInfo {
  const end = addHijriYears(start);
  const total = daysBetween(start, end);
  const elapsed = Math.min(Math.max(daysBetween(start, asOf), 0), total);
  return {
    start,
    end,
    startHijri: formatHijri(toHijri(start)),
    endHijri: formatHijri(toHijri(end)),
    complete: asOf >= end,
    daysRemaining: Math.max(daysBetween(asOf, end), 0),
    progress: total === 0 ? 1 : elapsed / total,
  };
}

/** Sales on or before `asOf` and within the last lunar year. */
function salesInLastYear(sales: SaleEvent[] | undefined, asOf: IsoDate): SaleEvent[] {
  const windowStart = addHijriYears(asOf, -1);
  return (sales ?? []).filter((s) => s.date <= asOf && s.date > windowStart);
}

const PURE_GOLD_KARAT = 24;

/** Turns each asset that belongs in the shared pool into breakdown lines. */
function poolLines(asset: ZakatAsset, input: ZakatInput, rules: RuleTracker): BreakdownLine[] {
  const { market, asOf } = input;
  const base = market.baseCurrency;
  const line = (
    group: PoolGroup | null,
    value: Money,
    included: boolean,
    extra: Partial<BreakdownLine> = {},
  ): BreakdownLine => {
    const converted = convert(value, market);
    return {
      assetId: asset.id,
      category: asset.category,
      label: asset.label,
      group,
      value: converted,
      ...(value.currency !== base ? { original: value } : {}),
      included,
      ruleStatus: 'confirmed',
      ...extra,
    };
  };
  const ownClock = (value: Money, receivedOn: IsoDate, label: string): BreakdownLine => {
    rules.use('ownClockAssets');
    const end = addHijriYears(receivedOn);
    const complete = asOf >= end;
    return line('money', value, complete, {
      label,
      reason: complete
        ? `Its own one-year clock from ${receivedOn} completed on ${end}`
        : `Has its own one-year clock, which ends on ${end}`,
    });
  };
  const sales = (list: SaleEvent[] | undefined, rule: Rule<unknown>, label: string) =>
    salesInLastYear(list, asOf).map((s) =>
      line('investments', s.proceeds, true, {
        label: `${label}: sold ${s.date}`,
        reason: 'Sale proceeds in the last year',
        ruleStatus: rule.status,
      }),
    );

  switch (asset.category) {
    case 'monetary':
      return [line('money', asset.amount, true)];

    case 'gold_silver': {
      if (asset.marketValue) return [line('money', asset.marketValue, true)];
      if (asset.weightGrams === undefined) throw new Error(`${asset.id}: weight or value required`);
      const purity =
        asset.metal === 'gold'
          ? (asset.karat ?? PURE_GOLD_KARAT) / PURE_GOLD_KARAT
          : (asset.fineness ?? 1);
      const price = asset.metal === 'gold' ? market.goldPricePerGram : market.silverPricePerGram;
      const pureGrams = asset.weightGrams * purity;
      return [
        line('money', multiply(price, pureGrams), true, {
          reason: `${round2(pureGrams)} g of pure ${asset.metal} at today's price`,
        }),
      ];
    }

    case 'pension': {
      const lines: BreakdownLine[] = [];
      if (asset.accessible && asset.withdrawable) {
        lines.push(
          line('money', asset.withdrawable, true, { reason: 'The amount you can withdraw now' }),
        );
      } else if (!asset.accessible) {
        lines.push(
          line(null, zero(base), false, {
            reason: 'Locked until retirement. Payments you receive are added when they arrive',
          }),
        );
      }
      for (const lump of asset.lumpSums ?? []) {
        lines.push(ownClock(lump.amount, lump.receivedOn, `${asset.label}: lump sum`));
      }
      return lines;
    }

    case 'crypto': {
      if (asset.holdingStyle === 'traded') {
        const rule = rules.use('cryptoTraded');
        return [line('investments', asset.marketValue, true, { ruleStatus: rule.status })];
      }
      const rule = rules.use('cryptoLongTerm');
      const sold = sales(asset.sales, rule, asset.label);
      return sold.length > 0
        ? sold
        : [
            line(null, asset.marketValue, false, {
              reason: 'Held long term: Zakat is calculated when it is sold',
              ruleStatus: rule.status,
            }),
          ];
    }

    case 'appreciation_investment': {
      const rule: Rule<'on_sale'> = { value: 'on_sale', status: 'confirmed' };
      const sold = sales(asset.sales, rule, asset.label);
      return sold.length > 0
        ? sold
        : [
            line(null, asset.currentValue ?? zero(base), false, {
              reason: 'Held to sell later: no Zakat until it is sold',
            }),
          ];
    }

    case 'real_estate_investment': {
      if (asset.purpose === 'income') {
        const rule = rules.use('realEstateIncome');
        const lines = [
          line('investments', asset.rentalCashHeld ?? zero(base), true, {
            label: `${asset.label}: income held as cash`,
            ruleStatus: rule.status,
          }),
        ];
        if (asset.currentValue) {
          lines.push(
            line(null, asset.currentValue, false, {
              reason: 'The property itself is not counted, only income you still hold',
              ruleStatus: rule.status,
            }),
          );
        }
        return lines;
      }
      const rule = rules.use('realEstateHeldForSale');
      if (rule.value === 'annual_value') {
        if (!asset.currentValue) throw new Error(`${asset.id}: currentValue required`);
        return [line('investments', asset.currentValue, true, { ruleStatus: rule.status })];
      }
      const sold = sales(asset.sales, rule, asset.label);
      return sold.length > 0
        ? sold
        : [
            line(null, asset.currentValue ?? zero(base), false, {
              reason: 'Held to sell later: no Zakat until it is sold',
              ruleStatus: rule.status,
            }),
          ];
    }

    case 'trade_goods': {
      const rule = rules.use('tradeGoods');
      return [line('business', asset.marketValue, true, { ruleStatus: rule.status })];
    }

    case 'business_assets':
      return [
        asset.inventoryValue &&
          line('business', asset.inventoryValue, true, { label: `${asset.label}: inventory` }),
        asset.businessCash &&
          line('business', asset.businessCash, true, { label: `${asset.label}: cash` }),
        asset.receivables &&
          line('business', asset.receivables, true, {
            label: `${asset.label}: money owed to the business`,
          }),
      ].filter((l): l is BreakdownLine => Boolean(l));

    case 'receivable': {
      if (asset.purpose === 'business') return [line('business', asset.amountOwed, true)];
      const rule = rules.use('personalReceivable');
      if (!asset.receivedOn || !asset.amountReceived) {
        return [
          line(null, asset.amountOwed, false, { reason: 'No Zakat is due until you receive it' }),
        ];
      }
      return [
        line('receivables', asset.amountReceived, true, {
          reason: "One year's Zakat is due when you receive it, however long it was owed",
          ruleStatus: rule.status,
        }),
      ];
    }

    case 'animal_farming':
      return [
        asset.stockValue &&
          line('business', asset.stockValue, true, { label: `${asset.label}: stock for sale` }),
        asset.eggIncome &&
          line('business', asset.eggIncome, true, { label: `${asset.label}: egg income` }),
      ].filter((l): l is BreakdownLine => Boolean(l));

    case 'received_asset':
      return [ownClock(asset.valueToday, asset.receivedOn, asset.label)];

    case 'personal_use':
      return [
        line(null, asset.value ?? zero(base), false, {
          reason:
            asset.kind === 'home'
              ? 'A home you live in is not Zakatable'
              : 'Things you own for personal use are not Zakatable',
        }),
      ];

    case 'livestock':
    case 'agricultural':
    case 'windfall':
      return [];
  }
}

function livestockResult(asset: Livestock, asOf: IsoDate): LivestockResult {
  const ownedCount = Math.floor((asset.headCount * asset.ownershipShare) / 100);
  const hawl = hawlInfo(asset.herdSizeReachedOn, asOf);
  const nisab = LIVESTOCK_NISAB[asset.animal];
  const status = ownedCount < nisab ? 'below_nisab' : hawl.complete ? 'due' : 'hawl_in_progress';
  return {
    assetId: asset.id,
    label: asset.label,
    animal: asset.animal,
    headCount: asset.headCount,
    ownedCount,
    nisab,
    hawl,
    status,
    due: status === 'due' ? livestockDue(asset.animal, ownedCount) : [],
    notAcceptedAsPayment: NOT_ACCEPTED_AS_PAYMENT,
  };
}

function harvestResult(asset: AgriculturalProduce, rules: RuleTracker): HarvestResult {
  const nisabKg = rules.use('harvestNisabKg').value;
  const rainRate = rules.use('harvestRainRate').value;
  const irrigatedRate = rules.use('harvestIrrigatedRate').value;
  let rate: number;
  let ruleStatus: RuleStatus = 'confirmed';
  if (asset.watering === 'mixed') {
    ruleStatus = rules.use('harvestMixed').status;
    rate =
      asset.dominantWatering === 'rain'
        ? rainRate
        : asset.dominantWatering === 'irrigated'
          ? irrigatedRate
          : Math.round(((rainRate + irrigatedRate) / 2) * 10_000) / 10_000;
  } else {
    rate = asset.watering === 'rain' ? rainRate : irrigatedRate;
  }
  const quantityKg = asset.quantity * HARVEST_UNIT_KG[asset.unit];
  const status = quantityKg >= nisabKg ? 'due' : 'below_nisab';
  const dueKg = status === 'due' ? round2(quantityKg * rate) : 0;
  return {
    assetId: asset.id,
    label: asset.label,
    crop: asset.crop,
    quantityKg,
    nisabKg,
    rate,
    status,
    dueKg,
    ...(asset.pricePerKg ? { dueValue: multiply(asset.pricePerKg, dueKg) } : {}),
    ruleStatus,
  };
}

function windfallResult(
  asset: WindfallMining,
  input: ZakatInput,
  rules: RuleTracker,
): WindfallResult {
  const { market } = input;
  const value = convert(asset.value, market);
  if (asset.obtainedBy === 'found') {
    const rate = rules.use('rikazRate').value;
    return {
      assetId: asset.id,
      label: asset.label,
      obtainedBy: 'found',
      rate,
      status: 'due',
      dueValue: multiply(value, rate),
    };
  }
  const rate = rules.use('miningRate').value;
  const metal = asset.metal ?? 'gold';
  const thresholdGrams =
    metal === 'gold' ? rules.use('nisabGoldGrams').value : rules.use('nisabSilverGrams').value;
  const price = metal === 'gold' ? market.goldPricePerGram : market.silverPricePerGram;
  const meets =
    asset.quantityGrams !== undefined
      ? asset.quantityGrams >= thresholdGrams
      : value.amount >= multiply(price, thresholdGrams).amount;
  if (!meets) {
    return {
      assetId: asset.id,
      label: asset.label,
      obtainedBy: 'mined',
      rate,
      status: 'below_nisab',
      dueValue: zero(market.baseCurrency),
    };
  }
  if (asset.quantityGrams !== undefined) {
    const dueGrams = round2(asset.quantityGrams * rate);
    return {
      assetId: asset.id,
      label: asset.label,
      obtainedBy: 'mined',
      rate,
      status: 'due',
      dueGrams,
      dueValue: multiply(price, dueGrams),
    };
  }
  return {
    assetId: asset.id,
    label: asset.label,
    obtainedBy: 'mined',
    rate,
    status: 'due',
    dueValue: multiply(value, rate),
  };
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

const GROUP_ORDER: PoolGroup[] = ['money', 'investments', 'business', 'receivables'];

/**
 * Calculates Zakat: groups assets by rule, checks Hawl and then Nisab on the shared pool,
 * deducts debts as the RuleSet allows, and calculates livestock, crops and windfalls on
 * their own. Returns a frozen snapshot that stores its inputs, prices and rule version.
 */
/** The gold and silver Nisab in the market's base currency, and which one applies. */
export function computeNisab(
  market: MarketData,
  goldGrams: number,
  silverGrams: number,
  basis: NisabBasis,
): NisabInfo {
  const gold = multiply(market.goldPricePerGram, goldGrams);
  const silver = multiply(market.silverPricePerGram, silverGrams);
  const applied =
    basis === 'gold'
      ? 'gold'
      : basis === 'silver'
        ? 'silver'
        : min(silver, gold) === gold
          ? 'gold'
          : 'silver';
  return { gold, silver, basis, applied, threshold: applied === 'gold' ? gold : silver };
}

export function calculateZakat(
  input: ZakatInput,
  options: { id?: string; now?: Date } = {},
): ZakatCalculation {
  const { market, asOf } = input;
  const base = market.baseCurrency;
  const rules = new RuleTracker(input.rules);

  // Nisab
  const nisab = computeNisab(
    market,
    rules.use('nisabGoldGrams').value,
    rules.use('nisabSilverGrams').value,
    rules.use('poolNisabBasis').value,
  );

  // Shared pool
  const lines = input.assets.flatMap((asset) => poolLines(asset, input, rules));
  const gross = sum(
    lines.filter((l) => l.included).map((l) => l.value),
    base,
  );

  const deduction = rules.use('debtDeduction');
  const liabilityLines: LiabilityLine[] = input.liabilities.map((l) => {
    const amount = convert(l.amount, market);
    const deductAll = deduction.value === 'all';
    return {
      liabilityId: l.id,
      label: l.label,
      amount,
      deducted: deductAll ? amount : zero(base),
      reason: deductAll
        ? 'Deducted from your Zakatable wealth'
        : deduction.status === 'pending_board'
          ? 'Recorded but not deducted: this rule awaits Shariah Board confirmation'
          : 'Not deducted under the approved rules',
    };
  });
  const totalDebts = sum(
    liabilityLines.map((l) => l.deducted),
    base,
  );
  const deducted = totalDebts.amount > gross.amount ? gross : totalDebts;
  const net = subtract(gross, deducted);

  const rate = rules.use('pooledRate').value;
  const meetsNisab = net.amount > 0 && net.amount >= nisab.threshold.amount;
  const hawl = input.hawlStartDate ? hawlInfo(input.hawlStartDate, asOf) : null;
  const status: ZakatStatus = !meetsNisab
    ? 'not_eligible'
    : hawl?.complete
      ? 'due'
      : 'hawl_in_progress';
  const estimated = multiply(net, rate);

  const groups = GROUP_ORDER.map((group) => {
    const total = sum(
      lines.filter((l) => l.included && l.group === group).map((l) => l.value),
      base,
    );
    return { group, total, zakat: multiply(total, rate) };
  }).filter((g) => g.total.amount > 0);

  const pool: PoolResult = {
    lines,
    gross,
    liabilities: liabilityLines,
    deducted,
    net,
    meetsNisab,
    rate,
    groups,
    estimated,
    due: status === 'due' ? estimated : zero(base),
  };

  // Calculated on their own
  const livestock = input.assets
    .filter((a): a is Livestock => a.category === 'livestock')
    .map((a) => {
      rules.use('livestockTables');
      return livestockResult(a, asOf);
    });
  const harvests = input.assets
    .filter((a): a is AgriculturalProduce => a.category === 'agricultural')
    .map((a) => harvestResult(a, rules));
  const windfalls = input.assets
    .filter((a): a is WindfallMining => a.category === 'windfall')
    .map((a) => windfallResult(a, input, rules));

  const windfallMoney = sum(
    windfalls.filter((w) => w.status === 'due' && w.dueGrams === undefined).map((w) => w.dueValue),
    base,
  );

  const calculation: ZakatCalculation = {
    id: options.id ?? randomUUID(),
    createdAt: (options.now ?? new Date()).toISOString(),
    userId: input.userId,
    asOf,
    baseCurrency: base,
    ruleSetVersion: input.rules.version,
    status,
    hawl,
    nisab,
    pool,
    livestock,
    harvests,
    windfalls,
    totalDueInMoney: add(pool.due, windfallMoney),
    pendingRules: [...rules.pending].sort(),
    inputs: structuredClone({
      hawlStartDate: input.hawlStartDate,
      assets: input.assets,
      liabilities: input.liabilities,
      market: input.market,
    }),
  };
  return deepFreeze(calculation);
}
