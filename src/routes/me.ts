import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import type { Database } from '../db/client.js';
import { HttpError, notFound } from '../http-error.js';
import { currentUserId } from '../middleware/auth.js';
import { createAssetRepository, toView } from '../repositories/assets.js';
import { createLiabilityRepository, toLiabilityView } from '../repositories/liabilities.js';
import { createUserRepository } from '../repositories/users.js';
import { zakatRouter } from './zakat.js';
import {
  createAssetSchema,
  liabilityInputSchema,
  userProfileSchema,
} from '../validation/assets.js';

const uuid = z.uuid();

/** Rejects ids that are not UUIDs as not found, so they never reach Postgres. */
const requireUuid =
  (param: string, what: string): RequestHandler =>
  (req, _res, next) => {
    if (!uuid.safeParse((req.params as Record<string, string>)[param]).success) {
      throw notFound(what);
    }
    next();
  };

/** Applies a partial update to a stored record: `null` clears an optional field. */
function merge(current: Record<string, unknown>, patch: unknown): Record<string, unknown> {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    throw new HttpError(400, 'Body must be a JSON object');
  }
  const merged: Record<string, unknown> = { ...current, ...patch };
  for (const [key, value] of Object.entries(merged)) {
    if (value === null && key !== 'notes' && key !== 'dueDate') delete merged[key];
  }
  return merged;
}

const STORED_FIELDS = ['id', 'userId', 'createdAt', 'updatedAt'];
const withoutStored = (view: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(view).filter(([k]) => !STORED_FIELDS.includes(k)));

/** Routes for the signed-in customer. Mount behind requireStecsUser. */
export function meRouter(db: Database): Router {
  const users = createUserRepository(db);
  const assets = createAssetRepository(db);
  const liabilities = createLiabilityRepository(db);
  const router = Router();
  const assetId = requireUuid('assetId', 'Asset');
  const liabilityId = requireUuid('liabilityId', 'Liability');

  router.get('/', async (_req, res) => {
    res.json(await users.get(currentUserId(res)));
  });

  router.patch('/', async (req, res) => {
    res.json(await users.update(currentUserId(res), userProfileSchema.parse(req.body ?? {})));
  });

  router.use('/zakat', zakatRouter(db));

  // Assets
  router.get('/assets', async (_req, res) => {
    const rows = await assets.list(currentUserId(res));
    res.json({ assets: rows.map(toView) });
  });

  router.post('/assets', async (req, res) => {
    const row = await assets.create(currentUserId(res), createAssetSchema.parse(req.body));
    res.status(201).json(toView(row));
  });

  router.get('/assets/:assetId', assetId, async (req, res) => {
    const row = await assets.get(currentUserId(res), req.params.assetId as string);
    if (!row) throw notFound('Asset');
    res.json(toView(row));
  });

  router.patch('/assets/:assetId', assetId, async (req, res) => {
    const userId = currentUserId(res);
    const id = req.params.assetId as string;
    const current = await assets.get(userId, id);
    if (!current) throw notFound('Asset');
    const merged = merge(withoutStored(toView(current)), req.body);
    if (merged.category !== current.category) {
      throw new HttpError(400, 'An asset’s category cannot change. Delete it and add a new one.');
    }
    const row = await assets.replace(userId, id, createAssetSchema.parse(merged));
    res.json(toView(row!));
  });

  router.delete('/assets/:assetId', assetId, async (req, res) => {
    if (!(await assets.delete(currentUserId(res), req.params.assetId as string))) {
      throw notFound('Asset');
    }
    res.status(204).end();
  });

  // Liabilities
  router.get('/liabilities', async (_req, res) => {
    const rows = await liabilities.list(currentUserId(res));
    res.json({ liabilities: rows.map(toLiabilityView) });
  });

  router.post('/liabilities', async (req, res) => {
    const row = await liabilities.create(currentUserId(res), liabilityInputSchema.parse(req.body));
    res.status(201).json(toLiabilityView(row));
  });

  router.get('/liabilities/:liabilityId', liabilityId, async (req, res) => {
    const row = await liabilities.get(currentUserId(res), req.params.liabilityId as string);
    if (!row) throw notFound('Liability');
    res.json(toLiabilityView(row));
  });

  router.patch('/liabilities/:liabilityId', liabilityId, async (req, res) => {
    const userId = currentUserId(res);
    const id = req.params.liabilityId as string;
    const current = await liabilities.get(userId, id);
    if (!current) throw notFound('Liability');
    const merged = merge(withoutStored(toLiabilityView(current)), req.body);
    const row = await liabilities.replace(userId, id, liabilityInputSchema.parse(merged));
    res.json(toLiabilityView(row!));
  });

  router.delete('/liabilities/:liabilityId', liabilityId, async (req, res) => {
    if (!(await liabilities.delete(currentUserId(res), req.params.liabilityId as string))) {
      throw notFound('Liability');
    }
    res.status(204).end();
  });

  return router;
}
