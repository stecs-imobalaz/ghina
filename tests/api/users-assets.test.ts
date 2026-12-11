import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createAssetRepository } from '../../src/repositories/assets.js';
import {
  createLiabilityRepository,
  toEngineLiability,
} from '../../src/repositories/liabilities.js';
import { RULESET_V1, calculateZakat, toMajor } from '../../src/zakat/index.js';
import { MARKET, aishaInput } from '../zakat/fixture.js';
import { setupTestApp, signIn } from './helpers.js';

const t = setupTestApp();
const app = t.app;
beforeAll(t.migrate);
let asAisha: { Authorization: string };
let asBello: { Authorization: string };
beforeEach(async () => {
  await t.reset();
  asAisha = await signIn(app, 'aisha-token');
  asBello = await signIn(app, 'bello-token');
});
afterAll(() => t.pool.end());

/** Aisha's assets from the designs, as the app would send them (no ids). */
const designAssets = () => aishaInput().assets.map(({ id: _id, ...asset }) => asset);
const designLiabilities = () => aishaInput().liabilities.map(({ id: _id, ...l }) => l);

async function myId(auth = asAisha): Promise<string> {
  return (await request(app).get('/me').set(auth)).body.id;
}

describe('assets', () => {
  it('stores every asset type from the designs and lists them back unchanged', async () => {
    const userId = await myId();
    for (const asset of designAssets()) {
      const res = await request(app).post('/me/assets').set(asAisha).send(asset);
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      expect(res.body).toMatchObject({ ...asset, userId, includeInZakat: true });
    }
    const list = await request(app).get('/me/assets').set(asAisha);
    expect(list.body.assets).toHaveLength(designAssets().length);
    expect(list.body.assets.map((a: { label: string }) => a.label)).toEqual(
      designAssets().map((a) => a.label),
    );
  });

  it('feeds stored assets and debts into the engine and gets the designs’ ₦1,393,180', async () => {
    for (const asset of designAssets())
      await request(app).post('/me/assets').set(asAisha).send(asset);
    for (const l of designLiabilities())
      await request(app).post('/me/liabilities').set(asAisha).send(l);
    const userId = await myId();

    const assets = await createAssetRepository(t.db).zakatAssets(userId);
    const liabilities = (await createLiabilityRepository(t.db).list(userId)).map(toEngineLiability);
    const calc = calculateZakat({
      userId,
      asOf: '2026-12-09',
      hawlStartDate: '2025-12-11',
      market: MARKET,
      rules: RULESET_V1,
      assets,
      liabilities,
    });
    expect(toMajor(calc.pool.due)).toBe(1_393_180);
    const debts = calc.pool.liabilities.reduce((a, l) => a + l.amount.amount, 0);
    expect(toMajor({ amount: debts, currency: 'NGN' })).toBe(5_800_000);
  });

  it('leaves out assets the user turned off for Zakat', async () => {
    const [cash] = designAssets();
    const res = await request(app)
      .post('/me/assets')
      .set(asAisha)
      .send({ ...cash, includeInZakat: false });
    expect(res.body.includeInZakat).toBe(false);
    expect(await createAssetRepository(t.db).zakatAssets(await myId())).toEqual([]);
  });

  it('rejects invalid assets with the field that is wrong', async () => {
    const bad = await request(app)
      .post('/me/assets')
      .set(asAisha)
      .send({ category: 'gold_silver', label: 'Gold', metal: 'gold' });
    expect(bad.status).toBe(400);
    expect(bad.body.issues).toEqual([
      { path: 'weightGrams', message: 'Give either weightGrams or marketValue' },
    ]);

    const badCurrency = await request(app)
      .post('/me/assets')
      .set(asAisha)
      .send({
        category: 'monetary',
        label: 'Cash',
        holdingType: 'cash',
        amount: { amount: 100, currency: 'naira' },
        source: 'manual',
      });
    expect(badCurrency.body.issues[0].path).toBe('amount.currency');

    const unknown = await request(app)
      .post('/me/assets')
      .set(asAisha)
      .send({ category: 'yacht', label: 'Boat' });
    expect(unknown.status).toBe(400);
  });

  it('updates part of an asset, clears optional fields with null, and keeps its category', async () => {
    const created = await request(app)
      .post('/me/assets')
      .set(asAisha)
      .send({ category: 'gold_silver', label: 'Gold', metal: 'gold', weightGrams: 120, karat: 22 });
    const url = `/me/assets/${created.body.id}`;

    const patched = await request(app)
      .patch(url)
      .set(asAisha)
      .send({ weightGrams: 150, karat: null, notes: 'Coins' });
    expect(patched.status).toBe(200);
    expect(patched.body).toMatchObject({
      weightGrams: 150,
      notes: 'Coins',
      category: 'gold_silver',
    });
    expect(patched.body).not.toHaveProperty('karat');

    expect((await request(app).patch(url).set(asAisha).send({ category: 'monetary' })).status).toBe(
      400,
    );
    expect((await request(app).patch(url).set(asAisha).send({ weightGrams: null })).status).toBe(
      400,
    );
  });

  it('keeps each customer’s assets private to them', async () => {
    const created = await request(app).post('/me/assets').set(asAisha).send(designAssets()[0]);
    const url = `/me/assets/${created.body.id}`;
    expect((await request(app).get(url).set(asBello)).status).toBe(404);
    expect((await request(app).patch(url).set(asBello).send({ label: 'Mine' })).status).toBe(404);
    expect((await request(app).delete(url).set(asBello)).status).toBe(404);
    expect((await request(app).get('/me/assets').set(asBello)).body.assets).toEqual([]);
    expect((await request(app).get(url).set(asAisha)).status).toBe(200);
  });

  it('returns 404 for malformed asset ids', async () => {
    expect((await request(app).get('/me/assets/not-a-uuid').set(asAisha)).status).toBe(404);
  });

  it('deletes an asset', async () => {
    const created = await request(app).post('/me/assets').set(asAisha).send(designAssets()[0]);
    const url = `/me/assets/${created.body.id}`;
    expect((await request(app).delete(url).set(asAisha)).status).toBe(204);
    expect((await request(app).get(url).set(asAisha)).status).toBe(404);
  });
});

describe('liabilities', () => {
  it('creates, updates and deletes a liability', async () => {
    const created = await request(app)
      .post('/me/liabilities')
      .set(asAisha)
      .send(designLiabilities()[0]);
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      label: 'Vehicle financing',
      amount: { amount: 450_000_000, currency: 'NGN' },
      dueDate: '2027-06-30',
    });

    const url = `/me/liabilities/${created.body.id}`;
    const patched = await request(app)
      .patch(url)
      .set(asAisha)
      .send({ amount: { amount: 400_000_000, currency: 'NGN' }, dueDate: null });
    expect(patched.body).toMatchObject({ amount: { amount: 400_000_000 }, dueDate: null });

    expect((await request(app).get(url).set(asBello)).status).toBe(404);
    expect((await request(app).delete(url).set(asAisha)).status).toBe(204);
    expect((await request(app).get('/me/liabilities').set(asAisha)).body.liabilities).toEqual([]);
  });
});
