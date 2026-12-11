import { sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { todayInLagos } from '../../src/services/zakat.js';
import { aishaInput } from '../zakat/fixture.js';
import { asAdmin, setupTestApp, signIn } from './helpers.js';

const t = setupTestApp();
const app = t.app;
beforeAll(t.migrate);
afterAll(() => t.pool.end());

// The prices in the designs: gold ₦120,000/g, silver ₦1,800/g, $1 = ₦1,596.
const NGN_PRICES = {
  baseCurrency: 'NGN',
  goldPricePerGram: 12_000_000,
  silverPricePerGram: 180_000,
  fxRates: { USD: 1596 },
  asOf: '2026-12-09T09:00:00Z',
  source: 'test',
};

let asAisha: { Authorization: string };
let asBello: { Authorization: string };

/** Aisha from the designs: Hawl from 11 Dec 2025, all her assets and debts. */
async function setUpAisha() {
  await request(app).patch('/me').set(asAisha).send({ hawlStartDate: '2025-12-11' });
  for (const { id: _id, ...asset } of aishaInput().assets) {
    await request(app).post('/me/assets').set(asAisha).send(asset);
  }
  for (const { id: _id, ...debt } of aishaInput().liabilities) {
    await request(app).post('/me/liabilities').set(asAisha).send(debt);
  }
}

beforeEach(async () => {
  await t.reset();
  asAisha = await signIn(app, 'aisha-token');
  asBello = await signIn(app, 'bello-token');
  await request(app).post('/admin/market-prices').set(asAdmin).send(NGN_PRICES).expect(201);
});

describe('market prices', () => {
  it('records prices and serves the latest by when they were taken', async () => {
    await request(app)
      .post('/admin/market-prices')
      .set(asAdmin)
      .send({ ...NGN_PRICES, goldPricePerGram: 11_000_000, asOf: '2026-12-01T09:00:00Z' });
    const res = await request(app).get('/admin/market-prices/NGN/latest').set(asAdmin);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      baseCurrency: 'NGN',
      goldPricePerGram: { amount: 12_000_000, currency: 'NGN' },
      fxRates: { USD: 1596 },
    });
  });

  it('needs the admin key', async () => {
    expect((await request(app).post('/admin/market-prices').send(NGN_PRICES)).status).toBe(403);
    expect(
      (
        await request(app)
          .post('/admin/market-prices')
          .set({ 'X-Admin-Key': 'wrong' })
          .send(NGN_PRICES)
      ).status,
    ).toBe(403);
    expect((await request(app).get('/admin/market-prices/NGN/latest').set(asAisha)).status).toBe(
      403,
    );
  });

  it('rejects invalid prices', async () => {
    const bad = await request(app)
      .post('/admin/market-prices')
      .set(asAdmin)
      .send({ ...NGN_PRICES, goldPricePerGram: 0, fxRates: { NGN: 1 } });
    expect(bad.status).toBe(400);
    expect(bad.body.issues.map((i: { path: string }) => i.path).sort()).toEqual([
      'fxRates',
      'goldPricePerGram',
    ]);
  });
});

describe('estimated Nisab', () => {
  it('gives today’s gold and silver Nisab from the latest prices, as in the designs', async () => {
    const res = await request(app).get('/me/zakat/nisab').set(asAisha);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      currency: 'NGN',
      ruleSetVersion: '2026.12-v1',
      // 595 g × ₦1,800 = ₦1,071,000, lower than 85 g × ₦120,000 = ₦10,200,000.
      threshold: { amount: 107_100_000, currency: 'NGN' },
      applied: 'silver',
      basis: 'lower',
      gold: {
        grams: 85,
        pricePerGram: { amount: 12_000_000, currency: 'NGN' },
        value: { amount: 1_020_000_000, currency: 'NGN' },
      },
      silver: {
        grams: 595,
        pricePerGram: { amount: 180_000, currency: 'NGN' },
        value: { amount: 107_100_000, currency: 'NGN' },
      },
      harvestKg: 609.84,
      livestockHead: { camel: 5, cattle: 30, sheep_goat: 40 },
      prices: { asOf: '2026-12-09T09:00:00.000Z', source: 'test' },
    });
  });

  it('matches the Nisab a calculation records', async () => {
    const nisab = await request(app).get('/me/zakat/nisab').set(asAisha);
    const calc = await request(app).get('/me/zakat/estimate').set(asAisha);
    expect(calc.body.nisab.threshold).toEqual(nisab.body.threshold);
    expect(calc.body.nisab.gold).toEqual(nisab.body.gold.value);
  });

  it('follows the latest prices', async () => {
    await request(app)
      .post('/admin/market-prices')
      .set(asAdmin)
      .send({ ...NGN_PRICES, silverPricePerGram: 200_000, asOf: '2026-12-10T09:00:00Z' });
    const res = await request(app).get('/me/zakat/nisab').set(asAisha);
    expect(res.body.threshold).toEqual({ amount: 119_000_000, currency: 'NGN' });
  });

  it('uses the user’s display currency, or the one asked for', async () => {
    await request(app)
      .post('/admin/market-prices')
      .set(asAdmin)
      .send({
        ...NGN_PRICES,
        baseCurrency: 'GBP',
        goldPricePerGram: 7_500,
        silverPricePerGram: 90,
        fxRates: {},
      });
    await request(app).patch('/me').set(asAisha).send({ displayCurrency: 'GBP' });

    const mine = await request(app).get('/me/zakat/nisab').set(asAisha);
    expect(mine.body.threshold).toEqual({ amount: 53_550, currency: 'GBP' });
    const naira = await request(app).get('/me/zakat/nisab?currency=NGN').set(asAisha);
    expect(naira.body.threshold).toEqual({ amount: 107_100_000, currency: 'NGN' });
  });

  it('explains when there are no prices for the currency', async () => {
    const res = await request(app).get('/me/zakat/nisab?currency=EUR').set(asAisha);
    expect(res.status).toBe(422);
    expect(res.body.error).toMatch(/No gold and silver prices in EUR/);
    expect((await request(app).get('/me/zakat/nisab?currency=euro').set(asAisha)).status).toBe(400);
  });

  it('needs a Ghina token', async () => {
    expect((await request(app).get('/me/zakat/nisab')).status).toBe(401);
  });
});

describe('Zakat calculations', () => {
  it('calculates the designs’ ₦1,393,180 from Aisha’s stored data and saves it', async () => {
    await setUpAisha();
    const res = await request(app)
      .post('/me/zakat/calculations')
      .set(asAisha)
      .send({ asOf: '2026-12-09' });

    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      status: 'due',
      asOf: '2026-12-09',
      baseCurrency: 'NGN',
      ruleSetVersion: '2026.12-v1',
      // The 2.5 g of mined gold is due in kind, so the money total is the pool alone.
      totalDueInMoney: { amount: 139_318_000, currency: 'NGN' },
      pool: { due: { amount: 139_318_000, currency: 'NGN' } },
      hawl: { start: '2025-12-11', end: '2026-11-30', complete: true },
      pendingRules: ['cryptoTraded', 'debtDeduction', 'realEstateIncome', 'tradeGoods'],
    });
    expect(res.body.inputs.market.goldPricePerGram).toEqual({
      amount: 12_000_000,
      currency: 'NGN',
    });
    expect(res.body.livestock[0]).toMatchObject({ ownedCount: 45, status: 'due' });
    expect(res.body.livestock[0].due).toEqual([expect.objectContaining({ count: 1 })]);

    const history = await request(app).get('/me/zakat/calculations').set(asAisha);
    expect(history.body.calculations).toEqual([
      expect.objectContaining({
        id: res.body.id,
        asOf: '2026-12-09',
        status: 'due',
        totalDue: { amount: 139_318_000, currency: 'NGN' },
      }),
    ]);

    const saved = await request(app).get(`/me/zakat/calculations/${res.body.id}`).set(asAisha);
    expect(saved.body).toEqual(res.body);
  });

  it('keeps a saved calculation unchanged when the user’s data or prices change later', async () => {
    await setUpAisha();
    const first = await request(app)
      .post('/me/zakat/calculations')
      .set(asAisha)
      .send({ asOf: '2026-12-09' });
    await request(app)
      .post('/admin/market-prices')
      .set(asAdmin)
      .send({ ...NGN_PRICES, goldPricePerGram: 15_000_000, asOf: '2026-12-10T09:00:00Z' });
    await request(app)
      .post('/me/assets')
      .set(asAisha)
      .send({
        category: 'monetary',
        label: 'Bonus',
        holdingType: 'cash',
        amount: { amount: 100_000_000, currency: 'NGN' },
        source: 'manual',
      });

    const second = await request(app)
      .post('/me/zakat/calculations')
      .set(asAisha)
      .send({ asOf: '2026-12-09' });
    expect(second.body.pool.due.amount).toBeGreaterThan(first.body.pool.due.amount);

    const saved = await request(app).get(`/me/zakat/calculations/${first.body.id}`).set(asAisha);
    expect(saved.body).toEqual(first.body);
    const history = await request(app).get('/me/zakat/calculations').set(asAisha);
    expect(history.body.calculations.map((c: { id: string }) => c.id)).toEqual([
      second.body.id,
      first.body.id,
    ]);
  });

  it('refuses to change a saved calculation in the database', async () => {
    await setUpAisha();
    const { body } = await request(app)
      .post('/me/zakat/calculations')
      .set(asAisha)
      .send({ asOf: '2026-12-09' });
    await expect(
      t.db.execute(sql`UPDATE zakat_calculations SET total_due_minor = 0 WHERE id = ${body.id}`),
    ).rejects.toThrow();
  });

  it('estimates without saving', async () => {
    await setUpAisha();
    const res = await request(app).get('/me/zakat/estimate?asOf=2026-12-09').set(asAisha);
    expect(res.status).toBe(200);
    expect(res.body.pool.due.amount).toBe(139_318_000);
    expect(
      (await request(app).get('/me/zakat/calculations').set(asAisha)).body.calculations,
    ).toEqual([]);
  });

  it('defaults to today and shows the Hawl still running when no start date is set', async () => {
    const res = await request(app).get('/me/zakat/estimate').set(asAisha);
    expect(res.status).toBe(200);
    expect(res.body.asOf).toBe(todayInLagos());
    expect(res.body.totalDueInMoney.amount).toBe(0);
  });

  it('rejects dates in the future', async () => {
    const res = await request(app)
      .post('/me/zakat/calculations')
      .set(asAisha)
      .send({ asOf: '2999-01-01' });
    expect(res.status).toBe(400);
  });

  it('explains when there are no prices for the user’s currency', async () => {
    await request(app).patch('/me').set(asAisha).send({ displayCurrency: 'GBP' });
    const res = await request(app).post('/me/zakat/calculations').set(asAisha).send({});
    expect(res.status).toBe(422);
    expect(res.body.error).toMatch(/No gold and silver prices in GBP/);
  });

  it('explains when an asset is in a currency without an FX rate', async () => {
    await request(app)
      .post('/me/assets')
      .set(asAisha)
      .send({
        category: 'monetary',
        label: 'Euro cash',
        holdingType: 'foreign_currency',
        amount: { amount: 50_000, currency: 'EUR' },
        source: 'manual',
      });
    const res = await request(app).post('/me/zakat/calculations').set(asAisha).send({});
    expect(res.status).toBe(422);
    expect(res.body.error).toMatch(/No FX rate from EUR to NGN/);
  });

  it('keeps each customer’s calculations private', async () => {
    await setUpAisha();
    const { body } = await request(app)
      .post('/me/zakat/calculations')
      .set(asAisha)
      .send({ asOf: '2026-12-09' });
    expect((await request(app).get(`/me/zakat/calculations/${body.id}`).set(asBello)).status).toBe(
      404,
    );
    expect(
      (await request(app).get('/me/zakat/calculations').set(asBello)).body.calculations,
    ).toEqual([]);
    expect((await request(app).get('/me/zakat/calculations/not-a-uuid').set(asAisha)).status).toBe(
      404,
    );
  });

  it('needs a Ghina token', async () => {
    expect((await request(app).post('/me/zakat/calculations').send({})).status).toBe(401);
  });
});
