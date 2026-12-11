import { z } from 'zod';
import type { Liability, ZakatAsset } from '../zakat/assets.js';

/** Integer minor units (kobo, cents) and an ISO 4217 code. */
export const moneySchema = z.object({
  amount: z.number().int().nonnegative(),
  currency: z.string().regex(/^[A-Z]{3}$/, 'Use a 3-letter currency code, e.g. NGN'),
});

export const isoDateSchema = z.iso.date();

const saleSchema = z.object({ proceeds: moneySchema, date: isoDateSchema });

const base = {
  label: z.string().trim().min(1).max(200),
};

const monetary = z.object({
  ...base,
  category: z.literal('monetary'),
  holdingType: z.enum([
    'bank_account',
    'digital_wallet',
    'cash',
    'foreign_currency',
    'cooperative_savings',
    'pension_payment',
  ]),
  amount: moneySchema,
  source: z.enum(['manual', 'connected']),
});

const goldSilver = z
  .object({
    ...base,
    category: z.literal('gold_silver'),
    metal: z.enum(['gold', 'silver']),
    weightGrams: z.number().positive().optional(),
    karat: z.number().min(1).max(24).optional(),
    fineness: z.number().gt(0).max(1).optional(),
    marketValue: moneySchema.optional(),
  })
  .refine((a) => a.weightGrams !== undefined || a.marketValue !== undefined, {
    message: 'Give either weightGrams or marketValue',
    path: ['weightGrams'],
  });

const pension = z.object({
  ...base,
  category: z.literal('pension'),
  accessible: z.boolean(),
  withdrawable: moneySchema.optional(),
  lumpSums: z.array(z.object({ amount: moneySchema, receivedOn: isoDateSchema })).optional(),
});

const crypto = z.object({
  ...base,
  category: z.literal('crypto'),
  coinTypes: z.array(z.enum(['bitcoin', 'stablecoin', 'other'])).min(1),
  holdingStyle: z.enum(['traded', 'long_term']),
  marketValue: moneySchema,
  sales: z.array(saleSchema).optional(),
});

const appreciationInvestment = z.object({
  ...base,
  category: z.literal('appreciation_investment'),
  investmentTypes: z
    .array(z.enum(['shares', 'sukuk_bonds', 'land_property', 'commodities', 'other']))
    .min(1),
  currentValue: moneySchema.optional(),
  sales: z.array(saleSchema).optional(),
});

const realEstateInvestment = z.object({
  ...base,
  category: z.literal('real_estate_investment'),
  purpose: z.enum(['sale', 'income', 'resale']),
  currentValue: moneySchema.optional(),
  sales: z.array(saleSchema).optional(),
  rentalCashHeld: moneySchema.optional(),
});

const tradeGoods = z.object({
  ...base,
  category: z.literal('trade_goods'),
  tradedTypes: z.array(z.string().min(1)).min(1),
  marketValue: moneySchema,
  hasSupplierDebts: z.boolean(),
});

const businessAssets = z.object({
  ...base,
  category: z.literal('business_assets'),
  inventoryValue: moneySchema.optional(),
  businessCash: moneySchema.optional(),
  receivables: moneySchema.optional(),
});

const receivable = z.object({
  ...base,
  category: z.literal('receivable'),
  purpose: z.enum(['business', 'personal']),
  amountOwed: moneySchema,
  receivedOn: isoDateSchema.optional(),
  amountReceived: moneySchema.optional(),
});

const animalFarming = z.object({
  ...base,
  category: z.literal('animal_farming'),
  stockValue: moneySchema.optional(),
  eggIncome: moneySchema.optional(),
});

const receivedAsset = z.object({
  ...base,
  category: z.literal('received_asset'),
  source: z.enum(['inheritance', 'gift', 'waqf']),
  assetType: z.enum(['cash', 'property', 'shares_business', 'livestock', 'other']),
  valueToday: moneySchema,
  receivedOn: isoDateSchema,
});

const personalUse = z.object({
  ...base,
  category: z.literal('personal_use'),
  kind: z.enum(['home', 'vehicle', 'jewellery', 'other']),
  value: moneySchema.optional(),
});

const livestock = z.object({
  ...base,
  category: z.literal('livestock'),
  animal: z.enum(['camel', 'cattle', 'sheep_goat']),
  headCount: z.number().int().nonnegative(),
  ownershipShare: z.number().gt(0).max(100),
  herdSizeReachedOn: isoDateSchema,
});

const agricultural = z.object({
  ...base,
  category: z.literal('agricultural'),
  crop: z.string().trim().min(1),
  watering: z.enum(['rain', 'irrigated', 'mixed']),
  dominantWatering: z.enum(['rain', 'irrigated']).optional(),
  quantity: z.number().positive(),
  unit: z.enum(['kg', 'bag_50kg', 'bag_100kg', 'tonne']),
  harvestedOn: isoDateSchema,
  pricePerKg: moneySchema.optional(),
});

const windfall = z.object({
  ...base,
  category: z.literal('windfall'),
  obtainedBy: z.enum(['found', 'mined']),
  metal: z.enum(['gold', 'silver']).optional(),
  quantityGrams: z.number().positive().optional(),
  value: moneySchema,
  obtainedOn: isoDateSchema,
});

/** A new asset as sent by the app: every Zakat category, told apart by `category`. */
export const assetInputSchema = z.discriminatedUnion('category', [
  monetary,
  goldSilver,
  pension,
  crypto,
  appreciationInvestment,
  realEstateInvestment,
  tradeGoods,
  businessAssets,
  receivable,
  animalFarming,
  receivedAsset,
  personalUse,
  livestock,
  agricultural,
  windfall,
]);

export type AssetInput = z.infer<typeof assetInputSchema>;

/** Fields stored next to the category's own details. */
export const assetMetaSchema = z.object({
  includeInZakat: z.boolean().optional(),
  notes: z.string().max(2000).nullable().optional(),
});

export const createAssetSchema = z.intersection(assetInputSchema, assetMetaSchema);

export const liabilityInputSchema = z.object({
  label: z.string().trim().min(1).max(200),
  type: z.enum([
    'personal_loan',
    'mortgage',
    'vehicle_financing',
    'cooperative_debt',
    'credit_facility',
    'family_debt',
    'outstanding_bill',
    'supplier',
    'other',
  ]),
  amount: moneySchema,
  dueDate: isoDateSchema.nullable().optional(),
  notes: z.string().max(2000).nullable().optional(),
});

export const userProfileSchema = z.object({
  countryOfResidence: z
    .string()
    .regex(/^[A-Z]{2}$/, 'Use a 2-letter country code, e.g. NG')
    .nullable()
    .optional(),
  /** A country not in our list, as the user typed it; null clears it. */
  countryOfResidenceOther: z.string().trim().min(1).max(100).nullable().optional(),
  displayCurrency: moneySchema.shape.currency.optional(),
  additionalCurrencies: z.array(moneySchema.shape.currency).optional(),
  /** Start of the user's Zakat year; null clears it. */
  hawlStartDate: isoDateSchema.nullable().optional(),
});

// Compile-time guard: the API schemas and the engine's models must describe the same data.
type Assert<T extends true> = T;
type SameShape<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
export type AssetSchemaMatchesEngine = Assert<
  SameShape<AssetInput, DistributiveOmit<ZakatAsset, 'id'>>
>;
export type LiabilitySchemaFitsEngine = Assert<
  SameShape<
    Pick<z.infer<typeof liabilityInputSchema>, 'label' | 'type' | 'amount'>,
    Pick<Liability, 'label' | 'type' | 'amount'>
  >
>;
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
