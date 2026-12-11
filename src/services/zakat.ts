import type { Database } from '../db/client.js';
import { HttpError } from '../http-error.js';
import { createAssetRepository } from '../repositories/assets.js';
import { createLiabilityRepository, toEngineLiability } from '../repositories/liabilities.js';
import { createMarketPricesRepository, toMarketData } from '../repositories/market-prices.js';
import { createUserRepository } from '../repositories/users.js';
import { calculateZakat, computeNisab, type ZakatCalculation } from '../zakat/engine.js';
import { LIVESTOCK_NISAB } from '../zakat/livestock.js';
import { RULESET_V1, type RuleSet } from '../zakat/ruleset.js';

/** Today's date in Nigeria, where most Ghina users are; the default day to calculate for. */
export function todayInLagos(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos' }).format(now);
}

/**
 * Runs the Zakat engine on everything the user has stored, with the latest market prices for
 * their display currency. Does not save the result.
 */
export async function runZakatCalculation(
  db: Database,
  userId: string,
  asOf: string,
  rules: RuleSet = RULESET_V1,
): Promise<ZakatCalculation> {
  const user = await createUserRepository(db).get(userId);
  if (!user) throw new HttpError(404, 'User not found');

  const base = user.displayCurrency;
  const prices = await createMarketPricesRepository(db).latest(base);
  if (!prices) {
    throw new HttpError(
      422,
      `No gold and silver prices in ${base} yet, so Zakat cannot be calculated.`,
    );
  }

  const [assets, liabilities] = await Promise.all([
    createAssetRepository(db).zakatAssets(userId),
    createLiabilityRepository(db).list(userId),
  ]);

  try {
    return calculateZakat({
      userId,
      asOf,
      hawlStartDate: user.hawlStartDate,
      assets,
      liabilities: liabilities.map(toEngineLiability),
      market: toMarketData(prices),
      rules,
    });
  } catch (err) {
    // An asset or debt is in a currency the latest prices have no FX rate for.
    if (err instanceof Error && err.message.startsWith('No FX rate')) {
      throw new HttpError(422, `${err.message}, so Zakat cannot be calculated yet.`);
    }
    throw err;
  }
}

async function latestPricesOrFail(db: Database, currency: string, consequence: string) {
  const prices = await createMarketPricesRepository(db).latest(currency);
  if (!prices) {
    throw new HttpError(422, `No gold and silver prices in ${currency} yet, so ${consequence}.`);
  }
  return prices;
}

/**
 * Today's Nisab thresholds from the latest market prices: the gold and silver values in money,
 * which one the shared pool uses, and the thresholds that are not money (crops, livestock).
 * An estimate, because prices move; a calculation records the exact values it used.
 */
export async function estimateNisab(db: Database, currency: string, rules: RuleSet = RULESET_V1) {
  const prices = await latestPricesOrFail(db, currency, 'Nisab cannot be estimated');
  const market = toMarketData(prices);
  const goldGrams = rules.nisabGoldGrams.value;
  const silverGrams = rules.nisabSilverGrams.value;
  const nisab = computeNisab(market, goldGrams, silverGrams, rules.poolNisabBasis.value);

  return {
    currency,
    ruleSetVersion: rules.version,
    /** Shared wealth at or above this is Zakatable once a lunar year has passed. */
    threshold: nisab.threshold,
    applied: nisab.applied,
    basis: nisab.basis,
    gold: { grams: goldGrams, pricePerGram: market.goldPricePerGram, value: nisab.gold },
    silver: { grams: silverGrams, pricePerGram: market.silverPricePerGram, value: nisab.silver },
    /** Thresholds counted in units rather than money. */
    harvestKg: rules.harvestNisabKg.value,
    livestockHead: { ...LIVESTOCK_NISAB },
    prices: { asOf: market.asOf, source: prices.source },
  };
}
