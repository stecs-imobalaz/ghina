import { desc, eq } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import { marketPrices, type MarketPricesRow } from '../db/schema.js';
import type { MarketData } from '../zakat/market-data.js';

export interface MarketPricesInput {
  baseCurrency: string;
  goldPricePerGram: number;
  silverPricePerGram: number;
  fxRates: Record<string, number>;
  asOf: string;
  source: string;
}

export function toMarketData(row: MarketPricesRow): MarketData {
  return {
    asOf: row.asOf.toISOString(),
    baseCurrency: row.baseCurrency,
    goldPricePerGram: { amount: row.goldPricePerGramMinor, currency: row.baseCurrency },
    silverPricePerGram: { amount: row.silverPricePerGramMinor, currency: row.baseCurrency },
    fxRates: row.fxRates,
  };
}

export function toMarketPricesView(row: MarketPricesRow) {
  return {
    id: row.id,
    ...toMarketData(row),
    source: row.source,
    createdAt: row.createdAt.toISOString(),
  };
}

export function createMarketPricesRepository(db: Database) {
  return {
    async record(input: MarketPricesInput): Promise<MarketPricesRow> {
      const [row] = await db
        .insert(marketPrices)
        .values({
          baseCurrency: input.baseCurrency,
          goldPricePerGramMinor: input.goldPricePerGram,
          silverPricePerGramMinor: input.silverPricePerGram,
          fxRates: input.fxRates,
          asOf: new Date(input.asOf),
          source: input.source,
        })
        .returning();
      return row;
    },

    /** The most recent prices for a currency, by when they were taken. */
    async latest(baseCurrency: string): Promise<MarketPricesRow | undefined> {
      const [row] = await db
        .select()
        .from(marketPrices)
        .where(eq(marketPrices.baseCurrency, baseCurrency))
        .orderBy(desc(marketPrices.asOf), desc(marketPrices.createdAt))
        .limit(1);
      return row;
    },
  };
}
