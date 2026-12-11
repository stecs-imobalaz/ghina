import { RULESET_V1, money, type MarketData, type ZakatInput } from '../../src/zakat/index.js';

const ngn = (n: number) => money(n, 'NGN');
const usd = (n: number) => money(n, 'USD');

/** Prices shown in the designs: silver Nisab 595 g = ₦1,071,000, gold Nisab 85 g = ₦10,200,000. */
export const MARKET: MarketData = {
  asOf: '2026-12-09T09:00:00Z',
  baseCurrency: 'NGN',
  goldPricePerGram: ngn(120_000),
  silverPricePerGram: ngn(1_800),
  fxRates: { USD: 1_596 },
};

/** Aisha's answers across the Figma screens 02–06 (calculation ZK-2026-01). */
export function aishaInput(): ZakatInput {
  return {
    userId: 'user-aisha',
    asOf: '2026-12-09',
    hawlStartDate: '2025-12-11',
    market: MARKET,
    rules: RULESET_V1,
    assets: [
      // Money (screen 03)
      {
        id: 'gtbank',
        label: 'GTBank savings',
        category: 'monetary',
        holdingType: 'bank_account',
        amount: ngn(2_500_000),
        source: 'connected',
      },
      {
        id: 'uk-savings',
        label: 'UK savings',
        category: 'monetary',
        holdingType: 'foreign_currency',
        amount: usd(5_000),
        source: 'manual',
      },
      {
        id: 'opay',
        label: 'Mobile money',
        category: 'monetary',
        holdingType: 'digital_wallet',
        amount: ngn(180_000),
        source: 'connected',
      },
      {
        id: 'cash',
        label: 'Cash at home',
        category: 'monetary',
        holdingType: 'cash',
        amount: ngn(300_000),
        source: 'manual',
      },
      {
        id: 'coop',
        label: 'Cooperative savings',
        category: 'monetary',
        holdingType: 'cooperative_savings',
        amount: ngn(0),
        source: 'manual',
      },
      {
        id: 'gold',
        label: 'Gold',
        category: 'gold_silver',
        metal: 'gold',
        weightGrams: 120,
        karat: 22,
      },
      {
        id: 'pension',
        label: 'Pension',
        category: 'pension',
        accessible: false,
        lumpSums: [{ amount: ngn(1_200_000), receivedOn: '2026-08-14' }],
      },
      // Investments (screen 04)
      {
        id: 'crypto',
        label: 'Crypto',
        category: 'crypto',
        coinTypes: ['bitcoin', 'stablecoin'],
        holdingStyle: 'traded',
        marketValue: usd(3_200),
      },
      {
        id: 'shares',
        label: 'Shares',
        category: 'appreciation_investment',
        investmentTypes: ['shares', 'land_property'],
        sales: [{ proceeds: ngn(4_800_000), date: '2026-09-22' }],
      },
      {
        id: 'reit',
        label: 'REIT',
        category: 'real_estate_investment',
        purpose: 'income',
        rentalCashHeld: ngn(650_000),
      },
      // Business (screen 04–05)
      {
        id: 'trade',
        label: 'Trade stock',
        category: 'trade_goods',
        tradedTypes: ['business_retail', 'import_export'],
        marketValue: ngn(8_750_000),
        hasSupplierDebts: true,
      },
      {
        id: 'shop',
        label: 'Retail shop',
        category: 'business_assets',
        inventoryValue: ngn(6_200_000),
        businessCash: ngn(1_450_000),
        receivables: ngn(900_000),
      },
      {
        id: 'farm',
        label: 'Poultry farm',
        category: 'animal_farming',
        stockValue: ngn(2_400_000),
        eggIncome: ngn(560_000),
      },
      // Debts & receivables (screen 05)
      {
        id: 'cousin-loan',
        label: 'Loan to my cousin',
        category: 'receivable',
        purpose: 'personal',
        amountOwed: ngn(750_000),
        receivedOn: '2026-11-02',
        amountReceived: ngn(750_000),
      },
      // Specialised (screen 05)
      {
        id: 'herd',
        label: 'Family herd',
        category: 'livestock',
        animal: 'sheep_goat',
        headCount: 75,
        ownershipShare: 60,
        herdSizeReachedOn: '2025-11-01',
      },
      {
        id: 'rice',
        label: 'Rice farm',
        category: 'agricultural',
        crop: 'rice',
        watering: 'rain',
        quantity: 1_200,
        unit: 'kg',
        harvestedOn: '2026-11-15',
        pricePerKg: ngn(1_300),
      },
      {
        id: 'mine',
        label: 'Gold mining',
        category: 'windfall',
        obtainedBy: 'mined',
        metal: 'gold',
        quantityGrams: 100,
        value: ngn(12_000_000),
        obtainedOn: '2026-10-01',
      },
      {
        id: 'inheritance',
        label: 'Inheritance',
        category: 'received_asset',
        source: 'inheritance',
        assetType: 'shares_business',
        valueToday: ngn(3_000_000),
        receivedOn: '2026-04-18',
      },
      // From Wealth, not Zakatable (screen 06)
      {
        id: 'flat',
        label: 'Flat in Lekki',
        category: 'personal_use',
        kind: 'home',
        value: ngn(60_000_000),
      },
    ],
    liabilities: [
      {
        id: 'car',
        label: 'Vehicle financing',
        type: 'vehicle_financing',
        amount: ngn(4_500_000),
        dueDate: '2027-06-30',
      },
      {
        id: 'supplier',
        label: 'Supplier',
        type: 'supplier',
        amount: ngn(1_300_000),
        dueDate: '2027-01-15',
      },
    ],
  };
}
