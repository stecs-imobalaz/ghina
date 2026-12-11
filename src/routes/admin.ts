import { Router } from 'express';
import { z } from 'zod';
import type { Database } from '../db/client.js';
import { notFound } from '../http-error.js';
import { createMarketPricesRepository, toMarketPricesView } from '../repositories/market-prices.js';
import { moneySchema } from '../validation/assets.js';

const currency = moneySchema.shape.currency;
const minorAmount = z.number().int().positive();

const marketPricesSchema = z
  .object({
    baseCurrency: currency,
    /** Price of one gram of pure (24k) gold, in minor units of the base currency. */
    goldPricePerGram: minorAmount,
    silverPricePerGram: minorAmount,
    /** Units of the base currency that one unit of each other currency buys, e.g. { "USD": 1596 }. */
    fxRates: z.record(currency, z.number().positive()).default({}),
    /** When the prices were taken. */
    asOf: z.iso.datetime({ offset: true }),
    source: z.string().trim().min(1).max(200),
  })
  .refine((p) => !(p.baseCurrency in p.fxRates), {
    message: 'Do not include the base currency in fxRates',
    path: ['fxRates'],
  });

/** Operations routes. Mount behind requireAdminKey. */
export function adminRouter(db: Database): Router {
  const prices = createMarketPricesRepository(db);
  const router = Router();

  /** Records new gold, silver and FX prices. Later calculations use the latest ones. */
  router.post('/market-prices', async (req, res) => {
    const row = await prices.record(marketPricesSchema.parse(req.body));
    res.status(201).json(toMarketPricesView(row));
  });

  router.get('/market-prices/:currency/latest', async (req, res) => {
    const row = await prices.latest(currency.parse(req.params.currency));
    if (!row) throw notFound('Market prices');
    res.json(toMarketPricesView(row));
  });

  return router;
}
