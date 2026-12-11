import type { IsoDate } from './dates.js';
import type { Money } from './money.js';

/**
 * The user's inputs, one model per Zakat category. Models hold no rates or thresholds:
 * the engine reads those from the RuleSet. Plain data, so they serialise into the
 * calculation snapshot as they are.
 */
interface AssetBase {
  id: string;
  label: string;
}

export interface SaleEvent {
  proceeds: Money;
  date: IsoDate;
}

export interface MonetaryWealth extends AssetBase {
  category: 'monetary';
  holdingType:
    | 'bank_account'
    | 'digital_wallet'
    | 'cash'
    | 'foreign_currency'
    | 'cooperative_savings'
    | 'pension_payment';
  amount: Money;
  source: 'manual' | 'connected';
}

export interface GoldSilver extends AssetBase {
  category: 'gold_silver';
  metal: 'gold' | 'silver';
  weightGrams?: number;
  /** Gold purity in karats (24 = pure). */
  karat?: number;
  /** Silver fineness from 0 to 1 (0.925 = sterling). */
  fineness?: number;
  /** Used instead of weight when the user gives a value. */
  marketValue?: Money;
}

export interface Pension extends AssetBase {
  category: 'pension';
  accessible: boolean;
  withdrawable?: Money;
  /** Lump sums received; each starts its own one-year clock. */
  lumpSums?: { amount: Money; receivedOn: IsoDate }[];
}

export interface Crypto extends AssetBase {
  category: 'crypto';
  coinTypes: ('bitcoin' | 'stablecoin' | 'other')[];
  holdingStyle: 'traded' | 'long_term';
  marketValue: Money;
  sales?: SaleEvent[];
}

export interface AppreciationInvestment extends AssetBase {
  category: 'appreciation_investment';
  investmentTypes: ('shares' | 'sukuk_bonds' | 'land_property' | 'commodities' | 'other')[];
  currentValue?: Money;
  sales?: SaleEvent[];
}

export interface RealEstateInvestment extends AssetBase {
  category: 'real_estate_investment';
  purpose: 'sale' | 'income' | 'resale';
  currentValue?: Money;
  sales?: SaleEvent[];
  /** Rental or fund income received and still held as cash. */
  rentalCashHeld?: Money;
}

export interface TradeGoods extends AssetBase {
  category: 'trade_goods';
  tradedTypes: string[];
  marketValue: Money;
  hasSupplierDebts: boolean;
}

export interface BusinessAssets extends AssetBase {
  category: 'business_assets';
  inventoryValue?: Money;
  businessCash?: Money;
  receivables?: Money;
}

export interface Receivable extends AssetBase {
  category: 'receivable';
  purpose: 'business' | 'personal';
  amountOwed: Money;
  receivedOn?: IsoDate;
  amountReceived?: Money;
}

export interface AnimalFarming extends AssetBase {
  category: 'animal_farming';
  /** Market value of broilers or fish ready for sale. */
  stockValue?: Money;
  /** Income from eggs this period. Layer hens count only when sold. */
  eggIncome?: Money;
}

export interface ReceivedAsset extends AssetBase {
  category: 'received_asset';
  source: 'inheritance' | 'gift' | 'waqf';
  assetType: 'cash' | 'property' | 'shares_business' | 'livestock' | 'other';
  valueToday: Money;
  receivedOn: IsoDate;
}

/** Owned for personal use (home, car, worn jewellery). Shown as excluded, never counted. */
export interface PersonalUseAsset extends AssetBase {
  category: 'personal_use';
  kind: 'home' | 'vehicle' | 'jewellery' | 'other';
  value?: Money;
}

export type LivestockAnimal = 'camel' | 'cattle' | 'sheep_goat';

export interface Livestock extends AssetBase {
  category: 'livestock';
  animal: LivestockAnimal;
  headCount: number;
  /** The user's share of the herd, 0–100. */
  ownershipShare: number;
  herdSizeReachedOn: IsoDate;
}

export type HarvestUnit = 'kg' | 'bag_50kg' | 'bag_100kg' | 'tonne';

export interface AgriculturalProduce extends AssetBase {
  category: 'agricultural';
  crop: string;
  watering: 'rain' | 'irrigated' | 'mixed';
  /** For mixed watering: the method used most. Omit when both are equal. */
  dominantWatering?: 'rain' | 'irrigated';
  quantity: number;
  unit: HarvestUnit;
  harvestedOn: IsoDate;
  /** Optional, to show a money equivalent next to the in-kind amount. */
  pricePerKg?: Money;
}

export interface WindfallMining extends AssetBase {
  category: 'windfall';
  obtainedBy: 'found' | 'mined';
  metal?: 'gold' | 'silver';
  quantityGrams?: number;
  value: Money;
  obtainedOn: IsoDate;
}

export type ZakatAsset =
  | MonetaryWealth
  | GoldSilver
  | Pension
  | Crypto
  | AppreciationInvestment
  | RealEstateInvestment
  | TradeGoods
  | BusinessAssets
  | Receivable
  | AnimalFarming
  | ReceivedAsset
  | PersonalUseAsset
  | Livestock
  | AgriculturalProduce
  | WindfallMining;

export type ZakatCategory = ZakatAsset['category'];

export interface Liability {
  id: string;
  label: string;
  type:
    | 'personal_loan'
    | 'mortgage'
    | 'vehicle_financing'
    | 'cooperative_debt'
    | 'credit_facility'
    | 'family_debt'
    | 'outstanding_bill'
    | 'supplier'
    | 'other';
  amount: Money;
  dueDate?: IsoDate;
}

export const HARVEST_UNIT_KG: Record<HarvestUnit, number> = {
  kg: 1,
  bag_50kg: 50,
  bag_100kg: 100,
  tonne: 1000,
};
