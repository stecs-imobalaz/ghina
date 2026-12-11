import { Router } from 'express';
import { z } from 'zod';
import type { Database } from '../db/client.js';
import { HttpError, notFound } from '../http-error.js';
import { currentUserId } from '../middleware/auth.js';
import { createZakatCalculationRepository, toSummary } from '../repositories/zakat-calculations.js';
import { estimateNisab, runZakatCalculation, todayInLagos } from '../services/zakat.js';
import { createUserRepository } from '../repositories/users.js';
import { isoDateSchema, moneySchema } from '../validation/assets.js';

const requestSchema = z.object({
  /** The day to calculate for. Defaults to today (Lagos time); cannot be in the future. */
  asOf: isoDateSchema.optional(),
});

function asOfFrom(input: unknown): string {
  const { asOf } = requestSchema.parse(input ?? {});
  const today = todayInLagos();
  if (asOf && asOf > today) throw new HttpError(400, 'asOf cannot be in the future');
  return asOf ?? today;
}

/** Zakat for the signed-in user. Mount under /me, behind requireGhinaToken. */
export function zakatRouter(db: Database): Router {
  const calculations = createZakatCalculationRepository(db);
  const router = Router();
  const uuid = z.uuid();

  /**
   * Today's estimated Nisab from the latest prices, in the user's display currency or the
   * ?currency= given.
   */
  router.get('/nisab', async (req, res) => {
    const { currency } = z
      .object({ currency: moneySchema.shape.currency.optional() })
      .parse(req.query);
    const user = await createUserRepository(db).get(currentUserId(res));
    res.json(await estimateNisab(db, currency ?? user!.displayCurrency));
  });

  /** Works out Zakat on the user's current data without saving it, e.g. for a status card. */
  router.get('/estimate', async (req, res) => {
    res.json(await runZakatCalculation(db, currentUserId(res), asOfFrom(req.query)));
  });

  /** Works out Zakat and saves the result to the user's history. */
  router.post('/calculations', async (req, res) => {
    const calc = await runZakatCalculation(db, currentUserId(res), asOfFrom(req.body));
    await calculations.save(calc);
    res.status(201).json(calc);
  });

  router.get('/calculations', async (_req, res) => {
    const rows = await calculations.list(currentUserId(res));
    res.json({ calculations: rows.map(toSummary) });
  });

  router.get('/calculations/:calculationId', async (req, res) => {
    const id = req.params.calculationId;
    if (!uuid.safeParse(id).success) throw notFound('Calculation');
    const row = await calculations.get(currentUserId(res), id);
    if (!row) throw notFound('Calculation');
    res.json(row.snapshot);
  });

  return router;
}
