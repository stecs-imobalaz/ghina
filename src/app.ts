import express from 'express';
import type { Database } from './db/client.js';
import { requireAdminKey } from './middleware/admin.js';
import { requireGhinaToken } from './middleware/auth.js';
import { errorHandler, notFound } from './middleware/errors.js';
import { createSessionRepository } from './repositories/sessions.js';
import { adminRouter } from './routes/admin.js';
import { authRouter } from './routes/auth.js';
import { healthRouter } from './routes/health.js';
import { meRouter } from './routes/me.js';
import type { StecsAuthClient } from './stecs/client.js';

export interface AppDeps {
  db: Database;
  /** Checks customers' Stecs tokens with stecs-backend when they exchange them. */
  stecs: StecsAuthClient;
  /** How long a Ghina token lasts. Default 1 hour. */
  tokenTtlMs?: number;
  /** Key for /admin routes (X-Admin-Key header). Unset switches them off. */
  adminKey?: string;
}

export function createApp({ db, stecs, tokenTtlMs = 3_600_000, adminKey }: AppDeps) {
  const app = express();

  app.use(express.json());

  app.get('/', (_req, res) => {
    res.json({ name: 'ghina', status: 'ok', docs: '/health' });
  });

  app.use('/health', healthRouter);
  app.use('/auth', authRouter(db, stecs, tokenTtlMs));
  app.use('/me', requireGhinaToken(createSessionRepository(db)), meRouter(db));
  app.use('/admin', requireAdminKey(adminKey), adminRouter(db));

  app.use(notFound);
  app.use(errorHandler);

  return app;
}
