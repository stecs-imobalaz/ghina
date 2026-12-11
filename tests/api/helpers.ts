import type { Express } from 'express';
import request from 'supertest';
import { sql } from 'drizzle-orm';
import { createApp } from '../../src/app.js';
import { createDb } from '../../src/db/client.js';
import { runMigrations } from '../../src/db/migrate.js';
import {
  StecsBackendUnavailableError,
  type StecsAuthClient,
  type StecsCustomer,
} from '../../src/stecs/client.js';

export const ADMIN_KEY = 'test-admin-key';
export const asAdmin = { 'X-Admin-Key': ADMIN_KEY };

export const testDbUrl =
  process.env.TEST_DATABASE_URL ?? 'postgres://ghina:ghina@localhost:5433/ghina_test';

/** Stands in for stecs-backend: knows which token belongs to which customer. */
export function fakeStecs(customers: Record<string, StecsCustomer> = {}) {
  const fake: StecsAuthClient & {
    customers: Record<string, StecsCustomer>;
    calls: number;
    down: boolean;
  } = {
    customers,
    calls: 0,
    down: false,
    async authenticate(token: string) {
      fake.calls++;
      if (fake.down) throw new StecsBackendUnavailableError('down');
      return fake.customers[token] ?? null;
    },
  };
  return fake;
}

export const AISHA: StecsCustomer = { id: '1042', email: 'aisha@example.com', name: 'Aisha' };
export const BELLO: StecsCustomer = { id: '2077', email: 'bello@example.com', name: 'Bello' };

export function setupTestApp() {
  const { db, pool } = createDb(testDbUrl);
  const stecs = fakeStecs({ 'aisha-token': AISHA, 'bello-token': BELLO });
  const app = createApp({ db, stecs, adminKey: ADMIN_KEY });
  return {
    db,
    pool,
    stecs,
    app,
    migrate: () => runMigrations(db),
    reset: () => db.execute(sql`TRUNCATE users, market_prices CASCADE`),
  };
}

/** Exchanges a Stecs token for a Ghina token and returns the header to send with it. */
export async function signIn(app: Express, stecsToken: string) {
  const res = await request(app).post('/auth/token').send({ stecsToken });
  if (res.status !== 201)
    throw new Error(`sign-in failed: ${res.status} ${JSON.stringify(res.body)}`);
  return { Authorization: `Bearer ${res.body.accessToken as string}` };
}
